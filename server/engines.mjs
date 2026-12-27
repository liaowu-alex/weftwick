// Both gateways remain server-side. Nothing in a request selects a URL or a credential.
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const providers = [
  { id: 'hermes', name: 'Hermes HA' },
  { id: 'opencode', name: 'OpenCode Service' },
]
const maxBytes = 8 * 1024 * 1024

const errors = {
  ENGINE_CONFIG: '引擎配置缺失或无效，请联系管理员。',
  ENGINE_INPUT: '缺少有效的工作区、成员、会话或任务内容。',
  ENGINE_TIMEOUT: '等待超时，远端可能仍在执行，请先核对执行状态。',
  ENGINE_CANCELLED: '已停止本地等待，远端可能仍在执行。',
  ENGINE_RESPONSE: '远端没有返回可核实的完整结果，请先核对执行状态。',
  ENGINE_UNAVAILABLE: '无法确认远端状态，请联系管理员核对服务与任务记录。',
  ENGINE_AUTH: '远端拒绝访问，请联系管理员检查服务凭据。',
  ENGINE_BUSY: '远端会话正忙，请等待上一轮结束。',
  ENGINE_FAILED: '远端执行失败或中断，请核对任务记录。',
  ENGINE_BINDING: '无法验证原有会话，请联系管理员核对绑定。',
}
class EngineError extends Error {
  constructor(code) {
    super(errors[code])
    this.code = code
  }
}
function fail(code = 'ENGINE_RESPONSE') {
  throw new EngineError(code)
}

function config(engine, env) {
  if (!providers.some((p) => p.id === engine)) return null
  const prefix = 'WEFTWICK_' + engine.toUpperCase()
  const url = URL.parse(env[prefix + '_URL'])
  const token = env[prefix + '_TOKEN'] || ''
  const timeout = Number(env.WEFTWICK_ENGINE_TIMEOUT_MS ?? 120_000)
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 1_800_000) return null
  if (!url || url.username || url.password || url.search || url.hash) return null
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null
  if ((engine === 'hermes' && !token) || /[^!-~]/.test(token)) return null
  return { base: url.origin + url.pathname.replace(/\/+$/, ''), token, timeout }
}

export function engineStatus(env = process.env) {
  return providers.map((p) => ({ ...p, configured: !!config(p.id, env) }))
}

// A bounded reader covers compressed responses and chunked transport alike.
async function* readChunks(response) {
  if (!response.body) fail()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > maxBytes) fail()
    yield decoder.decode(chunk, { stream: true })
  }
  yield decoder.decode()
}

function parseJSON(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    fail()
  }
}

function client(base, headers, signal) {
  return async (path, body, stream = false) => {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Accept: stream ? 'text/event-stream' : 'application/json',
      },
      body: JSON.stringify(body),
      signal,
      redirect: 'manual',
    })
    if (!response.ok) {
      await response.body?.cancel()
      if ([401, 403].includes(response.status)) fail('ENGINE_AUTH')
      if (response.status === 404) fail('ENGINE_BINDING')
      if (response.status === 409) fail('ENGINE_BUSY')
      fail('ENGINE_UNAVAILABLE')
    }
    if (stream) {
      if (!/^text\/event-stream\b/i.test(response.headers.get('content-type') || '')) {
        await response.body?.cancel()
        fail()
      }
      return response
    }
    let raw = ''
    for await (const part of readChunks(response)) raw += part
    const value = parseJSON(raw)
    if (!value || value.error) fail()
    return value
  }
}

// HA emits a stream of data frames followed by its own settlement event.
// Bare EOF, [DONE], and text deltas alone do not prove a committed turn.
async function* events(response) {
  let pending = ''
  for await (const part of readChunks(response)) {
    pending += part
    const blocks = pending.split(/\r?\n\r?\n/)
    pending = blocks.pop()
    for (const block of blocks) {
      const data = block
        .split(/\r?\n/)
        .filter((x) => x.startsWith('data:'))
        .map((x) => x.slice(5).trimStart())
        .join('\n')
      if (data && data !== '[DONE]') yield parseJSON(data)
    }
  }
}

function messageContent(item) {
  if (item?.type !== 'message' || (item.role && item.role !== 'assistant')) return ''
  if (typeof item.content === 'string') return item.content
  return [item.content]
    .flat()
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
}

function identity(...ids) {
  // A stable, unambiguous namespace, not a substitute for gateway authentication.
  return 'ww_' + createHash('sha256').update(JSON.stringify(ids)).digest('hex').slice(0, 40)
}

async function hermes(task, cfg, signal) {
  const { workspaceId, userId, sessionId, prompt, onProgress } = task
  const remoteId = identity(workspaceId, userId, sessionId)
  if (task.remoteId && task.remoteId !== remoteId) fail('ENGINE_BINDING')
  const request = client(
    cfg.base,
    {
      'X-HA-Token': cfg.token,
      'X-HA-Chat': '1',
      'X-Hermes-Session-Key': remoteId,
    },
    signal,
  )
  const response = await request(
    '/v1/responses',
    { input: prompt, conversation: remoteId, stream: true },
    true,
  )
  onProgress?.('Hermes 已接收，等待会话完成')
  let committed = false
  let full = ''
  const pieces = new Map()
  for await (const event of events(response)) {
    const key = event.item_id || event.item?.id || event.output_index || 0
    switch (event.type) {
      case 'response.output_text.delta':
        if (typeof event.delta === 'string') pieces.set(key, (pieces.get(key) || '') + event.delta)
        break
      case 'response.output_text.done':
        if (event.text) pieces.set(key, event.text)
        break
      case 'response.output_item.done': {
        const message = messageContent(event.item)
        if (message) pieces.set(key, message)
        break
      }
      case 'response.completed': {
        const result = event.response
        if (!result?.id || result.error || (result.status && result.status !== 'completed')) fail()
        committed = true
        full = result.output_text || result.output?.map(messageContent).filter(Boolean).at(-1) || ''
        break
      }
      case 'error':
      case 'response.incomplete':
      case 'response.failed':
        fail('ENGINE_FAILED')
        break
      case 'ha.turn_ended':
        if (event.status !== 'completed') fail('ENGINE_FAILED')
        if (!committed) fail()
        return { text: full || [...pieces.values()].at(-1), remoteId }
    }
  }
  fail()
}

async function opencode(task, cfg, signal) {
  const request = client(
    cfg.base,
    {
      'x-user-id': identity(task.workspaceId, task.userId),
      ...(cfg.token ? { Authorization: 'Bearer ' + cfg.token } : {}),
    },
    signal,
  )
  let id = task.remoteId
  if (!id) id = (await request('/api/session', {})).data?.id
  if (typeof id !== 'string' || !/^ses[a-zA-Z0-9._-]{0,124}$/.test(id)) fail('ENGINE_BINDING')
  const path = '/api/session/' + id
  // /prompt can create an unknown id. Verify the original binding on resume.
  if (task.remoteId) {
    const info = await request(path)
    if ((info.data ?? info).id !== id) fail('ENGINE_BINDING')
  }
  const { data: receipt } = await request(path + '/prompt', { prompt: { text: task.prompt } })
  if (receipt?.sessionID !== id) fail('ENGINE_BINDING')
  let after = receipt.admittedSeq
  if (!Number.isSafeInteger(after) || after < 0) fail()
  task.onProgress?.('OpenCode 已入队，等待执行结果')

  // Poll only durable history. It retains text.ended even if a live SSE
  // event was lost before the prompt receipt reached us. Never retry a POST.
  const textParts = []
  let textBytes = 0
  let messageID
  for (;;) {
    const page = await request(path + '/history?limit=100&after=' + after)
    if (!Array.isArray(page.data) || (page.hasMore && !page.data.length)) fail()
    for (const raw of page.data) {
      const seq = raw.durable?.seq
      if (!Number.isSafeInteger(seq) || seq <= after) fail()
      after = seq
      const data = raw.data ?? raw
      if (data.sessionID !== id) fail('ENGINE_BINDING')
      if (raw.type === 'session.next.step.failed') fail('ENGINE_FAILED')
      if (raw.type === 'session.next.prompted') fail('ENGINE_BUSY')
      if (raw.type === 'session.next.text.ended') {
        if (typeof data.text !== 'string' || (messageID && messageID !== data.assistantMessageID)) fail()
        textBytes += Buffer.byteLength(data.text)
        if (textBytes > maxBytes) fail()
        messageID = data.assistantMessageID
        textParts.push(data.text)
      }
      if (raw.type === 'session.next.step.ended') {
        if (messageID && messageID !== data.assistantMessageID) fail()
        if (['tool-calls', 'tool_calls'].includes(data.finish)) {
          textParts.length = 0
          textBytes = 0
          messageID = undefined
          continue
        }
        if (data.finish && !['stop', 'end_turn'].includes(data.finish)) fail('ENGINE_FAILED')
        return { text: textParts.join(''), remoteId: id }
      }
    }
    if (!page.hasMore) await delay(750, undefined, { signal })
  }
}

export async function executeRemote(task, env = process.env) {
  const cfg = config(task?.engine, env)
  if (!cfg) fail('ENGINE_CONFIG')
  if (
    ![task.workspaceId, task.userId, task.sessionId, task.prompt].every(
      (x) => typeof x === 'string' && x.trim(),
    )
  )
    fail('ENGINE_INPUT')
  const deadline = AbortSignal.timeout(cfg.timeout)
  const signal = task.signal ? AbortSignal.any([task.signal, deadline]) : deadline
  try {
    signal.throwIfAborted()
    const run = task.engine === 'hermes' ? hermes : opencode
    const result = await run(task, cfg, signal)
    signal.throwIfAborted()
    if (typeof result.text !== 'string' || !result.text.trim()) fail()
    if (cfg.token && result.text.includes(cfg.token)) fail()
    return result
  } catch (err) {
    if (task.signal?.aborted) fail('ENGINE_CANCELLED')
    if (deadline.aborted) fail('ENGINE_TIMEOUT')
    if (err instanceof EngineError) throw err
    // Deliberately discard raw transport messages and response bodies.
    fail('ENGINE_UNAVAILABLE')
  }
}
