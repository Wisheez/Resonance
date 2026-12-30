import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {discussionOptions,modePrompt} from '../modes.mjs'
import {Workspace} from '../workflow.mjs'

test('工作区保存发言当时的分工，后续换角不影响原轮重答，自动轮数永不授权后端自行启动',async()=>{
  const calls=[],errors=[]
  let t=null
  const w=new Workspace(':memory:',m=>{
    if(m.type==='error')errors.push(m.message)
    if(m.type==='task')t=structuredClone(m.task)
  },{
    detect:()=>({agy:'fake',codex:'fake'}),inspectRepo:async()=>({git:false}),
    runAgent:async a=>{calls.push(a);return a.agent+' 公开答复 '+calls.length}
  })
  try{
    await w.handle({type:'room.create',path:import.meta.dirname,text:'推测的局限在哪里？',
      discussionMode:'debate',roles:{codex:'统计检验',agy:'层序解释'},autoRounds:8})
    assert.equal(t.state,'listening')
    assert.equal(calls.length,2)
    assert.equal(t.autoRounds,undefined)
    const original=t.entries.find(e=>e.kind==='answer'&&e.who==='codex')
    await w.handle({type:'room.next',id:t.id,rev:t.rev,text:'@Codex 作者如何回应？',discussionMode:'review',roles:{codex:'作者立场'}})
    assert.equal(calls.length,3)
    assert.match(calls.at(-1).prompt,/作者立场/)
    await w.handle({type:'room.redo',id:t.id,rev:t.rev,entry:original.id})
    assert.deepEqual(errors,[])
    assert.equal(calls.length,4)
    assert.match(calls.at(-1).prompt,/统计检验/)
    assert.doesNotMatch(calls.at(-1).prompt,/作者立场|层序解释|公开答复 [123]/)
    await w.handle({type:'room.next',id:t.id,rev:t.rev,text:'继续',discussionMode:'invalid'})
    assert.equal(calls.length,4)
    assert.equal(errors.length,1)
  }finally{w.close()}
})

test('讨论方式和角色只决定视角，拒绝越界参数和密钥',()=>{
  assert.deepEqual(discussionOptions(),{discussionMode:'hosted',roles:{agy:'',codex:''}})
  for(const mode of ['hosted','free','debate','review','brainstorm','adviser']){
    assert.equal(discussionOptions({discussionMode:mode}).discussionMode,mode)
  }
  assert.throws(()=>discussionOptions({discussionMode:'constructor'}),/未知讨论/)
  assert.throws(()=>discussionOptions({discussionMode:null}),/未知讨论/)
  assert.throws(()=>discussionOptions({roles:{other:'...'}}),/分别设置/)
  assert.throws(()=>discussionOptions({roles:{agy:'省'.repeat(201)}}),/200/)
  assert.throws(()=>discussionOptions({roles:{codex:'token=do-not-store'}}),/清除/)
  const settings=discussionOptions({roles:{agy:'地质\n解释'},execute:true,commit:true,autoRounds:8})
  assert.deepEqual(settings,{discussionMode:'hosted',roles:{codex:'',agy:'地质 解释'}})
})
test('历史发言重答使用当时设置，仅发送本人角色，核实与总结不改变角色',()=>{
  const old={id:'origin',discussionMode:'debate',roles:{codex:'数据比较',agy:'地质构造'}}
  const room={discussionMode:'review',roles:{codex:'新意见'},entries:[old],job:{source:old.id,type:'redo',independent:true}}
  const prompt=modePrompt(room,'codex')
  assert.match(prompt,/学术辩论/)
  assert.match(prompt,/数据比较/)
  assert.match(prompt,/独立/)
  assert.doesNotMatch(prompt,/地质构造|新意见/)
  assert.match(modePrompt(room,'agy'),/地质构造/)
  room.entries=[{id:'origin'}]
  assert.equal(modePrompt(room,'agy'),'')
  room.job.type='discuss'
  assert.match(modePrompt(room,'codex'),/模拟审稿/)
  for(const type of ['verify','summary']){
    room.job.type=type
    assert.equal(modePrompt(room,'codex'),'')
  }
})

// Minimal event harness drives the same client script, with a virtual one-second tick.
const code=readFileSync(new URL('../public/modes.js',import.meta.url),'utf8')
function demo(){
  const elements={},store=new Map(),handlers={},timers=new Set()
  let accepted,starts=0
  function node(id){
    return elements[id]??={id,value:'',dataset:{},maxLength:4500,childElementCount:0,hidden:false,
      querySelector(){return {}},focus(){},dispatchEvent(){},closest(){return null}}
  }
  const box={
    document:{hidden:false,querySelector:()=>({click(){starts++;box.modes.payload(box.task.cwd,box.task)},closest(){}}),
      querySelectorAll:()=>[],getElementById:node,addEventListener:(n,f)=>handlers[n]=f},
    window:{addEventListener(){}},MutationObserver:class{observe(){}},
    localStorage:{setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k)},
    $:node,esc:s=>s,ava:()=>'',names:{agy:'Antigravity',codex:'Codex',claude:'Claude Code'},
    toast:()=>{},modal:(_a,_b,accept)=>accepted=accept,
    setInterval:fn=>{timers.add(fn);return fn},clearInterval:fn=>timers.delete(fn),
    task:null,busy:null,offline:false,Room:{currentFolder:()=>null}
  }
  node('rTarget').value='both'
  node('discussionMode').value='hosted'
  node('modeRounds').value='1'
  vm.runInNewContext(code+'\nglobalThis.modes=Modes',box)
  function configure(n=1,mode='free',path='D:\\sample'){
    box.modes.open(null,path)
    node('discussionMode').value=mode
    node('modeRounds').value=String(n)
    node('role-agy').value='项目角色'
    accepted()
    box.modes.payload(path,null)
  }
  function step(round,state='speaking',target='both',id='room:one'){
    const prev=box.task
    box.task={id,mode:'room',cwd:'D:\\sample',round,rev:round,state,entries:[{id:'q',target}],job:{source:'q',type:'discuss'}}
    box.modes.observe(box.task,prev)
  }
  const tick=n=>{for(let i=0;i<n;i++)for(const fn of timers)fn()}
  return {node,box,handlers,configure,step,tick,starts:()=>starts}
}
test('自动发言仅在明确设置轮数后启动，严格限制总轮次，角色按 Windows 路径隔离',()=>{
  const d=demo()
  d.configure(3)
  assert.match(d.box.modes.caption('d:/Sample/'),/自由讨论/)
  assert.match(d.box.modes.caption('d:/other'),/主持人/)
  d.step(1);d.step(1,'listening');d.tick(9)
  assert.equal(d.starts(),0)
  d.tick(1);d.tick(60);assert.equal(d.starts(),1)
  d.step(2);d.step(2,'listening');d.tick(10);assert.equal(d.starts(),2)
  d.step(3);d.step(3,'listening');d.tick(60);assert.equal(d.starts(),2)
  d.box.modes.payload('D:\\sample',d.box.task)
  d.step(4);d.step(4,'listening');d.tick(10);assert.equal(d.starts(),2)
  for(const [n,mode] of [[0,'free'],[6,'free'],[4,'hosted'],[1,'debate']]){
    const h=demo();h.configure(n,mode);h.step(1);h.step(1,'listening');h.tick(35);assert.equal(h.starts(),0)
  }
})
test('定向、失败、离开、暂停、插话、未发送材料、窗口隐藏或模态框都不会偷发下一轮',()=>{
  for(const interrupt of [
    d=>d.node('modePause').onclick(),d=>d.node('modeInsert').onclick(),
    d=>{d.node('roomText').value='草稿'},d=>{d.node('chatFiles').childElementCount=1},
    d=>{d.node('quoteBox').childElementCount=1},d=>{d.node('modal').open=true},
    d=>{d.box.document.hidden=true},d=>{d.box.busy='busy'},d=>d.box.modes.cancel(),
    d=>{d.box.task.id='room:other'},d=>d.handlers.input({target:{closest:s=>s==='#modeStatus'?null:true}}),
    d=>{d.box.document.activeElement=d.node('roomText')}
  ]){
    const d=demo();d.configure(5);d.step(1);d.step(1,'listening');interrupt(d);d.tick(180)
    assert.equal(d.starts(),0)
  }
  for(const [target,state] of [['agy','listening'],['codex','listening'],['claude','listening'],['both','halted'],['both','archived']]){
    const d=demo();d.configure(5);d.step(1,'speaking',target);d.step(1,state,target);d.tick(20)
    assert.equal(d.starts(),0)
  }
})

test('已确认的接续轮数不能沿用到添加或退出成员后的讨论',()=>{
  const d=demo()
  d.configure(4)
  d.step(1);d.step(1,'listening')
  d.box.task.members=['agy','codex','claude']
  d.tick(20)
  assert.equal(d.starts(),0)
  const single=demo()
  single.box.Members={selected:()=>['claude']}
  single.configure(2)
  const current=single.box.modes.payload('D:\\sample',null)
  assert.deepEqual(Object.keys(current.roles),['claude'])
})
