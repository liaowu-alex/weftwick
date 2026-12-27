import { useEffect, useState, useRef, type ReactNode } from 'react'
import {
  Megaphone,
  BrainCircuit,
  Wallet,
  ListTodo,
  ChartNoAxesCombined,
  FileCheck2,
  MessagesSquare,
  NotepadText,
  ChevronRight,
  X,
  Plus,
  Search,
  ArrowUpRight,
} from 'lucide-react'
import { fmt, statuses, type Tool, type Status, type Run, type Control } from './data'
import { Picker } from './Picker'
export function Brand() {
  return (
    <div className="brand">
      <img width="32" height="32" src="/mark.svg" alt="" />
      Weftwick
    </div>
  )
}
export function Icon({ tool, big = false }: { tool: Tool; big?: boolean }) {
  const I =
    {
      brief: ListTodo,
      campaign: Megaphone,
      benchmark: BrainCircuit,
      receipts: Wallet,
      orders: ChartNoAxesCombined,
      review: FileCheck2,
      tickets: MessagesSquare,
      meeting: NotepadText,
    }[tool] || NotepadText
  return (
    <span className={'agent-icon ' + tool + (big ? ' big' : '')}>
      <I />
    </span>
  )
}
export function Avatar({ name }: { name: string }) {
  return <span className={'avatar av' + (name?.charCodeAt(0) % 5 || 0)}>{name?.slice(-2)}</span>
}
export function Badge({ status }: { status: Status }) {
  return (
    <span className={'badge ' + status}>
      <i />
      {statuses[status]}
    </span>
  )
}
export function Empty({ text = '暂无匹配内容' }: { text?: string }) {
  return <div className="empty">{text}</div>
}
export function Head({ title, info, children }: { title: string; info?: string; children?: ReactNode }) {
  return (
    <section className="head">
      <div>
        <h1>{title}</h1>
        {info && <p>{info}</p>}
      </div>
      <div className="actions">{children}</div>
    </section>
  )
}
export function NewButton({ open }: { open: Control['open'] }) {
  return (
    <button className="primary" onClick={() => open({ type: 'new' })}>
      <Plus />
      发起任务
    </button>
  )
}
export function Panel({
  title,
  sub,
  close,
  children,
  wide = false,
}: {
  title: string
  sub?: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      className={wide ? 'wide' : ''}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="sheet">
        <header>
          <div>
            <h2>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          <button className="plain square" onClick={close} aria-label="关闭">
            <X />
          </button>
        </header>
        {children}
        <div className="rx-layer" />
      </div>
    </dialog>
  )
}
export function SearchBox({ value, set, hint }: { value: string; set: (v: string) => void; hint: string }) {
  return (
    <div className="search">
      <Search />
      <input aria-label={hint} placeholder={hint} value={value} onChange={(e) => set(e.target.value)} />
      {value && (
        <button className="plain" onClick={() => set('')} aria-label="清空搜索">
          <X />
        </button>
      )}
    </div>
  )
}
export function Table({ c, runs, recent = false }: { c: Control; runs: Run[]; recent?: boolean }) {
  return (
    <div className="overflow">
      <table className="runs">
        <thead>
          <tr>
            <th>任务名称</th>
            <th>智能体</th>
            <th>发起人</th>
            <th>状态</th>
            <th>发起时间</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const a = c.s.agents.find((x) => x.id === r.agentId)
            const show = () => c.open({ type: 'run', id: r.id })
            return (
              <tr key={r.id} onClick={show} className="clickable">
                <td>
                  <button className="row-name" title={r.title}>
                    {r.title || r.prompt}
                  </button>
                  {!recent && r.sample && <small className="demo">样例</small>}
                </td>
                <td>
                  {a && (
                    <span className="agent-cell">
                      <Icon tool={a.tool} />
                      {a.name}
                    </span>
                  )}
                </td>
                <td>{r.userName}</td>
                <td>
                  <Badge status={r.status} />
                </td>
                <td className="date">{fmt(r.createdAt)}</td>
                <td>
                  <ChevronRight />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!runs.length && <Empty text="这里还没有任务" />}
    </div>
  )
}
export function usePages<T>(data: T[], size = 10) {
  const [p, setP] = useState(0),
    n = Math.max(1, Math.ceil(data.length / size)),
    index = Math.min(p, n - 1)
  return {
    slice: data.slice(index * size, index * size + size),
    reset: () => setP(0),
    footer: (
      <footer className="pagination">
        <span>共 {data.length} 条</span>
        <button disabled={index === 0} onClick={() => setP(index - 1)}>
          上一页
        </button>
        {index + 1} / {n}
        <button disabled={index === n - 1} onClick={() => setP(index + 1)}>
          下一页
        </button>
      </footer>
    ),
  }
}
export function History({ c, review = false }: { c: Control; review?: boolean }) {
  const [q, setQ] = useState(''),
    [agent, setAgent] = useState('all'),
    [status, setStatus] = useState(review ? 'pending' : 'all')
  const rows = c.s.runs.filter(
    (r) =>
      (!review || c.s.agents.find((a) => a.id === r.agentId)?.approval) &&
      (agent === 'all' || agent === r.agentId) &&
      (status === 'all' || status === r.status) &&
      [r.title, r.userName, r.id, r.prompt].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  const { slice, footer, reset } = usePages(rows)
  return (
    <>
      <Head
        title={review ? '审批中心' : '任务记录'}
        info={
          review
            ? '核对输入与执行范围后再批准。本人发起的任务需要另一位负责人审批。'
            : c.s.me.role === 'member'
              ? '仅显示你发起的任务。'
              : '查看工作区内的输入、执行轨迹和结果。'
        }
      >
        {review ? (
          <button onClick={() => { location.hash = 'chat?skills' }}>
            <FileCheck2 />技能审核{c.s.pendingSkills ? ' · ' + c.s.pendingSkills + ' 项待审' : ''}
          </button>
        ) : <NewButton open={c.open} />}
      </Head>
      <div className="box">
        <div className="filters">
          <SearchBox
            value={q}
            set={(v) => {
              setQ(v)
              reset()
            }}
            hint="搜索任务、编号或发起人"
          />
          <Picker
            label="筛选智能体"
            value={agent}
            choices={[
              { id: 'all', label: '全部智能体' },
              ...c.s.agents.filter((a) => !review || a.approval).map((a) => ({ id: a.id, label: a.name })),
            ]}
            onChange={(v) => {
              setAgent(v)
              reset()
            }}
          />
          <Picker
            label="筛选状态"
            value={status}
            choices={[
              { id: 'all', label: '全部状态' },
              ...Object.entries(statuses).map(([id, label]) => ({ id, label })),
            ]}
            onChange={(v) => {
              setStatus(v)
              reset()
            }}
          />
        </div>
        <Table c={c} runs={slice} />
        {footer}
      </div>
    </>
  )
}
export function More({ onClick }: { onClick: () => void }) {
  return (
    <button className="plain link" onClick={onClick}>
      查看全部
      <ArrowUpRight />
    </button>
  )
}
