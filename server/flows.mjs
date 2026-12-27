import { randomUUID } from 'node:crypto'
import { definitions, stages } from '../src/process.ts'
import { normalizeMeeting } from './meeting.mjs'
import { executeLocal } from './local.mjs'
import { audit } from './store.mjs'

const issue = (status, message) => {
  throw Object.assign(new Error(message), { status })
}
const field = (v, n, required = false) => {
  if (typeof v !== 'string' || v.length > n || v.includes('\0') || (required && !v.trim()))
    issue(400, '请检查必填字段与输入长度')
  return v.trim()
}
const save = (db, wid, f) =>
  db.prepare('INSERT INTO flows VALUES (?,?,?,?,?)').run(f.id, wid, f.updatedAt, f.version, JSON.stringify(f))
const restricted = (f) => ['expense', 'staff', 'vendor'].includes(f.kind)
function project(f, user) {
  const steps = stages(f.kind, f.dept),
    current = steps[f.step]
  const admin = user.role === 'admin',
    mine = user.id === f.ownerId
  const involved = steps.some(
    (s, i) => s.dept === user.department && (!restricted(f) || (i > 0 && i < steps.length - 1)),
  )
  if (!admin && !mine && !involved) return null
  const middle = f.step > 0 && f.step < steps.length - 1
  const blockSelf = middle && mine && (restricted(f) || current.name === '预算复核')
  const canAct =
    !!current &&
    !blockSelf &&
    (admin || (current.dept === user.department && (!restricted(f) || middle || mine)))
  return { ...f, canAct }
}
function suggestions(kind, description, meeting) {
  if (kind === 'vendor' || kind === 'staff') return executeLocal({ tool: 'review', prompt: description })
  if (kind === 'incident') return executeLocal({ tool: 'tickets', prompt: description })
  const checklist = {
    requirement: [
      ['验收指标', /指标|率|%|延迟|验收/],
      ['交付日期', /周|日|月|日期|截止/],
      ['使用人群', /用户|客户|运营|销售|业务|团队/],
    ],
    expense: [
      ['票据索引', /票据|发票|凭证/],
      ['项目归属', /项目|费用中心|成本中心/],
    ],
    campaign: [
      ['推广渠道', /渠道|媒体|投放/],
      ['预算上限', /预算|上限/],
      ['转化目标', /转化|留资|成交/],
    ],
    evaluation: [
      ['基线版本', /基线|基准|对照/],
      ['评测数据集', /数据集|样本/],
      ['时延与成本', /时延|成本|延迟/],
    ],
  }
  const text = description + ' ' + (meeting?.summary || '')
  return checklist[kind]
    .map(([label, re]) => label + (re.test(text) ? '　找到相关描述，需核对' : '　建议补充'))
    .join('\n')
}
function make(user, body) {
  const kind = body.kind,
    priority = body.priority || 'P2'
  if (typeof kind !== 'string' || !Object.hasOwn(definitions, kind) || !['P1', 'P2', 'P3'].includes(priority))
    issue(400, '未知流程类型或优先级')
  const amount = kind === 'expense' ? field(body.amount, 14, true) : ''
  if (amount && (!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0))
    issue(400, '报销金额应大于零，最多保留两位小数')
  const title = field(body.title, 90, true),
    description = field(body.description, 6000, true)
  let meeting
  if (body.meeting !== undefined) {
    if (
      kind !== 'requirement' ||
      !body.meeting ||
      typeof body.meeting.transcript !== 'string' ||
      body.meeting.transcript.length > 100000
    )
      issue(400, '请提供 100000 字以内的会议内容')
    try {
      meeting = normalizeMeeting({
        title,
        transcript: body.meeting.transcript,
        meetingId: body.meeting.meetingId ?? '',
        sourceUrl: body.meeting.sourceUrl ?? '',
      })
    } catch (e) {
      issue(400, e.code === 'MEETING_INPUT' ? e.message : '请检查会议内容与来源链接')
    }
  }
  const now = Date.now()
  return {
    id: randomUUID(),
    owner: user.name,
    ownerId: user.id,
    dept: user.department,
    kind,
    priority,
    amount,
    title,
    description,
    meeting,
    ref: field(body.ref ?? '', 100),
    advice: suggestions(kind, description, meeting),
    step: 0,
    version: 1,
    updatedAt: now,
    sample: false,
    history: [
      {
        time: now,
        by: user.name,
        dept: user.department,
        stage: '发起申请',
        action: 'create',
        note: meeting ? '从会议材料建立需求' : '建立流程单',
      },
    ],
  }
}
export function initFlows(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS flows(id TEXT PRIMARY KEY,wid TEXT,updated INTEGER,version INTEGER,data TEXT); CREATE INDEX IF NOT EXISTS flow_ws ON flows(wid,updated DESC)',
  )
  if (db.prepare('SELECT 1 FROM flows WHERE wid=?').get('chengming')) return
  const owner = db.prepare("SELECT * FROM users WHERE wid='chengming' AND username='member'").get()
  if (!owner?.department) return
  const samples = [
    ['requirement', '商品推荐排序优化', '运营希望提高新客点击率，首屏延迟不超过 400 ms。', 2, 'P1'],
    ['campaign', '春季新品渠道投放计划', '核对投放预算，分渠道跟踪转化。', 1, 'P2'],
    ['vendor', '年度渠道合作协议复核', '服务到期自动续约一年。', 1, 'P2'],
    ['evaluation', '客服意图识别模型回归', '新版本与基线在 500 条脱敏样本上比较误判率。', 1, 'P2'],
    ['incident', '海外订单同步延迟', '部分门店订单同步超时，需核对队列积压情况。', 1, 'P1'],
    ['expense', '上海客户拜访差旅报销', '销售项目差旅费用，发票索引 INV-204。', 1, 'P3'],
    ['staff', '新员工入职合同核对', '试用期三个月，需核对到期提醒。', 1, 'P2'],
  ]
  const get = (dept) =>
    db.prepare('SELECT * FROM users WHERE wid=? AND department=? ORDER BY rowid').get('chengming', dept)
  for (const [i, [kind, title, description, step, priority]] of samples.entries()) {
    const by = get(['市场部', '运营部', '市场部', '技术部', '运营部', '市场部', '人力资源部'][i]) || owner
    const f = make(by, {
      kind,
      title,
      description,
      priority,
      ref: 'BMS-' + (1048 - i),
      amount: '1260.00',
      meeting: i
        ? undefined
        : {
            transcript:
              '决定：下月试点新客推荐。\n待办：技术部拆解召回接口。\n待办：算法中心提交离线评测结果。',
          },
    })
    f.sample = true
    f.updatedAt -= i * 2900000 + 60000
    f.history[0].time = f.updatedAt - step * 3600000
    const route = stages(kind, by.department)
    for (let j = 0; j < step; j++) {
      const stage = route[j],
        actor = get(stage.dept) || by
      f.history.push({
        time: f.updatedAt - (step - j - 1) * 3600000,
        by: actor.name,
        dept: stage.dept,
        stage: stage.name,
        action: 'advance',
        note: j === 0 ? '已确认材料与处理范围。' : '召回接口沿用当前协议，待算法组提交候选结果。',
      })
    }
    f.step = step
    f.version = step + 1
    save(db, by.wid, f)
  }
}
export function readFlows(db, user) {
  return db
    .prepare('SELECT data FROM flows WHERE wid=? ORDER BY updated DESC,rowid DESC')
    .all(user.wid)
    .map((r) => project(JSON.parse(r.data), user))
    .filter(Boolean)
}
export function mutateFlow(db, user, path, body) {
  if (path === '/api/flows') {
    const f = make(user, body)
    const handoff = Object.hasOwn(body, 'handoff')
    if (handoff && (f.kind !== 'requirement' || !f.meeting))
      issue(400, '仅带会议纪要的产品需求支持创建时交接')
    save(db, user.wid, f)
    audit(db, user, '新建流程', definitions[f.kind].name + ' · ' + f.id)
    // Reuse the normal authorization, note and version checks. Both writes
    // share the API transaction so a failed advance also rolls back creation.
    if (handoff) {
      return mutateFlow(db, user, '/api/flows/' + f.id + '/advance', {
        version: 1,
        action: 'advance',
        note: body.handoff,
      })
    }
    return { id: f.id }
  }
  const id = /^\/api\/flows\/([a-zA-Z0-9-]+)\/advance$/.exec(path)?.[1]
  if (!id) issue(404, '未找到该操作')
  const row = db.prepare('SELECT data FROM flows WHERE id=? AND wid=?').get(id, user.wid)
  if (!row) issue(404, '未找到流程')
  const f = JSON.parse(row.data),
    p = project(f, user)
  if (!p) issue(404, '未找到流程')
  if (f.version !== body.version) issue(409, '流程已更新，请刷新后重试')
  if (!p.canAct) issue(403, '仅当前负责人可操作，不能自行审批费用或合同')
  const action = body.action,
    note = field(body.note, 3000, true)
  if (!['advance', 'return'].includes(action) || (action === 'return' && f.step === 0))
    issue(400, '不能进行该操作')
  const stage = stages(f.kind, f.dept)[f.step].name
  f.updatedAt = Date.now()
  f.history.push({ time: f.updatedAt, by: user.name, dept: user.department, stage, action, note })
  f.step += action === 'advance' ? 1 : -1
  f.version++
  const r = db
    .prepare('UPDATE flows SET data=?,updated=?,version=? WHERE wid=? AND id=? AND version=?')
    .run(JSON.stringify(f), f.updatedAt, f.version, user.wid, id, body.version)
  if (!r.changes) issue(409, '流程已变更')
  audit(db, user, action === 'advance' ? '交付流程' : '退回流程', stage + ' · ' + id)
  return { id }
}
