import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import child from 'node:child_process'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {runAgent} from '../adapters.mjs'

const win=process.platform==='win32'
const agents=['codex','claude','agy']
const prompt='只改报告文件\n只读 "A&B" 100% | example'
const done={
  agy:[{event:'result',result:{status:'SUCCESS',response:'完成。'}}],
  claude:[{type:'result',subtype:'success',stop_reason:'end_turn',result:'完成。',is_error:false}],
  codex:[{type:'item.completed',item:{type:'agent_message',text:'完成。'}},{type:'turn.completed'}]
}
const agy=(tool_name,state='DONE',Path='报告.md',more={})=>({step_update:{
  step_type:'tool',tool_name,state,step_index:42,tool_info:{parameters:{Path,Content:'HIDDEN'},...more}
}})
const use=(name,file_path='报告.md')=>({type:'assistant',message:{content:[{
  type:'tool_use',name,id:'call1',input:{file_path,content:'HIDDEN'}
}]}})
const result=(is_error=false)=>({type:'user',message:{content:[{
  type:'tool_result',tool_use_id:'call1',is_error,content:'HIDDEN'
}]}})

// Fictitious CLI binaries. Mock process creation, signature verification and cancellation.
function fixture(t){
  const base=fs.realpathSync.native(os.tmpdir())
  const dir=fs.mkdtempSync(path.join(base,'resonance-executor-'))
  const bin=path.join(dir,'bin'),cwd=path.join(dir,'示例 项目')
  fs.mkdirSync(bin);fs.mkdirSync(cwd)
  for(const agent of agents)fs.writeFileSync(path.join(bin,agent+(win?'.exe':'')),'')
  const original=process.env
  process.env={PATH:bin,USERPROFILE:dir,LOCALAPPDATA:dir,APPDATA:dir,SystemRoot:original.SystemRoot}
  t.after(()=>{
    process.env=original
    assert.equal(path.dirname(fs.realpathSync.native(dir)),base)
    assert.match(path.basename(dir),/^resonance-executor-[a-z0-9]+$/i)
    fs.rmSync(dir,{recursive:true,force:true})
  })
  const calls=[],events=[],checks=[]
  t.mock.method(child,'execFile',(file,args,opts,cb)=>{checks.push(file);cb(null,'','')})
  t.mock.method(child,'spawn',(file,args,options)=>{
    const proc=Object.assign(new EventEmitter(),{
      pid:1234567,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),exitCode:null,signalCode:null
    })
    const call={file,args,options,input:'',proc,
      write(e){proc.stdout.write(JSON.stringify(e)+'\n')},
      get:k=>args[args.indexOf(k)+1],
      finish(events,code=0){
        for(const event of events)call.write(event)
        if(proc.exitCode!==null)return
        proc.exitCode=code
        proc.stdout.end();proc.stderr.end('HIDDEN');proc.emit('close',code)
      }}
    proc.stdin.on('data',chunk=>{call.input+=chunk.toString()})
    calls.push(call)
    return proc
  })
  const kill=()=>{
    const call=calls.at(-1)
    call.stopped=true
    queueMicrotask(()=>call.finish([],1))
    return {status:0}
  }
  if(win)t.mock.method(child,'spawnSync',kill)
  else t.mock.method(process,'kill',kill)
  const ticket=executor=>({approved:true,executor,root:cwd})
  const start=(agent,opt={})=>runAgent({agent,phase:'execute',cwd,prompt,onEvent:e=>events.push(e),execution:ticket(agent),...opt})
  const ready=async()=>{await new Promise(resolve=>setImmediate(resolve));return calls.at(-1)}
  return {dir,cwd,ticket,start,ready,calls,events,checks}
}

test('execution tickets bind the approved client and exact canonical workspace, never API members',async t=>{
  const f=fixture(t)
  const link=path.join(f.dir,'alias')
  fs.symlinkSync(f.cwd,link,win?'junction':'dir')
  for(const agent of agents){
    const token=f.ticket(agent)
    for(const execution of [null,false,{},Object.create(token),{...token,approved:'true'},{...token,approved:false},
      {...token,executor:'other'},{...token,root:f.dir}]){
      await assert.rejects(f.start(agent,{execution}),/阶段/)
    }
    for(const cwd of [link,path.join(f.dir,'missing'),path.parse(f.cwd).root])
      await assert.rejects(f.start(agent,{cwd,execution:{...token,root:cwd}}),/阶段/)
    if(agent!=='codex')await assert.rejects(f.start(agent,{execution:undefined}),/阶段/)
  }
  await assert.rejects(f.start('api_'+'1'.repeat(32)),/阶段/)
  assert.equal(f.calls.length+f.checks.length,0)
})

test('approved Claude Code and Antigravity edit tools stay narrow while Codex keeps its workspace sandbox',async t=>{
  const f=fixture(t)
  for(const agent of agents){
    const p=f.start(agent,{model:'example/model:2'})
    const call=await f.ready()
    assert.equal(call.options.shell,false)
    assert.equal(call.options.cwd,f.cwd)
    assert.equal(call.get('--model'),'example/model:2')
    assert.doesNotMatch(call.args.join(' '),/dangerously|bypassPermissions|always-proceed|--trust|--add-dir|--allowedTools|--approve-for-me|--resume/)
    if(agent==='codex'){
      assert.equal(call.get('--sandbox'),'workspace-write')
      assert.equal(call.input,prompt)
    }else if(agent==='claude'){
      assert.equal(call.input,prompt)
      assert.equal(call.get('--permission-mode'),'acceptEdits')
      assert.equal(call.get('--permission-prompts'),'none')
      assert.deepEqual(call.get('--tools').split(','),['Read','Glob','Grep','Edit','Write'])
      for(const flag of ['--restricted','--safe-mode','--strict-mcp-config','--disable-slash-commands','--no-session-persistence'])
        assert.ok(call.args.includes(flag))
      const denied=call.get('--disallowedTools').split(',')
      for(const tool of ['Bash','PowerShell','Agent','Task','mcp__*','WebFetch','WebSearch'])assert.ok(denied.includes(tool))
      for(const tool of ['Write','Edit'])assert.ok(!denied.includes(tool))
      assert.ok(JSON.parse(call.get('--settings')).disableAllHooks)
    }else{
      assert.equal(call.args.at(-1),prompt)
      assert.equal(call.get('--mode'),'accept-edits')
      for(const key of ['--no-server','--sandbox','--disable-slash-commands'])assert.ok(call.args.includes(key))
      const settings=JSON.parse(call.get('--settings'))
      assert.equal(settings.allowNonWorkspaceAccess,false)
      assert.equal(settings.toolPermission,'request-review')
      assert.deepEqual(settings.permissions.allow,[])
      for(const rule of ['command(*)','mcp(*)','read_url(*)','execute_url(*)','download_url(*)'])
        assert.ok(settings.permissions.deny.includes(rule))
      assert.ok(!settings.permissions.deny.includes('write_file(*)'))
    }
    call.finish(done[agent])
    assert.equal(await p,'完成。')
  }
})

test('a stray ticket cannot authorize tools during proposal, response, review or discussion',async t=>{
  const f=fixture(t)
  for(const agent of agents)for(const phase of ['proposal','response','review','round']){
    const p=f.start(agent,{phase})
    const call=await f.ready()
    assert.doesNotMatch(call.args.join(' '),/acceptEdits|accept-edits|workspace-write/)
    if(agent==='agy'){
      assert.equal(call.get('--mode'),'plan')
      for(const denied of ['write_file(*)','command(*)','mcp(*)'])
        assert.ok(JSON.parse(call.get('--settings')).permissions.deny.includes(denied))
    }
    if(agent==='claude')assert.equal(call.get('--permission-mode'),'dontAsk')
    if(agent==='codex')assert.equal(call.get('--sandbox'),'read-only')
    call.write(agent==='agy'?agy('write_file'):agent==='claude'?use('Edit'):{type:'item.started',item:{type:'file_change'}})
    await assert.rejects(p,/权限外/)
    assert.ok(call.stopped)
  }
})

test('only completed local reads corroborate review, never writes, hidden inputs or shell text',async t=>{
  const f=fixture(t)
  for(const [agent,changes] of [
    ['claude',[use('Edit'),result()]],
    ['claude',[use('Write',path.join(f.cwd,'sub','报告.md')),result()]],
    ['agy',[agy('edit_file','ACTIVE'),agy('edit_file','DONE',null)]],
    ['agy',[agy('write_file','DONE',path.join(f.cwd,'报告.md'))]],
  ]){
    f.events.length=0
    const p=f.start(agent)
    const call=await f.ready()
    call.finish([...changes,...done[agent]])
    assert.equal(await p,'完成。')
    assert.ok(f.events.some(e=>e.text.includes('更新文件完成')&&e.text.includes('报告.md')))
    assert.ok(!f.events.some(e=>e.evidence||e.readPath))
    assert.ok(!JSON.stringify(f.events).includes('HIDDEN'))
    assert.ok(!JSON.stringify(f.events).includes('示例 项目'))
  }
  const p=f.start('codex',{phase:'review'})
  const call=await f.ready()
  call.finish([{type:'item.completed',item:{type:'command_execution',command:'HIDDEN cat report.md',exit_code:0}},...done.codex])
  await p
  assert.ok(!f.events.some(e=>e.evidence))
  assert.ok(!JSON.stringify(f.events).includes('HIDDEN'))
})

test('file editors reject traversal, protected paths, links, shell, agents and unconfirmed writes',async t=>{
  const f=fixture(t)
  const outside=path.join(f.dir,'outside')
  fs.mkdirSync(outside)
  fs.symlinkSync(outside,path.join(f.cwd,'link'),win?'junction':'dir')
  fs.writeFileSync(path.join(outside,'file.txt'),'original')
  fs.linkSync(path.join(outside,'file.txt'),path.join(f.cwd,'hard.txt'))
  for(const agent of ['agy','claude']){
    for(const bad of ['../outside/file.txt',path.join(outside,'file.txt'),'link/file.txt','hard.txt','.git/config','.env','.agents/hooks.json','']){
      const p=f.start(agent)
      const call=await f.ready()
      call.write(agent==='agy'?agy('write_file','ACTIVE',bad):use('Write',bad))
      await assert.rejects(p,/权限外/)
    }
    const restricted=f.start(agent)
    const reading=await f.ready()
    const outsideFile=path.join(outside,'file.txt')
    reading.write(agent==='agy'?agy('read_file','ACTIVE',outsideFile):use('Read',outsideFile))
    await assert.rejects(restricted,/权限外/)
    for(const forbidden of agent==='agy'?['run_command','mcp_example','invoke_subagent','delete_file']:['Bash','Task','Agent','mcp__sample','PowerShell']){
      const p=f.start(agent)
      const call=await f.ready()
      call.write(agent==='agy'?agy(forbidden):use(forbidden))
      await assert.rejects(p,/权限外/)
    }
    for(const incomplete of [true,false]){
      const p=f.start(agent)
      const call=await f.ready()
      const report=agent==='agy'?[agy('write_file','ACTIVE')]:[use('Write')]
      if(!incomplete)report.push(agent==='agy'?agy('write_file','DONE','报告.md',{success:false}):result(true))
      call.finish([...report,...done[agent]])
      await assert.rejects(p,/权限外|拒绝/)
    }
  }
  assert.equal(fs.readFileSync(path.join(outside,'file.txt'),'utf8'),'original')
  assert.doesNotMatch(JSON.stringify(f.events),/HIDDEN|outside/)
})
