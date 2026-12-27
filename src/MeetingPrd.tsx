import { useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  Upload,
  Download,
  Check,
  FileText,
  Video,
  Sparkles,
  Pencil,
  LoaderCircle,
  ChevronRight,
} from 'lucide-react'
import { Panel } from './ui'
import { Picker } from './Picker'
import { api, type Control } from './data'
import { normalizeMeeting, type MeetingRecord } from '../server/meeting.mjs'
import sample from '../docs/examples/wecom-marketing.json'
import './meeting-prd.css'

type Draft = { title: string; markdown: string; meeting: MeetingRecord; handoff: string; model: string }
type Initial = { priority: string; title: string; description: string }

export function PrdBody({
  markdown,
  cite,
  active,
}: {
  markdown: string
  cite?: (id: number) => void
  active?: number
}) {
  return (
    <div className="prd-doc">
      {markdown.split('\n').map((line, i) => {
        if (line.startsWith('## ')) return <h4 key={i}>{line.slice(3)}</h4>
        const id = Number(line.match(/〔([0-9]+)〕$/)?.[1])
        if (!line.trim()) return null
        const content = line.replace(/^- /, '').replace(/\\([\\\x60*_<>{}\[\]()!#|~])/g, '$1')
        return (
          <p key={i}>
            {id && cite ? (
              <>
                {content.replace(/\s*〔\d+〕$/, '')}{' '}
                <button
                  type="button"
                  aria-label={'查看原文第 ' + id + ' 条'}
                  className={'prd-ref' + (active === id ? ' active' : '')}
                  onClick={() => cite(id)}
                >
                  {id}
                </button>
              </>
            ) : (
              content
            )}
          </p>
        )
      })}
    </div>
  )
}

function download(doc: Draft) {
  const a = document.createElement('a')
  const lines = doc.meeting.transcript
    .split('\n')
    .map((line, i) => '> 〔' + (i + 1) + '〕 ' + line.replace(/[\\\x60*_<>{}\[\]()!#|~]/gu, '\\$&'))
    .join('\n>\n')
  const file = [
    '# ' + doc.title.replace(/[\\\x60*_<>{}\[\]()!#|~]/gu, '\\$&'),
    '产品需求文档 · v0.1 · 待核对' +
      (doc.meeting.meetingId === sample.meetings[0].meeting_id ? ' · 虚构样例' : ''),
    doc.markdown,
    '## 给技术部的交接意见',
    doc.handoff.replace(/[\\\x60*_<>{}\[\]()!#|~]/gu, '\\$&'),
    '## 附录 · 会议原文',
    doc.meeting.title.replace(/[\\\x60*_<>{}\[\]()!#|~]/gu, '\\$&'),
    lines,
  ].join('\n\n')
  a.href = URL.createObjectURL(new Blob([file + '\n'], { type: 'text/markdown;charset=utf-8' }))
  a.download = (doc.title.replace(/[\\/:*?"<>|]/g, '-') || '需求') + '-PRD-v0.1.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function MeetingPrd({
  c,
  close,
  back,
  initial,
}: {
  c: Control
  close: () => void
  back: () => void
  initial: Initial
}) {
  const file = useRef<HTMLInputElement>(null),
    refs = useRef(new Map<number, HTMLParagraphElement>())
  const [raw, setRaw] = useState(''),
    [label, setLabel] = useState(''),
    [sourceUrl, setUrl] = useState(''),
    [meetingId, setId] = useState('')
  const [doc, update] = useState<Draft | null>(null),
    [edit, setEdit] = useState(false),
    [step, setStep] = useState(1)
  const [priority, setPriority] = useState(initial.priority),
    [reference, setRef] = useState(''),
    [error, setError] = useState(''),
    [busy, wait] = useState(false),
    [focus, select] = useState(0)
  const [discard, setDiscard] = useState(false)
  const input = { transcript: raw, meetingId, sourceUrl }
  const me = c.s.me
  function change(value: string, name = '') {
    setLabel(name)
    setRaw(value)
    setId('')
    setUrl('')
    setError('')
    update(null)
    select(0)
    setDiscard(false)
  }
  let preview: MeetingRecord | undefined,
    issue = ''
  if (raw.trim())
    try {
      preview = normalizeMeeting(input)
    } catch (err) {
      issue = (err as Error).message
    }
  const example = preview?.meetingId === sample.meetings[0].meeting_id
  const begin = async (manual = false) => {
    if (!preview || busy) return
    setError('')
    wait(true)
    setDiscard(false)
    try {
      const answer: Draft = manual
        ? {
            title: initial.title || preview.title,
            markdown: initial.description,
            meeting: preview,
            handoff: '请技术部确认实现方案、接口依赖和预计排期。',
            model: '',
          }
        : await api<Draft>('meeting-prd', input)
      update(answer)
      setEdit(manual)
      setStep(2)
      select(0)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const send = async () => {
    if (busy || !doc || step !== 3) return
    setError('')
    wait(true)
    try {
      const { id } = await c.mutate(
        'flows',
        {
          title: doc.title.trim(),
          kind: 'requirement',
          description: doc.markdown.trim(),
          meeting: input,
          priority,
          ref: reference.trim(),
          handoff: doc.handoff.trim(),
        },
        '已交给技术部 · 研发拆解',
      )
      c.open({ type: 'flow', id })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function cite(id: number) {
    const row = refs.current.get(id)
    if (!row) {
      setError('此编号没有对应的原文，请编辑正文修正引用。')
      return
    }
    select(id)
    setError('')
    row.scrollIntoView({ block: 'nearest' })
  }
  const canReview =
    !!doc?.title.trim() && !!doc.markdown.trim() && doc.title.length <= 90 && doc.markdown.length <= 6000
  function leave() {
    if (busy) return
    if (doc) {
      setDiscard(true)
      return
    }
    close()
  }
  return (
    <Panel
      title="从企微会议提出需求"
      sub={me.department + ' · ' + me.name + '　/　产品需求'}
      close={leave}
      wide
    >
      <div className={'prd-wizard prd-step' + step}>
        <div className="prd-steps">
          {['导入纪要', '核对产品需求文档', '交给技术部'].map((text, i) => (
            <span key={text} className={step === i + 1 ? 'active' : step > i + 1 ? 'past' : ''}>
              <b>{step > i + 1 ? <Check /> : i + 1}</b>
              {text}
              {i < 2 && <ChevronRight />}
            </span>
          ))}
          <small>
            {busy && step === 1 ? '本机起草中' : step === 1 ? '文件导入 · 未连接企业微信' : '草稿 · 尚未交接'}
          </small>
        </div>
        {step === 1 ? (
          <div className="prd-import">
            <div className="prd-tools">
              <strong>企业微信会议纪要</strong>
              <button
                className="plain link"
                disabled={busy}
                onClick={() => change(JSON.stringify(sample), 'wecom-marketing.json')}
              >
                使用虚构样例
              </button>
              <input
                type="file"
                ref={file}
                hidden
                accept=".json,.txt,.md,.srt,.vtt"
                disabled={busy}
                onChange={async (e) => {
                  const f = e.currentTarget.files?.[0]
                  e.currentTarget.value = ''
                  if (!f) return
                  wait(true)
                  try {
                    if (!/\.(txt|md|srt|vtt|json)$/i.test(f.name) || f.size > 409600)
                      throw Error('请选择 400 KiB 以内的 TXT、MD、SRT、VTT 或 JSON 文件。')
                    const data = await f.text()
                    if (!data.trim() || /[\u0000\uFFFD]/.test(data))
                      throw Error('请使用含正文的 UTF-8 文件。')
                    change(data, f.name)
                  } catch (e) {
                    change('')
                    setError((e as Error).message)
                  } finally {
                    wait(false)
                  }
                }}
              />
              <button onClick={() => file.current?.click()} disabled={busy}>
                <Upload />
                导入文件
              </button>
            </div>
            {label && preview ? (
              <>
                <div className="prd-file">
                  <FileText />
                  <div>
                    <b>{preview.title}</b>
                    <small>
                      {label}　{preview.meetingId}　{preview.transcript.split('\n').length} 条记录
                    </small>
                  </div>
                  <button className="plain link" disabled={busy} onClick={() => change('')}>
                    移除
                  </button>
                </div>
                <div className="prd-notes">{preview.transcript}</div>
              </>
            ) : (
              <textarea
                aria-label="会议材料"
                disabled={busy}
                value={raw}
                maxLength={100000}
                rows={9}
                onChange={(e) => {
                  setRaw(e.target.value)
                  setLabel('')
                  setError('')
                  update(null)
                }}
                placeholder="在此粘贴会议纪要，或选择上方「导入文件」。支持单场企微会议 JSON、TXT、Markdown、SRT 和 VTT。"
              />
            )}
            <details>
              <summary>补充会议编号、原文链接（可选）</summary>
              <div className="prd-pair">
                <input
                  aria-label="会议编号"
                  maxLength={128}
                  placeholder="会议 ID"
                  value={meetingId}
                  disabled={busy}
                  onChange={(e) => {
                    setId(e.target.value)
                    update(null)
                  }}
                />
                <input
                  aria-label="会议链接"
                  type="url"
                  maxLength={2048}
                  placeholder="https://"
                  value={sourceUrl}
                  disabled={busy}
                  onChange={(e) => {
                    setUrl(e.target.value)
                    update(null)
                  }}
                />
              </div>
            </details>
            <div className="prd-tip" role="status">
              <Sparkles />
              <div>
                <b>{busy ? '正在提炼需求、整理验收条件并关联原文…' : '需求智能体 · 本机 Qwen3 4B'}</b>
                <p>
                  {busy
                    ? '请保留此窗口，生成后可逐条对照原文。'
                    : '只使用已获授权的纪要。生成草稿不会创建流程单或通知任何人。'}
                </p>
              </div>
            </div>
          </div>
        ) : doc && step === 2 ? (
          <div className="prd-split">
            <div className="prd-source">
              <div className="prd-bar">
                <Video />
                <b>企微纪要原文</b>
                <small>{example ? '虚构样例' : doc.meeting.meetingId}</small>
              </div>
              <div className="prd-scroll">
                <strong>{doc.meeting.title}</strong>
                {doc.meeting.transcript.split('\n').map((line, i) => (
                  <p
                    ref={(node) => {
                      if (node) refs.current.set(i + 1, node)
                      else refs.current.delete(i + 1)
                    }}
                    className={focus === i + 1 ? 'active' : ''}
                    key={i}
                  >
                    <span>{i + 1}</span>
                    {line}
                  </p>
                ))}
              </div>
            </div>
            <div className="prd-draft">
              <div className="prd-bar">
                <Sparkles />
                <b>{doc.model ? '智能体起草' : '手动起草'} · PRD v0.1</b>
                <button className="plain link" onClick={() => setEdit(!edit)}>
                  {edit ? (
                    <>
                      <Check />
                      完成编辑
                    </>
                  ) : (
                    <>
                      <Pencil />
                      编辑文档
                    </>
                  )}
                </button>
              </div>
              <div className="prd-scroll">
                {edit ? (
                  <div className="prd-edit">
                    <label>
                      需求标题
                      <input
                        value={doc.title}
                        maxLength={90}
                        onChange={(e) => update({ ...doc, title: e.target.value })}
                      />
                    </label>
                    <label>
                      正文 · Markdown
                      <textarea
                        rows={15}
                        value={doc.markdown}
                        maxLength={6000}
                        onChange={(e) => update({ ...doc, markdown: e.target.value })}
                      />
                    </label>
                    <small>{doc.markdown.length} / 6000　保留句末的〔编号〕即可核对来源。</small>
                  </div>
                ) : (
                  <>
                    <h3>{doc.title}</h3>
                    <PrdBody markdown={doc.markdown} cite={cite} active={focus} />
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          doc && (
            <div className="prd-check">
              <div className="prd-route">
                <b>
                  {me.department} · {me.name}
                </b>
                <ArrowRight />
                <b>技术部 · 研发拆解</b>
              </div>
              <h3>{doc.title}</h3>
              <p>
                {example && '这份纪要是虚构样例。'}
                确认后将新建一张需求单，进入技术部的「待我处理」。流程参与部门和管理员可查看纪要、文档与交接意见。不会发送企微消息。
              </p>
              <div className="prd-pair">
                <div>
                  优先级
                  <Picker
                    label="优先级"
                    value={priority}
                    choices={['P1', 'P2', 'P3'].map((id, i) => ({
                      id,
                      label: id + ' · ' + ['紧急', '常规', '低优先级'][i],
                    }))}
                    onChange={setPriority}
                  />
                </div>
                <label>
                  关联业务单号（可选）
                  <input
                    maxLength={100}
                    value={reference}
                    onChange={(e) => setRef(e.target.value)}
                    placeholder="例如 BMS-2048"
                  />
                </label>
              </div>
              <label>
                交接意见
                <textarea
                  value={doc.handoff}
                  maxLength={3000}
                  rows={3}
                  onChange={(e) => update({ ...doc, handoff: e.target.value })}
                />
              </label>
              <details>
                <summary>核对即将交付的 PRD 与会议原文</summary>
                <PrdBody markdown={doc.markdown} />
                <div className="prd-notes">{doc.meeting.transcript}</div>
              </details>
            </div>
          )
        )}
        {(error || issue) && (
          <p role="alert" className="prd-error">
            {error || issue}
          </p>
        )}
        <footer key={step} className="prd-footer">
          {discard ? (
            <>
              <span>当前草稿未保存，确认关闭？</span>
              <button onClick={() => setDiscard(false)}>继续核对</button>
              <button onClick={close}>放弃草稿</button>
            </>
          ) : step === 1 ? (
            <>
              <button className="plain" onClick={back} disabled={busy}>
                返回普通表单
              </button>
              {doc ? (
                <button
                  className="primary"
                  onClick={() => {
                    setEdit(!doc.markdown.trim())
                    setStep(2)
                  }}
                >
                  继续核对已有草稿
                  <ArrowRight />
                </button>
              ) : (
                <>
                  <button onClick={() => begin(true)} disabled={busy || !preview}>
                    手动撰写
                  </button>
                  <button className="primary" onClick={() => begin()} disabled={busy || !preview}>
                    {busy ? (
                      <>
                        <LoaderCircle className="prd-spin" />
                        正在起草
                      </>
                    ) : (
                      <>
                        <Sparkles />
                        生成产品需求文档
                      </>
                    )}
                  </button>
                </>
              )}
            </>
          ) : (
            doc && (
              <>
                <button
                  className="plain"
                  disabled={busy}
                  onClick={() => {
                    setError('')
                    setEdit(false)
                    setStep(step - 1)
                  }}
                >
                  <ArrowLeft />
                  {step === 2 ? '返回纪要' : '返回核对'}
                </button>
                {step === 2 && doc.model && <small>本机 Qwen3 4B · 点击文中编号核对原句</small>}
                <button disabled={busy || !canReview} onClick={() => download(doc)}>
                  <Download />
                  下载 Markdown
                </button>
                {step === 2 ? (
                  <button
                    className="primary"
                    disabled={!canReview}
                    onClick={() => {
                      setError('')
                      setStep(3)
                    }}
                  >
                    核对交接信息
                    <ArrowRight />
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={busy || !canReview || !doc.handoff.trim() || doc.handoff.length > 3000}
                    onClick={send}
                  >
                    确认并交给技术部
                    <ArrowRight />
                  </button>
                )}
              </>
            )
          )}
        </footer>
      </div>
    </Panel>
  )
}
