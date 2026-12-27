import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, BookOpen, CheckCircle2, LoaderCircle, Sparkles } from 'lucide-react'
import { Panel } from './ui'
import { api } from './data'
import type { Feedback } from './office-feedback'
import './skill-draft.css'

type Draft = { name: string; description: string; instructions: string }

export function SkillDraft({ note, viewerId, disabled }: { note: Feedback; viewerId: string; disabled: boolean }) {
  const [draft, setDraft] = useState<Draft>()
  const [phase, setPhase] = useState<'closed' | 'learning' | 'editing' | 'saving' | 'submitted'>('closed')
  const [issue, setIssue] = useState('')
  const job = useRef(0)
  const { resolution, id } = note
  const reply = note.replies?.find(r => r.id === resolution?.replyId)
  if (!id || !resolution || !reply || (viewerId !== note.authorId && viewerId !== reply.authorId)) return null

  const request = { viewerId, commentId: id }
  const saving = phase === 'saving'
  const ready = draft && draft.name.trim().length >= 2 && draft.description.trim().length >= 4 &&
    draft.instructions.trim().length >= 20
  const close = () => {
    if (saving) return
    job.current++
    setPhase('closed')
  }
  const open = async () => {
    const current = ++job.current
    setIssue('')
    if (draft) return setPhase('editing')
    setPhase('learning')
    try {
      const data = await api<Draft>('chat', { ...request, action:'extract' })
      if (current === job.current) setDraft(data)
    } catch (error) {
      if (current === job.current) setIssue((error as Error).message)
    } finally {
      if (current === job.current) setPhase('editing')
    }
  }
  const submit = async () => {
    if (phase !== 'editing' || !ready) return
    setIssue('')
    setPhase('saving')
    try {
      await api('chat', { ...request, ...draft, action:'propose' })
      setPhase('submitted')
      setDraft(undefined)
    } catch (error) {
      setIssue((error as Error).message)
      setPhase('editing')
    }
  }
  const page = note.page ? '第 ' + note.page + ' 页' : '全文'
  return (
    <>
      <button type="button" className="plain link" disabled={disabled} onClick={open}>
        <BookOpen aria-hidden /> 提炼为技能
      </button>
      {phase !== 'closed' && createPortal(
        <Panel title={phase === 'submitted' ? '已提交审核' : '提炼为技能'}
          sub={'已解决意见 · ' + page + ' · V' + note.version + ' → V' + resolution.version} close={close} wide>
          <form onSubmit={e => { e.preventDefault(); void submit() }} className="sk-draft">
            <div className="fields">
              {phase === 'learning' ? (
                <p className="sk-status" role="status"><LoaderCircle /> Hermes 正在对照原意见和确认稿，提炼通用步骤…</p>
              ) : phase === 'submitted' ? (
                <div className="sk-done" role="status">
                  <CheckCircle2 /><strong>等待另一位审批员或管理员审核</strong>
                  <p>通过后，工作区内其他部门可在 AI 对话中选用。原文件的共享范围保持不变。</p>
                </div>
              ) : draft ? (
                <>
                  <details>
                    <summary>核对原意见与回复 · 仅供起草参考</summary>
                    <p>{note.text}</p><p>{reply.text}</p>
                  </details>
                  <label>技能名称
                    <input required minLength={2} maxLength={40} disabled={saving} value={draft.name}
                      onChange={e => setDraft({ ...draft, name:e.target.value })} />
                  </label>
                  <label>适用场景
                    <input required minLength={4} maxLength={160} disabled={saving} value={draft.description}
                      onChange={e => setDraft({ ...draft, description:e.target.value })} />
                  </label>
                  <label>执行步骤
                    <textarea rows={7} minLength={20} maxLength={2400} required disabled={saving} value={draft.instructions}
                      onChange={e => setDraft({ ...draft, instructions:e.target.value })} />
                  </label>
                  <small>通过后以上三项对整个工作区可见。请删除姓名、客户数据、内部链接和仅适用于本项目的内容。</small>
                </>
              ) : null}
              {issue && <p className="error" role="alert">{issue}</p>}
            </div>
            <div className="sk-controls">
              <button type="button" className="plain" disabled={saving} onClick={close}>关闭</button>
              {draft ? (
                <button type="submit" className="primary" disabled={saving || !ready}>{saving ? '提交中…' : '提交审核'}</button>
              ) : phase !== 'learning' && (
                <>
                  {issue && !issue.includes('已提交') && <button type="button" onClick={open}><Sparkles /> 重新提炼</button>}
                  <a className="sk-library" href="#chat?skills" onClick={close}>查看技能库 <ArrowUpRight /></a>
                </>
              )}
            </div>
          </form>
        </Panel>, document.body)}
    </>
  )
}
