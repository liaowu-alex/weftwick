// Offline extraction only. User-provided links are never resolved here.
function invalid(message) {
  throw Object.assign(new Error(message), { code: 'MEETING_INPUT' })
}

function field(value, label, limit) {
  if (value == null) return ''
  if (typeof value !== 'string' || value.length > limit || /[\x00-\x1F\x7F]/u.test(value)) {
    invalid(label + '须为单行文本，最多 ' + limit + ' 字')
  }
  return value.trim()
}

function reference(value) {
  const url = field(value, '会议来源', 2048)
  if (!url) return ''
  const parsed = URL.parse(url)
  if (
    !/^https:\/\/[^/\s]/i.test(url) ||
    !parsed ||
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    /[\s\\]/u.test(url)
  ) {
    invalid('请填写不含账号密码的完整 HTTPS 会议链接，或留空')
  }
  return url
}

function readExport(raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    invalid('会议 JSON 不完整，请重新导出单场会议')
  }
  // Accept only known envelopes. Never include the full export, attendees,
  // recording links or error details in the resulting business document.
  for (let level = 0; level < 6 && data; level++) {
    if (data.ok === false || data.success === false || data.error || Number(data.errcode ?? 0) !== 0) {
      invalid('企业微信导出失败，请核对账号权限后重新导出')
    }
    if (Array.isArray(data.meetings)) {
      if (data.meetings.length !== 1) invalid('请一次只导入一场会议')
      const meeting = data.meetings[0]
      if (meeting?.has_note_permission !== true) invalid('未确认会议纪要查看权限，请使用有权限的账号重新导出')
      if (!Array.isArray(meeting.notes)) invalid('这场会议暂无纪要，请等待生成或提供已授权的转写正文')
      const chunks = []
      const todos = []
      for (const note of meeting.notes) {
        if (typeof note?.note_content === 'string') chunks.push(note.note_content.trim())
        if (typeof note?.todo_content === 'string' && note.todo_content.trim()) {
          chunks.push(note.todo_content.trim())
          todos.push(...note.todo_content.split(/\r?\n/))
        }
      }
      return {
        title: field(meeting.subject, '会议主题', 120),
        meetingId: field(meeting.meeting_id, '会议编号', 128),
        text: chunks.filter(Boolean).join('\n'),
        todos,
      }
    }
    data = data.data ?? data.result ?? data.response
  }
  invalid('请导入企业微信 meeting get 的单场会议 JSON，或粘贴纪要正文')
}

const timing = /^(?:\d+:)?\d\d:\d\d(?:[.,]\d{3})?\s*-->\s*(?:\d+:)?\d\d:\d\d(?:[.,]\d{3})?(?:\s.*)?$/
function cleanText(text) {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((s) => s.trim())
  const vtt = /^WEBVTT(?:\s|$)/.test(lines[0])
  const subtitle = vtt || lines.some((s) => timing.test(s))
  if (!subtitle) return lines.filter(Boolean).join('\n')
  const result = []
  let inCue = false
  let skip = false
  for (const [i, line] of lines.entries()) {
    if (!line) {
      inCue = false
      skip = false
      continue
    }
    if (vtt && /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(line)) skip = true
    if (skip) continue
    if (timing.test(line)) {
      inCue = true
      continue
    }
    if (!inCue || (/^\d+$/.test(line) && timing.test(lines[i + 1]))) continue
    const speech = line
      .replace(/<v\s+([^>]+)>/gi, '$1：')
      .replace(/<\/?(?:v|b|i|u|ruby|rt|c(?:\.[^>\s]+)?|lang(?:\s+[^>]+)?)>/gi, '')
      .replace(/<(?:\d+:)?\d\d:\d\d\.\d{3}>/g, '')
      .trim()
    if (speech) result.push(speech)
  }
  return result.join('\n')
}

const decision = /^(?:会议|最终|一致|本次会议|大家一致)?(?:决定|决策|决议|结论|确定|敲定|达成共识|通过了)/
const action = /^(?:待办(?:事项)?|行动项|后续行动|下一步|任务分工|TODO\b|Action items?\b)/i
const bullet = /^(?:[-*•]\s*|[0-9]+[.、)]\s*)/
const stripMarker = (s) =>
  s
    .replace(/^#{1,6}\s*/, '')
    .replace(bullet, '')
    .replace(/^\[ \]\s*/, '')
    .replace(/\*\*/g, '')
    .trim()

function extract(transcript, todos) {
  const actions = new Set()
  const decisions = new Set()
  let section = ''
  for (const line of transcript.split('\n')) {
    const clean = stripMarker(line)
    if (/^(?:待办(?:事项)?|行动项|后续行动|下一步|任务分工|TODO|Action items?)[:：]?$/i.test(clean)) {
      section = 'action'
      continue
    }
    if (/^(?:会议)?(?:决议|结论|决策|决定)[:：]?$/.test(clean)) {
      section = 'decision'
      continue
    }
    if (/^#/.test(line) || /^[^：:]{1,18}[：:]$/.test(clean)) section = ''
    if (/^(?:[-*]\s*)?\[[xX]\]/.test(line)) continue
    for (const sentence of clean.split(/(?<=[。；;！？])/u)) {
      const s = sentence.trim()
      if (!s || /^(?:待办[：:]\s*)?(?:无|暂无|无待办|无待办事项)[。.]?$/.test(s)) continue
      const body = s.replace(/^[^：:]{1,20}[：:]\s*/, '')
      const decided = decision.test(s) || decision.test(body)
      const todo =
        action.test(s) ||
        action.test(body) ||
        /^(?:由)?[^，。？！：]{1,18}负责(?:完成|提交|整理|跟进|提供|确认|更新|准备|对接|拆解)/.test(s)
      if (decided || (!todo && section === 'decision')) decisions.add(s)
      if (todo || (!decided && (section === 'action' || /^(?:[-*]\s*)?\[ \]/.test(line)))) actions.add(s)
    }
  }
  for (const line of todos) {
    const item = stripMarker(line)
    if (
      item &&
      !/^(?:待办(?:事项)?|行动项|无|暂无)[:：。]?$/.test(item) &&
      !/^(?:[-*]\s*)?\[[xX]\]/.test(line)
    )
      actions.add(item)
  }
  const excerpt = decisions.size ? [...decisions].join('\n') : transcript
  const summary = excerpt.length > 480 ? [...excerpt].slice(0, 479).join('') + '…' : excerpt
  return { actions: [...actions], summary }
}

export function normalizeMeeting(input = {}) {
  const raw = input?.transcript
  if (typeof raw !== 'string' || !raw.trim()) invalid('请粘贴会议纪要或转写正文，单独的会议链接无法导入')
  if (raw.length > 100000 || raw.includes('\0')) invalid('请提供 100000 字以内的纯文本会议材料')
  const sourceUrl = reference(input.sourceUrl)
  const title = field(input.title, '会议标题', 120)
  const meetingId = field(input.meetingId, '会议编号', 128)
  const text = raw.trim()
  const exported = /^(?:\{|\[\s*\{)/.test(text) ? readExport(text) : null
  if (meetingId && exported?.meetingId && meetingId !== exported.meetingId)
    invalid('填写的会议编号与导出内容不一致')
  const transcript = cleanText(exported?.text ?? text)
  const onlyLinks = transcript
    .split('\n')
    .every(
      (line) =>
        /^(?:会议链接[：:]\s*)?(?:<?https?:\/\/\S+>?|\[[^\]]*\]\(https?:\/\/\S+\))$/i.test(line) ||
        line.split(/\s+/).every((part) => /^https?:\/\//i.test(part)),
    )
  if (!transcript || onlyLinks) invalid('未找到会议正文，请提供包含发言或纪要内容的文件')
  return {
    title: exported?.title || title || '会议纪要',
    meetingId: meetingId || exported?.meetingId || '',
    sourceUrl,
    transcript,
    ...extract(transcript, exported?.todos ?? []),
  }
}
