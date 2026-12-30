import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,mkdirSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {Knowledge,folderKey,memoryPlan} from '../knowledge.mjs'
import {Workspace} from '../workflow.mjs'

const ids=['agy','codex','claude']
const legacy='CREATE TABLE memories(id TEXT PRIMARY KEY, folder TEXT NOT NULL, created INTEGER NOT NULL, text TEXT NOT NULL)'
function fixture(t){
  const db=new DatabaseSync(':memory:')
  db.exec(legacy)
  t.after(()=>db.close())
  const a=path.resolve('first','same'),b=path.resolve('second','same')
  const kb=new Knowledge(db)
  const write=(m,room=null,cwd=a)=>kb.write(cwd,{confirmed:true,...m},room)
  const lookup=audience=>kb.inspect(a).memories.find(n=>n.audience===audience)
  return {a,b,db,kb,write,lookup}
}

test('旧版共享表独立可读，专属的正文与来源均不出现在旧表或共享计划中',t=>{
  const {a,b,db,kb,write}=fixture(t)
  db.prepare('INSERT INTO memories VALUES(?,?,?,?)').run('old',folderKey(a),1,'旧共享内容')
  assert.equal(kb.view(a).memories[0].audience,'shared')
  assert.equal(kb.hasTable('member_memories'),false)
  write({text:'仅甲正文',audience:'claude',reference:'仅甲来源'})
  assert.equal(kb.hasTable('note_meta'),false)
  assert.equal(db.prepare('SELECT count(*) AS n FROM memories').get().n,1)
  write({text:'新共享内容',category:'研究进度'})
  write({text:'仅乙正文',audience:'agy',reference:'仅乙来源'})
  const old=db.prepare('SELECT * FROM memories m LEFT JOIN note_meta a ON m.id=a.id WHERE m.folder=?').all(folderKey(a))
  assert.equal(old.length,2)
  assert.doesNotMatch(JSON.stringify(old),/仅甲|仅乙/)
  assert.doesNotMatch(JSON.stringify(kb.view(a)),/仅甲|仅乙/)
  assert.equal(kb.list(a).length,2)
  const ui=kb.inspect(a)
  assert.equal(ui.memories.length,4)
  assert.deepEqual(ui.inheritance,kb.view(a).inheritance)
  assert.deepEqual(memoryPlan(ui.memories),memoryPlan(kb.list(a)))
  assert.equal(memoryPlan(ui.memories,true,ui.memories.map(n=>n.id)).info.memberCount,0)
  assert.deepEqual(kb.inspect(b).memories,[])
})

test('每个成员单独计算权限、独立预算与预览，关闭后不发送',t=>{
  const {a,b,kb,write}=fixture(t)
  write({text:'公共前提'})
  for(const id of ids)write({audience:id,text:'视角-'+id,reference:'依据-'+id})
  write({audience:'codex',text:'关闭内容',enabled:false})
  const access={agy:{sharedMemory:false},codex:{memberMemory:false},claude:{sharedMemory:false,memberMemory:false}}
  const ui=kb.inspect(a,true,access)
  for(const id of ids){
    const current=kb.forMember(a,id)
    assert.match(current.text,/公共前提/)
    assert.ok(current.text.includes('视角-'+id)&&current.text.includes('依据-'+id))
    assert.doesNotMatch(current.text,/关闭内容/)
    assert.equal(current.info.sharedCount,1)
    assert.equal(current.info.memberCount,1)
    assert.equal(current.info.skipped,0)
    for(const other of ids.filter(other=>other!==id)){
      assert.ok(!current.text.includes('视角-'+other)&&!current.text.includes('依据-'+other))
    }
    const restricted=kb.forMember(a,id,true,access[id])
    assert.deepEqual(restricted.info,ui.memberPlans[id])
    assert.equal(restricted.info.sharedCount,Number(id==='codex'))
    assert.equal(restricted.info.memberCount,Number(id==='agy'))
    assert.equal(restricted.text.includes('公共前提'),id==='codex')
    assert.equal(restricted.text.includes('视角-'),id==='agy')
    assert.equal(kb.forMember(a,id,false).text,'')
    assert.equal(kb.forMember(a,id,true,{},[]).text,'')
    assert.equal(kb.forMember(b,id).text,'')
  }
  assert.throws(()=>kb.forMember(a,'shared'))
  assert.throws(()=>kb.forMember(a,'unknown'))
  assert.throws(()=>kb.forMember(a,'agy',true,{sharedMemory:'false'}))
})
test('编辑、停用、置顶或删除只影响本目录原成员，重答不会获得编辑后内容',t=>{
  const {a,b,kb,write,lookup}=fixture(t)
  const room={id:'room:example',cwd:a,title:'待检验的问题',entries:[
    {id:'note',kind:'answer',who:'codex',round:3},
    {id:'old',kind:'answer',who:'codex',round:2,superseded:true}
  ]}
  write({text:'成员原文',audience:'codex',sourceEntry:'note',reference:'注记'},room)
  const first=lookup('codex')
  const before=kb.forMember(a,'codex').info
  assert.equal(first.source.entry,'note')
  assert.equal(first.source.who,'codex')
  assert.equal(first.source.round,3)
  for(const audience of ['shared','agy','claude','unknown',null]){
    assert.throws(()=>write({edit:first.id,text:'篡改',audience}))
    assert.throws(()=>write({remove:first.id,audience}))
  }
  assert.throws(()=>write({edit:first.id,text:'跨目录'},null,b))
  assert.throws(()=>write({sourceEntry:'note',text:'跨目录'},room,b))
  assert.throws(()=>write({sourceEntry:'old',text:'替换来源'},room))
  assert.throws(()=>write({audience:'codex',text:first.text}))
  assert.throws(()=>write({text:first.text}))
  assert.throws(()=>write({edit:first.id,remove:first.id}))
  assert.throws(()=>write({edit:first.id,text:'不可保存',confirmed:false}))
  assert.deepEqual(lookup('codex'),first)
  write({edit:first.id,pinned:true,enabled:false})
  const off=lookup('codex')
  assert.notEqual(off.id,first.id)
  assert.deepEqual(off.source,first.source)
  assert.equal(off.reference,'注记')
  assert.equal(off.pinned,true)
  assert.equal(kb.forMember(a,'codex').text,'')
  write({edit:off.id,text:'成员修订',enabled:true})
  const current=lookup('codex')
  assert.equal(kb.forMember(a,'codex',true,{},new Set(before.ids)).text,'')
  assert.match(kb.forMember(a,'codex').text,/成员修订/)
  assert.throws(()=>write({remove:first.id}))
  write({remove:current.id})
  assert.equal(kb.inspect(a).memories.length,0)
  assert.equal(kb.forMember(a,'codex',true,{},[current.id]).text,'')
})
test('专属和共享记忆一起按置顶及长度限额选择，别人的记忆不会挤占空间',t=>{
  const {a,kb,write}=fixture(t)
  write({text:'保留边界条件',pinned:true,audience:'agy'})
  for(let i=0;i<6;i++)write({text:'第'+i+'项'+String(i).repeat(1100)+'末尾'+i,audience:'agy'})
  write({text:'公共条目'})
  const plan=kb.forMember(a,'agy')
  assert.match(plan.text,/保留边界条件/)
  assert.ok(plan.info.chars<=3900)
  assert.equal(plan.info.skipped,3)
  assert.equal(plan.info.sharedCount,1)
  assert.equal(plan.info.memberCount,4)
  for(let i=0;i<6;i++)assert.equal(plan.text.includes('第'+i+'项'),plan.text.includes('末尾'+i))
  const other=kb.forMember(a,'claude')
  assert.equal(other.info.total,1)
  assert.equal(other.info.skipped,0)
  assert.equal(other.info.memberCount,0)
  assert.deepEqual(plan.info,kb.forMember(a,'agy',true,{},plan.info.ids,plan.info.skipped).info)
})

function workspace(t){
  const parent=realpathSync.native(tmpdir())
  const root=mkdtempSync(path.join(parent,'member-memory-'))
  const folder=path.join(root,'workspace')
  mkdirSync(folder)
  const file=path.join(root,'test.sqlite')
  const calls=[],events=[]
  let current,fail
  const boot=()=>new Workspace(file,m=>{
    events.push(structuredClone(m))
    if(m.type==='task')current=structuredClone(m.task)
  },{
    detect:()=>({agy:'mock',codex:'mock',claude:'mock'}),
    inspectRepo:async()=>({git:false}),
    runAgent:async a=>{
      calls.push(a)
      if(a.agent===fail){fail=null;throw new Error('模拟中断')}
      return '公开观点-'+a.agent+'-'+calls.length
    }
  })
  let desk=boot()
  t.after(()=>{
    desk.close()
    assert.equal(path.dirname(realpathSync.native(root)),parent)
    assert.match(path.basename(root),/^member-memory-[\w-]+$/)
    rmSync(root,{recursive:true,force:true})
  })
  const send=async (type,data={})=>{
    await desk.handle({type,id:current?.id,rev:current?.rev,...data})
    assert.notEqual(events.at(-1)?.type,'error',events.at(-1)?.message)
    return current
  }
  return {folder,calls,events,send,restart(){desk.close();desk=boot();current=null},
    failNext(member){fail=member},get desk(){return desk},
    add:(audience,text)=>send('research.write',{path:folder,text,audience,confirmed:true}),
    start:(data={})=>send('room.create',{path:folder,members:ids,text:'怎样验证结果？',...data})}
}
test('真实讨论分发只带本人成员记忆，任务、数据存档及公开纪要不包含专属正文',async t=>{
  const x=workspace(t)
  await x.add('shared','共享笔记')
  for(const id of ids)await x.add(id,'专用-'+id)
  const r=await x.start()
  assert.equal(r.memories.length,4)
  assert.equal(x.calls.length,3)
  for(const c of x.calls){
    assert.ok(c.prompt.includes('专用-'+c.agent))
    assert.match(c.prompt,/共享笔记/)
    for(const other of ids.filter(id=>id!==c.agent))assert.ok(!c.prompt.includes('专用-'+other))
    const call=r.calls.find(log=>log.who===c.agent)
    assert.deepEqual(call.context.memory.ids,r.memberPlans[c.agent].ids)
  }
  assert.doesNotMatch(JSON.stringify(x.desk.rooms.read(r.id)),/专用-/)
  await x.send('room.export',{format:'md'})
  assert.doesNotMatch(x.events.at(-1).text,/专用-/)
  await x.send('create',{text:'模拟任务',path:x.folder,useMemory:true})
  assert.equal(x.calls.length,5)
  for(const c of x.calls.slice(-2)){
    assert.match(c.prompt,/共享笔记/)
    assert.doesNotMatch(c.prompt,/专用-/)
  }
})
test('失败重试与历史重答限于开场已确认且仍有效的本人记忆，随后追问动态收窄权限',async t=>{
  const x=workspace(t)
  await x.add('shared','共享背景')
  await x.add('claude','首次线索')
  x.failNext('claude')
  const r=await x.start()
  assert.equal(r.state,'halted')
  const old=r.memories.find(n=>n.audience==='claude')
  await x.send('room.memory',{confirmed:true,edit:old.id,text:'第二版线索'})
  await x.add('claude','刚取得的线索')
  x.restart()
  await x.send('ready')
  const retry=await x.send('room.retry')
  assert.equal(retry.state,'listening')
  assert.equal(x.calls.at(-1).agent,'claude')
  assert.match(x.calls.at(-1).prompt,/共享背景/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/线索|公开观点/)
  await x.send('room.redo',{entry:retry.entries.find(e=>e.who==='claude').id})
  assert.doesNotMatch(x.calls.at(-1).prompt,/线索|公开观点/)
  await x.send('room.settings',{access:{claude:{sharedMemory:false}}})
  await x.send('room.next',{text:'@Claude 再核对'})
  assert.match(x.calls.at(-1).prompt,/第二版线索/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/共享背景/)
  await x.send('room.settings',{access:{claude:{memberMemory:false}}})
  await x.send('room.next',{text:'@Claude 仅基于公开内容回答'})
  assert.doesNotMatch(x.calls.at(-1).prompt,/线索|共享背景/)
})
test('独立讨论及其分支保留原范围，跨项目接续不会携带旧成员记忆',async t=>{
  const x=workspace(t)
  await x.add('codex','新项目独有')
  const original=await x.start({standalone:true})
  const point=original.entries.find(e=>e.who==='codex')
  await x.send('room.memory',{confirmed:true,text:'原目录独有',audience:'codex',sourceEntry:point.id})
  const branch=await x.send('room.branch',{entry:point.id})
  assert.equal(branch.memories[0].source.entry,point.id)
  await x.send('room.next',{text:'@Codex 追问'})
  assert.match(x.calls.at(-1).prompt,/原目录独有/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/新项目独有/)
  const copy=await x.send('room.link',{confirmed:true,path:x.folder})
  assert.deepEqual(copy.memories.map(n=>n.text),['新项目独有'])
  await x.send('room.next',{text:'@Codex 接续'})
  assert.match(x.calls.at(-1).prompt,/新项目独有/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/原目录独有/)
})
