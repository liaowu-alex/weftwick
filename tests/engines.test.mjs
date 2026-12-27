import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { engineStatus, executeRemote } from '../server/engines.mjs'

const context = { workspaceId: 'w:1', userId: 'owner', sessionId: 's:1', prompt: '本轮项目代号为青岚' }
const followUp = '刚才的项目代号是什么'
const secret = 'mock-only-token'
const args = (engine, rest = {}) => ({ ...context, engine, ...rest })

async function fixture(t, handler) {
  const requests = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const { url, method, headers } = req
    requests.push({ method, url, headers, body: body && JSON.parse(body) })
    res.setHeader('content-type', 'application/json')
    handler(req, res, requests.length)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const url = 'http://127.0.0.1:' + server.address().port
  const env = {
    WEFTWICK_HERMES_URL: url + '/ha/',
    WEFTWICK_HERMES_TOKEN: secret,
    WEFTWICK_OPENCODE_URL: url,
    WEFTWICK_ENGINE_TIMEOUT_MS: '2500',
  }
  return { env, requests, url }
}

const frame = (event) => 'data: ' + JSON.stringify(event) + '\r\n\r\n'
const finished = frame({ type: 'response.completed', response: { id: 'resp_1' } })
const closed = frame({ type: 'ha.turn_ended', status: 'completed' })
const delta = (text) => frame({ type: 'response.output_text.delta', delta: text })

test('AC-004 configuration is local, credential-free and fails closed', async () => {
  assert.deepEqual(
    engineStatus({}).map((x) => [x.id, x.configured]),
    [
      ['hermes', false],
      ['opencode', false],
    ],
  )
  const env = {
    WEFTWICK_HERMES_URL: 'https://private.invalid/',
    WEFTWICK_OPENCODE_URL: 'https://user:pass@private.invalid/',
  }
  assert.ok(engineStatus(env).every((x) => !x.configured))
  await assert.rejects(executeRemote(args('hermes'), env), { code: 'ENGINE_CONFIG' })
  await assert.rejects(executeRemote(args('unknown'), {}), { code: 'ENGINE_CONFIG' })
  const ready = engineStatus({
    WEFTWICK_HERMES_URL: 'https://private.invalid/',
    WEFTWICK_HERMES_TOKEN: secret,
  })
  assert.equal(ready[0].configured, true)
  assert.deepEqual(Object.keys(ready[0]).sort(), ['configured', 'id', 'name'])
  assert.doesNotMatch(JSON.stringify(ready), /private|mock-only/)
})

test('AC-003 Hermes binds consecutive turns to the same trusted HA chain and handles UTF-8 split SSE', async (t) => {
  const { env, requests } = await fixture(t, (req, res) => {
    res.setHeader('content-type', 'text/event-stream; charset=utf-8')
    const data = Buffer.from(
      ': keepalive\r\n\r\n' +
        delta('青') +
        delta('岚') +
        frame({ type: 'response.output_text.done', text: '青岚' }) +
        finished +
        closed,
    )
    const midpoint = data.indexOf('青') + 1
    res.write(data.subarray(0, midpoint))
    setImmediate(() => res.end(data.subarray(midpoint)))
  })
  const progress = []
  const first = await executeRemote(args('hermes', { onProgress: (value) => progress.push(value) }), env)
  assert.equal(first.text, '青岚')
  assert.match(first.remoteId, /^[a-zA-Z0-9_-]+$/)
  assert.ok(progress.length && progress.every((x) => typeof x === 'string' && !x.includes(secret)))
  const next = await executeRemote(args('hermes', { prompt: followUp, remoteId: first.remoteId }), env)
  assert.deepEqual(next, first)
  for (const req of requests) {
    assert.equal(req.url, '/ha/v1/responses')
    assert.equal(req.method, 'POST')
    assert.equal(req.headers['x-ha-token'], secret)
    assert.equal(req.headers['x-ha-chat'], '1')
    assert.equal(req.headers['x-hermes-session-key'], first.remoteId)
    assert.equal(req.body.conversation, first.remoteId)
    assert.equal(req.body.stream, true)
    assert.ok(!('previous_response_id' in req.body))
  }
  assert.deepEqual(
    requests.map((r) => r.body.input),
    [context.prompt, followUp],
  )
  await assert.rejects(executeRemote(args('hermes', { remoteId: first.remoteId, workspaceId: 'other' }), env))
  await assert.rejects(executeRemote(args('hermes', { remoteId: first.remoteId, userId: 'other' }), env))
  assert.equal(requests.length, 2)
})

test('AC-004 no partial Hermes success on truncated, failed or interrupted turns', async (t) => {
  const { env, requests } = await fixture(t, (req, res, n) => {
    res.setHeader('content-type', 'text/event-stream')
    const endings = [
      finished,
      frame({ type: 'response.failed', error: secret }),
      finished + frame({ type: 'ha.turn_ended', status: 'interrupted' }),
    ]
    res.end(delta('partial') + endings[n - 1])
  })
  for (let i = 0; i < 3; i++) {
    await assert.rejects(executeRemote(args('hermes'), env), (e) => !/partial|mock-only/.test(e.message))
  }
  assert.equal(requests.length, 3)
})

const id = 'ses_actual'
const path = '/api/session/' + id
const event = (seq, name, data = {}) => ({
  type: 'session.next.' + name,
  durable: { seq },
  data: { sessionID: id, assistantMessageID: 'answer', ...data },
})
const receipt = { data: { sessionID: id, admittedSeq: 23, id: 'user_message' } }
const session = { data: { id } }

test('AC-003 OpenCode uses the actual bound ID, one prompt per turn and only durable replies after admission', async (t) => {
  const { env, requests } = await fixture(t, (req, res) => {
    if (req.url === '/api/session' || req.url === path) return res.end(JSON.stringify(session))
    if (req.url.endsWith('/prompt')) return res.end(JSON.stringify(receipt))
    if (req.url.endsWith('after=23'))
      return res.end(
        JSON.stringify({
          hasMore: true,
          data: [
            event(24, 'text.ended', { text: '中间过程' }),
            event(25, 'step.ended', { finish: 'tool-calls' }),
          ],
        }),
      )
    res.end(
      JSON.stringify({
        data: [event(26, 'text.ended', { text: '青岚' }), event(27, 'step.ended', { finish: 'stop' })],
      }),
    )
  })
  env.WEFTWICK_OPENCODE_TOKEN = secret
  const first = await executeRemote(args('opencode'), env)
  assert.deepEqual(first, { remoteId: id, text: '青岚' })
  const second = await executeRemote(args('opencode', { prompt: followUp, remoteId: first.remoteId }), env)
  assert.deepEqual(second, first)
  const turn = [
    'POST ' + path + '/prompt',
    'GET ' + path + '/history?limit=100&after=23',
    'GET ' + path + '/history?limit=100&after=25',
  ]
  assert.deepEqual(
    requests.map((r) => r.method + ' ' + r.url),
    ['POST /api/session', ...turn, 'GET ' + path, ...turn],
  )
  assert.deepEqual(requests[1].body, { prompt: { text: context.prompt } })
  assert.deepEqual(requests[5].body, { prompt: { text: followUp } })
  const identity = requests[0].headers['x-user-id']
  assert.match(identity, /^[a-zA-Z0-9_-]{1,64}$/)
  assert.ok(!identity.includes(context.userId))
  assert.ok(
    requests.every(
      (r) => r.headers['x-user-id'] === identity && r.headers.authorization === 'Bearer ' + secret,
    ),
  )
  assert.ok(requests.every((r) => !r.headers['x-ha-token'] && !r.headers['x-opencode-directory']))
})

test('AC-004 OpenCode checks an existing binding before prompting and never silently recreates it', async (t) => {
  const { env, requests } = await fixture(t, (req, res) => {
    res.writeHead(404).end(secret)
  })
  await assert.rejects(executeRemote(args('opencode', { remoteId: '../path' }), env))
  await assert.rejects(executeRemote(args('opencode', { remoteId: id }), env))
  assert.deepEqual(
    requests.map((r) => r.method + ' ' + r.url),
    ['GET ' + path],
  )
})

test('AC-003 OpenCode identities differ for the same local user in two workspaces and between colleagues', async (t) => {
  const { env, requests } = await fixture(t, (req, res) => {
    res.writeHead(404).end()
  })
  for (const identity of [{}, { userId: 'other' }, { workspaceId: 'other' }]) {
    await assert.rejects(executeRemote(args('opencode', { remoteId: id, ...identity }), env), {
      code: 'ENGINE_BINDING',
    })
  }
  assert.equal(new Set(requests.map((r) => r.headers['x-user-id'])).size, 3)
})

test('AC-004 reject a nominally complete response that echoes the gateway credential', async (t) => {
  const { env } = await fixture(t, (req, res) => {
    res.setHeader('content-type', 'text/event-stream')
    res.end(delta(secret) + finished + closed)
  })
  await assert.rejects(
    executeRemote(args('hermes'), env),
    (e) => e.code === 'ENGINE_RESPONSE' && !e.message.includes(secret),
  )
})

test('AC-004 reject OpenCode tool-only failure, foreign events and missing admission cursor', async (t) => {
  for (const bad of [
    event(24, 'step.failed', { error: secret }),
    event(24, 'text.ended', { sessionID: 'ses_other', text: secret }),
    null,
  ]) {
    const { env, requests } = await fixture(t, (req, res) => {
      if (req.url === '/api/session') return res.end(JSON.stringify(session))
      if (req.url.endsWith('/prompt'))
        return res.end(JSON.stringify(bad ? receipt : { data: { sessionID: id } }))
      res.end(JSON.stringify({ data: [bad, event(25, 'step.ended', { finish: 'stop' })] }))
    })
    await assert.rejects(
      executeRemote(args('opencode'), env),
      (e) => !e.message.includes(secret) && e.code !== 'ENGINE_TIMEOUT',
    )
    assert.equal(requests.length, bad ? 3 : 2)
    assert.equal(requests.filter((r) => r.url.endsWith('/prompt')).length, 1)
  }
})

test('AC-004 HTTP errors and redirects neither leak details nor replay credentials', async (t) => {
  const { env, requests, url } = await fixture(t, (req, res, n) => {
    res.writeHead(n === 1 ? 307 : 503, { location: '/private' }).end(secret)
  })
  for (const engine of ['hermes', 'opencode']) {
    await assert.rejects(
      executeRemote(args(engine), env),
      (e) => !e.message.includes(secret) && !e.message.includes(url),
    )
  }
  assert.equal(requests.length, 2)
})

test('AC-004 deadline covers reading the body, and pre-cancelled calls never dispatch', async (t) => {
  const { env, requests } = await fixture(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(delta('部分答复'))
  })
  env.WEFTWICK_ENGINE_TIMEOUT_MS = '150'
  await assert.rejects(executeRemote(args('hermes'), env), { code: 'ENGINE_TIMEOUT' })
  await assert.rejects(executeRemote(args('opencode', { signal: AbortSignal.abort(secret) }), env), {
    code: 'ENGINE_CANCELLED',
  })
  assert.equal(requests.length, 1)
})
