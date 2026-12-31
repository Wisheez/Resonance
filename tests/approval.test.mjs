import test from 'node:test'
import {recordedWriter} from './recorded-writer.mjs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync,readFileSync,existsSync,unlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {Workspace,makePrompt} from '../workflow.mjs'

function fixture(t,advisor='agy',withGit=false){
  const parent=realpathSync.native(tmpdir())
  const base=mkdtempSync(path.join(parent,'approval-check-')),dir=path.join(base,'project')
  mkdirSync(dir)
  function write(name,value){writeFileSync(path.join(dir,name),value)}
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath='+(process.platform==='win32'?'NUL':'/dev/null'),
    '-c','core.autocrlf=false','-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],
    {cwd:dir,env:{...process.env,GIT_ALLOW_PROTOCOL:'',GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'},windowsHide:true,encoding:'utf8'})
  write('input.txt','source')
  write('old.txt','test-only fixture')
  if(withGit){
    git('init','-q','-b','main')
    git('add','--','input.txt','old.txt')
    git('commit','-q','--no-gpg-sign','-m','test baseline')
  }
  const calls=[],events=[]
  const desk=new Workspace(':memory:',msg=>events.push(structuredClone(msg)),{
    executeWriter:recordedWriter,
    detect:()=>({[advisor]:'mock',codex:'mock'}),
    runAgent:async args=>{
      calls.push(args)
      if(args.phase==='execute'){
        assert.equal(args.agent,'codex')
        await x.execute(args)
      }
      if(args.phase==='review'){
        assert.equal(args.agent,advisor)
        for(const file of x.reads)args.onEvent({kind:'activity',text:'阅读文件完成',readPath:file,evidence:true})
      }
      return args.phase+' reply'
    }
  })
  t.after(()=>{
    desk.close()
    const real=realpathSync.native(base)
    assert.equal(path.dirname(real),parent)
    assert.match(path.basename(real),/^approval-check-[\w-]+$/)
    rmSync(real,{recursive:true,force:true})
  })
  const current=()=>desk.read(desk.list()[0].id)
  const send=async(type,data={})=>{
    const target=type==='create'?{path:dir,text:'审查合成资料',advisor}:current()
    await desk.handle({id:target.id,rev:target.rev,path:dir,text:type==='create'?target.text:'',advisor,type,...data})
    return events.at(-1)
  }
  const x={desk,calls,write,git,dir,events,current,send,
    reads:['output.txt'],execute:()=>write('output.txt','done'),
    writes:()=>calls.filter(c=>c.phase==='execute').length,
    approve:(type='execute')=>send(type,{confirmed:true})}
  return x
}

test('a new branch or HEAD invalidates the pending plan, even if contents are identical',async t=>{
  const x=fixture(t,'agy',true)
  await x.send('create')
  x.git('switch','-q','-c','another')
  const prior=x.current()
  assert.match((await x.approve()).message,/分支.*再讨论一轮/)
  assert.deepEqual(x.current(),prior)
  assert.equal(x.writes(),0)
  assert.equal(existsSync(path.join(x.dir,'output.txt')),false)
  await x.send('discuss')
  x.git('commit','--allow-empty','--no-gpg-sign','-q','-m','changed revision')
  assert.match((await x.approve()).message,/提交/)
  assert.equal(x.writes(),0)
  await x.send('discuss')
  await x.approve()
  assert.equal(x.current().state,'reviewed')
  assert.equal(x.writes(),1)
  x.git('switch','-q','main')
  await x.send('review')
  assert.match((await x.approve()).message,/分支/)
  assert.equal(x.writes(),1)
})
test('same-branch changes to dirty, tracked and assume-unchanged files invalidate approval',async t=>{
  const x=fixture(t,'claude',true)
  await x.send('create')
  x.write('input.txt','one uncommitted change')
  assert.match((await x.approve()).message,/项目文件/)
  await x.send('discuss')
  x.write('input.txt','a second longer uncommitted change')
  assert.match((await x.approve()).message,/项目文件/)
  x.git('update-index','--assume-unchanged','--','old.txt')
  await x.send('discuss')
  x.write('old.txt','masked change')
  assert.match((await x.approve()).message,/项目文件/)
  assert.equal(x.writes(),0)
})
test('non-Git edits, missing old approval baselines and unavailable scans require a new discussion',async t=>{
  const x=fixture(t)
  await x.send('create')
  x.write('input.txt','changed while waiting')
  assert.match((await x.approve()).message,/再讨论一轮/)
  const legacy=x.current()
  delete legacy.approval
  x.desk.persist(legacy)
  assert.match((await x.approve()).message,/基线.*再讨论一轮/)
  await x.send('discuss')
  const scan=x.desk.api.snapshot
  x.desk.api.snapshot=async()=>({kind:'unavailable'})
  assert.match((await x.approve()).message,/无法完整核对/)
  assert.equal(x.writes(),0)
  x.desk.api.snapshot=scan
  await x.send('discuss')
  await x.approve()
  assert.equal(x.current().state,'reviewed')
})
for(const advisor of ['agy','claude']){
  test(advisor+' · reapprove a known partial write, reject later drift, and verify all surviving outputs on rereview',async t=>{
    const x=fixture(t,advisor)
    await x.send('create')
    x.execute=()=>{
      x.write('partial.txt','known partial output')
      throw Error('interrupted')
    }
    await x.approve()
    assert.equal(x.current().state,'failed')
    assert.match((await x.send('retry')).message,/重新批准/)
    x.execute=()=>{
      x.write('output.txt','second file')
      unlinkSync(path.join(x.dir,'old.txt'))
    }
    x.reads=['input.txt']
    await x.approve('retry')
    assert.equal(x.writes(),2)
    assert.equal(x.current().state,'reviewed')
    const warning=x.current().entries.at(-1)
    assert.equal(warning.kind,'warning')
    assert.match(warning.text,/partial\.txt/)
    assert.match(warning.text,/output\.txt/)
    assert.doesNotMatch(warning.text,/old\.txt/)
    x.reads=['partial.txt','output.txt']
    await x.send('review')
    const refreshed=x.current()
    assert.equal(refreshed.entries.at(-1).kind,'answer')
    assert.equal(refreshed.entries.findLast(e=>e.step?.phase==='review').step.evidence,true)
    x.write('output.txt','changed by someone else')
    assert.match((await x.approve()).message,/项目文件/)
    assert.equal(x.writes(),2)
    assert.equal(readFileSync(path.join(x.dir,'output.txt'),'utf8'),'changed by someone else')
    await x.send('discuss')
    x.execute=()=>{x.write('third.txt','draft');throw Error('failed')}
    await x.approve()
    x.write('third.txt','modified outside the task')
    assert.match((await x.approve('retry')).message,/项目文件/)
    assert.equal(x.writes(),3)
  })
}
test('96 file names reach review in full, path-only search works, and over-budget lists report their omissions',async t=>{
  const x=fixture(t)
  const files=Array.from({length:96},(_,i)=>'chapter-'+String(i+1).padStart(3,'0')+'-report.txt')
  x.execute=()=>{for(const file of files)x.write(file,'sample')}
  await x.send('create')
  await x.approve()
  const prompt=x.calls.at(-1).prompt
  for(const file of files)assert.ok(prompt.includes(file),file)
  const task=x.current()
  assert.deepEqual((await x.send('search',{text:'CHAPTER-048-REPORT'})).ids,[task.id])
  const row=task.entries.find(e=>e.kind==='files')
  row.files=files.map(name=>'folder/'.repeat(30)+name)
  row.omitted=10
  const long=makePrompt(task,'review')
  assert.match(long,/个路径未列出/)
  assert.ok(long.length<22000)
  for(const line of long.split('\n').filter(s=>s.startsWith('请直接读取 '))){
    const value=JSON.parse(line.slice('请直接读取 '.length))
    assert.ok(row.files.includes(value))
  }
})
