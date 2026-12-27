import { useState } from 'react'
import { ArrowRight, ChevronDown, FileText, GitCompareArrows } from 'lucide-react'
import './version-compare.css'

type Case = {
  id: string
  text: string
  score: number
  positive: boolean
  basis: string
  reason: string
}
type Report = {
  id: string
  datasetId: string
  threshold: number
  prompt?: string
  rows: Case[]
  comparison?: {
    previousScores: Record<string, number>
    previousId?: string
    previousPrompt?: string
  }
}

const destination = (sale: boolean) => (sale ? '销售' : '人工')
const rate = (value: number, total: number) =>
  total ? ((value * 100) / total).toFixed(1).replace(/\.0$/, '') + '%' : '—'
const titles = { fixed: '已修正', missed: '仍有差异', newError: '新增误判', same: '均一致' }

function summarize(rows: Case[], sales: (row: Case) => boolean) {
  const correct = rows.filter((x) => sales(x) === x.positive).length
  const selected = rows.filter(sales)
  const tp = selected.filter((x) => x.positive).length
  const target = rows.filter((x) => x.positive).length
  return [
    { text: correct + '/' + rows.length, detail: rate(correct, rows.length) },
    { text: rate(tp, selected.length), detail: tp + '/' + selected.length },
    { text: rate(tp, target), detail: tp + '/' + target },
  ]
}

function Prompt({ title, text, other }: { title: string; text?: string; other?: string }) {
  const split = (value: string) => value.split(/(?<=[.!?。？！])(?=\s|[^\x00-\x7f])/u)
  const reference = new Set(split(other || '').map((s) => s.trim()))
  return (
    <div>
      <b>{title}</b>
      <p>
        {text
          ? split(text).map((sentence, i) =>
              other && !reference.has(sentence.trim()) ? <mark key={i}>{sentence}</mark> : sentence,
            )
          : '未记录原文'}
      </p>
    </div>
  )
}

export function VersionCompare({ report }: { report: Report }) {
  const [all, setAll] = useState(false)
  const { comparison: prior, rows, threshold } = report
  if (
    !prior ||
    !rows.length ||
    rows.some((x) => !Number.isFinite(prior.previousScores[x.id]) || !Number.isFinite(x.score))
  )
    return <p className="ev-none">缺少同一评测集的完整上轮结果，暂时无法对照。</p>
  const previous = (x: Case) => prior.previousScores[x.id] >= threshold
  const current = (x: Case) => x.score >= threshold
  const before = summarize(rows, previous)
  const after = summarize(rows, current)
  const status = (x: Case) =>
    previous(x) === x.positive
      ? current(x) === x.positive
        ? 'same'
        : 'newError'
      : current(x) === x.positive
        ? 'fixed'
        : 'missed'
  const focus = rows.filter((x) => status(x) !== 'same')
  const showAll = all || !focus.length
  const renderRows = showAll ? rows : focus
  return (
    <div className="vc">
      <div className="vc-meta">
        <GitCompareArrows />
        上轮交付 {prior.previousId?.slice(0, 8)} <ArrowRight /> 本轮 {report.id.slice(0, 8)}
        <span>
          {report.datasetId}　·　{rows.length} 条虚构询盘　·　阈值 ≥ {threshold.toFixed(2)}
        </span>
      </div>
      <div className="vc-metrics">
        {['分派一致数', '销售精确率', '采购召回率'].map((name, i) => (
          <div key={name}>
            <span>{name}</span>
            <div className="vc-values">
              <strong>{before[i].text}</strong>
              <ArrowRight />
              <strong>{after[i].text}</strong>
            </div>
            <span>
              {before[i].detail} → {after[i].detail}
            </span>
          </div>
        ))}
        <div className="vc-counts">
          {(['fixed', 'missed', 'newError'] as const).map((key) => (
            <div className={key} key={key}>
              <span>{titles[key]}</span>
              <strong>{focus.filter((x) => status(x) === key).length}</strong>
            </div>
          ))}
        </div>
      </div>
      <section className="ev-pane">
        <div className="ev-listtop">
          <h3>分派对照</h3>
          <div>
            <button
              type="button"
              disabled={!focus.length}
              className={!showAll ? 'active' : ''}
              aria-pressed={!showAll}
              onClick={() => setAll(false)}
            >
              重点样本 {focus.length}
            </button>
            <button
              type="button"
              className={showAll ? 'active' : ''}
              aria-pressed={showAll}
              onClick={() => setAll(true)}
            >
              全部样本 {rows.length}
            </button>
          </div>
        </div>
        <div className="vc-row vc-head">
          <span>询盘与预设依据</span>
          <span>预设</span>
          <span>上轮交付</span>
          <span>本轮复测</span>
          <span>变化</span>
        </div>
        {renderRows.map((x) => (
          <details key={x.id} className="vc-item">
            <summary className="vc-row">
              <span className="vc-name">
                <small>{x.id}</small>
                {x.basis}
              </span>
              <span>{destination(x.positive)}</span>
              <span>
                {prior.previousScores[x.id].toFixed(2)} <em>{destination(previous(x))}</em>
              </span>
              <span>
                {x.score.toFixed(2)} <em>{destination(current(x))}</em>
              </span>
              <span className={status(x)}>{titles[status(x)]}</span>
              <ChevronDown />
            </summary>
            <div className="vc-detail">
              <p lang="en">{x.text}</p>
              <p>本轮模型依据　{x.reason}</p>
              <p>分派规则　自评分达到 {threshold.toFixed(2)} 时交给销售，其余转人工复核。</p>
            </div>
          </details>
        ))}
      </section>
      <details className="vc-prompts ev-pane" open>
        <summary>
          <FileText />
          提示词原文对照
          {prior.previousPrompt && report.prompt && (
            <small>{prior.previousPrompt === report.prompt ? '两版相同' : '高亮两版中不同的句子'}</small>
          )}
          <ChevronDown />
        </summary>
        <div className="vc-pair">
          <Prompt title="上轮交付" text={prior.previousPrompt} other={report.prompt} />
          <Prompt title="本轮复测" text={report.prompt} other={prior.previousPrompt} />
        </div>
      </details>
    </div>
  )
}
