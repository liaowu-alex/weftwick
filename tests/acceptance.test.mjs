import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from '../server/index.mjs'
import { executeLocal } from '../server/local.mjs'

test('T-001 AC-001 订单号可以合法包含筛选词，追问不能丢弃整批记录', () => {
  const rows = '只看-A,100,90\nSO-102,80,80'
  const filter = '只看差异'
  const report = executeLocal({ tool: 'orders', prompt: filter, history: [rows] })
  assert.match(report, /只看-A/)
  assert.doesNotMatch(report, /SO-102/)
  const fixed = executeLocal({ tool: 'orders', prompt: '只看-A,100,100', history: [rows, filter] })
  assert.match(fixed, /SO-102/)
  assert.match(fixed, /差异 0 笔/)
})

test('企业业务独立验收 · 真实 HTTP、隔离数据库、多个独立账号', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-business-'))
  let server, url
  const cookies = new Map()
  async function close() {
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
  async function start() {
    await close()
    server = createServer({ dbPath: join(dir, 'private.sqlite'), env: {} })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port
  }
  t.after(async () => {
    await close()
    rmSync(dir, { recursive: true })
  })
  await start()
  const credentials = Object.fromEntries(
    readFileSync(join(dir, 'accounts.txt'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => l.split('\t')),
  )
  async function send(user, route, body, status = 200) {
    if (!cookies.has(user) && route !== 'login') {
      await send(user, 'login', { username: user, password: credentials[user] })
    }
    const res = await fetch(url + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: cookies.get(user) || '' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (route === 'login') cookies.set(user, res.headers.get('set-cookie')?.split(';')[0])
    const data = await res.json()
    if (status === null) return res.status
    assert.equal(res.status, status, user + ' ' + route + ' ' + (data.error || ''))
    return data
  }
  const view = async (user, id) => (await send(user, 'state')).flows.find((f) => f.id === id)
  const make = async (user, kind, extra = {}, status) =>
    (
      await send(
        user,
        'flows',
        {
          title: '商品检索改进',
          description: '提交迟延和召回率的对照数据',
          kind,
          priority: 'P2',
          ...extra,
        },
        status,
      )
    ).id
  const advance = (user, id, version, note, status) =>
    send(user, 'flows/' + id + '/advance', { version, note, action: 'advance' }, status)
  await t.test('T-003 AC-001/009 纠错只变更一笔，失败输入不污染已完成结果', async () => {
    async function run(prompt, sessionId) {
      const { id } = await send('member', 'runs', { agentId: 'orders', prompt, sessionId })
      for (let i = 0; i < 60; i++) {
        const row = (await send('member', 'state')).runs.find((r) => r.id === id)
        if (row.status !== 'running') return row
        await wait(20)
      }
      assert.fail('本机工具未按期完成')
    }
    const one = await run('A,200.10,200\nB,500,502.40\nC,100,100')
    const two = await run('只看差异', one.sessionId)
    assert.match(two.output, /少收 0.10/)
    assert.match(two.output, /多收 2.40/)
    assert.doesNotMatch(two.output, /^C\s/m)
    const three = await run('A,200.10,200.10', one.sessionId)
    assert.match(three.output, /差异 1 笔/)
    assert.match(three.output, /^B\s.*多收 2.40/m)
    assert.match(three.output, /^C\s.*一致/m)
    const invalid = await run('B,500,500.001', one.sessionId)
    assert.equal(invalid.status, 'failed')
    assert.equal(invalid.output, '')
    const final = (await send('member', 'state')).runs
    for (const prev of [one, two, three])
      assert.equal(final.find((r) => r.id === prev.id).output, prev.output)
  })
  await t.test('T-005 AC-011/012 两名技术同事并发交付，重启后原部门归档', async () => {
    const transcript =
      'WEBVTT\n\n00:00.000 --> 00:05.000\n决定升级商品检索\n\n00:06.000 --> 00:10.000\n待办：技术部拆解数据接口'
    const id = await make('member', 'requirement', { meeting: { transcript, meetingId: 'REQ-667' } })
    await advance('member', id, 1, '确认召回指标')
    const first = await view('dev', id)
    assert.equal(first.meeting.meetingId, 'REQ-667')
    assert.deepEqual(first.meeting.actions, ['待办：技术部拆解数据接口'])
    assert.equal((await view('reviewer', id)).canAct, true)
    const replies = await Promise.all(
      ['dev', 'reviewer'].map((u) => advance(u, id, 2, '接口交付 ' + u, null)),
    )
    assert.deepEqual(replies.sort(), [200, 409])
    await start()
    const next = await view('algorithm', id)
    assert.equal(next.version, 3)
    assert.equal(next.step, 2)
    assert.equal(next.history.filter((x) => x.note.startsWith('接口交付')).length, 1)
    await advance('algorithm', id, 3, '候选集召回率 93%')
    await advance('member', id, 4, '验收通过')
    const saved = await view('admin', id)
    assert.equal(saved.canAct, false)
    assert.equal(saved.history.length, 5)
    assert.equal(saved.history.at(-1).note, '验收通过')
    const logs = (await send('admin', 'state')).logs
    assert.equal(logs.filter((l) => l.detail.includes(id)).length, 5)
  })
  await t.test('T-005 AC-013 同部门同事无权获取本人合同，申请人不得自审活动预算', async () => {
    const id = await make('dev', 'staff')
    assert.equal(await view('reviewer', id), undefined)
    assert.equal(await view('finance', id), undefined)
    assert.equal((await view('hr', id)) !== undefined, true)
    for (const [n, u] of ['dev', 'hr', 'legal', 'dev'].entries()) await advance(u, id, n + 1, '材料已核对')
    assert.equal((await view('dev', id)).canAct, false)
    const activity = await make('finance', 'campaign')
    await advance('finance', activity, 1, '预算已提交')
    await advance('member', activity, 2, '渠道计划已核对')
    await advance('finance', activity, 3, '本人尝试批准', 403)
    await advance('admin', activity, 3, '预算复核通过')
    await advance('finance', activity, 4, '活动已验收')
    assert.equal((await view('finance', activity)).history.length, 5)
  })
  await t.test('T-005/006 AC-014/015 会议导入仅保存授权纪要，拒绝错误时不建单', async () => {
    const source = {
      meeting_id: 'MEET-310',
      subject: '检索会',
      has_note_permission: true,
      notes: [{ note_content: '决定升级检索', todo_content: '收集样例' }],
      record_url: 'https://private.invalid/meeting-only',
      attendees: ['私有参会者'],
    }
    const input = (obj) => JSON.stringify({ data: { meetings: [obj] } })
    const id = await make('member', 'requirement', { meeting: { transcript: input(source) } })
    const saved = await view('algorithm', id)
    assert.equal(saved.meeting.meetingId, 'MEET-310')
    assert.match(saved.meeting.summary, /升级检索/)
    assert.ok(saved.meeting.actions.includes('收集样例'))
    assert.doesNotMatch(JSON.stringify(saved), /private\.invalid|私有参会者/)
    const before = (await send('admin', 'state')).flows.length
    for (const meeting of [
      { transcript: input({ ...source, has_note_permission: false }) },
      { meetingId: 'MEET-309', transcript: input(source) },
      { transcript: 'WEBVTT\n\nNOTE 无发言' },
      { sourceUrl: 'http://example.invalid/no-https', transcript: '有正文' },
    ])
      await make('member', 'requirement', { meeting }, 400)
    assert.equal((await send('admin', 'state')).flows.length, before)
  })
})
