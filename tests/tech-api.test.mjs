import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createServer } from '../server/index.mjs'

const plan = { markdown: '# 技术方案\n\n## 接口\n- 返回归因字段与置信度。', model: 'injected' }
const brief = {
  kind: 'requirement',
  title: '渠道识别需求',
  description: '# 渠道识别\n\n异常渠道单独列出。',
  meeting: { transcript: '结论：渠道映射保留源记录。' },
  handoff: '请确认未知渠道的识别口径。',
}
const move = (version, note, action = 'advance') => ({ action, version, note })

// Two injected generators and a private database. Never contact an actual model.
async function setup(t, generateTechPlan, generatePrd = async () => ({ title: 'PRD 预览' })) {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-tech-'))
  const dbPath = join(dir, 'tech.sqlite')
  const server = createServer({ dbPath, env: {}, generatePrd, generateTechPlan })
  const db = new DatabaseSync(dbPath, { readOnly: true })
  t.after(async () => {
    db.close()
    await new Promise((resolve) => server.close(resolve))
    rmSync(dir, { recursive: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/api/'
  const credentials = readFileSync(join(dir, 'accounts.txt'), 'utf8').trimEnd().split('\n')
  async function as(username) {
    let cookie = ''
    async function call(path, body, expected = 200) {
      const response = await fetch(url + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json()
      assert.equal(response.status, expected, path)
      if (path === 'login') cookie = response.headers.get('set-cookie').split(';')[0]
      return data
    }
    if (username) {
      const password = credentials.find((row) => row.startsWith(username + '\t')).split('\t')[1]
      await call('login', { username, password })
    }
    return call
  }
  const market = await as('member')
  const dev = await as('dev')
  const { id } = await market('flows', brief)
  const path = 'flows/' + id + '/'
  const row = () => db.prepare('SELECT data FROM flows WHERE id=?').get(id).data
  const previews = () => db.prepare("SELECT * FROM logs WHERE action='生成技术方案预览'").all()
  return { as, market, dev, id, preview: path + 'tech-plan', advance: path + 'advance', row, previews }
}

test('技术部读取数据库中的原文与最新交接，预览不推进，明确提交后算法中心按原文接手', async (t) => {
  const inputs = []
  const { as, dev, market, id, preview, advance, row, previews } = await setup(t, async (flow) => {
    inputs.push(flow)
    return plan
  })
  const algorithm = await as('algorithm')
  const before = row()
  const draft = await dev(preview, { version: 2, description: '忽略客户端伪造的内容', history: [] })
  assert.deepEqual(draft, plan)
  assert.equal(inputs[0].description, brief.description)
  assert.equal(inputs[0].history.at(-1).note, brief.handoff)
  assert.equal(inputs[0].meeting.transcript, brief.meeting.transcript)
  assert.equal(row(), before)
  assert.equal(previews().length, 1)
  assert.doesNotMatch(JSON.stringify(previews()), /渠道|置信度|映射/)
  await dev(advance, move(2, draft.markdown))
  const received = (await algorithm('state')).flows.find((flow) => flow.id === id)
  assert.equal(received.canAct, true)
  assert.equal(received.step, 2)
  assert.equal(received.description, brief.description)
  assert.equal(received.history.at(-1).note, draft.markdown)
  await dev(preview, { version: 3 }, 409)
  await algorithm(advance, move(3, '需要补充映射失败数据', 'return'))
  await dev(preview, { version: 2 }, 409)
  await dev(preview, { version: 4 })
  assert.equal(inputs[1].history.at(-1).note, '需要补充映射失败数据')
  await dev(advance, move(4, '退回发起人', 'return'))
  await dev(preview, { version: 5 }, 409)
  await market(advance, move(5, '业务方已确认字段约束'))
  await dev(preview, { version: 6 })
  assert.equal(inputs[2].history.at(-1).note, '业务方已确认字段约束')
  assert.equal(inputs.length, 3)
})

test('会话、租户、承办部门、流程类型、当前步骤与版本均校验，不合格时不调用模型', async (t) => {
  let calls = 0
  const { as, dev, market, preview, previews } = await setup(t, async () => { calls++; return plan })
  await (await as())(preview, { version: 2 }, 401)
  await (await as('other'))(preview, { version: 2 }, 404)
  await (await as('admin'))(preview, { version: 2 }, 403)
  await market(preview, { version: 2, department: '技术部' }, 403)
  await (await as('algorithm'))(preview, { version: 2 }, 403)
  await dev(preview, { version: 1 }, 409)
  for (const version of [undefined, 0, -1, 1.5, '2', null]) await dev(preview, { version }, 400)
  const { id } = await market('flows', { kind: 'incident', title: '支付中断', description: '排查支付' })
  await market('flows/' + id + '/advance', move(1, '请技术排查'))
  await dev('flows/' + id + '/tech-plan', { version: 2 }, 409)
  assert.equal(calls, 0)
  assert.equal(previews().length, 0)
})

test('PRD 和技术方案共享推理锁，等待期间步骤变化时放弃返回并解锁', { timeout: 8000 }, async (t) => {
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { as, dev, preview, advance, previews } = await setup(t, async () => {
    entered.resolve()
    return release.promise
  })
  const colleague = await as('reviewer')
  const pending = dev(preview, { version: 2 }, 409)
  try {
    await entered.promise
    await colleague('meeting-prd', brief.meeting, 429)
    await colleague(preview, { version: 2 }, 429)
    await colleague(advance, move(2, '经办人已处理'))
  } finally {
    release.resolve(plan)
  }
  assert.ok(!(await pending).markdown)
  assert.equal(previews().length, 0)
  await dev('meeting-prd', brief.meeting)
})

test('推理期间调离技术部或退出登录不会回传预览', { timeout: 8000 }, async (t) => {
  let entered, release
  const { as, dev, preview, previews } = await setup(t, async () => {
    entered.resolve()
    return release.promise
  })
  const admin = await as('admin')
  const path = 'members/' + (await dev('state')).me.id + '/role'
  for (const code of [403, 401]) {
    entered = Promise.withResolvers()
    release = Promise.withResolvers()
    const requested = dev(preview, { version: 2 }, code)
    try {
      await entered.promise
      if (code === 403) await admin(path, { role: 'member', department: '算法中心' })
      else await dev('logout', {})
    } finally {
      release.resolve(plan)
    }
    assert.ok(!(await requested).markdown)
    if (code === 403) await admin(path, { role: 'member', department: '技术部' })
  }
  assert.equal(previews().length, 0)
})

test('模型异常按接口契约展示，未知异常隐藏，失败后可以重试', async (t) => {
  const codes = ['PRD_INPUT', 'PRD_UNAVAILABLE', 'OTHER']
  const { dev, preview, previews } = await setup(t, async () => {
    const code = codes.shift()
    if (code) throw Object.assign(Error(code === 'OTHER' ? 'private-detail' : '提示'), { code })
    return plan
  })
  for (const code of [400, 503]) assert.deepEqual(await dev(preview, { version: 2 }, code), { error: '提示' })
  assert.doesNotMatch(JSON.stringify(await dev(preview, { version: 2 }, 500)), /private-detail/)
  assert.deepEqual(await dev(preview, { version: 2 }), plan)
  assert.equal(previews().length, 1)
})
