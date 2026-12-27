import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeMeeting } from '../server/meeting.mjs'

const decision = '决定优化商品检索'
const action = '待办：技术部给出拆解'
const minutes = [decision, action].join('\n')
const meetingId = 'mtk-example'
const sourceUrl = 'https://example.invalid/notes'
const srt =
  '\ufeff1\r\n00:00:00,000 --> 00:00:02,500\r\n' +
  decision +
  '\r\n\r\n2\r\n00:00:02,600 --> 00:00:04,000\r\n' +
  action
const vtt =
  'WEBVTT\n\nNOTE 不应导入\n注释\n\na-1\n00:00.000 --> 00:02.500 align:start\n<b>' +
  decision +
  '</b>\n\na-2\n00:02.600 --> 00:04.000\n' +
  action
const example = {
  subject: '检索评审',
  meeting_id: meetingId,
  has_note_permission: true,
  notes: [{ note_content: decision, todo_content: action }],
  attendees: [{ name: '无关字段' }],
  record_url: 'https://example.invalid/private',
}
const exported = (meetings) => JSON.stringify({ data: { result: { meetings } } })
function reject(input, pattern) {
  assert.throws(
    () => normalizeMeeting(input),
    (e) => e.code === 'MEETING_INPUT' && pattern.test(e.message) && !/无关字段|private/.test(e.message),
  )
}

test('AC-014 extract the same source, decision and action from text, SRT, WebVTT and WeCom JSON', (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network request'))
  for (const transcript of [minutes, srt, vtt, exported([example])]) {
    const result = normalizeMeeting({ transcript, title: '检索评审', meetingId, sourceUrl })
    assert.deepEqual(result, {
      title: '检索评审',
      transcript: minutes,
      meetingId,
      sourceUrl,
      summary: decision,
      actions: [action],
    })
  }
  assert.equal(network.mock.callCount(), 0)
})

test('AC-014 single meeting export retains meeting ID, subject and notes only', () => {
  const data = JSON.parse(exported([example])).data.result
  data.meetings[0].notes.push({ note_content: '结论：保持上线节奏', todo_content: '周五提交原型' })
  for (const value of [data, { data }, { ok: true, data: { result: data } }]) {
    const result = normalizeMeeting({ transcript: JSON.stringify(value), title: '业务单标题' })
    assert.equal(result.title, example.subject)
    assert.equal(result.meetingId, meetingId)
    assert.equal(result.sourceUrl, '')
    assert.deepEqual(result.actions, [action, '周五提交原型'])
    assert.equal(result.summary, decision + '\n结论：保持上线节奏')
    assert.doesNotMatch(JSON.stringify(result), /private|无关字段/)
    const replayed = normalizeMeeting({ transcript: JSON.stringify(JSON.parse(JSON.stringify(value))) })
    assert.deepEqual(replayed, result)
  }
})

test('AC-014 decisions and unchecked items are excerpts, with no invented owners, dates or tasks', () => {
  const input =
    '## 会议结论\n1. 先做小流量验证\n## 待办\n- [ ] 周五收集反馈\n- [x] 已验收\n- [ ] 周五收集反馈\n## 风险\n人力待确认'
  const result = normalizeMeeting({ transcript: input })
  assert.deepEqual(result.actions, ['周五收集反馈'])
  assert.equal(result.summary, '先做小流量验证')
  const neutral = normalizeMeeting({ transcript: '讨论两个方向，尚未决定。' })
  assert.equal(neutral.summary, neutral.transcript)
  assert.deepEqual(neutral.actions, [])
  assert.equal(neutral.title, '会议纪要')
})

test('AC-015 reject invalid sources, empty text, URL-only content and subtitle metadata without speech', () => {
  for (const transcript of [
    '',
    undefined,
    [],
    '  \t ',
    'WEBVTT\n\nNOTE only\n',
    '1\n00:00:00,000 --> 00:00:01,000',
    sourceUrl,
    '[会议纪要](' + sourceUrl + ')',
  ]) {
    reject({ sourceUrl, transcript }, /正文|材料/)
  }
  for (const sourceUrl of [
    'http://example.invalid',
    'javascript:void(0)',
    'file:///tmp',
    'https://u:p@example.invalid',
    'https://',
    'https:///broken',
    'https://x/\nother',
  ]) {
    reject({ sourceUrl, transcript: minutes }, /HTTPS|单行/)
  }
})

test('AC-015 fail closed for ambiguous, unprivileged or empty exports', () => {
  for (const has_note_permission of [undefined, false, 'true', 0]) {
    reject({ transcript: exported([{ ...example, has_note_permission }]) }, /权限/)
  }
  reject({ transcript: exported([example, example]) }, /一场/)
  reject({ transcript: exported([example]), meetingId: 'not-this-one' }, /编号/)
  reject({ transcript: exported([{ ...example, notes: [] }]) }, /正文|纪要/)
  reject({ transcript: JSON.stringify({ errcode: 1, errmsg: 'private', meetings: [example] }) }, /权限/)
  reject({ transcript: '{"data":' }, /JSON/)
  reject({ transcript: JSON.stringify({ raw: 'private' }) }, /JSON/)
})

test('AC-015 enforce field sizes and reject binary input', () => {
  for (const [name, length] of [
    ['transcript', 100000],
    ['title', 120],
    ['meetingId', 128],
    ['sourceUrl', 2048],
  ]) {
    const value = name === 'sourceUrl' ? sourceUrl.padEnd(length, 'a') : '字'.repeat(length)
    const result = normalizeMeeting({ transcript: minutes, [name]: value })
    assert.equal(result[name], value)
    reject({ transcript: minutes, [name]: value + 'x' }, /以内|最多/)
  }
  reject({ transcript: 'x\0x' }, /纯文本/)
})
