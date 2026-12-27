import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown, ArrowUp, ArrowUpRight, BookOpen, Bot, Check, Copy, FileChartColumn, History, LoaderCircle,
  LockKeyhole, MessageSquare, MessageSquarePlus, NotebookPen, Plus, RefreshCw, WandSparkles,
} from 'lucide-react'
import { api, fmt, type Control } from './data'
import { Picker } from './Picker'
import { Panel } from './ui'
import { HermesSkills, type Skill } from './HermesSkills'
import './hermes-chat.css'

type Session = { id: string; title: string; updatedAt: number; turns: number; skillId: string | null }
type Home = { available: boolean; sessions: Session[]; skills: Skill[] }
type Message = {
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  skillName?: string
  skillVersion?: number
}
type Thread = { session: Session; messages: Message[] }

const starts = [
  { icon: FileChartColumn, label: '起草评测复盘', text: '请帮我起草一份模型评测复盘。先列出需要我补充的数据和验收条件。' },
  { icon: NotebookPen, label: '整理会议待办', text: '将下面的会议纪要整理成决议和待办，注明责任人、截止时间和待确认事项。\n' },
]
const route = () => new URLSearchParams(location.hash.split('?')[1])
// Prefer an explicit document name to a truncated opening request.
const topic = (title: string) => title.match(/《([^》\n]+)》/)?.[1] || title
const remember = (id?: string) => history.replaceState(null, '', id ? '#chat?session=' + encodeURIComponent(id) : '#chat')

function CopyAnswer({ text }: { text: string }) {
  const [copied, mark] = useState(false)
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => mark(false), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button className="plain" aria-live="polite" onClick={async () => {
      try { await navigator.clipboard.writeText(text); mark(true); fail(false) }
      catch { fail(true) }
    }}>
      {copied ? <Check /> : <Copy />}
      {failed ? '请选中文字复制' : copied ? '已复制' : '复制'}
    </button>
  )
}

// Format the two most common kinds of emphasis as text. Never parse model HTML or load external media.
function Answer({ text }: { text: string }) {
  return (
    <div className="hc-answer">
      {text.trim().split(/\r?\n/).map((line, i) => {
        if (!line.trim()) return <div key={i} className="hc-space" aria-hidden />
        const heading = /^#{1,6}\s+/.test(line)
        const body = line.replace(/^#{1,6}\s+/, '').replace(/^\s*[-*]\s+/, '• ')
        return (
          <div key={i} className={heading ? 'hc-label' : undefined}>
            {body ? body.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
              index % 2 ? <strong key={index}>{part.slice(2, -2)}</strong> : part
            ) : <br />}
          </div>
        )
      })}
    </div>
  )
}

export function HermesChat({ c, initial }: { c: Control; initial?: string }) {
  const user = c.s.me
  const viewerId = user.id
  const [home, setHome] = useState<Home>()
  const [homeError, setHomeError] = useState('')
  const [thread, setThread] = useState<Thread>()
  const [opening, setOpening] = useState('')
  const [readFailed, setReadFailed] = useState<{ id: string; error: string }>()
  const [draft, setDraft] = useState('')
  const [skillId, setSkill] = useState('')
  const [pending, setPending] = useState('')
  const [sendError, setSendError] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [library, setLibrary] = useState<string | undefined>(() => initial === 'skills' || route().has('skills') ? '' : undefined)
  const homeRequest = useRef(0)
  const conversation = useRef(0)
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const [unseen, setUnseen] = useState(false)
  const compositionEnd = useRef(0)
  const drafts = useRef(new Map<string, string>())
  const session = thread?.session
  const chatKey = session?.id || ''
  const approved = home?.skills.filter((skill) => skill.status === 'approved') || []
  const selected = approved.find((skill) => skill.id === skillId)
  const forReview = user.role === 'member' ? 0 : home?.skills.filter((skill) => skill.status === 'pending' && !skill.mine).length || 0
  const changed = session && home?.sessions.some((item) => item.id === session.id && item.turns > session.turns)
  const unavailableSkill = !!(skillId && home && !selected)
  const busy = !!pending || !!opening
  const ready = home?.available && !busy && !changed && !unavailableSkill
  const empty = !thread && !pending && !opening

  const reload = useCallback(async () => {
    const seq = ++homeRequest.current
    try {
      const data = await api<Home>('chat', { action: 'home', viewerId })
      if (seq !== homeRequest.current) return
      setHome(data)
      setHomeError('')
    } catch (e) {
      if (seq === homeRequest.current) setHomeError((e as Error).message)
    }
  }, [viewerId])

  const openThread = useCallback(async (id: string) => {
    const seq = ++conversation.current
    setDrawer(false)
    setOpening(id)
    setReadFailed(undefined)
    setSendError('')
    try {
      const result = await api<Thread>('chat', { action: 'read', sessionId: id, viewerId })
      if (seq !== conversation.current) return
      following.current = true
      setThread(result)
      setSkill(result.session.skillId || '')
      setDraft(drafts.current.get(id) || '')
      remember(id)
    } catch (e) {
      if (seq === conversation.current) setReadFailed({ id, error: (e as Error).message })
    } finally {
      if (seq === conversation.current) setOpening('')
    }
  }, [viewerId])

  useEffect(() => {
    void reload()
    const current = route().get('session')
    if (current) void openThread(current)
    const onVisible = () => { if (!document.hidden) void reload() }
    const onRoute = () => {
      if (location.hash.startsWith('#chat?skills')) {
        setLibrary('')
        void reload()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('hashchange', onRoute)
    return () => {
      ++conversation.current
      ++homeRequest.current
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('hashchange', onRoute)
    }
  }, [reload, openThread])

  function toEnd() {
    following.current = true
    setUnseen(false)
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }
  useLayoutEffect(() => {
    const box = log.current
    if (!box) return
    const observer = new ResizeObserver(() => {
      if (following.current) box.scrollTop = box.scrollHeight
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = box.scrollHeight + 'px'
    if (following.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [draft, pending, empty])
  useLayoutEffect(() => {
    if (following.current || pending || opening || !thread) toEnd()
    else setUnseen(true)
  }, [thread, pending, opening])

  function edit(next: string) {
    setDraft(next)
    if (next) drafts.current.set(chatKey, next)
    else drafts.current.delete(chatKey)
    setSendError('')
  }

  function start(id = '') {
    if (busy) return
    setDrawer(false)
    setLibrary(undefined)
    setThread(undefined)
    setReadFailed(undefined)
    setSkill(id)
    setDraft(drafts.current.get('') || '')
    setSendError('')
    remember()
    requestAnimationFrame(() => input.current?.focus())
  }

  async function send() {
    const text = draft.trim()
    if (!text || !ready || text.length > 3000) return
    const seq = ++conversation.current
    setPending(text)
    setSendError('')
    setReadFailed(undefined)
    try {
      const result = await api<Thread>('chat', {
        action: 'send', text, viewerId,
        sessionId: session?.id, turns: session?.turns, skillId: selected?.id,
      })
      if (seq !== conversation.current) return
      setThread(result)
      drafts.current.delete(chatKey)
      setDraft('')
      setSkill(result.session.skillId || '')
      remember(result.session.id)
      setHome((old) => old && ({
        ...old,
        sessions: [result.session, ...old.sessions.filter((s) => s.id !== result.session.id)],
      }))
    } catch (e) {
      if (seq === conversation.current) setSendError((e as Error).message)
    } finally {
      if (seq === conversation.current) {
        setPending('')
        void reload()
        if (following.current) requestAnimationFrame(() => input.current?.focus())
      }
    }
  }

  function showLibrary(id = '') {
    setLibrary(id)
    void reload()
  }

  const historyList = (
    <div className="hc-history">
      <button className="hc-new" disabled={busy} onClick={() => start()}><MessageSquarePlus />新对话</button>
      <h2>历史会话 <button className="plain square" aria-label="刷新历史会话" title="刷新历史会话" onClick={reload}><RefreshCw /></button></h2>
      <div className="hc-history-scroll">
        {home?.sessions.map((item) => (
          <button className="plain hc-session" key={item.id} aria-current={chatKey === item.id ? 'true' : undefined}
            title={item.title} onClick={() => openThread(item.id)} disabled={busy}>
            <MessageSquare aria-hidden />
            <span><b>{topic(item.title)}</b><small>{fmt(item.updatedAt)} · {item.turns} 轮</small></span>
          </button>
        ))}
        {!home?.sessions.length && <small>{home ? '发送第一条消息后，会话会保存在这里。' : homeError || '正在加载…'}</small>}
      </div>
      <small className="hc-private"><LockKeyhole />仅本人可见</small>
    </div>
  )

  return (
    <div className="hc-layout">
      <section className="hc-rail" aria-label="个人会话">{historyList}</section>
      <section className={'hc-main' + (empty ? ' hc-start' : '')} aria-label="智能体对话">
        <div className="hc-head">
          <button className="plain square hc-mobile" aria-label="打开历史会话" onClick={() => setDrawer(true)}><History /></button>
          <div className="hc-heading">
            <h1 title={session?.title}>{session ? topic(session.title) : 'Hermes Agent'}</h1>
            <small>{session && 'Hermes Agent · '}本机 Qwen3 4B</small>
          </div>
          <button className="plain hc-book" disabled={busy} onClick={() => showLibrary()}>
            <BookOpen />技能库 {forReview > 0 && <span aria-label={forReview + ' 项待审核'}>{forReview}</span>}
          </button>
          <button className="plain square hc-mobile" disabled={busy} onClick={() => start()} aria-label="新对话"><Plus /></button>
        </div>
        <div className="hc-log" role="log" aria-label="对话内容" ref={log} onScroll={(e) => {
          const node = e.currentTarget
          following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40
          if (following.current) setUnseen(false)
        }}>
          <div className="hc-inner">
            {opening ? <div className="hc-wait" role="status">正在读取会话…</div> : empty ? (
              <div className="hc-welcome">
                <h2>{selected ? selected.name : '今天想一起完成什么？'}</h2>
                <p>{selected ? selected.description : '输入工作需求，或选用同事分享的技能。'}</p>
                {selected && <button className="plain link" onClick={() => showLibrary(selected.id)}>查看技能说明 · V{selected.version}<ArrowUpRight /></button>}
              </div>
            ) : (
              <>
                {thread?.messages.map((message, i) => (
                  message.role === 'user' ?
                    <div className="hc-user" key={i}><span>{message.content}</span></div> :
                    <article className="hc-agent" key={i}>
                      <h3><Bot />Hermes Agent <small>{fmt(message.createdAt)}</small></h3>
                      {message.skillName && <small className="hc-used"><WandSparkles />{message.skillName} · V{message.skillVersion}</small>}
                      <Answer text={message.content} />
                      <CopyAnswer text={message.content} />
                    </article>
                ))}
                {pending && (
                  <>
                    <div className="hc-user"><span>{pending}</span></div>
                    <div className="hc-wait" role="status"><LoaderCircle />正在等待 Hermes 回复…</div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <div className="hc-bottom">
          <div className="hc-inner">
            {unseen && !sendError && <button className="plain link hc-unseen" onClick={toEnd}><ArrowDown />有新回复</button>}
            {homeError && <p className="hc-problem" role="alert">{homeError}<button className="plain link" onClick={reload}>重新加载</button></p>}
            {readFailed && <p className="hc-problem" role="alert">{readFailed.error}<button className="plain link" onClick={() => openThread(readFailed.id)}>重试读取</button></p>}
            {home && !home.available && <p className="hc-problem" role="status">Hermes 运行环境尚未就绪。<button className="plain link" onClick={reload}>重新检查</button></p>}
            {changed && <p className="hc-problem" role="status">会话已更新。<button className="plain link" onClick={() => openThread(chatKey)}>载入最新消息</button></p>}
            {unavailableSkill && <p className="hc-problem" role="status">该技能已不可用。<button className="plain link" onClick={() => setSkill('')}>取消选用</button></p>}
            {sendError && <p className="hc-problem" role="alert">{sendError}<button className="plain link" disabled={!ready} onClick={send}>重试发送</button></p>}
            <div className="hc-composer">
              <textarea ref={input} rows={2} maxLength={3000} aria-label="对话消息"
                disabled={busy} placeholder={pending ? '正在等待回复…' : session ? '继续提问或补充材料…' : '给 Hermes 发送消息…'}
                value={pending ? '' : draft} onChange={(e) => edit(e.target.value)}
                onCompositionEnd={() => { compositionEnd.current = Date.now() }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    if (Date.now() - compositionEnd.current < 500) {
                      compositionEnd.current = 0
                      return
                    }
                    void send()
                  }
                }} />
              <div className="hc-tools">
                {approved.length ? (
                  <Picker label="选择技能" value={selected?.id || 'none'} icon={<WandSparkles />}
                    choices={[{ id: 'none', label: '不使用技能' }, ...approved.map((s) => ({
                      id: s.id, label: s.name, detail: s.department + ' · V' + s.version,
                    }))]} short={selected?.name || '选择技能'} disabled={busy}
                    onChange={(v) => { setSkill(v === 'none' ? '' : v); setSendError('') }} />
                ) : (
                  <button className="plain" disabled={busy} onClick={() => showLibrary()}><WandSparkles />选择技能</button>
                )}
                <small>{draft.length >= 2750 ? draft.length + ' / 3000' : <span>Shift + Enter 换行</span>}</small>
                <button className="primary hc-send" aria-label="发送" title="发送消息" disabled={!ready || !draft.trim()} onClick={send}><ArrowUp /></button>
              </div>
            </div>
            {empty && !selected && (
              <div className="hc-starters" aria-hidden={!!draft}>
                {starts.map(({ icon: Icon, label, text }) => (
                  <button key={label} className="plain" onClick={() => { edit(text); input.current?.focus() }}>
                    <Icon />{label}<ArrowUpRight />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
      {drawer && <Panel title="会话" close={() => setDrawer(false)}><div className="hc-drawer">{historyList}</div></Panel>}
      {library !== undefined && (
        <HermesSkills user={user} mutate={c.mutate} skills={home?.skills || []} problem={homeError} reload={reload} current={library}
          apply={start} close={() => { setLibrary(undefined); remember(chatKey) }} />
      )}
    </div>
  )
}
