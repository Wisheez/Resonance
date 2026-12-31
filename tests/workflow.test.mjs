import test from 'node:test'
import {recordedWriter} from './recorded-writer.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { backup } from 'node:sqlite'
import { Workspace } from '../workflow.mjs'

const goal = '校验项目中的测量值'
const answers = {
  proposal: '提议按井分组，可以用中位数吗？',
  response: '同意按井分组，只统计非空记录。',
  execute: '已完成统计，结果有十条。',
  review: '验收发现缺少单位。'
}

// No real models, Git requests or external projects are involved.
function fixture(t) {
  const base = realpathSync.native(tmpdir())
  const dir = mkdtempSync(path.join(base, 'duodesk-flow-'))
  const calls = [], events = [], snapshots = [], sessions = []
  const deps = {
    executeWriter:recordedWriter,
    detect: () => ({ agy: 'fake-agy', codex: 'fake-codex' }),
    inspectRepo: async cwd => ({ git: true, branch: 'main', root: cwd, dirty: 2, remote: 'org/project' }),
    // The original sequence counts execution reports, not read-only plan or review checks.
    snapshot: async (cwd, phase) => ['before','after'].includes(phase)?{ sequence: snapshots.push(cwd) }:{},
    changes: (before, after) => ({
      files: ['测量结果/表格.csv'],
      summary: '快照 ' + before.sequence + ' 至 ' + after.sequence + ' 发现文件变化。'
    }),
    runAgent: async args => {
      calls.push(args)
      return await ctx.intercept?.(args) ?? answers[args.phase]
    }
  }
  function open(file = ':memory:') {
    const ws = new Workspace(file, e => events.push(structuredClone(e)), deps)
    sessions.push(ws)
    return ws
  }
  const ws = open()
  const ctx = {
    ws, dir, calls, events, snapshots, open,
    phases: () => calls.map(c => c.phase),
    current: () => ws.read(ws.list()[0].id),
    create: (text = goal) => ws.handle({ type: 'create', path: dir, text }),
    act(type, extra) {
      const { id, rev } = ctx.current()
      return ws.handle({ type, id, rev, ...extra })
    }
  }
  t.after(() => {
    for (const session of sessions) session.close()
    const target = realpathSync.native(dir)
    assert.equal(path.dirname(target), base)
    assert.match(path.basename(target), /^duodesk-flow-[\w-]+$/)
    rmSync(target, { recursive: true, force: true })
  })
  return ctx
}

test('Claude Code 可独立提案和验收，写入仍须批准且只给 Codex',async t=>{
  const c=fixture(t)
  c.ws.api.detect=()=>({codex:'fake',claude:'fake'})
  await c.ws.handle({type:'checkClients',manual:'claude'})
  assert.equal(c.events.at(-1).manual,'claude')
  assert.equal(c.events.at(-1).clients.claude,true)
  await c.ws.handle({type:'create',advisor:'claude',text:goal,path:c.dir})
  assert.equal(c.current().advisor,'claude')
  assert.deepEqual(c.calls.map(v=>v.agent),['claude','codex'])
  await c.act('execute',{advisor:'agy'})
  assert.equal(c.calls.length,2)
  await c.act('execute',{confirmed:true,advisor:'agy'})
  assert.deepEqual(c.calls.map(v=>v.agent),['claude','codex','codex','claude'])
  assert.ok(c.calls.every(v=>v.prompt.includes('Claude Code')&&!v.prompt.includes('Antigravity')))
  assert.equal(c.current().state,'reviewed')
})

test('回退后保留较新版任务历史，不能按旧版分工执行',async t=>{
  const c=fixture(t)
  await c.create()
  const task=c.current()
  task.flowVersion=999
  c.ws.persist(task)
  await c.act('execute',{confirmed:true})
  assert.match(c.events.at(-1).message,/新版分工/)
  assert.deepEqual(c.phases(),['proposal','response'])
  assert.equal(c.current().goal,goal)
})

test('不允许通过任务参数把执行者也指定为验收者',async t=>{
  const c=fixture(t)
  for(const advisor of ['codex','other','',null]){
    await c.ws.handle({type:'create',advisor,text:goal,path:c.dir})
    assert.equal(c.events.at(-1).type,'error')
  }
  assert.equal(c.calls.length,0)
})

test('在启动检测失败后可原地重查，创建前复核，不因缺少客户端留下半个任务', async t=>{
  const c=fixture(t)
  c.ws.api.detect=()=>({agy:'',codex:'codex.exe'})
  await c.ws.handle({type:'ready'})
  assert.equal(c.events.at(-1).clients.agy,false)
  await c.create()
  assert.equal(c.ws.list().length,0)
  assert.equal(c.calls.length,0)
  assert.match(c.events.at(-1).message,/Antigravity/)
  c.ws.api.detect=()=>({agy:'agy.exe',codex:'codex.exe'})
  await c.ws.handle({type:'checkClients',manual:'agy'})
  const report=c.events.at(-1)
  assert.equal(report.type,'clients')
  assert.equal(report.clients.agy,true)
  assert.equal(report.manual,'agy')
  assert.equal(c.calls.length,0)
  await c.create()
  assert.equal(c.current().state,'planned')
})

test('执行已回答，文件对比时中断只允许从验收恢复', async t => {
  const c=fixture(t)
  await c.create()
  const scan=c.ws.api.snapshot
  c.ws.api.snapshot=async (cwd,phase)=>{
    if(phase==='after') await c.act('stop')
    return scan(cwd,phase)
  }
  await c.act('execute',{confirmed:true})
  assert.equal(c.current().state,'stopped')
  assert.equal(c.current().retry,'review')
  await c.act('retry')
  assert.deepEqual(c.phases(),['proposal','response','execute','review'])
})

test('讨论完整转发，审批前不得执行，进一步讨论也只进行一问一答', async t => {
  const c = fixture(t)
  await c.create()
  const plan = c.current()
  assert.equal(plan.state, 'planned')
  assert.equal(plan.round, 1)
  assert.equal(c.ws.active, null)
  assert.deepEqual(c.phases(), ['proposal', 'response'])
  assert.ok(c.calls[1].prompt.includes(answers.proposal))
  assert.ok(c.calls[0].prompt.includes(c.dir))
  for (const command of [{ type: 'execute' }, { type: 'execute', confirmed: 'true' },
    { type: 'review' }, { type: 'retry', confirmed: true }, { type: 'unknown' }]) {
    await c.act(command.type, command)
    assert.equal(c.events.at(-1).type, 'error')
    assert.deepEqual(c.current(), plan)
  }
  await c.act('discuss', { text: '请解释缺失值处理' })
  assert.equal(c.current().round, 2)
  assert.equal(c.current().state, 'planned')
  assert.deepEqual(c.phases(), ['proposal', 'response', 'proposal', 'response'])
  assert.ok(c.calls[2].prompt.includes(answers.response))
  assert.ok(c.calls[3].prompt.includes('请解释缺失值处理'))
  assert.equal(c.snapshots.length, 0)
})

test('一次批准仅执行一次，自动唤醒独立验收并传递实际范围、答复及变更路径', async t => {
  const c = fixture(t)
  c.intercept = ({ phase, onEvent }) => {
    if (phase === 'review') onEvent({ kind: 'activity', text: '阅读文件', evidence: true,readPath:'测量结果/表格.csv' })
  }
  await c.create()
  await c.act('execute', { confirmed: true, text: '只生成一张表' })
  assert.deepEqual(c.phases(), ['proposal', 'response', 'execute', 'review'])
  assert.deepEqual(c.calls.map(a => a.agent), ['agy', 'codex', 'codex', 'agy'])
  assert.ok(c.calls.every(a => a.cwd === c.dir && a.prompt.includes(goal)))
  assert.deepEqual(c.snapshots, [c.dir, c.dir])
  for (const call of c.calls.slice(2)) {
    for (const input of [answers.proposal, answers.response, '只生成一张表'])
      assert.ok(call.prompt.includes(input), call.phase + ' 缺少 ' + input)
  }
  const review = c.calls.at(-1).prompt
  for (const input of [answers.execute, '快照 1 至 2', '测量结果/表格.csv'])
    assert.ok(review.includes(input), '验收缺少 ' + input)
  const task = c.current()
  assert.equal(task.round, 1)
  assert.equal(task.state, 'reviewed')
  assert.equal(c.ws.active, null)
  assert.equal(task.entries.filter(e => e.kind === 'warning').length, 0)
  assert.deepEqual(task.entries.filter(e => e.kind === 'answer').map(e => e.text), Object.values(answers))
  assert.deepEqual(task.entries.find(e => e.kind === 'files').files, ['测量结果/表格.csv'])
  assert.ok(c.events.some(e => e.type === 'focus'))
  await c.act('execute')
  assert.equal(c.events.at(-1).type, 'error')
  await c.act('execute', { confirmed: true, text: '补充表头的单位' })
  assert.equal(c.current().round, 2)
  assert.deepEqual(c.phases().slice(4), ['execute', 'review'])
  assert.ok(c.calls[4].prompt.includes(answers.review))
  assert.ok(c.calls[4].prompt.includes('补充表头的单位'))
})

test('验收只有自述和目录查看时警告，选择单独复验不再调用执行者', async t => {
  const c = fixture(t)
  c.intercept = ({ phase, onEvent }) => {
    if (phase === 'review') {
      onEvent({ kind: 'activity', text: '查看目录' })
      return '自述通过'
    }
  }
  await c.create()
  await c.act('execute', { confirmed: true })
  assert.ok(c.current().entries.some(e => e.kind === 'warning' && /读取/.test(e.title + e.text)))
  await c.act('review')
  assert.deepEqual(c.phases(), ['proposal', 'response', 'execute', 'review', 'review'])
  assert.equal(c.current().state, 'reviewed')
  assert.equal(c.current().round, 2)
})

test('并行请求、重复点击和过期的批准都不能触发第二次执行', async t => {
  const c = fixture(t)
  await c.create()
  const { id, rev } = c.current()
  const message = { id, rev, type: 'execute', confirmed: true }
  const first = c.ws.handle(message)
  await c.ws.handle(message)
  assert.equal(c.events.at(-1).type, 'error')
  await first
  await c.ws.handle(message)
  assert.equal(c.events.at(-1).type, 'error')
  assert.equal(c.current().state, 'reviewed')
  assert.deepEqual(c.phases(), ['proposal', 'response', 'execute', 'review'])
})

test('回应和验收中断只重试失败阶段，不重做提案和已成功的执行', async t => {
  const c = fixture(t)
  const failures = new Set(['response', 'review'])
  c.intercept = ({ phase }) => {
    if (failures.delete(phase)) throw new Error('连接中断')
  }
  await c.create()
  assert.equal(c.current().state, 'failed')
  assert.equal(c.current().retry, 'response')
  await c.act('execute', { confirmed: true })
  assert.equal(c.events.at(-1).type, 'error')
  await c.act('retry')
  assert.equal(c.current().state, 'planned')
  await c.act('execute', { confirmed: true })
  assert.equal(c.current().retry, 'review')
  await c.act('retry')
  assert.equal(c.current().state, 'reviewed')
  assert.deepEqual(c.phases(), ['proposal', 'response', 'response', 'execute', 'review', 'review'])
})

test('执行没有完整回答时不自动验收，用户可选择只核对已有成果', async t => {
  const c = fixture(t)
  c.intercept = ({ phase }) => phase === 'execute' ? '   ' : undefined
  await c.create()
  await c.act('execute', { confirmed: true })
  assert.equal(c.current().state, 'failed')
  assert.equal(c.current().retry, 'execute')
  assert.deepEqual(c.phases(), ['proposal', 'response', 'execute'])
  assert.ok(c.current().entries.some(e => e.kind === 'files'))
  await c.act('retry')
  assert.equal(c.events.at(-1).type, 'error')
  await c.act('review', { text: '只检查已生成的文件' })
  assert.deepEqual(c.phases(), ['proposal', 'response', 'execute', 'review'])
  assert.ok(c.calls.at(-1).prompt.includes('只检查已生成的文件'))
  assert.equal(c.current().state, 'reviewed')
})

test('拒绝空目标、无效路径与超长内容，敏感字段不进入存档或下一个阶段', async t => {
  const c = fixture(t)
  for (const params of [{ text: '   ' }, { text: 'x'.repeat(4501) }, { text: 'x\0x' },
    { path: 'relative' }, { path: path.parse(c.dir).root }, { path: path.join(c.dir, 'missing') }]) {
    await c.ws.handle({ type: 'create', text: goal, path: c.dir, ...params })
    assert.equal(c.events.at(-1).type, 'error')
  }
  assert.equal(c.ws.list().length, 0)
  assert.equal(c.calls.length, 0)
  c.intercept = ({ phase, onEvent }) => {
    if (phase !== 'proposal') return
    onEvent({ kind: 'progress', text: 'password=HIDDEN_ACTIVITY' })
    return 'Authorization: Bearer HIDDEN_ANSWER'
  }
  await c.create('核实报告 token=HIDDEN_INPUT')
  assert.equal(c.current().state, 'planned')
  assert.doesNotMatch(JSON.stringify([c.current(), c.events, c.calls.map(a => a.prompt)]), /HIDDEN_/)
})

test('主动停止保留部分修改提醒，模拟运行时重启后不得自动继续，重试执行必须再次批准', async t => {
  const c = fixture(t)
  const started = Promise.withResolvers()
  c.intercept = ({ phase, signal, onEvent }) => {
    if (phase !== 'execute') return
    onEvent({ kind: 'progress', text: '当前正在检查输入' })
    started.resolve()
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  }
  await c.create()
  const inFlight = c.act('execute', { confirmed: true })
  await started.promise
  assert.equal(c.current().state, 'execute')
  assert.equal(c.current().entries.at(-1).step.items.at(-1).text, '当前正在检查输入')
  const db = path.join(c.dir, 'interrupted.sqlite')
  await backup(c.ws.db, db)
  await c.act('stop')
  await inFlight
  assert.ok(c.calls.at(-1).signal.aborted)
  assert.equal(c.current().state, 'stopped')
  assert.ok(c.current().entries.some(e => e.kind === 'files'))
  const recovered = c.open(db)
  const { id, state, rev, retry, entries } = recovered.read(c.current().id)
  assert.equal(state, 'stopped')
  assert.equal(retry, 'execute')
  assert.equal(entries.at(-1).kind, 'warning')
  assert.deepEqual(c.phases(), ['proposal', 'response', 'execute'])
  await recovered.handle({ type: 'retry', id, rev })
  assert.equal(c.events.at(-1).type, 'error')
  c.intercept = null
  await recovered.handle({ type: 'retry', id, rev, confirmed: true })
  assert.equal(recovered.read(id).state, 'reviewed')
  assert.deepEqual(c.phases(), ['proposal', 'response', 'execute', 'execute', 'review'])
})

test('结束任务不可继续，重启后历史、按正文搜索、按项目搜索和打开旧记录可用', async t => {
  const c = fixture(t)
  await c.create('第一项 DeltaChecks')
  await c.act('finish', { text: '无需继续' })
  const task = c.current()
  assert.equal(task.state, 'closed')
  for (const type of ['execute', 'discuss', 'review', 'retry']) {
    await c.act(type, { confirmed: true })
    assert.equal(c.events.at(-1).type, 'error')
  }
  assert.deepEqual(c.phases(), ['proposal', 'response'])
  await c.create('第二项')
  const recent = c.current().id
  const db = path.join(c.dir, 'history.sqlite')
  await backup(c.ws.db, db)
  const restored = c.open(db)
  await restored.handle({ type: 'ready' })
  const init = c.events.find(e => e.type === 'init')
  assert.deepEqual(init.tasks.map(e => e.id), [recent, task.id])
  assert.equal(init.busy, null)
  for (const [text, ids] of [['deltachecks', [task.id]], ['无需继续', [task.id]],
    ['duodesk-flow-', [recent, task.id]], ['中位数', [recent, task.id]], ['不存在的词', []]]) {
    await restored.handle({ type: 'search', text })
    assert.deepEqual(c.events.at(-1).ids.sort(), ids.sort())
  }
  await restored.handle({ type: 'open', id: task.id })
  assert.deepEqual(c.events.at(-1).task, task)
  assert.equal(c.calls.length, 4)
})
