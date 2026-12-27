import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowDownToLine,
  Braces,
  ListChecks,
  Sparkles,
  FileText,
  X,
} from 'lucide-react'
import { Panel } from './ui'
import type { Control } from './data'
import type { Flow } from './process'
import './tech-plan.css'

type Line = { section: string; text: string; id: number }
export type Plan = {
  model: string
  tasks: { title: string; work: string; done: string; refs: number[] }[]
  contract: { input: string; output: string; failure: string }
  ask: string
  note: string
  lines: Line[]
  checks: Line[]
  open: Line[]
}
function save(flow: Flow, note: string) {
  const a = document.createElement('a')
  const esc = (x: string) => x.replace(/[\\\x60*_<>{}\[\]()!#|~]/gu, '\\$&')
  const body =
    '# ' +
    esc(flow.title) +
    ' · 研发拆解\n\n' +
    flow.id.slice(0, 8) +
    ' · 技术部 → 算法中心 · 待核对' +
    (flow.meeting?.meetingId.startsWith('SAMPLE-') ? ' · 虚构样例' : '') +
    '\n\n' +
    esc(note).replace(/\n/g, '  \n') +
    '\n\n## 附录 · 已收到的产品需求\n\n' +
    flow.description
      .split('\n')
      .map((x) => '> ' + esc(x))
      .join('\n') +
    '\n'
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/markdown;charset=utf-8' }))
  a.download = 'Weftwick-' + flow.id.slice(0, 8) + '-技术拆解与算法交接.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

type Props = { c: Control; flow: Flow; version: number; plan: Plan; onBack: () => void; close: () => void }
export function TechPlan({ c, flow, version, plan, onBack, close }: Props) {
  const [source, select] = useState(0),
    [review, show] = useState(false),
    [note, edit] = useState(plan.note)
  const [busy, wait] = useState(false),
    [error, err] = useState(''),
    [discard, ask] = useState<'close' | 'back' | null>(null)
  const last = flow.history.at(-1)
  const id = flow.id.slice(0, 8)
  const active = plan.lines.find((x) => x.id === source)
  async function submit() {
    if (busy || !review || !note.trim() || note.length > 3000) return
    wait(true)
    err('')
    try {
      await c.mutate(
        'flows/' + flow.id + '/advance',
        { version, action: 'advance', note: note.trim() },
        '已交给算法中心 · 算法评测',
      )
      c.open({ type: 'flow', id: flow.id })
    } catch (e) {
      err((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function leave(which: 'close' | 'back') {
    if (busy) return
    if (note !== plan.note) return ask(which)
    if (which === 'close') close()
    else onBack()
  }
  const decision = plan.lines.filter((x) => /功能需求|不在本期/.test(x.section))
  const refs = (rows: Line[]) =>
    rows.map((x) => (
      <p className="tech-quote" key={x.id}>
        <span>{x.id}</span>
        {x.text}
      </p>
    ))
  return (
    <Panel
      title={flow.title}
      sub={id + '　/　技术部 · ' + c.s.me.name + '　/　' + (review ? '核对交接正文' : '研发拆解')}
      close={() => leave('close')}
      wide
    >
      <div className="tech-plan">
        <div className="tech-from">
          <FileText />
          <b>
            {last?.dept} · {last?.by}
          </b>
          <span>{last?.note}</span>
          <small>待核对 · 尚未交接</small>
        </div>
        {!review ? (
          <div className="tech-columns">
            <section>
              <h3>
                <Sparkles />
                技术部实施建议<small>本机 Qwen3 4B</small>
              </h3>
              <ol>
                {plan.tasks.map((task, i) => (
                  <li key={i}>
                    <span>{String(i + 1).padStart(2, '0')}</span>
                    <div>
                      <div className="tech-label">
                        <strong>{task.title}</strong>
                        {task.refs.map((n) => (
                          <button
                            type="button"
                            className={'prd-ref' + (n === source ? ' active' : '')}
                            key={n}
                            aria-label={'核对需求第 ' + n + ' 条'}
                            onClick={() => select(n === source ? 0 : n)}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                      <p>{task.work}</p>
                      <p className="tech-done">
                        <b>完成条件</b>
                        {task.done}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
            <section className="tech-algo">
              {active && (
                <div className="tech-origin">
                  <button type="button" aria-label="收起引用" className="plain" onClick={() => select(0)}>
                    <X />
                  </button>
                  <b>
                    PRD 第 {active.id} 条 · {active.section}
                  </b>
                  <p>{active.text}</p>
                </div>
              )}
              <h3>
                <Braces />
                算法中心需要提供
              </h3>
              <p>{plan.ask}</p>
              <dl>
                {(['input', 'output', 'failure'] as const).map((k, i) => (
                  <div key={k}>
                    <dt>{['建议输入', '建议输出', '异常处理'][i]}</dt>
                    <dd>{plan.contract[k]}</dd>
                  </div>
                ))}
              </dl>
              <h3>
                <ListChecks />
                联调验收<small>PRD 原文</small>
              </h3>
              {plan.checks.length ? refs(plan.checks) : <p>验收条件待业务方确认。</p>}
              {plan.open.length > 0 && (
                <div className="tech-unknown">
                  <b>待确认</b>
                  {refs(plan.open)}
                </div>
              )}
            </section>
          </div>
        ) : (
          <div className="tech-columns tech-review">
            <section>
              <h3>
                <ListChecks />
                交接前核对<small>PRD 原文</small>
              </h3>
              {refs([...decision, ...plan.checks, ...plan.open])}
              {!decision.length && !plan.checks.length && !plan.open.length && refs(plan.lines)}
              <p className="tech-notice">
                确认后，算法中心将在「待我处理」收到同一张单的 PRD
                和下方交接意见。不会自动运行评测或发送企微消息。
              </p>
            </section>
            <section>
              <h3>
                <ArrowRight />
                交给算法中心 · 算法评测<small>{note.length} / 3000</small>
              </h3>
              <textarea
                aria-label="给算法中心的交接正文"
                disabled={busy}
                rows={16}
                value={note}
                onChange={(e) => edit(e.target.value)}
                maxLength={3000}
              />
              <small>你可以修改交接正文。提交时以此处为准，原始需求保留。</small>
            </section>
          </div>
        )}
        {error && (
          <p role="alert" className="prd-error">
            {error}
          </p>
        )}
        <footer key={review ? 'review' : 'tasks'} className="prd-footer">
          {discard ? (
            <>
              <span>交接正文已修改，离开会丢失这些修改。</span>
              <button onClick={() => ask(null)}>继续核对</button>
              <button onClick={() => (discard === 'back' ? onBack() : close())}>放弃修改</button>
            </>
          ) : (
            <>
              <button
                className="plain"
                disabled={busy}
                onClick={() => (review ? show(false) : leave('back'))}
              >
                <ArrowLeft />
                {review ? '返回拆解' : '返回需求单'}
              </button>
              {!review && (
                <small>
                  {plan.note === note
                    ? '点任务编号旁的引用核对需求依据'
                    : '交接正文已编辑 · 以核对页内容为准'}
                </small>
              )}
              <button disabled={busy || !note.trim()} onClick={() => save(flow, note)}>
                <ArrowDownToLine />
                下载拆解稿
              </button>
              {review ? (
                <button
                  disabled={busy || !note.trim() || note.length > 3000}
                  className="primary"
                  onClick={submit}
                >
                  确认交给算法中心
                  <ArrowRight />
                </button>
              ) : (
                <button
                  className="primary"
                  onClick={() => {
                    select(0)
                    show(true)
                  }}
                >
                  核对交接内容
                  <ArrowRight />
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </Panel>
  )
}
