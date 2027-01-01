import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {FileStore} from '../file-store.mjs'
import {createStage,rewriteForStage,scrubStageText} from '../file-stage.mjs'

const win=process.platform==='win32'
function fixture(t){
  const parent=fs.realpathSync.native(os.tmpdir())
  const home=fs.mkdtempSync(path.join(parent,'rs-stage-test-'))
  const project=path.join(home,'项目 甲'),tempRoot=path.join(home,'副本'),outside=path.join(home,'其他项目')
  for(const dir of [project,tempRoot,outside])fs.mkdirSync(dir)
  const store=new FileStore(':memory:')
  const write=(dir,name,bytes='example')=>{
    const file=path.join(dir,name)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,bytes)
    return file
  }
  const stage=(options={})=>createStage(project,store,{tempRoot,...options})
  t.after(()=>{
    store.close?.()
    const dir=fs.realpathSync.native(home)
    assert.equal(path.dirname(dir),parent)
    assert.match(path.basename(dir),/^rs-stage-test-[a-z0-9]+$/i)
    fs.rmSync(dir,{recursive:true,force:true})
  })
  return {project,tempRoot,outside,store,write,stage}
}

test('copy rehearsal keeps originals untouched; collects exact bytes for mixed creates, edits and deletions',async t=>{
  const {project,tempRoot,write,stage}=fixture(t)
  const bom=Buffer.from('\ufeff123\r\n')
  const source=write(project,'数据/输入.csv',bom)
  const old=write(project,'说明.md','old')
  write(project,'calc.py','print(1)')
  write(project,'same.txt','same')
  const s=await stage()
  assert.equal(s.count,4)
  assert.equal(s.skipped,0)
  assert.equal(path.dirname(s.cwd),tempRoot)
  assert.deepEqual(fs.readFileSync(path.join(s.cwd,'数据/输入.csv')),bom)
  assert.deepEqual((await s.collect()).changes,[])
  const next=write(s.cwd,'数据/输入.csv','\ufeff456\r\n')
  fs.utimesSync(next,fs.statSync(source).atime,fs.statSync(source).mtime)
  fs.unlinkSync(path.join(s.cwd,'说明.md'))
  write(s.cwd,'same.txt','same')
  write(s.cwd,'新增/图.png',Buffer.from([137,80,78,71,0,0,2]))
  write(s.cwd,'新增/空白.txt','')
  const data=await s.collect()
  const files=Object.fromEntries(data.changes.map(c=>[c.rel,c]))
  assert.equal(data.changes.length,4)
  assert.deepEqual(files['数据/输入.csv'].before,bom)
  assert.deepEqual(files['数据/输入.csv'].after,Buffer.from('\ufeff456\r\n'))
  assert.equal(files['说明.md'].after,null)
  assert.equal(files['说明.md'].before.toString(),'old')
  assert.equal(files['新增/空白.txt'].before,null)
  assert.equal(files['新增/空白.txt'].after.length,0)
  assert.deepEqual(files['新增/图.png'].after,Buffer.from([137,80,78,71,0,0,2]))
  assert.deepEqual(fs.readFileSync(source),bom)
  assert.equal(fs.readFileSync(old,'utf8'),'old')
  assert.ok(!fs.existsSync(path.join(project,'新增')))
  s.close();s.close()
  assert.ok(!fs.existsSync(s.cwd))
  assert.deepEqual(files['数据/输入.csv'].before,bom)
  await assert.rejects(s.collect())
})

test('private data, links, nested repositories, dependencies, and Windows hidden attributes do not enter the copy',async t=>{
  const {project,outside,write,stage}=fixture(t)
  write(project,'safe.txt')
  for(const rel of ['.env.txt','.git/config.txt','node_modules/x/s.js','venv/t.py','__pycache__/a.py',
    'credentials.json','数据/密钥.txt','tool.exe','vendor/lib/calc.py','inner/.git/config','inner/private.txt'])write(project,rel)
  write(project,'notes.txt','password = synthetic-example')
  write(project,'config.json','{"apiKey":"synthetic-example"}')
  write(project,'说明.md','密钥： synthetic-example')
  const external=write(outside,'leave.txt')
  fs.linkSync(external,path.join(project,'shadow.txt'))
  fs.symlinkSync(outside,path.join(project,'link'),win?'junction':'dir')
  if(win){
    const f=write(project,'hidden.txt')
    execFileSync(path.join(process.env.SystemRoot,'System32','attrib.exe'),['+H',f],{windowsHide:true})
  }
  const s=await stage()
  assert.equal(s.count,1)
  assert.ok(s.skipped>=8)
  assert.equal(fs.readFileSync(path.join(s.cwd,'safe.txt'),'utf8'),'example')
  assert.deepEqual((await s.collect()).changes,[])
  s.close()
  assert.equal(fs.readFileSync(external,'utf8'),'example')
})

test('a hidden or linked replacement cannot masquerade as a deletion or redirect cleanup',async t=>{
  const {project,outside,write,stage}=fixture(t)
  const external=write(outside,'untouched.txt','control')
  write(project,'report.txt','initial')
  const s=await stage()
  const output=path.join(s.cwd,'report.txt')
  fs.unlinkSync(output)
  fs.linkSync(external,output)
  await assert.rejects(s.collect())
  fs.unlinkSync(output)
  fs.symlinkSync(outside,path.join(s.cwd,'unsafe'),win?'junction':'dir')
  await assert.rejects(s.collect())
  s.close()
  assert.equal(fs.readFileSync(external,'utf8'),'control')
  assert.equal(fs.readFileSync(path.join(project,'report.txt'),'utf8'),'initial')
})

test('a replaced root cannot be collected or removed; detached copies are not chased',async t=>{
  const {outside,write,stage}=fixture(t)
  write(outside,'keep.txt','control')
  const s=await stage()
  fs.renameSync(s.cwd,s.cwd+'-original')
  fs.symlinkSync(outside,s.cwd,win?'junction':'dir')
  await assert.rejects(s.collect())
  s.close()
  assert.equal(fs.readFileSync(path.join(outside,'keep.txt'),'utf8'),'control')
  assert.ok(fs.lstatSync(s.cwd).isSymbolicLink())
  fs.unlinkSync(s.cwd)
})

test('stage enforces containment, cancellation, size limits and all-or-nothing preview',async t=>{
  const {project,tempRoot,write,stage}=fixture(t)
  await assert.rejects(stage({tempRoot:project}))
  await assert.rejects(stage({signal:AbortSignal.abort()}))
  assert.deepEqual(fs.readdirSync(tempRoot),[])
  write(project,'huge.txt',Buffer.alloc(8*1024*1024+1,0x61))
  write(project,'readme.txt','safe')
  const s=await stage()
  assert.equal(s.count,1)
  assert.ok(s.skipped)
  write(s.cwd,'readme.txt','updated')
  const secret=write(s.cwd,'extra.txt','token=synthetic-secret')
  await assert.rejects(s.collect())
  fs.unlinkSync(secret)
  const unsupported=write(s.cwd,'other.bin')
  await assert.rejects(s.collect())
  fs.unlinkSync(unsupported)
  for(let n=0;n<101;n++)write(s.cwd,'data/'+n+'.txt')
  await assert.rejects(s.collect())
  s.close()
})

test('prompt and transcript paths are rewritten in native, escaped, URI and slash forms',t=>{
  const {project,tempRoot}=fixture(t)
  const stage=path.join(tempRoot,'rs-stage-a')
  const variants=dir=>[dir,dir.toUpperCase(),dir.replaceAll('\\','/'),JSON.stringify(dir).slice(1,-1),
    pathToFileURL(dir).href,dir.slice(0,dir.lastIndexOf(path.sep))+(win?'/':'\\')+path.basename(dir)]
  const rewritten=rewriteForStage(variants(project).map(s=>s+'/example.txt').join('\n'),project,stage)
  for(const form of variants(project))assert.ok(!rewritten.includes(form))
  assert.ok(rewritten.includes(stage))
  assert.match(rewritten,/副本/)
  assert.equal(rewritten.split('example.txt').length-1,6)
  const publicText=scrubStageText(variants(stage).map(s=>s+'/example.txt').join('\n'),stage)
  for(const form of variants(stage))assert.ok(!publicText.includes(form))
  assert.equal(publicText.split('example.txt').length-1,6)
})

test('hidden originals and concurrent creations are not replaceable as new output',async t=>{
  const {project,write,stage}=fixture(t)
  const hidden=write(project,'private.txt','password=synthetic-example')
  const s=await stage()
  assert.equal(s.skipped,1)
  assert.equal(s.count,0)
  const file=write(s.cwd,'private.txt','replacement')
  await assert.rejects(s.collect())
  fs.unlinkSync(file)
  write(s.cwd,'fresh.txt')
  const external=write(project,'fresh.txt','written outside')
  await assert.rejects(s.collect())
  s.close()
  assert.equal(fs.readFileSync(external,'utf8'),'written outside')
  assert.equal(fs.readFileSync(hidden,'utf8'),'password=synthetic-example')
})

test('cancel after generation leaves no application and only removes the temporary tree',async t=>{
  const {project,tempRoot,write,stage}=fixture(t)
  const stop=new AbortController()
  const current=write(project,'original.md','still here')
  const s=await stage({signal:stop.signal})
  write(s.cwd,'original.md','replacement')
  stop.abort()
  await assert.rejects(s.collect(),{name:'AbortError'})
  assert.equal(s.close(),true)
  assert.deepEqual(fs.readdirSync(tempRoot),[])
  assert.equal(fs.readFileSync(current,'utf8'),'still here')
})

test('a busy empty stage is retried without deleting a replacement or any later content',async t=>{
  const {project,write,stage}=fixture(t)
  write(project,'original.txt','control')
  const [busy,replaced,refilled,held]=await Promise.all([stage(),stage(),stage(),stage()])
  const roots=new Set([busy.cwd,replaced.cwd,refilled.cwd,held.cwd])
  const remove=fs.rmdirSync
  let attempts=0
  t.mock.timers.enable({apis:['setTimeout']})
  const lock=t.mock.method(fs,'rmdirSync',function(dir,...args){
    if(roots.has(dir)){
      attempts++
      throw Object.assign(new Error('temporary working directory in use'),{code:'EBUSY'})
    }
    return remove(dir,...args)
  })
  for(const copy of [busy,replaced,refilled,held]){
    assert.equal(copy.close(),false)
    assert.equal(copy.close(),false)
    assert.deepEqual(fs.readdirSync(copy.cwd),[])
  }
  assert.equal(attempts,4)
  fs.renameSync(replaced.cwd,replaced.cwd+'-detached')
  fs.mkdirSync(replaced.cwd)
  const added=write(refilled.cwd,'later.txt','keep')
  for(const copy of [busy,replaced,refilled])roots.delete(copy.cwd)
  for(let i=0;i<100;i++)t.mock.timers.tick(3600_000)
  lock.mock.restore()
  assert(!fs.existsSync(busy.cwd))
  assert(fs.existsSync(replaced.cwd)&&fs.existsSync(replaced.cwd+'-detached'))
  assert.equal(fs.readFileSync(added,'utf8'),'keep')
  assert(attempts>4&&attempts<100)
  assert(fs.existsSync(held.cwd))
  assert.equal(fs.readFileSync(path.join(project,'original.txt'),'utf8'),'control')
})
