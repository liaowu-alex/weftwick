import { useState } from 'react'
import { TechPlan, type Plan } from './TechPlan'
import { api } from './data'
import { MeetingPrd, PrdBody } from './MeetingPrd'
import {
  ArrowRight,
  ChevronRight,
  Check,
  Wallet,
  FileSignature,
  UserRoundCheck,
  Megaphone,
  Wrench,
  BrainCircuit,
  ListTodo,
  Video,
  Plus,
  ArrowUpRight,
  WandSparkles,
} from 'lucide-react'
import { definitions, stages, departments, type Kind, type Flow } from './process'
import { fmt, type Modal, type Control } from './data'
import { Head, Panel, Empty, SearchBox, usePages } from './ui'
import { Picker } from './Picker'
const art = {
  requirement: ListTodo,
  expense: Wallet,
  vendor: FileSignature,
  staff: UserRoundCheck,
  campaign: Megaphone,
  incident: Wrench,
  evaluation: BrainCircuit,
}
const order: Kind[] = ['requirement', 'campaign', 'expense', 'vendor', 'staff', 'incident', 'evaluation']
const completed = (f: Flow) => f.step === stages(f.kind, f.dept).length
function Stamp({ kind }: { kind: Kind }) {
  const I = art[kind]
  return (
    <span className={'stamp ' + kind}>
      <I />
    </span>
  )
}
export function Flows({ c }: { c: Control }) {
  const { s, open } = c
  const [q, set] = useState(''),
    [tab, choose] = useState(0),
    [dept, select] = useState('all')
  const all = s.flows
  const isSample = (f: Flow) => f.sample || f.meeting?.meetingId?.startsWith('SAMPLE-')
  const counts = [
    all,
    all.filter((f) => f.canAct),
    all.filter((f) => f.ownerId === s.me.id),
    all.filter(completed),
  ]
  const rows = counts[tab].filter(
    (f) =>
      [f.id, f.title, f.owner, f.ref, definitions[f.kind].name, f.history.at(-1)?.by, f.history.at(-1)?.dept]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()) &&
      (dept === 'all' || stages(f.kind, f.dept)[f.step]?.dept === dept),
  )
  const { slice, footer, reset } = usePages(rows)
  return (
    <div className="flow-inbox">
      <Head title="协作工作台">
        <button onClick={() => open({ type: 'newFlow', kind: 'requirement', meeting: true })}>
          <Video />
          导入企微会议
        </button>
        <button className="primary" onClick={() => open({ type: 'newFlow', kind: 'requirement' })}>
          <Plus />
          发起流程
        </button>
      </Head>
      <section className="inbox-shortcuts" aria-label="常用流程">
        <h2>常用流程</h2>
        <div className="inbox-links">
          {order.map((k) => (
            <button
              className="plain"
              key={k}
              title={'发起' + definitions[k].name}
              onClick={() => open({ type: 'newFlow', kind: k })}
            >
              <Stamp kind={k} />
              {definitions[k].name}
            </button>
          ))}
        </div>
      </section>
      <section className="flow-box" aria-label="流程收件箱">
        <div className="filters">
          <div className="tabs" role="group" aria-label="流程范围">
            {['全部流程', '待我处理', '我发起的', '已归档'].map((label, i) => (
              <button
                className={'plain ' + (tab === i ? 'active' : '')}
                aria-pressed={tab === i}
                key={i}
                onClick={() => {
                  choose(i)
                  reset()
                }}
              >
                {label}
                {i === 1 && <span>{counts[1].length}</span>}
              </button>
            ))}
          </div>
          <SearchBox
            value={q}
            set={(v) => {
              set(v)
              reset()
            }}
            hint="搜索标题、发起人或单号"
          />
          <Picker
            label="当前负责部门"
            value={dept}
            onChange={(v) => {
              select(v)
              reset()
            }}
            choices={[{ id: 'all', label: '全部部门' }, ...departments.map((id) => ({ id, label: id }))]}
          />
        </div>
        <div className="overflow">
          <table className="flow-table" aria-label="流程列表">
            <thead>
              <tr>
                <th>流程事项</th>
                <th>优先级</th>
                <th>最近经办</th>
                <th>当前部门</th>
                <th>处理进度</th>
                <th>最近更新</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {slice.map((f) => {
                const list = stages(f.kind, f.dept),
                  now = list[f.step],
                  previous = f.history.at(-1)
                return (
                  <tr key={f.id} className="clickable" onClick={() => open({ type: 'flow', id: f.id })}>
                    <td>
                      <div className="inline">
                        <Stamp kind={f.kind} />
                        <div className="inbox-subject">
                          <button className="row-name" title={f.title}>
                            {f.title}
                          </button>
                          <small title={f.id + ' · ' + f.owner + ' 发起'}>
                            <span>{definitions[f.kind].name}</span>
                            <span className="inbox-ref">{f.ref || f.id.slice(0, 8)}</span>
                            <span className="inbox-owner">{f.owner} 发起</span>
                            {isSample(f) && <span className="inbox-sample">样例</span>}
                          </small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={'priority ' + f.priority}>
                        <i />
                        {f.priority}
                      </span>
                    </td>
                    <td>
                      <span className="inbox-by">{previous?.by || f.owner}</span>
                      <small>
                        {previous?.dept || f.dept}
                        {previous?.action === 'return' && ' · 退回'}
                      </small>
                    </td>
                    <td>{now?.dept || '—'}</td>
                    <td>
                      <span className="progress-title">{now?.name || '已归档'}</span>
                      <div
                        className="track"
                        role="img"
                        aria-label={now ? '第 ' + (f.step + 1) + ' 步，共 ' + list.length + ' 步' : '已完成'}
                      >
                        {list.map((_, i) => (
                          <i key={i} className={i < f.step ? 'past' : i === f.step ? 'now' : ''} />
                        ))}
                      </div>
                    </td>
                    <td className="date">{fmt(f.updatedAt)}</td>
                    <td>
                      <span className={'inbox-action' + (f.canAct ? ' ready' : '')}>
                        {f.canAct ? '去处理' : '查看'}
                        <ChevronRight />
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!slice.length && <Empty text="没有符合条件的流程" />}
        </div>
        {footer}
      </section>
      {slice.some(isSample) && <p className="inbox-hint">标有「样例」的流程使用虚构材料。</p>}
    </div>
  )
}
function Steps({ kind, dept, step = 0 }: { kind: Kind; dept: string; step?: number }) {
  return (
    <div className="route">
      {stages(kind, dept).map(({ name, dept }, i) => (
        <span className={i === step ? 'current' : i < step ? 'done' : ''} key={i}>
          <b>{i < step ? <Check /> : i + 1}</b>
          {name}
          <small>{dept}</small>
        </span>
      ))}
    </div>
  )
}
export function CreateFlow({
  c,
  m,
  close,
}: {
  c: Control
  m: Extract<Modal, { type: 'newFlow' }>
  close: () => void
}) {
  const [kind, setKind] = useState(m.kind),
    [meeting, toggle] = useState(!!m.meeting)
  const [title, setTitle] = useState(''),
    [description, describe] = useState('')
  const [priority, setP] = useState('P2'),
    [error, err] = useState(''),
    [busy, wait] = useState(false)
  if (meeting && kind === 'requirement')
    return (
      <MeetingPrd c={c} close={close} back={() => toggle(false)} initial={{ priority, title, description }} />
    )
  return (
    <Panel title="发起流程" close={close} wide>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          const d = new FormData(e.currentTarget)
          wait(true)
          err('')
          try {
            const result = await c.mutate('flows', {
              kind,
              title,
              description,
              priority,
              ref: d.get('ref'),
              amount: d.get('amount'),
            })
            c.open({ type: 'flow', id: result.id })
          } catch (x) {
            err((x as Error).message)
          } finally {
            wait(false)
          }
        }}
      >
        <div className="fields">
          <div className="pair">
            <div>
              业务流程
              <Picker
                label="业务流程"
                value={kind}
                choices={order.map((id) => ({ id, label: definitions[id].name }))}
                onChange={setKind}
              />
            </div>
            <div>
              优先级
              <Picker
                label="优先级"
                value={priority}
                choices={['P1', 'P2', 'P3'].map((id, i) => ({
                  id,
                  label: id + ' · ' + ['紧急', '常规', '低优先级'][i],
                }))}
                onChange={setP}
              />
            </div>
          </div>
          <Steps kind={kind} dept={c.s.me.department} />
          {kind === 'requirement' && (
            <label className="checkbox">
              <input type="checkbox" checked={meeting} onChange={(e) => toggle(e.target.checked)} />
              关联企业微信会议
            </label>
          )}
          <label>
            标题
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={90}
              placeholder={'填写' + definitions[kind].name + '标题'}
            />
          </label>
          <label>
            业务说明
            <textarea
              rows={3}
              required
              value={description}
              onChange={(e) => describe(e.target.value)}
              maxLength={6000}
              placeholder={definitions[kind].hint}
            />
          </label>
          {kind === 'expense' && (
            <label>
              报销金额（元）
              <input type="number" name="amount" step="0.01" min="0.01" required />
            </label>
          )}
          <label>
            关联业务单号（可选）
            <input name="ref" maxLength={100} placeholder="例如 BMS-2048，仅记录来源" />
          </label>
          <small>流程参与方和管理员将看到相关材料，提交前请移除不必要的个人信息。</small>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="form-actions">
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            创建并核对
            <ArrowRight />
          </button>
        </footer>
      </form>
    </Panel>
  )
}
export function FlowPanel({
  c,
  f,
  close,
  draft,
  result,
}: {
  c: Control
  f: Flow
  close: () => void
  draft?: string
  result?: string
}) {
  const recommended =
    f.kind === 'expense'
      ? 'receipts'
      : f.kind === 'vendor' || f.kind === 'staff'
        ? 'review'
        : f.kind === 'incident'
          ? 'tickets'
          : f.kind === 'campaign'
            ? 'campaign'
            : f.kind === 'evaluation'
              ? 'benchmark'
              : stages(f.kind, f.dept)[f.step]?.name === '算法评测'
                ? 'benchmark'
                : 'brief'
  const helper = c.s.agents.find((a) => a.tool === recommended && a.engine === 'local' && a.enabled)
  const source =
    result && c.s.runs.find((r) => r.id === result && r.userId === c.s.me.id && r.status === 'success')
  const sourceText = [draft, source ? '来源任务 ' + source.id + '\n' + source.output : '']
    .filter(Boolean)
    .join('\n')
  const initial = sourceText.slice(0, 3000)
  const [note, set] = useState(initial),
    [error, err] = useState(sourceText.length > 3000 ? '引用已截取前 3000 字，请核对后交付。' : ''),
    [busy, wait] = useState(false),
    [version] = useState(f.version)
  const stagesList = stages(f.kind, f.dept),
    stage = stagesList[f.step],
    next = stagesList[f.step + 1]
  const [pick, choose] = useState(false),
    [resultId, select] = useState('')
  const results = c.s.runs.filter((r) => r.userId === c.s.me.id && !r.sample && r.status === 'success')
  const [plan, showPlan] = useState<Plan | null>(null)
  const [generating, setGenerating] = useState(false)
  const [modelError, setModelError] = useState('')
  const canPlan = f.kind === 'requirement' && f.step === 1 && f.canAct && c.s.me.department === '技术部'
  async function generate() {
    if (generating || busy || !canPlan) return
    setGenerating(true)
    setModelError('')
    try {
      showPlan(await api<Plan>('flows/' + f.id + '/tech-plan', { version }))
    } catch (e) {
      setModelError((e as Error).message)
    } finally {
      setGenerating(false)
    }
  }
  const stale = version !== f.version
  const act = async (action: string) => {
    if (busy || !note.trim()) return
    wait(true)
    err('')
    try {
      await c.mutate(
        'flows/' + f.id + '/advance',
        { action, version, note },
        action === 'return' ? '已退回上一节点' : next ? '已交给' + next.dept : '已归档',
      )
      c.open({ type: 'flow', id: f.id })
    } catch (e) {
      err((e as Error).message)
    } finally {
      wait(false)
    }
  }
  if (canPlan && plan && !stale)
    return (
      <TechPlan c={c} flow={f} plan={plan} version={version} onBack={() => showPlan(null)} close={close} />
    )
  return (
    <Panel
      title={f.title}
      sub={
        definitions[f.kind].name +
        ' · ' +
        (f.ref || f.id.slice(0, 8)) +
        ' · ' +
        f.owner +
        ' 发起' +
        (f.sample ? ' · 样例' : '')
      }
      close={close}
      wide
    >
      <div className="fields">
        <Steps kind={f.kind} dept={f.dept} step={f.step} />
        {canPlan && !stale && (
          <section className="tech-entry">
            <div>
              <b>
                <WandSparkles /> 研发拆解助手
              </b>
              <p>
                {f.history.at(-1)?.dept}交接意见 · {f.history.at(-1)?.note}
              </p>
            </div>
            <button className="primary" disabled={generating || busy} onClick={generate}>
              {generating ? '正在拆解需求…' : '智能拆解需求'}
              <ArrowRight />
            </button>
            <small role="status">
              {generating
                ? '正在读取本单 PRD，整理开发任务、算法接口和验收依据。请保留此窗口。'
                : '本机 Qwen3 4B 读取本单 PRD 和交接意见，生成后由你核对。'}
            </small>
            {modelError && (
              <p className="error" role="alert">
                {modelError}
              </p>
            )}
          </section>
        )}
        <section>
          <h3>业务说明{f.amount && ' · ¥' + f.amount}</h3>
          {f.meeting && f.description.startsWith('## ') ? (
            <PrdBody markdown={f.description} />
          ) : (
            <pre>{f.description}</pre>
          )}
        </section>
        {f.meeting && (
          <section className="meeting-source">
            <h3>
              <Video size={15} /> 企业微信会议
            </h3>
            <pre>{f.meeting.summary}</pre>
            {f.meeting.actions.length > 0 && (
              <ul>
                {f.meeting.actions.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            )}
            <details>
              <summary>查看会议材料</summary>
              <small>{f.meeting.meetingId}</small>
              {f.meeting.sourceUrl && (
                <a target="_blank" rel="noreferrer" href={f.meeting.sourceUrl}>
                  打开来源 <ArrowUpRight />
                </a>
              )}
              <pre>{f.meeting.transcript}</pre>
            </details>
          </section>
        )}
        <details className="helper">
          <summary>
            <WandSparkles size={15} /> 查看规则初检
          </summary>
          <pre>{f.advice}</pre>
        </details>
        <details>
          <summary>流转记录 · {f.history.length} 条</summary>
          <ol className="trace flow-trace">
            {f.history.map((e, i) => (
              <li key={i}>
                <time>{fmt(e.time)}</time>
                <div>
                  <b>
                    {e.stage}
                    {e.action === 'return' ? ' · 已退回' : ''}
                  </b>
                  　{e.by} · {e.dept}
                  <p>{e.note}</p>
                </div>
              </li>
            ))}
          </ol>
        </details>
        {f.canAct && !stale && stage ? (
          <section className="writing">
            {helper && !canPlan && (
              <div className="assist">
                <div>
                  <b>{helper.name}</b>
                  <small>按需输入脱敏材料，结果可带回此处。</small>
                </div>
                <button
                  className="link plain end"
                  onClick={() => c.open({ type: 'new', agent: helper.id, back: f.id, draft: note })}
                >
                  调用助手
                  <ArrowUpRight />
                </button>
              </div>
            )}
            <div className="inline">
              <h3>
                {stage.name} · {stage.dept}
              </h3>
              {results.length > 0 && (
                <button type="button" className="plain link end" onClick={() => choose((v) => !v)}>
                  引用我的执行结果
                </button>
              )}
            </div>
            {pick && (
              <div className="reference">
                <Picker
                  label="选择我的结果"
                  value={resultId}
                  choices={[
                    { id: '', label: '选择已完成任务' },
                    ...results
                      .slice(0, 50)
                      .map((r) => ({ id: r.id, label: r.title + ' · ' + fmt(r.createdAt) })),
                  ]}
                  onChange={(v) => {
                    select(v)
                    const r = results.find((x) => x.id === v)
                    if (r) {
                      const joined = [note, '来源任务 ' + r.id + '\n' + r.output].filter(Boolean).join('\n')
                      set(joined.slice(0, 3000))
                      err(joined.length > 3000 ? '引用已截取前 3000 字，请核对后交付。' : '')
                    }
                  }}
                />
                <small>结果将填入下方意见，最多 3000 字。交付前请核对可分享范围。</small>
              </div>
            )}
            <textarea
              rows={4}
              value={note}
              maxLength={3000}
              aria-label="交付意见"
              placeholder={stage.hint}
              onChange={(e) => set(e.target.value)}
            />
          </section>
        ) : (
          <div className="callout">
            {stale
              ? '有新进度，请重新打开查看。'
              : stage
                ? '等待 ' +
                  stage.dept +
                  ' 处理。' +
                  (['expense', 'staff', 'vendor'].includes(f.kind) ? '财务和合同审批需要其他同事完成。' : '')
                : '全部阶段已完成，流程已归档。'}
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      {f.canAct && stage && !stale && (
        <footer className="form-actions">
          {f.step > 0 && (
            <button disabled={busy || generating || !note.trim()} onClick={() => act('return')}>
              退回上一步
            </button>
          )}
          <button
            className="primary"
            disabled={busy || generating || !note.trim()}
            onClick={() => act('advance')}
          >
            {next ? '交给' + next.dept : '确认归档'}
            <ArrowRight />
          </button>
        </footer>
      )}
    </Panel>
  )
}
