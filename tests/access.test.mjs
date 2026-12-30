import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {existsSync,mkdirSync,mkdtempSync,realpathSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {Workspace} from '../workflow.mjs'
import {checkedAccess,checkedPositions,effectiveAccess} from '../access.mjs'

function setup(t){
  const root=mkdtempSync(path.join(realpathSync.native(tmpdir()),'team-access-'))
  const dir=path.join(root,'project-private-marker')
  mkdirSync(dir)
  const file=path.join(dir,'unique-file-name.txt'),photo=path.join(dir,'unique-plot-name.png')
  writeFileSync(file,'ONLY_VISIBLE_EXCERPT')
  writeFileSync(photo,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'))
  const calls=[],messages=[],queries=[]
  let fail=false,state
  const desk=new Workspace(path.join(root,'history.sqlite'),m=>{
    messages.push(m)
    if(m.task)state=structuredClone(m.task)
  },{
    detect:()=>({codex:'mock',agy:'mock',claude:'mock'}),
    lookupDOIs:async q=>{queries.push(q);return 'REGISTERED_EXAMPLE'},
    runAgent:async args=>{
      calls.push({...args,empty:readdirSync(args.cwd).length===0})
      if(fail){fail=false;throw Error('Test interrupted')}
      return 'response-of-'+args.agent+'-'+calls.length
    }
  })
  const act=async(type,data={})=>{
    await desk.handle({id:state?.id,rev:state?.rev,type,...data})
    return state
  }
  const start=(data={})=>act('room.create',{members:['codex','claude','agy'],path:dir,text:'CORE_TOPIC',...data})
  t.after(()=>{
    desk.close()
    assert.equal(path.dirname(realpathSync.native(root)),realpathSync.native(tmpdir()))
    assert.match(path.basename(root),/^team-access-/)
    rmSync(root,{recursive:true})
  })
  return {dir,file,photo,calls,messages,queries,act,start,failNext(){fail=true}}
}

test('five discussion switches are boolean and never grant execution or Claude web access',()=>{
  for(const bad of [null,'yes',[],{all:{}},{codex:{shell:true}},{claude:{write:true}},{agy:{web:1}},{agy:{project:'false'}},{claude:null}])
    assert.throws(()=>checkedAccess(bad))
  assert.equal(checkedAccess({claude:{web:true}}).claude.web,false)
  const off=checkedAccess({codex:{project:false,history:false}})
  const preserved=checkedAccess({codex:{history:true}},off)
  assert.ok(!preserved.codex.project&&preserved.codex.history)
  assert.equal(effectiveAccess({access:preserved},{access:off},'codex').history,false)
  for(const bad of [{unknown:'lost'},{agy:'t'.repeat(33)},{agy:'key\nx'},{claude:'api_key=synthetic'}])assert.throws(()=>checkedPositions(bad))
})

test('each participant sees only its own position, permitted context and working directory',async t=>{
  const s=setup(t)
  const first=await s.start({
    positions:{codex:'量化审查',claude:'逻辑评审',agy:'资料整理'},
    roles:{codex:'计算视角',claude:'反例视角',agy:'目录视角'},
    access:{codex:{project:false,web:false},claude:{project:false,history:false}},
    files:[s.file,s.photo]
  })
  assert.equal(first.state,'listening')
  const [codex,claude,agy]=s.calls
  for(const restricted of [codex,claude]){
    assert.equal(restricted.empty,true)
    assert.notEqual(restricted.cwd,s.dir)
    assert.ok(!existsSync(restricted.cwd))
    assert.deepEqual(restricted.images,[])
    assert.doesNotMatch(restricted.prompt,/project-private-marker|unique-file-name|unique-plot-name|ONLY_VISIBLE_EXCERPT/)
    assert.ok(!restricted.access.web&&!restricted.access.project)
  }
  assert.notEqual(codex.cwd,claude.cwd)
  assert.match(codex.prompt,/量化审查/)
  assert.doesNotMatch(codex.prompt,/逻辑评审|反例视角|资料整理|目录视角/)
  assert.equal(agy.cwd,s.dir)
  assert.match(agy.prompt,/ONLY_VISIBLE_EXCERPT/)
  assert.deepEqual(first.calls.map(c=>c.context.attachmentCount),[0,0,2])
  assert.equal(first.entries.find(e=>e.who==='claude').position,'逻辑评审')
  const second=await s.act('room.next',{text:'NEW_DIRECT_MESSAGE'})
  assert.equal(second.state,'listening')
  const nextClaude=s.calls.findLast(x=>x.agent==='claude')
  assert.doesNotMatch(nextClaude.prompt,/response-of-|ONLY_VISIBLE_EXCERPT|unique-file-name/)
  assert.match(nextClaude.prompt,/NEW_DIRECT_MESSAGE/)
  assert.match(nextClaude.prompt,/CORE_TOPIC/)
  assert.match(s.calls.at(-1).prompt,/response-of-claude/)
  assert.doesNotMatch(s.calls.at(-1).prompt,/unique-plot-name|unique-file-name/)
  const info=second.calls.slice(-3).find(c=>c.who==='claude').context
  assert.equal(info.history.length,0)
  assert.equal(info.position,'逻辑评审')
  assert.equal(info.access.history,false)
  await s.act('room.next',{text:'@Claude 解释这段',quote:first.entries.find(e=>e.who==='codex').id})
  assert.match(s.calls.at(-1).prompt,/response-of-codex/)
})
test('revoking access applies immediately to retries, but granting access cannot expand an old turn',async t=>{
  const s=setup(t)
  s.failNext()
  const paused=await s.start({members:['codex'],files:[s.file],positions:{codex:'第一岗位'}})
  assert.equal(paused.state,'halted')
  await s.act('room.settings',{positions:{codex:'后续岗位'},access:{codex:{project:false}}})
  const retried=await s.act('room.retry')
  assert.equal(retried.state,'listening')
  assert.equal(s.calls[1].empty,true)
  assert.match(s.calls[1].prompt,/第一岗位/)
  assert.doesNotMatch(s.calls[1].prompt,/后续岗位|ONLY_VISIBLE_EXCERPT/)
  const next=await s.act('room.next',{text:'second'})
  assert.equal(next.state,'listening')
  assert.ok(s.calls[2].empty)
  await s.act('room.settings',{access:{codex:{project:true}}})
  await s.act('room.redo',{entry:next.entries.at(-1).id})
  assert.ok(s.calls[3].empty)
  await s.act('room.next',{text:'third'})
  assert.equal(s.calls[4].cwd,s.dir)
})
test('all-blocked attachments, blocked DOI requests and invalid grants fail before any external use',async t=>{
  const s=setup(t)
  await s.start({members:['agy'],files:[s.file],access:{agy:{project:false}}})
  assert.equal(s.calls.length,0)
  assert.match(s.messages.at(-1).message,/附件/)
  const r=await s.start({members:['agy'],access:{agy:{web:false,project:false}}})
  await s.act('room.verify',{text:'10.1234/test',registry:true,target:'agy'})
  assert.equal(s.queries.length,0)
  assert.equal(s.calls.length,1)
  assert.match(s.messages.at(-1).message,/网页/)
  await s.act('room.settings',{access:{agy:{execute:true}}})
  assert.equal(s.messages.at(-1).type,'error')
  await s.act('room.next',{text:'one more',access:{agy:{project:true}}})
  assert.equal(s.calls.at(-1).empty,true)
  assert.equal(r.state,'listening')
})
test('old rooms without policies keep their previous read-only defaults, not another room’s restrictions',async t=>{
  const s=setup(t)
  const old=await s.start({members:['codex','agy']})
  assert.deepEqual(old.calls[0].context.access,{project:true,web:true,history:true,sharedMemory:true,memberMemory:true})
  await s.act('room.settings',{access:{agy:{project:false}},members:['codex']})
  const updated=await s.act('room.settings',{members:['codex','agy']})
  assert.equal(updated.access.agy.project,false)
  const next=await s.start({members:['agy']})
  assert.equal(next.access.agy.project,true)
})
