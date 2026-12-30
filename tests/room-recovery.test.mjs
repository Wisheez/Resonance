import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Workspace } from '../workflow.mjs'
import { Rooms } from '../rooms.mjs'

// Run the real room, SQLite, prompt and export logic. No external client starts.
function desk(t, fail = []) {
  const events = [], calls = []
  let room
  const app = new Workspace(':memory:', message => {
    const event = structuredClone(message)
    events.push(event)
    if (event.type === 'task') room = event.task
  }, {
    detect: () => ({ agy: 'mock', codex: 'mock' }),
    runAgent: async ({agent, prompt, model}) => {
      calls.push({agent, prompt, model})
      if (fail.includes(calls.length)) throw new Error('断线')
      return agent + '-答复-' + calls.length
    }
  })
  t.after(() => app.close())
  const send = async (type, fields = {}) => {
    await app.handle({id:room?.id, rev:room?.rev, type, ...fields})
    return room
  }
  const start = () => send('room.create', {path:process.cwd(), text:'研究什么？'})
  const memory = text => send('room.memory', {confirmed:true, text})
  return {start, send, memory, calls, events}
}

for (const type of ['room.next','room.summary','room.verify','room.redo','room.handoff']) {
  test('中断后 ' + type + ' 不得覆盖未完成的发言或转交执行', async t => {
    const d = desk(t, [2])
    const room = await d.start()
    assert.equal(room.state, 'halted')
    const answer = room.entries.find(e => e.kind === 'answer')
    const after = await d.send(type, {text:'另一件事', entry:answer.id})
    assert.equal(d.events.at(-1).type, 'error')
    assert.equal(after.rev, room.rev)
    assert.equal(d.calls.length, 2)
    const retried = await d.send('room.retry')
    assert.equal(retried.state, 'listening')
    assert.deepEqual(d.calls.map(c => c.agent), ['agy','codex','codex'])
  })
}

test('放弃须明确确认，保留答复、标注和记录，等主持人发起新一轮', async t => {
  const d = desk(t, [2])
  const room = await d.start()
  const answer = room.entries.find(e => e.kind === 'answer')
  await d.send('room.mark', {entry:answer.id, tag:'存在争议', star:true})
  await d.send('room.export')
  assert.match(d.events.at(-1).text, /agy-答复-1/)
  const branch = await d.send('room.branch', {entry:answer.id})
  assert.equal(branch.state, 'listening')
  await d.send('open', {id:room.id})
  const blocked = await d.send('room.discard')
  assert.equal(blocked.state, 'halted')
  assert.equal(d.events.at(-1).type, 'error')
  const next = await d.send('room.discard', {confirmed:true})
  assert.equal(next.state, 'listening')
  assert.equal(next.job, null)
  assert.equal(next.entries.at(-1).kind, 'warning')
  assert.match(next.entries.at(-1).title, /放弃/)
  assert.equal(next.entries.find(e => e.id === answer.id).star, true)
  assert.equal(next.entries.find(e => e.id === answer.id).tag, '存在争议')
  await d.send('room.retry')
  assert.equal(d.events.at(-1).type, 'error')
  assert.equal(d.calls.length, 2)
  await d.send('room.next', {continue:true})
  assert.deepEqual(d.calls.slice(2).map(c => c.agent), ['codex','agy'])
})

test('首轮重试和连续重答只使用开场时已确认且尚未删除的记忆', async t => {
  const d = desk(t, [4])
  await d.start()
  await d.memory('保留的背景')
  await d.memory('撤回的背景')
  const room = await d.start()
  assert.match(d.calls[3].prompt, /保留的背景/)
  assert.match(d.calls[3].prompt, /撤回的背景/)
  const first = room.entries.find(e => e.who === 'agy')
  await d.memory(first.text)
  await d.send('room.memory', {confirmed:true, remove:room.memories.find(m => m.text === '撤回的背景').id})
  await d.send('room.settings', {models:{codex:'new-model'}})
  let updated = await d.send('room.retry')
  assert.equal(d.calls[4].model, 'new-model')
  for (let i = 0; i < 2; i++) {
    const answer = updated.entries.find(e => e.who === 'codex' && !e.superseded)
    updated = await d.send('room.redo', {entry:answer.id})
  }
  for (const call of d.calls.slice(4)) {
    assert.match(call.prompt, /保留的背景/)
    assert.doesNotMatch(call.prompt, /撤回的背景|agy-答复-3/)
  }
  await d.send('room.next', {text:'正常使用近期记忆', target:'codex'})
  assert.match(d.calls.at(-1).prompt, /项目记忆[^]*agy-答复-3/)
})

test('跨轮连续重答沿用原始上下文，纪要、分支和下一轮的发言顺序不变', async t => {
  const d = desk(t)
  await d.start()
  let room = await d.send('room.next', {text:'核对原始问题'})
  let answer = room.entries.at(-1)
  await d.send('room.next', {text:'未来问题'})
  for (let i = 0; i < 2; i++) {
    room = await d.send('room.redo', {entry:answer.id})
    answer = room.entries.find(e => e.replaces === answer.id)
    assert.match(d.calls.at(-1).prompt, /核对原始问题/)
    assert.match(d.calls.at(-1).prompt, /codex-答复-3/)
    assert.doesNotMatch(d.calls.at(-1).prompt, /未来问题|agy-答复-[47]/)
  }
  assert.equal(answer.round, 2)
  assert.equal(room.calls.at(-1).round, 2)
  assert.equal(room.round, 3)
  await d.send('room.export')
  const md = d.events.at(-1).text
  assert.match(md, /第 2 轮[^]*agy-答复-8[^]*第 3 轮[^]*未来问题/)
  assert.doesNotMatch(md, /agy-答复-[47]/)
  const branch = await d.send('room.branch', {entry:answer.id})
  assert.equal(branch.round, 2)
  assert.ok(!branch.entries.some(e => e.text === '未来问题'))
  await d.send('room.next', {continue:true})
  assert.deepEqual(d.calls.slice(-2).map(c => c.agent), ['agy','codex'])
  await d.send('open', {id:room.id})
  await d.send('room.next', {continue:true})
  assert.deepEqual(d.calls.slice(-2).map(c => c.agent), ['codex','agy'])
})

test('单人提问后从阶段总结的请求处分支，双人轮次交替不中断', async t => {
  const d = desk(t)
  await d.start()
  await d.send('room.next', {text:'仅请一人核对', target:'codex'})
  const summary = await d.send('room.summary')
  await d.send('room.branch', {entry:summary.entries.at(-2).id})
  await d.send('room.next', {continue:true})
  assert.deepEqual(d.calls.slice(-2).map(c => c.agent), ['codex','agy'])
})

test('最后一条答复已保存时中断，重启后直接等待主持人，不要求重试或放弃', async t => {
  const d = desk(t)
  await d.start()
  const completed = await d.send('open')
  const file = path.join(tmpdir(), 'room-recovery-' + randomUUID())
  const first = new Rooms(null, file, null)
  t.after(() => unlinkSync(file + '.rooms.sqlite'))
  try {
    first.persist({...completed, state:'speaking', job:{pending:[]}})
  } finally { first.close() }
  const restored = new Rooms(null, file, null)
  try {
    const room = restored.read(completed.id)
    assert.equal(room.state, 'listening')
    assert.equal(room.job, null)
    assert.deepEqual(room.entries, completed.entries)
  } finally { restored.close() }
})
