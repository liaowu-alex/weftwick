// This local evaluation pack only covers English inbound purchasing inquiries.
// Other requirement types keep the general evaluation tools.
export function getInquirySpec(text: string) {
  if (
    !/询盘/.test(text) ||
    !/采购/.test(text) ||
    !/置信度/.test(text) ||
    !/超时/.test(text) ||
    !/重试/.test(text)
  )
    return null
  const limit = Array.from(text.matchAll(/(?:达到或超过|不低于|≥|>=)\s*(0\.\d{1,2})(?!\d)/g), (m) =>
    Number(m[1]),
  )
  const lows = Array.from(text.matchAll(/低于\s*(0\.\d{1,2})(?!\d)/g), (m) => Number(m[1]))
  if (!limit.length || !lows.length || limit[0] <= 0 || [...lows, ...limit].some((x) => x !== limit[0]))
    return null
  if (!/重试(?:三|3)次/.test(text)) return null
  return { threshold: limit[0], below: (Math.round(limit[0] * 100) - 1) / 100, retries: 3 }
}
