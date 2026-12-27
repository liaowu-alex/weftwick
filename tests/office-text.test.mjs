import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sections, reportMaterial, fromFlow, decodeSource, tableCells } from '../src/office-text.ts'
import { draftOffice } from '../server/office-draft.mjs'

const encode = text => new TextEncoder().encode(text).buffer

test('AC-040 文件导入保留来源、中文与表格内容，统一 UTF-8 BOM 和换行', () => {
  for (const name of ['交接.TXT', '周报.md', '用量.CsV', '投放.tsv']) {
    assert.equal(
      decodeSource(name, encode('\ufeff渠道,区域\r\n甲\t华北\r乙\t海外\n')),
      '文件 · ' + name + '\n渠道,区域\n甲\t华北\n乙\t海外\n',
    )
  }
})

test('AC-040 无法读取、无效类型、空白或超限资料应明确拒绝，不能截断后使用', () => {
  assert.throws(() => decodeSource('图.png', encode('资料')), /支持/)
  assert.throws(() => decodeSource('文件.txt', Uint8Array.of(0xff, 0xe0).buffer), /UTF-8/)
  assert.throws(() => decodeSource('空.MD', encode(' \t\r\n')), /有效文本/)
  assert.throws(() => decodeSource('二进制.csv', encode('文本\0内容')), /有效文本/)
  assert.throws(() => decodeSource('超长.tsv', new ArrayBuffer(80001)), /过大/)
})

test('AC-040 仅带入最后一条有内容的交接意见，空交接回退业务描述', () => {
  const flow = {
    id: '12345678-private-id',
    title: '渠道回顾',
    description: '市场部提出复盘',
    sample: true,
    history: [
      { note: '旧版交接内容', stage: '技术拆解', by: '研发' },
      { note: '等待人工复核', stage: '算法评测', by: '算法' },
      { note: '   ' },
    ],
  }
  const source = fromFlow(flow)
  assert.match(source, /渠道回顾.*12345678.*样例/)
  assert.match(source, /算法评测.*算法\n等待人工复核/)
  assert.doesNotMatch(source, /旧版交接内容|市场部提出复盘|private-id/)
  assert.match(fromFlow({ ...flow, history: [] }), /市场部提出复盘/)
})

test('AC-040 评测汇报来自已交付可见摘要，区分试评与生产，不回写原始材料', () => {
  const flow = { id: '12345678-flow', title: '官网询盘分派', description: '不包含原始需求' }
  const report = {
    id: '09876543-report', datasetId: 'Sample', threshold: 0.85, prompt: '不包含系统指令',
    counts: { correct: 2, total: 2, fp: 0, fn: 0 },
    comparison: {
      previousId: '87654321-old', correctBefore: 1, fixed: ['EN-06'], regressions: [], previousPrompt: '不包含旧版指令',
    },
    rows: [
      { id: 'EN-04', basis: '主动推销', score: 0, sales: false, match: true, text: '不包含原始询盘' },
      { id: 'EN-06', basis: '机构比价', score: 0.95, sales: true, match: true, reason: '不包含内部评测理由' },
    ],
    checks: [{ passed: true }, { passed: false }],
  }
  const before = structuredClone({ flow, report })
  const { source, title, brief } = reportMaterial(flow, report)
  assert.deepEqual({ flow, report }, before)
  assert.match(title, /官网询盘分派/)
  assert.match(brief, /PPT/)
  assert.match(source, /12345678.*09876543/)
  assert.match(source, /87654321.*1\/2.*本轮一致 2\/2/)
  assert.match(source, /EN-04 主动推销 0\.00 人工/)
  assert.match(source, /EN-06 机构比价 0\.95 销售/)
  assert.match(source, /已修正 EN-06/)
  assert.match(source, /0\.85.*规则回放通过 1\/2/)
  assert.match(source, /未连接生产/)
  assert.doesNotMatch(source, /不包含|undefined|null/)
  const first = reportMaterial(flow, { ...report, comparison: undefined })
  assert.doesNotMatch(first.source, /上次交付|已修正|undefined/)
  const legacy = reportMaterial(flow, { ...report, comparison: { ...report.comparison, previousId: undefined } })
  assert.match(legacy.source, /上次交付\s+一致 1\/2/)
  assert.doesNotMatch(legacy.source, /undefined|null/)
})

test('AC-041 工作表保留空首列、空末列、空白行和前导零，公式样式只作为文本', () => {
  assert.deepEqual(tableCells('编号\t地区\t金额\r\n0008\t华东\t\r\n\r\n\t华南\t=2+2\r\n'), [
    ['编号', '地区', '金额'], ['0008', '华东', ''], [''], ['', '华南', '=2+2'],
  ])
})

test('AC-042 二级标题序号与服务端局部改写一致，忽略序言、空标题和三级标题，保留重复标题', async () => {
  const previous = '前言\r\n## 标题  \r\n正文甲\r\n### 小标题\r\n##  \r\n##\t标题\r\n正文乙\r\n## 结尾\r\n正文丙'
  const labels = sections(previous)
  assert.deepEqual(labels, ['标题', '标题', '结尾'])
  const result = await draftOffice({ kind: 'doc', title: '说明', previous, section: 1, brief: '改写第二节' },
    async ({ input }) => {
      assert.equal(input.previous, '##\t标题\r\n正文乙')
      return { revision: '## 变化\n更新乙' }
    })
  assert.equal(result, previous.replace('##\t标题\r\n正文乙', '## 变化\r\n更新乙'))
  assert.deepEqual(sections(result), ['标题', '变化', '结尾'])
})
