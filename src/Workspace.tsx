import { departments } from './process'
import { useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  MessagesSquare,
  Plus,
  LockKeyhole,
  Settings2,
  Server,
  CircuitBoard,
  UsersRound,
  ScrollText,
  ShieldCheck,
  ChevronRight,
} from 'lucide-react'
import { type Control, type Role, type Modal, type EngineId, type Tool, roles, roleHelp, tools } from './data'
import { Avatar, Head, Icon, SearchBox, Empty, Panel, usePages } from './ui'
import { Picker } from './Picker'
export function Agents({ c }: { c: Control }) {
  const [q, set] = useState('')
  const s = c.s,
    admin = s.me.role === 'admin'
  const items = s.agents.filter(
    (a) => (admin || a.enabled) && (a.name + a.description).toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <Head title="智能体" info="选择团队提供的智能体，发起一项独立任务。">
        <button className="plain link" onClick={() => c.nav('chat')}>
          <MessagesSquare aria-hidden /> 和 Hermes 对话
        </button>
        {admin && (
          <button className="primary" onClick={() => c.open({ type: 'addAgent' })}>
            <Plus />
            新建智能体
          </button>
        )}
      </Head>
      <div className="agent-search">
        <SearchBox value={q} set={set} hint="搜索名称或用途" />
        <span>共 {items.length} 个</span>
      </div>
      <div className="catalog">
        {items.map((a) => (
          <article key={a.id} className="box">
            <div className="inline">
              <Icon tool={a.tool} big />
              <div>
                <h2>{a.name}</h2>
                <span className="muted">
                  {a.engine === 'local' ? '本地规则' : a.engine} ·{' '}
                  {a.enabled ? (a.approval ? '需审批' : '直接执行') : '已停用'}
                </span>
              </div>
              {admin && (
                <button
                  aria-label={'管理' + a.name}
                  className="square plain end"
                  onClick={() => c.open({ type: 'config', agent: a })}
                >
                  <Settings2 />
                </button>
              )}
            </div>
            <p>{a.description || tools[a.tool].hint}</p>
            <footer>
              <small>{s.runs.filter((r) => r.agentId === a.id).length} 次调用</small>
              <button
                className="plain link"
                disabled={!a.enabled}
                onClick={() => c.open({ type: 'new', agent: a.id })}
              >
                发起任务 <ArrowUpRight />
              </button>
            </footer>
          </article>
        ))}
      </div>
      {!items.length && <Empty />}
    </>
  )
}
export function Members({ c }: { c: Control }) {
  const [q, set] = useState('')
  const rows = c.s.members.filter((u) =>
    (u.name + u.username + u.department + roles[u.role]).toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <Head title="成员与权限" info="角色决定成员能查看哪些任务，以及谁可以审批或更改工作区。">
        <button className="primary" onClick={() => c.open({ type: 'addUser' })}>
          <Plus />
          添加成员
        </button>
      </Head>
      <div className="box">
        <div className="filters">
          <SearchBox value={q} set={set} hint="搜索姓名、账号或角色" />
          <span className="muted">{rows.length} 位成员</span>
        </div>
        <div className="overflow">
          <table>
            <thead>
              <tr>
                <th>成员</th>
                <th>账号</th>
                <th>部门</th>
                <th>工作区角色</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="inline">
                      <Avatar name={u.name} />
                      {u.name}
                      {u.id === c.s.me.id && <small>你</small>}
                    </div>
                  </td>
                  <td>{u.username}</td>
                  <td>{u.department}</td>
                  <td>
                    <div className="inline">
                      <ShieldCheck size={15} />
                      {roles[u.role]}
                    </div>
                  </td>
                  <td>
                    {c.s.me.id !== u.id ? (
                      <button className="link plain" onClick={() => c.open({ type: 'role', user: u })}>
                        调整权限
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty />}
      </div>
      <div className="roles">
        {(Object.keys(roles) as Role[]).map((r) => (
          <div key={r}>
            <b>{roles[r]}</b>
            <p>{roleHelp[r]}</p>
          </div>
        ))}
      </div>
    </>
  )
}
export function Engines({ c }: { c: Control }) {
  const descriptions = {
    local: '直接处理粘贴的文本。八种固定规则均在本机执行，不会调用大模型。',
    hermes: '经第一版 HA 网关接续会话，使用服务端令牌。通过审批后才会发出请求。',
    opencode: '经第二版 Service 绑定执行节点，按会话获取已完成的输出。需可信的内网网关。',
  }
  return (
    <>
      <Head title="运行环境" info="以下仅显示服务端配置状态。实际连通性和模型结果以执行记录为准。" />
      <div className="box env">
        <div>
          <span className="agent-icon orders big"><MessagesSquare /></span>
          <div>
            <h2>Hermes Agent · 本机</h2>
            <p>AI 对话和技能提炼使用本机 SDK 与 Ollama 的 Qwen3 4B。安装检查不调用模型。</p>
          </div>
          <span className={'badge end ' + (c.s.hermesInstalled ? 'success' : 'rejected')}>
            <i />{c.s.hermesInstalled ? '已安装' : '未就绪'}
          </span>
        </div>
        {c.s.engines.map((e) => (
          <div key={e.id}>
            <span className="agent-icon orders big">{e.id === 'local' ? <CircuitBoard /> : <Server />}</span>
            <div>
              <h2>
                {e.id === 'local' ? '本地规则引擎' : e.id === 'hermes' ? 'Hermes HA' : 'OpenCode Service'}
              </h2>
              <p>{descriptions[e.id]}</p>
            </div>
            <span className={'badge end ' + (e.configured ? 'success' : 'rejected')}>
              <i />
              {e.configured ? '已配置' : '未配置'}
            </span>
          </div>
        ))}
      </div>
      <section className="notes">
        <h2>接入云端智能体</h2>
        <p>
          运维人员在服务端配置网关地址与凭据并重启。环境可用后，在「智能体」中新建一个智能体并选择对应引擎。远程任务每一轮都由其他负责人审批。
        </p>
        <p>请先用非敏感材料验证目标工作区、用户隔离与返回结果。接口和配置见项目中的 docs/engines.md。</p>
      </section>
    </>
  )
}
export function Audit({ c }: { c: Control }) {
  const [q, set] = useState('')
  const { slice, reset, footer } = usePages(
    c.s.logs.filter((l) => (l.action + l.userName + l.detail).toLowerCase().includes(q.trim().toLowerCase())),
  )
  return (
    <>
      <Head title="审计日志" info="工作区最近 500 条操作，按时间倒序排列。" />
      <section className="box">
        <div className="filters">
          <SearchBox
            value={q}
            set={(v) => {
              set(v)
              reset()
            }}
            hint="搜索成员、事件或任务编号"
          />
        </div>
        <div className="overflow">
          <table className="logs">
            <thead>
              <tr>
                <th>时间</th>
                <th>操作人</th>
                <th>事件</th>
                <th>详情</th>
              </tr>
            </thead>
            <tbody>
              {slice.map((l) => (
                <tr key={l.id}>
                  <td className="date">{new Date(l.time).toLocaleString('sv-SE')}</td>
                  <td>{l.userName}</td>
                  <td>{l.action}</td>
                  <td>{l.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!slice.length && <Empty />}
        {footer}
      </section>
    </>
  )
}
export function AdminForm({ c, m, close }: { c: Control; m: Modal; close: () => void }) {
  const [department, setDept] = useState(m.type === 'role' ? m.user.department : '运营部')
  const [role, setRole] = useState<Role>(m.type === 'role' ? m.user.role : 'member')
  const [engine, setEngine] = useState<EngineId>('local'),
    [tool, setTool] = useState<Tool>('orders'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError('')
    try {
      if (m.type === 'role')
        await c.mutate('members/' + m.user.id + '/role', { role, department }, '成员角色已更新')
      if (m.type === 'addUser') await c.mutate('members', { ...fields, role, department }, '成员已添加')
      if (m.type === 'addAgent')
        await c.mutate(
          'agents',
          { ...fields, tool, engine, approval: engine !== 'local' || fields.approval === 'on' },
          '智能体已创建',
        )
      if (m.type === 'config')
        await c.mutate('agents/' + m.agent.id + '/toggle', {}, m.agent.enabled ? '已停用' : '已启用')
      close()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const isToggle = m.type === 'config',
    title =
      m.type === 'addAgent'
        ? '新建智能体'
        : m.type === 'addUser'
          ? '添加成员'
          : m.type === 'role'
            ? '修改 ' + m.user.name + ' 的权限'
            : isToggle
              ? m.agent.name
              : ''
  return (
    <Panel title={title} close={close}>
      <form onSubmit={send}>
        <div className="fields">
          {m.type === 'addUser' && (
            <>
              <label>
                姓名
                <input autoComplete="off" name="name" required maxLength={40} />
              </label>
              <label>
                登录账号
                <input
                  autoComplete="off"
                  name="username"
                  placeholder="3–32 位，英文、数字或 ._-"
                  required
                  minLength={3}
                  maxLength={32}
                />
              </label>
              <label>
                初始密码
                <input
                  name="password"
                  placeholder="至少 8 位"
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                />
              </label>
            </>
          )}
          {(m.type === 'addUser' || m.type === 'role') && (
            <>
              <div>
                所属部门
                <Picker
                  label="所属部门"
                  value={department}
                  onChange={setDept}
                  choices={departments.map((id) => ({ id, label: id }))}
                />
              </div>
              <div>
                工作区角色
                <Picker
                  label="工作区角色"
                  value={role}
                  onChange={(v) => setRole(v as Role)}
                  choices={Object.entries(roles).map(([id, label]) => ({ id, label }))}
                />
              </div>
              <p className="callout">{roleHelp[role]}</p>
            </>
          )}
          {m.type === 'addAgent' && (
            <>
              <label>
                名称
                <input name="name" required maxLength={40} placeholder="例如，采购合同检查" />
              </label>
              <label>
                用途
                <input name="description" maxLength={300} placeholder="帮助同事确定何时使用" />
              </label>
              <div>
                执行引擎
                <Picker
                  label="执行引擎"
                  value={engine}
                  onChange={(v) => setEngine(v as EngineId)}
                  choices={c.s.engines
                    .filter((e) => e.configured)
                    .map((e) => ({ id: e.id, label: e.id === 'local' ? '本地规则引擎' : e.name }))}
                />
              </div>
              {engine === 'local' ? (
                <>
                  <div>
                    处理规则
                    <Picker
                      label="处理规则"
                      value={tool}
                      onChange={(v) => setTool(v as Tool)}
                      choices={Object.entries(tools).map(([id, t]) => ({ id, label: t.name }))}
                    />
                  </div>
                  <p className="muted">{tools[tool].hint} 本地规则固定，远程引擎须在运行环境中完成配置。</p>
                  <label className="checkbox">
                    <input type="checkbox" name="approval" />
                    执行前需要其他负责人审批
                  </label>
                </>
              ) : (
                <>
                  <label>
                    智能体指令
                    <textarea rows={5} name="instructions" required maxLength={4000} />
                  </label>
                  <p className="callout">远程任务逐轮审批。指令会随输入发往对应服务，请勿填写凭据。</p>
                </>
              )}
            </>
          )}
          {isToggle && (
            <>
              <p>{m.agent.description}</p>
              <p>{m.agent.engine === 'local' ? tools[m.agent.tool].hint : m.agent.instructions}</p>
              <p className="callout">
                {m.agent.enabled
                  ? '停用后将不再接收新任务，待审批的任务也无法获准执行。已完成的记录仍然保留。'
                  : '重新启用后，工作区成员可以发起任务。'}
              </p>
            </>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="form-actions">
          <button type="button" onClick={close}>
            取消
          </button>
          <button
            disabled={busy || (m.type === 'role' && role === m.user.role && department === m.user.department)}
            className={isToggle && m.agent.enabled ? 'danger' : 'primary'}
          >
            {isToggle
              ? m.agent.enabled
                ? '停用智能体'
                : '重新启用'
              : m.type === 'addAgent'
                ? '创建智能体'
                : m.type === 'role'
                  ? '保存更改'
                  : '添加成员'}
          </button>
        </footer>
      </form>
    </Panel>
  )
}
export function Help({ c, close }: { c: Control; close: () => void }) {
  return (
    <Panel title="使用指南" sub="Weftwick 织台" close={close}>
      <div className="fields guide">
        <h3><MessagesSquare />与 Hermes 对话</h3>
        <p>打开「AI 对话」直接提问，历史会话仅自己可见。想复用同事的方法，可先在「技能库」选用已发布的版本。</p>
        <p>在「AI 办公」找到自己参与的已解决意见，点「提炼为技能」。核对步骤并去除项目细节，提交后由另一位审批员或管理员审核。</p>
        <h3>
          <ScrollText />
          从一份对账单开始
        </h3>
        <p>
          选择订单对账助手，粘贴三列数据或载入示例。得到结果后，继续输入「只看差异」，或者用同一个订单号修正金额。
        </p>
        <h3>
          <UsersRound />
          交给另一人审批
        </h3>
        <p>
          合同初审助手和远程智能体需要审批。另一位管理员或审批员核对内容、填写原因，再批准或驳回。发起人可在任务记录里查看进度。
        </p>
        <h3>
          <LockKeyhole />
          哪些数据会离开本机
        </h3>
        <p>本地规则不调用模型。远程任务通过审批后，原文和指令会交给配置的服务。历史样例使用虚构数据。</p>
      </div>
      <footer className="form-actions">
        <button className="primary" onClick={() => c.open({ type: 'new' })}>
          发起任务
          <ChevronRight />
        </button>
      </footer>
    </Panel>
  )
}
