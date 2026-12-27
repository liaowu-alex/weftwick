import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { createServer as httpServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from '../server/index.mjs'
import { openStore } from '../server/store.mjs'

async function testApp(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-test-'))
  let server, url
  async function stop() {
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true })
  })
  async function start() {
    await stop()
    server = createServer({ dbPath: join(dir, 'test.sqlite'), env: {}, ...overrides })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port
  }
  await start()
  const accounts = join(dir, 'accounts.txt')
  assert.equal(statSync(accounts).mode & 0o777, 0o600)
  const keys = Object.fromEntries(
    readFileSync(accounts, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => line.split('\t')),
  )
  function client() {
    let cookie = ''
    async function call(path, body, expected = 200, headers = {}) {
      const res = await fetch(url + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers },
        body: JSON.stringify(body),
      })
      assert.equal(res.status, expected, 'Unexpected status on ' + path)
      if (path === '/api/login' && expected === 200) {
        const SetCookie = res.headers.get('set-cookie')
        assert.match(SetCookie, /HttpOnly/i)
        assert.match(SetCookie, /SameSite=Strict/i)
        cookie = SetCookie.split(';')[0]
      }
      const data = await res.json()
      if (expected >= 400) assert.equal(typeof data.error, 'string')
      return data
    }
    const state = () => call('/api/state')
    async function completed(id) {
      for (let i = 0; i < 120; i++) {
        const run = (await state()).runs.find((r) => r.id === id)
        if (run?.status !== 'running') return run
        await wait(10)
      }
      assert.fail('task did not settle')
    }
    return { call, state, completed }
  }
  async function login(username, password = keys[username]) {
    const c = client()
    await c.call('/api/login', { username, password })
    return c
  }
  const openIdleStore = () => openStore(join(dir, 'test.sqlite')).close()
  return { client, login, restart: start, openIdleStore }
}

test('AC-001/002 · local sign-in, narrower employee view, workspace separation, invalidated cookie', async (t) => {
  const { login, client } = await testApp(t)
  const guest = client()
  await guest.call('/api/state', undefined, 401)
  await guest.call('/api/login', { username: 'admin', password: 'wrong' }, 401)
  const m = await login('member')
  const a = await login('admin')
  const o = await login('other')
  const team = await a.state()
  const mine = await m.state()
  assert.equal(team.workspace.name, '澄明科技')
  assert.equal(mine.me.role, 'member')
  assert.equal(mine.logs.length, 0)
  assert.ok(mine.members.every((person) => person.id === mine.me.id || !person.username))
  assert.ok(mine.agents.every((agent) => !agent.instructions))
  assert.ok(team.agents.some((agent) => agent.instructions))
  assert.ok(mine.runs.length > 0 && mine.runs.length < team.runs.length)
  assert.ok(mine.runs.every((r) => r.userId === mine.me.id))
  assert.ok(!('password' in team.me) && !('hash' in team.members[0]))
  assert.notEqual((await o.state()).workspace.id, team.workspace.id)
  assert.ok(!(await o.state()).members.some((user) => user.id === mine.me.id))
  const task = team.runs.find((r) => r.status === 'pending')
  await o.call('/api/runs/' + task.id + '/decision', { approve: false, reason: '拒绝' }, 404)
  await o.call('/api/agents/orders/toggle', {}, 404)
  await o.call('/api/members/' + mine.me.id + '/role', { role: 'admin' }, 404)
  await o.call('/api/runs', { agentId: 'orders', prompt: '测试' }, 404)
  await m.call('/api/logout', {}, 403, { Origin: 'https://foreign.example' })
  await m.call('/api/logout', {}, 415, { 'Content-Type': 'text/plain' })
  await m.call('/api/logout', {})
  // Deliberately retain the previous cookie.
  await m.call('/api/state', undefined, 401)
})

test('AC-005 · reviewer decisions, double-submit protection, no self approval, durable audit', async (t) => {
  const { login, restart } = await testApp(t, { executeLocal: ({ prompt }) => '初审完成 ' + prompt })
  const r = await login('reviewer')
  const a = await login('admin')
  const m = await login('member')
  const input = { agentId: 'review', prompt: '审阅续约条款' }
  const { id } = await r.call('/api/runs', input)
  const accept = { approve: true, reason: '授权核对期限' }
  const path = '/api/runs/' + id + '/decision'
  assert.equal((await r.completed(id)).status, 'pending')
  await r.call(path, accept, 403)
  await m.call(path, accept, 403)
  await a.call(path, { approve: true, reason: '   ' }, 400)
  await a.call(path, accept)
  await a.call(path, accept, 409)
  const done = await r.completed(id)
  assert.equal(done.status, 'success')
  assert.equal(done.output, '初审完成 ' + input.prompt)
  assert.ok(done.events.length >= 3)
  const reject = await m.call('/api/runs', input)
  await restart()
  const r2 = await login('reviewer')
  await r2.call('/api/runs/' + reject.id + '/decision', { approve: false, reason: '缺少合同日期' })
  const rejected = await r2.completed(reject.id)
  assert.equal(rejected.status, 'rejected')
  assert.equal(rejected.output, '')
  assert.equal((await r2.state()).logs.length, 0)
  const logs = (await (await login('admin')).state()).logs
  assert.ok(logs.some((l) => l.detail.includes('缺少合同日期')))
  assert.ok(logs.some((l) => l.detail.includes(accept.reason)))
})

test('AC-006 · administrative actions guarded by server, changes take effect on live sessions', async (t) => {
  const { login } = await testApp(t)
  const a = await login('admin')
  const m = await login('member')
  const r = await login('reviewer')
  const body = {
    name: '风控审阅',
    engine: 'local',
    tool: 'review',
    approval: true,
    instructions: '逐项核对',
    description: '供应链风险',
  }
  await r.call('/api/agents', body, 403)
  await a.call('/api/agents', { ...body, tool: 'unknown' }, 400)
  await a.call('/api/agents', body)
  const agent = (await m.state()).agents.find((x) => x.name === body.name)
  assert.ok(agent.enabled && agent.approval)
  const toggle = '/api/agents/' + agent.id + '/toggle'
  const input = { agentId: agent.id, prompt: '审查供应商' }
  const pending = await m.call('/api/runs', input)
  await m.call(toggle, {}, 403)
  await a.call(toggle, {})
  await m.call('/api/runs', input, 409)
  const decision = '/api/runs/' + pending.id + '/decision'
  await r.call(decision, { approve: true, reason: '同意' }, 409)
  await r.call(decision, { approve: false, reason: '停用' })
  await a.call(toggle, {})
  const user = { name: '俞舟', username: 'test-member', password: 'fake-key-testing', role: 'member' }
  await r.call('/api/members', user, 403)
  await a.call('/api/members', { ...user, password: 'short' }, 400)
  await a.call('/api/members', user)
  await a.call('/api/members', { ...user, username: 'TEST-MEMBER' }, 409)
  const userClient = await login(user.username, user.password)
  const change = '/api/members/' + (await userClient.state()).me.id + '/role'
  await m.call(change, { role: 'admin' }, 403)
  await a.call(change, { role: 'reviewer' })
  assert.equal((await userClient.state()).me.role, 'reviewer')
  await a.call('/api/members/' + (await a.state()).me.id + '/role', { role: 'member' }, 409)
  assert.ok(!JSON.stringify(await a.state()).includes(user.password))
})

test('AC-007 · mandatory human gate and private engine session binding with injected remote double', async (t) => {
  const calls = []
  const { login } = await testApp(t, {
    engineStatus: () => [
      { id: 'hermes', name: 'Hermes', configured: true },
      { id: 'opencode', name: 'OpenCode', configured: false },
    ],
    executeRemote: async (params) => {
      calls.push(params)
      if (params.prompt.includes('中止')) throw Error('private backend details')
      params.onProgress('已接收')
      return { text: '核对完成', remoteId: 'private-id' }
    },
  })
  const a = await login('admin')
  const m = await login('member')
  const agent = {
    name: '外部对账',
    engine: 'hermes',
    tool: 'orders',
    approval: false,
    instructions: '只读核对',
    description: '外部通道',
  }
  await a.call('/api/agents', { ...agent, engine: 'opencode' }, 409)
  await a.call('/api/agents', agent)
  const created = (await m.state()).agents.find((x) => x.name === agent.name)
  assert.ok(created.approval)
  const input = { agentId: created.id, prompt: '核对订单' }
  const first = await m.call('/api/runs', input)
  const { sessionId, status } = await m.completed(first.id)
  assert.equal(status, 'pending')
  assert.equal(calls.length, 0)
  const approve = (id) => a.call('/api/runs/' + id + '/decision', { approve: true, reason: '已确认' })
  await m.call('/api/runs', { ...input, sessionId }, 409)
  await approve(first.id)
  assert.equal((await m.completed(first.id)).output, '核对完成')
  await a.call('/api/runs', { ...input, sessionId }, 404)
  await m.call('/api/runs', { ...input, sessionId, agentId: 'orders' }, 404)
  const next = await m.call('/api/runs', { ...input, sessionId, prompt: '中止' })
  await approve(next.id)
  assert.equal((await m.completed(next.id)).status, 'failed')
  assert.ok(calls[0].prompt.includes(agent.instructions))
  assert.equal(calls[1].remoteId, 'private-id')
  const safe = JSON.stringify(await a.state())
  assert.ok(!safe.includes('private-id') && !safe.includes('private backend details'))
})

test('AC-001 · HTTP order reconciliation and follow-up use the real local tool', async (t) => {
  const { login } = await testApp(t)
  const m = await login('member')
  const { id } = await m.call('/api/runs', { agentId: 'orders', prompt: 'SO-101,100,90\nSO-102,80,80' })
  const run = await m.completed(id)
  assert.equal(run.status, 'success')
  assert.equal(run.sample, false)
  assert.match(run.output, /差异 1 笔/)
  assert.match(run.output, /SO-101/)
  const next = await m.call('/api/runs', { agentId: 'orders', prompt: '只看差异', sessionId: run.sessionId })
  const second = await m.completed(next.id)
  assert.equal(second.sessionId, run.sessionId)
  assert.match(second.output, /SO-101/)
  assert.doesNotMatch(second.output, /SO-102/)
})

test('AC-003/007 · approved HTTP round-trip against both loopback gateway contracts', async (t) => {
  const requests = []
  const gateway = httpServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const data = raw && JSON.parse(raw)
    requests.push({ path: req.url, data, uid: req.headers['x-user-id'] })
    if (req.url === '/v1/responses') {
      res.setHeader('content-type', 'text/event-stream')
      const completed = { type: 'response.completed', response: { id: 'resp_1', output_text: '青岚' } }
      const ended = { type: 'ha.turn_ended', status: 'completed' }
      return res.end([completed, ended].map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''))
    }
    const id = 'ses_cloud'
    res.setHeader('content-type', 'application/json')
    if (req.url === '/api/session' || req.url === '/api/session/' + id)
      return res.end(JSON.stringify({ data: { id } }))
    if (req.url.endsWith('/prompt'))
      return res.end(JSON.stringify({ data: { sessionID: id, admittedSeq: 100 } }))
    const frame = (type, seq, fields) => ({
      type,
      durable: { seq },
      data: { sessionID: id, assistantMessageID: 'msg_a', ...fields },
    })
    return res.end(
      JSON.stringify({
        data: [
          frame('session.next.text.ended', 101, { text: '青岚' }),
          frame('session.next.step.ended', 102, { finish: 'stop' }),
        ],
      }),
    )
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  t.after(() => {
    gateway.close()
    gateway.closeAllConnections()
  })
  const url = 'http://127.0.0.1:' + gateway.address().port
  const { login } = await testApp(t, {
    env: {
      WEFTWICK_HERMES_URL: url,
      WEFTWICK_HERMES_TOKEN: 'fixture-test-secret',
      WEFTWICK_OPENCODE_URL: url,
      WEFTWICK_ENGINE_TIMEOUT_MS: '2000',
    },
  })
  const a = await login('admin')
  const m = await login('member')
  for (const engine of ['hermes', 'opencode']) {
    await a.call('/api/agents', {
      name: engine,
      engine,
      tool: 'meeting',
      approval: false,
      instructions: '企业测试',
    })
    const { id: agentId } = (await m.state()).agents.find((agent) => agent.engine === engine)
    let sessionId
    for (const prompt of ['本轮项目代号为青岚', '刚才的项目代号是什么']) {
      const before = requests.length
      const { id } = await m.call('/api/runs', { agentId, prompt, sessionId })
      assert.equal((await m.completed(id)).status, 'pending')
      assert.equal(requests.length, before)
      await a.call('/api/runs/' + id + '/decision', { approve: true, reason: '授权该轮' })
      const run = await m.completed(id)
      assert.equal(run.output, '青岚')
      if (sessionId) assert.equal(run.sessionId, sessionId)
      sessionId = run.sessionId
    }
  }
  const hermes = requests.filter((r) => r.path === '/v1/responses')
  assert.equal(hermes.length, 2)
  assert.ok(hermes[0].data.conversation)
  assert.equal(hermes[0].data.conversation, hermes[1].data.conversation)
  assert.equal(requests.filter((r) => r.path === '/api/session').length, 1)
  assert.equal(requests.filter((r) => r.path === '/api/session/ses_cloud/prompt').length, 2)
  assert.equal(new Set(requests.filter((r) => r.path.startsWith('/api/session')).map((r) => r.uid)).size, 1)
  assert.doesNotMatch(JSON.stringify(await a.state()), /fixture-test-secret|ses_cloud/)
})

test('AC-004/005 · interrupted dispatch is retained as a failure, never silently replayed', async (t) => {
  let calls = 0
  const { login, restart, openIdleStore } = await testApp(t, {
    engineStatus: () => [{ id: 'hermes', name: 'Hermes', configured: true }],
    executeRemote: ({ signal }) =>
      new Promise((resolve, reject) => {
        calls++
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      }),
  })
  const a = await login('admin')
  const m = await login('member')
  await a.call('/api/agents', { name: '可中断', engine: 'hermes', tool: 'orders', approval: true })
  const agentId = (await m.state()).agents.find((agent) => agent.name === '可中断').id
  const { id } = await m.call('/api/runs', { agentId, prompt: '核算' })
  const path = '/api/runs/' + id + '/decision'
  const decision = { approve: true, reason: '核算一次' }
  await a.call(path, decision)
  // Opening the database before a second process discovers the port is busy
  // must not invalidate an active task.
  openIdleStore()
  const current = (await m.state()).runs.find((run) => run.id === id)
  assert.equal(current.status, 'running')
  await m.call('/api/runs', { agentId, prompt: '重复', sessionId: current.sessionId }, 409)
  await a.call(path, decision, 409)
  await restart()
  const outcome = await (await login('member')).completed(id)
  assert.equal(outcome.status, 'failed')
  assert.match(outcome.events.at(-1).label, /中断/)
  assert.equal(calls, 1)
})

test('AC-009 · real local tools persist their own results and validation failures', async (t) => {
  const { login } = await testApp(t)
  const m = await login('member')
  const r = await login('reviewer')
  const task = async (agentId, prompt) => {
    const { id } = await m.call('/api/runs', { agentId, prompt })
    if (agentId === 'review')
      await r.call('/api/runs/' + id + '/decision', { approve: true, reason: '核对合同期限' })
    return m.completed(id)
  }
  const meeting = await task('meeting', '决定开展内测\n待办：林溪向客户发起访谈')
  assert.match(meeting.output, /林溪向客户发起访谈/)
  const tickets = await task('tickets', '界面改进建议\n支付中断')
  assert.match(tickets.output, /支付中断[\s\S]+界面改进建议/)
  const review = await task('review', '合同到期自动续约三年。')
  assert.match(review.output, /合同到期自动续约三年/)
  const bad = await task('orders', 'SO-101,100,90\nSO-101,80,80')
  assert.equal(bad.status, 'failed')
  assert.equal(bad.output, '')
  assert.match(bad.events.at(-1).label, /重复订单号/)
})

test('AC-006 · department assignments govern already authenticated users and seeded accounts', async (t) => {
  const { login } = await testApp(t)
  const a = await login('admin')
  const expected = {
    admin: '企业中台',
    member: '市场部',
    reviewer: '技术部',
    dev: '技术部',
    algorithm: '算法中心',
    finance: '财务部',
    hr: '人力资源部',
    legal: '法务部',
    ops: '运营部',
  }
  for (const [username, department] of Object.entries(expected)) {
    const { me, flows } = await (await login(username)).state()
    assert.equal(me.department, department)
    assert.ok(Array.isArray(flows))
  }
  const record = {
    name: '王舒',
    username: 'review-plus',
    password: 'testing-only',
    role: 'member',
    department: '市场部',
  }
  await a.call('/api/members', { ...record, department: '未知部门' }, 400)
  await a.call('/api/members', record)
  const m = await login(record.username, record.password)
  const { me } = await m.state()
  assert.equal(me.department, record.department)
  const path = '/api/members/' + me.id + '/role'
  await m.call(path, { role: 'member', department: '法务部' }, 403)
  await a.call(path, { role: 'member', department: '未知部门' }, 400)
  await a.call(path, { role: 'member', department: '法务部' })
  await a.call(path, { role: 'reviewer' })
  const updated = (await m.state()).me
  assert.equal(updated.department, '法务部')
  assert.equal(updated.role, 'reviewer')
  await a.call(
    '/api/members/' + (await a.state()).me.id + '/role',
    { role: 'admin', department: '财务部' },
    409,
  )
})

test('AC-006 · department migration retains original sample identities and user-created accounts', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'weftwick-migration-'))
  t.after(() => rmSync(folder, { recursive: true }))
  const file = join(folder, 'test.sqlite')
  const accounts = join(folder, 'accounts.txt')
  const db = openStore(file)
  const original = db.prepare("SELECT id FROM users WHERE username='dev'").get().id
  const before = db.prepare('SELECT count(*) AS count FROM runs').get().count
  db.exec(`
    ALTER TABLE users DROP COLUMN department;
    UPDATE users SET username='wuyue' WHERE username='dev';
    UPDATE users SET username='legacy-user' WHERE username='ops';
  `)
  const beforeLogin = db.prepare("SELECT hash FROM users WHERE username='legacy-user'").get().hash
  db.close()
  const lines = readFileSync(accounts, 'utf8').trimEnd().split('\n')
  const old = lines
    .filter((line) => !line.startsWith('dev\t'))
    .map((line) => line.split('\t').slice(0, 5).join('\t'))
  writeFileSync(accounts, old.join('\n') + '\n')
  const upgraded = openStore(file)
  try {
    assert.equal(upgraded.prepare('SELECT count(*) AS count FROM runs').get().count, before)
    assert.equal(upgraded.prepare("SELECT id FROM users WHERE username='dev'").get().id, original)
    assert.equal(
      upgraded.prepare("SELECT department FROM users WHERE username='dev'").get().department,
      '技术部',
    )
    assert.equal(
      upgraded.prepare("SELECT hash FROM users WHERE username='legacy-user'").get().hash,
      beforeLogin,
    )
    assert.equal(
      readFileSync(accounts, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('dev\t')).length,
      1,
    )
  } finally {
    upgraded.close()
  }
})

test('AC-002/005 · workspace task privileges do not grant access to unrelated department flows', async (t) => {
  const { login } = await testApp(t)
  const m = await login('member')
  const d = await login('dev')
  const r = await login('reviewer')
  const f = await login('finance')
  const o = await login('other')
  const prompt = '跨部门任务专属原文 70831'
  const { id } = await m.call('/api/runs', { agentId: 'review', prompt })
  const path = '/api/runs/' + id + '/decision'
  const decision = { approve: false, reason: '本次仅检查权限' }
  for (const [person, status] of [
    [d, 403],
    [f, 403],
    [o, 404],
  ]) {
    const denial = await person.call(path, decision, status)
    assert.ok(!JSON.stringify(denial).includes(prompt))
    assert.ok(!JSON.stringify(await person.state()).includes(prompt))
  }
  assert.ok((await r.state()).runs.some((run) => run.id === id && run.prompt === prompt))
  await r.call(path, decision)
  const description = '报销专属原文 37201'
  const flow = await m.call('/api/flows', { kind: 'expense', title: '差旅费', description, amount: '66.00' })
  const advance = '/api/flows/' + flow.id + '/advance'
  await m.call(advance, { version: 1, action: 'advance', note: '凭证已备齐' })
  for (const person of [r, d, o]) {
    const denial = await person.call(advance, { version: 2, action: 'advance', note: '无关人员' }, 404)
    assert.ok(!JSON.stringify(denial).includes(description))
    assert.ok(!JSON.stringify(await person.state()).includes(description))
  }
  const visible = (await f.state()).flows.find((item) => item.id === flow.id)
  assert.ok(visible.canAct && visible.description === description)
})

test('meeting body cap is independent from standard task requests', async (t) => {
  const { login } = await testApp(t)
  const m = await login('member')
  const transcript = '议'.repeat(100000)
  const input = { kind: 'requirement', title: '会议测试', description: '回归', meeting: { transcript } }
  const { id } = await m.call('/api/flows', input)
  const result = (await m.state()).flows.find((flow) => flow.id === id)
  assert.equal(result.meeting.transcript.length, 100000)
  await m.call('/api/flows', { ...input, meeting: { transcript: transcript + '文' } }, 400)
  await m.call('/api/flows', { ...input, meeting: { transcript: transcript.repeat(2) } }, 413)
  await m.call('/api/runs', { agentId: 'meeting', prompt: transcript }, 413)
})
