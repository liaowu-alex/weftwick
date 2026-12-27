export type Role = 'admin' | 'member' | 'reviewer'
export type Tool =
  'brief' | 'campaign' | 'benchmark' | 'receipts' | 'orders' | 'meeting' | 'tickets' | 'review'
export type EngineId = 'local' | 'hermes' | 'opencode'
export type Status = 'success' | 'pending' | 'running' | 'rejected' | 'failed'
export type User = { id: string; name: string; username: string; department: string; role: Role }
export type Agent = {
  id: string
  name: string
  description: string
  tool: Tool
  engine: EngineId
  instructions: string
  approval: boolean
  enabled: boolean
}
export type Run = {
  id: string
  sessionId: string
  agentId: string
  userId: string
  userName: string
  title: string
  prompt: string
  status: Status
  createdAt: number
  updatedAt: number
  output: string
  events: { time: number; label: string }[]
  sample: boolean
}
export type State = {
  intranet?: boolean
  hermesInstalled?: boolean
  pendingSkills?: number
  flows: import('./process').Flow[]
  workspace: { id: string; name: string }
  me: User
  members: User[]
  agents: Agent[]
  runs: Run[]
  logs: { id: string; time: number; action: string; detail: string; userName: string }[]
  engines: { id: EngineId; name: string; configured: boolean }[]
}
export const statuses: Record<Status, string> = {
  success: '已完成',
  running: '运行中',
  pending: '待审批',
  failed: '失败',
  rejected: '已驳回',
}
export const roles: Record<Role, string> = { admin: '管理员', reviewer: '审批员', member: '普通成员' }
export const pages = {
  flows: '协作工作台',
  chat: 'AI 对话',
  office: 'AI 办公',
  overview: '运行概览',
  agents: '智能体',
  runs: '任务记录',
  approvals: '审批中心',
  members: '成员与权限',
  engines: '运行环境',
  audit: '审计日志',
}
export type Page = keyof typeof pages
export const tools: Record<Tool, { name: string; sample: string; hint: string }> = {
  brief: {
    name: '需求梳理',
    sample:
      '目标：提高新客首屏转化率\n用户：首次访问的海外消费者\n技术：复用商品召回接口\n指标：P95 延迟不超过 400ms\n负责人：产品运营组',
    hint: '每行填写一项业务目标、用户、技术依赖、指标或责任人。',
  },
  campaign: {
    name: '投放分析',
    sample: '渠道,花费,展现,点击,成交,收入\n搜索,1200,40000,800,40,6000\n短视频,800,50000,1000,30,3200',
    hint: '按渠道填写花费、展现、点击、成交和收入。各列使用逗号分隔，金额统一币种。',
  },
  benchmark: {
    name: '模型评测',
    sample: '版本,样本数,通过数,P95毫秒,千次成本\n基线-v1,500,455,430,4.6\n候选-v2,500,473,370,5.1',
    hint: '首个版本为基线。每行填写版本、样本数、通过数、P95 毫秒、千次成本。',
  },
  receipts: {
    name: '报销核验',
    sample: '发票号,费用类型,金额\nINV-001,交通,186.60\nINV-002,住宿,580.00\nINV-001,交通,186.60',
    hint: '每行填写发票号、费用类型与金额。请使用脱敏信息。',
  },
  orders: {
    name: '订单对账',
    sample: '订单号,应收,实收\nSO-2021,1350,1350\nSO-2022,890,850\nSO-2023,2399,2399\nSO-2024,580,630',
    hint: '每行输入订单号、应收和实收，用逗号分隔。再次提交同一编号可修正金额。',
  },
  meeting: {
    name: '会议纪要',
    sample:
      '决定周五发布新版本\n林溪负责周三前完成回归测试\n待办：周四发布上线公告\n待定：客服排班是否调整？',
    hint: '每行输入一条会议记录，按决议、行动项和问题归类。',
  },
  tickets: {
    name: '工单分诊',
    sample: '上海仓全部服务中断\n用户无法登录结算页面\n如何申请电子发票？\n建议增加导出功能',
    hint: '每行输入一张工单，按关键词归入 P1 至 P4。',
  },
  review: {
    name: '合同初审',
    sample: '甲方应预付合同额的 35%。\n乙方承担全部损失。\n如无异议，到期自动续约一年。',
    hint: '每行输入一条款，标记续约、责任、账期及数据使用等关键词，供人工复核。',
  },
}
export const roleHelp = {
  admin: '管理智能体、成员和环境，审批他人任务，查看审计日志。',
  reviewer: '查看和审批全工作区各部门的任务原文与结果。流程另按经办部门授权。',
  member: '使用已启用的智能体，仅查看和继续自己的任务。',
}
export function fmt(t: number, short = false) {
  const d = new Date(t),
    pad = (n: number) => String(n).padStart(2, '0')
  return (
    (short ? '' : pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ') +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes())
  )
}
export function allowed(u: User, p: Page) {
  return ['members', 'engines', 'audit'].includes(p)
    ? u.role === 'admin'
    : p === 'approvals'
      ? u.role !== 'member'
      : true
}
export async function api<T = unknown>(path: string, body?: object): Promise<T> {
  const res = await fetch(
    '/api/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  )
  const payload = await res.json()
  if (!res.ok) {
    if (res.status === 401 && path !== 'login') window.dispatchEvent(new Event('signed-out'))
    throw Error(payload.error || '请求未完成，请稍后重试')
  }
  return payload
}
export type Control = {
  s: State
  nav: (p: Page) => void
  open: (modal: Modal) => void
  mutate: (path: string, body?: object, notice?: string) => Promise<any>
  notify: (msg: string) => void
}
export type Modal =
  | { type: 'newFlow'; kind: import('./process').Kind; meeting?: boolean }
  | { type: 'flow'; id: string; compare?: boolean; classic?: boolean; result?: string; draft?: string }
  | { type: 'run'; id: string; back?: string; draft?: string }
  | { type: 'new'; agent?: string; back?: string; draft?: string }
  | { type: 'config'; agent: Agent }
  | { type: 'addAgent' | 'addUser' | 'help' | 'account' | 'intro' }
  | { type: 'role'; user: User }
