import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import child from 'node:child_process'
import { detect, runAgent } from '../adapters.mjs'

const windows=process.platform==='win32'
const prompt='中文问题 "A" & <b> | $foo %USERPROFILE%'
const success={type:'result',subtype:'success',is_error:false,result:'<think>HIDDEN</think>完成。',stop_reason:'end_turn',
  usage:{input_tokens:12,output_tokens:4,cache_read_input_tokens:3,private:'HIDDEN'}}
const message=(type,...content)=>({type,message:{content}})
const tool=(name,id,input)=>({type:'tool_use',name,id,input})
const response=(id,is_error=false)=>({type:'tool_result',tool_use_id:id,is_error,content:'HIDDEN FILE CONTENT'})

// An inert fake installation. No real CLI, PowerShell script, network, or model.
function fixture(t){
  const parent=fs.realpathSync.native(os.tmpdir())
  const root=fs.mkdtempSync(path.join(parent,'resonance-claude-'))
  const original=process.env
  process.env={USERPROFILE:root,PATH:root,APPDATA:root,LOCALAPPDATA:root,CODEX_HOME:root,
    SystemRoot:original.SystemRoot,NODE_OPTIONS:'HIDDEN',BUN_OPTIONS:'HIDDEN',CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD:'HIDDEN',
    OPENAI_API_KEY:'HIDDEN',RESONANCE_SECRET:'HIDDEN'}
  t.after(()=>{
    process.env=original
    const actual=fs.realpathSync.native(root)
    assert.equal(path.dirname(actual),parent)
    assert.match(path.basename(actual),/^resonance-claude-[a-z0-9]+$/i)
    fs.rmSync(actual,{recursive:true,force:true})
  })
  function put(file,text=''){
    const item=path.join(root,...file.split('/'))
    fs.mkdirSync(path.dirname(item),{recursive:true})
    fs.writeFileSync(item,text)
    return item
  }
  const mock={calls:[],checks:[],kills:[],code:0}
  t.mock.method(child,'execFile',(file,args,options,cb)=>{
    mock.checks.push({file,args,options})
    cb(mock.code?{code:mock.code}:null,'','')
  })
  t.mock.method(child,'spawn',(file,args,options)=>{
    const proc=Object.assign(new EventEmitter(),{pid:87654321,stdin:new PassThrough(),stdout:new PassThrough(),
      stderr:new PassThrough(),exitCode:null,signalCode:null})
    const call={file,args,options,proc,input:'',finish(events,code=0){
      const bytes=Buffer.from(events.map(e=>JSON.stringify(e)).join('\r\n'))
      for(let i=0;i<bytes.length;i+=3)proc.stdout.write(bytes.subarray(i,i+3))
      proc.stdout.end()
      proc.stderr.end('HIDDEN')
      proc.exitCode=code
      proc.emit('close',code)
    }}
    proc.stdin.on('data',b=>{call.input+=b.toString()})
    mock.calls.push(call)
    return proc
  })
  const stop=pid=>{
    mock.kills.push(pid)
    queueMicrotask(()=>mock.calls.at(-1).finish([],1))
    return {status:0}
  }
  if(windows)t.mock.method(child,'spawnSync',(_file,args)=>stop(args[1]))
  else t.mock.method(process,'kill',stop)
  const launch=opt=>runAgent({agent:'claude',phase:'round',cwd:root,prompt,...opt})
  const ready=()=>new Promise(resolve=>setImmediate(resolve))
  return {root,put,mock,launch,ready}
}

test('native npm package is discovered without scripts, shell expansion or executing package.json bin', {skip:!windows},t=>{
  const {put,mock}=fixture(t)
  for(const name of ['claude.ps1','claude.cmd','claude.bat','claude'])put(name)
  const prefix='node_modules/@anthropic-ai/claude-code/'
  put(prefix+'package.json','{"bin":{"claude":"malformed.cmd"}}')
  put(prefix+'malformed.cmd')
  put(prefix+'cli.js')
  assert.equal(detect().claude,'')
  const native=put(prefix+'node_modules/@anthropic-ai/claude-code-win32-'+(process.arch==='arm64'?'arm64':'x64')+'/claude.exe')
  assert.equal(detect().claude,native)
  const installed=put(prefix+'bin/claude.exe')
  const info={}
  assert.equal(detect(info).claude,installed)
  assert.equal(info.claude.path,installed)
  assert.equal(mock.calls.length+mock.checks.length,0)
})

test('client overrides accept exact executables only, fail closed and never silently fall back',async t=>{
  const {root,put,mock,launch}=fixture(t)
  const override={}
  for(const name of ['codex','agy','claude']){
    put(name+(windows?'.exe':''))
    override[name]=put('手工指定/'+name+'.exe')
  }
  const config='DuoDesk/clients.json'
  put(config,'\uFEFF'+JSON.stringify(override))
  const info={}
  assert.deepEqual(detect(info),override)
  for(const name of Object.keys(override))assert.deepEqual(info[name],{custom:true,code:'',path:override[name]})
  for(const wrong of ['',42,null,'claude.exe',path.join(root,'missing','claude.exe'),override.agy,
      put('claude.ps1'),put('claude.exe.cmd'),'\\\\server\\bin\\claude.exe']){
    put(config,JSON.stringify({claude:wrong}))
    const d={}
    assert.equal(detect(d).claude,'')
    assert.ok(d.claude.code&&d.claude.custom)
    assert.ok(detect().agy)
  }
  put(config,'[broken]')
  assert.deepEqual(detect(),{agy:'',codex:'',claude:''})
  await assert.rejects(launch(),/自定义路径/)
  assert.equal(mock.calls.length+mock.checks.length,0)
})

test('Windows verifies signed native code before launch and rejects an unverified or outdated CLI', {skip:!windows},async t=>{
  const {put,mock,launch}=fixture(t)
  const file=put('claude.exe')
  mock.code=3
  await assert.rejects(launch(),/签名/)
  mock.code=4
  await assert.rejects(launch(),/新版/)
  assert.equal(mock.calls.length,0)
  for(const check of mock.checks){
    assert.ok(path.isAbsolute(check.file))
    assert.equal(path.basename(check.file),'powershell.exe')
    assert.equal(check.options.shell,false)
    assert.equal(check.options.env.RESONANCE_VERIFY_FILE,file)
    assert.ok(check.args.includes('-NoProfile'))
    assert.ok(!check.args.join(' ').includes(file))
    assert.match(check.args.at(-1),/Get-AuthenticodeSignature/)
  }
})

test('Claude uses stdin and fixed restrictive flags in every non-writing phase',async t=>{
  const {put,mock,launch,ready}=fixture(t)
  put(windows?'claude.exe':'claude')
  for(const phase of ['round','proposal','response','review']){
    const p=launch({phase,model:'sonnet'})
    await ready()
    const call=mock.calls.at(-1)
    assert.equal(call.input,prompt)
    assert.equal(call.options.shell,false)
    assert.doesNotMatch(JSON.stringify(call.options.env),/HIDDEN/)
    const args=call.args
    for(const key of ['--restricted','--safe-mode','--no-session-persistence','--disable-slash-commands','--strict-mcp-config',
      '--no-chrome','--print','--verbose']) assert.ok(args.includes(key))
    const get=k=>args[args.indexOf(k)+1]
    assert.equal(get('--model'),'sonnet')
    assert.equal(get('--tools'),'Read,Glob,Grep')
    assert.equal(get('--permission-mode'),'dontAsk')
    assert.equal(get('--permission-prompts'),'none')
    assert.equal(get('--output-format'),'stream-json')
    assert.ok(JSON.parse(get('--settings')).disableAllHooks)
    assert.match(get('--disallowedTools'),/mcp__\*/)
    assert.doesNotMatch(args.join(' '),/--danger|--allowedTools|--bare|--resume|--add-dir|--continue|--plugin-dir|--mcp-config|bypassPermissions|acceptEdits/)
    assert.ok(!args.includes(prompt))
    call.finish([success])
    assert.equal(await p,'完成。')
  }
  await assert.rejects(launch({phase:'execute'}),/阶段/)
  await assert.rejects(launch({model:'--bypass'}),/模型/)
  assert.equal(mock.calls.length,4)
})

test('Claude exposes only final text, reported usage and matched local read evidence',async t=>{
  const {root,put,mock,launch,ready}=fixture(t)
  put(windows?'claude.exe':'claude')
  const events=[]
  const p=launch({onEvent:e=>events.push(e)})
  await ready()
  mock.calls[0].finish([
    {type:'system',subtype:'init',tools:['HIDDEN']},
    message('assistant',{type:'thinking',thinking:'HIDDEN'},{type:'text',text:'HIDDEN'},
      tool('Read','one',{file_path:path.join(root,'report.md')}),
      tool('Read','two',{file_path:path.resolve(root,'..','HIDDEN.txt')}),
      tool('Read','three',{file_path:'unused.md'}),tool('Grep','four',{pattern:'HIDDEN'})),
    message('user',response('other'),response('one'),response('one'),response('two'),response('three',true),response('four')),
    {type:'stream_event',event:{delta:{text:'HIDDEN'}}},success,
  ])
  assert.equal(await p,'完成。')
  assert.deepEqual(events.filter(x=>x.evidence).map(x=>x.text),['阅读文件完成 · report.md'])
  assert.deepEqual(events.filter(x=>x.kind==='usage').map(x=>x.usage),[{input:12,output:4,cached:3}])
  assert.doesNotMatch(JSON.stringify(events),/HIDDEN/)
})

test('Claude rejects missing, partial, denied, repeated and failed responses',async t=>{
  const {put,mock,launch,ready}=fixture(t)
  put(windows?'claude.exe':'claude')
  for(const [events,code,match] of [
    [[message('assistant',{type:'text',text:'HIDDEN'})],0,/完整/],
    [[{...success,subtype:'error_during_execution',errors:['authentication_error HIDDEN']}],1,/认证/],
    [[{...success,is_error:true,result:'429 HIDDEN'}],1,/额度/],
    [[{...success,permission_denials:[{tool_name:'HIDDEN'}]}],0,/拒绝/],
    [[message('assistant',tool('Bash','1',{command:'HIDDEN'})),success],0,/拒绝/],
    [[{...success,stop_reason:'max_tokens'}],0,/完整/],
    [[success,success],0,/完整/],[[success],2,/退出码/]
  ]){
    const p=launch()
    await ready()
    mock.calls.at(-1).finish(events,code)
    await assert.rejects(p,err=>match.test(err.message)&&!err.message.includes('HIDDEN'))
  }
})

test('Claude cancellation stops its own process only',async t=>{
  const {put,mock,launch,ready}=fixture(t)
  put(windows?'claude.exe':'claude')
  const ac=new AbortController()
  const p=launch({signal:ac.signal})
  await ready()
  ac.abort()
  await assert.rejects(p,{name:'AbortError'})
  assert.deepEqual(mock.kills,windows?['87654321']:[-87654321])
})

test('catalog does not query models of unselected clients',async t=>{
  const {mock,put}=fixture(t)
  put(windows?'agy.exe':'agy')
  put('models_cache.json','{"models":[{"visibility":"list","slug":"example-model"}]}')
  const {catalog}=await import('../catalog.mjs')
  assert.deepEqual(await catalog([]),{agy:[],claude:[],codex:[]})
  const onlyClaude=await catalog(['claude'])
  assert.ok(onlyClaude.claude.includes('sonnet')&&onlyClaude.claude.includes('opus'))
  assert.deepEqual(onlyClaude.codex,[])
  assert.deepEqual(await catalog(['codex']),{agy:[],claude:[],codex:['example-model']})
  assert.equal(mock.checks.length,0)
  await catalog(['agy'])
  assert.equal(mock.checks.length,1)
  await catalog()
  assert.equal(mock.checks.length,2)
})

// Exercise all tool policies using the same inert process mocks as above.
const roles=['codex','agy','claude']
const finished={
  codex:[{type:'item.completed',item:{type:'agent_message',text:'完成。'}},{type:'turn.completed'}],
  agy:[{result:{status:'SUCCESS',response:'完成。'}}],
  claude:[success],
}
function accessFixture(t){
  const c=fixture(t)
  for(const a of roles)c.put(a+(windows?'.exe':''))
  const blank=path.join(c.root,'empty')
  fs.mkdirSync(blank)
  process.env.PWD='HIDDEN'
  process.env.GIT_WORK_TREE='HIDDEN'
  return {...c,blank}
}
test('each client receives an independent read-only policy for all four project/web combinations',async t=>{
  const {root,blank,mock,launch,ready}=accessFixture(t)
  for(const agent of roles)for(const project of [false,true])for(const web of [false,true]){
    const cwd=project?root:blank
    const p=launch({agent,cwd,access:{project,web}})
    await ready()
    const call=mock.calls.at(-1)
    const args=call.args
    const value=flag=>args[args.indexOf(flag)+1]
    assert.equal(call.options.cwd,cwd)
    assert.equal(call.options.shell,false)
    if(!project)for(const key of ['PWD','GIT_WORK_TREE','NODE_OPTIONS','BUN_OPTIONS'])assert.equal(call.options.env[key],undefined)
    assert.doesNotMatch(args.join(' '),/--add-dir|bypassPermissions|dangerously|workspace-write|accept-edits/)
    if(agent==='codex'){
      assert.equal(value('--sandbox'),'read-only')
      assert.equal(value('--web-search'),web?'live':'disabled')
      assert.equal(args.includes('--image'),false)
      assert.equal(args.includes('--ignore-user-config'),!project)
      assert.equal(args.includes('project_doc_max_bytes=0'),!project)
      const disabled=args.filter((_,i)=>args[i-1]==='--disable')
      for(const flag of ['apps','browser_use','computer_use','plugins','hooks','multi_agent_v2'])assert.ok(disabled.includes(flag))
      for(const flag of ['shell_tool','shell_snapshot','code_mode','view_image','code_mode_host'])
        assert.equal(disabled.includes(flag),!project)
      for(const arg of ['--no-read-memories','--ephemeral','--no-subagents','mcp_servers={}'])assert.ok(args.includes(arg))
    }
    if(agent==='agy'){
      const settings=JSON.parse(value('--settings')),deny=settings.permissions.deny
      assert.ok(args.includes('--no-server')&&args.includes('--sandbox')&&args.includes('--disable-slash-commands'))
      assert.equal(settings.allowNonWorkspaceAccess,false)
      assert.equal(settings.toolPermission,!project&&!web?'strict':'request-review')
      for(const denyRule of ['command(*)','mcp(*)','write_file(*)'])assert.ok(deny.includes(denyRule))
      assert.equal(deny.includes('read_file(*)'),!project)
      assert.equal(deny.includes('read_url(*)'),!web)
      for(const op of ['execute_url(*)','download_url(*)'])assert.equal(deny.includes(op),!project||!web)
    }
    if(agent==='claude'){
      assert.equal(value('--tools'),project?'Read,Glob,Grep':'')
      assert.ok(args.includes('--restricted')&&args.includes('--safe-mode')&&args.includes('--strict-mcp-config'))
      const denied=value('--disallowedTools').split(',')
      for(const name of ['Read','Glob','Grep'])assert.equal(denied.includes(name),!project)
      for(const name of ['Bash','PowerShell','WebSearch','WebFetch','Edit','Write','mcp__*'])assert.ok(denied.includes(name))
    }
    call.finish(finished[agent])
    assert.equal(await p,'完成。')
  }
  assert.equal(mock.calls.length,12)
})
test('incomplete permissions, nonempty workspaces, links and attachments fail before starting a restricted client',async t=>{
  const {blank,root,mock,launch}=accessFixture(t)
  const link=path.join(root,'alias')
  fs.symlinkSync(blank,link,windows?'junction':'dir')
  for(const agent of roles){
    const access={project:false,web:false}
    for(const bad of [null,{},true,[],{project:false},{project:'false',web:true},{web:1,project:true}])
      await assert.rejects(launch({agent,access:bad,cwd:blank}),/权限格式/)
    await assert.rejects(launch({agent,access,cwd:root}),/空目录/)
    await assert.rejects(launch({agent,access,cwd:link}),/空目录/)
    await assert.rejects(launch({agent,access,cwd:blank,images:['hidden.png']}),/附件/)
  }
  assert.equal(mock.calls.length+mock.checks.length,0)
})
test('a reported tool outside the configured access aborts without previews, usage or read evidence',async t=>{
  const {blank,root,mock,launch,ready}=accessFixture(t)
  const events=[]
  const cases=[
    ['codex',false,true,{type:'item.started',item:{type:'command_execution',command:'HIDDEN'}}],
    ['codex',true,false,{type:'item.completed',item:{type:'web_search',query:'HIDDEN'}}],
    ['codex',false,false,{type:'item.updated',item:{type:'mcp_tool_call',server:'HIDDEN'}}],
    ['agy',true,false,{step_update:{step_type:'tool',tool_name:'SearchWeb',state:'ACTIVE'}}],
    ['agy',false,true,{step_update:{step_type:'tool',tool_name:'read_file',state:'DONE'}}],
    ['agy',false,false,{step_update:{step_type:'tool',tool_name:'unknown_extension',state:'ACTIVE'}}],
    ['claude',false,true,message('assistant',tool('Read','one',{file_path:'HIDDEN'}))],
    ['claude',true,true,message('assistant',tool('WebSearch','two',{query:'HIDDEN'}))],
  ]
  for(const [agent,project,web,reported] of cases){
    const p=launch({agent,access:{project,web},cwd:project?root:blank,onEvent:e=>events.push(e)})
    await ready()
    const call=mock.calls.at(-1)
    call.proc.stdout.write([reported,...finished[agent]].map(e=>JSON.stringify(e)).join('\n')+'\n')
    await assert.rejects(p,e=>/权限外/.test(e.message)&&!e.message.includes('HIDDEN'))
  }
  assert.equal(mock.calls.length,cases.length)
  assert.equal(mock.kills.length,cases.length)
  assert.deepEqual(events,[])
})
test('an unsupported flag never triggers a less restrictive retry, and discussion flags cannot change task authority',async t=>{
  const {blank,mock,launch,ready}=accessFixture(t)
  const access={project:false,web:false}
  for(const agent of roles){
    const p=launch({agent,access,cwd:blank})
    await ready()
    mock.calls.at(-1).proc.stderr.write('unknown option\n')
    mock.calls.at(-1).finish([],1)
    await assert.rejects(p,/不支持/)
  }
  assert.equal(mock.calls.length,3)
  const p=launch({agent:'codex',phase:'execute',access})
  await ready()
  assert.ok(mock.calls.at(-1).args.includes('workspace-write'))
  mock.calls.at(-1).finish(finished.codex)
  await p
  for(const agent of ['agy','claude'])await assert.rejects(launch({agent,phase:'execute',access}),/阶段/)
  assert.equal(mock.calls.length,4)
})
