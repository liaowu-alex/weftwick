import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateTechPlan } from '../server/tech-plan.mjs'

const doc = {
  title: '采购分派',
  description:
    '## 目标与范围\n- 首期仅英文官网 〔2〕\n## 功能需求\n- 达到或超过 0.85 时进销售队列 〔3〕\n- 低于 0.85 或识别超时转人工 〔4〕\n## 验收标准\n- 输入 0.84 只进人工队列 〔7〕\n- 同一 ID 重试三次也只有一份 〔8〕\n## 待确认\n- 超时秒数和上线日期？ 〔9〕',
  history: [{ note: '先前意见' }, { note: '拆解 BMS 去重和评分' }],
  meeting: { transcript: 'full-transcript-private-value' },
}
const sample = {
  tasks: [
    { title: '校验准入', work: '按来源筛选', done: '仅收录指定来源', refs: [2] },
    { title: '对接评分', work: '得分≥ 从需求中提取的阈值 则分派', done: '低分转人工队列', refs: [3, 4] },
  ],
  contract: { input: '脱敏文本', output: '评分状态', failure: '错误返回失败原因' },
  request: '请交付评分接口与边界样本',
}
const fake = (answer) => async () => Response.json({ message: { content: JSON.stringify(answer) } })
test('研发拆解绑定原单和最新意见，数字、条件、问题与引用可回查', async () => {
  let request
  const p = await generateTechPlan(doc, async (url, o) => {
    request = { url, o }
    return fake(sample)()
  })
  assert.equal(request.url, 'http://127.0.0.1:11434/api/chat')
  assert.equal(request.o.redirect, 'error')
  assert.match(request.o.body, /拆解 BMS 去重和评分/)
  assert.doesNotMatch(request.o.body, /先前意见|full-transcript-private-value/)
  assert.equal(p.model, 'qwen3:4b')
  assert.match(p.tasks[1].work, /≥ 0\.85/)
  assert.equal(p.checks.length, 2)
  assert.equal(p.open[0].id, 9)
  assert.match(p.note, /置信度/)
  assert.match(p.note, /模型版本/)
  for (const text of [
    '〔3〕达到或超过 0.85',
    '0.84',
    '超时转人工',
    '重试三次也只有一份',
    '超时秒数和上线日期？',
    '边界样本',
  ])
    assert.ok(p.note.includes(text))
})
test('拒绝模型擅自给出秒数、伪造引用、限流或丢弃低分询盘', async () => {
  for (const change of [
    { refs: [55] },
    { refs: [] },
    { work: '过滤低分数据' },
    { done: '超时为5秒' },
    { work: '重试不超过一次' },
    { done: '五秒内完成' },
    { title: '明天交付' },
  ]) {
    await assert.rejects(
      generateTechPlan(doc, fake({ ...sample, tasks: [sample.tasks[0], { ...sample.tasks[1], ...change }] })),
      { code: 'PRD_UNAVAILABLE' },
    )
  }
})
test('长材料、服务失败、非法模型输出不能产生可提交意见', async () => {
  let calls = 0
  await assert.rejects(
    generateTechPlan({ ...doc, description: '长'.repeat(6000) }, async () => {
      calls++
    }),
    { code: 'PRD_INPUT' },
  )
  assert.equal(calls, 0)
  for (const req of [
    fake(null),
    fake({ ...sample, contract: {} }),
    async () => {
      throw Error('secret')
    },
  ])
    await assert.rejects(
      generateTechPlan(doc, req),
      (e) => e.code === 'PRD_UNAVAILABLE' && !e.message.includes('secret'),
    )
})
test('没有行号的普通正文按顺序关联，不把评分工作强加给其他需求', async () => {
  const bare = { title: '报表', history: [], description: '确认字段\n输出报表' }
  const p = await generateTechPlan(
    bare,
    fake({
      tasks: [
        { title: '核对', work: '校验字段', done: '字段一致', refs: [1] },
        { title: '出表', work: '导出数据', done: '下载成功', refs: [2] },
      ],
      contract: { input: '报表', output: '明细', failure: '记录异常' },
      request: '复核明细',
    }),
  )
  assert.deepEqual(
    p.lines.map((x) => x.id),
    [1, 2],
  )
  assert.doesNotMatch(p.note, /置信度|模型版本|销售/)
})
