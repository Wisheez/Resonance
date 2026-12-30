import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Workspace } from '../workflow.mjs'
import { DatabaseSync } from 'node:sqlite'
function desk(ctx,run){
  const root=mkdtempSync(path.join(tmpdir(),'tri-')),file=path.join(root,'history.sqlite')
  const cwd=path.join(root,'地质'),other=path.join(root,'其他')
  mkdirSync(cwd);mkdirSync(other)
  const calls=[],msgs=[]
  const boot=()=>new Workspace(file,msg=>msgs.push(structuredClone(msg)),{
    detect:()=>({codex:'x',agy:'y'}),inspectRepo:async()=>({git:false}),runAgent:async args=>{
      calls.push(args)
      args.onEvent({kind:'usage',usage:{input:10,output:3,cached:null}})
      args.onEvent({kind:'progress',text:'正在阅读'})
      return run?run(args,calls.length):args.agent+'公开意见'+calls.length
    }})
  let w=boot()
  ctx.after(()=>{w.close();rmSync(root,{recursive:true,force:true})})
  const current=()=>msgs.findLast(m=>m.type==='task')?.task
  const send=async (type,v={})=>{await w.handle({id:current()?.id,rev:current()?.rev,type,...v});return current()}
  const start=(v={})=>send('room.create',{path:cwd,text:'应该研究什么？',project:'科研方向探索示例',...v})
  return {cwd,other,calls,msgs,send,start,file,current,restart:()=>{w.close();w=boot()},get w(){return w}}
}
test('项目列表重启后仍区分同名文件夹讨论和独立讨论，列出记录不触发调用',async ctx=>{
  const d=desk(ctx)
  const linked=await d.start({project:'独立讨论'})
  const loose=await d.start({standalone:true,project:'与目录同名'})
  const count=d.calls.length
  d.restart()
  await d.w.handle({type:'ready'})
  const items=d.msgs.findLast(m=>m.type==='init').tasks
  const row=id=>items.find(x=>x.id===id)
  assert.equal(row(linked.id).standalone,0)
  assert.equal(row(loose.id).standalone,1)
  assert.equal(row(linked.id).cwd,linked.cwd)
  assert.notEqual(row(linked.id).cwd,row(loose.id).cwd)
  assert.equal(d.calls.length,count)
})
test('首轮同一背景独立回答，等待主持人，第二轮 Codex 先说，第三轮交换',async ctx=>{
  const d=desk(ctx)
  let r=await d.start({models:{codex:'test-1',agy:'test-2'}})
  assert.equal(r?.state,'listening')
  assert.deepEqual(d.calls.map(c=>c.agent),['agy','codex'])
  assert.deepEqual(d.calls.map(c=>c.model),['test-2','test-1'])
  for(const c of d.calls){
    assert.doesNotMatch(c.prompt,/公开意见/)
    assert.match(c.prompt,/禁止修改/)
    assert.equal(c.phase,'round')
  }
  const old=r
  r=await d.send('room.next',{text:'第二轮'})
  assert.equal(r.round,2)
  assert.deepEqual(d.calls.slice(2).map(c=>c.agent),['codex','agy'])
  assert.match(d.calls[2].prompt,/agy公开意见1/)
  assert.match(d.calls[3].prompt,/codex公开意见3/)
  await d.send('room.next',{rev:old.rev,text:'过期'})
  assert.equal(d.calls.length,4)
  await d.send('execute',{confirmed:true})
  assert.equal(d.calls.length,4)
  r=await d.send('room.next',{continue:true})
  assert.deepEqual(d.calls.slice(4).map(c=>c.agent),['agy','codex'])
  assert.equal(r.calls.length,6)
  assert.equal(r.calls[0].usage.input,10)
  assert.equal(r.state,'listening')
})
test('定向、引用、标记、收藏、重答不抹掉原消息，分支只取选中点以前的内容',async ctx=>{
  const d=desk(ctx)
  let r=await d.start()
  const e=r.entries.find(e=>e.kind==='answer')
  await d.send('room.mark',{entry:e.id,tag:'存在争议',star:true})
  r=await d.send('room.next',{text:'@Codex 请核对独立样本',quote:e.id})
  assert.equal(d.calls.length,3);assert.equal(d.calls.at(-1).agent,'codex')
  assert.equal(r.entries.findLast(e=>e.kind==='user').quote.text,e.text)
  assert.equal(r.entries.find(i=>i.id===e.id).star,true)
  const answer=r.entries.at(-1)
  r=await d.send('room.redo',{entry:answer.id})
  assert.equal(r.entries.find(i=>i.id===answer.id).superseded,true)
  assert.equal(d.calls.at(-1).agent,'codex')
  const b=await d.send('room.branch',{entry:e.id,title:'换个方向'})
  assert.notEqual(b.id,r.id);assert.equal(b.title,'换个方向')
  assert.equal(b.entries.at(-1).text,e.text)
  assert.equal(b.entries.at(-1).tag,'存在争议')
  assert.ok(!JSON.stringify(b.entries).includes('独立样本'))
  assert.equal(d.calls.length,4)
  await d.send('open',{id:r.id})
  assert.equal(d.current().entries.at(-1).text,'codex公开意见4')
})
test('确认才写记忆，按目录隔离，重启恢复，删除后不再注入，历史搜索可用',async ctx=>{
  const d=desk(ctx)
  const r=await d.start()
  await d.send('room.memory',{text:'未授权判断'})
  assert.equal(d.msgs.at(-1).type,'error')
  await d.send('room.memory',{text:'确认的储层信息',confirmed:true})
  d.restart()
  await d.send('ready')
  assert.equal(d.current().id,r.id)
  assert.equal(d.current().memories.length,1)
  await d.start({path:d.other})
  assert.doesNotMatch(d.calls.at(-1).prompt,/确认的储层信息/)
  const c=await d.start()
  assert.match(d.calls.at(-1).prompt,/确认的储层信息/)
  await d.send('room.memory',{remove:c.memories[0].id,confirmed:true})
  await d.send('room.next',{text:'交叉实验'})
  assert.doesNotMatch(d.calls.at(-1).prompt,/确认的储层信息/)
  await d.send('search',{text:'交叉实验'})
  assert.deepEqual(d.msgs.at(-1).ids,[c.id])
})
test('单方失败只重试该方，首轮重试仍看不到另一方，摘要和文献核实不自动执行',async ctx=>{
  const d=desk(ctx,async({agent},n)=>{if(n===2)throw new Error('断线');return agent+'答案'+n})
  let r=await d.start()
  assert.equal(r?.state,'halted')
  r=await d.send('room.retry')
  assert.equal(d.calls.length,3)
  assert.equal(d.calls[2].agent,'codex')
  assert.doesNotMatch(d.calls[2].prompt,/agy答案/)
  assert.equal(r.state,'listening')
  r=await d.send('room.summary',{target:'agy'})
  assert.equal(r.entries.at(-1).kind,'summary')
  assert.equal(r.round,1)
  r=await d.send('room.verify',{text:'10.1000/example',target:'codex'})
  assert.match(d.calls.at(-1).prompt,/DOI/)
  assert.match(d.calls.at(-1).prompt,/10\.1000\/example/)
  assert.equal(r.state,'listening')
  await d.send('room.handoff')
  assert.equal(d.msgs.at(-1).type,'handoff')
  assert.equal(d.calls.length,5)
  await d.send('room.finish')
  await d.send('room.next',{text:'不要继续'})
  assert.equal(d.calls.length,5)
})
test('停止双客户端，运行时挡住重复请求，崩溃后打开不会自动调用',async ctx=>{
  const d=desk(ctx,({signal})=>new Promise((res,rej)=>signal.addEventListener('abort',()=>rej(signal.reason))))
  const start=d.start()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(d.calls.length,2)
  await d.start();await d.send('room.next',{text:'重复'})
  assert.equal(d.calls.length,2)
  await d.send('stop'); await start
  assert.equal(d.current().state,'halted')
  const db=new DatabaseSync(d.file+'.rooms.sqlite')
  db.exec("UPDATE rooms SET data=json_set(data,'$.state','speaking')")
  db.close()
  d.restart();await d.send('ready')
  assert.equal(d.current().state,'halted')
  assert.equal(d.calls.length,2)
})
test('实际旧版库记录保持逐字节不变，新旧同列，禁止附件越界与伪造模型参数',async ctx=>{
  const d=desk(ctx)
  await d.send('create',{path:d.cwd,text:'原始任务'})
  const old=d.current(),src=readFileSync(d.file)
  await d.start({models:{agy:'--improper'}})
  assert.equal(d.calls.length,2)
  const file=path.join(d.other,'其他.txt');writeFileSync(file,'不应读取')
  await d.start({files:[file]})
  assert.equal(d.calls.length,2)
  await d.start()
  d.restart();await d.send('ready')
  assert.equal(d.msgs.findLast(m=>m.type==='init').tasks.length,2)
  assert.deepEqual(await d.send('open',{id:old.id}),old)
  assert.deepEqual(readFileSync(d.file),src)
})

test('仅核实窗口明确选择时查询公开登记记录，登记信息独立显示并提供给模型和纪要',async ctx=>{
  const d=desk(ctx)
  const lookups=[]
  d.w.api.lookupDOIs=async (text,signal)=>{
    assert.ok(signal instanceof AbortSignal)
    lookups.push(text)
    return '合成题录登记信息'
  }
  await d.start({text:'原始问题与私有背景'})
  await d.send('room.verify',{text:'10.1000/example'})
  assert.equal(lookups.length,0)
  const t=await d.send('room.verify',{text:'10.1000/example',registry:true})
  assert.deepEqual(lookups,['10.1000/example'])
  assert.match(t.entries.at(-2).registry,/合成题录登记信息/)
  assert.match(d.calls.at(-1).prompt,/合成题录登记信息/)
  await d.send('room.export',{format:'md'})
  assert.match(d.msgs.at(-1).text,/合成题录登记信息/)
  await d.send('room.redo',{entry:t.entries.at(-1).id})
  assert.equal(lookups.length,1)
})

test('多轮长引用和多份附件仍携带主持人最新发言与完整的当前问题',async ctx=>{
  const d=desk(ctx,()=>('长'.repeat(8000)))
  await d.start({text:'最初目标'.repeat(1100)})
  const files=[]
  for(let i=0;i<8;i++){
    const p=path.join(d.cwd,i+'材料文件名'.repeat(12)+'.md')
    writeFileSync(p,'资料'.repeat(600));files.push(p)
  }
  for(let i=0;i<5;i++)await d.send('room.memory',{text:'最近已确认'+i+'字'.repeat(1100),confirmed:true})
  const text='核心新发言'+'Z'.repeat(2200)+'关键信息在中间'+'Q'.repeat(2100)+'结尾'
  await d.send('room.next',{text,files})
  for(const c of d.calls.slice(-2)){
    assert.ok(c.prompt.includes(text))
    assert.ok(c.prompt.length<26000)
  }
})

test('显式选中的 PNG 在当前轮附给 Codex，改换文件或开始下一轮后不重发图片',async ctx=>{
  const d=desk(ctx),photo=path.join(d.cwd,'地层图 + 1.png')
  writeFileSync(photo,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'))
  const first=await d.start({files:[photo]})
  assert.equal(d.calls[1].images.length,1)
  assert.equal(path.basename(d.calls[1].images[0]),'地层图 + 1.png')
  await d.send('room.next',{text:'@Codex 第二个问题'})
  assert.deepEqual(d.calls.at(-1).images,[])
  writeFileSync(photo,'换过的附件')
  await d.send('room.redo',{entry:first.entries.find(e=>e.who==='codex').id})
  assert.deepEqual(d.calls.at(-1).images,[])
})
