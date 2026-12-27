import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generatePrd } from '../server/prd.mjs'
import { normalizeMeeting } from '../server/meeting.mjs'
import { readFileSync } from 'node:fs'

const fixture = normalizeMeeting({
  transcript: readFileSync(new URL('../docs/examples/wecom-marketing.json', import.meta.url), 'utf8'),
})
const mock = (items) => async () =>
  Response.json({ message: { content: JSON.stringify({ title: '不存在的需求', items }) } })
test('保留边界和原始行号，模型遗漏的条件仍可核对，未确认的日期不能变成承诺', async () => {
  const draft = await generatePrd(
    fixture,
    mock([
      { id: 1, section: 'context', text: '添加无依据的描述' },
      { id: 3, section: 'rules', text: '置信度超过0.85时，BMS创建一条任务' },
      { id: 4, section: 'rules', text: '超过0.85则转人工' },
      { id: 6, section: 'checks', text: '置信度0.99才可以' },
      { id: 9, section: 'rules', text: '周五上线，超时为10秒' },
      { id: 10, section: 'open', text: '直接发给销售部' },
      { id: 18, section: 'checks', text: '新增规则' },
    ]),
  )
  assert.match(draft.markdown, /达到或超过 0.85/)
  assert.match(draft.markdown, /低于 0.85 或识别超时/)
  assert.match(draft.markdown, /## 待确认\n- 识别超时设为几秒/)
  assert.doesNotMatch(draft.markdown, /周五|0\.99|新增规则|10秒|直接发给/)
  assert.match(draft.handoff, /技术部拆解 BMS/)
  assert.ok(fixture.title.startsWith(draft.title))
  const ids = Array.from(draft.markdown.matchAll(/〔(\d+)〕/g), (match) => Number(match[1])).sort(
    (a, b) => a - b,
  )
  assert.deepEqual(
    ids,
    Array.from({ length: 12 }, (_, i) => i + 1),
  )
})
test('只向本机传递纪要正文和主题，来源链接及多余字段不进入提示词', async () => {
  const meeting = normalizeMeeting({
    transcript: '决定先解决搜索召回问题。\n待确认：目标值。',
    sourceUrl: 'https://private.example.org/1',
    meetingId: 'hidden-id',
  })
  let req
  const d = await generatePrd(meeting, async (url, options) => {
    req = { url, options }
    return mock([
      { id: 1, section: 'goal', text: '优先提升搜索召回率。' },
      { id: 2, section: 'rules', text: '周五上线，召回率95%' },
    ])()
  })
  assert.equal(req.url, 'http://127.0.0.1:11434/api/chat')
  assert.equal(req.options.redirect, 'error')
  assert.doesNotMatch(req.options.body, /private\.example|hidden-id/)
  assert.match(d.markdown, /优先提升搜索召回率。/)
  assert.doesNotMatch(d.markdown, /周五|95%/)
  assert.match(d.markdown, /验收标准\n- 待补充/)
})
test('不可用、模型无效或中途截断时不给出伪造的草稿', async () => {
  for (const fn of [
    async () => {
      throw Error('internal secret')
    },
    mock([]),
    mock([{ id: 999, section: 'context' }]),
    async () => Response.json({ done_reason: 'length' }),
  ]) {
    await assert.rejects(
      generatePrd(fixture, fn),
      (error) => error.code === 'PRD_UNAVAILABLE' && !error.message.includes('secret'),
    )
  }
})
test('超限材料在本机起草之前阻止，绝不静默截断', async () => {
  let count = 0
  for (const transcript of ['内容'.repeat(2000), Array(52).fill('需求').join('\n')]) {
    await assert.rejects(
      generatePrd({ transcript }, () => {
        count++
      }),
      { code: 'PRD_INPUT' },
    )
  }
  assert.equal(count, 0)
})
