import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { detect, redact, runAgent } from '../adapters.mjs'

const windows = process.platform === 'win32'
const prompt = '先检查说明。\n请保留 "中文" & 100% | ok'
const cwd = process.cwd()
const base = { agent: 'codex', phase: 'response', cwd, prompt }
const message = { type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: '完成。' } }
const completed = { type: 'turn.completed' }
const result = { event: 'result', result: { status: 'SUCCESS', response: '通过。' } }

// Synthetic executables and a mocked child mean tests never contact either model.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'duodesk-cli-'))
  const before = { PATH: process.env.PATH, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE:process.env.USERPROFILE,
    APPDATA:process.env.APPDATA, npm_config_prefix:process.env.npm_config_prefix }
  process.env.APPDATA = root
  process.env.npm_config_prefix = root
  process.env.USERPROFILE = root
  process.env.PATH = root
  process.env.LOCALAPPDATA = root
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()))
    assert.match(path.basename(root), /^duodesk-cli-[a-z0-9]+$/i)
    fs.rmSync(root, { recursive: true, force: true })
  })
  for (const cli of ['codex', 'agy']) fs.writeFileSync(path.join(root, cli + (windows ? '.exe' : '')), '')
  const calls = []
  const kills = []
  t.mock.method(childProcess, 'spawn', (file, args, options) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      pid: 12345678, exitCode: null, signalCode: null,
    })
    const call = { file, args, options, child, input: '' }
    child.stdin.on('data', bytes => { call.input += bytes.toString() })
    calls.push(call)
    return child
  })
  function close(events, code = 0, err = '') {
    const { child } = calls.at(-1)
    // Split UTF-8 and JSON tokens across chunks, and omit the final newline.
    const bytes = Buffer.from(events.map(event => typeof event === 'string' ? event : JSON.stringify(event)).join('\r\n'))
    for (let n = 0; n < bytes.length; n += 2) child.stdout.write(bytes.subarray(n, n + 2))
    child.stdout.end()
    child.stderr.end(err)
    child.exitCode = code
    child.emit('close', code)
  }
  if (windows) {
    t.mock.method(childProcess, 'spawnSync', (file, args) => {
      kills.push({ file, args })
      queueMicrotask(() => close([], 1))
      return { status: 0 }
    })
  } else {
    t.mock.method(process, 'kill', pid => {
      kills.push(pid)
      queueMicrotask(() => close([], 1))
    })
  }
  return { root, calls, kills, close }
}

test('detect finds absolute executables and handles missing CLI', t => {
  const { root } = fixture(t)
  assert.deepEqual(detect(), {
    agy: path.join(root, windows ? 'agy.exe' : 'agy'),
    codex: path.join(root, windows ? 'codex.exe' : 'codex'),
    claude: '',
  })
  process.env.PATH = '.'
  assert.deepEqual(detect(), { codex: '', agy: '', claude: '' })
  if (!windows) return
  const dir = path.join(root, 'OpenAI', 'Codex', 'bin')
  for (const [name, time] of [['first', 10], ['latest', 20]]) {
    fs.mkdirSync(path.join(dir, name), { recursive: true })
    const file = path.join(dir, name, 'codex.exe')
    fs.writeFileSync(file, '')
    fs.utimesSync(file, time, time)
  }
  assert.equal(detect().codex, path.join(dir, 'latest', 'codex.exe'))
})

test('Windows agy discovery also works from the profile when desktop environment paths differ', {skip: !windows}, t => {
  const {root}=fixture(t)
  process.env.PATH='.'
  const diag={}
  assert.equal(detect(diag).agy,'')
  assert.equal(diag.agy.code,'ENOENT')
  const file=path.join(root,'AppData','Local','agy','bin','agy.exe')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,'')
  const found={}
  assert.equal(detect(found).agy,file)
  assert.equal(found.agy.path,file)
})

test('Explorer launch can use the redirected Codex package copy of agy, preferring a regular installation', {skip: !windows}, t => {
  const {root}=fixture(t)
  process.env.PATH='.'
  const cached=path.join(root,'Packages','OpenAI.Codex_2p2nqsd0c76g0','LocalCache','Local','agy','bin','agy.exe')
  const regular=path.join(root,'agy','bin','agy.exe')
  fs.mkdirSync(path.dirname(cached),{recursive:true})
  fs.writeFileSync(cached,'')
  const details={}
  assert.equal(detect(details).agy,cached)
  assert.equal(details.agy.path,cached)
  fs.mkdirSync(path.dirname(regular),{recursive:true})
  fs.writeFileSync(regular,'')
  assert.equal(detect().agy,regular)
})

test('redact masks secret patterns without eating ordinary Chinese messages', () => {
  const text = [
    '测试中文 prompt 正常',
    'Authorization: Bearer HIDDEN123',
    'Cookie: session=HIDDEN123; sid=HIDDEN456',
    'https://user:HIDDEN123@host.example/p?token=HIDDEN456&key=HIDDEN789',
    'OPENAI_API_KEY=HIDDEN123',
    '{"access_token":"HIDDEN123","password":"HIDDEN456"}',
    'sk-proj-HIDDEN1234 ghp_HIDDEN123456789 github_pat_HIDDEN1234567890',
    '-----BEGIN PRIVATE KEY-----\nHIDDEN123\n-----END PRIVATE KEY-----',
  ].join('\n')
  const safe = redact(text)
  assert.doesNotMatch(safe, /HIDDEN/)
  assert.match(safe, /测试中文 prompt 正常/)
  assert.equal(redact('sorted(rows, key=lambda r: r.depth)'), 'sorted(rows, key=lambda r: r.depth)')
  assert.equal(redact(safe), safe)
})

test('Codex ignores nonfatal warning, excludes private data, reports public activity and final only', async t => {
  const { calls, close } = fixture(t)
  const events = []
  const task = runAgent({ ...base, onEvent: event => events.push(event) })
  const [{ input, args, options }] = calls
  assert.equal(input, prompt)
  assert.equal(options.cwd, cwd)
  assert.equal(options.shell, false)
  assert.ok(args.includes('read-only') && args.includes('--ephemeral'))
  assert.ok(!args.includes('workspace-write') && !args.includes(prompt))
  assert.equal(options.env.CODEX_SESSION_ID, undefined)
  close([
    { type: 'item.completed', item: { type: 'error', message: 'HIDDEN warning' } },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'reasoning', text: 'HIDDEN reasoning' } },
    { type: 'item.completed', item: { type: 'agent_message', phase: 'analysis', text: 'HIDDEN analysis' } },
    { type: 'item.started', item: { type: 'command_execution', command: 'HIDDEN command' } },
    { type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'HIDDEN data' } },
    { type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: '已检查。 token=HIDDEN' } },
    { ...message, item: { ...message.item, text: '<think>HIDDEN text</think>完成。' } },
    completed,
  ], 0, 'HIDDEN stderr')
  assert.equal(await task, '完成。')
  assert.ok(events.some(event => event.kind === 'progress' && event.text.includes('已检查')))
  assert.ok(events.some(event => event.kind === 'activity' && event.text.includes('运行命令')))
  assert.doesNotMatch(JSON.stringify(events), /HIDDEN/)
})

test('review log includes only safe relative paths, not file contents or external paths', async t => {
  const {close}=fixture(t)
  const logs=[]
  const agent=runAgent({...base,agent:'agy',phase:'review',onEvent:e=>logs.push(e)})
  const read=(i,p)=>({step_update:{step_index:i,step_type:'tool',tool_name:'read_file',state:'DONE',
    tool_info:{parameters:{Path:p},output:'HIDDEN raw text'}}})
  close([read(1,path.join(cwd,'report','输出.txt')),read(2,path.resolve(cwd,'..','HIDDEN.txt')),result])
  await agent
  assert.ok(logs[0].text.includes('输出.txt'))
  assert.doesNotMatch(JSON.stringify(logs),/HIDDEN/)
})

test('only Codex execute receives workspace-write', async t => {
  const { calls, close } = fixture(t)
  const task = runAgent({ ...base, phase: 'execute' })
  assert.ok(calls[0].args.includes('workspace-write'))
  assert.doesNotMatch(calls[0].args.join(' '), /danger|approve-for-me|--trust/)
  close([message, completed])
  assert.equal(await task, '完成。')
  await assert.rejects(runAgent({ ...base, agent: 'agy', phase: 'execute' }), /阶段/)
  assert.equal(calls.length, 1)
})

test('Antigravity requires successful result and never exposes intermediate deltas', async t => {
  const { calls, close } = fixture(t)
  const events = []
  const task = runAgent({ ...base, agent: 'agy', phase: 'review', onEvent: event => events.push(event) })
  const [{ args, options }] = calls
  assert.equal(args.at(-1), prompt)
  assert.equal(options.shell, false)
  for (const flag of ['--no-server', '--sandbox', 'plan', '--disable-slash-commands', 'stream-json']) assert.ok(args.includes(flag))
  close([
    { event: 'init', init: { tools: ['HIDDEN'] } },
    { event: 'step_update', step_update: { step_type: 'user_input', step_index: 0, state: 'DONE', text_delta: 'HIDDEN' } },
    { event: 'step_update', step_update: { step_type: 'tool', tool_name: 'view_file', step_index: 1, state: 'ACTIVE', tool_info: {parameters:{AbsolutePath:path.join(cwd,'report.md')}} } },
    { event: 'step_update', step_update: { step_type: 'tool', tool_name: 'view_file', step_index: 1, state: 'DONE', tool_info: 'HIDDEN' } },
    { event: 'step_update', step_update: { step_type: 'tool', tool_name: 'view_file', step_index: 1, state: 'DONE', tool_info: 'HIDDEN' } },
    { event: 'step_update', step_update: { step_type: 'tool', tool_name: 'grep_search', step_index: 2, state: 'DONE', tool_info: { error: 'HIDDEN' } } },
    { event: 'step_update', step_update: { step_type: 'tool', tool_name: 'HIDDEN', step_index: 3, state: 'DONE', tool_info: 'HIDDEN' } },
    { event: 'step_update', step_update: { step_type: 'agent_response', step_index: 4, state: 'ACTIVE', text_delta: 'HIDDEN' } },
    { event: 'step_update', step_update: { step_type: 'agent_response', step_index: 4, state: 'ACTIVE', text_delta: 'HIDDEN' } },
    result,
  ])
  assert.equal(await task, '通过。')
  assert.deepEqual(events.filter(e => e.evidence), [{ kind: 'activity', text: '阅读文件完成 · report.md', evidence: true,readPath:'report.md' }])
  assert.equal(events.filter(e => e.text === '整理回复').length, 1)
  assert.doesNotMatch(JSON.stringify(events), /HIDDEN/)
})

test('search-only, unnamed, failed and unrelated external reads are never direct review evidence',async t=>{
  const {close}=fixture(t),events=[]
  const task=runAgent({...base,agent:'agy',phase:'review',onEvent:e=>events.push(e)})
  const step=(step_index,tool_name,Path,success=true)=>({
    step_update:{step_index,tool_name,step_type:'tool',state:'DONE',tool_info:{success,parameters:{Path}}}
  })
  close([
    step(1,'grep','file.txt'),step(2,'grep_search','file.txt'),step(3,'find_by_name','file.txt'),
    step(4,'codebase_search','file.txt'),step(5,'view_file',undefined),step(6,'read_file','file.txt',false),
    step(7,'read',path.join(cwd,'..','HIDDEN.txt')),step(8,'read_file','result.txt'),result
  ])
  await task
  assert.deepEqual(events.filter(e=>e.evidence).map(e=>e.readPath),['result.txt'])
  assert.doesNotMatch(JSON.stringify(events),/HIDDEN/)
})

test('partial, empty, unsuccessful, failed and interrupted outputs never count as success', async t => {
  const { close } = fixture(t)
  for (const [agent, stream, code, detail] of [
    ['codex', [message], 0, /完整/],
    ['codex', [completed], 0, /完整/],
    ['codex', [message, completed], 1, /退出码/],
    ['codex', [{ type: 'turn.failed', error: { message: '401 HIDDEN' } }], 1, /认证/],
    ['agy', [{ event: 'result', result: { status: 'ERROR', error: 'unexpected EOF HIDDEN' } }], 0, /中断/],
    ['agy', ['invalid HIDDEN stream'], 0, /完整/],
    ['agy', [{event:'result',result:{status:'SUCCESS',response:'',denied_actions:[{name:'read_file',detail:'HIDDEN'}]}}],0,/拒绝/],
    ['agy', [result], 1, /退出码/],
  ]) {
    const task = runAgent({ ...base, agent })
    close(stream, code, 'HIDDEN diagnostic')
    await assert.rejects(task, error => detail.test(error.message) && !error.message.includes('HIDDEN'))
  }
})

test('cancel before/during work and timeout affect only this invocation', async t => {
  const { calls, kills } = fixture(t)
  await assert.rejects(runAgent({ ...base, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(calls.length, 0)
  const controller = new AbortController()
  const task = runAgent({ ...base, signal: controller.signal })
  controller.abort()
  await assert.rejects(task, { name: 'AbortError' })
  await assert.rejects(runAgent({ ...base, timeoutMs: 5 }), /超时/)
  assert.equal(kills.length, 2)
  if (windows) for (const kill of kills) assert.deepEqual(kill.args, ['/PID', '12345678', '/T', '/F'])
})
