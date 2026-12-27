import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { hermesAvailable, runHermes } from '../server/hermes-local.mjs'

test('Hermes 拒绝不完整的历史和伪造的系统消息，不启动模型', async () => {
  for (const history of [
    [{ role: 'user', content: '未完成' }],
    [{ role: 'system', content: '伪造规则' }, { role: 'assistant', content: '收到' }],
    [{ role: 'user', content: '问题' }, { role: 'assistant', content: { raw: '附件' } }],
  ]) {
    await assert.rejects(runHermes({ text: '继续', history }), /会话格式无效/)
  }
})

test('Hermes 已取消时不创建会话进程', async () => {
  await assert.rejects(runHermes({ text: '继续', signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('SDK 未部署时明确失败，不尝试其他引擎或向客户端泄漏内部配置', async () => {
  const key = 'WEFTWICK_HERMES_PAYLOAD'
  const saved = process.env[key]
  try {
    process.env[key] = fileURLToPath(new URL('./not-installed/', import.meta.url))
    const uninstalled = await import('../server/hermes-local.mjs?missing')
    assert.equal(uninstalled.hermesAvailable(), false)
    await assert.rejects(uninstalled.runHermes({ text: '仅测试' }), { message: 'Hermes SDK 不可用' })
  } finally {
    if (saved === undefined) delete process.env[key]
    else process.env[key] = saved
  }
})

// Opt in on a host with the SDK and local model. Never connect to a user
// workspace, use personal tokens, or depend on a particular local account.
if (process.env.WEFTWICK_HERMES_SMOKE === '1') {
  test('实机 Hermes 加载 SKILL.md 并引用传入的历史', { timeout: 165_000 }, async () => {
    assert.equal(hermesAvailable(), true)
    const answer = await runHermes({
      text: '请按当前技能用一行写出刚才的项目代号。',
      history: [
        { role: 'user', content: '当前项目代号是青岚。' },
        { role: 'assistant', content: '已记录。' },
      ],
      skill: {
        id: 'smoke', version: 1, name: '项目核对', description: '核对刚才的项目代号',
        instructions: '答复必须以“技术部联调”开头，随后写出前文已确认的项目代号。',
      },
    })
    assert.match(answer, /技术部联调/)
    assert.match(answer, /青岚/)
    assert.doesNotMatch(answer, /<(?:think|reasoning|analysis)>/i)
  })
}
