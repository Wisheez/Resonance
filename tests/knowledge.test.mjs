import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Workspace} from '../workflow.mjs'
import {memoryPlan} from '../knowledge.mjs'
import {mkdtempSync,realpathSync,mkdirSync,rmSync} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {DatabaseSync} from 'node:sqlite'

function setup(ctx){
 const temp=mkdtempSync(path.join(realpathSync.native(os.tmpdir()),'research-'))
 const file=path.join(temp,'legacy.sqlite'),a=path.join(temp,'a','同名'),b=path.join(temp,'b','同名')
 for(const p of [a,b])mkdirSync(p,{recursive:true})
 const events=[],calls=[]
 const boot=()=>new Workspace(file,e=>events.push(structuredClone(e)),{
   detect:()=>({codex:'local',agy:'local'}),inspectRepo:async()=>({git:false}),runAgent:async s=>{calls.push(s);return s.agent+'答复'+calls.length}
 })
 let w=boot()
 ctx.after(()=>{w.close();rmSync(temp,{recursive:true,force:true})})
 const task=()=>events.findLast(e=>e.type==='task')?.task
 const send=async(type,v={})=>{await w.handle({id:task()?.id,rev:task()?.rev,type,...v});return task()}
 const write=(text,v={})=>send('research.write',{path:a,confirmed:true,text,...v})
 const room=(v={})=>send('room.create',{path:a,text:'模拟验证',...v})
 return {send,write,room,task,calls,events,a,b,file,restart:()=>{w.close();w=boot()}}
}
test('旧版记忆无迁移可读，重启继承且两模型首轮互盲，同名目录和独立讨论隔离',async t=>{
 const d=setup(t)
 const db=new DatabaseSync(d.file+'.rooms.sqlite')
 db.prepare('INSERT INTO memories VALUES(?,?,?,?)').run('old',process.platform==='win32'?d.a.toLowerCase():d.a,1,'旧版记忆正文');db.close()
 await d.write('待核实3',{category:'待验证假设',pinned:true,reference:'表 4'})
 await d.write('仅供自己看',{enabled:false})
 assert.equal(d.calls.length,0)
 d.restart()
 const r=await d.room()
 assert.equal(r.memories.length,3)
 assert.equal(r.inheritance.ids.length,2)
 assert.equal(r.memories[0].text,'待核实3')
 for(const c of d.calls){
  assert.match(c.prompt,/旧版记忆正文/)
  assert.match(c.prompt,/待验证假设.*待核实3/)
  assert.match(c.prompt,/表 4/)
  assert.doesNotMatch(c.prompt,/仅供自己看|答复1/)
 }
 assert.deepEqual(r.calls[0].context.memory.ids,r.calls[1].context.memory.ids)
 assert.equal(r.calls[0].context.independent,true)
 for(const input of [{path:d.b},{standalone:true},{memoryEnabled:false}]){
  await d.room(input)
  assert.doesNotMatch(d.calls.at(-1).prompt,/待核实3|旧版记忆正文/)
 }
})
test('命中预算后只取完整条目，置顶优先，显示剩余数量和最近历史',async t=>{
 const d=setup(t)
 await d.write('最早置顶',{category:'研究目标',pinned:true})
 for(let i=0;i<6;i++)await d.write('第'+i+'条'+String(i).repeat(1000)+'结束'+i)
 const r=await d.room()
 const trace=r.calls.at(-1).context
 const m=memoryPlan(r.memories)
 assert.equal(m.info.skipped,3)
 assert.ok(m.info.chars<=3900)
 assert.deepEqual(m.info,trace.memory)
 assert.ok(m.text.includes('最早置顶'))
 for(let i=0;i<6;i++)assert.equal(m.text.includes('第'+i+'条'),m.text.includes('结束'+i))
 const n=await d.send('room.next',{text:'新一轮'})
 assert.ok(n.calls.at(-1).context.history.length>=3)
 assert.equal(n.calls.at(-1).context.omitted,0)
})
test('确认、编辑和撤回受目录约束。重答不会读取修订后的新记忆。',async t=>{
 const d=setup(t)
 await d.write('未批准',{confirmed:false})
 assert.equal(d.events.at(-1).type,'error')
 await d.write('旧版数据',{category:'研究进度'})
 const r=await d.room(),id=r.memories[0].id
 await d.write('串档',{path:d.b,edit:id})
 assert.equal(d.events.at(-1).type,'error')
 const n=await d.send('room.memory',{edit:id,text:'修订内容',confirmed:true})
 assert.notEqual(n.memories[0].id,id)
 await d.send('room.redo',{entry:r.entries.at(-1).id})
 assert.doesNotMatch(d.calls.at(-1).prompt,/旧版数据|修订内容/)
 await d.send('room.next',{text:'现在继续'})
 assert.match(d.calls.at(-1).prompt,/修订内容/)
 await d.send('room.settings',{memoryEnabled:false})
 await d.send('room.next',{text:'下轮'})
 assert.doesNotMatch(d.calls.at(-1).prompt,/修订内容/)
 await d.send('room.memory',{confirmed:true,remove:n.memories[0].id})
 assert.equal(d.task().memories.length,0)
})
test('单条发言入库记录出处，重复与错误写入回滚，敏感值被处理',async t=>{
 const d=setup(t)
 const r=await d.room()
 const v=await d.send('room.memory',{sourceEntry:r.entries[1].id,category:'失败记录',text:'密码：notreal',confirmed:true})
 assert.equal(v.memories[0].source.entry,r.entries[1].id)
 assert.ok(!v.memories[0].text.includes('notreal'))
 for(const bad of [{category:'伪造分类'},{sourceEntry:'unknown'},{text:'密码：notreal'}]){
  await d.send('room.memory',{text:'新内容',confirmed:true,...bad})
  assert.equal(d.events.at(-1).type,'error')
 }
 await d.send('open');assert.equal(d.task().memories.length,1)
})
test('任务默认不带入项目记忆，显式选择后仅使用创建时的记忆，执行仍需要当次确认',async t=>{
 const d=setup(t)
 await d.write('确认背景')
 await d.send('create',{path:d.a,text:'任务1'})
 assert.doesNotMatch(d.calls.at(-1).prompt,/确认背景/)
 await d.send('create',{path:d.a,text:'任务2',useMemory:true})
 assert.match(d.calls.at(-1).prompt,/确认背景/)
 await d.write('后续内容')
 await d.send('discuss',{text:'再次核查'})
 assert.doesNotMatch(d.calls.at(-1).prompt,/后续内容/)
 await d.send('execute',{})
 assert.equal(d.events.at(-1).type,'error')
 assert.ok(!d.calls.some(c=>c.phase==='execute'))
})
test('独立讨论需确认才能建立项目副本，保留原件，后续只继承目标项目记忆',async t=>{
 const d=setup(t)
 await d.write('目标项目的已确认材料')
 const original=await d.room({standalone:true})
 await d.send('room.memory',{text:'仅限原空间',confirmed:true})
 await d.send('room.link',{path:d.a})
 assert.equal(d.events.at(-1).type,'error')
 const copy=await d.send('room.link',{path:d.a,confirmed:true})
 assert.equal(d.calls.length,2)
 assert.notEqual(copy.id,original.id)
 assert.equal(copy.standalone,false)
 assert.equal(copy.entries.filter(e=>e.kind==='answer').length,2)
 assert.equal(copy.state,'listening')
 assert.deepEqual(copy.memories.map(n=>n.text),['目标项目的已确认材料'])
 await d.send('room.next',{text:'沿用刚才的讨论'})
 assert.match(d.calls.at(-1).prompt,/目标项目的已确认材料/)
 assert.match(d.calls.at(-1).prompt,/agy答复/)
 assert.doesNotMatch(d.calls.at(-1).prompt,/仅限原空间/)
 const restored=await d.send('open',{id:original.id})
 assert.equal(restored.standalone,true)
 assert.equal(restored.round,1)
})
