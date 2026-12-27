import { createServer as httpServer } from 'node:http'
import { createReadStream, realpathSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ApiError, createApi } from './api.mjs'
import { openStore, recoverInterrupted, transaction } from './store.mjs'
import { initFlows } from './flows.mjs'
import { initOffice } from './office.mjs'
import { initChat } from './chat.mjs'
import { hermesAvailable, runHermes } from './hermes-local.mjs'
import { intranetConfig, validIntranetRequest } from './intranet.mjs'
import { engineStatus, executeRemote } from './engines.mjs'
import { executeLocal } from './local.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
}

function staticResponse(req, res, dist, path) {
  if (!['GET', 'HEAD'].includes(req.method)) throw new ApiError(405, '不支持的请求方法')
  let file, stat
  try {
    const name = path === '/' ? '/index.html' : decodeURIComponent(path)
    if (name.split('/').some((part) => part.startsWith('.'))) throw Error()
    file = realpathSync(join(dist, name))
    if (!file.startsWith(realpathSync(dist) + sep) || !Object.hasOwn(types, extname(file))) throw Error()
    stat = statSync(file)
    if (!stat.isFile()) throw Error()
  } catch {
    throw new ApiError(404, '找不到页面或文件')
  }
  res.setHeader('Content-Type', types[extname(file)])
  res.setHeader('Content-Length', stat.size)
  if (req.method === 'HEAD') return res.end()
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res)
}

async function readBody(req, path) {
  if (req.method !== 'POST') return {}
  if (req.headers['content-type']?.toLowerCase().split(';')[0].trim() !== 'application/json')
    throw new ApiError(415, '请使用 JSON 请求')
  const limit = (['/api/flows', '/api/meeting-prd', '/api/office'].includes(path) ? 512 : 96) * 1024
  if (Number(req.headers['content-length']) > limit) throw new ApiError(413, '请求内容过大')
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) throw new ApiError(413, '请求内容过大')
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error()
    return data
  } catch {
    throw new ApiError(400, 'JSON 格式有误')
  }
}

export function createServer({
  dbPath,
  distPath = join(root, 'dist'),
  env = process.env,
  generatePrd = async (meeting) => (await import('./prd.mjs')).generatePrd(meeting),
  generateTechPlan = async (flow) => (await import('./tech-plan.mjs')).generateTechPlan(flow),
  generateEvaluation = async (flow) => (await import('./evaluation.mjs')).generateEvaluation(flow),
  generateProposal = async (flow, prior) => (await import('./evaluation.mjs')).generateProposal(flow, prior),
  draftOffice = async (input) => (await import('./office-draft.mjs')).draftOffice(input),
  exportOffice = async (input) => (await import('./office-export.mjs')).exportOffice(input),
  ...adapters
} = {}) {
  const intranet = intranetConfig(env, root)
  if (intranet && dbPath && resolve(dbPath) !== resolve(env.WEFTWICK_DATA_DIR, 'weftwick.sqlite')) {
    throw Error('内网模式必须使用独立的内网目录')
  }
  const target = intranet?.dbPath ?? dbPath ?? join(root, '.local', 'weftwick.sqlite')
  const db = openStore(target, intranet ? env : null)
  try {
    transaction(db, () => {
      initFlows(db)
      initOffice(db)
      initChat(db)
      db.exec(`
        CREATE TABLE IF NOT EXISTS evaluation_reports (
          wid TEXT NOT NULL,
          flow_id TEXT NOT NULL REFERENCES flows(id),
          flow_version INTEGER NOT NULL,
          author_id TEXT NOT NULL,
          report_id TEXT NOT NULL,
          report TEXT NOT NULL,
          generated_at INTEGER NOT NULL,
          delivered_version INTEGER,
          PRIMARY KEY(wid, flow_id, flow_version, author_id),
          UNIQUE(wid, flow_id, delivered_version),
          FOREIGN KEY(wid, author_id) REFERENCES users(wid, id)
        )
      `)
    })
  } catch (error) {
    db.close()
    throw error
  }
  const api = createApi(db, {
    runHermes, hermesAvailable: adapters.runHermes ? () => true : hermesAvailable,
    executeRemote, executeLocal, engineStatus, generatePrd, generateTechPlan, generateEvaluation, generateProposal,
    draftOffice, exportOffice, env, ...adapters, intranet: Boolean(intranet),
  })
  const server = httpServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
    )
    try {
      const host = req.headers.host || ''
      if (intranet) {
        if (!validIntranetRequest(req, intranet)) throw new ApiError(403, '内网访问来源不符')
      } else if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host)) throw new ApiError(403, '仅允许本机访问')
      const origin = intranet?.origin ?? 'http://' + host
      const url = new URL(req.url, origin)
      if (url.origin !== origin) throw new ApiError(403, '来源不符')
      if (!url.pathname.startsWith('/api/')) return staticResponse(req, res, distPath, url.pathname)
      const site = req.headers['sec-fetch-site']
      if (
        (site && !['same-origin', 'none'].includes(site)) ||
        (req.headers.origin && req.headers.origin !== origin)
      ) {
        throw new ApiError(403, '不接受跨站请求')
      }
      const data = await api.handle(req, res, url.pathname, await readBody(req, url.pathname))
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    } catch (error) {
      if (res.headersSent) return res.destroy()
      const visible = error instanceof ApiError
      if (!req.complete) {
        res.setHeader('Connection', 'close')
        req.resume()
      }
      res.writeHead(visible ? error.status : 500, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: visible ? error.message : '服务暂时不可用，请稍后重试' }))
    }
  })
  server.once('listening', () => recoverInterrupted(db))
  server.on('close', () => {
    api.stop()
    db.close()
  })
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4280)
  const server = createServer()
  server.listen(port, '127.0.0.1', () => {
    if (process.env.WEFTWICK_INTRANET_ORIGIN) {
      console.log('Weftwick · 内网代理上游已启动，端口 ' + server.address().port)
    } else {
      console.log('Weftwick · http://127.0.0.1:' + server.address().port)
      console.log('Local accounts: ' + join(root, '.local', 'accounts.txt'))
    }
  })
}
