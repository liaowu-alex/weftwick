import { useId, useState } from 'react'
import { CalendarDays, Activity, CheckCheck, Users, ClipboardCheck } from 'lucide-react'
import { Picker } from './Picker'
import { Head, NewButton, More, Table, Empty } from './ui'
import type { Control, Run } from './data'
const colors = ['#6657f0', '#33b9a9', '#579df5', '#f5ab44', '#c689f7', '#95a1bc']
const byDay = (t: number) => new Date(t).setHours(0, 0, 0, 0)
const count = (rows: Run[], status: string) => rows.filter((r) => r.status === status).length
function Line({
  values,
  color,
  height = 42,
  chart = false,
  top,
}: {
  values: number[]
  color: string
  height?: number
  chart?: boolean
  top?: number
}) {
  const id = useId(),
    w = chart ? 640 : 118,
    ceiling = top || Math.max(1, ...values) * 1.08
  const points = values.map((v, i) => [(i * w) / (values.length - 1), height * (1 - v / ceiling)])
  const path = points
    .map(([x, y], i) => {
      if (!i) return 'M0 ' + y
      const [a, b] = points[i - 1],
        d = (x - a) * 0.4
      return 'C ' + (a + d) + ' ' + b + ' ' + (x - d) + ' ' + y + ' ' + x + ' ' + y
    })
    .join(' ')
  return (
    <svg
      viewBox={'0 0 ' + w + ' ' + height}
      preserveAspectRatio="none"
      className={chart ? 'bigline' : 'spark'}
      aria-hidden
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={color} stopOpacity=".19" />
          <stop offset="1" stopColor={color} stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path d={path + 'L' + w + ' ' + height + 'H0Z'} fill={'url(#' + id + ')'} />
      <path
        d={path}
        stroke={color}
        fill="none"
        strokeWidth={chart ? 2.5 : 1.7}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
function Trend({ days, series }: { days: number[]; series: Run[][] }) {
  const [focus, setFocus] = useState(-1)
  const values = series.map((r) => r.length)
  const top = Math.max(4, Math.ceil(Math.max(...values) / 4) * 4)
  const day = (t: number) => {
    const d = new Date(t)
    return d.getMonth() + 1 + '/' + d.getDate()
  }
  return (
    <div className="box trend">
      <div className="box-title">
        <h2>任务趋势</h2>
        <span className="legend">
          <i />
          发起任务数
        </span>
      </div>
      <div className="plot">
        {[0, 1, 2, 3, 4].map((i) => (
          <div className="axis" key={i} style={{ top: i * 25 + '%' }}>
            <span>{top - (i * top) / 4}</span>
          </div>
        ))}
        <Line values={values} color={colors[0]} height={170} top={top} chart />
        {days.map((t, i) => (
          <button
            key={t}
            style={{ left: (i / (days.length - 1)) * 100 + '%', width: 100 / (days.length - 1) + '%' }}
            className={'tick ' + (focus === i ? 'focused' : '')}
            aria-label={day(t) + ' 发起 ' + values[i] + ' 个任务'}
            onMouseEnter={() => setFocus(i)}
            onMouseLeave={() => setFocus(-1)}
            onFocus={() => setFocus(i)}
            onBlur={() => setFocus(-1)}
            onClick={() => setFocus(i)}
          >
            <span>{day(t)}</span>
            {focus === i && (
              <>
                <i style={{ top: 100 - (values[i] / top) * 100 + '%' }} />
                <b className={i >= days.length / 2 ? 'tip-left' : ''}>
                  {day(t)}
                  <br />
                  发起 {values[i]} · 完成 {count(series[i], 'success')}
                </b>
              </>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
function Share({ runs, c }: { runs: Run[]; c: Control }) {
  const data = c.s.agents
    .map((a) => ({ name: a.name, n: runs.filter((r) => r.agentId === a.id).length }))
    .filter((d) => d.n > 0)
    .sort((a, b) => b.n - a.n)
  const parts =
    data.length > 5
      ? [...data.slice(0, 4), { name: '其他', n: data.slice(4).reduce((s, i) => s + i.n, 0) }]
      : data
  let consumed = 0
  return (
    <div className="box share">
      <div className="box-title">
        <h2>智能体调用分布</h2>
        <More onClick={() => c.nav('agents')} />
      </div>
      {runs.length ? (
        <div className="breakdown">
          <div className="wheel">
            <svg viewBox="0 0 128 128" aria-hidden>
              {parts.map(({ n }, i) => {
                const v = (100 * n) / runs.length,
                  offset = consumed
                consumed += v
                return (
                  <circle
                    key={i}
                    cx="64"
                    cy="64"
                    r="55"
                    fill="none"
                    stroke={colors[i]}
                    strokeWidth="16"
                    strokeDasharray={Math.max(0.18, v - (parts.length > 1 ? 0.65 : 0)) + ' 100'}
                    strokeDashoffset={-offset}
                    pathLength="100"
                    transform="rotate(-90 64 64)"
                  />
                )
              })}
            </svg>
            <div>
              <strong>{runs.length}</strong>
              <span>总调用</span>
            </div>
          </div>
          <ul>
            {parts.map(({ name, n }, i) => (
              <li key={i}>
                <i style={{ background: colors[i] }} />
                <span title={name}>{name}</span>
                <b>{n}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <Empty text="所选期间没有任务" />
      )}
    </div>
  )
}
export function Overview({ c }: { c: Control }) {
  const [range, setRange] = useState('14'),
    [samples, setSamples] = useState(true)
  const n = Number(range),
    today = new Date()
  const days = Array.from({ length: n }, (_, i) =>
    byDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + i + 1 - n).getTime()),
  )
  const pool = c.s.runs.filter((r) => samples || !r.sample),
    runs = pool.filter((r) => r.createdAt >= days[0]),
    series = days.map((d) => runs.filter((r) => byDay(r.createdAt) === d))
  const unique = (rows: Run[]) => new Set(rows.map((r) => r.userId)).size
  const done = (rows: Run[]) => count(rows, 'success')
  const rate = (rows: Run[]) => {
    const total = done(rows) + count(rows, 'failed')
    return total ? Math.round((done(rows) / total) * 1000) / 10 : 0
  }
  const metrics = [
    { label: '任务总数', v: runs.length, line: series.map((r) => r.length), I: Activity },
    {
      label: '执行成功率',
      v: done(runs) + count(runs, 'failed') ? rate(runs) + '%' : '—',
      line: series.map(rate),
      I: CheckCheck,
    },
    { label: '活跃成员', v: unique(runs), line: series.map(unique), I: Users },
    {
      label: '待审批',
      v: count(runs, 'pending'),
      line: series.map((r) => count(r, 'pending')),
      I: ClipboardCheck,
    },
  ]
  return (
    <>
      <Head title="运行概览">
        {c.s.runs.some((r) => r.sample) && (
          <button className="scope plain" onClick={() => setSamples((v) => !v)}>
            {samples ? '含样例数据' : '仅实际任务'}
          </button>
        )}
        <Picker
          label="数据范围"
          icon={<CalendarDays />}
          value={range}
          onChange={setRange}
          choices={[
            { id: '7', label: '近 7 天' },
            { id: '14', label: '近 14 天' },
          ]}
        />
        <NewButton open={c.open} />
      </Head>
      <div className="box metrics">
        {metrics.map(({ label, v, line, I }, i) => (
          <div key={label} className="stat">
            <div>
              <span>
                <I />
                {label}
              </span>
              <strong>{v}</strong>
            </div>
            <Line values={line} color={colors[i]} />
          </div>
        ))}
      </div>
      <section className="charts">
        <Trend days={days} series={series} />
        <Share runs={runs} c={c} />
      </section>
      <section className="box recent">
        <div className="box-title">
          <h2>最近任务</h2>
          <More onClick={() => c.nav('runs')} />
        </div>
        <Table c={c} runs={runs.slice(0, 6)} recent />
      </section>
      <div className="footnote">
        按发起时间统计，成功率仅计入执行结束的任务。
        {c.s.runs.some((r) => r.sample) && (
          <button className="plain link" onClick={() => setSamples((v) => !v)}>
            {samples ? '已含样例 · 仅看实际任务' : '显示样例数据'}
          </button>
        )}
      </div>
    </>
  )
}
