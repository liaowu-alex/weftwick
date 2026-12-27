import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createServer } from '../server/index.mjs'

// All previews use an injected deterministic generator. No real meeting,
// production credentials, live gateway, or model is needed for these tests.
async function setup(t, generatePrd) {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-preview-'))
  const dbPath = join(dir, 'workspace.sqlite')
  const server = createServer({ dbPath, env: {}, generatePrd })
  const db = new DatabaseSync(dbPath, { readOnly: true })
  t.after(async () => {
    db.close()
    await new Promise((resolve) => server.close(resolve))
    rmSync(dir, { recursive: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const accounts = readFileSync(join(dir, 'accounts.txt'), 'utf8').trimEnd().split('\n')
  async function as(username) {
    let cookie = ''
    const request = async (path, body, status = 200) => {
      const res = await fetch(base + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (path === 'login') cookie = res.headers.get('set-cookie').split(';')[0]
      assert.equal(res.status, status, 'unexpected response code on ' + path)
      return res.json()
    }
    if (username) {
      const password = accounts.find((line) => line.startsWith(username + '\t')).split('\t')[1]
      await request('login', { username, password })
    }
    return request
  }
  return { db, as }
}

const preview = { title: '渠道归因核对', markdown: '# 渠道归因核对\n\n## 验收条件\n\n- 逐行标明未知来源' }
const meeting = {
  meetingId: 'M-1024',
  sourceUrl: 'https://meet.example.org/project',
  transcript: JSON.stringify({
    meetings: [{
      subject: '渠道数据讨论',
      meeting_id: 'M-1024',
      has_note_permission: true,
      attendees: ['无需传递的参会人'],
      notes: [{ note_content: '决定：核验渠道归因。', todo_content: '待办：核对未知来源。' }],
    }],
  }),
}

test('企微 → PRD 仅预览 → 市场确认建单 → 主动交接 → 技术部按原文处理', async (t) => {
  const calls = []
  const { db, as } = await setup(t, async (input) => {
    calls.push(input)
    return preview
  })
  const market = await as('member')
  const technical = await as('dev')
  const counts = () => db.prepare('SELECT (SELECT count(*) FROM flows) AS flows, (SELECT count(*) FROM runs) AS runs').get()
  const original = counts()
  const draft = await market('meeting-prd', meeting)
  assert.deepEqual(draft, preview)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].meetingId, meeting.meetingId)
  assert.equal(calls[0].sourceUrl, meeting.sourceUrl)
  assert.ok(calls[0].transcript.includes('核验渠道归因'))
  assert.ok(!JSON.stringify(calls).includes('无需传递的参会人'))
  assert.deepEqual(counts(), original)
  const logs = db.prepare("SELECT * FROM logs WHERE action='生成 PRD 预览'").all()
  assert.equal(logs.length, 1)
  assert.doesNotMatch(JSON.stringify(logs), /核验渠道|未知来源|M-1024|meet.example.org|渠道归因/)
  assert.ok(!JSON.stringify(await technical('state')).includes(draft.markdown))
  const { id } = await market('flows', {
    kind: 'requirement', title: draft.title, description: draft.markdown, meeting,
  })
  assert.equal(counts().flows, original.flows + 1)
  const route = 'flows/' + id + '/advance'
  const advance = (version, note) => ({ action: 'advance', version, note })
  await technical(route, advance(1, '尝试抢先处理'), 403)
  await market(route, advance(1, '已核对原文，交给技术部'))
  const ready = (await technical('state')).flows.find((item) => item.id === id)
  assert.equal(ready.canAct, true)
  assert.equal(ready.description, draft.markdown)
  assert.equal(ready.meeting.meetingId, meeting.meetingId)
  await technical(route, advance(ready.version, '字段映射已完成'))
  const updated = (await market('state')).flows.find((item) => item.id === id)
  assert.equal(updated.step, 2)
  assert.equal(updated.history.at(-1).dept, '技术部')
  assert.equal(calls.length, 1)
})

test('未登录或无授权的会议导出不调用生成器，限长与错误保护生效', async (t) => {
  let calls = 0
  const { as } = await setup(t, async ({ transcript }) => {
    calls++
    if (transcript === '服务断开') throw Object.assign(Error('模型尚未就绪'), { code: 'PRD_UNAVAILABLE' })
    if (transcript === '材料不足') throw Object.assign(Error('请补充材料'), { code: 'PRD_INPUT' })
    if (transcript === '后端错误') throw Error('internal-path-secret')
    return preview
  })
  const guest = await as()
  const member = await as('member')
  await guest('meeting-prd', meeting, 401)
  await member('meeting-prd', { transcript: 'https://example.org/' }, 400)
  await member('meeting-prd', { transcript: '{"meetings":[{"has_note_permission":false}]}' }, 400)
  await member('meeting-prd', { transcript: '文'.repeat(100001) }, 400)
  await member('meeting-prd', { transcript: '纪要', sourceUrl: 'file:///local' }, 400)
  assert.equal(calls, 0)
  assert.deepEqual(await member('meeting-prd', { transcript: '服务断开' }, 503), { error: '模型尚未就绪' })
  assert.deepEqual(await member('meeting-prd', { transcript: '材料不足' }, 400), { error: '请补充材料' })
  const failure = await member('meeting-prd', { transcript: '后端错误' }, 500)
  assert.doesNotMatch(JSON.stringify(failure), /internal-path-secret/)
  await member('meeting-prd', { transcript: '文'.repeat(100000) })
  assert.equal(calls, 4)
})

test('生成中并发受限，退出登录后不再回传内容且下次可以重新发起', { timeout: 8000 }, async (t) => {
  const started = Promise.withResolvers()
  const generated = Promise.withResolvers()
  const { as } = await setup(t, async () => {
    started.resolve()
    return generated.promise
  })
  const m = await as('member')
  const pending = m('meeting-prd', meeting, 401)
  try {
    await started.promise
    await m('meeting-prd', meeting, 429)
    await m('logout', {})
  } finally {
    generated.resolve(preview)
  }
  assert.ok(!(await pending).markdown)
  const fresh = await as('member')
  assert.deepEqual(await fresh('meeting-prd', meeting), preview)
})

test('市场部主动确认后在一次请求中创建需求并交接原始 PRD 和意见', async (t) => {
  const handoff = '请技术部确认字段样例。\n附上未知渠道处理规则。'
  const { as, db } = await setup(t, async () => ({ ...preview, handoff }))
  const market = await as('member')
  const technical = await as('dev')
  const draft = await market('meeting-prd', meeting)
  const result = await market('flows', {
    kind: 'requirement', title: draft.title, description: draft.markdown, meeting, handoff: draft.handoff,
  })
  assert.deepEqual(Object.keys(result), ['id'])
  const flow = (await technical('state')).flows.find((item) => item.id === result.id)
  assert.equal(flow.ownerId, (await market('state')).me.id)
  assert.equal(flow.step, 1)
  assert.equal(flow.version, 2)
  assert.equal(flow.canAct, true)
  assert.equal(flow.description, preview.markdown)
  assert.equal(flow.meeting.meetingId, meeting.meetingId)
  assert.deepEqual(flow.history.map((item) => item.action), ['create', 'advance'])
  assert.equal(flow.history[1].dept, '市场部')
  assert.equal(flow.history[1].note, handoff)
  const actions = db.prepare('SELECT action FROM logs WHERE detail LIKE ? ORDER BY rowid')
    .all('%' + result.id).map((row) => row.action)
  assert.deepEqual(actions, ['新建流程', '交付流程'])
  const route = 'flows/' + result.id + '/advance'
  await technical(route, { action: 'advance', version: 1, note: '旧版本' }, 409)
  await market(route, { action: 'advance', version: 2, note: '非经办人' }, 403)
  await technical(route, { action: 'advance', version: 2, note: '字段已核验' })
})

test('空白、超长、非文本意见或非会议需求禁止一键交接，失败不遗留工单与审计', async (t) => {
  const { as, db } = await setup(t, async () => preview)
  const market = await as('member')
  const countRecords = () => db.prepare(
    'SELECT (SELECT count(*) FROM flows) AS flows, (SELECT count(*) FROM logs) AS logs',
  ).get()
  const before = countRecords()
  const base = { kind: 'requirement', title: preview.title, description: preview.markdown, handoff: '请确认' }
  for (const invalid of [
    base,
    { ...base, kind: 'incident' },
    ...['', '   ', '\u0000', '文'.repeat(3001), true, null, 3].map((handoff) => ({ ...base, meeting, handoff })),
  ]) {
    await market('flows', invalid, 400)
    assert.deepEqual(countRecords(), before)
  }
})
