import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {Workspace} from '../workflow.mjs'

// Exercise an actual registered loopback transport. No installed model or
// credentials are involved. In particular the task never enters execution.
test('loopback advisor only receives the confirmed goal and cannot receive project or review context',async t=>{
  const parent=realpathSync.native(tmpdir())
  const root=mkdtempSync(path.join(parent,'rs-consult-'))
  const received=[],args=[],errors=[]
  const server=createServer(async(req,res)=>{
    const chunks=[]
    for await(const b of req)chunks.push(b)
    received.push({url:req.url,body:JSON.parse(Buffer.concat(chunks))})
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end(JSON.stringify({message:{role:'assistant',content:'ADVISOR_NOTE'},done:true}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  let last
  const w=new Workspace(':memory:',m=>{
    if(m.type==='task')last=structuredClone(m.task)
    if(m.type==='error')errors.push(m.message)
  },{
    detect:()=>({codex:'mock',agy:'mock',claude:'mock'}),
    inspectRepo:async()=>({git:false}),snapshot:async()=>({kind:'folder',data:[],dirty:[],notes:[]}),
    runAgent:async arg=>{args.push(arg);return 'INTERNAL_REPLY'}
  })
  t.after(()=>{
    w.close()
    server.closeAllConnections()
    server.close()
    const actual=realpathSync.native(root)
    if(path.dirname(actual)===parent&&/^rs-consult-[\w-]+$/.test(path.basename(actual)))rmSync(actual,{recursive:true})
  })
  const model='test-local'
  const profile=w.providers.save({confirmed:true,profile:{name:'本地核对',kind:'ollama',model,baseUrl:'http://127.0.0.1:'+server.address().port}})
  writeFileSync(path.join(root,'internal.txt'),'FILE_BODY')
  w.rooms.knowledge.write(root,{confirmed:true,text:'PROJECT_NOTE'})
  const taskTeam={planner:'agy',executor:'codex',reviewers:['claude'],consultants:[profile.id]}
  const draft={type:'create',path:root,text:'核对 TOC 样例。项目路径 '+root+'。',title:'INTERNAL_TITLE',taskTeam,useMemory:true,consultantModels:{[profile.id]:model}}
  await w.handle(draft)
  assert.equal(errors.length,1)
  assert.equal(received.length+args.length,0)
  await w.handle({...draft,consultationConfirmed:true})
  assert.equal(last.state,'planned')
  assert.equal(received.length,1)
  const result=received[0]
  assert.equal(result.url,'/api/chat')
  assert.equal(result.body.model,model)
  assert.deepEqual(Object.keys(result.body).sort(),['messages','model','stream'])
  const content=result.body.messages[0].content
  assert.match(content,/核对 TOC 样例/)
  assert.doesNotMatch(content,/rs-consult-|internal\.txt|FILE_BODY|PROJECT_NOTE|INTERNAL_REPLY|INTERNAL_TITLE|api_[\da-f]{32}/)
  assert.equal(args[0].agent,'agy')
  assert.match(args[0].prompt,/ADVISOR_NOTE/)
  assert.match(args[0].prompt,/PROJECT_NOTE/)
  await w.handle({type:'discuss',id:last.id,rev:last.rev,text:'PRIVATE_FOLLOWUP'})
  assert.equal(errors.length,1)
  assert.equal(received.length,1)
  assert.equal(args.length,4)
  assert.ok(args.every(c=>!c.execution))
})
