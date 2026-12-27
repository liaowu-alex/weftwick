import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, CircleCheck, MessageSquare } from 'lucide-react'
import { api, fmt, type User } from './data'
import { feedbackLink } from './office-feedback'
import './office-inbox.css'

type Notice = {
  id: string
  kind?: 'resolution'
  replyId?: string
  parentId?: string
  parentVersion?: number
  fileId: string
  title: string
  version: number
  authorId: string
  page?: number
  text: string
  createdAt: number
  read: boolean
}
type Feed = { items: Notice[]; unread: number }

export function useOfficeInbox(viewerId: string, opened: boolean) {
  const [feed, setFeed] = useState<Feed>()
  const [failed, setFailed] = useState(false)
  const request = useRef(0)
  const reload = useCallback(async () => {
    const seq = ++request.current
    try {
      const result = await api<Feed>('office', { action: 'inbox', viewerId })
      if (seq !== request.current) return
      setFeed(result)
      setFailed(false)
    } catch {
      if (seq !== request.current) return
      setFeed(undefined)
      setFailed(true)
    }
  }, [viewerId])

  useEffect(() => {
    const sync = () => {
      if (!document.hidden) void reload()
    }
    void reload()
    const timer = window.setInterval(sync, 20000)
    window.addEventListener('office-inbox-change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      ++request.current
      window.clearInterval(timer)
      window.removeEventListener('office-inbox-change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [reload])
  useEffect(() => {
    if (opened) void reload()
  }, [opened, reload])

  return { feed, failed, reload }
}

export function OfficeInbox({
  inbox,
  members,
  close,
}: {
  inbox: ReturnType<typeof useOfficeInbox>
  members: User[]
  close: () => void
}) {
  const { feed, failed, reload } = inbox
  if (failed)
    return (
      <div role="status" className="inline">
        文件评论加载失败
        <button className="plain link" onClick={reload}>
          重试
        </button>
      </div>
    )
  if (!feed) return <p role="status">正在获取文件评论…</p>
  if (!feed.items.length) return null

  const row = (item: Notice) => (
    <button
      key={item.id}
      className={item.kind === 'resolution' ? 'oi-row oi-confirmed' : 'oi-row'}
      onClick={() => {
        close()
        location.hash = feedbackLink(item)
      }}
    >
      <span className="oi-meta">
        <b>
          {item.kind === 'resolution' && <CircleCheck aria-hidden />}
          {members.find((m) => m.id === item.authorId)?.name || '原成员'}
          {item.kind === 'resolution' ? '已确认你的修改' : item.parentId ? '回复了你' : ''}
        </b>
        {item.kind !== 'resolution' && (
          <span>
            {item.parentVersion && item.parentVersion !== item.version && 'V' + item.parentVersion + ' → '}V
            {item.version}
            {item.page && ' · 第 ' + item.page + ' 页'}
          </span>
        )}
        {!item.read && <span className="oi-new">未读</span>}
        <time dateTime={new Date(item.createdAt).toISOString()}>{fmt(item.createdAt)}</time>
      </span>
      <span className="oi-file">{item.title}</span>
      {item.kind === 'resolution' && (
        <span className="oi-revision">
          V{item.version}
          {item.page && ' · 第 ' + item.page + ' 页'}
        </span>
      )}
      <span className="oi-preview">{item.text}</span>
      <ChevronRight aria-hidden />
    </button>
  )
  return (
    <section className="oi-list" aria-label="文件评论">
      <h3>
        <MessageSquare aria-hidden />
        文件评论
        {feed.unread > 0 && <small>{feed.unread} 条未读</small>}
      </h3>
      {feed.items.slice(0, 3).map(row)}
      {feed.items.length > 3 && (
        <details>
          <summary>更多评论（{feed.items.length - 3}）</summary>
          {feed.items.slice(3).map(row)}
        </details>
      )}
    </section>
  )
}
