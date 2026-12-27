import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../server/analysis.mjs'

const use = (tool, prompt, history = []) => analyze({ tool, prompt, history })

test('研发需求保留原文、补充缺项且不会凭空指定执行人', () => {
  const brief = use('brief', '技术：接入推荐 API\n指标：点击率达到 5%\n预算待确认', [
    '目标：优化推荐\n用户：首购客户',
  ])
  for (const text of [
    '技术：接入推荐 API',
    '指标：点击率达到 5%',
    '目标：优化推荐',
    '用户：首购客户',
    '预算待确认',
  ])
    assert.ok(brief.includes(text))
  assert.match(brief, /待补充[^\n]*执行人/)
  const complete = use('brief', '执行人：吴越', [
    '目标：优化推荐\n用户：首购客户\n技术：接入 API\n指标：点击率 5%',
  ])
  assert.doesNotMatch(complete, /待补充[^\n]*执行人/)
})

test('渠道比率使用总数重算，保留每行，零分母不显示伪数字', () => {
  const result = use('campaign', '渠道,花费,展现,点击,成交,收入\n站点B,25,100,20,10,50\n空,0,0,0,0,0', [
    '渠道，花费，展现，点击，成交，收入\n站点A，75，900，80，15，350',
  ])
  assert.match(result, /站点B.*CTR 20.00%.*CVR 50.00%.*ROAS 2.00/)
  assert.match(result, /合计.*CTR 10.00%.*CVR 25.00%.*ROAS 4.00/)
  assert.match(result, /空.*CTR —.*CVR —.*ROAS —/)
  assert.doesNotMatch(result, /NaN|Infinity/)
})

test('评测对比基线，展示百分点、耗时和成本的绝对及相对差', () => {
  const report = use('benchmark', 'b,100,90,300,1.25', [
    '版本,样本数,通过数,P95毫秒,千次成本\na,100,80,400,1.00',
  ])
  assert.match(report, /\+10.00 个百分点.*\+12.50%/)
  assert.match(report, /-100.00 毫秒.*-25.00%/)
  assert.match(report, /\+0.25.*\+25.00%/)
  assert.match(report, /样本口径/)
  const zero = use('benchmark', 'a,10,0,0,0\nb,20,12,100,2.01')
  assert.match(zero, /样本数不同/)
  assert.doesNotMatch(zero, /NaN|Infinity/)
})

test('报销按首张有效票汇总，重复票不计，金额按分精算', () => {
  const report = use('receipts', '发票号,费用类型,金额\n001,住宿,999\n002,交通,0.20\n003,住宿,10.00', [
    '001,交通,0.10',
  ])
  assert.match(report, /重复.*001/)
  assert.match(report, /交通.*0.30/)
  assert.match(report, /住宿.*10.00/)
  assert.match(report, /合计.*10.30/)
  assert.match(report, /不计/)
})

test('不合法明细禁止生成部分结果', () => {
  for (const [tool, prompt] of [
    ['campaign', '渠道,花费,展现,点击,成交,收入'],
    ['campaign', 'a,12,4,3,1,4\nb,1,x,2,1,4'],
    ['campaign', 'a,NaN,1,1,1,1'],
    ['campaign', 'a,1,1,2,1,4'],
    ['campaign', 'a,1,3,1,2,4'],
    ['benchmark', 'v1,0,0,1,2'],
    ['benchmark', 'v1,2,3,1,2'],
    ['benchmark', 'v1,2,2,1,1\nv1,2,2,3,4'],
    ['receipts', 'a,交通,-1'],
    ['receipts', 'a,交通,0.123'],
    ['receipts', ',交通,2'],
    ['brief', '   '],
    ['unknown', '输入'],
  ])
    assert.throws(() => use(tool, prompt))
})

test('显式字段优先，未指定执行人仍提示补充', () => {
  const result = use('brief', '目标：提高用户转化率\n执行人：待定')
  assert.equal(result.split('目标：提高用户转化率').length, 2)
  assert.match(result, /待补充.*用户.*指标.*执行人/)
  assert.match(result, /执行人：待定/)
})

test('带引号的渠道、数量差异和零基线', () => {
  const report = use('campaign', '"搜索,海外",0.1,3,1,1,0.2')
  assert.match(report, /搜索,海外.*CTR 33.33%.*ROAS 2.00/)
  const bench = use('benchmark', 'v1,3,1,1,0.2\nv2,4,2,2,0.3')
  assert.match(bench, /\+16.67 个百分点.*\+50.00%/)
})
