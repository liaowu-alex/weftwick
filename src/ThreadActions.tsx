import { CircleCheck, Columns2, Reply } from 'lucide-react'
import { fmt } from './data'
import type { Feedback } from './office-feedback'
import { SkillDraft } from './SkillDraft'
import './thread-actions.css'

type Props = {
  note: Feedback
  me: string
  latest: number
  person: (id: string) => string
  disabled: boolean
  reviewing: boolean
  draft: string | null
  setDraft: (value: string | null) => void
  onReply: () => void
  onReview: () => void
  onResolve: () => void
}

export function ThreadActions({
  note,
  me,
  latest,
  person,
  disabled,
  reviewing,
  draft,
  setDraft,
  onReply,
  onReview,
  onResolve,
}: Props) {
  if (!note.id || !note.recipientId) return null
  const { replies = [], resolution } = note
  const last = replies.at(-1)
  const target = resolution?.version ?? last?.version
  const canReply = !resolution && note.recipientId === me
  const author = person(note.authorId)
  const current = target === latest

  return (
    <div className="of-thread">
      {replies.length > 0 && (
        <ol aria-label="评论回复">
          {replies.map((reply) => (
            <li key={reply.id}>
              <div className="of-thread-line">
                <Reply aria-hidden />
                <b>{person(reply.authorId)}</b>
                <small>V{reply.version}</small>
                <time dateTime={new Date(reply.createdAt).toISOString()}>{fmt(reply.createdAt)}</time>
              </div>
              <p>{reply.text}</p>
            </li>
          ))}
        </ol>
      )}
      {resolution && (
        <div className="of-thread-line of-thread-done" role="status">
          <CircleCheck aria-hidden />
          <strong>已解决</strong>
          <span>{person(resolution.authorId)} · V{resolution.version}</span>
          <time dateTime={new Date(resolution.createdAt).toISOString()}>{fmt(resolution.createdAt)}</time>
        </div>
      )}
      <div className="of-thread-line">
        {target !== undefined && (!reviewing || resolution) && (
          <button type="button" className="plain link" disabled={disabled} onClick={onReview}>
            <Columns2 aria-hidden />
            {note.version === target ? '核对 V' + target : '对比 V' + note.version + ' 和 V' + target}
          </button>
        )}
        {resolution && <SkillDraft note={note} viewerId={me} disabled={disabled} />}
        {canReply && draft === null && (
          <button type="button" className="plain link" disabled={disabled} onClick={() => setDraft('')}>
            <Reply aria-hidden />
            回复
          </button>
        )}
      </div>
      {canReply && draft !== null && (
        <div className="of-thread-compose">
          <small>回复{author} · 关联最新保存的 V{latest}</small>
          <textarea
            autoFocus
            aria-label={'回复' + author}
            placeholder="说明改了什么，方便对方核对"
            rows={3}
            maxLength={1200}
            disabled={disabled}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="of-thread-line">
            <button type="button" className="plain" disabled={disabled} onClick={() => setDraft(null)}>
              取消
            </button>
            <button type="button" className="primary" disabled={disabled || !draft.trim()} onClick={onReply}>
              回复并提醒{author}
            </button>
          </div>
        </div>
      )}
      {!resolution && last && !current && (
        <small>回复关联 V{last.version}，请先针对最新的 V{latest} 更新回复。</small>
      )}
      {!resolution && current && reviewing && me === note.authorId && (
        <div className="of-thread-confirm">
          <small>核对 V{latest} 后，仅将这条评论标为已解决。</small>
          <button type="button" className="primary" disabled={disabled} onClick={onResolve}>
            <CircleCheck aria-hidden />
            标记为已解决
          </button>
        </div>
      )}
    </div>
  )
}
