import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync,readdirSync} from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {Workspace} from '../workflow.mjs'

const jobs=[
  {agent:'codex',text:'核对编号',reviewer:'claude'},
  {agent:'claude',text:'整理表格',reviewer:'codex'}
]
const three=[...jobs,{agent:'agy',text:'补充例子',reviewer:'claude'}]
const goal='整理合成案例'
function bench(t){
  const parent=realpathSync.native(tmpdir())
  const home=mkdtempSync(path.join(parent,'rs-parallel-')),root=path.join(home,'编号复核')
  mkdirSync(root)
  const db=path.join(home,'tasks.sqlite')
  const file=n=>path.join(root,n)
  writeFileSync(file('notes.md'),'原文')
  let host,row,serial=0
  const events=[],calls=[],f={}
  const boot=()=>new Workspace(db,m=>{
    events.push(structuredClone(m))
    if(m.type==='task')row=structuredClone(m.task)
  },{
    detect:()=>({agy:'mock',claude:'mock',codex:'mock'}),
    runAgent:async args=>{
      calls.push(args)
      if(args.phase==='execute'){
        assert.notEqual(args.cwd,root)
        assert(!args.prompt.includes(root))
        assert.deepEqual(args.execution,{approved:true,executor:args.agent,root:args.cwd})
        assert.equal(readFileSync(path.join(args.cwd,'notes.md'),'utf8'),'原文')
      }else if(args.phase==='round'){
        assert.notEqual(args.cwd,root)
        assert.deepEqual(readdirSync(args.cwd),[])
        assert.equal(args.access.project,false)
        assert.equal(args.access.web,false)
        assert(!args.prompt.includes(root))
        assert(!args.execution)
      }else{
        assert.equal(args.cwd,root)
        assert(!args.execution)
      }
      return (await f.run?.(args))??('模拟意见 '+args.agent)
    }
  })
  host=boot()
  t.after(()=>{
    host.close()
    const dir=realpathSync.native(home)
    assert.equal(path.dirname(dir),parent)
    assert.match(path.basename(dir),/^rs-parallel-[a-z0-9]+$/i)
    rmSync(dir,{recursive:true,force:true})
  })
  async function send(action,data={},fail=false,type='parallel'){
    const request='parallel-'+(++serial)
    await host.handle({type,action,id:row?.id,rev:row?.rev,request,...data})
    const err=events.find(m=>m.type==='error'&&m.request===request)
    if(fail)assert.ok(err,'expected rejection for '+action)
    else assert.ok(!err,err?.message)
    return events.find(m=>m.type==='parallel'&&m.request===request)||row
  }
  return Object.assign(f,{calls,events,file,root,send,getRow:()=>row,getHost:()=>host,
    create:params=>send('create',{path:root,goal,planner:'agy',jobs,auto:false,...params}),
    approve:(items=jobs)=>send('approve',{confirmed:true,jobs:items}),
    restart:async()=>{host.close();host=boot();await host.handle({type:'ready'})},
    apply:async(selected,action='apply',confirm=true)=>{
      const request='ws-'+(++serial)
      await host.handle({type:'workspace',request,path:root,taskId:row.id,rev:row.rev,action,
        id:row.preview?.id,confirmed:confirm,selected})
      return events.find(m=>m.request===request)
    }})
}

test('manual approval starts both writers concurrently, keeps their copies separate and reviews only applied outputs',async t=>{
  const x=bench(t),gate=Promise.withResolvers(),entered=new Set()
  const timer=setTimeout(()=>gate.reject(Error('writers did not overlap')),15000)
  t.after(()=>clearTimeout(timer))
  x.run=async a=>{
    if(a.phase==='execute'){
      entered.add(a.agent)
      if(entered.size===2)gate.resolve()
      await gate.promise
      assert(!existsSync(path.join(a.cwd,a.agent==='codex'?'second.txt':'codex.txt')))
      writeFileSync(path.join(a.cwd,a.agent==='codex'?'codex.txt':'second.txt'),a.agent)
      writeFileSync(path.join(a.cwd,'notes.md'),'variant '+a.agent)
      a.onEvent({kind:'progress',text:'生成 '+a.agent+' 的候选'})
      return '草稿意见 '+a.agent
    }
    if(a.phase==='review'){
      const rel=a.agent==='claude'?'notes.md':'second.txt'
      assert.ok(a.prompt.includes(rel))
      assert.ok(!a.prompt.includes(a.agent==='claude'?'second.txt':'notes.md'))
      assert.ok(!a.prompt.includes('上一位验收'))
      a.onEvent({kind:'activity',text:'核对文件',evidence:true,readPath:rel})
      return '上一位验收 '+a.agent
    }
  }
  await x.create()
  assert.equal(x.getRow().state,'parallelPlan')
  await x.send('approve',{jobs,confirmed:'true'},true)
  await x.send('',{type:'execute',confirmed:true},true)
  assert.equal(x.calls.length,0)
  await x.approve()
  clearTimeout(timer)
  assert.equal(x.getRow().state,'parallelResults')
  assert.equal(entered.size,2)
  assert.equal(new Set(x.calls.map(a=>a.cwd)).size,2)
  assert.ok(x.calls.every(a=>!existsSync(a.cwd)))
  assert.equal(x.getRow().parallel.summary.conflicts.length,1)
  assert.equal(readFileSync(x.file('notes.md'),'utf8'),'原文')
  assert(!x.calls.some(a=>a.phase==='review'))
  await x.restart()
  assert.equal(x.calls.length,2)
  const diff=await x.send('diff',{agent:'codex',rel:'notes.md'})
  assert.equal(diff.before.text,'原文')
  assert.equal(diff.after.text,'variant codex')
  await x.send('merge',{confirmed:true,choices:{}},true)
  await x.send('merge',{confirmed:true,choices:{'notes.md':'agy'}},true)
  await x.send('merge',{confirmed:true,choices:{'notes.md':'codex'}})
  assert.equal(x.getRow().state,'preview')
  const stored=x.getHost().db.prepare('SELECT data FROM tasks WHERE id=?').get(x.getRow().id)
  assert.equal(JSON.parse(stored.data).state,'parallelPreview')
  assert.equal(x.getHost().list()[0].state,'preview')
  await x.restart()
  const selected=['notes.md','second.txt']
  assert.equal((await x.apply(selected,'apply',false)).type,'error')
  assert(!existsSync(x.file('second.txt')))
  const receipt=await x.apply(selected)
  assert.ok(receipt.backupId,receipt.message)
  assert.equal(readFileSync(x.file('notes.md'),'utf8'),'variant codex')
  assert.equal(readFileSync(x.file('second.txt'),'utf8'),'claude')
  assert(!existsSync(x.file('codex.txt')))
  assert.equal(x.getRow().state,'reviewed')
  assert.deepEqual(x.calls.slice(2).map(a=>a.agent).sort(),['claude','codex'])
  assert.ok(x.getRow().entries.filter(e=>e.step?.phase==='review').every(e=>e.step.evidence))
  const w=x.getHost()
  const ask=async(action,data)=>{const request='ws-'+(1000+x.events.length);await w.handle({type:'workspace',request,path:x.root,action,...data});return x.events.find(e=>e.request===request)}
  const undo=await ask('prepare',{op:'undo',backupId:receipt.backupId})
  assert.ok(undo.preview)
  assert.equal((await ask('apply',{id:undo.preview.id,selected,confirmed:true})).type,'workspace')
  assert.equal(readFileSync(x.file('notes.md'),'utf8'),'原文')
  assert(!existsSync(x.file('second.txt')))
  assert.equal(x.calls.length,4)
})

test('automatic split is advisory, malformed output never starts workers, new plans require confirmation',async t=>{
  const x=bench(t)
  x.run=a=>a.phase==='proposal'?JSON.stringify({jobs:jobs.map(j=>({...j,text:'建议'+j.agent}))}):'模拟'
  await x.create({auto:true,jobs:jobs.map(j=>({...j,text:''}))})
  assert.equal(x.getRow().state,'parallelPlan')
  assert.deepEqual(x.getRow().parallel.jobs.map(j=>j.text),['建议codex','建议claude'])
  assert.deepEqual(x.calls.map(a=>a.phase),['proposal'])
  const old=x.getRow().rev
  await x.approve()
  assert.equal(x.calls.length,3)
  assert.equal(x.getRow().state,'parallelResults')
  await x.send('approve',{jobs,confirmed:true,rev:old},true)
  await x.send('merge',{choices:{},confirmed:true},true)
  assert.equal(x.calls.length,3)
  await x.send('merge',{choices:{},confirmed:true,reviewText:true})
  assert.equal(x.getRow().state,'reviewed')
  const checks=x.calls.filter(a=>a.phase==='round')
  assert.equal(checks.length,2)
  assert.ok(checks.every(a=>!existsSync(a.cwd)))
  await x.send('replan',{confirmed:true})
  assert.equal(x.getRow().state,'parallelPlan')
  x.run=()=>JSON.stringify({jobs:[{agent:'other',text:'绕过批准'}],confirmed:true})
  await x.create({auto:true})
  assert.equal(x.getRow().state,'parallelPlan')
  assert.ok(x.getRow().parallel.error)
  assert.equal(x.calls.filter(a=>a.phase==='execute').length,2)
})

test('one stopped worker and one failed worker leave the third result available; retry is scoped',async t=>{
  const x=bench(t),started=Promise.withResolvers()
  let interrupted=true
  x.run=async a=>{
    if(interrupted&&a.agent==='codex'){
      started.resolve()
      await new Promise((_,reject)=>a.signal.addEventListener('abort',()=>reject(a.signal.reason),{once:true}))
    }
    if(a.agent==='claude')throw Error('模拟失败')
    writeFileSync(path.join(a.cwd,a.agent+'.txt'),'saved')
  }
  await x.create({jobs:three})
  const run=x.approve(three)
  await started.promise
  await x.send('stop',{agent:'codex',rev:0})
  await run
  assert.deepEqual(x.getRow().parallel.jobs.map(j=>j.status),['stopped','failed','done'])
  await x.restart()
  interrupted=false
  await x.send('retry',{agent:'codex'},true)
  await x.send('retry',{agent:'agy',confirmed:true},true)
  await x.send('retry',{agent:'codex',confirmed:true})
  await x.send('merge',{choices:{},confirmed:true},true)
  await x.send('skip',{agent:'claude',confirmed:true})
  assert.equal(x.calls.length,4)
  assert.deepEqual(x.calls.map(c=>c.agent).sort(),['agy','claude','codex','codex'])
  await x.send('merge',{choices:{},confirmed:true})
  assert.deepEqual(x.getRow().preview.rows.map(r=>r.rel).sort(),['agy.txt','codex.txt'])
  assert.equal((await x.apply([],'discard')).type,'workspace')
  assert.equal(x.getRow().state,'parallelPlan')
  assert(!existsSync(x.file('agy.txt')))
  assert.equal(x.calls.length,4)
})

test('unregistered roles, self review, duplicate members and stale plans are rejected before dispatch',async t=>{
  const x=bench(t)
  for(const bad of [[jobs[0]],[jobs[0],jobs[0]],[...jobs,{agent:'api_'+'1'.repeat(32),text:'a',reviewer:'agy'}],[jobs[0],{...jobs[1],reviewer:'claude'}]]){
    await x.send('create',{path:x.root,goal,planner:'agy',jobs:bad,auto:false},true)
  }
  await x.create()
  writeFileSync(x.file('new.txt'),'external')
  await x.send('approve',{jobs,confirmed:true},true)
  assert.equal(x.calls.length,0)
  assert.equal(x.getRow().state,'parallelPlan')
  await x.send('replan',{confirmed:true})
  await x.approve()
  writeFileSync(x.file('new.txt'),'more external')
  await x.send('merge',{choices:{},confirmed:true},true)
  assert.equal(x.calls.length,2)
  assert.equal(x.getRow().state,'parallelResults')
})

test('failure between candidate storage and task persistence rolls back just that worker',async t=>{
  const x=bench(t)
  x.run=a=>writeFileSync(path.join(a.cwd,a.agent+'.txt'),a.agent)
  await x.create()
  const host=x.getHost(),record=host.persist.bind(host)
  let injected=false
  host.persist=task=>{
    if(!injected&&task.parallel.jobs[0].status==='done'){
      injected=true
      throw Error('synthetic task write failure')
    }
    record(task)
  }
  await x.approve()
  assert.ok(injected)
  await x.restart()
  const task=x.getRow()
  assert.deepEqual(task.parallel.jobs.map(j=>j.status),['failed','done'])
  assert.deepEqual(task.parallel.summary.rows.map(r=>r.rel),['claude.txt'])
  assert.deepEqual(x.getHost().parallel.files.summary(task.id,['codex']).rows,[])
  assert.ok(!task.entries.some(e=>e.phase==='parallelWriter'&&e.who==='codex'))
  await x.send('retry',{confirmed:true,agent:'codex'})
  assert.equal(x.getRow().parallel.summary.rows.length,2)
  assert.equal(x.calls.length,3)
})

test('skipping all versions requires explicit finish and never starts an unapproved reviewer',async t=>{
  const x=bench(t)
  x.run=a=>writeFileSync(path.join(a.cwd,'notes.md'),a.agent)
  await x.create();await x.approve()
  const req={confirmed:true,choices:{'notes.md':null}}
  await x.send('merge',req,true)
  await x.send('merge',{...req,reviewText:true},true)
  assert.equal(x.getRow().state,'parallelResults')
  await x.send('merge',{...req,finishEmpty:true})
  assert.equal(x.getRow().state,'closed')
  assert.equal(x.calls.length,2)
  assert.equal(readFileSync(x.file('notes.md'),'utf8'),'原文')
})

test('identical changes with only coauthors available are explicitly held for manual verification',async t=>{
  const x=bench(t)
  x.run=a=>writeFileSync(path.join(a.cwd,'same.md'),'一致')
  await x.create();await x.approve()
  assert.equal(x.getRow().parallel.summary.rows.length,1)
  await x.send('merge',{confirmed:true,choices:{}})
  const receipt=await x.apply(['same.md'])
  assert.ok(receipt.backupId)
  assert.equal(x.calls.length,2)
  assert.deepEqual(x.getRow().parallel.review.manual,['same.md'])
  assert.equal(x.getRow().entries.at(-1).title,'需主持人核对')
  await x.restart()
  await x.send('',{type:'review'},true)
  assert.equal(x.calls.length,2)
})

test('recovering a run keeps the completed candidate, stops its peer and needs explicit retry',async t=>{
  const x=bench(t)
  x.run=a=>writeFileSync(path.join(a.cwd,a.agent+'.txt'),a.agent)
  await x.create()
  await x.approve()
  const w=x.getHost(),partial=w.read(x.getRow().id)
  w.parallel.files.clear(partial.id,'claude')
  partial.state='parallelRun'
  partial.parallel.jobs[1].status='running'
  partial.entries=partial.entries.filter(e=>!(e.phase==='parallelWriter'&&e.who==='claude'))
  Object.assign(partial.parallel.jobs[1],{answer:'',files:0})
  w.persist(partial)
  await x.restart()
  assert.equal(x.getRow().state,'parallelResults')
  assert.deepEqual(x.getRow().parallel.jobs.map(j=>j.status),['done','stopped'])
  assert.deepEqual(x.getRow().parallel.summary.rows.map(r=>r.rel),['codex.txt'])
  assert.equal(x.calls.length,2)
  await x.send('retry',{agent:'claude'},true)
  await x.send('retry',{agent:'claude',confirmed:true})
  assert.equal(x.calls.filter(c=>c.agent==='codex').length,1)
  assert.equal(x.calls.filter(c=>c.agent==='claude').length,2)
  assert.equal(x.getRow().parallel.summary.rows.length,2)
  await x.send('finish',{confirmed:true})
  assert.equal(x.getRow().state,'closed')
  assert.deepEqual(x.getHost().parallel.files.summary(partial.id,['codex','claude']).rows,[])
  assert.deepEqual(readdirSync(x.root),['notes.md'])
})
