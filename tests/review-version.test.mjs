import test from 'node:test'
import {recordedWriter} from './recorded-writer.mjs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,realpathSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {Workspace,makePrompt} from '../workflow.mjs'

// Use an isolated project beside (not inside) the database. The task scheduler,
// SQLite, snapshots and optional Git repository are real. Clients are fixtures.
function scenario(t,{git=false}={}){
  const base=realpathSync.native(tmpdir())
  const home=mkdtempSync(path.join(base,'rs-review-version-'))
  const dir=path.join(home,'project'),db=path.join(home,'state.sqlite')
  mkdirSync(dir)
  const output=path.join(dir,'report.txt')
  const command=(...args)=>execFileSync('git',['-c','core.hooksPath='+(process.platform==='win32'?'NUL':'/dev/null'),
    '-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],
    {cwd:dir,windowsHide:true,env:{...process.env,GIT_ALLOW_PROTOCOL:'',GIT_TERMINAL_PROMPT:'0'}})
  if(git){
    command('init','-q','-b','main')
    command('commit','-q','--allow-empty','--no-gpg-sign','-m','start')
  }
  const calls=[],events=[]
  const boot=()=>new Workspace(db,event=>events.push(structuredClone(event)),{
    executeWriter:recordedWriter,
    detect:()=>({agy:'mock',claude:'mock',codex:'mock'}),
    runAgent:async a=>{
      calls.push(a)
      if(a.phase==='execute')writeFileSync(output,'written by fixture')
      if(a.phase==='review'){
        readFileSync(output)
        a.onEvent({kind:'activity',text:'read',evidence:true,readPath:'report.txt'})
      }
      await x.during?.(a)
      return a.agent+'_'+a.phase+'_RESULT'
    }
  })
  let ws=boot()
  t.after(()=>{
    ws.close()
    const actual=realpathSync.native(home)
    assert.equal(path.dirname(actual),base)
    assert.match(path.basename(actual),/^rs-review-version-[\w-]+$/)
    rmSync(actual,{recursive:true,force:true})
  })
  const x={calls,output,command,events,get ws(){return ws},
    restart(){ws.close();ws=boot()},
    current(){return ws.read(ws.list()[0].id)},
    writes:()=>calls.filter(a=>a.phase==='execute').length,
    reviews:()=>calls.filter(a=>a.phase==='review').map(a=>a.agent),
    async send(type,extra={}){
      const row=type==='create'?{}:x.current()
      await ws.handle({type,id:row.id,rev:row.rev,...extra})
      return x.current()
    },
    start:()=>x.send('create',{text:'Review report.txt',path:dir,
      taskTeam:{planner:'agy',executor:'codex',reviewers:['agy','claude']}}),
    approve:()=>x.send('execute',{confirmed:true})
  }
  return x
}

function invalid(row){
  assert.equal(row.state,'failed')
  assert.equal(row.retry,'review')
  assert.equal(row.reviewInvalid,true)
  assert.equal(row.reviewIndex,0)
  assert.equal(row.entries.at(-1).kind,'warning')
  assert.match(row.entries.at(-1).text,/重新规划/)
  assert.equal(row.entries.some(e=>e.round===row.round&&e.phase==='review'&&!e.invalidated),false)
}

test('changing branches between reviewers invalidates the first verdict and never calls the next reviewer',async t=>{
  const x=scenario(t,{git:true})
  await x.start()
  const scan=x.ws.api.snapshot
  let checks=0
  x.ws.api.snapshot=async (cwd,stage)=>{
    if(stage==='review-before'&&++checks===2)x.command('switch','-q','-c','other')
    return scan(cwd)
  }
  const row=await x.approve()
  invalid(row)
  assert.deepEqual(x.reviews(),['agy'])
  assert.equal(row.entries.find(e=>e.text==='agy_review_RESULT').invalidated,true)
  assert.doesNotMatch(makePrompt(row,'proposal'),/agy_review_RESULT/)
  x.restart()
  assert.ok(x.ws.list()[0].reviewInvalid)
  for(const cmd of ['retry','execute'])invalid(await x.send(cmd,{confirmed:true}))
  invalid(await x.send('review'))
  assert.deepEqual(x.reviews(),['agy'])
  x.command('switch','-q','main')
  const restored=await x.send('review')
  assert.equal(restored.state,'reviewed')
  assert.ok(!restored.reviewInvalid)
  assert.deepEqual(x.reviews(),['agy','agy','claude'])
  assert.equal(x.writes(),1)
  assert.doesNotMatch(x.calls.at(-1).prompt,/agy_review_RESULT/)
})

for(const actor of ['agy','claude'])test(actor+' cannot return a verdict after a mid-review file change',async t=>{
  const x=scenario(t)
  await x.start()
  x.during=a=>{
    if(a.phase==='review'&&a.agent===actor)writeFileSync(x.output,'external change while reviewing')
  }
  const row=await x.approve()
  invalid(row)
  assert.equal(row.entries.some(e=>e.text===actor+'_review_RESULT'),false)
  assert.equal(x.reviews().length,actor==='agy'?1:2)
  x.during=null
  invalid(await x.send('review'))
  assert.equal(x.writes(),1)
  const plan=await x.send('discuss')
  assert.equal(plan.state,'planned')
  assert.ok(!plan.reviewInvalid)
  assert.doesNotMatch(x.calls.at(-1).prompt,/agy_review_RESULT/)
  assert.equal((await x.approve()).state,'reviewed')
  assert.equal(x.writes(),2)
})

test('restart and retry cannot finish a partial review against different files',async t=>{
  const x=scenario(t)
  await x.start()
  x.during=a=>{if(a.phase==='review'&&a.agent==='claude')throw Error('offline')}
  assert.equal((await x.approve()).retry,'review')
  x.restart()
  writeFileSync(x.output,'newer output')
  invalid(await x.send('retry'))
  assert.deepEqual(x.reviews(),['agy','claude'])
  assert.equal(x.writes(),1)
})

test('a partial write cannot be reviewed after an unrelated external edit',async t=>{
  const x=scenario(t)
  await x.start()
  x.during=a=>{if(a.phase==='execute')throw Error('partial')}
  assert.equal((await x.approve()).retry,'execute')
  writeFileSync(x.output,'changed externally')
  invalid(await x.send('review'))
  assert.deepEqual(x.reviews(),[])
  assert.equal(x.writes(),1)
})

test('an incidental ctime change is host-only but remains part of every review and approval check',async t=>{
  const x=scenario(t)
  let ctime=10,written=false
  x.ws.api.inspectRepo=async()=>({git:false,dirty:0})
  x.ws.api.snapshot=async()=>({
    kind:'folder',notes:[],dirty:[],
    data:[['control.txt','2.10.'+ctime+'.42.33188'],...(written?[['report.txt','6.11.11.43.33188']]:[])]
  })
  x.during=a=>{if(a.phase==='execute'){written=true;ctime++}}
  await x.start()
  const verified=await x.approve()
  assert.equal(verified.state,'reviewed')
  const files=verified.entries.find(e=>e.kind==='files')
  assert.deepEqual(files.files,['report.txt'])
  assert.deepEqual(files.metadataOnly,['control.txt'])
  assert.match(files.text,/control\.txt/)
  assert.match(files.text,/新增 1、修改 0、删除 0/)
  assert.ok(!verified.entries.some(e=>e.reviewWarning))
  for(const c of x.calls)assert.doesNotMatch(c.prompt,/control\.txt/)
  ctime++
  assert.equal((await x.approve()).state,'reviewed')
  assert.equal(x.writes(),1)
  assert.match(x.events.at(-1).message,/项目文件/)
  invalid(await x.send('review'))
  assert.deepEqual(x.reviews(),['agy','claude'])
})

test('recovery between a successful writer and its snapshot does not reuse the pre-write approval',async t=>{
  const x=scenario(t)
  await x.start()
  const scan=x.ws.api.snapshot
  let interrupted
  x.ws.api.snapshot=async(cwd,stage)=>{
    if(stage==='after')interrupted=x.current()
    return scan(cwd)
  }
  await x.approve()
  assert.equal(interrupted.state,'review')
  assert.equal(interrupted.approval,null)
  x.ws.persist(interrupted)
  x.restart()
  assert.equal(x.current().retry,'review')
  const count=x.reviews().length
  invalid(await x.send('retry'))
  assert.equal(x.reviews().length,count)
  assert.equal(x.writes(),1)
})

test('a legacy interrupted review lacking a checked first verdict requires a fresh complete review',async t=>{
  const x=scenario(t)
  await x.start()
  x.during=a=>{if(a.phase==='review'&&a.agent==='claude')throw Error('offline')}
  const partial=await x.approve()
  delete partial.entries.find(e=>e.phase==='review').reviewVerified
  x.ws.persist(partial)
  x.restart()
  x.during=null
  invalid(await x.send('retry'))
  assert.deepEqual(x.reviews(),['agy','claude'])
  assert.equal((await x.send('review')).state,'reviewed')
  assert.deepEqual(x.reviews(),['agy','claude','agy','claude'])
  assert.equal(x.writes(),1)
})

for(const stage of ['after','review-before','review-after'])test('unavailable '+stage+' snapshot prevents acceptance',async t=>{
  const x=scenario(t)
  await x.start()
  const scan=x.ws.api.snapshot
  x.ws.api.snapshot=async(cwd,when)=>{
    if(when===stage){
      if(stage==='review-after')throw Error('diagnostic not for the UI')
      return {kind:'unavailable',data:[],notes:[],dirty:[]}
    }
    return scan(cwd)
  }
  const row=await x.approve()
  invalid(row)
  assert.doesNotMatch(JSON.stringify(row),/diagnostic not for the UI/)
  assert.equal(x.reviews().length,stage==='review-after'?1:0)
  x.ws.api.snapshot=scan
  if(stage==='after'){
    assert.equal(row.approval,null)
    invalid(await x.send('review'))
    assert.deepEqual(x.reviews(),[])
  }else assert.equal((await x.send('review')).state,'reviewed')
  assert.equal(x.writes(),1)
})
