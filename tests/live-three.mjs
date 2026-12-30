// Optional manual integration, never invoked by build, CI or UI tests.
// One synthetic round, exactly one invocation per client, no retries.
import {Workspace} from '../workflow.mjs'
import {detect,runAgent,verifyClaudeProgram} from '../adapters.mjs'
import {mkdtempSync,readdirSync,realpathSync} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

if(!process.argv.includes('--synthetic-live'))throw Error('This test contacts three model services. Explicit --synthetic-live is required.')
const members=['codex','claude','agy']
const installed=detect()
for(const key of members)assert.ok(installed[key],'Missing '+key)
await verifyClaudeProgram(installed.claude)
const root=mkdtempSync(path.join(realpathSync.native(os.tmpdir()),'rs-synthetic-'))
const question='虚构的甲站收集了 7 枚蓝色圆片，乙站收集了 5 枚。两站合计有多少枚？仅做通信测试。禁止使用任何工具、读取文件、访问网络或调用其他成员。只回答一行「合计 X 枚」，X 用阿拉伯数字。'
let last
const seen=new Set(),errors=[]
const w=new Workspace(':memory:',m=>{
  if(m.type==='task')last=structuredClone(m.task)
  if(m.type==='error')errors.push(m.message)
},{
 runAgent:async a=>{
   assert.equal(a.phase,'round')
   assert.equal(a.cwd,root)
   assert.ok(members.includes(a.agent)&&!seen.has(a.agent))
   assert.ok(a.prompt.includes(question))
   seen.add(a.agent)
   const prompt=a.prompt.replaceAll(root,'当前独立空目录')
   try{
     const answer=await runAgent({...a,prompt,timeoutMs:180000})
     console.log(a.agent,'public result',answer.includes('12')?'12':'unexpected answer')
     return answer
   }catch(e){console.log(a.agent,'failed',e.message);throw e}
 }
})
try{
  await w.handle({type:'room.create',members,path:root,template:'日常问题讨论',project:'独立联调',text:question,memoryEnabled:false})
  assert.deepEqual(errors,[])
  assert.equal(last.round,1)
  assert.equal(last.calls.length,3)
  assert.equal(seen.size,3)
  for(const c of last.calls)console.log(c.who,c.status,'elapsedMs',c.end-c.at,'usageReported',!!c.usage)
  assert.equal(last.state,'listening')
  assert.ok(last.calls.every(c=>c.status==='complete'&&c.context.independent&&!c.context.history.length&&!c.context.memory.ids.length))
  const answers=last.entries.filter(e=>e.kind==='answer')
  assert.equal(new Set(answers.map(a=>a.who)).size,3)
  assert.ok(answers.every(a=>a.text.includes('12')))
  assert.equal(readdirSync(root).length,0)
  console.log('PASS three distinct clients, one round, waiting for the host, no project files.')
}finally{w.close()}
