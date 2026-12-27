export const departments = [
  '企业中台',
  '市场部',
  '技术部',
  '算法中心',
  '财务部',
  '人力资源部',
  '法务部',
  '运营部',
]
export const definitions = {
  requirement: {
    name: '产品需求',
    hint: '写明使用场景、当前问题、预期变化和衡量指标。',
    steps: ['研发拆解', '算法评测'],
  },
  expense: {
    name: '费用报销',
    hint: '说明费用用途、归属项目、发生时间与票据索引，避免粘贴个人卡号。',
    steps: ['财务复核'],
  },
  vendor: {
    name: '外部合同',
    hint: '填写合作对象、付款、履约、验收及解约条款，建议使用脱敏版本。',
    steps: ['法务审阅'],
  },
  staff: {
    name: '员工合同',
    hint: '填写岗位性质、合同期限、试用条款和待审问题，隐去个人敏感信息。',
    steps: ['人事核对', '法务审阅'],
  },
  campaign: {
    name: '市场活动',
    hint: '列明目标受众、渠道、预算、转化指标和日期。',
    steps: ['活动策划', '预算复核'],
  },
  incident: {
    name: '技术故障',
    hint: '写明发生时间、影响范围、复现步骤和当前处置。',
    steps: ['技术排查', '运营验证'],
  },
  evaluation: {
    name: '模型评测',
    hint: '说明基准版本、候选模型、评测数据及验收阈值。',
    steps: ['算法评测', '接入核验'],
  },
}
export type Kind = keyof typeof definitions
const steps: Record<string, [string, string]> = {
  研发拆解: ['技术部', '记录接口依赖、技术方案、负责人和交付日期。'],
  算法评测: ['算法中心', '提交数据集版本、基线与候选结果、延迟、成本及通过结论。'],
  财务复核: ['财务部', '核对票据、科目、预算和金额，记录复核意见。'],
  法务审阅: ['法务部', '列出有风险的原条款、修订建议和法务意见。'],
  人事核对: ['人力资源部', '核对岗位、聘用期限、试用期和生效日期。'],
  活动策划: ['市场部', '明确渠道、节奏、素材负责人和转化目标。'],
  预算复核: ['财务部', '核对预算申请与可用额度，记录结论。'],
  技术排查: ['技术部', '填写根因、修复版本、回滚方案和监控结果。'],
  运营验证: ['运营部', '按原场景复测，附业务恢复依据。'],
  接入核验: ['技术部', '核对服务协议、限流、成本和回退版本。'],
}
export function stages(kind: Kind, dept: string) {
  const confirm = ['staff', 'vendor', 'expense'].includes(kind)
  return [
    { name: '发起确认', dept, hint: '明确目标、材料范围与期望结果，确认后交给下一部门。' },
    ...definitions[kind].steps.map((name) => ({ name, dept: steps[name][0], hint: steps[name][1] })),
    {
      name: confirm ? '结果确认' : '业务验收',
      dept,
      hint: confirm
        ? '核对审批意见和后续安排，确认后归档。'
        : '对照原始目标说明验收依据，未达标可退回上一阶段。',
    },
  ]
}
export type Flow = {
  id: string
  kind: Kind
  title: string
  owner: string
  ownerId: string
  dept: string
  priority: string
  ref: string
  description: string
  amount: string
  step: number
  version: number
  updatedAt: number
  sample: boolean
  canAct: boolean
  meeting?: { sourceUrl: string; meetingId: string; summary: string; actions: string[]; transcript: string }
  advice: string
  history: { time: number; by: string; dept: string; note: string; stage: string; action: string }[]
}
