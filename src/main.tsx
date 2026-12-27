import { useEffect, useState, useCallback, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Blocks,
  MessagesSquare,
  Files,
  Building2,
  Activity,
  LayoutDashboard,
  History,
  ClipboardCheck,
  Users,
  Server,
  ScrollText,
  PanelLeft,
  Bell,
  ChevronsUpDown,
  HelpCircle,
  ChevronRight,
  LogOut,
  ArrowRight,
  RefreshCw,
  Menu,
  Eye,
  EyeOff,
  ChevronDown,
} from 'lucide-react'
import { api, pages, allowed, roles, type State, type Control, type Modal, type Page } from './data'
import { Brand, Avatar, Panel, History as Records } from './ui'
import { Overview } from './Overview'
import { Members, Agents, Engines, Audit, AdminForm, Help } from './Workspace'
import { Flows, FlowPanel, CreateFlow } from './Flows'
import { RunPanel } from './RunPanel'
import './typography.css'
import { Evaluation } from './Evaluation'
import { getInquirySpec } from './inquiry'
import './style.css'
import './shell-polish.css'
import './evaluation.css'
import { Office } from './Office'
import { HermesChat } from './HermesChat'
import type { OfficeSeed } from './office-text'
import './office.css'
import { OfficeInbox, useOfficeInbox } from './OfficeInbox'
import { messageLabel } from './office-feedback'
const icons = {
  overview: Activity,
  flows: LayoutDashboard,
  chat: MessagesSquare,
  office: Files,
  agents: Blocks,
  runs: History,
  approvals: ClipboardCheck,
  members: Users,
  engines: Server,
  audit: ScrollText,
}
const sections: [string, Page[]][] = [
  ['工作空间', ['flows', 'chat', 'office', 'agents', 'runs', 'approvals']],
  ['管理与监控', ['overview', 'members', 'engines', 'audit']],
]
const getPage = () => location.hash.slice(1).split('?')[0] as Page
function Login({ ready }: { ready: () => Promise<void> }) {
  const [busy, wait] = useState(false),
    [error, set] = useState(''),
    [show, toggle] = useState(false)
  return (
    <main className="sign-in">
      <div className="sign-art">
        <Brand />
        <div>
          <p>Weftwick　/　织台</p>
          <h1>让团队的每次交接，都有下文。</h1>
          <div className="ribbons">
            <svg viewBox="0 0 650 370" fill="none" aria-hidden>
              {Array.from({ length: 39 }, (_, i) => (
                <path
                  key={i}
                  d={
                    'M-24 ' +
                    (60 + i * 6) +
                    ' C 160 ' +
                    (-140 + i * 9) +
                    ' 270 ' +
                    (420 - i * 5) +
                    ' 430 ' +
                    (244 - i * 4) +
                    ' S 600 ' +
                    (50 + i * 5) +
                    ' 720 ' +
                    (160 + i * 4)
                  }
                  stroke={i % 3 === 0 ? '#b2e3ff' : '#8f79ff'}
                  strokeWidth="1.35"
                />
              ))}
            </svg>
          </div>
        </div>
        <small>企业智能体协作平台</small>
      </div>
      <div className="login-wrap">
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            wait(true)
            set('')
            try {
              await api('login', Object.fromEntries(new FormData(e.currentTarget)))
              await ready()
            } catch (err) {
              set((err as Error).message)
            } finally {
              wait(false)
            }
          }}
        >
          <div className="mini-brand">
            <Brand />
          </div>
          <h1>登录工作空间</h1>
          <p>使用管理员分配的账号和密码登录。</p>
          <label>
            账号
            <input name="username" required autoComplete="username" placeholder="输入账号" />
          </label>
          <label>
            密码
            <div className="pwd">
              <input
                name="password"
                required
                autoComplete="current-password"
                type={show ? 'text' : 'password'}
                placeholder="输入密码"
              />
              <button
                type="button"
                className="plain square"
                aria-label={show ? '隐藏密码' : '显示密码'}
                onClick={() => toggle((x) => !x)}
              >
                {show ? <EyeOff /> : <Eye />}
              </button>
            </div>
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? '登录中…' : '登录'}
            <ArrowRight />
          </button>
          <small>{location.protocol === 'https:' ? '请使用企业管理员分配的内网账号。' : '本机试用账号保存在项目的 .local/accounts.txt 中。'}</small>
        </form>
      </div>
    </main>
  )
}
function Shell({
  c,
  modal,
  close,
  logout,
  refresh,
}: {
  c: Control
  modal?: Modal
  close: () => void
  logout: () => void
  refresh: () => Promise<void>
}) {
  const { s, nav, open } = c
  const inbox = useOfficeInbox(s.me.id, modal?.type === 'intro')
  const unread = inbox.feed?.unread || 0
  const unreadLabel = messageLabel(inbox.feed)
  const [collapsed, collapse] = useState(false),
    [mobile, menu] = useState(false),
    [account, show] = useState(false),
    [refreshing, spin] = useState(false)
  const [seed, setSeed] = useState<OfficeSeed | undefined>()
  const [where, go] = useState(getPage)
  const [review, setReview]=useState('')
  useEffect(()=>{
    if(!review) return
    const item=s.flows.find(f=>f.id===review)
    setReview('')
    if(item && item.kind==='requirement' && item.step>=3 && getInquirySpec(item.description)) open({type:'flow',id:item.id,compare:true})
    else c.notify('该交付不可见，请确认登录账号和当前业务进度。')
  },[review])
  const page = Object.hasOwn(pages, where) && allowed(s.me, where) ? where : 'flows'
  useEffect(() => {
    const change = () => {
      go(getPage())
      if(location.hash.startsWith('#flows?review=')){
        setReview(new URLSearchParams(location.hash.split('?')[1]).get('review')||'')
        history.replaceState(null,'','#flows')
      }
      menu(false)
      show(false)
      close()
      window.scrollTo(0, 0)
    }
    if(location.hash.startsWith('#flows?review=')) change()
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        menu(false)
        show(false)
      }
    }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [])
  const pending = s.runs.filter((r) => r.status === 'pending' && r.userId !== s.me.id).length
  const skillPending = s.pendingSkills ?? 0
  const active = s.flows.filter((f) => f.canAct).length
  const flow = modal?.type === 'flow' ? s.flows.find((f) => f.id === modal.id) : undefined
  const evaluating =
    modal?.type === 'flow' &&
    !modal.classic &&
    !modal.result &&
    !modal.draft &&
    flow?.kind === 'requirement' &&
    !!getInquirySpec(flow.description) &&
    ((flow.step === 2 && flow.canAct && s.me.department === '算法中心') ||
      (flow.step >= 3 &&
        (s.me.department === '算法中心' || s.me.id === flow.ownerId || s.me.department === flow.dept)))
  return (
    <div className={'frame ' + (collapsed ? 'shrunk ' : '') + (mobile ? 'expanded' : '')}>
      {mobile && <div className="veil" onClick={() => menu(false)} />}
      <aside>
        <Brand />
        <button
          className="company"
          onClick={() => {
            open({ type: 'account' })
            menu(false)
          }}
        >
          <Building2 />
          <span>{s.workspace.name}</span>
          <ChevronDown />
        </button>
        <nav>
          {sections.map(([label, links]) => (
            <section key={label}>
              <small>{label}</small>
              {links
                .filter((p) => allowed(s.me, p))
                .map((p) => {
                  const I = icons[p]
                  return (
                    <button
                      key={p}
                      title={pages[p]}
                      onClick={() => {
                        nav(p)
                        menu(false)
                        show(false)
                      }}
                      aria-current={page === p ? 'page' : undefined}
                    >
                      <I />
                      <span>{pages[p]}</span>
                      {p === 'approvals' && pending + skillPending > 0 && <b>{pending + skillPending}</b>}
                    </button>
                  )
                })}
            </section>
          ))}
        </nav>
        <button className="side-help" title="使用指南" onClick={() => open({ type: 'help' })}>
          <HelpCircle />
          <span>使用指南</span>
        </button>
        {account && (
          <>
            <div className="account-mask" onClick={() => show(false)} />
            <div className="account-menu">
              <button
                onClick={() => {
                  show(false)
                  open({ type: 'account' })
                }}
              >
                账号与工作区
              </button>
              <button onClick={logout}>
                <LogOut />
                退出登录
              </button>
            </div>
          </>
        )}
        <button
          className="profile"
          onClick={() => show(!account)}
          aria-label="账号菜单"
          aria-expanded={account}
        >
          <Avatar name={s.me.name} />
          <span>
            {s.me.name}
            <small>
              {roles[s.me.role]} · {s.me.department}
            </small>
          </span>
          <ChevronsUpDown />
        </button>
      </aside>
      <div className="body">
        <header className="top">
          <button aria-label="切换侧栏" className="square plain fold" onClick={() => collapse((x) => !x)}>
            <PanelLeft />
          </button>
          <button aria-label="打开菜单" className="square plain hamburger" onClick={() => menu(true)}>
            <Menu />
          </button>
          <div className="crumb">
            <span>{sections.find(([, links]) => links.includes(page))?.[0]}</span>
            <ChevronRight />
            {evaluating ? (
              <>
                <button onClick={close} className="plain">
                  协作工作台
                </button>
                <ChevronRight />
                {flow?.step === 2 ? '算法评测' : '验收报告'}
              </>
            ) : (
              pages[page]
            )}
          </div>
          <span className="local-mode">
            <i />
            {s.intranet ? '企业内网' : '本地试用'}
          </span>
          <button
            className="plain square"
            title="刷新工作区"
            aria-label="刷新"
            disabled={refreshing}
            onClick={async () => {
              spin(true)
              try {
                await refresh()
                void inbox.reload()
                c.notify('工作区已更新')
              } catch {
                c.notify('刷新失败，请稍后重试')
              } finally {
                spin(false)
              }
            }}
          >
            <RefreshCw />
          </button>
          <button
            className={unread ? 'plain notify oi-bell' : 'plain square notify'}
            aria-label="查看待办"
            aria-describedby={unread ? 'office-unread' : undefined}
            title={unread ? '查看待办 · ' + unread + ' ' + unreadLabel : '查看待办'}
            onClick={() => open({ type: 'intro' })}
          >
            <Bell />
            {unread > 0 ? (
              <span id="office-unread" role="status">
                {unread}<span className="oi-suffix"> {unreadLabel}</span>
              </span>
            ) : active + pending + skillPending > 0 && <i />}
          </button>
        </header>
        <main className="workspace">
          {evaluating && flow ? (
            <Evaluation key={flow.id + '-' + flow.version} flow={flow} c={c} close={close} compare={modal?.type==='flow' && modal.compare} onOffice={(input) => { setSeed(input); nav('office') }} />
          ) : page === 'chat' ? (
            <HermesChat c={c} initial={location.hash === '#chat?skills' ? 'skills' : undefined} />
          ) : page === 'office' ? (
            <Office c={c} seed={seed} clearSeed={() => setSeed(undefined)} />
          ) : page === 'overview' ? (
            <Overview c={c} />
          ) : page === 'flows' ? (
            <Flows c={c} />
          ) : page === 'agents' ? (
            <Agents c={c} />
          ) : page === 'members' ? (
            <Members c={c} />
          ) : page === 'engines' ? (
            <Engines c={c} />
          ) : page === 'audit' ? (
            <Audit c={c} />
          ) : (
            <Records key={page} review={page === 'approvals'} c={c} />
          )}
        </main>
      </div>
      {modal && (modal.type === 'new' || modal.type === 'run') ? (
        <RunPanel key={modal.type === 'new' ? 'new' : modal.id} m={modal} c={c} close={close} />
      ) : modal?.type === 'newFlow' ? (
        <CreateFlow c={c} m={modal} close={close} />
      ) : modal?.type === 'flow' ? (
        flow && !evaluating ? (
          <FlowPanel
            key={flow.id + '-' + flow.version}
            c={c}
            f={flow}
            close={close}
            result={modal.result}
            draft={modal.draft}
          />
        ) : null
      ) : modal?.type === 'help' ? (
        <Help c={c} close={close} />
      ) : modal?.type === 'account' ? (
        <Panel title="账号与工作区" close={close}>
          <div className="fields">
            <div className="inline">
              <Avatar name={s.me.name} />
              {s.me.name} · {s.me.username}
            </div>
            <p>
              {s.workspace.name}　/　{s.me.department}　/　{roles[s.me.role]}
            </p>
            <p className="muted">账号已绑定当前工作区。切换工作区请退出后使用对应账号登录。</p>
          </div>
          <footer className="form-actions">
            <button onClick={logout}>
              <LogOut />
              退出登录
            </button>
          </footer>
        </Panel>
      ) : modal?.type === 'intro' ? (
        <Panel title="我的待办" close={close}>
          <div className="fields">
            <OfficeInbox inbox={inbox} members={s.members} close={close} />
            {s.flows
              .filter((f) => f.canAct)
              .map((f) => (
                <button className="todo" key={f.id} onClick={() => open({ type: 'flow', id: f.id })}>
                  <ListIcon />
                  {f.title}
                  <ChevronRight />
                </button>
              ))}
            {s.me.role !== 'member' && pending > 0 && (
              <button
                className="todo"
                onClick={() => {
                  nav('approvals')
                  close()
                }}
              >
                <ClipboardCheck />
                {pending} 条智能体申请待审批
                <ChevronRight />
              </button>
            )}
            {skillPending > 0 && (
              <button className="todo" onClick={() => { close(); location.hash = 'chat?skills' }}>
                <ClipboardCheck />{skillPending} 项技能待审核<ChevronRight />
              </button>
            )}
            {!pending && !skillPending && !active && inbox.feed?.items.length === 0 && <p>目前没有待办。</p>}
          </div>
        </Panel>
      ) : modal ? (
        <AdminForm c={c} m={modal} close={close} />
      ) : null}
    </div>
  )
}
const ListIcon = LayoutDashboard
function App() {
  const [s, set] = useState<State | null>(),
    [modal, open] = useState<Modal>(),
    [toast, notify] = useState(''),
    [offline, lost] = useState(false)
  const epoch = useRef(0),
    who = useRef(''),
    channel = useRef<BroadcastChannel | null>(null)
  const clear = useCallback(() => {
    epoch.current++
    who.current = ''
    set(null)
    open(undefined)
    notify('')
    lost(false)
    history.replaceState(null, '', location.pathname)
  }, [])
  const refresh = useCallback(async () => {
    const marker = ++epoch.current
    try {
      const state = await api<State>('state')
      if (marker === epoch.current) {
        if (who.current && who.current !== state.me.id) open(undefined)
        who.current = state.me.id
        set(state)
        lost(false)
      }
    } catch (e) {
      if (marker === epoch.current) lost(true)
      throw e
    }
  }, [])
  useEffect(() => {
    window.addEventListener('signed-out', clear)
    const b = new BroadcastChannel('weftwick-session')
    channel.current = b
    b.onmessage = () => {
      clear()
      refresh().catch(() => {})
    }
    refresh().catch(() => {})
    return () => {
      window.removeEventListener('signed-out', clear)
      b.close()
    }
  }, [refresh, clear])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => notify(''), 2600)
    return () => clearTimeout(t)
  }, [toast])
  const isRunning = s?.runs.some((r) => r.status === 'running'),
    waiting = modal?.type === 'run' && s?.runs.find((r) => r.id === modal.id)?.status === 'pending'
  useEffect(() => {
    if (!s) return
    const t = setTimeout(
      () => {
        if (document.visibilityState === 'visible') refresh().catch(() => {})
      },
      isRunning ? 700 : waiting ? 3500 : 30000,
    )
    const focus = () => {
      if (document.visibilityState === 'visible') refresh().catch(() => {})
    }
    document.addEventListener('visibilitychange', focus)
    return () => {
      clearTimeout(t)
      document.removeEventListener('visibilitychange', focus)
    }
  }, [s, refresh, isRunning, waiting])
  if (!s && offline)
    return (
      <main className="empty">
        <button onClick={() => refresh().catch(() => {})}>连接失败，重新连接</button>
      </main>
    )
  if (s === undefined) return <main className="empty">正在载入工作区…</main>
  if (!s)
    return (
      <Login
        ready={async () => {
          await refresh()
          channel.current?.postMessage('change')
        }}
      />
    )
  const c: Control = {
    s,
    open,
    notify,
    nav: (p) => {
      location.hash = p
      open(undefined)
    },
    mutate: async (path, body = {}, notice) => {
      const result = await api(path, body)
      await refresh().catch(() => notify('已提交，请刷新以核对结果'))
      if (notice) notify(notice)
      return result
    },
  }
  return (
    <>
      <Shell
        key={s.workspace.id + '/' + s.me.id}
        c={c}
        modal={modal}
        close={() => open(undefined)}
        refresh={refresh}
        logout={async () => {
          try {
            await api('logout', {})
            clear()
            channel.current?.postMessage('change')
          } catch {
            notify('退出失败，请重试')
          }
        }}
      />
      {(toast || offline) && (
        <div className="toast" role="status">
          {toast || '连接中断，页面可能未同步'}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
