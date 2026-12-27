import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { request } from 'node:http'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '../server/index.mjs'
import { openStore } from '../server/store.mjs'

const origin = 'https://office.corp.example:8443'
const host = new URL(origin).host
function isolated(t) {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-intranet-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return {
    WEFTWICK_INTRANET_ORIGIN: origin,
    WEFTWICK_DATA_DIR: dir,
    WEFTWICK_BOOTSTRAP_USER: 'sys-operator',
    WEFTWICK_BOOTSTRAP_PASSWORD: randomBytes(24).toString('hex'),
    WEFTWICK_WORKSPACE_NAME: '内网测试组织',
    WEFTWICK_OPENCODE_URL: 'https://example.invalid',
  }
}

test('AC-045 只接受一个规范的 HTTPS 源，拒绝隐式初始化、复用试用库和错误目录', t => {
  const env = isolated(t)
  const dbPath = join(env.WEFTWICK_DATA_DIR, 'weftwick.sqlite')
  for (const value of ['http://office.example', 'https://u:p@host', origin + '/', origin + '?x=1', origin + '#x', origin + ',https://test', ' '])
    assert.throws(() => createServer({ dbPath, env: { ...env, WEFTWICK_INTRANET_ORIGIN: value } }), /HTTPS/)
  assert.throws(() => createServer({ dbPath, env: { ...env, WEFTWICK_DATA_DIR: './data' } }), /目录/)
  assert.throws(() => createServer({ dbPath, env: { ...env, WEFTWICK_INTRANET_ORIGIN: '' } }), /来源/)
  assert.throws(() => createServer({ dbPath, env: { ...env, WEFTWICK_BOOTSTRAP_PASSWORD: '' } }), /初始化/)
  openStore(dbPath).close()
  assert.throws(() => createServer({ dbPath, env }), /内网|试用/)
})

test('AC-045 同机代理后端按 Host 和 Origin 检验，独立凭证与持久化，无样例或远端引擎', async t => {
  const env = isolated(t)
  const login = { username: env.WEFTWICK_BOOTSTRAP_USER, password: env.WEFTWICK_BOOTSTRAP_PASSWORD }
  let server, port, session = ''
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve))
  }
  t.after(stop)
  async function start() {
    server = createServer({ env, dbPath: join(env.WEFTWICK_DATA_DIR, 'weftwick.sqlite') })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    port = server.address().port
  }
  async function call(path, body, status, override = {}) {
    const headers = { host, origin, cookie: session, 'content-type': 'application/json', ...override }
    for (const key in headers) if (headers[key] == null) delete headers[key]
    const req = request({ host: '127.0.0.1', port, path, headers, method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(5000) })
    const ready = once(req, 'response')
    req.end(JSON.stringify(body))
    const [res] = await ready
    let raw = ''
    res.setEncoding('utf8')
    for await (const chunk of res) raw += chunk
    assert.equal(res.statusCode, status, path)
    const setCookie = res.headers['set-cookie']?.[0]
    if (setCookie) {
      assert.match(setCookie, /^__Host-weftwick=/)
      for (const flag of ['Secure','HttpOnly','SameSite=Strict','Path=/']) assert.ok(setCookie.includes(flag))
      assert.doesNotMatch(setCookie, /Domain=/i)
      if (path === '/api/login') session = setCookie.split(';')[0]
      if (path === '/api/logout') assert.match(setCookie, /Max-Age=0/)
    }
    return JSON.parse(raw)
  }
  await start()
  await call('/api/login', login, 403, { origin: null, 'x-forwarded-proto': 'https' })
  await call('/api/login', login, 403, { origin: origin + '.invalid', 'x-forwarded-host': host })
  await call('/api/login', login, 403, { host: '127.0.0.1:' + port, forwarded: 'host=' + host, 'x-forwarded-host': host })
  await call('/api/state', undefined, 403, { origin: 'https://other.example' })
  await call('/api/login', login, 200)
  assert.ok(session)
  const state = await call('/api/state', undefined, 200, { origin: null })
  assert.ok(state.intranet)
  assert.equal(state.me.role, 'admin')
  assert.equal(state.workspace.name, env.WEFTWICK_WORKSPACE_NAME)
  assert.equal(state.members.length, 1)
  assert.equal(state.runs.length + state.flows.length, 0)
  assert.deepEqual(state.engines.map(e => e.id), ['local'])
  assert.ok(state.agents.length > 0 && state.agents.every(agent => agent.engine === 'local'))
  await call('/api/agents', { name: '外部助手', engine: 'opencode', tool: 'meeting', approval: true }, 409)
  await call('/api/logout', {}, 200)
  await call('/api/state', undefined, 401)
  await stop()
  const file = join(env.WEFTWICK_DATA_DIR, 'weftwick.sqlite')
  assert.equal(existsSync(join(env.WEFTWICK_DATA_DIR, 'accounts.txt')), false)
  assert.equal(readFileSync(file).includes(login.password), false)
  assert.throws(() => openStore(file), /内网/)
  delete env.WEFTWICK_BOOTSTRAP_USER
  delete env.WEFTWICK_BOOTSTRAP_PASSWORD
  delete env.WEFTWICK_WORKSPACE_NAME
  await start()
  await call('/api/login', login, 200)
  assert.equal((await call('/api/state', undefined, 200)).members.length, 1)
  await stop()
})
