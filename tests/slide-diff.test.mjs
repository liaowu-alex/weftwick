import { test } from 'node:test'
import assert from 'node:assert/strict'
import { slideDiff } from '../src/slide-diff.ts'

test('AC-042 只改写第三页时保留前两页原文，并给出第三页前后文', () => {
  const first = '## 效果\n- 10/12 → 12/12'
  const second = '## 错例\n- 供应商推销转人工'
  const oldText = '## 上线前检查\n- 联调'
  const newText = '## 上线前检查\n- 核对超时转人工\n- 核对重试不重复派单'
  const deck = last => [first, second, last].join('\n\n')
  assert.deepEqual(slideDiff(deck(oldText), deck(newText)), {
    changedCount: 1,
    pages: [
      { index: 1, oldText: first, newText: first, changed: false },
      { index: 2, oldText: second, newText: second, changed: false },
      { index: 3, oldText, newText, changed: true },
    ],
  })
})

test('AC-044 CRLF 与页边空白不计入改动，页内空格仍需保留', () => {
  const before = '\n\r\n## 甲\r\n- 两  字  \r\n\r\n## 乙\r\n- 复核\r\n'
  const after = '## 甲\n- 两  字\n## 乙\n- 复核'
  const { pages, changedCount } = slideDiff(before, after)
  assert.equal(changedCount, 0)
  assert.deepEqual(pages.map(page => page.oldText), ['## 甲\n- 两  字', '## 乙\n- 复核'])
  assert.equal(slideDiff(after, after.replace('两  字', '两 字')).changedCount, 1)
})

test('AC-044 空白稿没有虚构的第一页，新增与移除的缺页侧为空串', () => {
  assert.deepEqual(slideDiff('', ' \r\n\t'), { pages: [], changedCount: 0 })
  const cover = '## 封面'
  const last = '## 补充\n正文'
  const longer = cover + '\n' + last
  for (const [before, after, oldText, newText] of [[cover, longer, '', last], [longer, cover, last, '']]) {
    const { changedCount, pages } = slideDiff(before, after)
    assert.equal(changedCount, 1)
    assert.equal(pages.length, 2)
    assert.deepEqual(pages[1], { index: 2, oldText, newText, changed: true })
  }
})

test('AC-044 与预览按位置分页，重复标题、序言和三级标题不会干扰归属', () => {
  const preface = '导语\n### 背景'
  const repeated = '##\t进度\n### 说明\n##无空格\n正文'
  const before = [preface, repeated, repeated].join('\n')
  const after = [preface, repeated.replace('进度', '计划'), repeated.replace('正文', '更新')].join('\n')
  const { changedCount, pages } = slideDiff(before, after)
  assert.equal(changedCount, 2)
  assert.deepEqual(pages.map(page => page.oldText), [preface, repeated, repeated])
  assert.deepEqual(pages.filter(page => page.changed).map(page => page.index), [2, 3])
})
