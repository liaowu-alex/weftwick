import { ArrowRight, Columns2 } from 'lucide-react'
import type { Revision } from './office-text'
import { slideDiff } from './slide-diff'
import './slide-changes.css'

type Props = { before: Revision; after: Revision; person: (id: string) => string; focusPage?: number }

function lines(text: string) {
  return text.split(/\r?\n/).map((line, i) => (i === 0 ? line.replace(/^##[ \t]+/, '') : line))
}

function SlideText({ text, other }: { text: string; other?: string }) {
  if (!text) return <span className="sc-muted">此版本无该页</span>
  const previous = other === undefined ? null : lines(other)
  return (
    <div className="sc-copy">
      {lines(text).map((line, i) => (
        <div key={i}>
          {previous && previous[i] !== line && line.trim() ? <mark>{line}</mark> : line || <br />}
        </div>
      ))}
    </div>
  )
}

function pageList(indices: number[]) {
  const runs: string[] = []
  for (let first = 0, i = 0; i < indices.length; i++) {
    if (indices[i + 1] === indices[i] + 1) continue
    runs.push(first === i ? String(indices[i]) : indices[first] + '–' + indices[i])
    first = i + 1
  }
  return '第 ' + runs.join('、') + ' 页'
}

export function SlideChanges({ before, after, person, focusPage }: Props) {
  const { pages, changedCount } = slideDiff(before.content, after.content)
  const same = pages.filter((page) => !page.changed && page.index !== focusPage)
  const changed = pages.filter((page) => page.changed)
  const visible = pages
    .filter((page) => page.changed || page.index === focusPage)
    .sort((a, b) => Number(b.index === focusPage) - Number(a.index === focusPage))
  const fields = [
    ['title', '文件标题'],
    ['source', '来源资料'],
    ['brief', '制作要求'],
  ] as const
  const author = (rev: Revision) => 'V' + rev.version + ' · ' + person(rev.authorId)
  return (
    <section className="slide-changes" aria-label="幻灯片版本对比">
      <div className="sc-heading">
        <Columns2 size={16} aria-hidden />
        <strong>版本对比</strong>
        <span>{author(before)}</span>
        <ArrowRight size={14} aria-label="到" />
        <span>{author(after)}</span>
      </div>
      <div className="sc-info">
        {changedCount > 0
          ? changedCount === 1
            ? '仅第 ' + changed[0].index + ' 页有变化'
            : changedCount + ' 页内容有变化'
          : before.content === after.content
            ? '幻灯片内容未变'
            : '原稿有调整，未检测到页内差异'}
      </div>
      {visible.map(({ index, oldText, newText, changed: hasChange }) => (
        <div className="sc-page" key={index}>
          <strong>
            第 {index} 页 · {!hasChange ? '未改动' : !oldText ? '新增' : !newText ? '移除' : '修改'}
          </strong>
          <div className="sc-columns">
            <div>
              <div className="sc-label">原文 · {author(before)}</div>
              <SlideText text={oldText} other={newText} />
            </div>
            <div>
              <div className="sc-label">修改后 · {author(after)}</div>
              <SlideText text={newText} other={oldText} />
            </div>
          </div>
        </div>
      ))}
      {fields.map(
        ([key, label]) =>
          before[key] !== after[key] && (
            <details key={key}>
              <summary>{label}已修改</summary>
              <div className="sc-columns">
                {[before, after].map((rev) => (
                  <div key={rev.version}>
                    <div className="sc-label">{author(rev)}</div>
                    <div className="sc-field">{rev[key] || '未填写'}</div>
                  </div>
                ))}
              </div>
            </details>
          ),
      )}
      {same.length > 0 && (
        <details>
          <summary>{pageList(same.map((page) => page.index))}未改动</summary>
          {same.map((page) => (
            <div className="sc-page" key={page.index}>
              <div className="sc-label">第 {page.index} 页</div>
              <SlideText text={page.newText} />
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
