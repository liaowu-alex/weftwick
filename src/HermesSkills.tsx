import { useState } from 'react'
import { ArrowLeft, BookOpen, Check, ChevronRight, CornerUpLeft, MessageSquarePlus } from 'lucide-react'
import { type Control, type User, fmt } from './data'
import { Panel } from './ui'

const labels = { approved: '已发布', pending: '待审核', rejected: '已退回', retired: '已停用' }
type Status = keyof typeof labels
type Decision = 'approve' | 'reject' | 'retire'
export type Skill = {
  id: string
  name: string
  description: string
  instructions: string
  version: number
  status: Status
  authorName: string
  department: string
  createdAt: number
  mine: boolean
  reviewerName?: string
  reason?: string
  reviewedAt?: number
}

type LibraryProps = {
  mutate: Control['mutate']
  skills: Skill[]
  user: User
  current?: string
  apply: (id: string) => void
  close: () => void
  reload: () => Promise<void>
  problem?: string
}

export function HermesSkills({ skills, user, current, apply, close, reload, problem, mutate }: LibraryProps) {
  const [id, select] = useState(current)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retiring, retire] = useState(false)
  const skill = skills.find((item) => item.id === id)
  const reviewer = user.role === 'admin' || user.role === 'reviewer'
  const canReview = reviewer && skill?.status === 'pending' && !skill.mine
  const available = skill?.status === 'approved'
  const canRetire = reviewer && available && !skill.mine
  const groups: Status[] = reviewer ? ['pending', 'approved', 'rejected', 'retired'] : ['approved', 'pending', 'rejected', 'retired']

  function pick(value?: string) {
    select(value)
    setReason('')
    setError('')
    retire(false)
  }
  async function decide(decision: Decision) {
    if (!skill || busy || !reason.trim()) return
    setBusy(true)
    setError('')
    try {
      await mutate('chat', { action: 'review', viewerId: user.id, id: skill.id, decision, reason: reason.trim() })
      await reload()
      setReason('')
      retire(false)
    } catch (e) {
      setError((e as Error).message)
      await reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title="技能库" wide close={() => !busy && close()} sub="审核通过后，工作区内的同事可在新对话中选用。">
      <div className="fields hc-library">
        {(problem || error) && (
          <div className="hc-problem" role="alert">
            {problem || error}
            {problem && <button className="plain link" onClick={() => void reload()}>重新加载</button>}
          </div>
        )}
        {!skill ? (
          <>
            {!skills.length && !problem && <p>暂无技能。可以在「AI 办公」里把已解决的修改意见整理为技能并提交审核。</p>}
            {groups.map((status) => {
              const items = skills.filter((item) => item.status === status)
              return items.length ? (
                <section key={status} className="hc-group">
                  <h3>{labels[status]} <small>{items.length}</small></h3>
                  {items.map((item) => (
                    <button key={item.id} onClick={() => pick(item.id)} className="plain hc-skill">
                      <BookOpen aria-hidden />
                      <span>
                        <strong>{item.name}</strong> <small>V{item.version}</small>
                        <span>{item.description}</span>
                        <small>{item.department} · {item.authorName} · {fmt(item.createdAt)}</small>
                      </span>
                      <ChevronRight aria-hidden />
                    </button>
                  ))}
                </section>
              ) : null
            })}
          </>
        ) : (
          <>
            <div className="inline">
              <button className="plain link" disabled={busy} onClick={() => pick()}><ArrowLeft />全部技能</button>
              <span className={'hc-status end hc-' + skill.status}>{labels[skill.status]}</span>
            </div>
            <section className="hc-description">
              <h3>{skill.name} <small>V{skill.version}</small></h3>
              <small>{skill.department} · {skill.authorName} 提交于 {fmt(skill.createdAt)}</small>
              <p>{skill.description}</p>
            </section>
            <section>
              <h3>执行说明</h3>
              <pre>{skill.instructions}</pre>
            </section>
            {skill.reason && (
              <section>
                <h3>{skill.status === 'retired' ? '停用原因' : '审核意见'}</h3>
                <p className="hc-reason">{skill.reason}</p>
                <small>{skill.reviewerName} {skill.reviewedAt && ' · ' + fmt(skill.reviewedAt)}</small>
              </section>
            )}
            {skill.status === 'pending' && !canReview && <small>等待其他审批员或管理员审核，当前不可使用。</small>}
            {(canReview || (retiring && canRetire)) && (
              <label>{retiring ? '停用原因' : '审核意见'}
                <textarea value={reason} maxLength={300} rows={3} disabled={busy}
                  placeholder={retiring ? '停用后，其他部门也无法继续调用此技能。' : '核对可复用的步骤及敏感信息，填写通过或退回的理由。'}
                  onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
          </>
        )}
      </div>
      {skill && (canReview || available) && (
        <div className="form-actions hc-library-actions">
          {canReview ? (
            <>
              <button disabled={!reason.trim() || busy} onClick={() => decide('reject')}><CornerUpLeft />退回</button>
              <button className="primary" disabled={!reason.trim() || busy} onClick={() => decide('approve')}><Check />通过并发布</button>
            </>
          ) : retiring && canRetire ? (
            <>
              <button disabled={busy} onClick={() => pick(skill.id)}>取消</button>
              <button disabled={!reason.trim() || busy} className="danger" onClick={() => decide('retire')}>确认停用</button>
            </>
          ) : (
            <>
              {canRetire && <button className="plain" disabled={busy} onClick={() => retire(true)}>停用技能</button>}
              <button className="primary" disabled={busy} onClick={() => apply(skill.id)}><MessageSquarePlus />在新对话中使用</button>
            </>
          )}
        </div>
      )}
    </Panel>
  )
}
