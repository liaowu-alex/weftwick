import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { createServer } from '../server/index.mjs'

// T-012. Only isolated SQLite, disposable accounts and local test adapters.
async function setup(t, adapters = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'weftwick-office-'))
  const cookies = new Map()
  let server, url
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve))
  }
  async function restart() {
    await stop()
    server = createServer({
      dbPath: join(dir, 'test.sqlite'), env: {},
      draftOffice: async () => assert.fail('意外调用模型'),
      exportOffice: async () => assert.fail('意外调用导出'),
      ...adapters,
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
  const passwords = Object.fromEntries(readFileSync(join(dir, 'accounts.txt'), 'utf8').trim().split('\n').map(row => row.split('\t')))
  async function send(user, body, status = 200, route = 'office') {
    if (user && !cookies.has(user) && route !== 'login') {
      await send(user, { username: user, password: passwords[user] }, 200, 'login')
    }
    const res = await fetch(url + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: cookies.get(user) || '' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
    const data = await res.json()
    if (status === null) return res.status
    assert.equal(res.status, status, route + '/' + (body?.action || '') + ' ' + (data.error || ''))
    if (route === 'login') cookies.set(user, res.headers.get('set-cookie').split(';')[0])
    return data
  }
  const state = user => send(user, undefined, 200, 'state')
  return { send, state, restart, testDbPath: join(dir, 'test.sqlite') }
}

const save = {
  action: 'save', kind: 'report', title: '市场周报标题', brief: '本周业务汇报', source: '内部来源',
  content: '## 本周成果\n\n覆盖 6 家试点企业。\n',
}

test('T-012 私有文件与版本只对拥有者和同工作区明确授权的编辑者可见', async t => {
  const { send, state, restart } = await setup(t)
  const owner = (await state('member')).me.id
  const editor = (await state('dev')).me.id
  const outsider = (await state('other')).me.id
  await send('', save, 401)
  const one = await send('member', { ...save, ownerId: editor, editors: [editor] })
  assert.equal(one.version, 1)
  assert.equal(one.ownerId, owner)
  assert.deepEqual(one.editors, [])
  assert.equal(one.content, save.content)
  const { id } = one
  const read = { action: 'read', id }
  const share = { action: 'share', id, version: 1, editors: [editor] }
  const listed = (await send('member', { action: 'list' })).items
  assert.equal(listed[0].id, id)
  for (const key of ['source','content','brief','history','comments']) assert.equal(key in listed[0], false)
  for (const user of ['admin', 'dev', 'other']) {
    assert.deepEqual((await send(user, { action: 'list' })).items, [])
    await send(user, read, 404)
    await send(user, { ...save, id, version: 1 }, 404)
    await send(user, { action: 'export', id, version: 1 }, 404)
  }
  await send('member', { ...share, editors: [editor, outsider] }, 400)
  await send('member', { ...share, editors: [owner] }, 400)
  await send('dev', read, 404)
  assert.deepEqual((await send('member', share)).editors, [editor])
  assert.deepEqual((await send('dev', { action: 'list' })).items[0].editors, [editor])
  await send('dev', share, 403)
  const revised = { ...save, content: '## 更新\n待复核', version: 1, id }
  const two = await send('dev', { ...revised, editors: [], ownerId: editor })
  assert.equal(two.version, 2)
  assert.equal(two.ownerId, owner)
  assert.equal(two.content, revised.content)
  assert.deepEqual(two.history.map(h => [h.version, h.authorId, h.content]), [[2, editor, revised.content], [1, owner, save.content]])
  await send('member', { ...save, id, version: 1 }, 409)
  await send('member', share, 409)
  const comment = { action: 'comment', id, version: 1, text: '请核对首版数量' }
  await send('dev', { ...comment, version: 3 }, 404)
  const reviewed = await send('dev', comment)
  assert.equal(reviewed.version, 2)
  assert.equal(reviewed.comments.length, 1)
  assert.deepEqual(reviewed.comments[0], { version: 1, text: comment.text, authorId: editor, createdAt: reviewed.comments[0].createdAt })
  await restart()
  assert.deepEqual(await send('member', read), reviewed)
  assert.deepEqual(await send('dev', read), reviewed)
  await send('member', { ...share, version: 2, editors: [] })
  await send('dev', read, 404)
  await send('dev', comment, 404)
  await send('dev', { ...save, id, version: 2 }, 404)
  assert.deepEqual((await send('dev', { action: 'list' })).items, [])
  const admin = await state('admin')
  assert.ok(admin.logs.some(item => item.detail.includes(id)))
  for (const text of [save.title, save.source, save.content, save.brief, comment.text]) {
    assert.ok(!JSON.stringify(admin).includes(text))
  }
})

test('T-012 五类办公稿、输入限制、并发基于同一版本只保留一笔更新', async t => {
  const { send } = await setup(t)
  await send('member', { ...save, kind: 'html' }, 400)
  await send('member', { ...save, title: 'a'.repeat(121) }, 400)
  await send('member', { ...save, brief: 'a'.repeat(1201) }, 400)
  await send('member', { ...save, content: 'a'.repeat(20001) }, 400)
  await send('member', { ...save, content: ' \n\t' }, 400)
  await send('member', { ...save, source: 'a'.repeat(20001) }, 400)
  for (const kind of ['ppt', 'doc', 'report', 'plan', 'sheet']) {
    const content = kind === 'sheet' ? '事项\t负责人\t\n跟进\t技术部\t\n' : save.content
    const doc = await send('member', { ...save, content, kind, brief: '', source: '' })
    assert.equal(doc.content, content)
    assert.equal(doc.kind, kind)
  }
  const { id, version } = await send('member', { ...save, source: '文'.repeat(20000), content: '稿'.repeat(20000) })
  const statuses = await Promise.all(['甲','乙'].map(content => send('member', { ...save, id, version, content }, null)))
  assert.deepEqual(statuses.sort(), [200,409])
  assert.equal((await send('member', { action: 'read', id })).history.length, 2)
})

test('T-012 起草仅返回预览，不写正文，生成期间退出后不回传正文', async t => {
  const started = Promise.withResolvers()
  const wait = Promise.withResolvers()
  const requests = []
  const { send } = await setup(t, {
    draftOffice: async input => {
      requests.push(input)
      if (input.brief === '等待') {
        started.resolve()
        await wait.promise
      }
      if (input.brief === '不可用') throw Object.assign(Error('内网模型暂不可用'), { code: 'PRD_UNAVAILABLE' })
      if (input.brief === '内容过长') throw Object.assign(Error('输入超长'), { code: 'PRD_INPUT' })
      return '## 周报\n待核实'
    },
  })
  const input = { kind: 'report', title: save.title, brief: save.brief, source: save.source, previous: save.content, section: 0 }
  const draft = { action: 'draft', ...input, endpoint: 'https://invalid.example/', ownerId: 'other' }
  assert.deepEqual(await send('member', draft), { content: '## 周报\n待核实' })
  assert.deepEqual(requests, [input])
  assert.deepEqual((await send('member', { action: 'list' })).items, [])
  await send('member', { ...draft, brief: '不可用' }, 503)
  await send('member', { ...draft, brief: '内容过长' }, 400)
  await send('member', { ...draft, section: -1 }, 400)
  await send('member', { ...draft, kind: 'url' }, 400)
  const pending = send('member', { ...draft, brief: '等待' }, 401)
  await Promise.race([started.promise, pending.then(() => assert.fail('适配器没有运行'))])
  try {
    await send('dev', draft, 429)
    await send('member', {}, 200, 'logout')
  } finally {
    wait.resolve()
  }
  await pending
})

test('T-012 导出按库中指定版本，撤权后阻断进行中的导出', async t => {
  const started = Promise.withResolvers()
  const wait = Promise.withResolvers()
  const exporter = { mime: 'application/example', fileName: 'week.docx', base64: 'YQ==' }
  const inputs = []
  const { send, state } = await setup(t, {
    exportOffice: async input => {
      inputs.push(input)
      if (input.title === '等待') {
        started.resolve()
        await wait.promise
      }
      if (input.title === '无效') throw new RangeError('不可导出')
      return exporter
    },
  })
  const editor = (await state('dev')).me.id
  const { id } = await send('member', save)
  const command = { id, action: 'export', version: 1, content: '伪造正文' }
  await send('member', { ...save, id, version: 1, title: '无效' })
  assert.deepEqual(await send('member', command), exporter)
  assert.deepEqual(inputs, [{ title: save.title, kind: save.kind, content: save.content }])
  await send('member', { ...command, version: 2 }, 422)
  await send('member', { ...command, version: 99 }, 404)
  await send('member', { ...save, id, version: 2, title: '等待' })
  const share = { action: 'share', id, version: 3, editors: [editor] }
  await send('member', share)
  const pending = send('dev', { ...command, version: 3 }, 404)
  await Promise.race([started.promise, pending.then(() => assert.fail('适配器没有运行'))])
  try {
    await send('member', { ...share, editors: [] })
  } finally {
    wait.resolve()
  }
  await pending
})


const slides = {
  ...save, kind: 'ppt', title: '海外询盘复盘',
  content: '## 试评结果\r\n12/12\r\n## 分派依据\r\n### 样例\r\n手工复核\r\n## 上线前检查\r\n待联调',
}
const inbox = { action: 'inbox' }
const emptyInbox = { items: [], unread: 0 }

test('AC-043 林溪批注第三页，只有吴越收到。提醒和已读状态保留原版本、标题及页码', async t => {
  const { send, state, restart } = await setup(t)
  const owner = (await state('member')).me.id
  const editor = (await state('dev')).me.id
  const teammate = (await state('finance')).me.id
  const { id } = await send('member', slides)
  await send('member', { action: 'share', id, version: 1, editors: [editor, teammate] })
  await send('member', { ...slides, id, version: 1 })
  await send('dev', { ...slides, id, version: 2 })
  const note = {
    action: 'comment', id, version: 3, page: 3, recipientId: editor,
    text: '请补上超时转人工和重试不重复派单的检查方法。',
  }
  const updated = await send('member', note)
  assert.equal(updated.version, 3)
  assert.equal(updated.content, slides.content)
  const [comment] = updated.comments
  assert.match(comment.id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
  assert.equal(comment.recipientId, editor)
  assert.equal(comment.page, 3)
  assert.equal(comment.authorId, owner)
  assert.equal(comment.version, 3)
  assert.equal(comment.text, note.text)
  const item = {
    id: comment.id, fileId: id, title: slides.title, version: 3, authorId: owner,
    page: 3, text: note.text, createdAt: comment.createdAt, read: false,
  }
  const mark = { action: 'markRead', id: comment.id }
  await send('', inbox, 401)
  await send('dev', { ...inbox, viewerId: owner }, 403)
  assert.deepEqual(await send('dev', { ...inbox, viewerId: editor }), { items: [item], unread: 1 })
  for (const user of ['member', 'finance', 'admin', 'other']) {
    assert.deepEqual(await send(user, inbox), emptyInbox)
    await send(user, mark, 404)
  }

  // A subsequent revision may change both the document name and the number of slides.
  await send('dev', { ...slides, id, version: 3, title: '新标题', content: '## 第一页\n仅一页' })
  await restart()
  assert.deepEqual((await send('dev', { action: 'read', id })).comments, [comment])
  assert.deepEqual(await send('dev', inbox), { items: [item], unread: 1 })
  const repeated = await send('member', note)
  const next = repeated.comments.at(-1)
  assert.notEqual(comment.id, next.id)
  assert.equal(repeated.version, 4)
  const unread = await send('dev', inbox)
  assert.equal(unread.unread, 2)
  assert.deepEqual(unread.items.map(row => row.id), [next.id, comment.id])
  assert.deepEqual(await send('dev', { action: 'markRead', id: next.id }), { ok: true })
  await restart()
  const mixed = await send('dev', inbox)
  assert.equal(mixed.unread, 1)
  assert.deepEqual(mixed.items.map(row => [row.id, row.read]), [[comment.id, false], [next.id, true]])
  assert.deepEqual(await send('dev', mark), { ok: true })
  assert.equal((await send('dev', inbox)).unread, 0)
})

test('AC-043 校验评论接收人与目标版本逻辑页，页级普通评论不发提醒', async t => {
  const { send, state } = await setup(t)
  const owner = (await state('member')).me.id
  const editor = (await state('dev')).me.id
  const admin = (await state('admin')).me.id
  const outsider = (await state('other')).me.id
  const { id } = await send('member', slides)
  const note = { action: 'comment', id, version: 1, text: '请检查本页', page: 3 }
  await send('member', { ...note, recipientId: editor }, 400)
  await send('member', { action: 'share', id, version: 1, editors: [editor] })
  for (const recipientId of [owner, admin, outsider, 'unknown', null, '']) {
    await send('member', { ...note, recipientId }, 400)
  }
  for (const page of [0, -1, 1.5, 4, '3', null]) {
    await send('member', { ...note, recipientId: editor, page }, 400)
  }
  await send('other', { ...note, recipientId: editor }, 404)
  await send('member', { ...note, recipientId: editor, version: 2 }, 404)
  const report = await send('member', save)
  await send('member', { ...note, id: report.id, page: 1 }, 400)
  assert.deepEqual((await send('member', { action: 'read', id })).comments, [])
  const onlyPage = await send('member', note)
  assert.equal(onlyPage.comments[0].page, 3)
  assert.deepEqual(await send('dev', inbox), emptyInbox)
  const reply = { action: 'comment', id, version: 1, recipientId: owner, text: '请确认整稿。' }
  const result = await send('dev', reply)
  const sent = await send('member', inbox)
  assert.equal(sent.unread, 1)
  assert.equal(sent.items[0].id, result.comments.at(-1).id)
  assert.equal(sent.items[0].authorId, editor)
  assert.equal(sent.items[0].page, undefined)
})

test('AC-043 取消协作立即撤掉提醒，再次授权不恢复旧提醒，其他文件不受影响', async t => {
  const { send, state } = await setup(t)
  const editor = (await state('dev')).me.id
  const share = { action: 'share', version: 1, editors: [editor] }
  const note = { action: 'comment', version: 1, text: '待核实', recipientId: editor }
  const create = async () => {
    const { id } = await send('member', slides)
    await send('member', { ...share, id })
    const result = await send('member', { ...note, id })
    return { id, commentId: result.comments[0].id }
  }
  const first = await create()
  const second = await create()
  assert.equal((await send('dev', inbox)).unread, 2)
  const mark = { action: 'markRead', id: first.commentId }
  await send('member', { ...share, id: first.id, editors: [] })
  await send('dev', mark, 404)
  await send('member', { ...note, id: first.id }, 400)
  const after = await send('dev', inbox)
  assert.equal(after.unread, 1)
  assert.deepEqual(after.items.map(row => row.id), [second.commentId])
  await send('member', { ...share, id: first.id })
  assert.deepEqual(await send('dev', inbox), after)
  await send('dev', mark, 404)
  const newNote = await send('member', { ...note, id: first.id })
  const latest = await send('dev', inbox)
  assert.equal(latest.unread, 2)
  assert.deepEqual(latest.items.map(row => row.id), [newNote.comments.at(-1).id, second.commentId])
})

async function threadFixture(t) {
  const session = await setup(t)
  const { send, state } = session
  const owner = (await state('member')).me.id
  const editor = (await state('dev')).me.id
  const teammate = (await state('finance')).me.id
  const { id } = await send('member', slides)
  await send('member', { action: 'share', id, version: 1, editors: [editor, teammate] })
  await send('member', { ...slides, id, version: 1 })
  await send('dev', { ...slides, id, version: 2 })
  const note = { action: 'comment', id, version: 3, page: 3, recipientId: editor, text: '请注明部门分工。' }
  const [root] = (await send('member', note)).comments
  await send('dev', { action: 'markRead', id: root.id })
  const fourth = await send('dev', {
    ...slides, id, version: 3, title: '分工复核稿', content: slides.content.replace('待联调', '市场部复测，技术部联调'),
  })
  const reply = { action: 'reply', id, version: 4, commentId: root.id, text: '已按意见更新第三页，请核对分工。' }
  const resolve = { action: 'resolve', id, version: 4, commentId: root.id }
  return { ...session, owner, editor, teammate, id, root, fourth, reply, resolve }
}

test('AC-043 回复挂在 V3 第三页，林溪单独收到 V4 提醒，已读与已解决相互独立', async t => {
  const { send, state, restart, owner, editor, teammate, id, root, fourth, reply, resolve } = await threadFixture(t)
  const read = { action: 'read', id }
  const result = await send('dev', { ...reply, recipientId: teammate, authorId: owner, page: 1 })
  assert.equal(result.comments.length, 1)
  const { replies, ...original } = result.comments[0]
  assert.deepEqual(original, root)
  assert.equal(replies.length, 1)
  const [answer] = replies
  assert.ok(answer.id && answer.id !== root.id)
  assert.ok(Number.isSafeInteger(answer.createdAt))
  assert.deepEqual(answer, {
    id: answer.id, version: 4, authorId: editor, recipientId: owner, text: reply.text, createdAt: answer.createdAt,
  })
  const item = {
    id: answer.id, fileId: id, title: fourth.title, parentId: root.id, parentVersion: 3, version: 4,
    authorId: editor, page: 3, text: reply.text, createdAt: answer.createdAt, read: false,
  }
  await restart()
  assert.deepEqual(await send('member', inbox), { unread: 1, items: [item] })
  assert.deepEqual(await send('finance', inbox), emptyInbox)
  const mark = { action: 'markRead', id: answer.id }
  for (const user of ['dev', 'finance', 'other']) await send(user, mark, 404)
  assert.deepEqual(await send('member', mark), { ok: true })
  assert.deepEqual(await send('member', inbox), { unread: 0, items: [{ ...item, read: true }] })
  assert.equal((await send('member', read)).comments[0].resolution, undefined)

  const command = { ...resolve, replyId: answer.id, recipientId: teammate, authorId: editor, page: 1 }
  const status = await Promise.all([0, 1].map(() => send('member', command, null)))
  assert.deepEqual(status.sort(), [200, 409])
  const closed = await send('member', read)
  const { resolution, ...thread } = closed.comments[0]
  assert.deepEqual(thread, result.comments[0])
  assert.ok(Number.isSafeInteger(resolution.createdAt) && resolution.createdAt >= answer.createdAt)
  assert.deepEqual(resolution, { authorId: owner, version: 4, replyId: answer.id, createdAt: resolution.createdAt })
  assert.equal(closed.version, 4)
  assert.deepEqual(closed.history, fourth.history)
  await send('dev', reply, 409)
  await restart()
  assert.deepEqual(await send('dev', read), closed)
  assert.deepEqual(await send('member', inbox), { unread: 0, items: [{ ...item, read: true }] })
  const devInbox = await send('dev', inbox)
  assert.equal(devInbox.unread, 1)
  const [confirmation, originalNotice] = devInbox.items
  assert.match(confirmation.id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
  assert.ok(confirmation.id !== root.id && confirmation.id !== answer.id)
  assert.deepEqual(confirmation, {
    kind: 'resolution', id: confirmation.id, fileId: id, title: fourth.title,
    parentId: root.id, parentVersion: 3, replyId: answer.id, version: 4,
    authorId: owner, page: 3, text: '该评论已解决，无需进一步修改。', createdAt: resolution.createdAt, read: false,
  })
  assert.deepEqual(devInbox.items.map(row => row.id), [confirmation.id, root.id])
  assert.equal(originalNotice.read, true)
  const acknowledge = { action: 'markRead', id: confirmation.id, replyId: answer.id }
  for (const user of ['member', 'finance', 'admin', 'other']) {
    if (user !== 'member') assert.deepEqual(await send(user, inbox), emptyInbox)
    await send(user, acknowledge, 404)
  }
  await send('dev', { ...acknowledge, replyId: root.id }, 404)
  await send('dev', { ...acknowledge, id: root.id }, 404)
  await send('dev', { action: 'markRead', id: confirmation.id }, 404)
  assert.deepEqual(await send('dev', inbox), devInbox)
  for (let i = 0; i < 2; i++) assert.deepEqual(await send('dev', acknowledge), { ok: true })
  await restart()
  assert.deepEqual(await send('dev', inbox), { unread: 0, items: [{ ...confirmation, read: true }, originalNotice] })
  assert.deepEqual(await send('member', read), closed)
  assert.ok(!JSON.stringify((await state('admin')).logs).includes(reply.text))
})

test('AC-043 只允许指定成员回复，原作者只能确认同一条意见的最新回复和最新稿', async t => {
  const { send, id, editor, reply, resolve } = await threadFixture(t)
  await send('', reply, 401)
  await send('dev', { ...reply, text: '  ' }, 400)
  await send('dev', { ...reply, text: '文'.repeat(1201) }, 400)
  await send('dev', { ...reply, version: 3 }, 409)
  await send('member', reply, 403)
  await send('finance', reply, 403)
  await send('other', reply, 404)
  const other = await send('member', slides)
  await send('member', { action: 'share', id: other.id, version: 1, editors: [editor] })
  await send('dev', { ...reply, id: other.id, version: 1 }, 404)
  assert.deepEqual(await send('member', inbox), emptyInbox)

  const one = (await send('dev', reply)).comments[0].replies[0]
  const command = { ...resolve, replyId: one.id }
  await send('dev', command, 403)
  await send('finance', command, 403)
  await send('other', command, 404)
  await send('member', { ...command, id: other.id, version: 1 }, 404)
  await send('member', resolve, 400)
  await send('dev', { ...reply, commentId: one.id }, 404)
  const secondRoot = (await send('member', {
    action: 'comment', id, version: 4, recipientId: editor, text: '另请检查第二页。', page: 2,
  })).comments.at(-1)
  const secondThread = await send('dev', { ...reply, commentId: secondRoot.id, text: '第二页沿用原稿。' })
  const unrelated = secondThread.comments.at(-1).replies[0]
  await send('member', { ...command, replyId: unrelated.id }, 409)
  const followup = await send('dev', { ...reply, text: '补充说明，市场部负责复测。' })
  const [first, last] = followup.comments[0].replies
  assert.deepEqual(first, one)
  assert.notEqual(last.id, one.id)
  await send('member', command, 409)

  await send('member', { ...slides, id, version: 4 })
  await send('member', { ...command, replyId: last.id }, 409)
  await send('member', { ...command, replyId: last.id, version: 5 }, 409)
  const next = await send('dev', { ...reply, version: 5, text: '已按当前稿复核。' })
  const answer = next.comments[0].replies.at(-1)
  const done = await send('member', { ...command, replyId: answer.id, version: 5 })
  assert.equal(done.comments[0].resolution.version, 5)
  assert.equal(done.comments[1].resolution, undefined)
  assert.equal(done.version, 5)
  const notices = (await send('dev', inbox)).items.filter(item => item.kind === 'resolution')
  assert.deepEqual(notices.map(item => [item.replyId, item.parentId, item.version]), [[answer.id, command.commentId, 5]])
})

test('AC-043 原意见作者失去权限时不收回复提醒，撤权后重新授权不能恢复旧提醒', async t => {
  const { send, editor, teammate, id, reply } = await threadFixture(t)
  const note = { action: 'comment', id, version: 4, page: 3, recipientId: editor, text: '这里还需要复测吗？' }
  const root = (await send('finance', note)).comments.at(-1)
  const respond = { ...reply, commentId: root.id, text: '仍需复测。' }
  const updated = await send('dev', respond)
  const answer = updated.comments.at(-1).replies[0]
  assert.equal(answer.recipientId, teammate)
  assert.equal((await send('finance', inbox)).unread, 1)
  const share = { action: 'share', id, version: 4, editors: [editor] }
  await send('member', share)
  const command = { action: 'resolve', id, version: 4, commentId: root.id, replyId: answer.id }
  await send('finance', command, 404)
  await send('dev', respond, 403)
  assert.deepEqual(await send('finance', inbox), emptyInbox)
  await send('member', { ...share, editors: [editor, teammate] })
  assert.deepEqual(await send('finance', inbox), emptyInbox)
  await send('finance', { action: 'markRead', id: answer.id }, 404)
  await send('member', { ...share, editors: [] })
  await send('dev', reply, 404)
  assert.deepEqual(await send('dev', inbox), emptyInbox)
})

test('AC-043 同版整稿的确认只发给回复者，原评论、回复与确认分别已读', async t => {
  const { send, owner, editor, id } = await threadFixture(t)
  // The file owner is now the responder, not the person confirming the work.
  const original = await send('dev', {
    action: 'comment', id, version: 4, recipientId: owner, text: '请核实整份稿件。',
  })
  const commentId = original.comments.at(-1).id
  const updated = await send('member', { action: 'reply', id, version: 4, commentId, text: '已核实。' })
  const replyId = updated.comments.at(-1).replies[0].id
  await send('dev', { action: 'resolve', id, version: 4, commentId, replyId })
  const before = await send('member', inbox)
  assert.equal(before.unread, 2)
  const notification = before.items.find(row => row.kind === 'resolution')
  assert.equal(notification.authorId, editor)
  assert.equal(notification.parentVersion, 4)
  assert.equal(notification.version, 4)
  assert.equal(notification.page, undefined)
  await send('member', { action: 'markRead', id: commentId, replyId }, 404)
  assert.deepEqual(await send('member', inbox), before)
  await send('member', { action: 'markRead', id: notification.id, replyId })
  const after = await send('member', inbox)
  assert.equal(after.unread, 1)
  assert.deepEqual(after.items.map(x => [x.id, x.read]), [[commentId, false], [notification.id, true]])
  const senderInbox = await send('dev', inbox)
  assert.deepEqual(senderInbox.items.filter(row => !row.read).map(row => row.id), [replyId])
})

test('AC-043 撤权使已送达的确认失效，撤权后确认不会为重新授权的协作者补发', async t => {
  const { send, id, editor, teammate, reply, resolve } = await threadFixture(t)
  const first = (await send('dev', reply)).comments[0].replies[0]
  await send('member', { ...resolve, replyId: first.id })
  const notice = (await send('dev', inbox)).items.find(row => row.kind === 'resolution')
  const mark = { action: 'markRead', id: notice.id, replyId: first.id }
  const second = (await send('member', {
    action: 'comment', id, recipientId: editor, version: 4, text: '再确认一下标题。',
  })).comments.at(-1)
  const answer = (await send('dev', { ...reply, commentId: second.id })).comments.at(-1).replies[0]
  const share = { action: 'share', version: 4, id }
  await send('member', { ...share, editors: [teammate] })
  assert.deepEqual(await send('dev', inbox), emptyInbox)
  await send('dev', mark, 404)
  await send('member', { ...resolve, commentId: second.id, replyId: answer.id })
  await send('member', { ...share, editors: [editor, teammate] })
  assert.deepEqual(await send('dev', inbox), emptyInbox)
  await send('dev', mark, 404)
  assert.deepEqual((await send('dev', { action: 'read', id })).comments.map(n => n.resolution.replyId),
    [first.id, answer.id])
})

test('AC-043 确认提醒和普通评论共用 50 条显示上限，未读总数覆盖完整列表', async t => {
  const { send, id, editor, reply, resolve } = await threadFixture(t)
  const [answer] = (await send('dev', reply)).comments[0].replies
  await send('member', { ...resolve, replyId: answer.id })
  const confirmation = (await send('dev', inbox)).items[0]
  assert.equal(confirmation.kind, 'resolution')
  for (let i = 0; i < 50; i++) {
    await send('member', { action: 'comment', version: 4, id, recipientId: editor, text: '检查 ' + i })
  }
  const feed = await send('dev', inbox)
  assert.equal(feed.unread, 51)
  assert.equal(feed.items.length, 50)
  assert.ok(feed.items.every(item => !item.read))
  assert.equal(feed.items[0].text, '检查 49')
  await send('dev', { action: 'markRead', id: feed.items[0].id })
  const next = await send('dev', inbox)
  assert.equal(next.unread, 50)
  assert.equal(next.items.length, 50)
  assert.ok(next.items.some(item => item.id === confirmation.id && !item.read))
})

test('AC-043 通知写入失败时解决动作一起回滚，已有解决记录在重启时不补发', async t => {
  const { send, restart, testDbPath, id, owner, root, reply, resolve } = await threadFixture(t)
  const [answer] = (await send('dev', reply)).comments[0].replies
  const before = await send('dev', inbox)
  const db = new DatabaseSync(testDbPath)
  try {
    db.exec(`CREATE TRIGGER fail_resolution_notice BEFORE INSERT ON office_resolution_notices
      BEGIN SELECT RAISE(ABORT,'test failure'); END`)
    await send('member', { ...resolve, replyId: answer.id }, 500)
    assert.equal((await send('member', { action: 'read', id })).comments[0].resolution, undefined)
    assert.deepEqual(await send('dev', inbox), before)
    db.exec('DROP TRIGGER fail_resolution_notice')
    // Recreate the state of an earlier release, which only persisted a resolution.
    db.prepare(`INSERT INTO office_resolutions(wid,parent_id,reply_id,author_id,created_at)
      SELECT wid, id, ?, ?, ? FROM office_comments WHERE id=?`).run(answer.id, owner, Date.now(), root.id)
  } finally {
    db.close()
  }
  await restart()
  const legacy = (await send('dev', { action: 'read', id })).comments[0].resolution
  assert.equal(legacy.replyId, answer.id)
  assert.deepEqual(await send('dev', inbox), before)
})
