import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { addUser, audit, transaction } from './store.mjs'
import { readFlows, mutateFlow } from './flows.mjs'
import { departments } from '../src/process.ts'
import { compareEvaluations, dataset, datasetId, scoringPrompt } from './evaluation.mjs'
import { getInquirySpec } from '../src/inquiry.ts'
import { normalizeMeeting } from './meeting.mjs'
import { officeApi } from './office.mjs'
import { chatApi } from './chat.mjs'

const derive = promisify(scrypt)
const fingerprint = (token) => createHash('sha256').update(token).digest('hex')
const age = 8 * 3600
const success = { ok: true }
const roles = ['admin', 'reviewer', 'member']
const tools = ['orders', 'meeting', 'tickets', 'review', 'brief', 'campaign', 'receipts', 'benchmark']
const allowedEngines = ['local', 'hermes', 'opencode']
const publicUser = ({ id, name, username, role, department }) => ({ id, name, username, role, department })
const publicAgent = ({ id, name, description, engine, tool, approval, enabled, instructions }) => ({
  id,
  name,
  description,
  engine,
  tool,
  approval: Boolean(approval),
  enabled: Boolean(enabled),
  instructions,
})
export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function requireInput(condition, status, message) {
  if (!condition) throw new ApiError(status, message)
}
function field(value, label, max, min = 1) {
  const text = typeof value === 'string' ? value.trim() : ''
  requireInput(
    typeof value === 'string' && text.length >= min && text.length <= max && !text.includes('\0'),
    400,
    label + '需填写 ' + min + ' 至 ' + max + ' 个字符',
  )
  return text
}
const found = (row) => {
  requireInput(row, 404, '未找到相关记录')
  return row
}
const requireAdmin = (user) => requireInput(user.role === 'admin', 403, '此操作需要管理员权限')
const titleFrom = (prompt) => {
  const line = prompt.split(/\r?\n/)[0]
  return Array.from(line).slice(0, 40).join('') + (Array.from(line).length > 40 ? '…' : '')
}

export function createApi(db, { executeLocal, executeRemote, engineStatus, generatePrd, generateTechPlan, generateEvaluation, generateProposal, draftOffice, exportOffice, runHermes, hermesAvailable, env, intranet = false }) {
  const cookie = (token, ttl = age) =>
    (intranet ? '__Host-weftwick=' : 'weftwick=') + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    ttl + (intranet ? '; Secure' : '')
  const cookiePattern = intranet
    ? /(?:^|;\s*)__Host-weftwick=([\da-f]{64})(?:;|$)/
    : /(?:^|;\s*)weftwick=([\da-f]{64})(?:;|$)/
  const office = officeApi(db, { ApiError, draftOffice, exportOffice })
  let drafting = false
  const active = new Set()
  const chat = chatApi(db, { ApiError, runHermes, available: hermesAvailable, active })
  const failures = new Map()
  const engines = () => [{ id: 'local', name: '本地规则', configured: true }, ...(intranet ? [] : engineStatus(env))]
  const configured = (id) =>
    requireInput(
      engines().some((x) => x.id === id && x.configured),
      409,
      '此引擎尚未接入，请联系管理员',
    )
  const getAgent = (wid, id) => found(db.prepare('SELECT * FROM agents WHERE wid=? AND id=?').get(wid, id))
  function runnable(agent) {
    requireInput(agent.enabled, 409, '智能体已停用')
    configured(agent.engine)
  }

  async function login(body, res) {
    const username = field(body.username, '账号', 32).toLowerCase()
    const password = body.password
    requireInput(
      typeof password === 'string' && password.length > 0 && password.length <= 128,
      400,
      '请输入密码',
    )
    const now = Date.now()
    for (const [id, attempt] of failures) if (now >= attempt.reset) failures.delete(id)
    const attempt = failures.get(username) || { count: 0, reset: now + 60000 }
    requireInput(attempt.count < 8, 429, '登录尝试过于频繁，请稍后再试')
    attempt.count++
    failures.set(username, attempt)
    const user = db.prepare('SELECT * FROM users WHERE username=?').get(username)
    const key = await derive(password, user?.salt || '0'.repeat(32), 64)
    requireInput(user && timingSafeEqual(key, Buffer.from(user.hash, 'hex')), 401, '账号或密码有误')
    failures.delete(username)
    const token = randomBytes(32).toString('hex')
    transaction(db, () => {
      db.prepare('DELETE FROM tokens WHERE expires<=?').run(now)
      db.prepare('INSERT INTO tokens VALUES (?,?,?)').run(fingerprint(token), user.id, now + age * 1000)
      audit(db, user, '登录', '账号验证通过')
    })
    res.setHeader('Set-Cookie', cookie(token))
    return success
  }

  function snapshot(user) {
    const wid = user.wid
    const members = db
      .prepare('SELECT id,name,username,role,department FROM users WHERE wid=? ORDER BY rowid')
      .all(wid)
    if (user.role !== 'admin') {
      for (const member of members) if (member.id !== user.id) member.username = ''
    }
    const agents = db.prepare('SELECT * FROM agents WHERE wid=? ORDER BY rowid').all(wid).map(publicAgent)
    if (user.role === 'member') for (const agent of agents) agent.instructions = ''
    const rows = db
      .prepare(
        `SELECT r.id, r.sessionId, r.agentId, r.userId, u.name AS userName, r.title, r.prompt, r.status,
      r.createdAt, r.updatedAt, r.output, r.events, r.sample FROM runs r JOIN users u ON r.wid=u.wid AND r.userId=u.id
      WHERE r.wid=? AND (?!='member' OR r.userId=?) ORDER BY r.createdAt DESC, r.rowid DESC`,
      )
      .all(wid, user.role, user.id)
    return {
      workspace: db.prepare('SELECT id,name FROM workspaces WHERE id=?').get(wid),
      intranet,
      me: publicUser(user),
      members,
      agents,
      engines: engines(),
      ...(user.role==='admin' && { hermesInstalled: hermesAvailable() }),
      ...(user.role!=='member' && { pendingSkills: db.prepare(
        "SELECT count(*) AS total FROM chat_skills WHERE wid=? AND status='pending' AND author<>?"
      ).get(wid,user.id).total }),
      flows: readFlows(db, user),
      runs: rows.map((row) => ({ ...row, events: JSON.parse(row.events), sample: Boolean(row.sample) })),
      logs:
        user.role === 'admin'
          ? db
              .prepare(
                'SELECT id,time,userName,action,detail FROM logs WHERE wid=? ORDER BY time DESC, rowid DESC LIMIT 500',
              )
              .all(wid)
          : [],
    }
  }

  function createMember(user, body) {
    const name = field(body.name, '姓名', 40)
    const username = field(body.username, '账号', 32, 3).toLowerCase()
    const { password, role, department = '运营部' } = body
    requireInput(departments.includes(department), 400, '部门无效')
    requireInput(/^[a-z0-9._-]+$/.test(username), 400, '账号可用英文字母、数字、点、下划线和短横线')
    requireInput(
      typeof password === 'string' && password.trim().length >= 8 && password.length <= 128,
      400,
      '请设置 8 至 128 位密码',
    )
    requireInput(roles.includes(role), 400, '角色无效')
    requireInput(!db.prepare('SELECT 1 FROM users WHERE username=?').get(username), 409, '此账号不可用')
    addUser(db, user.wid, name, username, password, role, department)
    audit(db, user, '新增成员', name + ' · ' + username + ' · ' + role + ' · ' + department)
    return success
  }

  function createAgent(user, body) {
    const name = field(body.name, '智能体名称', 40)
    const description = field(body.description ?? '', '简介', 300, 0)
    const instructions = field(body.instructions ?? '', '指令', 4000, 0)
    const { engine, tool, approval } = body
    requireInput(
      allowedEngines.includes(engine) && tools.includes(tool) && typeof approval === 'boolean',
      400,
      '请检查引擎、工具和审批设置',
    )
    configured(engine)
    requireInput(
      !db.prepare('SELECT 1 FROM agents WHERE wid=? AND name=?').get(user.wid, name),
      409,
      '智能体名称已存在',
    )
    const gate = engine !== 'local' || approval
    db.prepare('INSERT INTO agents VALUES (?,?,?,?,?,?,?,1,?)').run(
      randomUUID(),
      user.wid,
      name,
      description,
      engine,
      tool,
      Number(gate),
      instructions,
    )
    audit(db, user, '创建智能体', name + ' · ' + engine + ' · ' + (gate ? '需审批' : '直接执行'))
    return success
  }

  function manage(user, path, body) {
    requireAdmin(user)
    if (path === '/api/members') return createMember(user, body)
    if (path === '/api/agents') return createAgent(user, body)
    const role = path.match(/^\/api\/members\/([\w-]+)\/role$/)
    if (role) {
      const target = found(
        db
          .prepare('SELECT id, name, role, department FROM users WHERE wid=? AND id=?')
          .get(user.wid, role[1]),
      )
      requireInput(target.id !== user.id, 409, '不能修改自己的角色或部门')
      requireInput(roles.includes(body.role), 400, '角色无效')
      const { department = target.department } = body
      requireInput(departments.includes(department), 400, '部门无效')
      db.prepare('UPDATE users SET role=?,department=? WHERE wid=? AND id=?').run(
        body.role,
        department,
        user.wid,
        target.id,
      )
      audit(
        db,
        user,
        '变更权限',
        target.name +
          ' · ' +
          target.role +
          ' / ' +
          target.department +
          ' → ' +
          body.role +
          ' / ' +
          department,
      )
      return success
    }
    const toggle = path.match(/^\/api\/agents\/([\w-]+)\/toggle$/)
    if (toggle) {
      const agent = getAgent(user.wid, toggle[1])
      db.prepare('UPDATE agents SET enabled=1-enabled WHERE wid=? AND id=?').run(user.wid, agent.id)
      audit(db, user, agent.enabled ? '停用智能体' : '启用智能体', agent.name)
      return success
    }
    throw new ApiError(404, '未找到此操作')
  }

  function submit(user, body) {
    const agent = getAgent(user.wid, field(body.agentId, '智能体编号', 64))
    runnable(agent)
    const prompt = field(body.prompt, '任务内容', 12000)
    const id = randomUUID()
    const sessionId = body.sessionId == null ? randomUUID() : field(body.sessionId, '会话编号', 64)
    if (body.sessionId != null) {
      const last = found(
        db
          .prepare(
            `SELECT status,remoteId FROM runs WHERE wid=? AND userId=? AND agentId=? AND sessionId=?
        ORDER BY createdAt DESC,rowid DESC LIMIT 1`,
          )
          .get(user.wid, user.id, agent.id, sessionId),
      )
      requireInput(last.status === 'success', 409, '仅可接续已成功完成的会话')
      requireInput(agent.engine === 'local' || last.remoteId, 409, '无法核实原有远端会话绑定，请联系管理员')
    }
    const status = agent.approval || agent.engine !== 'local' ? 'pending' : 'running'
    const time = Date.now()
    const events = [
      { time, label: '任务已提交' },
      { time, label: status === 'pending' ? '等待人工审批' : '已进入执行队列' },
    ]
    db.prepare(
      `INSERT INTO runs (id,wid,sessionId,agentId,userId,title,prompt,status,createdAt,updatedAt,events)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      user.wid,
      sessionId,
      agent.id,
      user.id,
      titleFrom(prompt),
      prompt,
      status,
      time,
      time,
      JSON.stringify(events),
    )
    audit(db, user, '提交任务', agent.name + ' · ' + id)
    return { id, status }
  }

  function decide(user, id, body) {
    requireInput(user.role !== 'member', 403, '此操作需要审批权限')
    const run = found(db.prepare('SELECT * FROM runs WHERE wid=? AND id=?').get(user.wid, id))
    requireInput(run.userId !== user.id, 403, '请由其他审批人处理自己的申请')
    requireInput(run.status === 'pending', 409, '此任务已处理')
    const reason = field(body.reason, '审批理由', 500)
    requireInput(typeof body.approve === 'boolean', 400, '请明确审批结果')
    if (body.approve) runnable(getAgent(user.wid, run.agentId))
    const action = body.approve ? '审批通过' : '驳回申请'
    const time = Date.now()
    const events = [...JSON.parse(run.events), { time, label: user.name + ' · ' + action + ' · ' + reason }]
    const status = body.approve ? 'running' : 'rejected'
    const change = db
      .prepare("UPDATE runs SET status=?, updatedAt=?, events=? WHERE id=? AND wid=? AND status='pending'")
      .run(status, time, JSON.stringify(events), id, user.wid)
    requireInput(change.changes === 1, 409, '此任务已处理')
    audit(db, user, action, id + ' · ' + reason)
    return { id, status }
  }

  async function runTask(wid, id, controller) {
    const run = db.prepare("SELECT * FROM runs WHERE wid=? AND id=? AND status='running'").get(wid, id)
    if (!run) return
    const agent = getAgent(wid, run.agentId)
    const events = JSON.parse(run.events)
    const record = (label, status = 'running', output = '', remoteId = null) => {
      if (controller.signal.aborted) return
      const time = Date.now()
      events.push({ time, label })
      transaction(db, () => {
        const change = db
          .prepare(
            "UPDATE runs SET status=?,output=?,remoteId=?,updatedAt=?,events=? WHERE wid=? AND id=? AND status='running'",
          )
          .run(status, output, remoteId, time, JSON.stringify(events), wid, id)
        if (change.changes && status !== 'running')
          audit(
            db,
            { wid, name: '系统' },
            status === 'success' ? '执行完成' : '执行失败',
            agent.name + ' · ' + id,
          )
      })
    }
    try {
      runnable(agent)
      const prior = db
        .prepare(
          `SELECT prompt,output,remoteId FROM runs WHERE wid=? AND userId=? AND sessionId=?
        AND agentId=? AND status='success' ORDER BY createdAt,rowid`,
        )
        .all(wid, run.userId, run.sessionId, agent.id)
      const last = prior.at(-1)
      record(agent.engine === 'local' ? '开始本地处理' : '正在连接远端引擎')
      let result
      if (agent.engine === 'local') {
        result = {
          text: executeLocal({
            tool: agent.tool,
            prompt: run.prompt,
            previousPrompt: last?.prompt,
            previousOutput: last?.output,
            instructions: agent.instructions,
            history: prior.map((x) => x.prompt),
          }),
        }
      } else {
        const prompt = agent.instructions ? agent.instructions + '\n\n' + run.prompt : run.prompt
        result = await executeRemote(
          {
            engine: agent.engine,
            workspaceId: wid,
            userId: run.userId,
            sessionId: run.sessionId,
            remoteId: last?.remoteId,
            prompt,
            signal: controller.signal,
            onProgress: (label) => record(label),
          },
          env,
        )
      }
      requireInput(typeof result?.text === 'string' && result.text.trim(), 422, '引擎没有返回有效结果')
      record('结果已保存', 'success', result.text, result.remoteId)
    } catch (error) {
      const visible =
        error instanceof ApiError || agent.engine === 'local' || /^ENGINE_[A-Z]+$/.test(error?.code)
      record(visible ? error.message : '远端执行失败，请核验引擎状态', 'failed')
    }
  }

  function enqueue(wid, id) {
    const controller = new AbortController()
    active.add(controller)
    setImmediate(async () => {
      try {
        if (!controller.signal.aborted) await runTask(wid, id, controller)
      } catch {
        console.error('Weftwick failed to persist run', id)
      } finally {
        active.delete(controller)
      }
    })
  }

  function currentUser(key) {
    const user = db
      .prepare(
        `SELECT u.id,u.wid,u.name,u.username,u.role,u.department FROM users u JOIN tokens t ON u.id=t.uid
      WHERE t.digest=? AND t.expires>?`,
      )
      .get(key, Date.now())
    requireInput(user, 401, '登录已失效，请重新登录')
    return user
  }

  // All previews use the same model. Never hold a database lock while
  // waiting for it. Revalidate the session before returning any result.
  async function preview(user, key, generate, record) {
    requireInput(!drafting, 429, '本机正在生成另一份文档，请稍后再试')
    drafting = true
    try {
      let draft, failure
      try {
        draft = await generate()
      } catch (error) {
        if (error?.code === 'PRD_INPUT') failure = new ApiError(400, error.message)
        else if (error?.code === 'PRD_UNAVAILABLE') failure = new ApiError(503, error.message)
        else failure = new ApiError(500, '文档生成失败，请稍后重试')
      }
      return transaction(db, () => {
        const current = currentUser(key)
        requireInput(current.id === user.id && current.wid === user.wid, 401, '登录已失效，请重新登录')
        if (failure) throw failure
        record(current, draft)
        return draft
      })
    } finally {
      drafting = false
    }
  }

  function draftMeeting(user, key, { transcript, sourceUrl, meetingId }) {
    let meeting
    try {
      meeting = normalizeMeeting({ transcript, sourceUrl, meetingId })
    } catch (error) {
      if (error?.code === 'MEETING_INPUT') throw new ApiError(400, error.message)
      throw new ApiError(400, '请检查会议内容与来源链接')
    }
    return preview(user, key, () => generatePrd(meeting), (current) => {
      audit(db, current, '生成 PRD 预览', '本地生成，未创建流程单')
    })
  }

  function techFlow(user, id, version) {
    const flow = found(readFlows(db, user).find((item) => item.id === id))
    requireInput(user.department === '技术部', 403, '仅技术部可生成技术方案')
    requireInput(Number.isSafeInteger(version) && version > 0, 400, '请提供有效的流程版本号')
    requireInput(flow.version === version, 409, '流程已更新，请刷新后重试')
    requireInput(flow.kind === 'requirement' && flow.step === 1, 409, '当前流程不在研发拆解阶段')
    requireInput(flow.canAct, 403, '仅当前经办人员可生成技术方案')
    return flow
  }

  function draftTechPlan(user, key, id, version) {
    // The PRD and all handoff notes come from the persisted workflow only.
    const flow = techFlow(user, id, version)
    return preview(user, key, () => generateTechPlan(flow), (current) => {
      techFlow(current, id, version)
      audit(db, current, '生成技术方案预览', id + ' · 版本 ' + version)
    })
  }

  function evaluationFlow(user, id, version) {
    const flow = found(readFlows(db, user).find((item) => item.id === id))
    requireInput(user.department === '算法中心', 403, '仅算法中心可生成评测报告')
    requireInput(Number.isSafeInteger(version) && version > 0, 400, '请提供有效的流程版本号')
    requireInput(flow.version === version, 409, '流程已更新，请刷新后重试')
    requireInput(flow.kind === 'requirement' && flow.step === 2, 409, '当前需求不在算法评测阶段')
    requireInput(flow.canAct, 403, '仅当前经办人员可生成评测报告')
    return flow
  }

  function validReportId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 256 && id === id.trim() && !id.includes('\0')
  }

  function wasReturned(flow) {
    const last = flow.history.at(-1)
    return last?.stage === '业务验收' && last.action === 'return'
  }

  function previousDelivery(user, flow) {
    const row = db.prepare(`SELECT report FROM evaluation_reports
      WHERE wid=? AND flow_id=? AND delivered_version=? AND flow_version=?`)
      .get(user.wid, flow.id, flow.version - 1, flow.version - 2)
    return row ? JSON.parse(row.report) : null
  }

  function draftProposal(user, key, id, version) {
    const flow = evaluationFlow(user, id, version)
    requireInput(wasReturned(flow), 409, '仅业务验收退回后可以起草提示词')
    const prior = previousDelivery(user, flow)
    const spec = getInquirySpec(flow.description)
    const comparable = prior && spec && prior.flowId === id && prior.version === version - 2 &&
      prior.datasetId === datasetId && prior.threshold === spec.threshold &&
      Array.isArray(prior.rows) && prior.rows.length === dataset.length &&
      dataset.every(x => prior.rows.some(y => y.id === x.id && y.text === x.text &&
        y.positive === x.positive && Number.isFinite(y.score)))
    requireInput(comparable, 409, '上轮没有可比的已交付报告，请核对评测集与分派阈值')
    const previousPrompt = scoringPrompt(prior)
    return preview(user, key, async () => {
      const suggestion = await generateProposal(flow, prior)
      const candidate = suggestion?.candidate?.trim?.()
      const focus = suggestion?.focus
      if (!candidate || candidate.length < 80 || candidate.length > 1400 || candidate.includes('\0') ||
          !Array.isArray(focus) || !focus.every(x => typeof x === 'string' && x.trim())) {
        throw Object.assign(Error('提示词建议不完整，请重新生成'), { code: 'PRD_UNAVAILABLE' })
      }
      return { previousPrompt, candidate, focus, previousId: prior.id }
    }, (current) => {
      evaluationFlow(current, id, version)
      audit(db, current, '生成评分提示词预览', id + ' · 版本 ' + version)
    })
  }

  function draftEvaluation(user, key, id, { version, strategy = 'baseline', prompt }) {
    const flow = evaluationFlow(user, id, version)
    const returned = wasReturned(flow)
    requireInput(['baseline', 'intent-v2', 'assisted'].includes(strategy), 400, '未知评测策略')
    requireInput(strategy === 'baseline' || returned, 409, '仅业务验收退回后可以选择改进策略')
    requireInput(strategy === 'assisted' || prompt === undefined, 400, '仅自定义评分策略可提交提示词')
    const options = strategy === 'assisted' ? { prompt: field(prompt, '评分提示词', 1400, 80) } : {}
    return preview(user, key, () => generateEvaluation({ ...flow, strategy, ...options }), (current, report) => {
      evaluationFlow(current, id, version)
      requireInput(report && !Array.isArray(report) && validReportId(report.id), 503, '未取得有效的评测报告')
      requireInput(
        (!Object.hasOwn(report, 'flowId') || report.flowId === id) &&
          (!Object.hasOwn(report, 'version') || report.version === version),
        503,
        '报告与当前需求版本不一致，未保存',
      )
      if (returned && Array.isArray(report.rows)) {
        const prior = previousDelivery(current, flow)
        const diff = prior && compareEvaluations(prior, report)
        if (diff) {
          report.comparison = { ...diff, previousId: prior.id, previousPrompt: scoringPrompt(prior) }
          const ids = (list) => list.join('、') || '无'
          report.note += '\n\n与上次交付比较，已修正 ' + ids(diff.fixed) + '，仍错 ' +
            ids(diff.remaining) + '，新增误判 ' + ids(diff.regressions) + '。'
        } else {
          report.note += '\n\n上轮缺少可比报告，本轮仅展示独立结果。'
        }
      }
      // Only a successful generation can replace this author's current private draft.
      const result = db.prepare(`
        INSERT INTO evaluation_reports (wid,flow_id,flow_version,author_id,report_id,report,generated_at)
        VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(wid,flow_id,flow_version,author_id) DO UPDATE SET
          report_id=excluded.report_id, report=excluded.report, generated_at=excluded.generated_at
        WHERE delivered_version IS NULL
      `).run(current.wid, id, version, current.id, report.id, JSON.stringify(report), Date.now())
      requireInput(result.changes === 1, 409, '此评测已交付，请刷新后重试')
      audit(db, current, '生成评测报告', id + ' · 版本 ' + version)
    })
  }

  function readEvaluation(user, id) {
    const flow = found(readFlows(db, user).find((item) => item.id === id))
    requireInput(flow.kind === 'requirement', 409, '仅产品需求可读取评测报告')
    let row
    if (flow.step === 2) {
      requireInput(user.department === '算法中心' && flow.canAct, 403, '仅评测经办人可查看自己的草稿')
      row = db.prepare(`SELECT report FROM evaluation_reports
        WHERE wid=? AND flow_id=? AND flow_version=? AND author_id=? AND delivered_version IS NULL`)
        .get(user.wid, id, flow.version, user.id)
    } else {
      requireInput(flow.step === 3 || flow.step === 4, 409, '当前流程尚未交付评测报告')
      requireInput(
        user.id === flow.ownerId || user.department === flow.dept || user.department === '算法中心',
        403,
        '仅发起人、发起部门和算法中心可查看已交付评测报告',
      )
      // Acceptance and archival each consume exactly one flow version. A
      // return advances the version again, so a previous delivery never
      // becomes visible when a new round is submitted without a report.
      const delivery = flow.step === 3 ? flow.version : flow.version - 1
      row = db.prepare('SELECT report FROM evaluation_reports WHERE wid=? AND flow_id=? AND delivered_version=?')
        .get(user.wid, id, delivery)
    }
    return { report: row ? JSON.parse(row.report) : null }
  }

  function deliverFlow(user, path, body) {
    if (!Object.hasOwn(body, 'evaluationId')) return mutateFlow(db, user, path, body)
    const id = path.match(/^\/api\/flows\/([\w-]+)\/advance$/)?.[1]
    requireInput(id && body.action === 'advance' && validReportId(body.evaluationId), 400, '请在提交评测时提供有效的报告编号')
    const flow = evaluationFlow(user, id, body.version)
    // The caller wraps both changes in the existing workflow transaction.
    const result = db.prepare(`UPDATE evaluation_reports SET delivered_version=?
      WHERE wid=? AND flow_id=? AND flow_version=? AND author_id=? AND report_id=? AND delivered_version IS NULL`)
      .run(flow.version + 1, user.wid, id, flow.version, user.id, body.evaluationId)
    requireInput(result.changes === 1, 409, '本人的当前版本报告不存在或已更新，请刷新后重试')
    return mutateFlow(db, user, path, body)
  }

  async function handle(req, res, path, body) {
    if (req.method === 'POST' && path === '/api/login') return login(body, res)
    const token = req.headers.cookie?.match(cookiePattern)?.[1]
    const key = fingerprint(token || '')
    const user = currentUser(key)
    if (req.method === 'GET' && path === '/api/state') return snapshot(user)
    const evaluation = path.match(/^\/api\/flows\/([\w-]+)\/evaluation$/)
    if (evaluation && req.method === 'GET') return readEvaluation(user, evaluation[1])
    requireInput(req.method === 'POST', 405, '不支持的请求方法')
    if (path === '/api/chat') return chat(user, body, () => currentUser(key))
    if (path === '/api/office') {
      return office(user, body, {
        currentUser: () => currentUser(key),
        preview: (actor, generate, record) => preview(actor, key, generate, record),
      })
    }
    if (evaluation) return draftEvaluation(user, key, evaluation[1], body)
    const proposal = path.match(/^\/api\/flows\/([\w-]+)\/prompt-proposal$/)
    if (proposal) return draftProposal(user, key, proposal[1], body.version)
    if (path === '/api/meeting-prd') return draftMeeting(user, key, body)
    const plan = path.match(/^\/api\/flows\/([\w-]+)\/tech-plan$/)
    if (plan) return draftTechPlan(user, key, plan[1], body.version)
    if (path === '/api/logout') {
      transaction(db, () => {
        db.prepare('DELETE FROM tokens WHERE digest=?').run(key)
        audit(db, user, '退出登录', '会话已注销')
      })
      res.setHeader('Set-Cookie', cookie('', 0))
      return success
    }
    const decision = path.match(/^\/api\/runs\/([\w-]+)\/decision$/)
    if (path === '/api/runs' || decision) {
      const result = transaction(db, () => (decision ? decide(user, decision[1], body) : submit(user, body)))
      if (result.status === 'running') enqueue(user.wid, result.id)
      return { id: result.id }
    }
    if (path === '/api/flows' || /^\/api\/flows\/[\w-]+\/advance$/.test(path)) {
      try {
        return transaction(db, () => deliverFlow(user, path, body))
      } catch (error) {
        if (
          Number.isInteger(error?.status) &&
          error.status >= 400 &&
          error.status < 500 &&
          typeof error.message === 'string'
        )
          throw new ApiError(error.status, error.message)
        throw error
      }
    }
    return transaction(db, () => manage(user, path, body))
  }

  return {
    handle,
    stop: () => {
      for (const c of active) c.abort()
    },
  }
}
