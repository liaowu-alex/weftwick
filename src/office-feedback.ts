import { slidePages } from './slide-diff.ts'

export type FeedbackReply = {
  id: string
  authorId: string
  version: number
  text: string
  createdAt: number
  recipientId: string
}

export type Feedback = {
  id?: string
  version: number
  authorId: string
  createdAt: number
  text: string
  page?: number
  recipientId?: string
  replies?: FeedbackReply[]
  resolution?: { authorId: string; version: number; replyId: string; createdAt: number }
}

// The notification points to the message, while the conversation stays on its original draft.
export function findFeedback(comments: Feedback[], id: string) {
  for (const note of comments) {
    if (id && note.id === id) return { note, response: undefined }
    const response = note.replies?.find((item) => item.id === id)
    if (response) return { note, response }
  }
}

type OfficeMessage = { id: string; fileId: string; kind?: 'resolution'; replyId?: string; read: boolean }

export function messageLabel(feed?: { unread: number; items: OfficeMessage[] }) {
  if (!feed?.unread) return ''
  const confirmations = feed.items.filter((item) => !item.read && item.kind === 'resolution').length
  if (confirmations === feed.unread) return '条新确认'
  return confirmations || feed.unread > feed.items.length ? '条新消息' : '条新评论'
}

export function feedbackLink(item: OfficeMessage) {
  const params = new URLSearchParams({ file: item.fileId, comment: item.id })
  if (item.kind === 'resolution' && item.replyId) {
    params.set('comment', item.replyId)
    params.set('confirmation', item.id)
  }
  return 'office?' + params
}

// A reply belongs to its reader, while the confirmation goes back to its author.
export function receiptFor(
  viewer: string,
  note: Feedback,
  response?: FeedbackReply,
  confirmation?: string,
) {
  if (confirmation) {
    if (
      !response ||
      response.authorId !== viewer ||
      note.resolution?.replyId !== response.id ||
      note.resolution.version !== response.version
    )
      return
    return { id: confirmation, replyId: response.id }
  }
  const item = response ?? note
  if (item.id && item.recipientId === viewer) return { id: item.id }
}

// Page numbers include an untitled preamble. The draft API counts headings only.
export function pageSections(content: string) {
  const headings = [...content.matchAll(/^##[ \t]+(\S[^\r\n]*)/gm)]
  const pages = slidePages(content)
  const offset = pages.length - headings.length
  return pages.map((_, i) => {
    const title = headings[i - offset]?.[1]
    return {
      id: String(i + 1),
      page: i + 1,
      label: '第 ' + (i + 1) + ' 页',
      detail: title?.trim() ?? '前言',
      section: title ? i - offset : undefined,
    }
  })
}

export function feedbackSection(content: string, version: number, note: Feedback) {
  if (!note.page || note.version !== version) return undefined
  return pageSections(content).find((p) => p.page === note.page)?.section
}
