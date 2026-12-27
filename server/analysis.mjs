// All monetary amounts use hundredths. Ratios round once, half away from
// zero, with an explicit missing value for a zero denominator.
const headers = {
  campaign: ['渠道', '花费', '展现', '点击', '成交', '收入'],
  benchmark: ['版本', '样本数', '通过数', 'P95毫秒', '千次成本'],
  receipts: ['发票号', '费用类型', '金额'],
}
const absolute = (n) => (n < 0n ? -n : n)
function decimal(n, signed = false) {
  const a = absolute(n)
  return (n < 0n ? '-' : signed && n ? '+' : '') + String(a / 100n) + '.' + String(a % 100n).padStart(2, '0')
}
function ratio(num, den, unit = '%', signed = false) {
  if (!den) return '—'
  const scaled = absolute(num) * (unit ? 10000n : 100n)
  const rounded = (scaled + den / 2n) / den
  return decimal(num < 0n ? -rounded : rounded, signed) + unit
}
function numeric(value, label, places = false) {
  if (!(places ? /^\d{1,15}(?:\.\d{1,2})?$/ : /^\d{1,15}$/).test(value))
    throw Error(label + (places ? '应为非负数，最多两位小数' : '应为非负整数'))
  const [whole, fraction = ''] = value.split('.')
  return places ? BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) : BigInt(whole)
}

// Single-line records only. Quoted labels may contain commas and escaped quotes.
function cells(line) {
  const parts = []
  let text = '',
    quoted = false,
    closed = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c !== '"') text += c
      else if (line[i + 1] === '"') {
        text += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (c === ',' || c === '，' || c === '\t') {
      parts.push(text.trim())
      text = ''
      closed = false
    } else if (c === '"' && !text.trim() && !closed) quoted = true
    else if (c === '"' || (closed && c.trim())) throw Error('请检查 CSV 引号')
    else text += c
  }
  if (quoted) throw Error('每条明细请写在一行，并检查 CSV 引号')
  parts.push(text.trim())
  return parts
}

function rows(text, tool) {
  const header = headers[tool]
  const records = text
    .split(/\r\n?|\n/)
    .filter((line) => line.trim())
    .map(cells)
  if (
    header.every((key, i) => records[0]?.[i]?.replace(/\s/g, '').toLowerCase() === key.toLowerCase()) &&
    records[0].length === header.length
  )
    records.shift()
  if (!records.length) throw Error('请在表头下填写明细')
  for (const line of records) {
    if (line.length !== header.length || line.some((cell) => !cell))
      throw Error('每行按此顺序填写完整信息：' + header.join('、'))
  }
  return records
}

function brief(parts) {
  const groups = [
    ['目标', /目标|目的|希望|解决|提升|优化|降低|需求背景/],
    ['用户', /用户|人群|客户|受众|使用者|面向|使用对象/],
    ['技术', /技术|方案|研发|接口|后端|前端|数据库|算法|模型|服务端|API|SDK/i],
    ['指标', /指标|验收|阈值|通过率|点击率|转化率|时延|延迟|P95|[0-9]\s*[%％]/i],
    ['执行人', /执行人|负责人|责任人|负责|跟进人|牵头人|经办人|指派|owner/i],
  ]
  const lines = parts
    .join('\n')
    .split(/\r\n?|\n/)
    .filter((line) => line.trim())
  const missing = [],
    output = ['研发需求清单'],
    other = []
  const buckets = new Map(groups.map(([name]) => [name, []]))
  for (const line of lines) {
    const labelled = line.match(/^\s*([^：:]{1,14})[:：](.*)$/)
    if (labelled && /^(?:待定|待补充|未知|无|未指定)?$/.test(labelled[2].trim())) {
      other.push(line)
      continue
    }
    // An explicit field wins over incidental keywords elsewhere in that line.
    const named = labelled && groups.find(([, pattern]) => pattern.test(labelled[1]))
    const targets = named ? [named] : groups.filter(([, pattern]) => pattern.test(line))
    if (!targets.length) other.push(line)
    for (const [name] of targets) buckets.get(name).push(line)
  }
  for (const [name, matched] of buckets) {
    if (!matched.length) missing.push(name)
    else if (
      matched.every((line) => line.trim().startsWith(name + '：') || line.trim().startsWith(name + ':'))
    )
      output.push(...matched)
    else output.push('〔' + name + '〕', ...matched)
  }
  if (other.length) output.push('其他原文', ...other)
  output.push('', missing.length ? '待补充 · ' + missing.join('、') : '五项均找到相关描述，请逐项核实。')
  return output.join('\n')
}

function campaign(data) {
  const totals = [0n, 0n, 0n, 0n, 0n]
  const render = (label, [cost, views, clicks, orders, income]) =>
    label +
    ' · 花费 ' +
    decimal(cost) +
    ' · 展现 ' +
    views +
    ' · 点击 ' +
    clicks +
    ' · 成交 ' +
    orders +
    ' · 收入 ' +
    decimal(income) +
    ' · CTR ' +
    ratio(clicks, views) +
    ' · CVR ' +
    ratio(orders, clicks) +
    ' · ROAS ' +
    ratio(income, cost, '')
  const lines = data.map(([channel, ...values]) => {
    const counts = values.map((v, i) => numeric(v, headers.campaign[i + 1], i === 0 || i === 4))
    if (counts[2] > counts[1] || counts[3] > counts[2])
      throw Error('请核对同一漏斗口径，成交数不能超过点击数，点击数不能超过展现数')
    counts.forEach((n, i) => {
      totals[i] += n
    })
    return render(channel, counts)
  })
  return [
    '市场投放效果',
    ...lines,
    '',
    render('合计', totals),
    'CTR = 点击 / 展现，CVR = 成交 / 点击，ROAS = 收入 / 花费。分母为零时记为 —。',
  ].join('\n')
}

function benchmark(data) {
  const result = ['算法版本对比']
  const seen = new Set()
  let baseline
  for (const [version, ...values] of data) {
    if (seen.has(version)) throw Error('版本名称重复，请为每组结果填写不同版本')
    seen.add(version)
    const [n, pass, time, cost] = values.map((v, i) => numeric(v, headers.benchmark[i + 1], i >= 2))
    if (!n || pass > n) throw Error('样本数必须为正整数，通过数不能超过样本数')
    result.push(
      (baseline ? '对比' : '基线') +
        ' · ' +
        version +
        ' · 通过 ' +
        pass +
        '/' +
        n +
        ' · 通过率 ' +
        ratio(pass, n) +
        ' · P95 ' +
        decimal(time) +
        ' 毫秒 · 千次成本 ' +
        decimal(cost),
    )
    if (!baseline) {
      baseline = { n, pass, time, cost }
      continue
    }
    const delta = pass * baseline.n - baseline.pass * n
    result.push(
      '通过率差 ' +
        ratio(delta, n * baseline.n, ' 个百分点', true) +
        ' · 相对变化 ' +
        ratio(delta, baseline.pass * n, '%', true),
      'P95 差 ' +
        decimal(time - baseline.time, true) +
        ' 毫秒 · 相对变化 ' +
        ratio(time - baseline.time, baseline.time, '%', true),
      '千次成本差 ' +
        decimal(cost - baseline.cost, true) +
        ' · 相对变化 ' +
        ratio(cost - baseline.cost, baseline.cost, '%', true),
    )
    if (n !== baseline.n) result.push('样本数不同，请先核实对照范围。')
  }
  if (data.length === 1) result.push('仅有基线，请追加候选版本。')
  result.push(
    '样本口径、硬件环境或成本单位不一致时不可直接比较，请勿据此下结论。基线值为零时相对变化记为 —。',
  )
  return result.join('\n')
}

function receipts(data) {
  const seen = new Map(),
    groups = new Map(),
    duplicates = []
  let total = 0n
  for (const [id, type, value] of data) {
    const amount = numeric(value, '金额', true)
    if (!amount) throw Error('报销金额须大于零')
    if (seen.has(id)) {
      const first = seen.get(id)
      duplicates.push(
        '重复发票 ' +
          id +
          ' · ' +
          type +
          ' ' +
          decimal(amount) +
          ' · 不计入' +
          (first.amount !== amount || first.type !== type ? '，与首条不一致，请复核' : '，请复核'),
      )
      continue
    }
    seen.set(id, { amount, type })
    groups.set(type, (groups.get(type) || 0n) + amount)
    total += amount
  }
  return [
    '报销清单 · 同号仅计首条',
    ...[...seen].map(([id, r]) => id + ' · ' + r.type + ' · ' + decimal(r.amount)),
    '',
    ...[...groups].map(([type, n]) => type + '小计 ' + decimal(n)),
    '合计 ' + seen.size + ' 张 · ' + decimal(total) + ' · 重复 ' + duplicates.length + ' 张',
    ...duplicates,
  ].join('\n')
}

export function analyze({ tool, prompt, history = [] }) {
  if (
    !Array.isArray(history) ||
    [...history, prompt].some(
      (s) => typeof s !== 'string' || !s.trim() || s.length > 12000 || s.includes('\0'),
    )
  )
    throw Error('每次请提供 1 至 12000 字的有效正文')
  const parts = [...history, prompt]
  if (tool === 'brief') return brief(parts)
  if (typeof tool !== 'string' || !Object.hasOwn(headers, tool)) throw Error('不支持的分析工具')
  const data = parts.flatMap((part) => rows(part, tool))
  if (tool === 'campaign') return campaign(data)
  if (tool === 'benchmark') return benchmark(data)
  return receipts(data)
}
