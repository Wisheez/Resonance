import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {FileStore} from '../file-store.mjs'
import {runWriters} from '../parallel-runner.mjs'

// Real work copies with disposable files. No CLI, account or network access.
const agents=['codex','claude','agy']
const jobs=agents.map(agent=>({agent,text:'ASSIGNMENT_'+agent}))
const total='SYNTHETIC_GOAL'
const ordered=arr=>[...arr].sort()
function fixture(t){
  const parent=fs.realpathSync.native(tmpdir())
  const base=fs.mkdtempSync(path.join(parent,'rs-parallel-'))
  const cwd=path.join(base,'项目 甲')
  fs.mkdirSync(cwd)
  fs.writeFileSync(path.join(cwd,'demo.txt'),'original')
  fs.writeFileSync(path.join(cwd,'.env'),'synthetic secret')
  const updates=[],results=[],calls=[],controller=new AbortController()
  const options={
    cwd,goal:total,jobs,approved:true,signal:controller.signal,controllers:new Map(),
    store:new FileStore(':memory:'),
    onUpdate:(agent,e)=>updates.push([agent,e]),
    onResult:async(agent,r)=>{results.push([agent,r])}
  }
  function run(invoke,overrides={}){
    return runWriters({...options,runAgent:async a=>{calls.push(a);return invoke(a)},...overrides})
  }
  t.after(()=>{
    options.store.close()
    const dir=fs.realpathSync.native(base)
    assert.equal(path.dirname(dir),parent)
    assert.match(path.basename(dir),/^rs-parallel-[\w-]+$/)
    fs.rmSync(dir,{recursive:true,force:true})
  })
  function clean(){
    assert.deepEqual(fs.readdirSync(cwd).sort(),['.env','demo.txt'])
    assert.equal(fs.readFileSync(path.join(cwd,'demo.txt'),'utf8'),'original')
    assert.equal(options.controllers.size,0)
    for(const call of calls)assert.equal(fs.existsSync(call.cwd),false)
  }
  return {options,cwd,controller,updates,results,calls,run,clean}
}

test('validate the entire approved batch before registering any worker',async t=>{
  const f=fixture(t)
  const bad=[
    {approved:false},{approved:1},{approved:'true'},{approved:undefined},
    {goal:''},{goal:'a'.repeat(4501)},{goal:'\0'},{background:{text:'private'}},
    ...[[],null,'codex',[jobs[0],jobs[0]],[jobs[0],null],Array(2),[...jobs,jobs[0]],
      [jobs[0],{agent:'api_'+'1'.repeat(32),text:'No credentials'}],
      [jobs[0],{agent:'other',text:'other'}],[{agent:'agy',text:'\n'}],[{agent:'agy',text:'a'.repeat(2401)}]
    ].map(jobs=>({jobs})),
    {cwd:'relative-folder'},{onResult:null},{runAgent:null}
  ]
  for(const params of bad)await assert.rejects(f.run(()=>'',params))
  const existing=new AbortController()
  f.options.controllers.set('codex',existing)
  await assert.rejects(f.run(()=>''))
  assert.equal(f.options.controllers.get('codex'),existing)
  assert(!existing.signal.aborted)
  f.options.controllers.clear()
  assert.deepEqual([f.calls.length,f.updates.length,f.results.length],[0,0,0])
  f.clean()
})

test('all three real copies overlap, isolate file writes, strip paths and reveal only the assigned instructions', {timeout:45000},async t=>{
  const f=fixture(t)
  const barrier=Promise.withResolvers()
  const background='SHARED_NOTE '+f.cwd
  const tasks=jobs.map(j=>({...j,private:'HIDDEN_META',text:j.text+' '+f.cwd}))
  const p=f.run(async a=>{
    assert.equal(a.phase,'execute')
    assert.equal(a.signal,f.options.controllers.get(a.agent).signal)
    assert.deepEqual(a.execution,{approved:true,root:a.cwd,executor:a.agent})
    assert.notEqual(a.cwd,f.cwd)
    assert.deepEqual(fs.readdirSync(a.cwd),['demo.txt'])
    assert.ok(a.prompt.includes(total)&&a.prompt.includes('SHARED_NOTE'))
    assert.ok(a.prompt.includes(a.cwd))
    assert.ok(!a.prompt.includes(f.cwd))
    assert.ok(!a.prompt.includes('HIDDEN_META'))
    for(const other of agents)assert.equal(a.prompt.includes('ASSIGNMENT_'+other),a.agent===other)
    a.onEvent({kind:'progress',text:'更新 '+a.cwd+' password=HIDDEN',input:'HIDDEN_META'})
    a.onEvent({kind:'activity',text:'正在核对'})
    a.onEvent({kind:'reasoning',text:'HIDDEN_PRIVATE'})
    const target=path.join(a.cwd,'demo.txt')
    assert.equal(fs.readFileSync(target,'utf8'),'original')
    fs.writeFileSync(target,a.agent)
    if(f.calls.length===3)barrier.resolve()
    await barrier.promise
    assert.equal(fs.readFileSync(target,'utf8'),a.agent)
    assert.equal(fs.readFileSync(path.join(f.cwd,'demo.txt'),'utf8'),'original')
    return '结果 '+a.agent+' '+a.cwd+' api_key=HIDDEN'
  },{jobs:tasks,goal:total+' '+f.cwd,background})
  assert.deepEqual([...f.options.controllers.keys()],agents)
  tasks[1].text='MUTATED'
  await p
  assert.equal(new Set(f.calls.map(a=>a.cwd)).size,3)
  assert.deepEqual(ordered(f.results.map(([agent])=>agent)),ordered(agents))
  for(const [agent,r] of f.results){
    assert.equal(r.status,'done',r.error)
    assert.equal(r.skipped,1)
    assert.ok(r.answer.includes(agent))
    assert.deepEqual(r.changes,[{rel:'demo.txt',before:Buffer.from('original'),after:Buffer.from(agent)}])
    assert.deepEqual(f.updates.filter(([id])=>id===agent).map(([,e])=>e.kind),['start','progress','activity'])
  }
  assert.doesNotMatch(JSON.stringify([f.updates,f.results]),/rs-stage-|rs-parallel-|HIDDEN/)
  f.clean()
})

test('stopping a member drops its partial edits; peers finish and only a fresh approved retry starts again', {timeout:45000},async t=>{
  const f=fixture(t)
  const active=Promise.withResolvers(),others=Promise.withResolvers()
  const p=f.run(async a=>{
    fs.writeFileSync(path.join(a.cwd,'demo.txt'),'partial')
    if(a.agent==='agy'){
      active.resolve()
      await new Promise(resolve=>a.signal.addEventListener('abort',resolve,{once:true}))
      a.onEvent({kind:'progress',text:'late event'})
      return 'should not survive'
    }
    if(a.agent==='claude')throw new Error('模拟断线 '+a.cwd+' secret=HIDDEN')
    return 'done'
  },{onResult:async(id,r)=>{
    f.results.push([id,r])
    if(f.results.length===2)others.resolve()
  }})
  await Promise.all([active.promise,others.promise])
  assert.equal(f.results.length,2)
  f.options.controllers.get('agy').abort()
  await p
  const result=Object.fromEntries(f.results)
  assert.equal(result.agy.status,'stopped')
  assert.equal(result.claude.status,'failed')
  assert.equal(result.codex.status,'done')
  assert.equal(result.agy.changes,undefined)
  assert.equal(result.claude.changes,undefined)
  assert.doesNotMatch(JSON.stringify([f.updates,f.results]),/late event|HIDDEN|rs-stage-|should not survive/)
  f.clean()
  await assert.rejects(f.run(()=>'unauthorized',{approved:false,jobs:[jobs[2]]}))
  await f.run(async a=>{
    assert.ok(!a.prompt.includes('SHARED_NOTE'))
    assert.equal(fs.readFileSync(path.join(a.cwd,'demo.txt'),'utf8'),'original')
    return 'retry successful'
  },{jobs:[jobs[2]]})
  assert.equal(f.calls.length,4)
  assert.equal(f.calls.at(-1).agent,'agy')
  assert.deepEqual(f.results.at(-1)[1].changes,[])
  f.clean()
})

test('a batch stop before or during execution leaves no copies or late progress', {timeout:45000},async t=>{
  const f=fixture(t)
  const active=Promise.withResolvers()
  const p=f.run(async a=>{
    if(f.calls.length===2)active.resolve()
    await new Promise((_,reject)=>a.signal.addEventListener('abort',()=>reject(a.signal.reason),{once:true}))
  },{jobs:jobs.slice(0,2)})
  await active.promise
  f.controller.abort()
  await p
  await f.run(()=>'should not run')
  assert.equal(f.calls.length,2)
  assert.equal(f.results.length,5)
  assert.ok(f.results.every(([,r])=>r.status==='stopped'&&!r.changes))
  f.clean()
})

test('an empty reply fails one writer, persistence failure never interrupts a peer or results in a second callback',async t=>{
  const f=fixture(t)
  const persisted=Promise.withResolvers()
  const p=f.run(async a=>a.agent==='claude'?'  ':'ok',{onResult:async(id,r)=>{
    f.results.push([id,r])
    if(id==='codex')throw new Error('SENSITIVE_DIAGNOSTIC')
    await new Promise(resolve=>setImmediate(resolve))
    if(id==='agy')persisted.resolve()
  }})
  await assert.rejects(p,error=>{
    assert.deepEqual(error.failedAgents,['codex'])
    assert.doesNotMatch(error.message,/SENSITIVE_DIAGNOSTIC/)
    return true
  })
  await persisted.promise
  assert.equal(f.results.length,3)
  assert.equal(Object.fromEntries(f.results).claude.status,'failed')
  assert.equal(Object.fromEntries(f.results).agy.status,'done')
  f.clean()
})

test('immediate cancellation and an update error affect only the requested assignments',async t=>{
  const f=fixture(t)
  const updates=[]
  await f.run(async a=>{
    a.onEvent({kind:'activity',text:'mock update'})
    return 'ready'
  },{onUpdate:(id,e)=>{
    updates.push([id,e])
    if(id==='codex'&&e.kind==='start'){
      // No yield yet: the host can stop a peer even before its first update.
      f.options.controllers.get('agy').abort()
    }
    if(id==='claude'&&e.kind==='activity')throw Error('private diagnostic')
  }})
  assert.deepEqual(ordered(f.calls.map(a=>a.agent)),['claude','codex'])
  const results=Object.fromEntries(f.results)
  assert.equal(results.agy.status,'stopped')
  assert.equal(results.codex.status,'done')
  assert.equal(results.claude.status,'failed')
  assert.doesNotMatch(JSON.stringify(results),/private diagnostic/)
  const count=updates.length
  for(const call of f.calls)call.onEvent({kind:'progress',text:'late'})
  assert.equal(updates.length,count)
  f.clean()
})
