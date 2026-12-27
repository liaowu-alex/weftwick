import { ArrowRight, Sparkles } from 'lucide-react'
import './prompt-coach.css'

export type Proposal = {
  previousPrompt: string
  previousId: string
  candidate: string
  focus: string[]
}

export function PromptCoach({
  proposal,
  draft,
  edit,
  run,
  pending,
  existing,
  threshold,
  back,
}: {
  proposal: Proposal
  draft: string
  edit: (s: string) => void
  run: () => void
  pending: boolean
  existing: boolean
  threshold: number
  back: () => void
}) {
  const changed = draft !== proposal.candidate
  return (
    <section className="pc">
      <div className="pc-focus">
        <h3>
          <Sparkles />
          提示词建议
        </h3>
        <div>
          {proposal.focus.map((item, i) => (
            <p key={i}>{item}</p>
          ))}
        </div>
      </div>
      <div className="pc-pair">
        <div>
          <h3>
            上轮交付 <small>{proposal.previousId.slice(0, 8)}</small>
          </h3>
          <p lang="en">{proposal.previousPrompt}</p>
        </div>
        <div>
          <h3>
            本轮草稿 <small>{changed ? '已编辑' : '可编辑'}</small>
            {changed && (
              <button className="plain link" onClick={() => edit(proposal.candidate)}>
                恢复草稿
              </button>
            )}
          </h3>
          <textarea
            value={draft}
            maxLength={1400}
            aria-label="本轮评分提示词"
            onChange={(e) => edit(e.target.value)}
            spellCheck={false}
            disabled={pending}
          />
          <small>{draft.trim().length} / 1400　请保留通用评分标准，不写样本编号、原文或答案。</small>
        </div>
      </div>
      <div className="pc-actions">
        <button onClick={back} disabled={pending}>
          返回评测
        </button>
        <small>
          本机 Qwen3 4B　·　原 12 条询盘　·　阈值 {threshold.toFixed(2)}{' '}
          {existing ? ' · 成功后替换本轮草稿' : ' · 仅保存为个人草稿'}
        </small>
        <button
          className="primary"
          onClick={run}
          disabled={pending || draft.trim().length < 80 || draft.length > 1400}
        >
          采用并重新评测
          <ArrowRight />
        </button>
      </div>
    </section>
  )
}
