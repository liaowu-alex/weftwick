import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  dataset,
  datasetId,
  generateProposal,
  generateEvaluation,
  scoringPrompt,
} from '../server/evaluation.mjs'
const flow = {
  id: 'req',
  version: 5,
  dept: '市场部',
  title: '初始需求',
  description: '采购询盘置信度达到或超过 0.85 进销售，低于 0.85 或超时进入人工队列。同一 ID 重试三次去重。',
  history: [{ action: 'return', stage: '业务验收', note: 'PRIVATE_RETURN_TEXT' }],
}
const prior = {
  id: 'prior',
  flowId: flow.id,
  version: 3,
  datasetId,
  threshold: 0.85,
  rows: dataset.map((x) => ({ ...x, score: 0.1, reason: 'SECRET_REASON' })),
}
const response = (data) => Response.json({ message: { content: JSON.stringify(data) } })
const parts = {
  buy: 'Rate clear institutional buying and an explicit request to initiate a new commercial purchase highly.',
  exclude: 'Do not treat service requests on settled orders as new purchases.',
  verify: 'Check the current action, not just terms or quantity.',
}
test('建议与评分分开，保留精确的复测提示词，不向模型发送意见、错例、旧分值或标签', async () => {
  let suggestions = 0
  const draft = await generateProposal(flow, prior, async (url, o) => {
    suggestions++
    assert.doesNotMatch(o.body, /EN-\d|PRIVATE_RETURN|SECRET_REASON|0\.85|0\.1|positive":|basis":/)
    for (const row of dataset) assert.ok(!o.body.includes(row.text) && !o.body.includes(row.basis))
    return response(parts)
  })
  assert.equal(suggestions, 1)
  assert.equal(draft.previousPrompt, scoringPrompt(prior))
  assert.ok(draft.candidate.includes(parts.exclude) && draft.focus.length)
  const prompt = draft.candidate + '\nCheck the requested action before assigning a score.'
  const scores = []
  const r = await generateEvaluation({ ...flow, strategy: 'assisted', prompt }, async (url, o) => {
    const [a, b] = JSON.parse(o.body).messages
    assert.equal(a.content, prompt)
    assert.deepEqual(JSON.parse(b.content), { inquiry: dataset[scores.length].text })
    assert.doesNotMatch(o.body, /EN-\d|PRIVATE_RETURN|SECRET_REASON|0\.85|positive":|basis":/)
    scores.push(a.content)
    return response({ score: 90, reason: '采购意向' })
  })
  assert.equal(r.prompt, prompt)
  assert.equal(scoringPrompt(r), prompt)
  assert.equal(scores.length, 12)
  assert.equal(r.threshold, prior.threshold)
})
test('非本单或评测集变化不能起草，不合格建议不能冒充结果', async () => {
  for (const patch of [
    { flowId: 'other' },
    { threshold: 0.5 },
    { datasetId: 'X' },
    { rows: prior.rows.slice(1) },
  ]) {
    await assert.rejects(
      generateProposal(flow, { ...prior, ...patch }, () => assert.fail('should not call inference')),
      { code: 'PRD_INPUT' },
    )
  }
  await assert.rejects(
    generateProposal(flow, prior, async () => response({ buy: 'incomplete' })),
    { code: 'PRD_UNAVAILABLE' },
  )
})
test('拒绝向评分词写入编号、样本原文、答案、分派阈值或非法长度', async () => {
  for (const text of ['EN-06 should be sales', dataset[1].text, dataset[2].basis, '0.85', 'x'.repeat(1500)]) {
    await assert.rejects(
      generateEvaluation({ ...flow, strategy: 'assisted', prompt: parts.buy + ' ' + text }, () =>
        assert.fail('must reject before inference'),
      ),
      { code: 'PRD_INPUT' },
    )
  }
})
