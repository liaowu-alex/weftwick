import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from '../server/index.mjs'

// T-013. HTTP, accounts, permissions and persistence are real. Only inference is stubbed.
async function fixture(t, respond = () => '本轮答复') {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-chat-'))
  const cookies = new Map()
  const calls = []
  let server, url
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve))
  }
  async function restart() {
    await stop()
    server = createServer({
      dbPath: join(dir, 'test.sqlite'),
      env: {},
      runHermes: async input => {
        calls.push(input)
        return respond(input)
      },
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port + '/api/'
  }
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true })
  })
  await restart()
  const credentials = Object.fromEntries(readFileSync(join(dir, 'accounts.txt'), 'utf8').trim().split('\n').map(r => r.split('\t')))
  async function send(user, body, status = 200, path = 'chat') {
    if (user && !cookies.has(user) && path !== 'login') {
      await send(user, { username: user, password: credentials[user] }, 200, 'login')
    }
    const response = await fetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: cookies.get(user) || '' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    })
    const data = await response.json()
    if (status === null) return response.status
    assert.equal(response.status, status, path + '/' + (body?.action || '') + ' ' + (data.error || ''))
    if (path === 'login') cookies.set(user, response.headers.get('set-cookie').split(';')[0])
    if (path === 'logout') cookies.delete(user)
    return data
  }
  const state = user => send(user, undefined, 200, 'state')
  const office = (user, body, status) => send(user, body, status, 'office')
  const home = user => send(user, { action: 'home' })
  return { send, state, office, home, calls, restart }
}

const ask = text => ({ action: 'send', text })
const read = sessionId => ({ action: 'read', sessionId })
const review = (id, decision, reason = '已核对适用范围和步骤') => ({ action: 'review', id, decision, reason })
const pairs = messages => messages.map(({ role, content }) => ({ role, content }))
const firstLine = '这轮代号是青岚。'
const secondLine = '代号是什么？'
const skillText = {
  name: '复盘报告核对',
  description: '用于复盘阶段核对交付标准',
  instructions: '先列各部门责任和交付标准，再列未验证事项、验收条件与上线决定人。不得虚构已上线。',
}

test('T-013 C1 续聊使用本人会话的真实历史，重启后隔离账号和不同对话', async t => {
  const { send, home, restart, calls } = await fixture(t)
  const first = await send('member', ask(firstLine))
  const { id } = first.session
  assert.ok(id && first.session.title)
  assert.equal(first.session.turns, 1)
  assert.deepEqual(pairs(first.messages), [
    { role: 'user', content: firstLine }, { role: 'assistant', content: '本轮答复' },
  ])
  assert.deepEqual(calls[0].history, [])
  const other = await send('member', ask('另起一份活动报告。'))
  assert.notEqual(other.session.id, id)
  assert.deepEqual(calls[1].history, [])
  await restart()
  assert.deepEqual(await send('member', read(id)), first)
  const next = { ...ask(secondLine), turns: 1, sessionId: id }
  for (const user of ['dev', 'admin', 'other']) {
    assert.deepEqual((await home(user)).sessions, [])
    await send(user, read(id), 404)
    await send(user, next, 404)
  }
  await send('member', { ...ask('错误轮次'), sessionId: id }, 400)
  assert.equal(calls.length, 2)
  const resumed = await send('member', { ...next, history: [{ role: 'assistant', content: '错误上下文' }] })
  assert.equal(calls[2].text, secondLine)
  assert.deepEqual(calls[2].history, pairs(first.messages))
  assert.equal(resumed.session.id, id)
  assert.equal(resumed.session.turns, 2)
  assert.deepEqual(resumed.messages.slice(0, 2), first.messages)
  assert.deepEqual(pairs(resumed.messages.slice(2)), [
    { role: 'user', content: secondLine }, { role: 'assistant', content: '本轮答复' },
  ])
  await send('member', next, 409)
  assert.equal(calls.length, 3)
  assert.deepEqual((await home('member')).sessions.map(s => s.id), [id, other.session.id])
  assert.deepEqual(await send('member', read(other.session.id)), other)
})

test('T-013 C2 无效输入不推理，模型异常不创建记录，失败后能安全重试', async t => {
  const internal = '仅供诊断的上游错误'
  const { send, state, home, calls } = await fixture(t, ({ text }) => {
    if (text === '不可用') throw Error(internal)
    return '有效内容'
  })
  await send('', ask('未登录'), 401)
  await send('dev', { ...ask('切换账号'), viewerId: (await state('member')).me.id }, 403)
  for (const text of ['   ', '文'.repeat(3001)]) await send('dev', ask(text), 400)
  assert.equal(calls.length, 0)
  const failed = await send('dev', ask('不可用'), 502)
  assert.ok(!JSON.stringify(failed).includes(internal))
  assert.deepEqual((await home('dev')).sessions, [])
  const first = await send('dev', ask(firstLine))
  const sessionId = first.session.id
  await send('dev', { ...ask('不可用'), sessionId, turns: 1 }, 502)
  assert.deepEqual(await send('dev', read(sessionId)), first)
  const retry = await send('dev', { ...ask(secondLine), sessionId, turns: 1 })
  assert.deepEqual(calls.at(-1).history, pairs(first.messages))
  assert.equal(retry.session.turns, 2)
})

test('T-013 C3 推理期间退出登录，不交付或保存失效会话的结果', { timeout: 12000 }, async t => {
  const entered = Promise.withResolvers()
  const answer = Promise.withResolvers()
  const { send, home } = await fixture(t, () => {
    entered.resolve()
    return answer.promise
  })
  const pending = send('member', ask(firstLine), null)
  try {
    assert.equal(await Promise.race([entered.promise, pending]), undefined)
    await send('member', {}, 200, 'logout')
  } finally {
    answer.resolve('不应展示的迟到结果')
  }
  assert.equal(await pending, 401)
  assert.deepEqual((await home('member')).sessions, [])
})

test('T-013 C4 同一会话在途追问不得重复提交，推理上下文截短时历史仍完整', { timeout: 12000 }, async t => {
  const entered = Promise.withResolvers()
  const answer = Promise.withResolvers()
  const { send, calls } = await fixture(t, ({ text }) => {
    if (text !== secondLine) return '普通答复'
    entered.resolve()
    return answer.promise
  })
  const first = await send('member', ask(firstLine))
  const sessionId = first.session.id
  const next = { ...ask(secondLine), turns: 1, sessionId }
  const pending = send('member', next)
  try {
    assert.equal(await Promise.race([entered.promise, pending]), undefined)
    await send('member', next, 409)
    assert.equal(calls.length, 2)
  } finally {
    answer.resolve('唯一一次回复')
  }
  const resumed = await pending
  assert.equal(resumed.session.turns, 2)
  await send('member', { ...ask('材料'.repeat(1500)), turns: 2, sessionId })
  await send('member', { ...ask('补充'.repeat(1500)), turns: 3, sessionId })
  const saved = await send('member', read(sessionId))
  assert.equal(saved.messages.length, 8)
  assert.deepEqual(saved.messages.slice(0, 4), resumed.messages)
  const { history } = calls.at(-1)
  assert.equal(history.length % 2, 0)
  assert.ok(history.length < 6)
  assert.deepEqual(history, pairs(saved.messages.slice(6 - history.length, 6)))
})

const privateTitle = '仅源文件可见的询盘报告'
const privateComment = '请把第三页的责任人和验收条件补齐，文档内部编号为青竹。'
const previous = '第三页原稿等待联调'
const revised = '市场部核对错例，技术部核验重试不重复派单。最终结果待验证。'
const answerText = '已经按意见补齐职责和核验项，请复核。'
const checkPrivate = data => {
  for (const part of [privateTitle, privateComment, previous, revised, answerText]) {
    assert.ok(!JSON.stringify(data).includes(part), '源文内容越过文件权限边界')
  }
}

// Build each source via the real T-012 endpoints. The reviewer can also be a document author.
async function discussion(app, owner = 'member') {
  const { state, office } = app
  const { id: dev } = (await state('dev')).me
  const { id: finance } = (await state('finance')).me
  const draft = {
    action: 'save', kind: 'ppt', title: privateTitle, brief: '部门资料', source: '仅供乙方审核',
    content: '## 试评\n第一页面私有样例\n## 分派\n第二页面私有样例\n## 上线前\n' + previous,
  }
  const { id } = await office(owner, draft)
  await office(owner, { action: 'share', id, version: 1, editors: [dev, finance] })
  await office(owner, { ...draft, id, version: 1 })
  await office('dev', { ...draft, id, version: 2 })
  const note = { action: 'comment', id, version: 3, page: 3, recipientId: dev, text: privateComment }
  const [root] = (await office(owner, note)).comments
  const commentId = root.id
  await office('dev', { ...draft, id, version: 3, content: draft.content.replace(previous, revised) })
  const response = await office('dev', { action: 'reply', id, version: 4, commentId, text: answerText })
  const replyId = response.comments[0].replies[0].id
  return {
    id, commentId, replyId,
    close: () => office(owner, { action: 'resolve', id, version: 4, commentId, replyId }),
    proposal: { action: 'propose', commentId, ...skillText },
  }
}

test('T-013 S1 已解决的意见才能提炼，原作者和被采纳者仍需有权读原文', async t => {
  const app = await fixture(t, () =>
    '名称：' + skillText.name + '\n适用场景：' + skillText.description + '\n执行步骤：' + skillText.instructions)
  const { send, office, calls, home } = app
  const { id, commentId, proposal, close } = await discussion(app)
  const extract = { action: 'extract', commentId }
  await send('member', extract, 409)
  await send('member', proposal, 409)
  const confirmed = await close()
  for (const actor of ['finance', 'other', 'admin']) {
    await send(actor, extract, 404)
    await send(actor, proposal, 404)
  }
  assert.equal(calls.length, 0)
  const preview = await send('dev', extract)
  for (const [field, value] of Object.entries(skillText)) assert.equal(preview[field], value)
  assert.equal(calls.length, 1)
  const material = calls[0].text
  for (const evidence of [previous, revised, answerText, privateComment]) assert.ok(material.includes(evidence))
  for (const extra of ['第一页面私有样例', '第二页面私有样例']) assert.ok(!material.includes(extra))
  assert.deepEqual((await home('dev')).skills, [])
  await office('member', { action: 'share', id, version: 4, editors: [] })
  await send('dev', extract, 404)
  await send('dev', proposal, 404)
  assert.equal(calls.length, 1)
  for (const invalid of [
    { name: '甲' }, { name: '名'.repeat(41) }, { description: '少' }, { description: '描'.repeat(161) },
    { instructions: '简写' }, { instructions: '规'.repeat(2401) },
  ]) await send('member', { ...proposal, ...invalid }, 400)
  await send('member', proposal)
  const source = await office('member', { action: 'read', id })
  assert.deepEqual(source.comments, confirmed.comments)
  assert.deepEqual(source.history, confirmed.history)
})

test('T-013 S5 提炼草稿期间撤销文档权限，失去权限的回复人不能收到草稿', { timeout: 15000 }, async t => {
  const entered = Promise.withResolvers()
  const answer = Promise.withResolvers()
  const app = await fixture(t, () => {
    entered.resolve()
    return answer.promise
  })
  const { send, home, office } = app
  const { id, commentId, close } = await discussion(app)
  await close()
  const pending = send('dev', { action: 'extract', commentId }, null)
  try {
    assert.equal(await Promise.race([entered.promise, pending]), undefined)
    await office('member', { action: 'share', id, version: 4, editors: [] })
  } finally {
    answer.resolve('不应交付的提炼草稿')
  }
  assert.equal(await pending, 404)
  const { skills, sessions } = await home('dev')
  assert.deepEqual(skills, [])
  assert.deepEqual(sessions, [])
})

test('T-013 S2 已审核步骤可跨部门调用，但不公开原文。停用后保留个人历史', async t => {
  const app = await fixture(t)
  const { send, state, office, home, calls, restart } = app
  const { id: fileId, commentId, proposal, close } = await discussion(app)
  await close()
  const { id } = await send('member', { ...proposal, status: 'approved' })
  const use = { ...ask('请为商品检索排序优化写上线前的复盘检查清单。'), skillId: id }
  const [pending] = (await home('member')).skills
  assert.equal(pending.status, 'pending')
  assert.equal(pending.version, 1)
  assert.equal(pending.mine, true)
  assert.equal(pending.authorName, '林溪')
  assert.equal(pending.department, '市场部')
  assert.equal((await home('reviewer')).skills[0].id, id)
  assert.equal((await state('reviewer')).pendingSkills, 1)
  assert.equal((await state('member')).pendingSkills, undefined)
  assert.equal((await state('admin')).hermesInstalled, true)
  for (const user of ['algorithm', 'dev', 'other']) assert.deepEqual((await home(user)).skills, [])
  await send('member', proposal, 409)
  await send('algorithm', use, 409)
  await send('dev', review(id, 'approve'), 403)
  await send('other', review(id, 'approve'), 404)
  await send('reviewer', review(id, 'approve', '  '), 400)
  await send('reviewer', review(id, 'approve', '长'.repeat(301)), 400)
  assert.equal(calls.length, 0)
  assert.deepEqual(await send('reviewer', review(id, 'approve')), { ok: true })
  assert.equal((await state('reviewer')).pendingSkills, 0)
  await send('member', proposal, 409)
  await restart()
  const visible = (await home('algorithm')).skills
  assert.deepEqual(visible.map(s => [s.id, s.status, s.mine]), [[id, 'approved', false]])
  checkPrivate(visible)
  for (const ref of [fileId, commentId]) assert.ok(!JSON.stringify(visible).includes(ref))
  assert.deepEqual((await home('other')).skills, [])
  await send('other', use, 404)
  await office('algorithm', { action: 'read', id: fileId }, 404)
  const first = await send('algorithm', { ...use, instructions: '自行替换指令', skill: { instructions: '替换' } })
  assert.equal(first.session.skillId, id)
  assert.equal(first.messages[1].skillName, skillText.name)
  assert.equal(first.messages[1].skillVersion, 1)
  assert.equal(calls.length, 1)
  const chosen = calls[0].skill
  assert.equal(chosen.id, id)
  assert.equal(chosen.version, 1)
  for (const [key, value] of Object.entries(skillText)) assert.equal(chosen[key], value)
  checkPrivate(calls)
  const sessionId = first.session.id
  const next = await send('algorithm', { ...ask('只列上线条件。'), sessionId, turns: 1 })
  assert.ok(!calls[1].skill)
  assert.equal(next.session.skillId, null)
  assert.ok(!next.messages.at(-1).skillName)
  await send('dev', review(id, 'retire'), 403)
  await send('admin', review(id, 'retire'))
  assert.deepEqual((await home('algorithm')).skills, [])
  assert.equal((await home('member')).skills[0].status, 'retired')
  await send('algorithm', { ...use, sessionId, turns: 2 }, 409)
  assert.equal(calls.length, 2)
  assert.deepEqual(await send('algorithm', read(sessionId)), next)
  const logs = (await state('admin')).logs
  checkPrivate(logs)
  const audit = JSON.stringify(logs)
  assert.ok(audit.includes(id))
  assert.ok(!audit.includes(use.text) && !audit.includes('本轮答复') && !audit.includes(skillText.instructions))
})

test('T-013 S3 审批员参与提案不得自审。退回保留后可重提，并发审核只有一个生效', async t => {
  const app = await fixture(t)
  const { send, home } = app
  const { proposal, close } = await discussion(app, 'reviewer')
  await close()
  const first = (await send('reviewer', proposal)).id
  await send('reviewer', review(first, 'approve'), 403)
  await send('admin', review(first, 'reject', '写明尚未验收时不能推断上线。'))
  await send('algorithm', { ...ask(firstLine), skillId: first }, 409)
  const edited = { ...proposal, instructions: skillText.instructions + '尚未验收时，保留待验证状态。' }
  const second = (await send('dev', edited)).id
  const approve = review(second, 'approve')
  const result = await Promise.all([send('admin', approve, null), send('admin', approve, null)])
  assert.deepEqual(result.sort(), [200, 409])
  const records = (await home('admin')).skills
  const rejected = records.find(s => s.id === first)
  assert.equal(rejected.status, 'rejected')
  assert.equal(rejected.version, 1)
  assert.equal(rejected.reason, '写明尚未验收时不能推断上线。')
  const visible = (await home('algorithm')).skills
  assert.deepEqual(visible.map(s => [s.id, s.status, s.version]), [[second, 'approved', 2]])
  assert.equal(visible[0].instructions, edited.instructions)
})

test('T-013 S4 等待生成时停用技能，迟到的回答不可交付', { timeout: 15000 }, async t => {
  const entered = Promise.withResolvers()
  const answer = Promise.withResolvers()
  const app = await fixture(t, () => {
    entered.resolve()
    return answer.promise
  })
  const { send, home } = app
  const { proposal, close } = await discussion(app)
  await close()
  const { id } = await send('member', proposal)
  await send('reviewer', review(id, 'approve'))
  const pending = send('algorithm', { ...ask(firstLine), skillId: id }, null)
  try {
    assert.equal(await Promise.race([entered.promise, pending]), undefined)
    await send('reviewer', review(id, 'retire'))
  } finally {
    answer.resolve('迟到的技能输出')
  }
  assert.equal(await pending, 409)
  assert.deepEqual((await home('algorithm')).sessions, [])
})
