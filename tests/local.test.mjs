import test from 'node:test'
import assert from 'node:assert/strict'
import { executeLocal } from '../server/local.mjs'
const run = (tool, prompt, previousPrompt) => executeLocal({ tool, prompt, previousPrompt })
test('对账兼容表头，全角逗号，分为整数，差异不抵销', () => {
  const report = run('orders', '订单号,应收,实收\nSO1，10.20，10\nSO2,0.1,0.30\nSO3,3,3')
  assert.match(report, /差异 2 笔/)
  assert.match(report, /少收 0.20/)
  assert.match(report, /多收 0.20/)
  assert.match(run('orders', 'A,0.29,0.29'), /差异 0 笔/)
})
test('续聊只看差异和修正', () => {
  const orig = 'SO-101,100,90\nSO-102,80,80'
  const diff = run('orders', '只看差异', orig)
  assert.match(diff, /SO-101/)
  assert.doesNotMatch(diff, /SO-102/)
  assert.match(run('orders', 'SO-101,100,100', orig), /差异 0 笔/)
  assert.match(run('orders', 'SO-101,100,100', orig), /SO-102/)
})
test('无法读取、重复和精度溢出不静默接受', () => {
  for (const p of ['??', '订单号,应收,实收', 'x,1,1\nx,1,2', 'x,0.229,0', 'x,1e3,1'])
    assert.throws(() => run('orders', p))
})
test('会议行动项只取真实记录', () => {
  const r = run('meeting', '结论：周五上线。\n待办：林溪周四验收。')
  assert.match(r, /周五上线/)
  assert.match(r, /林溪周四验收/)
})
test('工单按优先级分组', () => {
  const r = run('tickets', '无法登录控制台\n全部服务中断\n建议增加分类')
  assert.ok(r.indexOf('全部服务中断') < r.indexOf('无法登录控制台'))
  assert.match(r, /建议增加分类/)
})
test('合同初审不虚构条文，仅定位命中原句', () => {
  const r = run('review', '到期自动续约。\n保密三年。')
  assert.match(r, /自动续约/)
  assert.doesNotMatch(r, /无限连带责任/)
  assert.match(run('review', '保密三年。'), /未命中/)
})
test('拒绝未知工具', () => assert.throws(() => run('unknown', '文本')))
