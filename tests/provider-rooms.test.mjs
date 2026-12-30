import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inflateRawSync} from 'node:zlib'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {Workspace} from '../workflow.mjs'
import {agentIds,checkedMembers,isAgentId,isProviderId} from '../modes.mjs'
import {checkedAccess,effectiveAccess} from '../access.mjs'
import {memoryPlan} from '../knowledge.mjs'

const service=n=>'api_'+n.toString(16).padStart(32,'0')
const [a,b,c,d,e,f,g]=Array.from({length:7},(_,i)=>service(i+1))
const off={project:false,history:false,web:false,sharedMemory:false,memberMemory:false}
const all={project:true,history:true,web:true,sharedMemory:true,memberMemory:true}
function mock(t){
  const parent=realpathSync.native(tmpdir()),base=mkdtempSync(path.join(parent,'service-room-'))
  const project=path.join(base,'local-project-private')
  mkdirSync(project)
  const file=path.join(project,'private-filename.txt'),image=path.join(project,'private-image.png')
  writeFileSync(file,'EXPLICIT_EXCERPT\n'+file)
  writeFileSync(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'))
  const rows=new Map([a,b,c,d,e,f,g].map((id,i)=>[id,{id,name:'评审-'+(i+1),model:'offline/model:'+i,
    kind:'openai',baseUrl:'https://unreachable.invalid/v1',hasKey:true}]))
  const events=[],calls=[],bad=new Set()
  let room
  const providers={
    get:id=>rows.get(id)||null,list:()=>[...rows.values()],
    run:async arg=>{
      calls.push(arg)
      assert.equal(arg.phase,'round')
      assert.ok(rows.has(arg.agent))
      assert.equal('cwd' in arg,false)
      assert.deepEqual(arg.images,[])
      assert.equal(arg.access.web,false)
      if(bad.delete(arg.agent))throw Error('模拟中断')
      return 'API-REPLY-'+calls.length
    }
  }
  const boot=()=>new Workspace(path.join(base,'history.sqlite'),ev=>{
    events.push(structuredClone(ev))
    if(ev.type==='task')room=structuredClone(ev.task)
  },{
    providers,detect:()=>({agy:'mock',codex:'mock',claude:'mock'}),
    inspectRepo:async()=>({git:false}),lookupDOIs:async()=>{throw Error('No network lookups expected')},
    runAgent:async arg=>{
      assert.ok(agentIds.includes(arg.agent))
      calls.push(arg)
      return 'CLI-REPLY-'+calls.length+' '+file+' '+project.replaceAll('\\','/')+' '+image.toUpperCase()
    }
  })
  let desk=boot()
  t.after(()=>{
    desk.close()
    assert.equal(path.dirname(realpathSync.native(base)),parent)
    assert.match(path.basename(base),/^service-room-[\w-]+$/)
    rmSync(base,{recursive:true,force:true})
  })
  async function raw(type,data={}){
    await desk.handle({type,id:room?.id,rev:room?.rev,...data})
    return events.at(-1)
  }
  async function send(type,data){
    const last=await raw(type,data)
    assert.notEqual(last.type,'error',last.message)
    return room
  }
  async function reject(type,data,expect){
    const n=calls.length
    const last=await raw(type,data)
    assert.equal(last.type,'error')
    assert.match(last.message,expect)
    assert.equal(calls.length,n)
  }
  return {events,calls,bad,rows,file,image,project,send,reject,
    get room(){return room},get kb(){return desk.rooms.knowledge},
    restart(){desk.close();desk=boot();room=null},
    start:(data={})=>send('room.create',{path:project,members:[a],text:'OPENING_ONLY',...data}),
    add:(audience,text)=>send('research.write',{path:project,confirmed:true,audience,text})
  }
}
function noFiles(prompt){
  assert.doesNotMatch(prompt,/private-filename|private-image|service-room-|local-project-private|image\/png|unreachable\.invalid|PRIVATE_DISPLAY/i)
}

test('scientific terms matching a project label survive API redaction while real paths and filenames do not',async t=>{
  const x=mock(t)
  const folder=path.join(x.project,'TOC')
  mkdirSync(folder)
  const question='如何用测井预测 TOC？比较 TOC 与自然伽马，以及 Stock 的拼写。'
  await x.send('room.create',{path:folder,members:[a],text:question})
  assert.ok(x.calls.at(-1).prompt.includes(question))
  await x.start({project:'TOC',members:['codex',a],access:{[a]:all},files:[x.file],text:question})
  const first=x.calls.at(-1).prompt
  assert.ok(first.includes(question))
  noFiles(first)
  await x.send('room.next',{text:'对比 toc 与 TOC\n项目 · TOC\n'+x.file+'\n'+path.join(x.project,'unlisted-private.txt'),target:a})
  const follow=x.calls.at(-1).prompt
  assert.ok(follow.includes(question))
  assert.match(follow,/对比 toc 与 TOC/)
  assert.doesNotMatch(follow,/项目 · TOC/)
  assert.doesNotMatch(follow,/unlisted-private/)
  noFiles(follow)
})

test('summaries require history at creation, redo and retry, without replacing valid earlier summaries',async t=>{
  const x=mock(t)
  await x.start()
  await x.reject('room.summary',{target:a},/历史/)
  await x.send('room.settings',{access:{[a]:all}})
  const stage=await x.send('room.summary',{target:a})
  const summary=stage.entries.find(e=>e.kind==='summary')
  assert.ok(summary)
  await x.send('room.settings',{access:{[a]:off}})
  const before=x.room
  await x.reject('room.redo',{entry:summary.id},/历史/)
  x.restart()
  const unchanged=await x.send('ready')
  assert.equal(unchanged.rev,before.rev)
  assert.ok(!unchanged.entries.find(e=>e.id===summary.id).superseded)
  await x.send('room.settings',{access:{[a]:all}})
  x.bad.add(a)
  const failed=await x.send('room.redo',{entry:summary.id})
  assert.equal(failed.state,'halted')
  await x.send('room.settings',{access:{[a]:off}})
  await x.reject('room.retry',{},/历史/)
  await x.send('room.settings',{access:{[a]:all}})
  const retried=await x.send('room.retry')
  assert.equal(retried.state,'listening')
  assert.ok(retried.entries.find(e=>e.id===summary.id).superseded)
  assert.match(x.calls.at(-1).prompt,/OPENING_ONLY/)
})

test('a current history grant cannot widen the original summary scope on old rows',async t=>{
  const x=mock(t)
  await x.start({members:[a,'codex'],access:{[a]:all}})
  const r=await x.send('room.summary',{target:a})
  const summary=r.entries.find(e=>e.kind==='summary')
  const source=r.entries.find(e=>e.id===summary.source)
  const persist=()=>x.kb.db.prepare('UPDATE rooms SET data=? WHERE id=?').run(JSON.stringify(r),r.id)
  delete summary.requestType
  source.access[a]=off
  persist()
  await x.reject('room.redo',{entry:summary.id},/历史/)
  delete source.access
  persist()
  await x.reject('room.redo',{entry:summary.id},/历史/)
  const next=await x.send('room.summary',{target:'codex'})
  const cli=next.entries.find(e=>e.kind==='summary'&&e.who==='codex')
  delete cli.requestType
  delete next.entries.find(e=>e.id===cli.source).access
  x.kb.db.prepare('UPDATE rooms SET data=? WHERE id=?').run(JSON.stringify(next),next.id)
  await x.send('room.redo',{entry:cli.id})
  assert.equal(x.calls.at(-1).agent,'codex')
  await x.send('room.settings',{access:{codex:{history:false}}})
  await x.reject('room.summary',{target:'codex'},/历史/)
})

test('dynamic IDs and default-deny permissions retain the three legacy defaults',()=>{
  assert.deepEqual(agentIds,['agy','codex','claude'])
  assert.ok(isAgentId('codex')&&isAgentId(a)&&isProviderId(a)&&!isProviderId('agy'))
  for(const fake of [null,'api_1','api_'+'X'.repeat(32),a+'x',a+'\n','__proto__','constructor']){
    assert.ok(!isAgentId(fake))
    assert.throws(()=>checkedMembers([fake]))
  }
  assert.throws(()=>checkedMembers([a,b,c,d,e,f,g]))
  assert.throws(()=>checkedMembers([a,b,a]))
  assert.deepEqual(checkedAccess({[a]:{}})[a],off)
  assert.deepEqual(effectiveAccess({access:{[a]:all}},{},a),off)
  const then=checkedAccess({[a]:{project:true,history:true}})
  assert.deepEqual(effectiveAccess({access:{[a]:{history:true,web:true}}},{access:then},a),{...off,history:true})
  assert.throws(()=>checkedAccess({[a]:{shell:true}}))
})
test('unregistered selections, forged grants, ambiguous mentions and bad models fail before dispatch',async t=>{
  const x=mock(t)
  const invalid=service(555)
  for(const [members,err] of [[[invalid],/注册|移除/],[[a,a],/重复/],[[a,b,c,d,e,f,g],/6/]]){
    await x.reject('room.create',{members,path:x.project,text:'start'},err)
  }
  await x.reject('room.create',{path:x.project,members:[a],text:'prompt',models:{[a]:'--invalid'}},/模型/)
  await x.reject('room.create',{path:x.project,members:[a],text:'prompt',access:{[a]:{secret:true}}},/权限/)
  await x.start()
  await x.reject('room.settings',{members:[a,invalid]},/注册|移除/)
  for(const field of ['models','positions','access','roles']){
    await x.reject('room.settings',{[field]:{[invalid]:field==='access'?{}:'bad'}},/注册|移除/)
  }
  await x.reject('room.next',{target:b,text:'answer'},/不在本场/)
  await x.reject('room.next',{text:'@评审-2 未入组'},/未识别|不在本场/)
  await x.reject('room.verify',{text:'10.1000/mock',target:a,registry:true},/网页/)
  x.rows.get(b).name=x.rows.get(a).name
  await x.send('room.settings',{members:[a,b]})
  await x.reject('room.next',{text:'@评审-1 指定成员'},/同名/)
  await x.send('room.next',{text:'指定成员',target:b})
  assert.equal(x.calls.at(-1).agent,b)
})
test('a mixed six-member roster rotates and preserves names, explicit roles and provider-specific models',async t=>{
  const x=mock(t),members=[a,'codex',b,'agy','claude',c]
  const r=await x.start({members,memberNames:{[a]:'伪造名称'},roles:{[a]:'方案甲',[b]:'方案乙'},
    positions:{[a]:'方案审查'},models:{[b]:'本地/模型:q4'},access:{[d]:{history:true}}})
  assert.equal(r.state,'listening')
  assert.deepEqual(x.calls.map(row=>row.agent),members)
  for(const call of x.calls)assert.doesNotMatch(call.prompt,/API-REPLY|CLI-REPLY/)
  assert.equal(r.memberNames[a],'评审-1')
  assert.equal(r.entries.find(row=>row.who===a).memberNames[a],'评审-1')
  assert.equal(x.calls[0].model,'offline/model:0')
  assert.equal(x.calls[2].model,'本地/模型:q4')
  assert.match(x.calls[0].prompt,/方案甲/)
  assert.doesNotMatch(x.calls[0].prompt,/方案乙|伪造名称/)
  await x.send('room.next',{text:'＠评审-2：定向'})
  assert.equal(x.calls.at(-1).agent,b)
  await x.send('room.next',{continue:true})
  assert.deepEqual(x.calls.slice(-6).map(row=>row.agent),members.slice(1).concat(a))
  const changed=await x.send('room.settings',{members:[d]})
  assert.deepEqual(changed.access[d],{...off,history:true})
  await x.send('room.next',{text:'定向',target:d})
  assert.match(x.calls.at(-1).prompt,/API-REPLY/)
})
test('no implicit history, project metadata, files, old topic or other member roles in API requests',async t=>{
  const x=mock(t)
  const first=await x.start({members:['codex',a],files:[x.file,x.image],project:'PRIVATE_DISPLAY',
    roles:{[a]:'评估 '+x.project,[b]:'NOT_A_ROLE'},positions:{[a]:'统计分析'}})
  assert.equal(first.state,'listening')
  const opt=x.calls[1]
  assert.deepEqual(opt.access,off)
  assert.match(opt.prompt,/OPENING_ONLY/)
  assert.doesNotMatch(opt.prompt,/NOT_A_ROLE|EXPLICIT_EXCERPT|CLI-REPLY/)
  noFiles(opt.prompt)
  const retry=await x.send('room.next',{target:a,text:'CURRENT_QUESTION'})
  assert.match(x.calls.at(-1).prompt,/CURRENT_QUESTION/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/OPENING_ONLY|EXPLICIT_EXCERPT|CLI-REPLY|API-REPLY/)
  assert.equal(retry.calls.at(-1).context.history.length,0)
  noFiles(x.calls.at(-1).prompt)
  await x.send('room.next',{target:a,text:'QUOTE_THIS',quote:first.entries.find(row=>row.who==='codex').id})
  assert.match(x.calls.at(-1).prompt,/CLI-REPLY/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/OPENING_ONLY|EXPLICIT_EXCERPT/)
  noFiles(x.calls.at(-1).prompt)
  await x.reject('room.next',{target:a,text:'不能附加',files:[x.file]},/附件/)
})
test('opt-in text extracts never carry filenames, cwd, binary images, metadata, tools or permanent permissions',async t=>{
  const x=mock(t)
  await x.start({members:['agy',a],files:[x.file],project:'PRIVATE_DISPLAY'})
  await x.send('room.settings',{access:{[a]:all}})
  const next=await x.send('room.next',{target:a,text:'NEW_QUESTION https://example.invalid/paper',files:[x.file,x.image]})
  const sent=x.calls.at(-1)
  noFiles(sent.prompt)
  assert.ok(sent.prompt.includes('https://example.invalid/paper'))
  assert.equal(sent.prompt.split('EXPLICIT_EXCERPT').length,2)
  assert.match(sent.prompt,/CLI-REPLY/)
  assert.match(sent.prompt,/未发送图片/)
  assert.equal(next.calls.at(-1).context.attachmentCount,1)
  assert.equal(next.calls.at(-1).context.omittedAttachments,1)
  const reply=next.entries.at(-1)
  await x.send('room.settings',{access:{[a]:off}})
  await x.send('room.redo',{entry:reply.id})
  assert.doesNotMatch(x.calls.at(-1).prompt,/CLI-REPLY|EXPLICIT_EXCERPT|OPENING_ONLY/)
  noFiles(x.calls.at(-1).prompt)
})
test('service removal and recreation under the same display name cannot silently inherit a speaker or a secret',async t=>{
  const x=mock(t)
  await x.add(a,'API_A_NOTE')
  const r=await x.start({members:[a,'codex'],access:{[a]:all}})
  const first=r.entries.find(row=>row.who===a)
  await x.send('room.next',{target:'codex',text:'引用成员回复',quote:first.id})
  await x.send('room.summary',{target:a})
  x.rows.delete(a)
  x.rows.get(b).name='评审-1'
  x.restart()
  const opened=await x.send('ready')
  assert.equal(opened.memberNames[a],'评审-1')
  assert.equal(opened.entries.find(e=>e.id===first.id).memberNames[a],'评审-1')
  await x.reject('room.next',{text:'@评审-1 后续'},/移除|注册/)
  await x.reject('room.redo',{entry:first.id},/移除|注册/)
  await x.send('room.settings',{members:[b,'codex'],access:{[b]:{memberMemory:true}}})
  await x.send('room.next',{target:b,text:'自己回答'})
  assert.doesNotMatch(x.calls.at(-1).prompt,/API_A_NOTE/)
  await x.reject('room.redo',{entry:first.id},/重新添加/)
  await x.send('room.export',{format:'md'})
  const md=x.events.at(-1).text
  assert.match(md,/评审-1/)
  assert.match(md,/引用评审-1/)
  assert.match(md,/API-REPLY-1/)
  assert.doesNotMatch(md,/API_A_NOTE|unreachable\.invalid|api_[a-f0-9]{32}/)
  await x.send('room.export',{format:'docx'})
  const data=Buffer.from(x.events.at(-1).base64,'base64')
  let text=''
  for(let pos=0;data.readUInt32LE(pos)===0x04034b50;){
    const size=data.readUInt32LE(pos+18),length=data.readUInt16LE(pos+26)
    const start=pos+30+length+data.readUInt16LE(pos+28)
    if(data.toString('utf8',pos+30,pos+30+length)==='word/document.xml'){
      text=inflateRawSync(data.subarray(start,start+size)).toString('utf8');break
    }
    pos=start+size
  }
  assert.match(text,/引用评审-1/)
  assert.match(text,/API-REPLY-1/)
})
test('API-only memory table, scoped rights, missed opening retries and opt-in history boundaries',async t=>{
  const x=mock(t)
  await x.add('shared','SHARED_MARKER')
  await x.add('codex','CLI_ONLY')
  await x.add(a,'PRIVATE_A')
  await x.add(b,'PRIVATE_B')
  assert.deepEqual(x.kb.db.prepare('SELECT audience FROM member_memories').all().map(r=>r.audience),['codex'])
  assert.equal(x.kb.db.prepare('SELECT count(*) AS n FROM provider_memories').get().n,2)
  assert.equal(x.kb.forMember(x.project,a).text,'')
  assert.equal(memoryPlan(x.kb.inspect(x.project).memories).info.memberCount,0)
  assert.equal(x.kb.inspect(x.project,true,{[a]:{memberMemory:true}}).memberPlans[a].memberCount,1)
  await x.reject('research.write',{path:x.project,audience:service(77),confirmed:true,text:'No endpoint'},/注册/)
  x.bad.add(a)
  const initial=await x.start({members:[a,b],access:{[a]:{memberMemory:true},[b]:{sharedMemory:true}}})
  assert.equal(initial.state,'halted')
  assert.equal(initial.entries.at(-1).text,'评审-1 · 模拟中断')
  assert.match(x.calls[0].prompt,/PRIVATE_A/)
  assert.doesNotMatch(x.calls[0].prompt,/SHARED_MARKER|PRIVATE_B|CLI_ONLY/)
  assert.match(x.calls[1].prompt,/SHARED_MARKER/)
  assert.doesNotMatch(x.calls[1].prompt,/PRIVATE_A|PRIVATE_B|CLI_ONLY/)
  await x.add(a,'NEW_MARKER')
  await x.send('room.settings',{access:{[a]:all}})
  await x.send('room.retry')
  assert.match(x.calls.at(-1).prompt,/PRIVATE_A/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/NEW_MARKER|SHARED_MARKER|API-REPLY/)
  await x.send('room.next',{text:'@评审-1 现在呢'})
  assert.match(x.calls.at(-1).prompt,/NEW_MARKER/)
  assert.match(x.calls.at(-1).prompt,/SHARED_MARKER/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/PRIVATE_B|CLI_ONLY/)
})
test('copying an independent discussion into another project does not grant API access there',async t=>{
  const x=mock(t)
  await x.add('shared','DESTINATION_NOTE')
  await x.add(a,'DESTINATION_A')
  await x.start({standalone:true,access:{[a]:all}})
  const linked=await x.send('room.link',{confirmed:true,path:x.project})
  assert.deepEqual(linked.access[a],off)
  await x.send('room.next',{text:'SECOND_QUESTION'})
  assert.match(x.calls.at(-1).prompt,/SECOND_QUESTION/)
  assert.doesNotMatch(x.calls.at(-1).prompt,/OPENING_ONLY|DESTINATION|API-REPLY/)
})
