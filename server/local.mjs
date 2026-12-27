import { analyze } from './analysis.mjs'
// Deterministic, offline utilities. No model requests or executable user templates.
function money(n) {
  const v = n < 0n ? -n : n
  return (n < 0n ? '-' : '') + String(v / 100n) + '.' + String(v % 100n).padStart(2, '0')
}
function cents(value) {
  if (!/^-?\d{1,13}(?:\.\d{1,2})?$/.test(value)) throw Error('金额须为数字，最多保留两位小数')
  const [whole, frac = ''] = value.replace('-', '').split('.')
  return BigInt(whole + frac.padEnd(2, '0')) * (value.startsWith('-') ? -1n : 1n)
}
const lines = (s) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
function orders(prompt, history) {
  const map = new Map()
  function load(data) {
    const seen = new Set()
    for (const [i, line] of lines(data).entries()) {
      if (i === 0 && /^订单(?:号|编号)?[,，\t ]/.test(line)) continue
      const row = line.split(/\s*[,，\t]\s*| +/)
      if (row.length !== 3 || !row[0] || row[0].length > 100)
        throw Error('每行填写订单号、应收、实收，例如 SO-101,100,90')
      if (seen.has(row[0])) throw Error('同一批次存在重复订单号，请核对后重试')
      seen.add(row[0])
      map.set(row[0], [cents(row[1]), cents(row[2])])
    }
  }
  const filter = /^(?:仅|只)(?:看|显示|列出)(?:差异|异常)(?:订单)?[。！!]?$/
  const diffOnly = filter.test(prompt)
  for (const past of history) if (!filter.test(past.trim())) load(past)
  if (!diffOnly) load(prompt)
  if (!map.size) throw Error('请提供订单明细，每行填写订单号、应收、实收')
  let expected = 0n,
    received = 0n,
    diffs = 0
  const items = []
  for (const [id, [a, b]] of map) {
    expected += a
    received += b
    if (a !== b) diffs++
    if (!diffOnly || a !== b)
      items.push(
        id +
          '   ·   ' +
          (a === b ? '一致' : (a > b ? '少收 ' : '多收 ') + money(a > b ? a - b : b - a)) +
          '    应收 ' +
          money(a) +
          '  /  实收 ' +
          money(b),
      )
  }
  return [
    '订单对账结果',
    '共 ' + map.size + ' 笔，差异 ' + diffs + ' 笔，已对平 ' + (map.size - diffs) + ' 笔',
    '应收合计 ' + money(expected) + '    实收合计 ' + money(received),
    '',
    ...items,
    '',
    diffs ? '建议逐笔核对差异记录的支付凭证与退款流水。' : '所有订单收款金额均与应收一致。',
  ].join('\n')
}
function group(data, rules, fallback) {
  const groups = new Map([...rules.map(([name]) => name), fallback].map((n) => [n, []]))
  for (const line of data) {
    const tag = rules.find(([, regexp]) => regexp.test(line))?.[0] || fallback
    groups.get(tag).push(line)
  }
  return [...groups]
    .filter(([, list]) => list.length)
    .map(([title, list]) => title + '  ·  ' + list.length + ' 项\n' + list.map((l) => '• ' + l).join('\n'))
    .join('\n\n')
}
export function executeLocal({
  tool,
  prompt,
  previousPrompt = '',
  history = previousPrompt ? [previousPrompt] : [],
}) {
  prompt = prompt.trim()
  if (!prompt || prompt.length > 12000) throw Error('请提供 1 至 12000 字的文本')
  if (['brief', 'campaign', 'benchmark', 'receipts'].includes(tool)) return analyze({ tool, prompt, history })
  if (tool === 'orders') return orders(prompt, history)
  const data = lines([...history, prompt].filter(Boolean).join('\n'))
  if (tool === 'meeting')
    return group(
      data,
      [
        ['后续行动', /待办|负责|跟进|截止|完成|下周|明天|TODO/i],
        ['会议决议', /结论|确定|决定|通过|确认|决议/],
        ['待澄清', /待定|问题|风险|[？?]/],
      ],
      '讨论记录',
    )
  if (tool === 'tickets')
    return group(
      data,
      [
        ['P1 · 立即响应', /大面积|宕机|全部|中断|泄露|丢失|崩溃/],
        ['P2 · 优先排查', /失败|报错|无法|超时|异常|故障|支付/],
        ['P3 · 使用咨询', /如何|怎么|咨询|请问/],
      ],
      'P4 · 产品反馈与待分类',
    )
  if (tool === 'review') {
    const rules = [
      ['续约与解约通知', /自动续|自动延长/],
      ['责任范围', /无限|全部损失|连带/],
      ['变更与终止条件', /单方|随时解约|不得解除/],
      ['资金与账期', /不可退|不退还|预付|逾期|违约金/],
      ['数据使用与保存', /永久授权|个人信息|敏感数据|转授权/],
    ]
    const hits = data.flatMap((l, i) =>
      rules.filter(([, re]) => re.test(l)).map(([tag]) => '第 ' + (i + 1) + ' 条 · ' + tag + '\n' + l),
    )
    return (
      (hits.length ? '需复核 ' + hits.length + ' 处\n\n' + hits.join('\n\n') : '未命中预设关键词。') +
      '\n\n仅供人工定位条款，仍需逐条复核。'
    )
  }
  throw Error('不支持的本地工具')
}
