import { useState, useRef, type FormEvent } from 'react'
import { ArrowUpRight, FileText, Download, Copy, Check, ArrowUp, FileUp, ShieldCheck } from 'lucide-react'
import { type Control, type Modal, tools, fmt } from './data'
import { Picker } from './Picker'
import { Panel, Icon, Badge } from './ui'

export function RunPanel({
  m,
  c,
  close,
}: {
  m: Extract<Modal, { type: 'new' | 'run' }>
  c: Control
  close: () => void
}) {
  const leave = () => (m.back ? c.open({ type: 'flow', id: m.back, draft: m.draft }) : close())
  const { s } = c,
    run = m.type === 'run' ? s.runs.find((r) => r.id === m.id) : undefined
  const choices = s.agents.filter(
    (a) => a.enabled && s.engines.some((e) => e.id === a.engine && e.configured),
  )
  const [agentId, setAgentId] = useState(run?.agentId || (m.type === 'new' ? m.agent : '') || choices[0]?.id)
  const a = s.agents.find((x) => x.id === agentId)
  const [text, setText] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [copied, copy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  if (!a || (!run && m.type === 'run'))
    return (
      <Panel title="任务不可用" close={leave}>
        <div className="fields">没有可用的智能体或无权查看此记录。请联系管理员。</div>
      </Panel>
    )
  const history = run ? s.runs.filter((r) => r.sessionId === run.sessionId) : []
  const mine = run?.userId === s.me.id
  const writing =
    !run || (!m.back && mine && run.status === 'success' && history[0]?.id === run.id && a.enabled)
  const deciding = run?.status === 'pending' && !mine && s.me.role !== 'member'
  const tool = tools[a.tool],
    local = a.engine === 'local',
    engine = local ? '本地规则' : s.engines.find((e) => e.id === a.engine)?.name
  const max = deciding ? 500 : 12000
  const submit = async (approve?: boolean) => {
    if (busy || !text.trim()) return
    setBusy(true)
    setError('')
    try {
      if (deciding) {
        await c.mutate(
          'runs/' + run!.id + '/decision',
          { reason: text, approve },
          approve ? '已批准执行' : '已驳回',
        )
        setText('')
      } else {
        const res = await c.mutate('runs', { agentId, prompt: text, sessionId: run?.sessionId })
        c.open({ type: 'run', id: res.id, back: m.back, draft: m.draft })
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const fileRead = async (file: File) => {
    if (!/\.(txt|csv|md)$/i.test(file.name) || file.size > 50000) {
      setError('请选择不超过 50 KB 的 TXT、CSV 或 Markdown 文件')
      return
    }
    try {
      const data = await file.text()
      if (data.length > 12000) return setError('文件超过 12000 字，请拆分后导入。')
      if (/[\u0000\uFFFD]/.test(data)) return setError('请使用 UTF-8 编码的纯文本文件。')
      setText(data)
      setError('')
    } catch {
      setError('无法读取文件，请检查访问权限或直接粘贴正文。')
    }
  }
  function download() {
    if (!run?.output) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([run.output], { type: 'text/plain;charset=utf-8' }))
    link.download = 'Weftwick-' + run.id + '.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 5000)
  }
  const title = run ? '任务详情' : '发起任务'
  return (
    <Panel title={title} close={leave} wide>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          if (!deciding) submit()
        }}
      >
        <div className="fields">
          {!run && (
            <small>
              {m.back ? '从流程调用 · 不会自动发送原始材料。' : ''}任务输入和输出对工作区管理员与审批员可见。
            </small>
          )}
          {!run ? (
            <>
              <div>
                选择智能体
                <Picker
                  label="选择智能体"
                  value={agentId}
                  onChange={(v) => {
                    setAgentId(v)
                    setError('')
                  }}
                  choices={choices.map((x) => ({
                    id: x.id,
                    label: x.name,
                    icon: <Icon tool={x.tool} />,
                    meta: x.approval ? '需审批' : '',
                  }))}
                />
              </div>
              <div className="helper">
                <span className="inline">
                  <Icon tool={a.tool} big />
                  <span>
                    <b>{a.name}</b>
                    <small>
                      {engine} · {a.approval ? '其他负责人审批后执行' : '提交后直接执行'}
                    </small>
                  </span>
                </span>
                <p>{local ? tool.hint : a.description}</p>
              </div>
            </>
          ) : (
            <>
              <section className="task-top">
                <div className="inline">
                  <Icon tool={a.tool} big />
                  <div>
                    <h3>
                      {a.name}
                      {run.sample && <small className="demo">样例</small>}
                    </h3>
                    <small>
                      {run.userName} · {fmt(run.createdAt)} · {engine}
                    </small>
                  </div>
                  <span className="end">
                    <Badge status={run.status} />
                  </span>
                </div>
                <small className="identifier">任务 ID　{run.id}</small>
              </section>
              {history.length > 1 && (
                <div className="turns">
                  <span>同一会话</span>
                  {history
                    .slice()
                    .reverse()
                    .map((r, i) => (
                      <button
                        type="button"
                        key={r.id}
                        aria-current={r.id === run.id}
                        onClick={() => c.open({ type: 'run', id: r.id })}
                      >
                        第 {i + 1} 轮
                      </button>
                    ))}
                </div>
              )}
              <section>
                <h3>任务输入</h3>
                <pre>{run.prompt}</pre>
              </section>
              {!local && deciding && (
                <section>
                  <h3>发送至 {engine} 的指令</h3>
                  <pre>{a.instructions || '无额外指令'}</pre>
                </section>
              )}
              {run.status === 'success' && (
                <section className="output">
                  <div className="inline">
                    <h3>执行结果</h3>
                    <button
                      type="button"
                      className="plain end"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(run.output)
                          copy(true)
                        } catch {
                          setError('复制失败，请手动选取正文')
                        }
                      }}
                    >
                      {copied ? <Check /> : <Copy />}
                      {copied ? '已复制' : '复制'}
                    </button>
                    <button type="button" className="plain" onClick={download}>
                      <Download />
                      下载
                    </button>
                  </div>
                  <pre>{run.output}</pre>
                </section>
              )}
              {run.status === 'pending' && !deciding && (
                <p className="callout">已提交，等待另一位审批员或管理员处理。审批通过前不会执行。</p>
              )}
              {run.status === 'running' && (
                <p role="status" className="callout">
                  正在执行，完成后会自动更新。
                </p>
              )}
              <details open={run.status !== 'success'}>
                <summary>执行轨迹 · {run.events.length} 个节点</summary>
                <ol className="trace">
                  {run.events.map((e, i) => (
                    <li key={i}>
                      <time>{new Date(e.time).toLocaleTimeString('zh-CN', { hour12: false })}</time>
                      {e.label}
                    </li>
                  ))}
                </ol>
              </details>
            </>
          )}
          {deciding && (
            <label>
              审批理由
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={3}
                maxLength={max}
                placeholder="请写明批准或驳回的原因，将记录在执行轨迹中。"
                required
              />
            </label>
          )}
          {writing && (
            <section className="writing">
              <div className="inline">
                <h3>{run ? '继续提交' : '任务内容'}</h3>
                {!run && local && (
                  <button
                    className="plain link end"
                    type="button"
                    onClick={() => {
                      setText(tool.sample)
                      setError('')
                    }}
                  >
                    <FileText />
                    填入示例
                  </button>
                )}
                {run && a.tool === 'orders' && local && (
                  <button type="button" className="plain link end" onClick={() => setText('只看差异')}>
                    只看差异
                  </button>
                )}
              </div>
              <textarea
                aria-label="任务内容"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={run ? 3 : 7}
                maxLength={max}
                placeholder={
                  run && local
                    ? a.tool === 'orders'
                      ? '输入更正的订单，或输入「只看差异」'
                      : '输入补充材料，和历史原文一起处理'
                    : local
                      ? tool.sample
                      : '输入给云端智能体的任务说明'
                }
                required
              />
              <div className="inline">
                <input
                  type="file"
                  hidden
                  ref={picker}
                  accept=".txt,.csv,.md"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0]
                    if (file) fileRead(file)
                    e.currentTarget.value = ''
                  }}
                />
                <button type="button" className="plain" onClick={() => picker.current?.click()}>
                  <FileUp />
                  导入文本
                </button>
                <small className="end">
                  {text.length} / {max}
                </small>
              </div>
            </section>
          )}
          {!local && (writing || deciding) && (
            <p className="callout">批准后将向 {engine} 发送任务原文与指令，续接使用原会话上下文。</p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        {m.back && run?.status === 'success' ? (
          <footer className="form-actions">
            <button type="button" onClick={leave}>
              返回流程
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => c.open({ type: 'flow', id: m.back!, result: run.id, draft: m.draft })}
            >
              带回交付意见
              <ArrowUpRight />
            </button>
          </footer>
        ) : deciding ? (
          <footer className="form-actions">
            <button type="button" disabled={busy || !text.trim()} onClick={() => submit(false)}>
              驳回
            </button>
            <button
              disabled={busy || !text.trim() || !a.enabled}
              type="button"
              className="primary"
              onClick={() => submit(true)}
            >
              <ShieldCheck />
              {a.enabled ? '批准执行' : '智能体已停用'}
            </button>
          </footer>
        ) : writing ? (
          <footer className="form-actions">
            <button type="button" onClick={leave}>
              取消
            </button>
            <button disabled={busy || !text.trim()} className="primary">
              {a.approval ? '提交审批' : run ? '继续执行' : '开始执行'}
              {run ? <ArrowUp /> : <ArrowUpRight />}
            </button>
          </footer>
        ) : null}
      </form>
    </Panel>
  )
}
