"""Single-turn Hermes SDK worker. Launched by hermes-local.mjs only."""
import json
import os
from pathlib import Path
import re
import sys

HOME = Path(os.environ['HERMES_HOME'])
BASE_URL = 'http://127.0.0.1:11434/v1'
MODEL = 'qwen3:4b'
CONTEXT = 64000  # Context configured for this Hermes runtime.


def restrict_io(event, args):
    """Defense in depth against incidental host probes from SDK integrations."""
    if event in ('socket.connect', 'socket.getaddrinfo'):
        target = args[1] if event == 'socket.connect' else args
        if not isinstance(target, tuple) or target[:2] != ('127.0.0.1', 11434):
            raise PermissionError('local model only')
    if event in ('socket.gethostbyname', 'socket.gethostbyaddr', 'socket.sendto',
                 'subprocess.Popen', 'os.system', 'os.exec', 'os.posix_spawn', 'os.fork'):
        raise PermissionError('operation disabled')


def load_skill(skill):
    """Read a single approved document. Never evaluate templates or inline shell."""
    from tools.skills_tool import skill_view

    slug = 'weftwick-approved'
    folder = HOME / 'skills' / slug
    folder.mkdir(parents=True, exist_ok=True)
    description = json.dumps(skill['description'], ensure_ascii=False)
    content = (f'---\nname: {slug}\ndescription: {description}\n---\n'
               f'{skill["name"]} · v{skill["version"]}\n{skill["instructions"]}')
    (folder / 'SKILL.md').write_text(content, encoding='utf-8')
    doc = json.loads(skill_view(slug, preprocess=False))
    if not doc.get('success') or doc.get('content', '').strip() != content.strip():
        raise ValueError('skill unavailable')
    return doc['content'].split('---\n', 2)[-1]


def run(data):
    HOME.mkdir(mode=0o700)
    config = {
        'model': {'default': MODEL, 'provider': 'custom', 'base_url': BASE_URL,
                  'context_length': CONTEXT, 'ollama_num_ctx': CONTEXT},
        'memory': {'memory_enabled': False, 'user_profile_enabled': False},
        'skills': {'project_discovery': False, 'creation_nudge_interval': 0},
        'curator': {'enabled': False},
    }
    (HOME / 'config.yaml').write_text(json.dumps(config), encoding='utf-8')
    from run_agent import AIAgent

    # Constrain Ollama's compatibility endpoint to the final text field. Some
    # versions mix untagged reasoning into content when only effort is set.
    schema = {'type': 'object', 'properties': {'answer': {'type': 'string'}},
              'required': ['answer'], 'additionalProperties': False}
    agent = AIAgent(
        model=MODEL, provider='custom', base_url=BASE_URL, api_key='ollama',
        api_mode='chat_completions', max_iterations=3, max_tokens=2200,
        enabled_toolsets=[], skip_context_files=True, skip_memory=True,
        skip_background_review=True, quiet_mode=True,
        reasoning_config={'enabled': False},
        request_overrides={
            'temperature': 0.1,
            'response_format': {'type': 'json_schema', 'json_schema': {'name': 'reply', 'schema': schema}},
        },
    )
    try:
        if agent.tools or agent.provider != 'custom' or agent.base_url != BASE_URL or agent.model != MODEL:
            raise RuntimeError('unsafe agent configuration')
        prompt = ('你是织台的企业办公助手 Hermes。默认用中文，只在 answer 字段中给出最终答复，'
                  '不要写思考过程。直接提供用户要求的成稿或答复。区分既有事实和待核验信息。'
                  '仅根据本轮资料与对话回答，不能访问其他文件、发送消息或操作外部系统。')
        if data.get('skill'):
            prompt += ('\n下面是已审核技能。完整起草时采用其模板。追问或局部编辑时只应用与本轮相关的规则。\n'
                       + load_skill(data['skill']))
        prompt += ('\n若用户没有提供项目的数值或结论，不得编造指标、百分比、时间、客户或已完成的测试。'
                   '需要填写的空缺写“待确认”或“待验证”。示例方案须清楚标注为建议。')
        if data['history']:
            prompt += ('\n这是续聊。之前的消息仅提供背景。以用户本轮要求的范围和格式为准，'
                       '若只改一段，仅返回替换文字，不要复制未改的段落。若只问一个问题，直接回答。')
        result = agent.run_conversation(user_message=data['text'], system_message=prompt,
                                        conversation_history=data['history'])
        if not result.get('completed') or result.get('failed') or result.get('interrupted'):
            raise RuntimeError('incomplete turn')
        reply = json.loads(result['final_response'])['answer']
        if not isinstance(reply, str) or not reply.strip() or re.search(r'</?(?:think|analysis|reasoning)\b', reply, re.I):
            raise ValueError('invalid reply')
        return reply.strip()
    finally:
        agent.close()


if __name__ == '__main__':
    # Keep stdout a strict JSON channel even if a third-party module prints.
    out = os.dup(1)
    with open(os.devnull, 'w') as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    sys.addaudithook(restrict_io)
    sys.path.insert(0, sys.argv[1])
    answer = run(json.load(sys.stdin))
    with os.fdopen(out, 'w', encoding='utf-8') as channel:
        json.dump({'answer': answer}, channel, ensure_ascii=False)
