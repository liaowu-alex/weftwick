export type CheckItem = {
  id: string
  positive: boolean
  sales: boolean
  match: boolean
  basis: string
  score: number
}

export type Strategy = 'baseline' | 'intent-v2' | 'assisted'
export type Delta = {
  previousId?: string
  previousPrompt?: string
  correctBefore: number
  fixed: string[]
  remaining: string[]
  regressions: string[]
  previousScores: Record<string, number>
}

export function suggestRework(report: { id: string; rows: CheckItem[]; threshold: number }) {
  const diffs = report.rows.filter((x) => !x.match)
  if (!diffs.length) return ''
  return [
    '本轮暂不通过。请复核报告 ' + report.id.slice(0, 8) + ' 中的 ' + diffs.length + ' 条分派差异。',
    ...diffs.map(
      (x) =>
        x.id +
        '　' +
        x.basis +
        '评分 ' +
        x.score.toFixed(2) +
        '，应' +
        (x.positive ? '交给销售，实际转人工。' : '转人工，实际交给销售。'),
    ),
    '请调整采购意向识别，保留 ' +
      report.threshold.toFixed(2) +
      ' 阈值，重跑原 ' +
      report.rows.length +
      ' 条样本和分派规则。请说明改动，列出已修正、仍有差异和新增误判的样本，再交市场部复核。',
  ].join('\n')
}

export function strategyName(strategy?: Strategy) {
  return strategy === 'assisted' ? '智能体协作版' : strategy === 'intent-v2' ? '采购意向增强版' : '原版'
}

export function deltaText(delta: Delta) {
  const ids = (a: string[]) => (a.length ? a.join('、') : '无')
  return [
    '已修正 ' + ids(delta.fixed),
    '仍有差异 ' + ids(delta.remaining),
    '新增误判 ' + ids(delta.regressions),
  ].join('　·　')
}
