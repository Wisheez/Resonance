import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { runAgent } from '../adapters.mjs'

// Only mock events are parsed. Neither the transcript strings nor a CLI execute.
const windows = process.platform === 'win32'
const text = '模拟验收，第一行。\nHIDDEN_CONTENT\n'
const completed = {type:'turn.completed'}
const answer = {type:'item.completed',item:{type:'agent_message',phase:'final_answer',text:'核对完毕。'}}
const shell = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command '
const get = file => "Get-Content -LiteralPath '"+file.replaceAll("'","''")+"' -Raw -Encoding UTF8"
function pair(command,content=text,extra={}){
  const common={type:'command_execution',id:'item_2',command}
  return [
    {type:'item.started',item:{...common,status:'in_progress',exit_code:null,aggregated_output:''}},
    {type:'item.completed',item:{...common,status:'completed',exit_code:0,aggregated_output:content,...extra}}
  ]
}
function fixture(t){
  const parent=fs.realpathSync.native(os.tmpdir())
  const base=fs.mkdtempSync(path.join(parent,'rs-receipts-'))
  const cwd=path.join(base,'示例 项目')
  const rel='报告/验收 结果.md'
  const file=path.join(cwd,rel)
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,'\ufeff'+text.replaceAll('\n','\r\n'))
  fs.writeFileSync(path.join(base,windows?'codex.exe':'codex'),'')
  const original=process.env
  process.env={PATH:base,USERPROFILE:base,LOCALAPPDATA:base,APPDATA:base,
    SystemRoot:original.SystemRoot,ProgramFiles:original.ProgramFiles}
  let child,stdin,events
  t.mock.method(childProcess,'spawn',(_bin,args,options)=>{
    assert.equal(options.shell,false)
    assert.equal(options.cwd,cwd)
    stdin=''
    child=Object.assign(new EventEmitter(),{
      stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),
      exitCode:null,signalCode:null
    })
    child.stdin.on('data',bytes=>{stdin+=bytes.toString()})
    return child
  })
  t.after(()=>{
    process.env=original
    const real=fs.realpathSync.native(base)
    assert.equal(path.dirname(real),parent)
    assert.match(path.basename(real),/^rs-receipts-[\w-]+$/)
    fs.rmSync(real,{recursive:true,force:true})
  })
  async function run(log,{phase='review',tail=[answer,completed],code=0}={}){
    events=[]
    const result=runAgent({agent:'codex',phase,cwd,prompt:'核对结果。',onEvent:e=>events.push(e)})
    const buf=Buffer.from([...log,...tail].map(e=>JSON.stringify(e)).join('\r\n'))
    for(let i=0;i<buf.length;i+=7)child.stdout.write(buf.subarray(i,i+7))
    child.stdout.end()
    child.stderr.end()
    child.exitCode=code
    child.emit('close',code)
    await result
    assert.doesNotMatch(JSON.stringify(events),/HIDDEN|示例 项目|Get-Content|pwsh\.exe|PowerShell/i)
    return events.filter(e=>e.evidence).map(e=>e.readPath)
  }
  return {cwd,file,rel,base,run,get input(){return stdin},get events(){return events}}
}

test('Codex review accepts only matched completed reads of local UTF-8 text and emits the relative path',async t=>{
  const f=fixture(t)
  for(const cmd of [
    get(f.file),
    shell+'"'+get(f.file)+'"',
    'pwsh.exe -NoProfile -NonInteractive -Command "Get-Content -Raw -Encoding utf8 -LiteralPath \''+f.file+'\'"',
    'powershell.exe -Command "Get-Content -LiteralPath \''+f.file+'\' -Raw"'
  ]){
    assert.deepEqual(await f.run(pair(cmd,text+'\r\n')),[f.rel])
    assert.match(f.input,/Get-Content -LiteralPath/)
  }
  for(const phase of ['round','proposal','response','execute']){
    assert.deepEqual(await f.run(pair(get(f.file)),{phase}),[])
    assert.equal(f.input,'核对结果。')
  }
})

test('Codex evidence rejects summaries, searches, composed commands, incomplete output and mismatched events',async t=>{
  const f=fixture(t),cmd=get(f.file)
  for(const op of [
    'Get-ChildItem -LiteralPath '+f.file, 'Select-String -Path '+f.file+' -Pattern "结果"',
    'Write-Output '+cmd,cmd+' | Select-Object -First 1',cmd+'; Get-Date',cmd+'\nGet-Date',
    cmd+' -TotalCount 1',cmd.replace('-LiteralPath','-Path'),cmd+' > out.txt',
    'other.exe -Command "'+cmd+'"',shell+'"'+cmd+'; exit 0"'
  ])assert.deepEqual(await f.run(pair(op)),[])
  for(const extra of [
    {command:'Get-Date'},{id:'item_3'},{status:'failed'},{exit_code:1},{exit_code:null},
    {error:'HIDDEN_FAILURE'},{aggregated_output:''},{aggregated_output:text.trim().slice(1)},
    {aggregated_output:text+'... more'},{aggregated_output:undefined}
  ])assert.deepEqual(await f.run(pair(cmd,text,extra)),[])
  const [start,end]=pair(cmd)
  for(const log of [[start],[end],[start,start,end],[start,completed,end],[start,{...end,item:{...end.item,status:'failed'}},end]])
    assert.deepEqual(await f.run(log),[])
  for(const args of [{code:1},{tail:[answer]},{tail:[answer,{type:'turn.failed'}]}]){
    await assert.rejects(f.run(pair(cmd),args))
    assert.ok(!f.events.some(e=>e.evidence))
  }
})

test('Codex desktop runtime pwsh and escaped Windows paths match a complete UTF-8 read', {skip: !windows},async t=>{
  const f=fixture(t)
  const exe=path.join(f.base,'.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe')
  const wrapped='"'+exe+'" -NoProfile -Command "'+get(f.file)+'"'
  const escaped=wrapped.replaceAll('\\','\\\\')
  const returned=text.replaceAll('\n','\r\n')+'\r\n'
  assert.deepEqual(await f.run(pair(escaped,returned)),[f.rel])
  assert.deepEqual(await f.run(pair(wrapped,returned)),[f.rel])
  assert.deepEqual(await f.run(pair(escaped.replace('codex-primary-runtime','other-runtimes'),returned)),[])
})

test('Codex evidence excludes external, linked, sensitive, empty and binary files',async t=>{
  const f=fixture(t)
  const outside=path.join(f.base,'outside.md')
  fs.writeFileSync(outside,text)
  fs.linkSync(outside,path.join(f.cwd,'hard.md'))
  fs.symlinkSync(path.dirname(f.file),path.join(f.cwd,'link'),windows?'junction':'dir')
  for(const item of [outside,path.join(f.cwd,'hard.md'),path.join(f.cwd,'link',path.basename(f.file)),
    f.cwd+path.sep+'报告'+path.sep+'..'+path.sep+f.rel,path.join(f.cwd,'missing.md')])
    assert.deepEqual(await f.run(pair(get(item))),[])
  for(const [name,value] of [['.env',text],['private-token.md',text],['empty.md',''],['binary.bin','abc\0def']]){
    const file=path.join(f.cwd,name)
    fs.writeFileSync(file,value)
    assert.deepEqual(await f.run(pair(get(file),value)),[])
  }
})
