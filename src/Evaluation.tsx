import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Presentation,
  ArrowRight,
  ArrowDownToLine,
  Check,
  ChevronRight,
  FileText,
  FlaskConical,
  RotateCw,
  Sparkles,
  Workflow,
  Clock3,
  ArrowUpRight,
  ShieldCheck,
  MessagesSquare,
  ChevronDown,
  Play,
  OctagonAlert,
} from 'lucide-react'
import { api, fmt, type Control } from './data'
import { type Flow } from './process'
import { PrdBody } from './MeetingPrd'
import { suggestRework, strategyName, deltaText, type Delta, type Strategy } from './rework'
import { VersionCompare } from './VersionCompare'
import { PromptCoach, type Proposal } from './PromptCoach'
import { reportMaterial, type OfficeSeed } from './office-text'
import { getInquirySpec } from './inquiry'

type Item = {
  id: string
  text: string
  score: number
  positive: boolean
  sales: boolean
  match: boolean
  basis: string
  reason: string
  ms: number
}
type CheckRow = {
  id: string
  label: string
  input: number | null
  times: number
  expected: string
  passed: boolean
  review: number
  sales: number
}
type Report = {
  prompt?: string
  strategy?: Strategy
  comparison?: Delta
  id: string
  flowId: string
  version: number
  model: string
  datasetId: string
  startedAt: number
  finishedAt: number
  threshold: number
  rows: Item[]
  checks: CheckRow[]
  note: string
  counts: {
    tp: number
    tn: number
    fp: number
    fn: number
    correct: number
    total: number
    precision: number | null
    recall: number | null
    accuracy: number | null
    p95: number
  }
}
const pct = (v: number | null) => (v === null ? '—' : (100 * v).toFixed(1).replace(/\.0$/, '') + '%')
const route = (v: boolean) => (v ? '销售' : '人工')
function saveReport(flow: Flow, report: Report, body: string) {
  const esc = (s: string) => s.replace(/[\\\x60*_<>{}\[\]()!#|~]/gu, '\\$&').replace(/\r?\n/g, ' ')
  const { counts: n } = report
  const file = [
    '# ' + esc(flow.title) + ' · 模型评测',
    '业务单 ' + flow.id + ' · 评测编号 ' + report.id,
    report.model + ' · ' + report.datasetId + ' · ' + new Date(report.finishedAt).toISOString(),
    '评分提示词 · ' + strategyName(report.strategy),
    ...(report.comparison ? ['## 与上轮交付对照', deltaText(report.comparison)] : []),
    ...(report.comparison?.previousPrompt
      ? [
          '上轮报告 ' + (report.comparison.previousId || ''),
          '### 上轮评分提示词',
          esc(report.comparison.previousPrompt),
        ]
      : []),
    ...(report.prompt ? ['### 本轮评分提示词', esc(report.prompt)] : []),
    '## 业务验收说明',
    body.split('\n').map(esc).join('  \n'),
    '## 评测口径',
    '虚构英文询盘，按预设标签检查分派。每条询盘独立调用模型，标签和依据不进入模型。分数为模型自评，未校准。阈值 ' +
      report.threshold +
      '，达到阈值进入销售，其余转人工。小样本不代表线上质量。',
    '正确 ' +
      n.correct +
      '/' +
      n.total +
      ' · 精确率 ' +
      pct(n.precision) +
      ' · 召回率 ' +
      pct(n.recall) +
      ' · 端到端 P95 ' +
      n.p95 +
      ' ms',
    '真阳性 ' + n.tp + ' · 假阳性 ' + n.fp + ' · 真阴性 ' + n.tn + ' · 假阴性 ' + n.fn,
    '## 本地分派规则回放',
    '仅在内存中模拟，未连接实际 BMS。',
    ...report.checks.map(
      (x) =>
        x.label +
        ' · ' +
        (x.passed ? '符合' : '不符合') +
        ' · ' +
        x.times +
        ' 次请求，销售 ' +
        x.sales +
        ' 条，人工 ' +
        x.review +
        ' 条',
    ),
    '## 逐条预测',
    ...report.rows.map((x) =>
      [
        '### ' + x.id + ' · ' + (x.match ? '一致' : '需复核'),
        esc(x.text),
        '预设 ' +
          route(x.positive) +
          ' · 实际 ' +
          route(x.sales) +
          ' · 自评分 ' +
          x.score.toFixed(2) +
          ' · ' +
          x.ms +
          ' ms',
        ...(report.comparison ? ['上轮分数 ' + report.comparison.previousScores[x.id].toFixed(2)] : []),
        '标注依据　' + esc(x.basis),
        '模型依据　' + esc(x.reason),
      ].join('\n\n'),
    ),
  ].join('\n\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([file + '\n'], { type: 'text/markdown;charset=utf-8' }))
  a.download = 'Weftwick-' + flow.id.slice(0, 8) + '-评测报告.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
function Summary({ r }: { r: Report }) {
  const n = r.counts
  return (
    <div className="ev-metrics">
      <div>
        <span>分派一致率</span>
        <strong>{pct(n.accuracy)}</strong>
        <small>
          {n.correct} / {n.total} 条一致
        </small>
      </div>
      <div>
        <span>销售精确率</span>
        <strong>{pct(n.precision)}</strong>
        <small>误派销售 {n.fp} 条</small>
      </div>
      <div>
        <span>采购召回率</span>
        <strong>{pct(n.recall)}</strong>
        <small>采购转人工 {n.fn} 条</small>
      </div>
      <div>
        <span>单条延迟 P95</span>
        <strong>
          {(n.p95 / 1000).toFixed(2)}
          <em>秒</em>
        </strong>
        <small>本机 · 含模型调用</small>
      </div>
      <div className="ev-chart">
        <span>
          逐条评分 <small>阈值 {r.threshold.toFixed(2)}</small>
        </span>
        <div className="ev-bars" aria-label="模型自评分，橙色代表分派与预设不符">
          {r.rows.map((x) => (
            <i
              key={x.id}
              className={!x.match ? 'diff' : ''}
              title={x.id + ' · ' + x.score.toFixed(2)}
              style={{ height: Math.max(7, x.score * 100) + '%' }}
            />
          ))}
          <b style={{ bottom: r.threshold * 100 + '%' }} />
        </div>
        <small>橙色为待复核样本</small>
      </div>
    </div>
  )
}
function Checks({ r }: { r: Report }) {
  return (
    <div className="ev-checks">
      <h3>
        <Workflow />
        分派规则回放{' '}
        <span>
          {r.checks.filter((x) => x.passed).length} / {r.checks.length}
        </span>
      </h3>
      {r.checks.map((x) => (
        <div key={x.id} className={x.passed ? 'ev-rule' : 'ev-rule ev-bad'}>
          {x.passed ? <Check /> : <OctagonAlert />}
          <span>
            {x.input === null ? '评分超时' : x.times > 1 ? x.label : '置信度 ' + x.input.toFixed(2)}
          </span>
          <b>{x.sales ? '销售 ' + x.sales + ' 条' : '人工 ' + x.review + ' 条'}</b>
        </div>
      ))}
      <small>使用模拟响应检查分派与去重，未连接生产 BMS。</small>
    </div>
  )
}
function Results({ r }: { r: Report }) {
  const [errorsOnly, filter] = useState(false),
    [expanded, expand] = useState<string[]>([])
  const mismatches = r.rows.filter((x) => !x.match)
  const list = errorsOnly ? mismatches : r.rows
  const toggle = (id: string) =>
    expand((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  const review = (only: boolean) => {
    filter(only)
    expand(only ? mismatches.slice(0, 3).map((x) => x.id) : [])
  }
  const near = mismatches.filter((x) => x.positive && Math.round(100 * (r.threshold - x.score)) <= 5)
  const far = mismatches.filter((x) => x.positive && !near.includes(x))
  return (
    <div className="ev-layout">
      <section className="ev-pane ev-samples">
        <div className="ev-listtop">
          <h3>样本明细</h3>
          <div>
            <button
              className={!errorsOnly ? 'active' : ''}
              aria-pressed={!errorsOnly}
              onClick={() => review(false)}
            >
              全部 {r.rows.length}
            </button>
            <button
              className={errorsOnly ? 'active' : ''}
              aria-pressed={errorsOnly}
              onClick={() => review(true)}
            >
              需复核 {mismatches.length}
            </button>
          </div>
        </div>
        <div className="ev-grid ev-gridhead">
          <span>英文询盘</span>
          <span>自评分</span>
          <span>预设</span>
          <span>分派</span>
          <span>结果</span>
          <span />
        </div>
        {!list.length && <p className="ev-none">本轮没有与预设不符的样本。</p>}
        {list.map((x) => (
          <div key={x.id} className={'ev-line' + (expanded.includes(x.id) ? ' expanded' : '')}>
            <button
              type="button"
              className="ev-grid"
              aria-expanded={expanded.includes(x.id)}
              aria-label={x.id + ' ' + (x.match ? '一致' : '需复核') + ' 查看判断依据'}
              onClick={() => toggle(x.id)}
            >
              <span className="ev-text">
                <small>{x.id}</small>
                <span lang="en">{x.text}</span>
              </span>
              <b>{x.score.toFixed(2)}</b>
              <span>{route(x.positive)}</span>
              <span>{route(x.sales)}</span>
              <span className={x.match ? 'ev-yes' : 'ev-no'}>
                <i />
                {x.match ? '一致' : '需复核'}
              </span>
              <ChevronDown />
            </button>
            {expanded.includes(x.id) && (
              <div className="ev-evidence">
                {r.comparison && (
                  <div>
                    <b>前后对照</b>
                    <span>
                      {r.comparison.previousScores[x.id].toFixed(2)} → {x.score.toFixed(2)}　
                      {r.comparison.fixed.includes(x.id)
                        ? '已修正'
                        : r.comparison.regressions.includes(x.id)
                          ? '新增误判'
                          : x.match
                            ? '两轮均一致'
                            : '仍有差异'}
                    </span>
                  </div>
                )}
                <div>
                  <b>预设依据</b>
                  <span>{x.basis}</span>
                </div>
                <div>
                  <b>模型依据</b>
                  <span>{x.reason}</span>
                </div>
                <div>
                  <b>分派规则</b>
                  <span>
                    {x.score.toFixed(2)} {x.sales ? '≥' : '<'} {r.threshold.toFixed(2)}，
                    {x.sales ? '转销售跟进' : '进入人工复核'} · {x.ms} ms
                  </span>
                </div>
              </div>
            )}
          </div>
        ))}
      </section>
      <div className="ev-side">
        <section className="ev-insight">
          <h3>
            <Sparkles />
            评测助手
          </h3>
          <b>
            {mismatches.length
              ? '建议先复核 ' + mismatches.length + ' 条分派差异'
              : '样本与预设一致，建议扩大测试集'}
          </b>
          <p>
            {r.counts.fn ? '有 ' + r.counts.fn + ' 条采购询盘被转入人工队列。' : ''}
            {r.counts.fp ? '有 ' + r.counts.fp + ' 条非采购询盘被派给销售。' : ''}
            {near.length > 0 && near.length <= 3 && (
              <>{near.map((x) => x.id).join('、')} 距阈值不超过 0.05，先核对分派标准。</>
            )}
            {far.length > 0 && far.length <= 3 && (
              <>{far.map((x) => x.id).join('、')} 得分较低，核对模型遗漏了哪些采购信号。</>
            )}
          </p>
          <p>虚构样本，分数未经校准，暂不能据此决定上线。</p>
          {mismatches.length > 0 && (
            <button
              className="plain link"
              onClick={() => {
                review(!errorsOnly)
                document.querySelector('.ev-samples')?.scrollIntoView({ block: 'nearest' })
              }}
            >
              {errorsOnly ? '查看全部样本' : '查看分派差异'}
              <ArrowUpRight />
            </button>
          )}
        </section>
        <Checks r={r} />
        <div className="ev-foot">
          <Clock3 /> {fmt(r.finishedAt)} 完成 · {Math.round((r.finishedAt - r.startedAt) / 1000)} 秒
        </div>
      </div>
    </div>
  )
}
function HistoryBlock({ flow }: { flow: Flow }) {
  return (
    <div className="ev-layout">
      <section className="ev-pane ev-history">
        <h3>技术部交接意见</h3>
        <pre>
          {flow.history.filter((x) => x.stage === '研发拆解' && x.action === 'advance').at(-1)?.note ||
            '暂无意见'}
        </pre>
        <details>
          <summary>查看产品需求文档</summary>
          <PrdBody markdown={flow.description} />
        </details>
        {flow.meeting && (
          <details>
            <summary>查看企微纪要</summary>
            <pre>{flow.meeting.transcript}</pre>
          </details>
        )}
      </section>
      <section className="ev-pane ev-log">
        <h3>流转记录</h3>
        {flow.history
          .slice()
          .reverse()
          .map((x, i) => (
            <details key={i}>
              <summary>
                {x.by} · {x.dept}
                <small>
                  {fmt(x.time)}　{x.stage}
                  {x.action === 'return' ? ' · 退回' : ''}
                </small>
              </summary>
              <pre>{x.note}</pre>
            </details>
          ))}
      </section>
    </div>
  )
}

function StrategyPicker({ value, set }: { value: Strategy; set: (v: Strategy) => void }) {
  return (
    <div className="ev-choice">
      <b>评分提示词</b>
      <div className="ev-options" role="group" aria-label="评分提示词">
        <button aria-pressed={value === 'baseline'} onClick={() => set('baseline')}>
          原版
        </button>
        <button aria-pressed={value === 'intent-v2'} onClick={() => set('intent-v2')}>
          采购意向增强版
        </button>
      </div>
      <p>
        {value === 'baseline'
          ? '沿用原版评分指令，检查相同输入下的重复表现。'
          : '识别机构采购和明确下单意向，区分询价、研究和售后。只调整提示词，模型与阈值不变。'}
      </p>
    </div>
  )
}
function MarketIssues({ r }: { r: Report }) {
  const issues = r.rows.filter((x) => !x.match)
  return (
    <>
      <h3>
        <ShieldCheck />
        业务验收{' '}
        <small>
          报告 {r.id.slice(0, 8)}　·　{r.counts.correct}/{r.counts.total} 条一致
        </small>
      </h3>
      {issues.map((x) => (
        <details key={x.id} className="ev-case">
          <summary>
            <span>{x.id}</span> {x.basis}{' '}
            <em>
              {x.score.toFixed(2)}　应分派至{route(x.positive)}，实际{route(x.sales)}
            </em>
          </summary>
          <p lang="en">{x.text}</p>
          <p>模型依据　{x.reason}</p>
        </details>
      ))}
      {!issues.length && <p>本轮分派与预设一致，仍需核对实际业务要求。</p>}
      {r.comparison && <p>{deltaText(r.comparison)}</p>}
    </>
  )
}

export function Evaluation({ c, flow, close, onOffice, compare }: { compare?: boolean; c: Control; flow: Flow; close: () => void; onOffice: (input: OfficeSeed) => void }) {
  const path = 'flows/' + flow.id
  const last = flow.history.at(-1)
  const returned = flow.step === 2 && last?.stage === '业务验收' && last.action === 'return'
  const [strategy, setStrategy] = useState<Strategy>('baseline')
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [draft, edit] = useState('')
  const [coaching, coach] = useState(false)
  const [decision, decide] = useState<'advance' | 'return' | null>(null)
  const [rework, writeRework] = useState('')
  const active = flow.step === 2,
    market = flow.step === 3 && flow.canAct && c.s.me.department === flow.dept
  const [tab, view] = useState<'result' | 'source' | 'handoff' | 'coach' | 'compare'>('result')
  const [r, report] = useState<Report | null>(null),
    [note, setNote] = useState(''),
    [error, err] = useState('')
  const [loading, load] = useState(true),
    [busy, wait] = useState(false),
    [sending, send] = useState(false),
    [elapsed, tick] = useState(0),
    [retry, confirmRetry] = useState(false)
  const spec = getInquirySpec(flow.description)!
  const next = active ? flow.dept : '算法中心'
  const opinion = flow.history.filter((x) => x.stage === '算法评测' && x.action === 'advance').at(-1)
  useEffect(() => {
    let valid = true
    window.scrollTo(0, 0)
    api<{ report: Report | null }>(path + '/evaluation')
      .then(({ report: value }) => {
        if (valid) {
          report(value)
          if(compare && value?.comparison) view('compare')
          setStrategy(value?.strategy === 'intent-v2' ? 'intent-v2' : 'baseline')
          setNote(active ? value?.note || '' : '')
        }
      })
      .catch((e) => {
        if (valid) err(e.message)
      })
      .finally(() => {
        if (valid) load(false)
      })
    return () => {
      valid = false
    }
  }, [path, active])
  useEffect(() => {
    if (!busy) return
    const at = Date.now()
    const timer = window.setInterval(() => tick(Math.floor((Date.now() - at) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [busy])
  async function propose() {
    if (!returned || pending) return
    err('')
    confirmRetry(false)
    if (!proposal) {
      coach(true)
      try {
        const p = await api<Proposal>(path + '/prompt-proposal', { version: flow.version })
        setProposal(p)
        edit(p.candidate)
      } catch (e) {
        err((e as Error).message)
        return
      } finally {
        coach(false)
      }
    }
    view('coach')
    window.scrollTo(0, 0)
  }
  async function run(assisted = false) {
    if (busy || sending || coaching || !active) return
    if (assisted && (!returned || !proposal || draft.trim().length < 80 || draft.length > 1400)) return
    wait(true)
    tick(0)
    err('')
    confirmRetry(false)
    view('result')
    try {
      const result = await api<Report>(path + '/evaluation', {
        version: flow.version,
        ...(assisted ? { strategy: 'assisted', prompt: draft.trim() } : returned ? { strategy } : {}),
      })
      report(result)
      setNote(result.note)
      if (result.comparison) view('compare')
      window.scrollTo(0, 0)
    } catch (e) {
      if (assisted) view('coach')
      err((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function commit(action: 'return' | 'advance') {
    const feedback = market && action === 'return' ? rework : note
    if (
      sending ||
      busy ||
      !feedback.trim() ||
      tab !== 'handoff' ||
      !r ||
      (!active && (!market || decision !== action))
    )
      return
    err('')
    send(true)
    try {
      await c.mutate(
        path + '/advance',
        {
          version: flow.version,
          action,
          note: feedback.trim(),
          ...(active && action === 'advance' ? { evaluationId: r.id } : {}),
        },
        action === 'return' ? '已退回上一步' : active ? '已交给' + next + '验收' : '已验收归档',
      )
      close()
    } catch (e) {
      err((e as Error).message)
    } finally {
      send(false)
    }
  }
  const pending = loading || busy || sending || coaching
  const coachButton = (
    <button className="ev-coach" onClick={propose} disabled={pending}>
      <Sparkles />
      {coaching ? '正在起草建议…' : proposal ? '查看提示词草稿' : '智能体优化提示词'}
    </button>
  )
  const classic = () => c.open({ type: 'flow', id: flow.id, classic: true })
  const actionText = active ? '核对回交内容' : '填写验收意见'
  const openReview = () => {
    view('handoff')
    window.scrollTo(0, 0)
  }
  return (
    <div className="ev">
      <div className="ev-topline">
        <button className="plain" onClick={close}>
          <ArrowLeft />
          返回工作台
        </button>
        <span>{flow.id.slice(0, 8)}</span>
        <i />
        {flow.owner} 发起
        <i />
        {flow.priority}
      </div>
      <div className="ev-title">
        <div>
          <h1>{flow.title}</h1>
          <span className="ev-stage">{active ? '算法评测' : flow.step === 3 ? '业务验收' : '已归档'}</span>
        </div>
        <div className="ev-tools">
          {!active && r && tab !== 'handoff' && (
            <button disabled={pending} onClick={() => onOffice(reportMaterial(flow, r))}>
              <Presentation /> 制作汇报
            </button>
          )}
          {returned && r && tab !== 'coach' && coachButton}
          {active && r && tab !== 'coach' && (
            <button onClick={() => confirmRetry(true)} disabled={pending}>
              <RotateCw />
              重新评测
            </button>
          )}
          {r && (
            <button
              onClick={() => saveReport(flow, r, active ? note : opinion?.note || r.note)}
              disabled={pending}
            >
              <ArrowDownToLine />
              导出报告
            </button>
          )}
          {r && (active || market) && tab !== 'coach' && tab !== 'handoff' && (
            <button className="primary" disabled={pending} onClick={openReview}>
              {actionText}
              <ArrowRight />
            </button>
          )}
        </div>
      </div>
      <div className="ev-tabs">
        <button className={tab === 'result' ? 'active' : ''} onClick={() => view('result')}>
          模型评测
        </button>
        {proposal && !r && (
          <button
            className={tab === 'coach' ? 'active' : ''}
            onClick={() => view('coach')}
            disabled={pending}
          >
            提示词草稿
          </button>
        )}
        {r?.comparison && (
          <button className={tab === 'compare' ? 'active' : ''} onClick={() => view('compare')}>
            版本对比
          </button>
        )}
        <button className={tab === 'source' ? 'active' : ''} onClick={() => view('source')}>
          需求与交接
        </button>
        {r && (
          <button className={tab === 'handoff' ? 'active' : ''} onClick={openReview}>
            {active ? '回交' + next : '验收意见'}
          </button>
        )}
        <small>{active ? '仅自己可见 · 尚未回交' : flow.step === 3 ? '等待业务验收' : '验收已结束'}</small>
      </div>
      {error && (
        <p className="ev-error" role="alert">
          {error}
        </p>
      )}
      {retry && (
        <div className="ev-ask">
          <div>
            重新评测成功后会替换本轮私有草稿。
            {returned && (
              <>
                <div className="ev-choice">
                  <b>调整评分提示词</b>
                  {coachButton}
                </div>
                <details>
                  <summary>或使用预设提示词</summary>
                  <StrategyPicker value={strategy} set={setStrategy} />
                  <div className="ev-begin">
                    <button onClick={() => run()} disabled={pending}>
                      <Play />
                      按预设重新评测
                    </button>
                  </div>
                </details>
              </>
            )}
          </div>
          <button onClick={() => confirmRetry(false)}>取消</button>
          <button onClick={() => run()} disabled={pending}>
            确认重跑
          </button>
        </div>
      )}
      {tab === 'coach' && proposal && returned ? (
        <PromptCoach
          proposal={proposal}
          draft={draft}
          edit={edit}
          pending={pending}
          existing={!!r}
          threshold={spec.threshold}
          back={() => view('result')}
          run={() => run(true)}
        />
      ) : tab === 'compare' && r?.comparison ? (
        <VersionCompare key={r.id} report={r} />
      ) : tab === 'source' ? (
        <HistoryBlock flow={flow} />
      ) : loading ? (
        <div className="ev-none" role="status">
          正在读取评测报告…
        </div>
      ) : tab === 'handoff' && r ? (
        <div className="ev-layout ev-send">
          <section className="ev-pane ev-form">
            {market ? (
              <MarketIssues r={r} />
            ) : (
              <h3>
                <MessagesSquare />
                {active ? '算法中心 → ' + next + ' · 业务验收' : '算法中心交付意见'}
              </h3>
            )}
            {!active &&
              (market ? (
                <details>
                  <summary>查看算法中心交付意见 · {opinion?.by}</summary>
                  <pre>{opinion?.note}</pre>
                </details>
              ) : (
                <pre>{opinion?.note}</pre>
              ))}
            {market && (
              <>
                <div className="ev-choice">
                  <b>验收决定</b>
                  <div className="ev-options" role="group" aria-label="验收决定">
                    <button
                      aria-pressed={decision === 'return'}
                      disabled={pending}
                      onClick={() => decide('return')}
                    >
                      退回优化
                    </button>
                    <button
                      aria-pressed={decision === 'advance'}
                      disabled={pending}
                      onClick={() => decide('advance')}
                    >
                      验收通过
                    </button>
                  </div>
                  {decision !== 'advance' && r.rows.some((x) => !x.match) && !rework.trim() && (
                    <button
                      className="plain link ev-draft"
                      disabled={pending}
                      onClick={() => {
                        decide('return')
                        writeRework(suggestRework(r))
                      }}
                    >
                      <Sparkles />
                      根据差异起草退回意见
                    </button>
                  )}
                </div>
                {decision ? (
                  <>
                    <label>
                      {decision === 'return' ? '退回意见' : '验收意见'}
                      <textarea
                        aria-label={decision === 'return' ? '退回意见' : '验收意见'}
                        rows={6}
                        maxLength={3000}
                        disabled={pending}
                        value={decision === 'return' ? rework : note}
                        onChange={(e) =>
                          decision === 'return' ? writeRework(e.target.value) : setNote(e.target.value)
                        }
                        placeholder={
                          decision === 'return'
                            ? '写明哪些样本不符合要求，以及如何复测。'
                            : '说明验收依据及结论。'
                        }
                      />
                    </label>
                    <small>
                      {decision === 'return'
                        ? '提交后原单返回算法中心，算法中心需要重新评测并提交新报告。'
                        : '确认后原单归档，不能继续退回。'}
                    </small>
                  </>
                ) : (
                  <p className="ev-prompt">核对样本及规则后选择验收决定。选择后仍需填写意见并确认提交。</p>
                )}
                <div className="ev-send-actions">
                  <button disabled={pending} onClick={() => view('result')}>
                    返回报告
                  </button>
                  {decision && (
                    <button
                      className="primary"
                      disabled={pending || !(decision === 'return' ? rework : note).trim()}
                      onClick={() => commit(decision)}
                    >
                      {decision === 'return' ? '退回算法中心' : '确认验收并归档'}
                      <ArrowRight />
                    </button>
                  )}
                </div>
              </>
            )}
            {active && (
              <>
                <label>
                  {active ? '回交说明' : '验收意见'}
                  <textarea
                    aria-label={active ? '回交说明' : '验收意见'}
                    rows={active ? 12 : 5}
                    maxLength={3000}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    disabled={pending}
                    placeholder={active ? '写明评测结论和待确认事项' : '请填写验收结论，退回时请说明原因。'}
                  />
                </label>
                <small>
                  {note.length} / 3000　意见随提交保存。
                  {active ? '原始需求、评测明细和规则回放将一起交付。' : '确认验收会将需求归档。'}
                </small>
                <div className="ev-send-actions">
                  <button disabled={pending} onClick={() => view('result')}>
                    返回报告
                  </button>
                  <button disabled={pending || !note.trim()} onClick={() => commit('return')}>
                    退回{active ? '技术部' : '算法中心'}
                  </button>
                  <button
                    disabled={pending || !note.trim()}
                    className="primary"
                    onClick={() => commit('advance')}
                  >
                    {active ? '确认交给' + next + '验收' : '确认验收并归档'}
                    <ArrowRight />
                  </button>
                </div>
              </>
            )}
          </section>
          <div className="ev-side">
            <section className="ev-insight">
              <h3>
                <ShieldCheck />
                {market ? '验收提示' : '验收范围'}
              </h3>
              <p>
                {market && r.counts.fn > 0
                  ? '共有 ' +
                    (r.counts.tp + r.counts.fn) +
                    ' 条采购询盘，其中 ' +
                    r.counts.fn +
                    ' 条进入人工队列。请先核对这些分派是否符合业务要求。'
                  : '核对样本的预设标签、模型分派与规则。'}
                虚构样本与规则回放不能替代生产联调。
              </p>
            </section>
            <Checks r={r} />
          </div>
        </div>
      ) : busy ? (
        <div className="ev-running" role="status">
          <Sparkles />
          <h2>正在逐条评测采购意向</h2>
          <p>Qwen3 4B 独立读取每条虚构询盘。预设标签仅用于核对结果。</p>
          <div />
          <small>已用 {elapsed} 秒 · 请保留页面，完成后自动保存报告</small>
        </div>
      ) : r ? (
        <>
          <div className="ev-meta">
            <FlaskConical />
            本机 Qwen3 4B
            <i />
            <span>{r.datasetId}</span>
            {r.strategy && <span> · {strategyName(r.strategy)}</span>}
            <i />
            虚构样本 {r.rows.length} 条<i />
            阈值 ≥ {r.threshold.toFixed(2)}
            <span className="ev-ref">报告 {r.id.slice(0, 8)}</span>
          </div>
          {r.comparison && (
            <div className="ev-delta">
              <b>
                与上轮交付对照　{r.comparison.correctBefore}/{r.counts.total} → {r.counts.correct}/
                {r.counts.total}
              </b>
              <span>{deltaText(r.comparison)}</span>
              <button className="plain link" onClick={() => view('compare')}>
                查看版本对比
                <ArrowRight />
              </button>
            </div>
          )}
          <Summary r={r} />
          <Results r={r} />
        </>
      ) : active ? (
        <div className="ev-layout ev-pre">
          <section className="ev-pane">
            <h3>
              <Sparkles />
              {returned ? '按验收意见重新评测' : '评测采购意向分派'}
            </h3>
            <p>
              {last?.dept}
              {returned ? '退回' : '交接'} · {last?.by}
            </p>
            <pre>{returned ? last?.note : last?.note.split('技术部拟实施')[0].trim()}</pre>
            {returned && (
              <>
                <div className="ev-choice">
                  <b>调整评分提示词</b>
                  {coachButton}
                </div>
                <details>
                  <summary>或使用预设提示词</summary>
                  <StrategyPicker value={strategy} set={setStrategy} />
                  <div className="ev-begin">
                    <button onClick={() => run()} disabled={pending}>
                      <Play />
                      按预设重新评测
                    </button>
                  </div>
                </details>
              </>
            )}
            <div className="ev-config">
              <span>
                本机模型<b>Qwen3 4B</b>
              </span>
              <span>
                评测集<b>12 条虚构英文询盘</b>
              </span>
              <span>
                销售队列<b>评分 ≥ {spec.threshold.toFixed(2)}</b>
              </span>
            </div>
            <div className="ev-begin">
              {!returned && (
                <button className="primary" disabled={pending} onClick={() => run()}>
                  <Play />
                  开始模型评测
                </button>
              )}
              <button className="plain link" onClick={classic}>
                手动处理或退回
              </button>
            </div>
          </section>
          <div className="ev-side">
            <section className="ev-insight">
              <h3>
                <FlaskConical />
                {returned ? '提示词优化' : '评测方法'}
              </h3>
              <p>
                {returned
                  ? '从上轮误判中归纳通用问题，由本机模型起草新提示词。可先核对原文、修改建议，再按原阈值复测。评分时不提供退回意见或答案。'
                  : '本机模型逐条打分，不读取预设标签。助手对照标签计算一致率、精确率和召回率，列出需复核的样本。'}
              </p>
            </section>
            <section className="ev-checks">
              <h3>
                <Workflow />
                单独回放分派规则
              </h3>
              <p>模拟达到阈值、低于阈值、评分超时、重复请求四种情况。不会调用生产系统。</p>
            </section>
          </div>
        </div>
      ) : (
        <div className="ev-none">
          本单未附结构化评测报告。<button onClick={classic}>打开原单</button>
        </div>
      )}
    </div>
  )
}
