import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {inflateRawSync} from 'node:zlib'
import {Workspace} from '../workflow.mjs'
import {people} from '../discussion.mjs'

// Drive the actual workspace and SQLite store. Only discovery and CLI calls are simulated.
const active=['codex','agy','claude']
function fixture(testCase,available=active){
  const parent=realpathSync.native(tmpdir())
  const root=mkdtempSync(path.join(parent,'participants-'))
  const project=path.join(root,'project'),file=path.join(root,'test.sqlite')
  mkdirSync(project)
  const calls=[],events=[],fail=new Set()
  const installed=new Set(available)
  let current
  function make(){
    return new Workspace(file,m=>{
      events.push(structuredClone(m))
      if(m.type==='task')current=structuredClone(m.task)
    },{
      detect:()=>Object.fromEntries([...installed].map(who=>[who,'local-mock'])),
      runAgent:async a=>{
        const sequence=calls.push(a)
        assert.equal(a.phase,'round')
        if(fail.delete(sequence))throw new Error('模拟响应中断')
        return 'result-'+a.agent+'-'+sequence
      },
      lookupDOIs:async()=>{throw new Error('unexpected external registration lookup')}
    })
  }
  let desk=make()
  testCase.after(()=>{
    desk.close()
    assert.equal(path.dirname(realpathSync.native(root)),parent)
    assert.match(path.basename(root),/^participants-[\w-]+$/)
    rmSync(root,{recursive:true,force:true})
  })
  async function raw(type,body={}){
    await desk.handle({id:current?.id,rev:current?.rev,type,...body})
    return events.at(-1)
  }
  const send=async(type,data)=>{
    const ev=await raw(type,data)
    assert.notEqual(ev.type,'error',ev.message)
    return current
  }
  const invalid=async(type,data,match)=>{
    const before=calls.length
    const last=await raw(type,data)
    assert.equal(last.type,'error')
    if(match)assert.match(last.message,match)
    assert.equal(calls.length,before)
  }
  return {
    get desk(){return desk},get room(){return current},
    restart(){desk.close();desk=make();current=null},
    start:(members,more={})=>send('room.create',{path:project,text:'比较研究方案',members,...more}),
    calls,events,installed,fail,send,invalid,project
  }
}
function order(calls){return calls.map(c=>c.agent)}
const arrangements=[
  ['codex'],['agy'],['claude'],
  ['codex','agy'],['claude','codex'],['agy','claude'],
  ['claude','agy','codex']
]
for(const members of arrangements)test('自选成员、独立首轮和循环接续 · '+members.join(' + '),async t=>{
  const x=fixture(t,members),n=members.length
  const models=Object.fromEntries(members.map(id=>[id,'test-'+id]))
  const roles=Object.fromEntries(members.map(id=>[id,'角度-'+id]))
  const r=await x.start(members,{models,roles})
  assert.deepEqual(r.members,members)
  assert.equal(r.state,'listening')
  assert.deepEqual(order(x.calls),members)
  for(const c of x.calls){
    assert.equal(c.model,models[c.agent])
    assert.ok(c.prompt.includes(roles[c.agent]))
    assert.match(c.prompt,/禁止修改/)
    assert.doesNotMatch(c.prompt,/result-|三方群聊|两位 AI|另一方的回答/)
    for(const who of members.filter(v=>v!==c.agent))assert.ok(!c.prompt.includes(roles[who]))
  }
  assert.ok(r.calls.every(c=>c.context.independent&&c.context.history.length===0))
  await x.send('room.next',{text:'@'+people[members[0]]+' 先向你提问'})
  assert.equal(x.calls.length,n+1)
  assert.equal(x.room.turn,1)
  for(let step=1;step<=n+1;step++){
    const old=x.calls.length,k=step%n
    const round=await x.send('room.next',{continue:true})
    const expected=members.slice(k).concat(members.slice(0,k))
    assert.deepEqual(order(x.calls.slice(old)),expected)
    assert.equal(round.state,'listening')
    for(let idx=1;idx<n;idx++){
      assert.ok(x.calls[old+idx].prompt.includes('result-'+expected[idx-1]+'-'+(old+idx)))
    }
  }
})
test('拒绝空名单、重复成员、未知 ID、伪造模型及角色',async t=>{
  const x=fixture(t)
  for(const members of [[],null,'codex',{},['codex','codex'],['claude','unknown'],['__proto__'],['constructor'],['me'],[null]]){
    await x.invalid('room.create',{path:x.project,text:'问题',members},/成员/)
  }
  await x.invalid('room.create',{path:x.project,text:'问题',models:{other:'bad'}},/模型/)
  await x.invalid('room.create',{path:x.project,text:'问题',models:{claude:'--invalid'}},/模型/)
  await x.invalid('room.create',{path:x.project,text:'问题',roles:{claude:'token=do-not-store'}},/清除/)
  assert.equal(x.desk.rooms.list().length,0)
  const room=await x.start(['claude'])
  await x.invalid('room.settings',{members:['codex','codex']},/成员/)
  assert.equal(x.desk.rooms.read(room.id).rev,room.rev)
})
test('点名支持中英文符号和全员别名，不向未选成员发送、拒绝未知对象',async t=>{
  const x=fixture(t)
  await x.invalid('room.create',{path:x.project,text:'@Claude 开始',members:['agy']},/不在本场/)
  const first=await x.start(active,{text:'＠Claude Code：首轮只请你回答'})
  assert.equal(first.entries[0].target,'claude')
  assert.deepEqual(order(x.calls),['claude'])
  for(const [alias,id] of [['Claude','claude'],['CLAUDE Code','claude'],['codex','codex'],['Antigravity','agy']]){
    const n=x.calls.length
    await x.send('room.next',{target:'both',text:'@'+alias+'，请核对'})
    assert.deepEqual(order(x.calls.slice(n)),[id])
  }
  for(const [i,word] of ['全体','所有人','双方'].entries()){
    const n=x.calls.length
    await x.send('room.next',{target:'codex',text:'@'+word+' 请讨论'})
    assert.deepEqual(order(x.calls.slice(n)),active.slice(i).concat(active.slice(0,i)))
  }
  await x.invalid('room.next',{text:'@unknown 讨论'},/未识别/)
  await x.invalid('room.next',{text:'问题',target:'other'},/未识别/)
  await x.send('room.settings',{members:['claude']})
  for(const type of ['room.summary','room.verify']){
    await x.invalid(type,{target:'codex',text:'10.1000/example'},/不在本场/)
    await x.invalid(type,{target:'both',text:'10.1000/example'},/一位成员/)
    await x.send(type,{text:'10.1000/example'})
    assert.equal(x.calls.at(-1).agent,'claude')
  }
  await x.invalid('room.next',{text:'@Antigravity 请回复'},/不在本场/)
})
test('更换成员保留署名，重答检查当前成员并沿用原始角色及独立上下文',async t=>{
  const x=fixture(t)
  const old=await x.start(['claude','codex'],{roles:{claude:'原始视角'},models:{claude:'old'}})
  const original=old.entries.find(e=>e.who==='claude')
  const persisted=x.desk.rooms.read(old.id).entries
  const change=await x.send('room.settings',{members:['agy','codex'],models:{agy:'agy-test'}})
  assert.deepEqual(change.entries,persisted)
  await x.invalid('room.redo',{entry:original.id},/重新添加/)
  await x.send('room.next',{continue:true})
  assert.deepEqual(order(x.calls.slice(2)),['agy','codex'])
  assert.match(x.calls[2].prompt,/Claude Code[\s\S]*result-claude-1/)
  await x.send('room.settings',{members:['agy','claude'],models:{claude:'renewed'},roles:{claude:'后来角色'}})
  const r=await x.send('room.redo',{entry:original.id})
  assert.equal(x.calls.at(-1).agent,'claude')
  assert.equal(x.calls.at(-1).model,'renewed')
  assert.match(x.calls.at(-1).prompt,/原始视角/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/后来角色|result-/)
  assert.equal(r.entries.find(e=>e.id===original.id).who,'claude')
  assert.equal(r.entries.find(e=>e.replaces===original.id).who,'claude')
  assert.deepEqual(r.members,['agy','claude'])
  const b=await x.send('room.branch',{entry:original.id})
  assert.deepEqual(b.members,r.members)
  await x.send('room.next',{continue:true})
  assert.deepEqual(order(x.calls.slice(-2)),r.members)
})
test('首轮中断只补未完成成员，重启不自动发言，重试与重答排除首轮之后的项目记忆',async t=>{
  const x=fixture(t)
  await x.send('research.write',{path:x.project,text:'已确认背景',confirmed:true})
  x.fail.add(2)
  const old=await x.start(['codex','claude','agy'])
  assert.equal(old.state,'halted')
  assert.deepEqual(old.job.pending,['claude'])
  assert.equal(old.entries.filter(e=>e.kind==='answer').length,2)
  for(const c of x.calls)assert.match(c.prompt,/已确认背景/)
  await x.invalid('room.settings',{members:['codex','agy']},/未完成/)
  await x.send('room.memory',{text:'result-codex-1 新阶段结论',confirmed:true})
  await x.send('room.settings',{models:{claude:'new-model'}})
  x.restart()
  await x.send('ready')
  assert.equal(x.calls.length,3)
  assert.deepEqual(x.room.members,old.members)
  x.installed.delete('agy');x.installed.delete('codex')
  const done=await x.send('room.retry')
  assert.equal(done.state,'listening')
  assert.equal(x.calls.length,4)
  assert.equal(x.calls.at(-1).model,'new-model')
  await x.send('room.redo',{entry:done.entries.find(e=>e.who==='claude').id})
  for(const c of x.calls.slice(3)){
    assert.equal(c.agent,'claude')
    assert.match(c.prompt,/已确认背景/)
    assert.doesNotMatch(c.prompt,/新阶段结论|result-/)
  }
  await x.send('room.next',{text:'@Claude 请回答'})
  assert.match(x.calls.at(-1).prompt,/新阶段结论/)
  await x.invalid('room.next',{continue:true},/未找到/)
})
test('顺序讨论中断保留已答成员，继续时先补失败再访问未开始的成员',async t=>{
  const x=fixture(t)
  await x.start(active)
  x.fail.add(5)
  const halted=await x.send('room.next',{continue:true})
  assert.equal(halted.state,'halted')
  assert.deepEqual(halted.job.pending,['claude','codex'])
  const resumed=await x.send('room.retry')
  assert.equal(resumed.state,'listening')
  assert.deepEqual(order(x.calls.slice(3)),['agy','claude','claude','codex'])
  assert.match(x.calls.at(-1).prompt,/result-claude-6/)
})
test('旧讨论省略 members 时保留原始双人顺序，项目副本延续成员但切换记忆范围',async t=>{
  const x=fixture(t)
  const previous=await x.start(undefined)
  const stored=x.desk.rooms.read(previous.id)
  delete stored.members
  for(const e of stored.entries)delete e.members
  delete stored.models.claude
  x.desk.rooms.persist(stored)
  x.restart()
  await x.send('ready')
  assert.deepEqual(x.room.members,['agy','codex'])
  assert.deepEqual(x.desk.rooms.list()[0].members,['agy','codex'])
  await x.send('room.next',{continue:true})
  assert.deepEqual(order(x.calls.slice(-2)),['codex','agy'])
  await x.send('research.write',{path:x.project,text:'目标项目资料',confirmed:true})
  await x.start(['claude'],{standalone:true})
  await x.send('room.memory',{text:'原独立讨论记忆',confirmed:true})
  const linked=await x.send('room.link',{path:x.project,confirmed:true})
  assert.deepEqual(linked.members,['claude'])
  await x.send('room.next',{continue:true})
  assert.match(x.calls.at(-1).prompt,/目标项目资料/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/原独立讨论记忆/)
})
function docxXml(base64){
  const b=Buffer.from(base64,'base64')
  for(let pos=0;b.readUInt32LE(pos)===0x04034b50;){
    const size=b.readUInt32LE(pos+18),n=b.readUInt16LE(pos+26)
    const at=pos+30+n+b.readUInt16LE(pos+28)
    if(b.toString('utf8',pos+30,pos+30+n)==='word/document.xml'){
      return inflateRawSync(b.subarray(at,at+size)).toString('utf8')
    }
    pos=at+size
  }
  throw new Error('Document XML not found')
}
test('Markdown 与 Word 纪要保留退出成员、引用和总结，不泄漏模型与角色',async t=>{
  const x=fixture(t)
  const old=await x.start(active,{models:{claude:'not-exported'},roles:{claude:'私有视角'}})
  const answer=old.entries.find(e=>e.who==='claude')
  await x.send('room.mark',{entry:answer.id,star:true,tag:'存在争议'})
  await x.send('room.next',{text:'@Codex 核对',quote:answer.id})
  await x.send('room.summary',{target:'claude'})
  await x.send('room.settings',{members:['codex']})
  for(const format of ['md','docx']){
    await x.send('room.export',{format})
    const file=x.events.at(-1)
    assert.equal(file.type,'roomFile')
    const body=format==='md'?file.text:docxXml(file.base64)
    for(const id of active)assert.ok(body.includes(people[id]))
    assert.match(body,/result-claude-3/)
    assert.match(body,/引用Claude Code/)
    assert.match(body,/阶段总结/)
    assert.doesNotMatch(body,/私有视角|not-exported/)
  }
})
