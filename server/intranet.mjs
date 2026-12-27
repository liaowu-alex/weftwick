import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'

// Configuration is process-owned. Host/Origin and forwarded headers from a client
// can never enable this mode, choose an authority or select a different database.
export function intranetConfig(env, root) {
  const origin = env.WEFTWICK_INTRANET_ORIGIN
  const dir = env.WEFTWICK_DATA_DIR
  if (!origin) {
    if (dir || env.WEFTWICK_BOOTSTRAP_USER || env.WEFTWICK_BOOTSTRAP_PASSWORD || env.WEFTWICK_WORKSPACE_NAME) {
      throw Error('内网配置缺少 HTTPS 来源，请检查 WEFTWICK_INTRANET_ORIGIN')
    }
    return null
  }
  const url = URL.parse(origin)
  if (url?.protocol !== 'https:' || url.origin !== origin) {
    throw Error('WEFTWICK_INTRANET_ORIGIN 仅接受单个规范的 HTTPS 来源，不含路径或结尾斜杠')
  }
  if (!dir || !isAbsolute(dir) || resolve(dir) === root || resolve(dir).startsWith(root + sep)) {
    throw Error('请设置项目外的独立绝对目录 WEFTWICK_DATA_DIR')
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const real = realpathSync(dir)
  if (real === root || real.startsWith(root + sep) || (statSync(real).mode & 0o077)) {
    throw Error('内网目录必须位于项目之外且仅限服务账号读写，建议权限 0700')
  }
  const dbPath = join(real, 'weftwick.sqlite')
  if (existsSync(join(real, 'accounts.txt')) || (existsSync(dbPath) && realpathSync(dbPath) !== dbPath)) {
    throw Error('内网目录不可复用试用目录或数据库链接')
  }
  return { origin, host: url.host, dbPath }
}

export function validIntranetRequest(req, config) {
  const { host, origin } = req.headers
  return host === config.host &&
    (origin === undefined ? req.method !== 'POST' : origin === config.origin)
}
