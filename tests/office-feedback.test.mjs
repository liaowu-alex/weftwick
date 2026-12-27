import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  pageSections,
  feedbackSection,
  findFeedback,
  messageLabel,
  feedbackLink,
  receiptFor,
} from '../src/office-feedback.ts'

const deck = '## 回顾\r\nA\r\n## 分派\r\nB\r\n## 核对事项\r\nC'
const note = { page: 3, version: 3, text: '请补充责任分工。', authorId: 'member', createdAt: 1 }

test('确认链接同时携带回复和消息标识，其他人的链接或过期回复不能清掉未读', () => {
  const answer = {
    id: 'reply',
    version: 4,
    text: '已修改',
    authorId: 'dev',
    recipientId: 'member',
    createdAt: 2,
  }
  const root = {
    ...note,
    id: 'comment',
    recipientId: 'dev',
    replies: [answer],
    resolution: { authorId: 'member', replyId: 'reply', version: 4, createdAt: 3 },
  }
  const confirmation = { id: 'notice', kind: 'resolution', fileId: 'file', replyId: 'reply', read: false }
  assert.equal(feedbackLink(confirmation), 'office?file=file&comment=reply&confirmation=notice')
  assert.equal(
    feedbackLink({ ...confirmation, kind: undefined, id: 'reply' }),
    'office?file=file&comment=reply',
  )
  assert.deepEqual(receiptFor('dev', root, answer, 'notice'), { id: 'notice', replyId: 'reply' })
  assert.equal(receiptFor('member', root, answer, 'notice'), undefined)
  assert.equal(receiptFor('dev', root, { ...answer, id: 'prior' }, 'notice'), undefined)
  assert.equal(receiptFor('dev', root, undefined, 'notice'), undefined)
  assert.equal(receiptFor('dev', root, answer), undefined)
  assert.deepEqual(receiptFor('member', root, answer), { id: 'reply' })
  assert.deepEqual(receiptFor('dev', root), { id: 'comment' })
})

test('铃铛区分新确认、评论和混合未读，不把已读消息或截断列表误作同一类型', () => {
  const comment = { id: 'A', fileId: 'file', read: false }
  const notice = { ...comment, id: 'B', kind: 'resolution' }
  assert.equal(messageLabel({ unread: 1, items: [notice, { ...comment, read: true }] }), '条新确认')
  assert.equal(messageLabel({ unread: 1, items: [comment, { ...notice, read: true }] }), '条新评论')
  assert.equal(messageLabel({ unread: 2, items: [comment, notice] }), '条新消息')
  assert.equal(messageLabel({ unread: 51, items: Array(50).fill(notice) }), '条新消息')
  assert.equal(messageLabel({ unread: 0, items: [] }), '')
})

test('提醒定位精确回复和原稿，原评论链接不替代回复消息', () => {
  const first = {
    id: 'first',
    version: 4,
    authorId: 'dev',
    recipientId: 'member',
    text: '已改好',
    createdAt: 2,
  }
  const last = { ...first, id: 'last', version: 5, createdAt: 3 }
  const root = { ...note, id: 'root', recipientId: 'dev', replies: [first, last] }
  assert.deepEqual(findFeedback([root], 'first'), { note: root, response: first })
  assert.deepEqual(findFeedback([root], 'last'), { note: root, response: last })
  assert.deepEqual(findFeedback([root], 'root'), { note: root, response: undefined })
  assert.equal(findFeedback([root], 'other'), undefined)
})

test('第三页的意见仅对应第三个标题，历史版本和越界页不能用于改稿', () => {
  assert.equal(feedbackSection(deck, 3, note), 2)
  assert.equal(feedbackSection(deck, 4, note), undefined)
  for (const page of [undefined, 0, -1, 4, 1.1]) {
    assert.equal(feedbackSection(deck, 3, { ...note, page }), undefined)
  }
})

test('前言占预览页但不占改写标题，不允许改错页或退化成整稿', () => {
  const withIntro = '阅读说明\n' + deck
  assert.deepEqual(
    pageSections(withIntro).map((s) => s.section),
    [undefined, 0, 1, 2],
  )
  assert.equal(feedbackSection(withIntro, 3, note), 1)
  assert.equal(feedbackSection(withIntro, 3, { ...note, page: 1 }), undefined)
  assert.equal(feedbackSection(withIntro, 3, { ...note, page: 2 }), 0)
  assert.equal(feedbackSection('  \n' + deck, 3, note), 2)
})
