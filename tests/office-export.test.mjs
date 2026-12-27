import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import { exportOffice } from '../server/office-export.mjs'

const title = '市场部 & 研发'
async function inspect({ kind, content, name = title }) {
  const { fileName, mime, base64 } = await exportOffice({ title: name, kind, content })
  const parts = unzipSync(Buffer.from(base64, 'base64'))
  const read = (path) => strFromU8(parts[path])
  assert.ok(read('[Content_Types].xml').includes(mime + '.main+xml'))
  assert.match(read('_rels/.rels'), /relationships\/officeDocument/)
  for (const path of Object.keys(parts)) {
    if (path.endsWith('/')) continue // ZIP directory, not an embedded file
    assert.doesNotMatch(path, /vbaProject|externalLinks|embeddings/)
    if (path.endsWith('.rels')) assert.doesNotMatch(read(path), /TargetMode="External"/)
  }
  return { parts, read, fileName }
}

test('AC-044 export editable slides from ## sections and render the input as inert text', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network request'))
  const content = '# ' + title + '\n## 采购分析\n- **医院**询价 < 50\n## 行动建议\n- ![外链](https://example.invalid/a.png)'
  const { read, fileName } = await inspect({ kind: 'ppt', content })
  assert.equal(fileName, title + '.pptx')
  assert.equal(read('ppt/presentation.xml').match(/<p:sldId /g).length, 2)
  const first = read('ppt/slides/slide1.xml')
  assert.match(first, /<a:t>采购分析<\/a:t>/)
  assert.match(first, /<a:t>医院询价 &lt; 50<\/a:t>/)
  assert.match(first, /MiSans/)
  assert.doesNotMatch(first, /行动建议|<p:pic>|<a:hlinkClick /)
  assert.match(read('ppt/slides/slide2.xml'), /行动建议/)
  assert.match(read('ppt/slides/slide2.xml'), /example\.invalid/)
})

test('AC-044 continue long paragraphs on additional slides without clipping or dropping the last point', async () => {
  const bulk = '申请采购🙂'.repeat(200) + '末尾'
  const content = '## 长段落\n- ' + bulk + '\n## 后续\n- 商业条款'
  const { parts, read } = await inspect({ kind: 'ppt', content })
  const slides = Object.keys(parts).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
  assert.ok(slides.length > 3)
  const all = slides.map((_, i) => read('ppt/slides/slide' + (i + 1) + '.xml')).join('')
  assert.equal(all.match(/🙂/gu).length, 200)
  assert.equal(all.match(/末尾/g).length, 1)
  assert.ok(all.indexOf('末尾') < all.indexOf('商业条款'))
  assert.doesNotMatch(all, /\uFFFD/)
})

test('AC-044 document, report and plan have native Word headings, lists and a page field', async () => {
  const content = '## 市场动态\n- **重要**进展\n' + '采购方'.repeat(120) + '正文结尾'
  for (const kind of ['doc', 'report', 'plan']) {
    const { read, fileName } = await inspect({ kind, content })
    assert.equal(fileName, title + '.docx')
    const xml = read('word/document.xml')
    assert.match(xml, /市场部 &amp; 研发/)
    assert.match(xml, /w:pStyle w:val="Heading1"/)
    assert.match(xml, /w:numPr/)
    assert.match(xml, /市场动态/)
    assert.match(xml, /正文结尾/)
    assert.match(read('word/footer1.xml'), /PAGE/)
  }
})

test('AC-044 XLSX preserves user strings, leading zeroes and numeric values without interpreting formulas', async () => {
  const payload = ['=SUM(1,2)', '+5+7', '-1+2', '@SUM(A1)', ' =3', '</t><f>5+7</f>', '00123', '999999999999999999']
  const content = ['内容\t评分\t备注', ...payload.map((value) => value + '\t0.95\t中国 & 海外')].join('\r\n')
  const { fileName, read } = await inspect({ kind: 'sheet', content })
  assert.equal(fileName, title + '.xlsx')
  const xml = read('xl/worksheets/sheet1.xml')
  assert.match(xml, /state="frozen"/)
  assert.match(xml, /<autoFilter ref="A1:C9"/)
  assert.match(xml, /<v>0\.95<\/v>/)
  assert.match(xml, /中国 &amp; 海外/)
  assert.equal(xml.match(/<c r="A\d+"[^>]+t="inlineStr"/g).length, 9)
  assert.match(xml, /=SUM\(1,2\)/)
  assert.match(xml, /00123/)
  assert.match(xml, /&lt;f&gt;5\+7&lt;\/f&gt;/)
  assert.doesNotMatch(xml, /<f[ >]/)
})

test('AC-044 names are safe and bounded, unsupported or malformed input fails before serialization', async () => {
  const { fileName } = await inspect({ kind: 'sheet', content: '表头', name: '../../' + '测试'.repeat(55) })
  assert.doesNotMatch(fileName, /[\\/]|^\./)
  assert.ok(Buffer.byteLength(fileName) <= 255)
  for (const bad of [{ title: '' }, { content: ' ' }, { content: '\u0001' }, { content: '文'.repeat(20001) },
    { kind: 'constructor' }, { kind: '__proto__' }, { title: '字'.repeat(121) }]) {
    await assert.rejects(exportOffice({ title, kind: 'doc', content: '正文', ...bad }), TypeError)
  }
})
