import { useState, useEffect, useRef, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Sparkles,
  Search,
  Users,
  History,
  FileText,
  Presentation,
  ChartColumn,
  Map,
  Table2,
  Paperclip,
  X,
  Check,
  MessageSquare,
  ShieldCheck,
  ChevronRight,
  FolderOpen,
  LoaderCircle,
  Download,
  PencilLine,
  Files,
  LockKeyhole,
  RefreshCw,
  BookOpen,
} from 'lucide-react'
import { api, fmt, type Control } from './data'
import { Picker } from './Picker'
import { SlideChanges } from './SlideChanges'
import { slidePages } from './slide-diff'
import { feedbackSection, findFeedback, pageSections, receiptFor, type Feedback } from './office-feedback'
import { ThreadActions } from './ThreadActions'
import {
  decodeSource,
  sections,
  tableCells,
  fromFlow,
  type OfficeInput,
  type OfficeEntry,
  type OfficeFile,
  type OfficeSeed,
  type OfficeKind as Kind,
} from './office-text'
const types = {
  ppt: {
    label: '做 PPT',
    file: '演示文稿',
    ext: 'PPTX',
    Icon: Presentation,
    tip: '告诉我汇报对象、核心结论和页数，比如「用这份评测做三页周会汇报，给出上线前的核对清单」。',
  },
  doc: {
    label: '写文档',
    file: '文档',
    ext: 'DOCX',
    Icon: FileText,
    tip: '描述需要交付的内容，比如「将这份会议记录整理成新客户跟进流程，保留责任人和时间」。',
  },
  sheet: {
    label: '整理表格',
    file: '工作表',
    ext: 'XLSX',
    Icon: Table2,
    tip: '说说需要哪些列，比如「从会议记录中提取任务、负责人、截止日期和进展，缺失项标为待确认」。',
  },
  report: {
    label: '写报告',
    file: '工作报告',
    ext: 'DOCX',
    Icon: ChartColumn,
    tip: '说明报告的用途，比如「根据这两周的数据，写一份渠道转化复盘，区分观察和建议」。',
  },
  plan: {
    label: '做策划',
    file: '策划方案',
    ext: 'DOCX',
    Icon: Map,
    tip: '说明目标和限制，比如「为新品试用设计一场线上活动，列出渠道、执行排期和验收指标」。',
  },
}
const kinds = Object.keys(types) as Kind[]
const empty: OfficeInput = { kind: 'ppt', title: '', brief: '', source: '', content: '' }
const request = <T,>(action: string, params: object = {}) => api<T>('office', { action, ...params })
function Glyph({ kind }: { kind: Kind }) {
  const Icon = types[kind].Icon
  return (
    <i aria-hidden className={'of-glyph of-' + kind}>
      <Icon />
    </i>
  )
}
function Render({
  kind,
  content,
  title,
  onlyPage,
}: {
  kind: Kind
  content: string
  title: string
  onlyPage?: number
}) {
  if (!content.trim()) return <div className="of-empty">生成草稿或在「编辑」中写入正文后即可预览。</div>
  if (kind === 'sheet') {
    const cells = tableCells(content)
    return (
      <div className="of-grid">
        <table>
          <thead>
            <tr>
              {cells[0].map((v, i) => (
                <th key={i}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cells.slice(1).map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  if (kind === 'ppt') {
    const pages = slidePages(content)
    return (
      <div className="of-slides">
        {pages.map((block, i) => {
          if (onlyPage && onlyPage !== i + 1) return null
          const lines = block
            .trim()
            .split(/\r?\n/)
            .filter((l) => l.trim())
          const heading = /^##\s/.test(lines[0]) ? lines.shift()!.replace(/^##\s+/, '') : title
          return (
            <section key={i}>
              <div>
                <span>{title}</span>
                <b>
                  {String(i + 1).padStart(2, '0')} / {String(pages.length).padStart(2, '0')}
                </b>
              </div>
              <h3>{heading}</h3>
              {lines.map((l, j) => (
                <p key={j}>{l.replace(/^[*•+-]\s+/, '')}</p>
              ))}
            </section>
          )
        })}
      </div>
    )
  }
  return (
    <article className="of-paper">
      <h2>{title}</h2>
      {content
        .split('\n')
        .map((line, i) =>
          /^#{1,6}\s/.test(line) ? <h3 key={i}>{line.replace(/^#+\s*/, '')}</h3> : <p key={i}>{line}</p>,
        )}
    </article>
  )
}
function Materials({
  value,
  set,
  c,
  files,
  add,
  locked,
  onError,
}: {
  value: string
  set: (v: string) => void
  c: Control
  files: OfficeEntry[]
  add: (id: string) => void
  locked: boolean
  onError: (s: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [expanded, expand] = useState(false)
  const choices = [
    { id: 'empty', label: files.length ? '引用资料' : '引用业务单' },
    ...files.map((f) => ({ id: 'file/' + f.id, label: '文件 · ' + f.title + ' · V' + f.version })),
    ...c.s.flows.map((f) => ({ id: f.id, label: f.title + ' · ' + f.id.slice(0, 8) })),
  ]
  return (
    <div className="of-material">
      <div className="of-tools">
        <input
          type="file"
          hidden
          disabled={locked}
          accept=".txt,.md,.csv,.tsv"
          ref={input}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file) return
            try {
              if (file.size > 80000) throw Error('文件过大，请摘取需要的段落。')
              const data = decodeSource(file.name, await file.arrayBuffer())
              if (value.length + data.length + 2 > 20000)
                throw Error('参考材料总量最多 20000 字，请先精简。')
              set([value, data].filter(Boolean).join('\n\n'))
              expand(true)
            } catch (err) {
              onError((err as Error).message)
            }
          }}
        />
        <button
          className="plain"
          disabled={locked}
          title="支持 UTF-8 编码的 TXT、MD、CSV、TSV"
          onClick={() => input.current?.click()}
        >
          <Paperclip />
          添加文件
        </button>
        <Picker
          label="引用业务单或工作区文件"
          icon={<BookOpen />}
          disabled={locked}
          value="empty"
          choices={choices}
          onChange={(id) => {
            if (id !== 'empty') {
              add(id)
              expand(true)
            }
          }}
        />
        <button
          className="plain"
          disabled={locked}
          onClick={() => expand(!expanded)}
          aria-expanded={expanded}
        >
          {expanded ? '收起资料' : value ? '查看资料' : '粘贴资料'}
        </button>
      </div>
      {value && !expanded && (
        <button className="plain of-source" onClick={() => expand(true)}>
          <FileText />
          <span>{value.split('\n')[0]}</span>
          <small>{value.length} 字</small>
        </button>
      )}
      {expanded && (
        <>
          <textarea
            aria-label="参考材料"
            disabled={locked}
            maxLength={20000}
            rows={6}
            value={value}
            onChange={(e) => set(e.target.value)}
            placeholder="粘贴或核对参考文本。引用业务单会带入最近一次交接说明，若没有则使用申请描述。"
          />
          <small>已选 {value.length} 字 · 仅提交框内文字。支持 TXT、MD、CSV、TSV。</small>
        </>
      )}
    </div>
  )
}
export function Office({ c, seed, clearSeed }: { c: Control; seed?: OfficeSeed; clearSeed: () => void }) {
  const { s } = c
  const initialBrief = useRef(seed?.brief)
  const [items, list] = useState<OfficeEntry[]>([]),
    [ready, loaded] = useState(false)
  const [file, opened] = useState<OfficeFile>(),
    [mode, view] = useState<'home' | 'edit' | 'preview'>('home')
  const [input, put] = useState<OfficeInput>(() => ({ ...empty, ...seed })),
    [revision, rev] = useState<number>()
  const [suggestion, propose] = useState(''),
    [section, choose] = useState('all'),
    [message, write] = useState(''),
    [notes, reply] = useState('')
  const [tab, panel] = useState<'writer' | 'share' | 'history'>('writer'),
    [compare, setCompare] = useState(true),
    [members, invite] = useState<string[]>([])
  const [commentPage, setCommentPage] = useState('all')
  const [recipient, setRecipient] = useState('none')
  const [linkedNote, setLinkedNote] = useState<string>()
  const [writingReply, setWritingReply] = useState<{ id: string; text: string }>()
  const [reviewId, setReviewId] = useState<string>()
  const [reviewMode, setReviewMode] = useState<'diff' | 'before' | 'after'>('diff')
  const [instruction, setInstruction] = useState<Feedback>()
  const [showDeck, setShowDeck] = useState(false)
  const resetFeedback = () => {
    setWritingReply(undefined)
    setReviewId(undefined)
    setReviewMode('diff')
    setCommentPage('all')
    setRecipient('none')
    setLinkedNote(undefined)
    setInstruction(undefined)
    setShowDeck(false)
  }
  const [filter, scope] = useState('all'),
    [query, search] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState('')
  const latestRequest = useRef(0)
  const person = (id: string) => s.members.find((m) => m.id === id)?.name || '原成员'
  const set = (data: Partial<OfficeInput>) => {
    put((v) => ({ ...v, ...data }))
    warn('')
    if ('content' in data) {
      choose('all')
      setInstruction(undefined)
    }
  }
  const { kind, title, source, content, brief } = input,
    spec = types[kind]
  const dirty = file
    ? (['title', 'brief', 'source', 'content'] as const).some((k) => input[k] !== file[k])
    : Boolean(brief || content || source || title)
  const pending = !!busy,
    past = file?.history.find((v) => v.version === revision)
  const aclChanged = !!file && [...members].sort().join() !== [...file.editors].sort().join()
  const changed = Boolean(suggestion || notes || message || dirty || aclChanged || writingReply?.text)
  const blocks = kind === 'sheet' ? [] : sections(content)
  const pages = kind === 'ppt' ? pageSections(past?.content ?? content) : []
  const pageFor = (i: number) => pages.find((page) => page.section === i)
  const target = (i: number) => (pageFor(i)?.label ?? '第 ' + (i + 1) + ' 节') + ' · ' + blocks[i]
  const focusPage =
    (tab === 'writer' || suggestion) && section !== 'all'
      ? pageFor(Number(section))?.page
      : tab === 'share' && commentPage !== 'all'
        ? Number(commentPage)
        : undefined
  const recipients = file
    ? s.members.filter((m) => m.id !== s.me.id && (file.ownerId === m.id || file.editors.includes(m.id)))
    : []
  const version = past?.version || file?.version
  const current = file?.history.find((v) => v.version === version)
  const previous = file?.history.find((v) => v.version === (version ?? 0) - 1)
  const canCompare = tab === 'history' && kind === 'ppt' && !!current && !!previous && !dirty && !suggestion
  const comparing = canCompare && compare && mode === 'preview'
  const thread =
    linkedNote && tab === 'share'
      ? file?.comments.find((n) => n.id === linkedNote && n.version === version)
      : undefined
  const reviewed = thread?.replies?.find((item) => item.id === reviewId)
  const reviewDraft = reviewed && file?.history.find((v) => v.version === reviewed.version)
  const inReview = !!reviewDraft && !!current && mode === 'preview' && !suggestion && !dirty
  const shownDraft = inReview && reviewMode !== 'before' ? reviewDraft : current
  const visible = items.filter(
    (f) =>
      (filter === 'all' || (filter === 'mine' ? f.ownerId === s.me.id : f.ownerId !== s.me.id)) &&
      f.title.toLowerCase().includes(query.toLowerCase().trim()),
  )
  const fetchList = async () => {
    const seq = ++latestRequest.current
    try {
      const res = await request<{ items: OfficeEntry[] }>('list')
      if (seq === latestRequest.current) {
        list(res.items)
        warn('')
      }
    } catch (e) {
      if (seq === latestRequest.current) warn((e as Error).message)
    } finally {
      if (seq === latestRequest.current) loaded(true)
    }
  }
  useEffect(() => {
    clearSeed()
    void fetchList()
    return () => {
      ++latestRequest.current
    }
  }, [])
  useEffect(() => {
    if (!changed && !pending) return
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    const leave = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (!t.closest('.frame>aside nav button, .account-menu button, button.todo')) return
      if (!confirm('离开将放弃当前未保存的内容，确定离开？')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    document.addEventListener('click', leave, true)
    window.addEventListener('beforeunload', protect)
    return () => {
      window.removeEventListener('beforeunload', protect)
      document.removeEventListener('click', leave, true)
    }
  }, [changed, pending])
  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return
    wait(label)
    warn('')
    try {
      await fn()
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait('')
    }
  }
  const reset = (doc?: OfficeFile) => {
    resetFeedback()
    opened(doc)
    invite(doc?.editors ?? [])
    rev(undefined)
    propose('')
    reply('')
    write('')
    panel('writer')
    setCompare(true)
    choose('all')
    warn('')
    put(
      doc
        ? { kind: doc.kind, title: doc.title, brief: doc.brief, source: doc.source, content: doc.content }
        : empty,
    )
    view(doc ? 'preview' : 'home')
    window.scrollTo(0, 0)
  }
  const openDoc = (id: string, showHistory = false, commentId?: string, confirmation?: string) =>
    run('读取中', async () => {
      if (changed && !window.confirm('放弃未保存的输入并打开这份文件？')) return
      const doc = await request<OfficeFile>('read', { id })
      const selected = commentId ? findFeedback(doc.comments, commentId) : undefined
      const note = selected?.note
      const response = selected?.response
      if (commentId && !note) throw Error('这条评论不可用，请重新打开待办。')
      if (confirmation && (!response || note?.resolution?.replyId !== response.id)) {
        throw Error('没有找到这条回复的确认记录，请刷新待办。')
      }
      reset(doc)
      if (note) {
        if (note.version !== doc.version) rev(note.version)
        panel('share')
        setLinkedNote(note.id)
        if (note.page) setCommentPage(String(note.page))
        if (response) setReviewId(response.id)
        const receipt = receiptFor(s.me.id, note, response, confirmation)
        if (receipt) {
          try {
            await request('markRead', receipt)
          } catch {
            warn('评论已打开，未能同步已读状态。请刷新后重试。')
          }
          window.dispatchEvent(new Event('office-inbox-change'))
        }
      }
      if (showHistory) panel('history')
    })
  useEffect(() => {
    const followLink = () => {
      if (!location.hash.startsWith('#office?') || pending) return
      const params = new URLSearchParams(location.hash.split('?')[1])
      const note = params.get('comment')
      const confirmation = params.get('confirmation')
      const id = params.get(note ? 'file' : 'compare')
      const valid = /^[a-f\d-]{36}$/i
      if (
        !id ||
        !valid.test(id) ||
        (note && !valid.test(note)) ||
        (confirmation !== null && (!note || !valid.test(confirmation)))
      )
        return
      history.replaceState(null, '', '#office')
      void openDoc(id, !note, note || undefined, confirmation ?? undefined)
    }
    if (!seed) followLink()
    window.addEventListener('hashchange', followLink)
    return () => window.removeEventListener('hashchange', followLink)
  }, [changed, pending])
  const save = () =>
    run('保存中', async () => {
      if (
        (aclChanged || notes || message || writingReply?.text) &&
        !confirm('保存正文后将清空未提交的评论、改写要求和协作设置，确定保存？')
      )
        return
      const next = await request<OfficeFile>('save', {
        ...input,
        title: title.trim(),
        ...(file ? { id: file.id, version: file.version } : {}),
      })
      reset(next)
      void fetchList()
      c.notify('已保存为 V' + next.version)
    })
  const suggest = (value: string) =>
    value
      .trim()
      .slice(0, 38)
      .split(/[\n。！？]/)[0] || '未命名' + spec.file
  const generate = (first: boolean) =>
    run(first ? '正在起草' : '正在改写', async () => {
      if (
        instruction &&
        (section === 'all' || feedbackSection(content, file?.version ?? 0, instruction) !== Number(section))
      ) {
        throw Error('改写范围与评论不符，请重新选择评论。')
      }
      const name = title.trim() || suggest(brief || source)
      const { content: result } = await request<{ content: string }>('draft', {
        title: name,
        kind,
        source,
        brief: first ? brief : message,
        ...(!first && { previous: content, ...(section !== 'all' ? { section: Number(section) } : {}) }),
      })
      if (first) {
        set({ title: name, content: result })
        view('preview')
        window.scrollTo(0, 0)
      } else {
        propose(result)
        setShowDeck(false)
        view('preview')
        window.scrollTo(0, 0)
      }
    })
  const download = () =>
    run('导出中', async () => {
      const out = await request<{ fileName: string; mime: string; base64: string }>('export', {
        id: file?.id,
        version: shownDraft?.version ?? version,
      })
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(out.base64), (x) => x.charCodeAt(0))], { type: out.mime }),
      )
      const a = document.createElement('a')
      a.href = url
      a.download = out.fileName
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    })
  const material = (
    <Materials
      value={source}
      files={items.filter((x) => x.id !== file?.id)}
      c={c}
      locked={pending || !!suggestion}
      onError={warn}
      set={(value) => set({ source: value })}
      add={(id) => {
        if (id.startsWith('file/')) {
          void run('读取资料', async () => {
            const other = await request<OfficeFile>('read', { id: id.slice(5) })
            const next = [source, '文件 · ' + other.title + ' · V' + other.version + '\n' + other.content]
              .filter(Boolean)
              .join('\n\n')
            if (next.length > 20000) throw Error('材料过长，请选取需要的部分粘贴。')
            set({ source: next })
          })
          return
        }
        const f = s.flows.find((x) => x.id === id)
        if (!f) return
        const next = [source, fromFlow(f)].filter(Boolean).join('\n\n')
        if (next.length > 20000) return warn('材料过长，请选择需要的部分粘贴。')
        set({ source: next, ...(!title && { title: f.title.slice(0, 120) }) })
      }}
    />
  )
  const notice = (
    <>
      {error && (
        <div role="alert" className="of-error">
          {error}
          <button className="plain square" aria-label="关闭错误" onClick={() => warn('')}>
            <X />
          </button>
        </div>
      )}
      {busy && (
        <div className="of-busy" role="status">
          <LoaderCircle />
          {busy} · {busy.startsWith('正在') ? '由服务器上的 Qwen3 4B 处理，请保留页面。' : '请稍候'}
        </div>
      )}
    </>
  )
  const nameField = (
    <input
      className="of-name"
      aria-label="文件标题"
      maxLength={120}
      disabled={pending || !!past || !!suggestion || inReview}
      placeholder="文件标题（可选）"
      value={inReview ? shownDraft?.title : (past?.title ?? title)}
      onChange={(e) => set({ title: e.target.value })}
    />
  )
  const recent = (f: OfficeEntry) => (
    <button key={f.id} className="of-entry" disabled={pending} onClick={() => openDoc(f.id)}>
      <Glyph kind={f.kind} />
      <strong>{f.title}</strong>
      <small>{types[f.kind].file}</small>
      <span>{f.ownerId === s.me.id ? '我' : person(f.ownerId)}</span>
      <small>
        {f.editors.length ? (
          <>
            <Users /> {f.editors.length + 1} 人
          </>
        ) : (
          <>
            <LockKeyhole /> 私有
          </>
        )}
      </small>
      <small>{fmt(f.updatedAt)}</small>
      <ChevronRight />
    </button>
  )
  if (mode === 'home')
    return (
      <div className="of-home">
        <div className="of-heading">
          <h1>AI 办公</h1>
          <span>
            <ShieldCheck />
            公司工作区 · 默认仅自己可见
          </span>
        </div>
        <div className="of-composer">
          <div className="of-types">
            {kinds.map((k) => (
              <button
                key={k}
                disabled={pending}
                aria-pressed={kind === k}
                onClick={() =>
                  set({ kind: k, ...(initialBrief.current === brief && k !== 'ppt' ? { brief: '' } : {}) })
                }
              >
                <Glyph kind={k} />
                {types[k].label}
              </button>
            ))}
          </div>
          <div className="of-inbox">
            {nameField}
            <textarea
              value={brief}
              aria-label="创作要求"
              rows={3}
              maxLength={1200}
              disabled={pending}
              placeholder={spec.tip}
              onChange={(e) => set({ brief: e.target.value })}
            />
            <div className="of-foot">
              {material}
              <div className="of-tools">
                <button
                  className="plain"
                  disabled={pending}
                  onClick={() => {
                    set({ title: title || suggest(brief) })
                    view('edit')
                  }}
                >
                  <PencilLine />
                  手动编写
                </button>
                <button
                  className="primary"
                  disabled={pending || !(brief.trim() || source.trim())}
                  onClick={() => generate(true)}
                >
                  {pending && busy === '正在起草' ? '正在起草' : '生成草稿'}
                  <ArrowUp />
                </button>
              </div>
            </div>
          </div>
          <div className="of-caption">
            <span>可添加 TXT、MD、CSV、TSV，或引用有权查看的业务单。</span>
            <span>服务端生成 · {spec.ext}</span>
          </div>
          {notice}
        </div>
        <div className="of-library">
          <div className="of-row">
            <h2>工作区文件</h2>
            <div className="of-line">
              <div className="of-search">
                <Search />
                <input
                  aria-label="搜索文件"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder="搜索文件"
                />
              </div>
              <button className="plain square" aria-label="刷新文件" onClick={fetchList}>
                <RefreshCw />
              </button>
            </div>
          </div>
          <div className="of-tabs">
            {[
              ['all', '全部'],
              ['mine', '我创建的'],
              ['shared', '与我共享'],
            ].map(([key, label]) => (
              <button key={key} aria-pressed={filter === key} onClick={() => scope(key)}>
                {label}
              </button>
            ))}
          </div>
          {visible.map(recent)}
          {!visible.length && (
            <div className="of-empty">
              <FolderOpen />
              {!ready
                ? '正在读取文件…'
                : query
                  ? '没有匹配的文件'
                  : filter === 'shared'
                    ? '同事分享给你的文件将出现在这里。'
                    : '保存第一份草稿后，可以在这里继续编辑。'}
            </div>
          )}
        </div>
        {s.flows.length > 0 && (
          <div className="of-start">
            <h2>从业务单开始</h2>
            <div>
              {s.flows.slice(0, 3).map((f) => (
                <button
                  key={f.id}
                  disabled={pending}
                  onClick={() => {
                    if (changed && !confirm('用该业务单替换当前未保存的创作要求和资料？')) return
                    set({
                      title: f.title + ' · 汇报',
                      source: fromFlow(f),
                      brief: '整理交接记录，说明进展、风险和下一步安排。',
                    })
                    window.scrollTo(0, 0)
                  }}
                >
                  <FileText />
                  <span>
                    {f.title}
                    <small>
                      {f.owner} · {fmt(f.updatedAt)}
                    </small>
                  </span>
                  <ArrowRight />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    )

  const disabled = pending || !!past || !!suggestion
  const documentVersion = file && version ? 'V' + version : '未保存'
  const scopeButtons: [typeof tab, string, ReactNode][] = [
    ['writer', 'AI 助手', <Sparkles />],
    ['share', '协作', <Users />],
    ['history', '版本', <History />],
  ]
  const updateEditors = () =>
    run('更新权限', async () => {
      const next = await request<OfficeFile>('share', {
        id: file?.id,
        version: file?.version,
        editors: members,
      })
      opened(next)
      invite(next.editors)
      setRecipient('none')
      void fetchList()
      c.notify('协作权限已更新')
    })
  const doComment = () =>
    run('保存评论', async () => {
      const next = await request<OfficeFile>('comment', {
        id: file?.id,
        version,
        text: notes,
        ...(commentPage !== 'all' && { page: Number(commentPage) }),
        ...(recipient !== 'none' && { recipientId: recipient }),
      })
      reply('')
      setRecipient('none')
      const sent = next.comments
        .filter((n) => n.authorId === s.me.id && n.version === version && n.text === notes.trim())
        .at(-1)
      setLinkedNote(sent?.id)
      if (sent?.recipientId) c.notify('已向' + person(sent.recipientId) + '发送站内提醒')
      else c.notify('评论已保存')
      if (next.version === file?.version) {
        opened(next)
        invite(next.editors)
      } else {
        warn('评论已保存在该版本。同事有新修改，请重新打开文件。')
      }
    })
  const reviewResponse = (note: Feedback, id?: string) => {
    if (!id || !note.id) return
    setLinkedNote(note.id)
    setReviewId(id)
    setReviewMode('diff')
    setShowDeck(false)
    setCommentPage(note.page ? String(note.page) : 'all')
    view('preview')
  }
  const postReply = (note: Feedback) =>
    run('发送回复', async () => {
      if (!file || !note.id || !writingReply?.text.trim() || writingReply.id !== note.id) return
      const doc = await request<OfficeFile>('reply', {
        id: file.id,
        commentId: note.id,
        version: file.version,
        text: writingReply.text.trim(),
      })
      opened(doc)
      invite(doc.editors)
      setWritingReply(undefined)
      const sent = doc.comments.find((n) => n.id === note.id)
      if (sent) reviewResponse(sent, sent.replies?.at(-1)?.id)
      c.notify('已回复并提醒' + person(note.authorId))
      void fetchList()
    })
  const resolveThread = (note: Feedback) =>
    run('确认修改', async () => {
      if (
        !file ||
        !inReview ||
        !reviewed ||
        reviewed.id !== note.replies?.at(-1)?.id ||
        note.authorId !== s.me.id ||
        note.id !== linkedNote ||
        file.version !== reviewed.version
      )
        return
      const doc = await request<OfficeFile>('resolve', {
        id: file.id,
        commentId: note.id,
        replyId: reviewed.id,
        version: reviewed.version,
      })
      opened(doc)
      invite(doc.editors)
      c.notify('已将这条评论标为已解决')
      void fetchList()
    })
  const useFeedback = (note: Feedback) => {
    if (!file || pending || past || dirty || suggestion) return
    const index = feedbackSection(content, file.version, note)
    if (index == null) return
    if (message && !confirm('用这条评论替换当前改写要求？')) return
    setInstruction(note)
    choose(String(index))
    write(note.text)
    panel('writer')
    view('preview')
    setShowDeck(false)
    warn('')
    window.scrollTo(0, 0)
  }
  const chooseVersion = (v: number) => {
    if (!file) return
    if (changed && !confirm('切换版本将放弃未保存的修改，确定继续？')) return
    resetFeedback()
    put({
      kind: file.kind,
      title: file.title,
      brief: file.brief,
      source: file.source,
      content: file.content,
    })
    propose('')
    write('')
    choose('all')
    reply('')
    warn('')
    view('preview')
    setCompare(true)
    rev(file.version === v ? undefined : v)
  }
  return (
    <div className="of-editor">
      <div className="of-bar">
        <div className="of-line">
          <button
            className="plain"
            disabled={pending}
            onClick={() => {
              if (!changed || confirm('放弃未保存的输入，返回工作区文件？')) {
                reset()
                void fetchList()
              }
            }}
          >
            <ArrowLeft />
            所有文件
          </button>
          <span className="of-rule" />
          <Glyph kind={kind} />
          {nameField}
        </div>
        <div className="of-line">
          <small>
            {inReview
              ? '核对修改 · V' + shownDraft?.version
              : (past ? '历史版本 · ' : '') + documentVersion}
            {dirty && file ? ' · 有修改' : ''}
          </small>
          {file && (
            <button
              disabled={pending || dirty || !!suggestion}
              onClick={download}
              title="只导出当前查看的已保存版本"
            >
              <Download />
              导出 {spec.ext}
            </button>
          )}
          {!past && !inReview && (
            <button
              className="primary"
              disabled={pending || !!suggestion || !dirty || !title.trim() || !content.trim()}
              onClick={save}
            >
              <Check />
              {file ? '保存新版本' : '保存到工作区'}
            </button>
          )}
        </div>
      </div>
      {notice}
      <div className="of-layout">
        <div className="of-body">
          <div className="of-row of-sub">
            {inReview ? (
              <>
                <div className="of-line">
                  {(
                    [
                      ['diff', '对比改动'],
                      ['before', '原稿 V' + current.version],
                      ['after', '回复稿 V' + reviewDraft.version],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      className="plain"
                      aria-pressed={reviewMode === key}
                      onClick={() => setReviewMode(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="plain link of-focus"
                  onClick={() => setReviewId(undefined)}
                >
                  退出核对
                </button>
              </>
            ) : (
              <>
                <div className="of-line">
                  <button
                    className="plain"
                    aria-pressed={mode === 'preview' && !comparing}
                    onClick={() => {
                      setCompare(false)
                      view('preview')
                    }}
                  >
                    预览
                  </button>
                  {canCompare && (
                    <button
                      className="plain"
                      aria-pressed={comparing}
                      onClick={() => {
                        setCompare(true)
                        view('preview')
                      }}
                    >
                      对比上一版
                    </button>
                  )}
                  {!past && (
                    <button
                      className="plain"
                      aria-pressed={mode === 'edit'}
                      disabled={pending || !!suggestion}
                      onClick={() => view('edit')}
                    >
                      <PencilLine />
                      编辑
                    </button>
                  )}
                </div>
                {focusPage && mode === 'preview' && !comparing ? (
                  <button
                    type="button"
                    className="plain link of-focus"
                    onClick={() => setShowDeck(!showDeck)}
                  >
                    {showDeck ? '聚焦第 ' + focusPage + ' 页' : '查看全部 ' + pages.length + ' 页'}
                  </button>
                ) : (
                  <small>
                    {comparing
                      ? '按页对比 · 只读'
                      : past
                        ? '只读'
                        : suggestion
                          ? '改写预览 · 尚未应用'
                          : (kind === 'ppt' ? '按节预览，导出时长页会拆分' : spec.file) +
                            ' · ' +
                            content.length +
                            ' 字'}
                  </small>
                )}
              </>
            )}
          </div>
          {suggestion && (
            <div className="of-change">
              <div>
                <b>{section === 'all' ? '整份改写' : '仅改' + target(Number(section))}</b> ·
                请核对事实和数字
              </div>
              <div className="of-line">
                <button onClick={() => propose('')}>放弃</button>
                <button
                  className="primary"
                  onClick={() => {
                    set({ content: suggestion })
                    propose('')
                    write('')
                  }}
                >
                  应用修改
                </button>
              </div>
            </div>
          )}
          {mode === 'edit' ? (
            <div className="of-edit">
              <small>
                {kind === 'sheet'
                  ? '首行为列名，列之间用制表符分隔。可直接粘贴工作表。'
                  : '每' + (kind === 'ppt' ? '页' : '节') + '用「## 标题」开头，另起一行写内容。'}{' '}
              </small>
              <textarea
                disabled={pending}
                aria-label="文件正文"
                maxLength={20000}
                placeholder={
                  kind === 'sheet'
                    ? '任务\t负责人\t进展\n需求复核\t市场部\t待确认'
                    : '## 标题\n在这里开始写作，或让右侧助手帮你起草。'
                }
                value={content}
                onChange={(e) => set({ content: e.target.value })}
              />
            </div>
          ) : (
            <div
              className="of-preview"
              key={
                inReview ? 'review-' + reviewId + reviewMode : comparing ? 'compare-' + version : 'document'
              }
            >
              {suggestion && (
                <details className="of-original">
                  <summary>{focusPage ? '查看第 ' + focusPage + ' 页原文' : '展开改写前的正文'}</summary>
                  <pre>{focusPage ? slidePages(content)[focusPage - 1] : content}</pre>
                </details>
              )}
              {inReview && reviewMode === 'diff' ? (
                kind === 'ppt' && current.version !== reviewDraft.version ? (
                  <SlideChanges
                    before={current}
                    after={reviewDraft}
                    person={person}
                    focusPage={thread?.page}
                  />
                ) : (
                  <div className="of-reading">
                    {(current.version === reviewDraft.version ? [reviewDraft] : [current, reviewDraft]).map(
                      (v) => (
                        <section key={v.version}>
                          <h3>
                            V{v.version} · {person(v.authorId)}
                          </h3>
                          <Render kind={kind} title={v.title} content={v.content} onlyPage={thread?.page} />
                        </section>
                      ),
                    )}
                  </div>
                )
              ) : inReview && shownDraft ? (
                <Render
                  kind={kind}
                  title={shownDraft.title}
                  content={shownDraft.content}
                  onlyPage={
                    thread?.page && thread.page <= slidePages(shownDraft.content).length
                      ? thread.page
                      : undefined
                  }
                />
              ) : comparing ? (
                <SlideChanges before={previous} after={current} person={person} />
              ) : (
                <Render
                  kind={kind}
                  content={suggestion || past?.content || content}
                  title={past?.title ?? title}
                  onlyPage={!showDeck ? focusPage : undefined}
                />
              )}
            </div>
          )}
        </div>
        <div className="of-side">
          <div className="of-tabs">
            {scopeButtons.map(([key, label, icon]) => (
              <button
                key={key}
                disabled={pending}
                aria-pressed={tab === key}
                onClick={() => {
                  panel(key)
                  if (key !== 'share') setReviewId(undefined)
                  if (key === 'history' && kind === 'ppt' && !dirty && !suggestion) {
                    setCompare(true)
                    view('preview')
                  }
                }}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>
          {tab === 'writer' && (
            <div className="of-pane">
              {past ? (
                <>
                  <p>当前正在查看历史版本。如需继续改写，请回到最新版。</p>
                  <button onClick={() => chooseVersion(file!.version)}>返回最新版</button>
                  <details>
                    <summary>查看当时的资料</summary>
                    <pre>{past.source || '未附参考资料'}</pre>
                  </details>
                </>
              ) : (
                <>
                  <h3>{instruction ? '按评论改写' : content ? '调整内容' : '起草内容'}</h3>
                  {instruction && (
                    <div className="of-row of-quote">
                      <small>
                        来自{person(instruction.authorId)} · V{instruction.version} 第 {instruction.page} 页
                      </small>
                      <button
                        type="button"
                        className="plain link"
                        disabled={disabled}
                        onClick={() => {
                          setInstruction(undefined)
                          write('')
                        }}
                      >
                        取消引用
                      </button>
                    </div>
                  )}
                  {blocks.length > 0 && (
                    <Picker
                      label="选择改写范围"
                      disabled={disabled || !!instruction}
                      value={section}
                      onChange={(id) => {
                        choose(id)
                        setShowDeck(false)
                      }}
                      choices={[
                        { id: 'all', label: '调整整份' + spec.file },
                        ...blocks.map((_, i) => ({
                          id: String(i),
                          label: '仅' + target(i),
                        })),
                      ]}
                    />
                  )}
                  <textarea
                    aria-label="给 AI 助手的要求"
                    rows={instruction ? 6 : 4}
                    maxLength={1200}
                    disabled={disabled}
                    value={content ? message : brief}
                    placeholder={
                      content ? '写下希望怎么改，例如「保留所有数字，改成管理层汇报的语气」。' : spec.tip
                    }
                    onChange={(e) => (content ? write(e.target.value) : set({ brief: e.target.value }))}
                  />
                  <button
                    className="primary"
                    disabled={disabled || !(content ? message.trim() : brief.trim() || source.trim())}
                    onClick={() => generate(!content)}
                  >
                    <Sparkles />
                    {content ? '预览改写' : '生成草稿'}
                  </button>
                  <small>请核实 AI 生成的事实和数字。应用修改后，保存才会产生新版本。</small>
                  <hr />
                  <h3>参考资料</h3>
                  {material}
                  {brief && content && (
                    <details>
                      <summary>查看起草要求</summary>
                      <pre>{brief}</pre>
                    </details>
                  )}
                </>
              )}
            </div>
          )}
          {tab === 'share' && file && (
            <div className="of-pane">
              {!inReview && !writingReply && (
                <>
                  <div className="of-row">
                    <h3>
                      <Users /> 协作成员
                    </h3>
                    <small>由{person(file.ownerId)}创建</small>
                  </div>
                  <p>
                    {file.editors.length ? file.editors.map(person).join('、') + ' 可编辑' : '仅创建者可见'}
                  </p>
                  {file.ownerId === s.me.id && (
                    <details className="of-access">
                      <summary>管理协作者</summary>
                      <small>
                        所选成员能查看全部版本、参考材料和评论，也能修改和导出。请先确认资料的分享范围。
                      </small>
                      <div>
                        {s.members
                          .filter((m) => m.id !== s.me.id)
                          .map((m) => (
                            <label key={m.id}>
                              <input
                                type="checkbox"
                                disabled={pending}
                                checked={members.includes(m.id)}
                                onChange={(e) =>
                                  invite(
                                    e.target.checked
                                      ? [...members, m.id]
                                      : members.filter((id) => id !== m.id),
                                  )
                                }
                              />
                              {m.name}
                              <small>{m.department}</small>
                            </label>
                          ))}
                      </div>
                      <button
                        disabled={
                          pending ||
                          dirty ||
                          !!suggestion ||
                          [...members].sort().join() === [...file.editors].sort().join()
                        }
                        onClick={updateEditors}
                      >
                        保存协作权限
                      </button>
                    </details>
                  )}
                  <hr />
                </>
              )}
              <h3>
                <MessageSquare /> V{version} 评论{thread?.page ? ' · 第 ' + thread.page + ' 页' : ''}
              </h3>
              {past && !inReview && !writingReply && (
                <small>
                  原评论保留在 V{version}，当前最新版本为 V{file.version}。
                </small>
              )}
              {file.comments
                .filter(
                  (t) =>
                    t.version === version &&
                    (!writingReply || writingReply.id === t.id) &&
                    (!inReview || linkedNote === t.id),
                )
                .sort(
                  (a, b) =>
                    Number(!!linkedNote && b.id === linkedNote) -
                      Number(!!linkedNote && a.id === linkedNote) || b.createdAt - a.createdAt,
                )
                .map((t, i) => (
                  <div className="of-note" key={t.id ?? i} data-current={!!t.id && t.id === linkedNote}>
                    <div className="of-row">
                      <b>
                        {person(t.authorId)}
                        {t.recipientId && ' → ' + person(t.recipientId)}
                      </b>{' '}
                      <small>{fmt(t.createdAt)}</small>
                    </div>
                    {t.page && (
                      <button
                        className="plain link"
                        disabled={pending || dirty || !!suggestion}
                        onClick={() => {
                          setCommentPage(String(t.page))
                          setLinkedNote(t.id)
                          if (inReview) setReviewMode('before')
                          setShowDeck(false)
                          view('preview')
                        }}
                      >
                        第 {t.page} 页 · {pages[t.page - 1]?.detail}
                      </button>
                    )}
                    <p>{t.text}</p>
                    <ThreadActions
                      note={t}
                      me={s.me.id}
                      latest={file.version}
                      person={person}
                      disabled={pending || dirty || !!suggestion || aclChanged}
                      draft={writingReply && writingReply.id === t.id ? writingReply.text : null}
                      setDraft={(value) => {
                        if (value === null || !t.id) {
                          setWritingReply(undefined)
                          return
                        }
                        setWritingReply({ id: t.id, text: value })
                        setLinkedNote(t.id)
                        if (t.page) setCommentPage(String(t.page))
                      }}
                      reviewing={
                        inReview && reviewMode === 'diff' && reviewed?.id === t.replies?.at(-1)?.id
                      }
                      onReply={() => postReply(t)}
                      onReview={() => reviewResponse(t, t.resolution?.replyId ?? t.replies?.at(-1)?.id)}
                      onResolve={() => resolveThread(t)}
                    />
                    {!t.resolution &&
                      !writingReply &&
                      !inReview &&
                      t.authorId !== s.me.id &&
                      !past &&
                      t.page &&
                      (feedbackSection(file.content, file.version, t) != null ? (
                        <button
                          className="of-rewrite"
                          disabled={pending || dirty || !!suggestion}
                          onClick={() => useFeedback(t)}
                        >
                          <Sparkles />
                          按这条意见改写
                        </button>
                      ) : (
                        <small>该页没有标题，请在正文中手动调整。</small>
                      ))}
                  </div>
                ))}
              {!writingReply && !inReview && (
                <>
                  <div className="of-pickers">
                    {pages.length > 0 && (
                      <Picker
                        label="评论位置"
                        value={commentPage}
                        choices={[{ id: 'all', label: '整份文稿' }, ...pages]}
                        disabled={pending || dirty || !!suggestion}
                        onChange={(id) => {
                          setCommentPage(id)
                          setShowDeck(false)
                          setLinkedNote(undefined)
                          view('preview')
                        }}
                      />
                    )}
                    {recipients.length > 0 && (
                      <Picker
                        label="提醒对象"
                        value={recipient}
                        disabled={pending || aclChanged}
                        choices={[
                          { id: 'none', label: '不提醒' },
                          ...recipients.map((m) => ({
                            id: m.id,
                            label: '提醒' + m.name,
                            detail: m.department,
                          })),
                        ]}
                        onChange={setRecipient}
                      />
                    )}
                  </div>
                  <textarea
                    aria-label="版本评论"
                    placeholder={
                      '给 V' +
                      version +
                      (commentPage === 'all' ? '' : ' 第 ' + commentPage + ' 页') +
                      ' 留下修改意见'
                    }
                    value={notes}
                    rows={notes.length > 60 ? 5 : 3}
                    maxLength={1200}
                    disabled={pending}
                    onChange={(e) => reply(e.target.value)}
                  />
                  {recipient !== 'none' && <small>文件成员都能看到评论，仅提醒{person(recipient)}。</small>}
                  <button
                    className={recipient !== 'none' ? 'primary' : undefined}
                    onClick={doComment}
                    disabled={pending || !notes.trim() || dirty || !!suggestion || aclChanged}
                  >
                    {recipient === 'none' ? '发表评论' : '评论并提醒' + person(recipient)}
                  </button>
                  {dirty && <small>请先保存修改。</small>}
                </>
              )}
            </div>
          )}
          {tab === 'history' && file && (
            <div className="of-pane">
              <div className="of-row">
                <h3>版本记录</h3>
                <button className="plain link" disabled={pending} onClick={() => openDoc(file.id, true)}>
                  <RefreshCw />
                  获取最新版
                </button>
              </div>
              <small>
                {canCompare
                  ? '对比所选版本与上一版。点「预览」查看完整演示文稿。'
                  : '选择版本可查看当时的内容，并导出或评论。'}
              </small>
              {file.history.map((v) => (
                <button
                  className="of-history"
                  disabled={pending}
                  key={v.version}
                  aria-pressed={version === v.version}
                  onClick={() => chooseVersion(v.version)}
                >
                  <b>V{v.version}</b>
                  <span>
                    {person(v.authorId)}
                    {file.version === v.version ? ' · 最新' : ''}
                    <small>{fmt(v.createdAt)}</small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {tab !== 'writer' && !file && (
            <div className="of-empty">
              <Files />
              保存文件后即可邀请同事、评论和查看历史版本。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
