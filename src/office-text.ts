import type { Flow } from './process'
import type { Delta } from './rework'
import type { Feedback } from './office-feedback'

export type OfficeSeed = { title: string; source: string; brief: string }
export type OfficeKind = 'ppt' | 'doc' | 'report' | 'plan' | 'sheet'
export type OfficeInput = OfficeSeed & { kind: OfficeKind; content: string }
export type OfficeEntry = {
  id: string
  title: string
  kind: OfficeKind
  ownerId: string
  editors: string[]
  updatedAt: number
  version: number
}
export type Revision = OfficeSeed & {
  content: string
  version: number
  authorId: string
  createdAt: number
}
export type OfficeFile = OfficeEntry &
  OfficeInput & {
    history: Revision[]
    comments: Feedback[]
  }

export function sections(content: string) {
  return [...content.matchAll(/^##[ \t]+(\S[^\r\n]*)/gm)].map((m) => m[1].trim())
}
type ReportSource = {
  id: string
  comparison?: Delta
  threshold: number
  datasetId: string
  checks: { passed: boolean }[]
  counts: { correct: number; total: number; fp: number; fn: number }
  rows: { id: string; basis: string; score: number; sales: boolean; match: boolean }[]
}
export function reportMaterial(flow: Pick<Flow, 'id' | 'title'>, r: ReportSource): OfficeSeed {
  const cmp = r.comparison,
    n = r.counts
  const from = cmp
    ? '上次交付 ' +
      (cmp.previousId?.slice(0, 8) ?? '') +
      ' 一致 ' +
      cmp.correctBefore +
      '/' +
      n.total +
      '。'
    : ''
  return {
    title: (flow.title + ' · 评测复盘').slice(0, 120),
    brief:
      '为市场部周会做三页 PPT，概括本轮结果、分派依据和上线前待验证事项。沿用原文数字，区分本机试评和生产效果。',
    source: [
      '《' + flow.title + '》业务单 ' + flow.id.slice(0, 8) + ' · 评测报告 ' + r.id.slice(0, 8),
      '仅使用虚构询盘进行本机试评，未连接生产 BMS，不能作为上线结论。',
      r.datasetId +
        '。' +
        from +
        '本轮一致 ' +
        n.correct +
        '/' +
        n.total +
        '，误派给销售 ' +
        n.fp +
        ' 条，采购转人工 ' +
        n.fn +
        ' 条。',
      '评分达到 ' +
        r.threshold +
        ' 转销售，否则人工复核。规则回放通过 ' +
        r.checks.filter((c) => c.passed).length +
        '/' +
        r.checks.length +
        '。',
      cmp
        ? '本轮已修正 ' +
          (cmp.fixed.join('、') || '无') +
          '。新增误判 ' +
          (cmp.regressions.join('、') || '无') +
          '。'
        : '',
      ...r.rows.map(
        (x) =>
          x.id +
          ' ' +
          x.basis +
          ' ' +
          x.score.toFixed(2) +
          ' ' +
          (x.sales ? '销售' : '人工') +
          (x.match ? '' : '，与预设不符'),
      ),
      '后续需要使用真实脱敏样本复测，完成 BMS 联调。',
    ]
      .filter(Boolean)
      .join('\n'),
  }
}
export function fromFlow(f: Flow) {
  const note = f.history.filter((h) => h.note.trim()).at(-1)
  return [
    '《' + f.title + '》业务单 ' + f.id.slice(0, 8) + (f.sample ? ' · 样例' : ''),
    note ? note.stage + ' · ' + note.by + '\n' + note.note : f.description,
  ].join('\n')
}
export function decodeSource(name: string, buf: ArrayBuffer) {
  if (!/\.(md|csv|tsv|txt)$/i.test(name)) throw Error('支持 TXT、MD、CSV 和 TSV 文件。')
  if (buf.byteLength > 80000) throw Error('文件过大，请选取需要的段落。')
  let text = ''
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/\r\n?/g, '\n')
  } catch {
    throw Error('文件编码无法识别，请另存为 UTF-8 后重试。')
  }
  if (!text.trim() || text.includes('\0')) throw Error('未读取到有效文本，请核对原文件。')
  return '文件 · ' + name + '\n' + text
}
export function tableCells(content: string) {
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
    .map((row) => row.split('\t'))
}
