// A fresh SDK process per turn. Only the server can choose the engine, its
// environment and the version of the skill to provide to it.
import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const payload = resolve(process.env.WEFTWICK_HERMES_PAYLOAD ||
  '/Applications/Hermes Agent.app/Contents/Resources/agent-payload')
const python = join(payload, 'venv/bin/python')
const repo = join(payload, 'hermes-agent')
const worker = fileURLToPath(new URL('./hermes_worker.py', import.meta.url))

export function hermesAvailable() {
  try {
    accessSync(python, constants.X_OK)
    accessSync(join(repo, 'run_agent.py'), constants.R_OK)
    accessSync(worker, constants.R_OK)
    // The SDK also loads an optional checkout .env. Only accept a clean payload.
    return !existsSync(join(repo, '.env'))
  } catch {
    return false
  }
}

export async function runHermes({ text, history = [], skill, signal }) {
  signal?.throwIfAborted()
  if (typeof text !== 'string' || !text.trim() || !Array.isArray(history) || history.length % 2 ||
    history.some((m, i) => m?.role !== (i % 2 ? 'assistant' : 'user') || typeof m.content !== 'string')) {
    throw Error('会话格式无效')
  }
  if (!hermesAvailable()) throw Error('Hermes SDK 不可用')
  // Explicit projection keeps source records, credentials and editor metadata
  // out of both the command line and the SDK's context.
  const input = JSON.stringify({
    text,
    history: history.map(({ role, content }) => ({ role, content })),
    skill: skill && { name: skill.name, version: skill.version,
      description: skill.description, instructions: skill.instructions },
  })
  const dir = await mkdtemp(join(tmpdir(), 'weftwick-hermes-'))
  try {
    signal?.throwIfAborted()
    const output = await new Promise((ok, fail) => {
      const child = execFile(python, ['-I', '-B', worker, repo], {
        cwd: dir, signal, timeout: 150_000, killSignal: 'SIGKILL', maxBuffer: 192 * 1024,
        env: {
          HOME: dir, HERMES_HOME: join(dir, '.hermes'), TMPDIR: dir,
          PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', NO_PROXY: '127.0.0.1',
        },
      }, (err, stdout) => {
        // Never relay stack traces, partial generations or diagnostic logs.
        if (err) fail(Error('Hermes 本机执行中断'))
        else ok(stdout)
      })
      // An early interpreter exit can close the pipe before the input write.
      // The process callback is the only completion signal.
      child.stdin?.on('error', () => {}).end(input)
    })
    signal?.throwIfAborted()
    const { answer } = JSON.parse(output)
    if (typeof answer !== 'string' || !answer.trim()) throw Error('Hermes 回答为空')
    return answer.trim()
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 2 })
  }
}
