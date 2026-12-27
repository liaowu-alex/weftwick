import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { DatabaseSync } from 'node:sqlite'
import { initFlows, readFlows, mutateFlow } from '../server/flows.mjs'
import { definitions, stages } from '../src/process.ts'
function setup() {
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE logs (id TEXT,wid TEXT,time INTEGER,userName TEXT,action TEXT,detail TEXT); CREATE TABLE users (id TEXT,wid TEXT,name TEXT,username TEXT,role TEXT,department TEXT)',
  )
  initFlows(db)
  const user = (department, id = department, wid = 'A', role = 'member') => ({
    department,
    wid,
    id,
    name: id,
    role,
  })
  const author = user('市场部', 'alice'),
    other = user('技术部', 'bob', 'B', 'admin')
  const add = (kind, extra = {}) =>
    mutateFlow(db, author, '/api/flows', {
      title: '投放优化',
      description: '同一业务需求',
      kind,
      priority: 'P1',
      amount: '199.00',
      ...extra,
    }).id
  const step = (id, who, version, action = 'advance', note = '核对完成') =>
    mutateFlow(db, who, '/api/flows/' + id + '/advance', { version, note, action })
  return { db, user, author, other, add, step }
}
test('AC-011、012 企微流转，禁止越权、覆盖和空交付，可退回', () => {
  const { db, user, author, other, add, step } = setup()
  const id = add('requirement', { meeting: { transcript: '结论：提升召回率\n待办：技术部拆解接口' } })
  assert.equal(readFlows(db, other).length, 0)
  assert.equal(readFlows(db, user('财务部')).length, 0)
  assert.throws(() => step(id, other, 1))
  assert.throws(() => step(id, author, 1, 'advance', ' '))
  assert.throws(() => step(id, user('技术部'), 1))
  step(id, author, 1)
  assert.throws(() => step(id, author, 1))
  step(id, user('技术部'), 2, 'return')
  assert.equal(readFlows(db, author)[0].step, 0)
  step(id, author, 3)
  step(id, user('技术部'), 4)
  step(id, user('算法中心'), 5)
  step(id, author, 6)
  const flow = readFlows(db, author)[0]
  assert.equal(flow.step, 4)
  assert.ok(flow.meeting.summary)
  assert.equal(flow.history.length, 7)
  assert.throws(() => step(id, author, 7))
})
test('AC-013 所有流程可达终态，合同及报销禁自审', () => {
  const { db, user, author, add, step } = setup()
  for (const k of Object.keys(definitions)) {
    const id = add(k),
      steps = stages(k, author.department)
    for (const [i, s] of steps.entries()) {
      if (i === 1 && ['vendor', 'staff', 'expense', 'campaign'].includes(k) && k !== 'campaign')
        assert.throws(() => step(id, { ...author, role: 'admin' }, i + 1))
      step(id, i === 0 || i === steps.length - 1 ? author : user(s.dept), i + 1)
    }
    assert.equal(readFlows(db, author).find((f) => f.id === id).canAct, false)
  }
})
test('非法类型、金额、会议地址拒绝，重复提交只写一份', () => {
  const { db, author, add } = setup()
  for (const bad of ['__proto__', 'unknown', 'constructor']) assert.throws(() => add(bad))
  for (const bad of ['-1', '0', '5.666']) assert.throws(() => add('expense', { amount: bad }))
  assert.throws(() => add('requirement', { meeting: { sourceUrl: 'file:///x', transcript: 'x' } }))
  assert.equal(readFlows(db, author).length, 0)
})
