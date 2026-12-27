import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createServer } from '../server/index.mjs'
import { dataset, datasetId, scoringPrompt } from '../server/evaluation.mjs'

const brief = {
  kind: 'requirement',
  title: '商品召回',
  description: '# 需求原文\n\n按新客分组对比通过率。',
  handoff: '检查召回耗时',
  meeting: { transcript: '决定：保留新客分组。' },
}
const plan = '# 技术方案\n\n候选召回接口需记录耗时。'
const move = (version, note, evaluationId, action = 'advance') => ({ version, note, action, evaluationId })
const report = (id) => ({
  id, markdown: '# 评测报告\n\n仅保留已核实证据。', measurements: [{ key: 'latency', value: null }],
})

// Private DB, ephemeral loopback ports and injected generators only.
async function setup(t, generateEvaluation, generateProposal = async () => assert.fail('未预期的起草请求')) {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-eval-'))
  const dbPath = join(dir, 'workspace.sqlite')
  let server, url, db
  async function stop() {
    db?.close()
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
  async function restart() {
    await stop()
    server = createServer({
      dbPath, env: {}, generateEvaluation, generateProposal,
      generatePrd: async () => ({ title: '会议' }),
      generateTechPlan: async () => ({ markdown: plan }),
    })
    db = new DatabaseSync(dbPath, { readOnly: true })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port + '/api/'
  }
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true })
  })
  await restart()
  const credentials = readFileSync(join(dir, 'accounts.txt'), 'utf8').trimEnd().split('\n')
  async function as(username, password) {
    let cookie = ''
    async function call(path, body, expected = 200) {
      const response = await fetch(url + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json()
      assert.equal(response.status, expected, path + ' ' + (data.error || ''))
      if (path === 'login') cookie = response.headers.get('set-cookie').split(';')[0]
      return data
    }
    if (username) {
      password ??= credentials.find((line) => line.startsWith(username + '\t')).split('\t')[1]
      await call('login', { username, password })
    }
    return call
  }
  const market = await as('member')
  const dev = await as('dev')
  const alg = await as('algorithm')
  const admin = await as('admin')
  async function add(username, department) {
    const person = { name: username, username, department, role: 'member', password: 'testing-only' }
    await admin('members', person)
    return as(username, person.password)
  }
  async function submit(input = brief) {
    const { id } = await market('flows', input)
    const advance = 'flows/' + id + '/advance'
    await dev(advance, move(2, plan))
    return { id, advance, path: 'flows/' + id + '/evaluation' }
  }
  const flow = await submit()
  const original = () => db.prepare('SELECT data FROM flows WHERE id=?').get(flow.id).data
  return { as, add, submit, market, dev, alg, admin, restart, original, ...flow }
}

test('私稿仅本人读取，重开保留，明确交付后发起人、发起部门及算法中心验收归档可回看', async (t) => {
  const received = []
  const first = report('draft-A')
  const { as, add, market, dev, alg, admin, path, advance, restart, original } = await setup(t, async (flow) => {
    received.push(flow)
    return first
  })
  const colleague = await add('alg-colleague', '算法中心')
  const another = await add('market-colleague', '市场部')
  const before = original()
  assert.deepEqual(await alg(path), { report: null })
  const actual = await alg(path, { version: 3, description: '伪造', history: [], report: { id: '伪造' } })
  assert.deepEqual(actual, first)
  assert.equal(received[0].description, brief.description)
  assert.equal(received[0].history.at(-1).note, plan)
  assert.equal(original(), before)
  await restart()
  assert.deepEqual(await alg(path), { report: first })
  assert.deepEqual(await colleague(path), { report: null })
  for (const viewer of [market, another, dev, admin]) await viewer(path, undefined, 403)
  assert.doesNotMatch(JSON.stringify(await admin('state')), /仅保留已核实证据|draft-A/)
  await colleague(advance, move(3, '盗用私稿', first.id), 409)
  await alg(advance, move(3, '错号', 'forged'), 409)
  await alg(advance, move(3, '', first.id), 400)
  await alg(advance, move(3, '不应允许', first.id, 'return'), 400)
  assert.equal(original(), before)
  await alg(advance, move(3, '提交核对意见', first.id))
  const handed = JSON.parse(original())
  assert.equal(handed.history.at(-1).note, '提交核对意见')
  assert.equal(handed.description, brief.description)
  assert.equal(handed.step, 3)
  for (const viewer of [market, another, alg, colleague]) assert.deepEqual(await viewer(path), { report: first })
  await dev(path, undefined, 403)
  await (await as('other'))(path, undefined, 404)
  await alg(path, { version: 4 }, 409)
  await market(advance, move(4, '验收完成'))
  assert.equal(JSON.parse(original()).step, 4)
  for (const viewer of [market, another, alg, colleague]) assert.deepEqual(await viewer(path), { report: first })
  assert.equal(received.length, 1)
})

test('退回隔离已发布报告，重新生成按新版交付，旧版或其他单的编号无法复用', async (t) => {
  let i = 0
  const calls = []
  const { market, alg, advance, path, submit } = await setup(t, async (flow) => {
    calls.push(flow)
    return report('iteration-' + ++i)
  })
  const old = await alg(path, { version: 3 })
  const another = await submit()
  await alg(another.advance, move(3, '挪用其他单据', old.id), 409)
  await alg(advance, move(3, '已核实', old.id))
  await market(advance, move(4, '请补充延迟分布', undefined, 'return'))
  assert.deepEqual(await alg(path), { report: null })
  await market(path, undefined, 403)
  await alg(advance, move(5, '旧版不能提交', old.id), 409)
  await alg(path, { version: 3 }, 409)
  const next = await alg(path, { version: 5 })
  assert.equal(calls[1].history.at(-1).note, '请补充延迟分布')
  await alg(advance, move(5, '补测完成', next.id))
  assert.deepEqual(await market(path), { report: next })
  await market(advance, move(6, '需再次复核', undefined, 'return'))
  await alg(path, { version: 7 })
  await alg(advance, move(7, '按原有流程仅提交文字'))
  assert.deepEqual(await market(path), { report: null })
  await market(advance, move(8, '已验收文字意见'))
  assert.deepEqual(await alg(path), { report: null })
})

test('越权与非法版本不调用生成器，生成异常保留之前私稿，成功更新后旧 ID 不可交付', async (t) => {
  let i = 0
  const { as, dev, market, admin, alg, path, advance } = await setup(t, async () => {
    i++
    if (i === 2) throw Object.assign(Error('模型未就绪'), { code: 'PRD_UNAVAILABLE' })
    if (i === 3) throw Error('private-details')
    if (i === 4) return { markdown: '没有报告编号' }
    if (i === 5) return { ...report('other'), flowId: 'other-flow' }
    if (i === 6) return { ...report('stale'), version: 1 }
    return report('revision-' + i)
  })
  await (await as())(path, { version: 3 }, 401)
  await (await as('other'))(path, { version: 3 }, 404)
  for (const viewer of [dev, market, admin]) await viewer(path, { version: 3, department: '算法中心' }, 403)
  await alg(path, { version: '3' }, 400)
  await alg(path, { version: 2 }, 409)
  assert.equal(i, 0)
  const old = await alg(path, { version: 3 })
  await alg(path, { version: 3 }, 503)
  assert.doesNotMatch(JSON.stringify(await alg(path, { version: 3 }, 500)), /private-details/)
  for (let i = 0; i < 3; i++) await alg(path, { version: 3 }, 503)
  assert.deepEqual(await alg(path), { report: old })
  const edited = await alg(path, { version: 3 })
  assert.deepEqual(await alg(path), { report: edited })
  await alg(advance, move(3, '绑定旧 ID', old.id), 409)
  await alg(advance, move(3, '验收当前版本', edited.id))
  assert.deepEqual(await market(path), { report: edited })
})

test('与其他预览共锁，模型等待期间更改权限或流程时不保存也不返回结果', { timeout: 10000 }, async (t) => {
  let entered, release
  const { alg, add, admin, market, advance, path } = await setup(t, async () => {
    entered.resolve()
    return release.promise
  })
  const colleague = await add('alg-2', '算法中心')
  const role = 'members/' + (await alg('state')).me.id + '/role'
  for (const code of [403, 409]) {
    entered = Promise.withResolvers()
    release = Promise.withResolvers()
    const pending = alg(path, { version: 3 }, code)
    try {
      await entered.promise
      await market('meeting-prd', brief.meeting, 429)
      await colleague(path, { version: 3 }, 429)
      if (code === 403) await admin(role, { role: 'member', department: '技术部' })
      else await colleague(advance, move(3, '流程已流转'))
    } finally {
      release.resolve(report('late-result'))
    }
    assert.ok(!(await pending).id)
    if (code === 403) await admin(role, { role: 'member', department: '算法中心' })
    assert.deepEqual(await alg(path), { report: null })
  }
  assert.deepEqual(await market(path), { report: null })
})

test('业务退回后仅比较上轮已交付结果，不能伪造策略、样本或差异', async (t) => {
  let calls = 0
  const { alg, market, path, advance } = await setup(t, async (flow) => {
    calls++
    const scores = flow.strategy === 'intent-v2' ? [0.9, 0.3, 0.1] : [0.8, 0, 0.96]
    return {
      id: 'r-' + calls, strategy: flow.strategy, flowId: flow.id, version: flow.version, note: '本轮结果',
      datasetId: 'inquiry', threshold: 0.85,
      rows: scores.map((score, i) => ({ id: 'q' + i, text: 'row ' + i, positive: true, score })),
    }
  })
  for (const strategy of [null, true, 'other', ['baseline']]) await alg(path, { version: 3, strategy }, 400)
  await alg(path, { version: 3, strategy: 'intent-v2', history: [{ action: 'return' }] }, 409)
  assert.equal(calls, 0)
  const first = await alg(path, { version: 3 })
  assert.equal(first.strategy, 'baseline')
  assert.equal(first.comparison, undefined)
  await alg(advance, move(3, '交付', first.id))
  await market(advance, move(4, '请复测', undefined, 'return'))
  await alg(path, { version: 3, strategy: 'intent-v2' }, 409)
  const next = await alg(path, { version: 5, strategy: 'intent-v2', comparison: { correctBefore: 3 } })
  assert.deepEqual(next.comparison, {
    correctBefore: 1, fixed: ['q0'], remaining: ['q1'], regressions: ['q2'],
    previousScores: { q0: 0.8, q1: 0, q2: 0.96 },
    previousId: first.id, previousPrompt: scoringPrompt(first),
  })
  assert.match(next.note, /已修正 q0，仍错 q1，新增误判 q2/)
  await market(path, undefined, 403)
  await alg(advance, move(5, next.note, next.id))
  assert.deepEqual((await market(path)).report, next)
})

const procurement = {
  ...brief,
  description: '采购询盘置信度达到或超过 0.85 进销售，低于 0.85 或超时进入人工队列。同一 ID 重试三次去重。',
}
const exampleReport = (flow) => ({
  flowId: flow.id, version: flow.version, id: 'run-' + flow.version,
  note: '已执行', strategy: flow.strategy, prompt: flow.prompt,
  datasetId, threshold: 0.85,
  rows: dataset.map(x => ({ ...x, score: 0.1 })),
})
const suggestion = { candidate: 'Consider the direction of trade and distinguish a new purchase from a follow-up to an existing order.', focus: ['方向'] }

test('退回后起草仅使用上轮交付报告，私稿不变。确认后仅采用编辑过的提示词评分', async (t) => {
  const calls = [], proposed = []
  const { submit, alg, market, dev, as } = await setup(t, async flow => {
    calls.push(flow)
    return exampleReport(flow)
  }, async (flow, prior) => {
    proposed.push({ flow, prior })
    return { ...suggestion, privateDetails: '禁止透传' }
  })
  const { id, advance, path } = await submit(procurement)
  const api = 'flows/' + id + '/prompt-proposal'
  const assisted = { version: 5, strategy: 'assisted', prompt: suggestion.candidate }
  await alg(api, { version: 3 }, 409)
  await alg(path, { ...assisted, version: 3 }, 409)
  const first = await alg(path, { version: 3 })
  await alg(advance, move(3, '第一轮', first.id))
  await market(advance, move(4, '重新评测', undefined, 'return'))
  await alg(api, { version: 3 }, 409)
  await market(api, { version: 5 }, 403)
  await dev(api, { version: 5 }, 403)
  await (await as('other'))(api, { version: 5 }, 404)
  for (const prompt of [undefined, ' '.repeat(100), 'x'.repeat(79), 'x'.repeat(1401), null])
    await alg(path, { ...assisted, prompt }, 400)
  await alg(path, { ...assisted, strategy: 'baseline' }, 400)
  await alg(path, { ...assisted, strategy: 'intent-v2' }, 400)
  assert.equal(calls.length, 1)
  assert.equal(proposed.length, 0)
  const draft = await alg(api, { version: 5, prior: { id: '伪造' }, history: [] })
  assert.deepEqual(draft, { ...suggestion, previousId: first.id, previousPrompt: scoringPrompt(first) })
  assert.deepEqual(proposed[0].prior, first)
  assert.equal(proposed[0].flow.history.at(-1).note, '重新评测')
  assert.deepEqual(await alg(path), { report: null })
  const prompt = suggestion.candidate + ' Account for reverse offers.'
  const next = await alg(path, { ...assisted, prompt })
  assert.equal(calls[1].prompt, prompt)
  assert.equal(calls[1].prior, undefined)
  assert.equal(next.comparison.previousId, first.id)
  assert.equal(next.comparison.previousPrompt, scoringPrompt(first))
  await alg(api, { version: 5 })
  assert.deepEqual((await alg(path)).report, next)
  await alg(advance, move(5, '仅文本交付'))
  await market(advance, move(6, '再退回', undefined, 'return'))
  await alg(api, { version: 7 }, 409)
  assert.equal(proposed.length, 2)
})

test('起草前检查样本可比，等待期间与评测共锁，发起后流转丢弃候选', {timeout: 15000}, async (t) => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  let mismatch = true
  const { submit, alg, market } = await setup(t, async flow => {
    const r = exampleReport(flow)
    if (mismatch) r.rows[0].text += 'changed'
    return r
  }, async () => {
    entered.resolve()
    return release.promise
  })
  for (const invalid of [true, false]) {
    mismatch = invalid
    const { id, advance, path } = await submit(procurement)
    const api = 'flows/' + id + '/prompt-proposal'
    const first = await alg(path, { version: 3 })
    await alg(advance, move(3, '交付', first.id))
    await market(advance, move(4, '复测', undefined, 'return'))
    if (invalid) {
      await alg(api, {version: 5}, 409)
      continue
    }
    const pending = alg(api, { version: 5 }, 409)
    try {
      await entered.promise
      await alg(path, { version: 5 }, 429)
      await alg(advance, move(5, '转交'))
    } finally {
      release.resolve(suggestion)
    }
    assert.equal((await pending).candidate, undefined)
  }
})
