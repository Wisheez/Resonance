import {test} from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {existsSync,writeFileSync,readFileSync,mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {Workspace} from '../workflow.mjs'

function fixture(t){
  const parent=realpathSync.native(tmpdir())
  const dir=mkdtempSync(path.join(parent,'rs-files-')),root=path.join(dir,'项目 甲'),other=path.join(dir,'项目乙')
  for(const d of [root,other])mkdirSync(d)
  const file=path.join(dir,'history.sqlite')
  const events=[],calls=[],state={}
  const read=rel=>readFileSync(path.join(root,rel),'utf8')
  let ws,row,serial=0
  const boot=()=>new Workspace(file,m=>{
    events.push(structuredClone(m))
    if(m.type==='task')row=structuredClone(m.task)
  },{
    detect:()=>({agy:'mock',codex:'mock',claude:'mock'}),
    inspectRepo:async()=>({git:false,branch:'',dirty:0}),
    runAgent:async a=>{
      calls.push(a)
      if(a.phase==='execute'){
        assert.notEqual(a.cwd,root)
        assert.equal(a.execution.root,a.cwd)
        assert.ok(!a.prompt.includes(root))
        await state.write(a)
      }else{
        assert.equal(a.cwd,root)
        if(a.phase==='review')a.onEvent({kind:'activity',text:'已核对',readPath:'report.md',evidence:true})
      }
      return '模拟'+a.phase
    }
  })
  ws=boot()
  t.after(()=>{
    ws.close()
    const actual=realpathSync.native(dir)
    assert.equal(path.dirname(actual),parent)
    assert.match(path.basename(actual),/^rs-files-[\w-]+$/)
    rmSync(actual,{recursive:true})
  })
  const send=async (type,extra={})=>{
    const i=events.length
    await ws.handle({type,id:row?.id,rev:row?.rev,...extra})
    return events.slice(i)
  }
  const ask=async (action,data={},error=false)=>{
    const request='ws-'+(++serial)
    const reply=(await send('workspace',{path:root,action,request,...data})).find(e=>e.request===request)
    assert.ok(reply,action)
    assert.equal(reply.type,error?'error':'workspace',reply.message)
    return reply
  }
  return Object.assign(state,{dir,root,other,read,calls,events,ask,send,
    row:()=>row,workspace:()=>ws,restart:async()=>{ws.close();ws=boot();await send('ready')},
    start:async()=>{
      await send('create',{path:root,text:'整理报告，目录 '+root,taskTeam:{planner:'agy',executor:'codex',reviewers:['claude'],consultants:[]}})
      assert.equal(row.state,'planned')
      await send('execute',{confirmed:true})
    }})
}

test('manual file edits require fresh previews, preserve CRLF and BOM, and undo survives restart',async t=>{
  const x=fixture(t),rel='report.md'
  writeFileSync(path.join(x.root,rel),'\uFEFF旧行\r\n下一行\r\n')
  const {file}=await x.ask('read',{rel})
  assert.equal(file.text,'旧行\r\n下一行\r\n')
  const {preview}=await x.ask('prepare',{op:'edit',rel,hash:file.hash,text:'替换\n下一行\n'})
  assert.deepEqual(preview.rows.map(r=>r.kind),['edit'])
  assert.ok(!JSON.stringify(preview).includes('旧行'))
  const payload={id:preview.id,selected:[rel],confirmed:true}
  await x.ask('apply',{...payload,confirmed:'true'},true)
  await x.ask('apply',{...payload,path:x.other},true)
  await x.ask('apply',{...payload,selected:['other.md']},true)
  assert.equal(x.read(rel),'\uFEFF旧行\r\n下一行\r\n')
  const diff=await x.ask('diff',{id:preview.id,rel})
  assert.equal(diff.after.text,'替换\r\n下一行\r\n')
  const applied=await x.ask('apply',payload)
  assert.equal(x.read(rel),'\uFEFF替换\r\n下一行\r\n')
  await x.ask('apply',payload,true)
  await x.restart()
  const {history}=await x.ask('history')
  assert.equal(history[0].id,applied.backupId)
  assert.equal((await x.ask('history',{path:x.other})).history.length,0)
  const undo=await x.ask('prepare',{op:'undo',backupId:history[0].id})
  await x.ask('apply',{id:undo.preview.id,confirmed:true,selected:[rel]})
  assert.equal(x.read(rel),'\uFEFF旧行\r\n下一行\r\n')
  assert.equal(x.calls.length,0)
})

test('manual create, rename, delete, conflict protection and recovery are project scoped',async t=>{
  const x=fixture(t),rel='资料/new.md',to='资料/修改.md'
  const run=async (op,fields)=>{
    const {preview}=await x.ask('prepare',{op,...fields})
    const confirm={id:preview.id,selected:preview.rows.map(r=>r.rel),confirmed:true}
    if(op==='rename')await x.ask('apply',{...confirm,selected:[rel]},true)
    return x.ask('apply',confirm)
  }
  await run('create',{rel,text:'内容'})
  await x.ask('prepare',{op:'create',rel,text:'覆盖'},true)
  const {file}=await x.ask('read',{rel})
  await run('rename',{rel,to,hash:file.hash})
  assert.equal(x.read(to),'内容')
  assert(!existsSync(path.join(x.root,rel)))
  const {preview}=await x.ask('prepare',{rel:to,op:'edit',hash:file.hash,text:'草稿'})
  writeFileSync(path.join(x.root,to),'外部修改')
  await x.ask('apply',{id:preview.id,selected:[to],confirmed:true},true)
  await x.ask('prepare',{op:'delete',rel:to,hash:file.hash},true)
  const deletion=await run('delete',{rel:to,hash:(await x.ask('read',{rel:to})).file.hash})
  assert(!existsSync(path.join(x.root,to)))
  await run('undo',{backupId:deletion.backupId})
  assert.equal(x.read(to),'外部修改')
})

test('staged AI edits survive reload, apply only selected files, then review the original once',async t=>{
  const x=fixture(t)
  for(const rel of ['report.md','keep.txt'])writeFileSync(path.join(x.root,rel),'初始')
  x.write=async a=>{
    assert.equal(readFileSync(path.join(a.cwd,'report.md'),'utf8'),'初始')
    writeFileSync(path.join(a.cwd,'report.md'),'草稿甲')
    writeFileSync(path.join(a.cwd,'keep.txt'),'不要应用')
    assert.equal(x.read('report.md'),'初始')
  }
  await x.start()
  assert.equal(x.row().state,'preview')
  assert.equal(x.read('report.md'),'初始')
  assert(!existsSync(x.calls.at(-1).cwd))
  assert.equal(x.calls.length,3)
  const draft=x.row().preview
  assert.equal(draft.rows.length,2)
  assert.ok(!JSON.stringify(x.events).includes('不要应用'))
  await x.restart()
  assert.equal(x.row().preview.id,draft.id)
  const job={id:draft.id,taskId:x.row().id,rev:x.row().rev}
  const diff=await x.ask('diff',{...job,rel:'report.md'})
  assert.equal(diff.after.text,'草稿甲')
  const apply={...job,confirmed:true,selected:['report.md']}
  await x.ask('apply',{...apply,rev:0},true)
  await x.ask('apply',{...apply,selected:[]},true)
  await x.ask('apply',{...apply,selected:['report.md','report.md']},true)
  await x.ask('apply',{...apply,taskId:undefined},true)
  assert.equal(x.read('report.md'),'初始')
  const {backupId}=await x.ask('apply',apply)
  assert.equal(x.row().state,'reviewed')
  assert.equal(x.read('report.md'),'草稿甲')
  assert.equal(x.read('keep.txt'),'初始')
  assert.deepEqual(x.calls.map(c=>c.phase),['proposal','response','execute','review'])
  assert.ok(!x.calls.at(-1).prompt.includes('不要应用'))
  assert.deepEqual(x.row().entries.findLast(e=>e.kind==='files').files,['report.md'])
  await x.ask('apply',apply,true)
  const {preview}=await x.ask('prepare',{op:'undo',backupId})
  await x.ask('apply',{id:preview.id,confirmed:true,selected:['report.md']})
  assert.equal(x.read('report.md'),'初始')
  assert.equal(x.calls.length,4)
})

test('external edits invalidate pending writes; discarding never invokes a writer or reviewer',async t=>{
  const x=fixture(t)
  x.write=async a=>writeFileSync(path.join(a.cwd,'report.md'),'候选')
  await x.start()
  assert.equal(x.row().state,'preview')
  const job={id:x.row().preview.id,taskId:x.row().id,rev:x.row().rev}
  writeFileSync(path.join(x.root,'external.txt'),'冲突')
  await x.ask('apply',{...job,selected:['report.md'],confirmed:true},true)
  assert(!existsSync(path.join(x.root,'report.md')))
  await x.ask('discard',{...job,confirmed:false},true)
  await x.ask('discard',{...job,confirmed:true})
  assert.equal(x.row().state,'planned')
  await x.ask('diff',{...job,rel:'report.md'},true)
  assert.equal(x.calls.length,3)
})

test('a stopped real copy discards partial candidate edits and grants no write to the original',async t=>{
  const x=fixture(t)
  const started=Promise.withResolvers()
  writeFileSync(path.join(x.root,'report.md'),'original')
  x.write=async a=>{
    writeFileSync(path.join(a.cwd,'report.md'),'incomplete')
    started.resolve(a.cwd)
    await new Promise((_,reject)=>a.signal.addEventListener('abort',()=>reject(a.signal.reason),{once:true}))
  }
  const job=x.start()
  const copy=await started.promise
  assert.notEqual(copy,x.root)
  await x.ask('prepare',{op:'create',rel:'extra.txt',text:'no'},true)
  await x.send('stop')
  await job
  assert(!existsSync(copy))
  assert.equal(x.read('report.md'),'original')
  assert.equal(x.row().state,'stopped')
  assert.equal(x.row().retry,'execute')
  assert.equal(x.row().preview,undefined)
  assert.equal((await x.ask('history')).history.length,0)
  await x.send('retry')
  assert.equal(x.calls.length,3)
})

test('a task journal interruption cannot reapply a committed preview or falsely discard it',async t=>{
  const x=fixture(t)
  x.write=async a=>writeFileSync(path.join(a.cwd,'report.md'),'confirmed')
  await x.start()
  const job={id:x.row().preview.id,taskId:x.row().id,rev:x.row().rev,confirmed:true,selected:['report.md']}
  x.workspace().files.finish=()=>{throw Error('simulated interruption')}
  const e=await x.ask('apply',job,true)
  assert.match(e.message,/已写入/)
  assert.equal(x.read('report.md'),'confirmed')
  await x.restart()
  assert.equal(x.row().reviewInvalid,true)
  assert.equal(x.row().state,'failed')
  assert.equal(x.row().preview,undefined)
  await x.ask('apply',job,true)
  await x.ask('discard',job,true)
  assert.equal((await x.ask('history')).history.length,1)
  assert.equal(x.calls.length,3)
  assert.equal(x.read('report.md'),'confirmed')
})

test('a modified pending blob cannot silently replace reviewed bytes',async t=>{
  const x=fixture(t)
  x.write=async a=>writeFileSync(path.join(a.cwd,'report.md'),'before')
  await x.start()
  const job={id:x.row().preview.id,taskId:x.row().id,rev:x.row().rev}
  x.workspace().db.prepare('UPDATE pending_files SET proposed=?').run(Buffer.from('after'))
  await x.ask('diff',{...job,rel:'report.md'},true)
  await x.ask('apply',{...job,confirmed:true,selected:['report.md']},true)
  assert(!existsSync(path.join(x.root,'report.md')))
  await x.ask('discard',{...job,confirmed:true})
})

test('backup undo is pinned to the project revision even when file bytes match',async t=>{
  const x=fixture(t),rel='branch.md'
  let branch='main'
  Object.assign(x.workspace().api,{
    inspectRepo:async()=>({git:true,dirty:0,branch,root:x.root}),
    snapshot:async()=>({kind:'git',branch,revision:'abcdef'})
  })
  const plan=await x.ask('prepare',{op:'create',rel,text:'original branch'})
  const {backupId}=await x.ask('apply',{id:plan.preview.id,selected:[rel],confirmed:true})
  branch='other'
  await x.ask('prepare',{op:'undo',backupId},true)
  branch='main'
  const rollback=await x.ask('prepare',{op:'undo',backupId})
  branch='other'
  await x.ask('apply',{id:rollback.preview.id,selected:[rel],confirmed:true},true)
  assert.equal(x.read(rel),'original branch')
})
