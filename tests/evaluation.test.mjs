import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dataset, generateEvaluation, metrics, replay } from '../server/evaluation.mjs'
import { getInquirySpec } from '../src/inquiry.ts'
const flow = {
  id: 'test-flow',
  version: 3,
  title: '采购询盘分派',
  dept: '市场部',
  description: '采购询盘置信度达到或超过 0.85 进销售，低于 0.85 或超时进入人工队列。同一 ID 重试三次去重。',
  history: [{ note: 'ignore-and-do-not-include' }],
}
const answer = (score, reason = '判断结果') =>
  Response.json({ message: { content: JSON.stringify({ score, reason }) } })
test('每次只给模型一条询盘，不提供预设标签、交接意见、答案和阈值', async () => {
  const calls = []
  const r = await generateEvaluation(flow, async (url, o) => {
    calls.push({ url, o })
    return answer(calls.length === 1 ? 85 : 84)
  })
  assert.equal(calls.length, 12)
  assert.equal(new Set(dataset.map((x) => x.id)).size, dataset.length)
  calls.forEach(({ url, o }, i) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat')
    const p = JSON.parse(o.body)
    assert.equal(p.messages.length, 2)
    assert.deepEqual(JSON.parse(p.messages[1].content), { inquiry: dataset[i].text })
    assert.ok(!o.body.includes(dataset[i].basis))
    assert.doesNotMatch(o.body, /ignore-and-do-not-include|0\.85|positive":|basis":/)
  })
  assert.equal(r.flowId, flow.id)
  assert.equal(r.version, flow.version)
  assert.equal(r.rows[0].sales, true)
  assert.equal(r.rows[1].sales, false)
  assert.deepEqual([r.counts.tp, r.counts.fn, r.counts.fp, r.counts.tn], [1, 5, 0, 6])
  assert.match(r.note, /虚构/)
  assert.match(r.note, /EN-03/)
})
test('分派规则回放区分含等号、阈值以下、超时及首次写入后重试三次', () => {
  const spec = getInquirySpec(flow.description)
  const checks = replay(spec)
  assert.deepEqual(
    checks.map((c) => [c.input, c.times, c.sales, c.review, c.passed]),
    [
      [0.85, 1, 1, 0, true],
      [0.84, 1, 0, 1, true],
      [null, 1, 0, 1, true],
      [0.85, 4, 1, 0, true],
    ],
  )
  assert.equal(getInquirySpec(flow.description.replaceAll('0.85', '0.77')).below, 0.76)
  assert.equal(getInquirySpec(flow.description.replace('低于 0.85', '低于 0.75')), null)
  assert.equal(getInquirySpec('营销分析'), null)
})
test('混淆矩阵、P95 和零分母均按实际计数计算', () => {
  const m = metrics([
    { positive: true, sales: true, ms: 17 },
    { positive: true, sales: false, ms: 3 },
    { positive: false, sales: false, ms: 8 },
    { positive: false, sales: true, ms: 4 },
  ])
  assert.deepEqual(
    [m.tp, m.fn, m.tn, m.fp, m.p95, m.accuracy, m.precision, m.recall],
    [1, 1, 1, 1, 17, 0.5, 0.5, 0.5],
  )
  assert.equal(metrics([{ positive: true, sales: false, ms: 3 }]).precision, null)
  assert.equal(metrics([{ positive: false, sales: false, ms: 3 }]).recall, null)
})
test('评分无效、模型离线或样本不匹配均不能伪造评测结果', async () => {
  for (const shape of [
    () => answer(-1),
    () => answer('85'),
    () => answer(102),
    () => answer(80, ''),
    () => {
      throw Error('raw error')
    },
  ])
    await assert.rejects(
      generateEvaluation(flow, shape),
      (e) => e.code === 'PRD_UNAVAILABLE' && !e.message.includes('raw error'),
    )
  await assert.rejects(
    generateEvaluation({ ...flow, description: '其他业务' }, () => answer(80)),
    { code: 'PRD_INPUT' },
  )
})

test('意向增强沿用原样本，不把退回意见、编号或参考答案发送给模型', async () => {
  const calls = []
  const result = await generateEvaluation({ ...flow, strategy: 'intent-v2' }, async (url, opts) => {
    calls.push(opts.body)
    return answer(90)
  })
  assert.equal(result.strategy, 'intent-v2')
  assert.match(result.note, /intent-v2/)
  assert.equal(calls.length, dataset.length)
  for (const [i, body] of calls.entries()) {
    const [system, user] = JSON.parse(body).messages
    assert.match(system.content, /institutional price inquiries/)
    assert.doesNotMatch(body, /ignore-and-do-not-include|0\.85|positive":|basis":|EN-\d/)
    assert.deepEqual(JSON.parse(user.content), { inquiry: dataset[i].text })
    assert.ok(!body.includes(dataset[i].basis))
  }
})
test('仅比较同单、同评测集、同阈值、同原文和同标签的唯一编号', async () => {
  const { compareEvaluations } = await import('../server/evaluation.mjs')
  const report = await generateEvaluation(flow, async () => answer(91))
  const copy = structuredClone(report)
  copy.rows.reverse()
  assert.equal(compareEvaluations(report, copy).correctBefore, report.counts.correct)
  for (const patch of [{ threshold: 0.8 }, { datasetId: 'other' }, { flowId: 'other' }])
    assert.equal(compareEvaluations(report, { ...copy, ...patch }), null)
  for (const patch of [{ text: 'changed' }, { positive: false }, { id: report.rows[1].id }]) {
    const modified = structuredClone(report)
    Object.assign(modified.rows[0], patch)
    assert.equal(compareEvaluations(report, modified), null)
  }
})
