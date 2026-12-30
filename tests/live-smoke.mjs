/* Opt in only. Sends a synthetic discussion through both configured clients. */
import {Workspace} from '../workflow.mjs'
import {runAgent} from '../adapters.mjs'
import {tmpdir} from 'node:os'
import {mkdtempSync,readdirSync,realpathSync,rmSync} from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
if(!process.argv.includes('--synthetic-live'))throw Error('显式指定 --synthetic-live 才会使用两个已登录服务。')
const cwd=mkdtempSync(path.join(realpathSync.native(tmpdir()),'rs-round-'))
const calls=[]
let task,err
const w=new Workspace(':memory:',m=>{
  if(m.type==='error')err=m.message
  if(m.type==='task')task=m.task
},{
  runAgent:async args=>{
    const n=calls.push(args.agent)
    const answer=await runAgent({...args,timeoutMs:100000})
    console.log('public result',n,args.agent,'length',answer.length)
    return answer
  }
})
try{
  await w.handle({type:'room.create',template:'日常问题讨论',project:'临时联调',path:cwd,
    text:'仅测试中文通信。全程禁止使用任何工具、读取资料或访问网络。请只用一句话回答，两个苹果加三个苹果共有多少个苹果？不超过 20 字。'})
  assert(!err,err)
  console.log('state',task.state,'calls',calls,'reportedUsage',task.calls.filter(c=>c.usage).length)
  if(task.state==='halted')console.log(task.entries.at(-1).text)
  assert.equal(task.state,'listening')
  assert.equal(task.entries.filter(e=>e.kind==='answer'&&/五|5/.test(e.text)).length,2)
  await w.handle({type:'room.next',id:task.id,rev:task.rev,text:'请减去一个，再各自给出结果。后发言者说明同意与否。全程禁止使用工具或访问网络，限 20 字。'})
  if(task.state==='halted')console.log(task.entries.at(-1).text)
  assert.equal(task.state,'listening')
  assert.deepEqual(calls,['agy','codex','codex','agy'])
  assert.equal(task.entries.filter(e=>e.round===2&&e.kind==='answer'&&/四|4/.test(e.text)).length,2)
  assert.equal(readdirSync(cwd).length,0)
  console.log('PASS · two real rounds, four public answers, clean test directory. Usage reports:',task.calls.filter(c=>c.usage).map(c=>c.who))
}finally{
  w.close()
  if(!readdirSync(cwd).length)rmSync(cwd,{recursive:true})
}
