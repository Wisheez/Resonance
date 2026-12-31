import test from 'node:test'
import {recordedWriter} from './recorded-writer.mjs'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,realpathSync,rmSync,readdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {Workspace} from '../workflow.mjs'
import {taskActor,taskRoles,validateTeam} from '../task-team.mjs'
import {people} from '../discussion.mjs'

const native=['agy','codex','claude']
const apiIds=Array.from({length:5},(_,i)=>'api_'+String(i+1).padStart(32,'0'))
const [a,b,c,d,e]=apiIds
const team=(planner='agy',executor='codex',reviewers=[planner],consultants=[])=>({planner,executor,reviewers,consultants})
const goal='SYNTHETIC_GOAL 归纳差异与验证步骤。'
const models=ids=>Object.fromEntries(ids.map(id=>[id,'test-model-'+apiIds.indexOf(id)]))
const conflicting=team('codex','agy',['claude'],[e])

// Real Workspace, SQLite, permission gates and prompts. No Git, child processes,
// provider credentials or network requests. Only this fixture's output is written.
function bench(t){
  const tmp=realpathSync.native(tmpdir())
  const base=mkdtempSync(path.join(tmp,'task-team-'))
  const dir=path.join(base,'PRIVATE_WORKSPACE')
  mkdirSync(dir)
  writeFileSync(path.join(dir,'PRIVATE_INPUT.txt'),'PRIVATE_FILE_CONTENT')
  const output=path.join(dir,'report.txt')
  const database=path.join(base,'session.sqlite')
  const events=[],calls=[],available=new Set(native)
  const profiles=new Map(apiIds.map((id,i)=>[id,{id,kind:'openai',name:'顾问'+i,
    model:'test-model-'+i,baseUrl:'https://unreachable.invalid/v1',hasKey:true}]))
  let ws,current
  const run=async(kind,args)=>{
    const index=calls.length+1
    const row={kind,index,agent:args.agent,phase:args.phase,prompt:args.prompt,model:args.model,
      access:args.access,cwd:args.cwd,images:args.images,files:args.files,execution:args.execution,
      answer:(kind==='api'?'CONSULTANT':args.phase.toUpperCase())+'_RESULT_'+index+'_END'}
    calls.push(row)
    const override=await f.intercept?.(args,row)
    if(override!==undefined)return override
    if(args.phase==='execute')writeFileSync(output,row.answer)
    if(args.phase==='review'&&existsSync(output)){
      readFileSync(output,'utf8')
      args.onEvent({kind:'activity',text:'阅读文件完成 · report.txt',evidence:true,readPath:'report.txt'})
    }
    return row.answer
  }
  const providers={list:()=>[...profiles.values()],get:id=>profiles.get(id)||null,run:args=>run('api',args)}
  const boot=()=>new Workspace(database,event=>{
    events.push(structuredClone(event))
    if(event.type==='task')current=structuredClone(event.task)
  },{
    executeWriter:recordedWriter,
    providers,detect:()=>Object.fromEntries([...available].map(id=>[id,'mock'])),
    inspectRepo:async()=>({git:false,root:dir,branch:'',dirty:0,remote:''}),
    snapshot:async()=>({kind:'folder',data:readdirSync(dir).sort().map(name=>[name,readFileSync(path.join(dir,name),'utf8')]),dirty:[],notes:[]}),
    runAgent:args=>run('cli',args)
  })
  ws=boot()
  t.after(()=>{
    ws.close()
    const real=realpathSync.native(base)
    assert.equal(path.dirname(real),tmp)
    assert.match(path.basename(real),/^task-team-[\w-]+$/)
    rmSync(real,{recursive:true,force:true})
  })
  async function raw(type,data={}){
    const n=events.length
    await ws.handle({type,id:current?.id,rev:current?.rev,...data})
    return events.slice(n).filter(ev=>ev.type==='error')
  }
  async function send(type,data){
    const failures=await raw(type,data)
    assert.deepEqual(failures,[])
    return current
  }
  async function blocked(type,data,reason){
    const n=calls.length
    const failures=await raw(type,data)
    assert.equal(failures.length,1,'expected a rejected '+type)
    if(reason)assert.match(failures[0].message,reason)
    assert.equal(calls.length,n,'rejected action started a client')
  }
  const f={
    dir,output,calls,events,profiles,available,send,blocked,get ws(){return ws},
    get current(){return current},restart(){ws.close();current=null;ws=boot()},
    start:(taskTeam,extra={})=>send('create',{path:dir,text:goal,taskTeam,...extra}),
    approve:extra=>send('execute',{confirmed:true,...extra}),
    order:()=>calls.map(c=>c.agent),phase:name=>calls.filter(c=>c.phase===name),
    consultants:()=>calls.filter(c=>c.kind==='api')
  }
  return f
}

function checkGrants(f,id){
  for(const c of f.calls){
    if(c.phase==='execute'){
      assert.equal(c.kind,'cli')
      assert.equal(c.agent,id)
      assert.equal(c.cwd,f.dir)
      assert.deepEqual(c.execution,{approved:true,executor:id,root:f.dir})
    }else assert.ok(!c.execution,'non-writer received execution grant')
  }
}
function checkPublic(call){
  assert.equal(call.kind,'api')
  assert.equal(call.phase,'round')
  assert.ok(!call.cwd&&!call.files?.length&&!call.images?.length&&!call.execution)
  assert.deepEqual(call.access,{project:false,web:false,sharedMemory:false,memberMemory:false,history:false})
  assert.ok(call.prompt.includes(goal))
  assert.doesNotMatch(call.prompt,/PRIVATE_|CONSULTANT_RESULT|PROPOSAL_RESULT|RESPONSE_RESULT|REVIEW_RESULT|unreachable\.invalid|api_[0-9a-f]{32}/)
}
function deferPhase(f,predicate){
  const started=Promise.withResolvers()
  f.intercept=(args,row)=>{
    if(!predicate(args,row))return
    started.resolve()
    return new Promise((_,reject)=>{
      if(args.signal.aborted)return reject(args.signal.reason)
      args.signal.addEventListener('abort',()=>reject(args.signal.reason),{once:true})
    })
  }
  return async running=>{
    await Promise.race([started.promise,running.then(()=>assert.fail('requested phase was not reached'))])
    await f.send('stop')
    await running
    f.intercept=null
    assert.equal(f.current.state,'stopped')
  }
}

for(const planner of native)for(const executor of native)if(planner!==executor){
  test('immutable task roles and a single scoped approval · '+planner+' → '+executor,async t=>{
    const f=bench(t),chosen=team(planner,executor)
    f.available.delete(native.find(id=>id!==planner&&id!==executor))
    const planned=await f.start(chosen)
    assert.equal(planned.state,'planned')
    assert.deepEqual(planned.taskTeam,chosen)
    assert.deepEqual(f.order(),[planner,executor])
    assert.deepEqual(f.calls.map(c=>c.phase),['proposal','response'])
    assert.ok(f.calls[0].prompt.includes(people[planner]))
    assert.ok(f.calls[1].prompt.includes(f.calls[0].answer))
    assert.ok(!existsSync(f.output))
    for(const confirmed of [undefined,false,'true',1]){
      await f.blocked('execute',{confirmed,execution:{approved:true,executor,root:f.dir}})
    }
    const next=await f.send('discuss',{taskTeam:conflicting,text:'补充一项假设'})
    assert.deepEqual(next.taskTeam,chosen)
    assert.deepEqual(f.order(),[planner,executor,planner,executor])
    await f.blocked('execute',{confirmed:true,rev:planned.rev})
    const reviewed=await f.approve({taskTeam:conflicting,advisor:executor,text:'只生成 report.txt'})
    assert.equal(reviewed.state,'reviewed')
    assert.deepEqual(f.order().slice(-2),[executor,planner])
    assert.equal(f.phase('execute').length,1)
    assert.ok(f.calls.at(-1).prompt.includes(f.phase('execute')[0].answer))
    assert.ok(f.calls.at(-1).prompt.includes('report.txt'))
    assert.equal(readFileSync(f.output,'utf8'),f.phase('execute')[0].answer)
    await f.blocked('execute',{confirmed:true,rev:next.rev})
    await f.send('review',{taskTeam:conflicting})
    assert.equal(f.phase('execute').length,1)
    assert.equal(f.phase('review').at(-1).agent,planner)
    checkGrants(f,executor)
  })
}

test('role boundaries reject invalid and unavailable teams without starting any participant',async t=>{
  const f=bench(t)
  const invalid=[
    team('agy','agy'),team(a,'agy'),team('agy',a),team('agy','codex',[]),
    team('agy','codex',['codex']),team('agy','codex',['claude','claude']),
    team('claude','agy',[a]),team('codex','claude',['agy'],['codex']),
    team('codex','claude',['agy'],[a,b,c,d]),team('codex','agy',['claude'],[a,a]),
    {...team(),command:'invalid'},null,'codex'
  ]
  for(const item of invalid){
    assert.throws(()=>validateTeam(item))
    await f.blocked('create',{path:f.dir,text:goal,taskTeam:item,consultationConfirmed:true,consultantModels:models(apiIds)})
  }
  const soloReview=team('codex','agy',['claude'])
  f.available.delete('claude')
  await f.blocked('create',{path:f.dir,text:goal,taskTeam:soloReview})
  assert.equal(f.ws.list().length,0)
  f.available.add('claude')
  await f.start(soloReview);await f.approve()
  assert.deepEqual(f.order(),['codex','agy','agy','claude'])
})

test('reviewers are independent on approval, repeat inspection and approved rework',async t=>{
  const f=bench(t)
  const chosen=team('codex','claude',['agy','codex'])
  await f.start(chosen)
  for(const command of ['execute','review','execute']){
    const n=f.calls.length
    if(command==='execute')await f.approve()
    else await f.send('review')
    const group=f.calls.slice(n)
    const reviews=group.filter(r=>r.phase==='review')
    assert.deepEqual(reviews.map(c=>c.agent),chosen.reviewers)
    assert.ok(!reviews[1].prompt.includes(reviews[0].answer))
    for(const r of reviews)assert.ok(r.prompt.includes(f.phase('execute').at(-1).answer))
    assert.equal(f.current.state,'reviewed')
    for(const r of reviews)assert.ok(f.current.entries.some(e=>e.kind==='answer'&&e.who===r.agent&&e.text===r.answer))
  }
  assert.equal(f.phase('execute').length,2)
  checkGrants(f,'claude')
})

test('second reviewer failure survives restart and retries only that reviewer without another write',async t=>{
  const f=bench(t)
  await f.start(team('agy','codex',['agy','claude']))
  f.intercept=args=>{if(args.phase==='review'&&args.agent==='claude')throw Error('synthetic review failure')}
  const failed=await f.approve()
  assert.equal(failed.state,'failed')
  assert.equal(failed.retry,'review')
  assert.equal(taskActor(failed,'review'),'claude')
  const prior=f.phase('review')[0]
  f.intercept=null
  f.restart()
  await f.send('ready')
  assert.equal(f.calls.length,5)
  const r=await f.send('retry',{taskTeam:conflicting})
  assert.equal(r.state,'reviewed')
  assert.deepEqual(f.order(),['agy','codex','codex','agy','claude','claude'])
  assert.ok(!f.calls.at(-1).prompt.includes(prior.answer))
  assert.equal(f.phase('execute').length,1)
})
test('stop during second review resumes at the same reviewer without auto-approval',async t=>{
  const f=bench(t)
  await f.start(team('codex','agy',['claude','codex']))
  const stop=deferPhase(f,args=>args.phase==='review'&&args.agent==='codex')
  await stop(f.approve())
  assert.equal(f.current.retry,'review')
  await f.send('retry')
  assert.deepEqual(f.order(),['codex','agy','agy','claude','codex','codex'])
  checkGrants(f,'agy')
})
test('stopped writer leaves a visible partial output, requires fresh approval and preserves roles on retry',async t=>{
  const f=bench(t)
  await f.start(team('claude','agy',['codex']))
  const stop=deferPhase(f,args=>{
    if(args.phase!=='execute')return false
    writeFileSync(f.output,'partial')
    return true
  })
  await stop(f.approve())
  assert.ok(f.current.entries.some(e=>e.kind==='files'&&e.files.includes('report.txt')))
  await f.blocked('retry',{confirmed:false})
  await f.blocked('retry',{confirmed:'true'})
  await f.send('retry',{confirmed:true,taskTeam:conflicting})
  assert.deepEqual(f.order(),['claude','agy','agy','agy','codex'])
  assert.equal(f.current.state,'reviewed')
  checkGrants(f,'agy')
})

test('consultants require an explicit goal and model confirmation, receive no project data, and speak once',async t=>{
  const f=bench(t)
  const chosen=team('claude','codex',['agy','claude'],[a,b,c])
  const data={path:f.dir,text:goal,taskTeam:chosen,consultantModels:models([a,b,c]),consultationConfirmed:true}
  for(const bad of [{consultationConfirmed:undefined},{consultationConfirmed:'true'},{consultationConfirmed:false},
    {consultantModels:{}},{consultantModels:{...data.consultantModels,[b]:'changed'}}])
    await f.blocked('create',{...data,...bad})
  f.profiles.delete(c)
  await f.blocked('create',data)
  f.profiles.set(c,{id:c,name:'评审三',model:models([c])[c],baseUrl:'https://unreachable.invalid/v1',hasKey:true,kind:'openai'})
  await f.send('research.write',{path:f.dir,confirmed:true,text:'PRIVATE_NOTE'})
  await f.send('research.write',{path:f.dir,confirmed:true,text:'PRIVATE_API_MEMORY',audience:a})
  const planned=await f.send('create',{...data,useMemory:true,title:'PRIVATE_TITLE',files:['PRIVATE_INPUT.txt']})
  assert.equal(planned.state,'planned')
  assert.deepEqual(f.order(),[a,b,c,'claude','codex'])
  for(const call of f.consultants()){
    checkPublic(call)
    assert.equal(call.model,data.consultantModels[call.agent])
    assert.ok(f.phase('proposal').find(c=>c.agent==='claude').prompt.includes(call.answer))
  }
  assert.ok(f.calls[3].prompt.includes('PRIVATE_NOTE'))
  assert.doesNotMatch(JSON.stringify(planned),/unreachable\.invalid/)
  await f.send('discuss',{text:'PRIVATE_FOLLOWUP',taskTeam:conflicting,consultationConfirmed:true})
  await f.approve()
  await f.send('review')
  assert.equal(f.consultants().length,3)
  checkGrants(f,'codex')
})
test('failed second consultant cannot replay the first or continue without explicit reconfirmation',async t=>{
  const f=bench(t),chosen=team('codex','claude',['agy'],[a,b])
  const consent={consultationConfirmed:true,consultantModels:models([a,b])}
  f.intercept=args=>{if(args.agent===b)throw Error('synthetic consultant failure')}
  const r=await f.start(chosen,consent)
  assert.equal(r.state,'failed')
  assert.deepEqual(f.order(),[a,b])
  f.restart();await f.send('ready')
  f.intercept=null
  await f.blocked('retry',{confirmed:true})
  await f.blocked('retry',{consultationConfirmed:'true'})
  const done=await f.send('retry',{...consent,text:'PRIVATE_RETRY_NOTE',taskTeam:conflicting})
  assert.equal(done.state,'planned')
  assert.deepEqual(f.order(),[a,b,b,'codex','claude'])
  for(const call of f.consultants())checkPublic(call)
  assert.equal(f.consultants()[1].prompt,f.consultants()[2].prompt)
})
test('legacy task rows without taskTeam preserve their advisor and Codex executor after restart',async t=>{
  const f=bench(t)
  for(const advisor of ['agy','claude']){
    const row=await f.send('create',{path:f.dir,text:goal,advisor})
    const legacy=f.ws.read(row.id)
    for(const key of ['taskTeam','consultIndex','reviewIndex','consultantModels','flowVersion'])delete legacy[key]
    f.ws.persist(legacy)
    f.restart();await f.send('open',{id:row.id})
    assert.deepEqual(taskRoles(f.current),team(advisor,'codex',[advisor]))
    await f.approve({taskTeam:conflicting,advisor:'codex'})
    assert.equal(f.current.state,'reviewed')
    assert.deepEqual(f.order().slice(-2),['codex',advisor])
  }
  checkGrants(f,'codex')
})

test('replanning after a stopped consultant skips the remaining API calls, including after restart',async t=>{
  const f=bench(t),ids=[a,b,c,d]
  const stop=deferPhase(f,args=>args.agent===b)
  await stop(f.start(team('claude','codex',['claude'],ids),{consultationConfirmed:true,consultantModels:models(ids)}))
  assert.deepEqual(f.order(),[a,b])
  f.restart();await f.send('ready')
  await f.blocked('retry',{confirmed:true})
  const planned=await f.send('discuss',{text:'继续，不再请求未完成的顾问。'})
  assert.equal(planned.state,'planned')
  assert.deepEqual(f.order(),[a,b,'claude','codex'])
  assert.ok(f.calls[2].prompt.includes(f.calls[0].answer))
  await f.approve()
  assert.equal(f.consultants().length,2)
})
test('removed or changed consultant models cannot receive the original goal on retry',async t=>{
  const f=bench(t),chosen=team('codex','agy',['claude'],[a])
  const consent={consultationConfirmed:true,consultantModels:models([a])}
  f.intercept=()=>{throw Error('simulated interruption')}
  await f.start(chosen,consent)
  f.intercept=null
  assert.equal(f.current.state,'failed')
  f.profiles.get(a).model='another-model'
  await f.send('retry',{consultationConfirmed:true,consultantModels:{[a]:'another-model'}})
  assert.equal(f.current.state,'failed')
  assert.deepEqual(f.order(),[a])
  f.profiles.delete(a)
  await f.send('retry',consent)
  assert.deepEqual(f.order(),[a])
  await f.send('discuss')
  assert.deepEqual(f.order(),[a,'codex','agy'])
})
test('a missing new-format roster cannot silently fall back to a legacy executor',async t=>{
  const f=bench(t)
  await f.start(team('codex','claude',['agy']))
  const damaged=f.ws.read(f.current.id)
  assert.equal(damaged.flowVersion,2)
  delete damaged.taskTeam
  f.ws.persist(damaged)
  await f.send('open',{id:damaged.id})
  await f.blocked('execute',{confirmed:true})
  assert.equal(f.phase('execute').length,0)
})
test('each reviewer needs its own read evidence and sees no prior review warning',async t=>{
  const f=bench(t)
  await f.start(team('claude','codex',['agy','claude']))
  f.intercept=({agent,phase},row)=>phase==='review'&&agent==='agy'?row.answer:undefined
  await f.approve()
  const warnings=f.current.entries.filter(e=>e.reviewWarning)
  assert.equal(warnings.length,1)
  assert.match(warnings[0].text,/Antigravity/)
  const reviews=f.phase('review')
  assert.ok(!reviews[1].prompt.includes(warnings[0].text))
  assert.ok(!reviews[1].prompt.includes(reviews[0].answer))
})

test('after the first reviewer recovers, the next sees neither the original failure nor the recovered verdict',async t=>{
  const f=bench(t)
  await f.start(team('agy','codex',['agy','claude']))
  f.intercept=args=>{
    if(args.phase==='review'&&args.agent==='agy')throw Error('FIRST_REVIEW_FAILURE_MARKER')
  }
  await f.approve()
  assert.equal(f.current.state,'failed')
  assert.equal(taskActor(f.current,'review'),'agy')
  assert.match(f.current.entries.at(-1).text,/FIRST_REVIEW_FAILURE_MARKER/)
  f.restart();await f.send('ready')
  f.intercept=null
  await f.send('retry')
  assert.equal(f.current.state,'reviewed')
  const reviews=f.phase('review')
  assert.deepEqual(reviews.map(c=>c.agent),['agy','agy','claude'])
  assert.equal(f.phase('execute').length,1)
  assert.ok(f.current.entries.some(e=>e.text===reviews[1].answer))
  assert.doesNotMatch(reviews[2].prompt,/FIRST_REVIEW_FAILURE_MARKER/)
  assert.ok(!reviews[2].prompt.includes(reviews[1].answer))
})

test('retrying confirmed consultants keeps subsequent consultant requests isolated from prior failures and answers',async t=>{
  const f=bench(t),ids=[a,b,c,d]
  const failed=new Set([a,b,c])
  f.intercept=args=>{
    if(failed.delete(args.agent))throw Error('CONSULT_ERROR_MARKER_'+ids.indexOf(args.agent))
  }
  const consent={consultationConfirmed:true,consultantModels:models(ids)}
  await f.start(team('agy','codex',['agy'],ids),consent)
  for(const [n,id] of ids.slice(0,3).entries()){
    assert.equal(f.current.state,'failed')
    assert.equal(taskActor(f.current,'proposal'),id)
    assert.ok(f.current.entries.at(-1).text.includes('CONSULT_ERROR_MARKER_'+n))
    await f.blocked('retry',{confirmed:true})
    await f.send('retry',{...consent,text:'PRIVATE_RETRY_NOTE_'+n})
  }
  assert.equal(f.current.state,'planned')
  assert.deepEqual(f.order(),[a,a,b,b,c,c,d,'agy','codex'])
  for(const call of f.consultants()){
    checkPublic(call)
    assert.doesNotMatch(call.prompt,/CONSULT_ERROR_MARKER|PRIVATE_RETRY_NOTE/)
  }
  const plan=f.calls.find(call=>call.kind==='cli')
  for(const i of [1,3,5,6])assert.ok(plan.prompt.includes(f.calls[i].answer))
  assert.equal(f.phase('execute').length,0)
})
