import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const schema = `
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, wid TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('admin','reviewer','member')),
  salt TEXT NOT NULL, hash TEXT NOT NULL, department TEXT NOT NULL DEFAULT '运营部', UNIQUE(wid,id)
);
CREATE TABLE IF NOT EXISTS tokens (
  digest TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, wid TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
  description TEXT NOT NULL, engine TEXT NOT NULL, tool TEXT NOT NULL,
  approval INTEGER NOT NULL, enabled INTEGER NOT NULL, instructions TEXT NOT NULL,
  UNIQUE(wid,id), UNIQUE(wid,name)
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, wid TEXT NOT NULL, sessionId TEXT NOT NULL, agentId TEXT NOT NULL, userId TEXT NOT NULL,
  title TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL,
  output TEXT NOT NULL DEFAULT '', events TEXT NOT NULL, sample INTEGER NOT NULL DEFAULT 0, remoteId TEXT,
  FOREIGN KEY(wid,userId) REFERENCES users(wid,id), FOREIGN KEY(wid,agentId) REFERENCES agents(wid,id)
);
CREATE INDEX IF NOT EXISTS workspace_runs ON runs(wid,createdAt DESC);
CREATE INDEX IF NOT EXISTS thread_runs ON runs(wid,userId,sessionId,createdAt DESC);
CREATE UNIQUE INDEX IF NOT EXISTS one_in_flight ON runs(wid,sessionId) WHERE status IN ('pending','running');
CREATE TABLE IF NOT EXISTS logs (
  id TEXT PRIMARY KEY, wid TEXT NOT NULL REFERENCES workspaces(id), time INTEGER NOT NULL,
  userName TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workspace_logs ON logs(wid,time DESC);
`

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function audit(db, who, action, detail, time = Date.now()) {
  db.prepare('INSERT INTO logs VALUES (?,?,?,?,?,?)').run(
    randomUUID(),
    who.wid,
    time,
    who.name,
    action,
    detail,
  )
}

export function addUser(db, wid, name, username, password, role, department) {
  const id = randomUUID()
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  db.prepare(
    'INSERT INTO users (id,wid,name,username,role,salt,hash,department) VALUES (?,?,?,?,?,?,?,?)',
  ).run(id, wid, name, username, role, salt, hash, department)
  return { id, name, wid }
}

const agents = [
  [
    'orders',
    '订单对账助手',
    '核对订单应收与实收金额，列出差异单号。',
    0,
    '核对应收和实收，每笔差异都保留订单编号。',
  ],
  ['meeting', '会议纪要助手', '整理会议记录，提炼决议、责任人和待办。', 0, '从原文提取会议结论与后续行动。'],
  ['tickets', '工单分诊助手', '识别工单类别和紧急程度，建议分派方向。', 0, '逐条识别问题和处理优先级。'],
  [
    'review',
    '合同初审助手',
    '检查合同条款中的常见风险，供法务复核。',
    1,
    '仅提示风险与需确认的原文，交由法务复核。',
  ],
  ['brief', '需求梳理助手', '将零散业务描述拆成目标、验收条件和待确认问题。', 0, '梳理需求。'],
  ['campaign', '投放分析助手', '逐渠道计算点击率、转化率和广告支出回报。', 0, '分析投放数据。'],
  ['benchmark', '模型评测助手', '对比基线与候选版本的通过率、P95 时延和千次成本。', 0, '计算评测差异。'],
  ['receipts', '报销核验助手', '按票号查重，汇总费用并标出需复核的重复记录。', 0, '识别重复票据。'],
]

const samples = {
  orders: [
    '华东区渠道订单核对',
    '季度促销回款差异检查',
    '直营门店日结核对',
    '供应链采购账单复核',
    '经销商回款对账',
  ],
  meeting: [
    '增长策略周会纪要',
    '产品发布会任务拆解',
    '供应链例会行动项',
    '客户成功组复盘纪要',
    '研发迭代计划梳理',
  ],
  tickets: [
    '海外售后工单分流',
    '大客户工单优先级识别',
    '待处理退款请求分类',
    '企业接口反馈分诊',
    '物流异常工单归类',
  ],
  review: [
    '渠道合作补充协议初审',
    '年度采购框架合同审阅',
    '软件服务续约条款核查',
    '供应商保密协议初审',
    '经销协议付款周期复核',
  ],
}

function example(tool, index) {
  const ref = 'SO-' + (83001 + index * 2)
  switch (tool) {
    case 'orders':
      return [
        ref + ',980,950\nSO-' + (83002 + index * 2) + ',120,120',
        '核对 2 笔，差异 1 笔。\n' + ref + ' 应收 980.00，实收 950.00，相差 30.00。',
      ]
    case 'meeting':
      return [
        '会议决定先向 3 家客户开放试用。\n待办：林溪周三前收集使用反馈。\n待办：吴越周五提交复盘。',
        '决议：首批试用覆盖 3 家客户。\n行动项\n1. 林溪 · 周三前收集使用反馈\n2. 吴越 · 周五提交复盘',
      ]
    case 'tickets':
      return [
        '客户无法登录工作区，影响所有成员。\n已付款，申请开具发票。',
        '高优先级 · 登录故障，建议转技术支持。\n常规 · 开票申请，建议转财务。',
      ]
    case 'review':
      return [
        '乙方应在甲方验收后交付。到期自动续约一年。任何一方提前 30 日书面通知可终止续约。',
        '需确认自动续约和终止通知的时间节点。\n建议在签署前补充验收标准和交付期限，由法务复核。',
      ]
  }
}

// Training data is marked on every run. It never enters an engine.
function seedHistory(db, people) {
  const add = db.prepare(
    'INSERT INTO runs (id,wid,sessionId,agentId,userId,title,prompt,status,createdAt,updatedAt,output,events,sample) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)',
  )
  const day = 86400000
  const now = Date.now()
  const today = new Date(now).setHours(0, 0, 0, 0)
  const counts = [18, 24, 28, 20, 27, 16, 19, 15, 26, 23, 19, 22, 12, 17]
  const tooling = [
    'review',
    'orders',
    'meeting',
    'tickets',
    'orders',
    'meeting',
    'review',
    'orders',
    'orders',
    'tickets',
    'meeting',
    'orders',
    'review',
    'meeting',
    'orders',
    'tickets',
    'orders',
    'meeting',
    'orders',
    'tickets',
    'meeting',
    'orders',
  ]
  let n = 0
  for (const [daysAgo, count] of counts.entries()) {
    const end = daysAgo
      ? today - daysAgo * day + 18.8 * 3600000
      : now - Math.min(140000, (now - today) * 0.03)
    const step = Math.floor(Math.min(end - today + daysAgo * day, 10 * 3600000) / count)
    for (let i = 0; i < count; i++, n++) {
      const tool = tooling[n % tooling.length]
      const time = Math.floor(end - i * step)
      const person = people[2 + ((n * 3 + daysAgo) % (people.length - 2))]
      const title = samples[tool][(n + daysAgo) % samples[tool].length]
      let [prompt, output] = example(tool, n)
      let status = 'success'
      const events = [{ time, label: '任务已提交' }]
      if (tool === 'review') {
        events.push({ time: time + 10, label: '等待人工审批' })
        if (n < 15) status = 'pending'
        else if (n % 8 === 0) {
          status = 'rejected'
          events.push({ time: time + 43000, label: '许然驳回 · 缺少签署方信息' })
        } else events.push({ time: time + 52000, label: '许然通过 · 已核验范围' })
      }
      if (status === 'success') {
        events.push({ time: events.at(-1).time + 20, label: '开始本地处理' })
        if (n % 19 === 6) {
          status = 'failed'
          prompt = '未提供有效内容'
          events.push({ time: events.at(-1).time + 250, label: '输入缺少有效信息，请补充后重试' })
        } else events.push({ time: events.at(-1).time + 490 + ((n * 71) % 3500), label: '结果已保存' })
      }
      const id = randomUUID()
      add.run(
        id,
        person.wid,
        randomUUID(),
        tool,
        person.id,
        title,
        prompt,
        status,
        time,
        events.at(-1).time,
        status === 'success' ? output : '',
        JSON.stringify(events),
      )
      if (n < 16) audit(db, person, '提交任务', '样例 · ' + title, time)
    }
  }
}

const staff = [
  ['林远', 'admin', 'admin', '企业中台'],
  ['许然', 'reviewer', 'reviewer', '技术部'],
  ['林溪', 'member', 'member', '市场部'],
  ['陈嘉宁', 'legal', 'member', '法务部', 'jianing'],
  ['顾予安', 'algorithm', 'member', '算法中心', 'yuan'],
  ['周昕', 'finance', 'member', '财务部', 'zhouxin'],
  ['吴越', 'dev', 'member', '技术部', 'wuyue'],
  ['苏禾', 'hr', 'member', '人力资源部', 'suhe'],
  ['程亦帆', 'ops', 'member', '运营部', 'yifan'],
]

// Give only the original, inaccessible sample profiles local credentials.
// Preserve IDs, approvals, old sign-ins, and every user created through the UI.
function migrateDepartments(db, accounts) {
  if (
    db
      .prepare('PRAGMA table_info(users)')
      .all()
      .some((c) => c.name === 'department')
  )
    return
  db.exec("ALTER TABLE users ADD COLUMN department TEXT NOT NULL DEFAULT '运营部'")
  const lines = []
  for (const [name, username, , department, legacy] of staff) {
    const person = db
      .prepare("SELECT * FROM users WHERE wid='chengming' AND username=? AND name=?")
      .get(legacy || username, name)
    if (!person) continue
    db.prepare('UPDATE users SET department=? WHERE id=?').run(department, person.id)
    if (!legacy || person.role !== 'member') continue
    const taken = db.prepare('SELECT 1 FROM users WHERE username=?').get(username)
    const account = taken ? legacy : username
    const password = randomBytes(15).toString('base64url')
    const salt = randomBytes(16).toString('hex')
    const hash = scryptSync(password, salt, 64).toString('hex')
    db.prepare('UPDATE users SET username=?,salt=?,hash=? WHERE id=?').run(account, salt, hash, person.id)
    lines.push([account, password, name, person.role, '澄明科技', department].join('\t'))
  }
  db.prepare("UPDATE users SET department='企业中台' WHERE wid='other' AND username='other'").run()
  if (!lines.length) return
  const previous = existsSync(accounts)
    ? readFileSync(accounts, 'utf8').trimEnd().split('\n').filter(Boolean)
    : []
  const updated = previous.map((row) => {
    const cols = row.split('\t')
    if (cols.length !== 5) return row
    const user = db.prepare('SELECT department FROM users WHERE username=?').get(cols[0])
    return [...cols, user?.department || ''].join('\t')
  })
  const temp = accounts + '.' + randomUUID()
  writeFileSync(temp, [...updated, ...lines].join('\n') + '\n', { mode: 0o600, flag: 'wx' })
  renameSync(temp, accounts)
}

function seed(db, accounts) {
  const lines = []
  for (const [wid, workspace] of [
    ['chengming', '澄明科技'],
    ['other', '青岚实验室'],
  ]) {
    const primary = wid === 'chengming'
    db.prepare('INSERT INTO workspaces VALUES (?,?)').run(wid, workspace)
    const profiles = primary ? staff : [['宋沐', 'other', 'admin', '企业中台']]
    const people = profiles.map(([name, username, role, department]) => {
      const password = randomBytes(15).toString('base64url')
      lines.push([username, password, name, role, workspace, department].join('\t'))
      return addUser(db, wid, name, username, password, role, department)
    })
    for (const [tool, name, description, approval, instructions] of agents) {
      db.prepare("INSERT INTO agents VALUES (?,?,?,?,'local',?,?,1,?)").run(
        primary ? tool : 'other-' + tool,
        wid,
        name,
        description,
        tool,
        approval,
        instructions,
      )
    }
    if (primary) seedHistory(db, people)
  }
  // Never overwrite an older set of credentials if a database was manually removed.
  writeFileSync(accounts, lines.join('\n') + '\n', { mode: 0o600, flag: 'wx' })
}

// An application ID separates private installations from pre-existing trial databases.
const intranetId = 0x57465449

function bootstrapIntranet(db, env) {
  const username = env.WEFTWICK_BOOTSTRAP_USER?.trim().toLowerCase()
  const password = env.WEFTWICK_BOOTSTRAP_PASSWORD
  const name = env.WEFTWICK_WORKSPACE_NAME?.trim()
  if (!username || !/^[a-z0-9._-]{3,32}$/.test(username) || !name || name.length > 60 ||
      !password || password.trim().length < 12 || password.length > 128) {
    throw Error('首次内网初始化需设置工作区名称、管理员账号和 12 至 128 字符的独立密码')
  }
  db.exec('PRAGMA application_id=' + intranetId)
  const wid = randomUUID()
  db.prepare('INSERT INTO workspaces VALUES (?,?)').run(wid, name)
  addUser(db, wid, '系统管理员', username, password, 'admin', '企业中台')
  const add = db.prepare("INSERT INTO agents VALUES (?,?,?,?,'local',?,?,1,?)")
  for (const [tool, title, description, approval, instructions] of agents)
    add.run(randomUUID(), wid, title, description, tool, approval, instructions)
}

export function openStore(dbPath, intranetEnv = null) {
  const dir = dirname(dbPath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(dbPath)
  try {
    chmodSync(dbPath, 0o600)
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;')
    transaction(db, () => {
      const mode = db.prepare('PRAGMA application_id').get().application_id
      const empty = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table'").get()
      if (intranetEnv) {
        if (!empty && mode !== intranetId) throw Error('内网模式不允许加载试用库或未知数据库')
        db.exec(schema)
        if (empty) bootstrapIntranet(db, intranetEnv)
        db.prepare('DELETE FROM tokens WHERE expires <= ?').run(Date.now())
        return
      }
      if (mode === intranetId) throw Error('试用模式不可加载内网数据库')
      db.exec(schema)
      migrateDepartments(db, join(dir, 'accounts.txt'))
      if (!db.prepare('SELECT 1 FROM workspaces LIMIT 1').get()) seed(db, join(dir, 'accounts.txt'))
      const builtin = db.prepare("INSERT OR IGNORE INTO agents VALUES (?,?,?,?,'local',?,?,1,?)")
      for (const { id: wid } of db.prepare('SELECT id FROM workspaces').all()) {
        for (const [tool, name, desc, gate, prompt] of agents.slice(4))
          builtin.run(wid === 'chengming' ? tool : wid + '-' + tool, wid, name, desc, tool, gate, prompt)
      }
      db.prepare('DELETE FROM tokens WHERE expires <= ?').run(Date.now())
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

// Recover only after the listener is bound. A second process rejected by
// the port must never mark the first process's live jobs as interrupted.
export function recoverInterrupted(db) {
  transaction(db, () => {
    for (const run of db.prepare("SELECT id,wid,events FROM runs WHERE status='running'").all()) {
      const time = Date.now()
      const events = [...JSON.parse(run.events), { time, label: '服务中断，执行状态未知，请人工核验' }]
      db.prepare("UPDATE runs SET status='failed', events=?, updatedAt=? WHERE id=?").run(
        JSON.stringify(events),
        time,
        run.id,
      )
      audit(db, { wid: run.wid, name: '系统' }, '任务中断', run.id)
    }
  })
}
