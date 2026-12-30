import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { redact, runAgent, validateModel } from '../adapters.mjs'

const cwd = process.cwd()
const prompt = '只读讨论 & “请核查资料”'
const base = { phase: 'round', agent: 'codex', cwd, prompt }
const final = { type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: '答复。' } }
const complete = { type: 'turn.completed' }
const success = { status: 'SUCCESS', response: '答复。' }

// Exercise the public API without touching either installation, credentials or the network.
function cli(t) {
  const original = process.env
  const bin = path.join(cwd, '__mock_cli__')
  process.env = { PATH: bin, RESONANCE_SECRET: 'HIDDEN', DUODESK_KEY: 'HIDDEN', CODEX_SESSION_ID: 'HIDDEN' }
  const stat = t.mock.method(fs, 'statSync', file => {
    assert.equal(path.dirname(file), bin)
    return { isFile: () => true }
  })
  syncBuiltinESMExports()
  t.after(() => {
    stat.mock.restore()
    syncBuiltinESMExports()
    process.env = original
  })
  const calls = []
  t.mock.method(childProcess, 'spawn', (file, args, options) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    })
    const call = { file, args, options, input: '' }
    child.stdin.on('data', bytes => { call.input += bytes.toString() })
    call.write = event => child.stdout.write(JSON.stringify(event) + '\n')
    call.close = (...events) => {
      events.forEach(call.write)
      child.stdout.end()
      child.stderr.end('HIDDEN diagnostic')
      child.emit('close', 0)
    }
    calls.push(call)
    return child
  })
  return calls
}

test('redact masks full-width Chinese credential fields and preserves surrounding text', () => {
  const sensitive = '密码：HIDDEN123，密钥：HIDDEN456。已处理。\n“密码”： “HIDDEN 789”\nAPI_KEY：HIDDENABC\n密码验证完成。'
  const safe = redact(sensitive)
  assert.equal(safe, '密码：[已隐藏]，密钥：[已隐藏]。已处理。\n“密码”： [已隐藏]\nAPI_KEY：[已隐藏]\n密码验证完成。')
  assert.equal(redact(safe), safe)
})

test('round passes each model as one argument under the read-only client policy', async t => {
  const calls = cli(t)
  const model = 'team-x/provider_2/model.v3:free'
  for (const agent of ['codex', 'agy']) {
    const task = runAgent({ ...base, agent, model })
    const call = calls.at(-1)
    assert.ok(call)
    if (agent === 'codex') call.close(final, complete)
    else call.close({ result: success })
    assert.equal(await task, '答复。')
    const { args, options, input } = call
    assert.equal(options.shell, false)
    assert.doesNotMatch(JSON.stringify(options.env), /HIDDEN/)
    assert.equal(args.filter(value => value === '--model').length, 1)
    assert.equal(args[args.indexOf('--model') + 1], model)
    assert.doesNotMatch(args.join(' '), /workspace-write|danger|--trust|--approve-for-me|--add-dir|accept-edits|--continue|--resume/)
    if (agent === 'codex') {
      assert.equal(input, prompt)
      assert.equal(args.at(-1), '-')
      assert.equal(args[args.indexOf('--ask-for-approval') + 1], 'never')
      assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only')
      assert.equal(args[args.indexOf('--web-search') + 1], 'live')
      assert.ok(args.includes('--ephemeral') && args.includes('--no-subagents') && args.includes('--no-read-memories'))
      assert.ok(args.includes('apps') && args.includes('browser_use') && args.includes('mcp_servers={}'))
    } else {
      assert.equal(input, '')
      assert.equal(args.at(-1), prompt)
      assert.equal(args[args.indexOf('--mode') + 1], 'plan')
      assert.ok(args.includes('--sandbox') && args.includes('--disable-slash-commands') && args.includes('--no-server'))
      const prefs=JSON.parse(args[args.indexOf('--settings')+1])
      assert.deepEqual(prefs.permissions.deny,['write_file(*)','command(*)','mcp(*)'])
      assert.equal(prefs.allowNonWorkspaceAccess,false)
    }
  }
})

test('settings and execution share the same model validation and default', () => {
  assert.equal(validateModel(), '')
  assert.equal(validateModel(''), '')
  assert.equal(validateModel('Example/Model_v2.0-beta:free'), 'Example/Model_v2.0-beta:free')
  assert.throws(() => validateModel('--unsafe'), /模型/)
  assert.throws(() => validateModel('sk-HIDDEN1234567890'), error => !error.message.includes('HIDDEN'))
})

test('only the discussion Codex CLI receives the host-selected image as a separate argument',async t=>{
  const calls=cli(t)
  const file=path.join(cwd,'sample image.png')
  const task=runAgent({...base,images:[file]})
  const call=calls[0]
  call.close(final,complete);await task
  const index=call.args.indexOf('--image')
  assert.ok(index>=0)
  assert.equal(call.args[index+1],file)
  assert.equal(call.args.at(-1),'-')
})

test('reject malformed IDs and apparent credentials before spawning, and preserve CLI defaults', async t => {
  const calls = cli(t)
  for (const agent of ['codex', 'agy']) {
    for (const model of ['--unsafe', 'a b', 'x\n', 'x;y', 'a\\b', 'a//b', '../x', 'a/../b',
      'x'.repeat(129), 'sk-HIDDEN1234567890', 0, {}, null]) {
      await assert.rejects(runAgent({ ...base, agent, model }),
        error => /模型/.test(error.message) && !/HIDDEN/.test(error.message))
    }
  }
  assert.equal(calls.length, 0)
  for (const phase of ['proposal', 'response', 'review', 'execute', 'round']) {
    const task = runAgent({ ...base, phase, model: '' })
    const call = calls.at(-1)
    call.close(final, complete)
    await task
    assert.ok(!call.args.includes('--model'))
    assert.equal(call.args.includes('--web-search'), phase === 'round')
    assert.equal(call.args.includes('workspace-write'), phase === 'execute')
  }
})

test('only public Codex messages can preview, and preview alone cannot complete a turn', async t => {
  const calls = cli(t)
  const events = []
  const task = runAgent({ ...base, onEvent: event => events.push(event) })
  const call = calls.at(-1)
  for (const item of [
    { type: 'reasoning', text: 'HIDDEN' },
    { type: 'agent_message', phase: 'analysis', text: 'HIDDEN' },
    { type: 'web_search', query: 'HIDDEN' },
    { type: 'agent_message', phase: 'commentary', text: '查资料中' },
    { type: 'agent_message', phase: 'final_answer', text: '<think>HIDDEN</think>初稿 token=HIDDEN' },
  ]) call.write({ type: 'item.completed', item })
  assert.ok(events.some(e => e.kind === 'progress' && e.text === '查资料中'))
  assert.ok(events.some(e => e.kind === 'activity' && e.text.includes('外部资料')))
  assert.deepEqual(events.filter(e => e.kind === 'preview'), [{ kind: 'preview', text: '初稿 token=[已隐藏]' }])
  assert.doesNotMatch(JSON.stringify(events), /HIDDEN/)
  call.close()
  await assert.rejects(task, /完整/)
})

test('Codex publishes reported token counts only, with zero distinct from missing', async t => {
  const calls = cli(t)
  for (const [usage, expected] of [
    [{ input_tokens: 21, output_tokens: 9, cached_input_tokens: 0, detail: 'HIDDEN' }, { input: 21, output: 9, cached: 0 }],
    [{ input_tokens: 2, output_tokens: 3 }, { input: 2, output: 3, cached: null }],
    [{ input_tokens: -2, output_tokens: 3 }, null],
    [{ input_tokens: 1, output_tokens: 'HIDDEN' }, null],
    [{ input_tokens: 1, output_tokens: 0.5 }, null],
    [undefined, null],
  ]) {
    const events = []
    const task = runAgent({ ...base, onEvent: event => events.push(event) })
    calls.at(-1).close(final, { ...complete, usage })
    assert.equal(await task, '答复。')
    const reports = events.filter(e => e.kind === 'usage')
    assert.deepEqual(reports.map(e => e.usage), expected ? [expected] : [])
    if (expected) assert.ok(reports[0].text.includes('输入') && reports[0].text.includes('输出'))
    assert.doesNotMatch(JSON.stringify(events), /HIDDEN/)
  }
})

test('agy shows only activity before the result, ignoring deltas, tool content and nonfinal counts', async t => {
  const calls = cli(t)
  const events = []
  const task = runAgent({ ...base, agent: 'agy', onEvent: event => events.push(event) })
  const call = calls.at(-1)
  const usage = { input_tokens: 24, output_tokens: 8, cached_input_tokens: 12, trace: 'HIDDEN' }
  call.write({ step_update: { step_index: 0, step_type: 'agent_response', state: 'ACTIVE', text_delta: 'HIDDEN', usage } })
  call.write({ step_update: { step_index: 1, step_type: 'tool', state: 'DONE', tool_info: { output: 'HIDDEN' } } })
  assert.ok(events.length && events.every(event => event.kind === 'activity'))
  call.close({ result: { ...success, usage, response: '<analysis>HIDDEN</analysis>答复。' } })
  assert.equal(await task, '答复。')
  assert.deepEqual(events.filter(e => e.kind === 'usage').map(e => e.usage), [{ input: 24, output: 8, cached: 12 }])
  assert.doesNotMatch(JSON.stringify(events), /HIDDEN/)
})
