import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestRework, deltaText } from '../src/rework.ts'
const one = { id: 'EN-06', positive: true, sales: false, match: false, basis: '询问起订量。', score: 0.8 }
const two = { id: 'EN-02', positive: false, sales: true, match: false, basis: '个人售后。', score: 0.92 }
const ok = { id: 'EN-01', positive: false, sales: false, match: true, basis: '售后。', score: 0.05 }
test('根据当前报告草拟退回意见，区分两个方向的误派，保留原样本数和阈值', () => {
  const report = { id: 'test-report', rows: [one, two, ok], threshold: 0.86 }
  const text = suggestRework(report)
  assert.match(text, /EN-06.*0.80.*应交给销售，实际转人工/)
  assert.match(text, /EN-02.*0.92.*应转人工，实际交给销售/)
  assert.match(text, /0.86.*原 3 条/)
  assert.doesNotMatch(text, /EN-01/)
  assert.equal(suggestRework({ ...report, rows: [ok] }), '')
})
test('摘要区分解决、仍错和新增错例', () => {
  const s = deltaText({ fixed: ['EN-06'], remaining: ['EN-11'], regressions: [] })
  assert.match(s, /已修正 EN-06.*仍有差异 EN-11.*新增误判 无/)
})
