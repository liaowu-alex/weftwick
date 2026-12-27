import pptxgen from 'pptxgenjs'
import { AlignmentType, BorderStyle, Document, Footer, HeadingLevel, LineRuleType, Packer, PageNumber, Paragraph, TextRun } from 'docx'
import { strToU8, zipSync } from 'fflate'

const ink = '171E30'
const accent = '5949EB'
const muted = '626B80'
const rule = 'E6E8EF'
const font = 'MiSans'
const wordKinds = { doc: '文档', report: '工作报告', plan: '策划方案' }
const formats = {
  docx: 'wordprocessingml.document',
  pptx: 'presentationml.presentation',
  xlsx: 'spreadsheetml.sheet',
}
const point = /^[-*+]\s+/
const titleLine = /^#{1,6}\s+/
const unbold = (s) => s.replace(/\*\*([^*\n]+)\*\*/g, '$1')

// The PPT and Word editors share a compact Markdown subset. All user content
// remains text, including any links or image references. No remote fetches.
function paragraphs(title, content) {
  const lines = content.split('\n').map((s) => s.trim()).filter(Boolean)
  if (lines.length > 1 && /^#\s+/.test(lines[0]) && unbold(lines[0].replace(titleLine, '')) === title)
    lines.shift()
  return lines
}

function wordFile(title, kind, content) {
  const text = (value, size = 23, color = ink, bold = false) => new TextRun({
    text: value, font, size, color, bold, language: { value: 'zh-CN', eastAsia: 'zh-CN' },
  })
  const children = [
    new Paragraph({ children: [text(wordKinds[kind], 20, accent, true)], keepNext: true }),
    new Paragraph({
      heading: HeadingLevel.TITLE, children: [text(title, 40, ink, true)],
      spacing: { before: 70, after: 240 }, keepNext: true,
      border: { bottom: { style: BorderStyle.SINGLE, size: 10, color: accent, space: 10 } },
    }),
  ]
  for (const line of paragraphs(title, content)) {
    if (titleLine.test(line)) {
      const main = !line.startsWith('###')
      children.push(new Paragraph({
        heading: main ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
        children: [text(unbold(line.replace(titleLine, '')), main ? 30 : 25, main ? ink : accent, true)],
        spacing: { before: 270, after: 130 }, keepNext: true,
      }))
    } else {
      children.push(new Paragraph({
        bullet: point.test(line) ? { level: 0 } : undefined,
        children: line.replace(point, '').split(/(\*\*[^*]+\*\*)/g)
          .map((s) => text(unbold(s), 23, ink, /^\*\*[^*]+\*\*$/.test(s))),
        spacing: { line: 385, lineRule: LineRuleType.AT_LEAST, after: 100 }, widowControl: true,
      }))
    }
  }
  const page = new Paragraph({
    alignment: AlignmentType.RIGHT,
    border: { top: { style: BorderStyle.SINGLE, color: rule, size: 6, space: 7 } },
    children: [
      text('Weftwick    /    ', 18, muted),
      new TextRun({ children: [PageNumber.CURRENT, '  /  ', PageNumber.TOTAL_PAGES], size: 18, font, color: muted }),
    ],
  })
  return Packer.toBuffer(new Document({
    creator: 'Weftwick', title,
    sections: [{
      properties: { page: { margin: { top: 1400, right: 1300, bottom: 1400, left: 1300 } } },
      footers: { default: new Footer({ children: [page] }) }, children,
    }],
  }))
}

// Reserve more width for CJK and wide Latin glyphs. Split by grapheme so a
// continuation cannot separate a surrogate pair or an emoji sequence.
const words = new Intl.Segmenter('zh', { granularity: 'word' })
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
function width(char) {
  return /^[\x20-\x7e]$/.test(char) && !/[WM@%]/.test(char) ? 0.65 : 1
}
function wrap(value, limit) {
  const lines = []
  let line = '', used = 0
  function append(segment, size) {
    if (used + size > limit && (used >= limit + 1 || !/^[，。！？；：）】”、,.!?;: ]$/.test(segment))) {
      lines.push(line)
      line = ''
      used = 0
    }
    line += segment
    used += size
  }
  for (const { segment } of words.segment(value)) {
    const size = Array.from(segment).reduce((sum, char) => sum + width(char), 0)
    if (size <= limit) append(segment, size)
    else for (const part of graphemes.segment(segment)) append(part.segment, width(part.segment))
  }
  if (line) lines.push(line)
  return lines
}

function paginate(title, content) {
  const pages = []
  let page
  function start(heading) {
    if (pages.length >= 300) throw new RangeError('演示文稿超过 300 页，请拆分后导出')
    page = { heading, rows: [], remaining: 8 }
    pages.push(page)
  }
  // A long paragraph consumes several lines, not just one bullet. Preserve its
  // original order when carrying text to the following slides.
  function push(value) {
    const lines = wrap(value, 36)
    for (let offset = 0; offset < lines.length;) {
      if (!page.remaining || page.rows.length === 5) start(page.heading)
      const take = Math.min(page.remaining, lines.length - offset)
      page.rows.push({ value: lines.slice(offset, offset + take).join('\n'), lines: take })
      page.remaining -= take
      offset += take
    }
  }
  for (const line of paragraphs(title, content)) {
    if (/^##\s+/.test(line)) {
      const heading = unbold(line.replace(titleLine, ''))
      if (wrap(heading, 40).length <= 2) start(heading)
      else {
        start(title)
        push(heading)
      }
    } else {
      if (!page) start(title)
      push(unbold(line.replace(titleLine, '').replace(point, '')).replaceAll('\t', '    '))
    }
  }
  return pages
}

async function slidesFile(title, content) {
  const deck = new pptxgen()
  deck.layout = 'LAYOUT_WIDE'
  deck.title = title
  deck.author = deck.company = 'Weftwick'
  deck.theme = { headFontFace: font, bodyFontFace: font, lang: 'zh-CN' }
  const pages = paginate(title, content)
  const number = (n) => String(n).padStart(2, '0')
  pages.forEach(({ heading, rows, remaining }, index) => {
    const slide = deck.addSlide()
    const label = (value, x, y, w, h, fontSize, color, options) => slide.addText(value, {
      x, y, w, h, fontSize, color, fontFace: font, lang: 'zh-CN', margin: 0,
      fit: 'shrink', valign: 'middle', paraSpaceBefore: 0, paraSpaceAfter: 0, ...options,
    })
    const line = (x, y, w, h, color) => slide.addShape(deck.ShapeType.rect, {
      x, y, w, h, fill: { color }, line: { transparency: 100 },
    })
    line(0.76, 0.52, 0.34, 0.055, accent)
    label('Weftwick', 1.22, 0.38, 3, 0.32, 13, accent, { bold: true })
    label(number(index + 1) + '  /  ' + number(pages.length), 10, 0.38, 2.56, 0.32, 12, muted, { align: 'right' })
    const length = wrap(heading, 26).length
    label(heading, 0.74, rows.length ? 0.79 : 2.3, 11.8, rows.length ? 1.03 : 2.6,
      length > 4 ? 14 : length > 2 ? 18 : length > 1 ? 24 : 30, ink, { bold: true })
    const occupied = 8 - remaining
    const size = occupied <= 3 ? 20 : 18
    const gap = Math.min(0.63, (4.3 - occupied * 0.40) / Math.max(rows.length - 1, 1))
    let y = 2.04 + Math.max(0, 4.3 - occupied * 0.40 - (rows.length - 1) * gap) * 0.24
    rows.forEach((row) => {
      const h = row.lines * 0.40
      line(0.79, y + 0.10, 0.055, 0.2, accent)
      label(row.value, 1.08, y, 11.42, h, size, ink, { valign: 'top' })
      y += h + gap
    })
    line(0.76, 6.71, 11.8, 0.012, rule)
    label(title, 0.76, 6.80, 11.8, 0.48, title.length > 75 ? 10 : 12, muted)
  })
  return deck.write({ outputType: 'nodebuffer', compression: true })
}

function column(index) {
  let result = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    result = String.fromCharCode(65 + ((n - 1) % 26)) + result
  return result
}

function cellText(value) {
  // Escape literal Excel escape sequences (e.g. an ID containing "_x000D_").
  return value.replace(/_x[0-9a-f]{4}_/gi, (key) => '_x005F_' + key.slice(1))
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
function relationships(parts) {
  return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    parts.map(([type, to], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${to}"/>`).join('') +
    '</Relationships>'
}
const styles = `<styleSheet xmlns="${spreadsheet}">
  <fonts count="2">
    <font><sz val="11"/><color rgb="FF${ink}"/><name val="${font}"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="${font}"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF${accent}"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF5F6FA"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">${[0, 2, 3, 0, 3].map((fill, style) =>
    `<xf numFmtId="0" fontId="${fill === 2 ? 1 : 0}" fillId="${fill}" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center" horizontal="${style >= 3 ? 'right' : 'left'}" indent="1"/></xf>`
  ).join('')}</cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

function sheetFile(content) {
  const widths = []
  const rows = content.replace(/\n$/, '').split('\n').map((line, r) => {
    const cells = line.split('\t')
    if (cells.length > 16384) throw new RangeError('表格超过 Excel 支持的列数')
    const values = cells.map((value, c) => {
      const length = Array.from(value).reduce((sum, char) => sum + width(char) * 2, 0)
      widths[c] = Math.min(65, Math.max(widths[c] || 14, Math.ceil(length) + 4))
      const address = column(c) + (r + 1)
      const shaded = r % 2 === 0
      // Preserve IDs, leading zeros, untrusted formula-like values and arbitrary
      // text as literal inline strings. Only plain numbers become numeric cells.
      if (r && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.replace(/[-.]/g, '').length <= 15)
        return `<c r="${address}" s="${shaded ? 4 : 3}" t="n"><v>${value}</v></c>`
      return `<c r="${address}" s="${r === 0 ? 1 : shaded ? 2 : 0}" t="inlineStr"><is><t xml:space="preserve">${cellText(value)}</t></is></c>`
    })
    return `<row r="${r + 1}">${values.join('')}</row>`
  })
  const columns = widths.map((w, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`,
  ).join('')
  const range = 'A1:' + column(widths.length - 1) + rows.length
  const sheet = `<worksheet xmlns="${spreadsheet}">
    <dimension ref="${range}"/>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="24"/>
    <cols>${columns}</cols><sheetData>${rows.join('')}</sheetData>
    <autoFilter ref="${range}"/>
  </worksheet>`
  const parts = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
    </Types>`,
    '_rels/.rels': relationships([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${rel}"><sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships([['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml']]),
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet,
  }
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])))
}

function safeName(title) {
  const stem = title.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '').replace(/\.(docx?|pptx?|xlsx?)$/i, '') || '织台'
  let result = ''
  for (const char of stem) {
    if (Buffer.byteLength(result + char) > 240) break
    result += char
  }
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(result) ? '_' + result : result
}

export async function exportOffice({ title, kind, content }) {
  if (typeof title !== 'string' || !title.trim() || title.length > 120 ||
      typeof content !== 'string' || !content.trim() || content.length > 20000 ||
      typeof kind !== 'string' || !(Object.hasOwn(wordKinds, kind) || kind === 'sheet' || kind === 'ppt'))
    throw new TypeError('请检查文件类型、标题和正文长度')
  // Office XML 1.0 forbids C0 control characters other than TAB, LF and CR.
  if (![title, content].every((s) => s.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(s)))
    throw new TypeError('正文或标题包含无效字符')
  title = title.trim().replace(/[\r\n\t]+/g, ' ')
  content = content.replace(/\r\n?/g, '\n')
  const ext = kind === 'sheet' ? 'xlsx' : kind === 'ppt' ? 'pptx' : 'docx'
  const bytes = ext === 'xlsx' ? sheetFile(content)
    : ext === 'pptx' ? await slidesFile(title, content) : await wordFile(title, kind, content)
  return {
    fileName: safeName(title) + '.' + ext,
    mime: 'application/vnd.openxmlformats-officedocument.' + formats[ext],
    base64: Buffer.from(bytes).toString('base64'),
  }
}
