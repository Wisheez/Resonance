import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {execFileSync} from 'node:child_process'
import {FileStore,allowedPath,textPath,projectIdentity,fileLimit,batchLimit,changeLimit} from '../file-store.mjs'

function setup(t){
  const parent=fs.realpathSync.native(os.tmpdir())
  const base=fs.mkdtempSync(path.join(parent,'rs-file-store-'))
  const cwd=path.join(base,'工作区'),location=path.join(base,'sample.sqlite')
  fs.mkdirSync(cwd)
  const store=new FileStore(location)
  t.after(()=>{
    store.close()
    const actual=fs.realpathSync.native(base)
    assert.equal(path.dirname(actual),parent)
    assert.match(path.basename(actual),/^rs-file-store-[\w-]+$/)
    fs.rmSync(actual,{recursive:true,force:true})
  })
  const file=name=>path.join(cwd,name)
  const write=(name,data)=>fs.writeFileSync(file(name),data)
  return {base,cwd,file,location,store,write}
}
const b=s=>Buffer.from(s)
const add=(rel,after=b('sample'))=>({rel,before:null,after})

test('workspace policy rejects ambiguous names, links and secrets, without a database on read',t=>{
  const {store,base,cwd,file,write,location}=setup(t)
  assert.equal(textPath('scripts/示例.py'),true)
  assert.equal(textPath('image.png'),false)
  assert.equal(allowedPath('folder',true),true)
  assert.equal(allowedPath('',true),true)
  for(const rel of ['','/escape.md','../escape.md','a/./f.txt','X:/file.md','a\\b.txt','a:/ads.md','a . /file.md',
    'COM1.txt','com¹.txt','AUX.py','notes.txt.','note.md ','..//a.csv','folder/.env.txt','AGENTS.md','token.csv','key.pem',
    '.git/HEAD.md','.codex/settings.json','credentials/my.py','dir /file.md','dir./f.txt','node_modules/file.js','program.exe']){
    assert.equal(allowedPath(rel),false,rel)
    assert.throws(()=>store.read(cwd,rel))
  }
  write('note.md','note')
  write('private-key.csv','hidden')
  write('oops.txt','password=synthetic-value')
  write('bad.txt',Buffer.from([255,254,0]))
  write('figure.png',Buffer.from([255,254,0]))
  fs.mkdirSync(file('folder'))
  fs.linkSync(file('bad.txt'),file('alias.txt'))
  fs.symlinkSync(base,file('link'),process.platform==='win32'?'junction':'dir')
  if(process.platform==='win32'){
    write('hidden.md','test')
    execFileSync(path.join(process.env.SystemRoot,'System32','attrib.exe'),['+H',file('hidden.md')],{windowsHide:true})
    assert.throws(()=>store.read(cwd,'hidden.md'))
    assert.throws(()=>store.commit(cwd,[{rel:'hidden.md',before:b('test'),after:b('changed')}]))
  }
  const view=store.list(cwd)
  assert.deepEqual(view.rows.map(r=>r.name),['folder','figure.png','note.md','oops.txt'])
  assert.ok(view.excluded>=4)
  assert.throws(()=>store.list(cwd,'link'))
  assert.throws(()=>store.read(cwd,'link/outside.txt'))
  assert.throws(()=>store.read(cwd,'alias.txt'))
  assert.throws(()=>store.read(cwd,'oops.txt'))
  assert.throws(()=>store.commit(cwd,[add('out.md',b('api_key=not-a-real-key'))]))
  assert.deepEqual(store.readMany(cwd,['note.md','folder/missing.txt','unknown/deep.txt']),[b('note'),null,null])
  assert.deepEqual(store.history(cwd),[])
  assert.equal(fs.existsSync(location+'.files.sqlite'),false)
  assert.throws(()=>projectIdentity(file('link')))
  assert.throws(()=>projectIdentity(path.parse(cwd).root))
})

test('mixed writes protect original BOM, CRLF, zero-byte and opaque files through restart, undo and redo',t=>{
  const {store,cwd,location,file,write}=setup(t)
  const source=b('\ufeff甲\r\n乙\r\n'),binary=Buffer.from([0,255,89,45])
  write('old.md',source);write('paper.pdf',binary);write('empty.txt','')
  const pack=[{rel:'old.md',before:source,after:b('新的内容')},
    {rel:'paper.pdf',before:binary,after:null},add('归档/材料.pdf',binary),
    {rel:'empty.txt',before:b(''),after:null},add('src/a.py',b('print("one")\n'))]
  const rec=store.commit(cwd,pack,{label:'修改与重命名',taskId:'task1'})
  assert.equal(rec.files.length,5)
  assert.equal(rec.undone,false)
  assert.equal(rec.taskId,'task1')
  assert.ok(!fs.existsSync(file('paper.pdf')))
  assert.equal(fs.readFileSync(file('old.md'),'utf8'),'新的内容')
  assert.deepEqual(fs.readFileSync(file('归档/材料.pdf')),binary)
  assert(!JSON.stringify(rec).includes('新的内容'))
  store.close()
  const reopened=new FileStore(location)
  try{
    assert.deepEqual(reopened.history(cwd)[0],rec)
    const preview=reopened.undoChanges(cwd,rec.id)
    assert.deepEqual(preview.map(c=>c.after),pack.map(c=>c.before))
    write('src/keep.txt','unrelated')
    const reverse=reopened.undo(cwd,rec.id,preview)
    assert.ok(reopened.history(cwd)[1].undone)
    assert.throws(()=>reopened.undo(cwd,rec.id))
    assert.deepEqual(fs.readFileSync(file('old.md')),source)
    assert.deepEqual(fs.readFileSync(file('paper.pdf')),binary)
    assert.equal(fs.readFileSync(file('empty.txt')).length,0)
    assert.ok(!fs.existsSync(file('归档')))
    assert.equal(fs.readFileSync(file('src/keep.txt'),'utf8'),'unrelated')
    reopened.undo(cwd,reverse.id)
    assert.deepEqual(fs.readFileSync(file('归档/材料.pdf')),binary)
    assert.equal(fs.readFileSync(file('old.md'),'utf8'),'新的内容')
  }finally{reopened.close()}
})

test('digest conflicts and project replacement never overwrite newer data',t=>{
  const {store,cwd,file,write}=setup(t)
  write('keep.txt','old')
  const edit={rel:'keep.txt',before:b('old'),after:b('new')}
  assert.throws(()=>store.commit(cwd,[add('one.md'),add('keep.txt')]),/已变化/)
  assert.throws(()=>store.commit(cwd,[add('one.md'),{...edit,before:b('bad')}]),/已变化/)
  assert.equal(fs.existsSync(file('one.md')),false)
  assert.throws(()=>store.commit(cwd,[add('one.md'),add('one.md')]))
  if(process.platform==='win32')assert.throws(()=>store.commit(cwd,[add('one.md'),add('ONE.md')]))
  assert.throws(()=>store.commit(cwd,[add('one.md'),add('one.md/note.md')]))
  const record=store.commit(cwd,[edit,add('one.md')])
  write('keep.txt','NEW')
  assert.throws(()=>store.undoChanges(cwd,record.id),/已变化/)
  assert.throws(()=>store.undo(cwd,record.id),/已变化/)
  assert.equal(fs.readFileSync(file('keep.txt'),'utf8'),'NEW')
  assert.ok(fs.existsSync(file('one.md')))
  const old=projectIdentity(cwd)
  fs.renameSync(cwd,cwd+'-old')
  fs.mkdirSync(cwd)
  write('keep.txt','new')
  assert.notEqual(projectIdentity(cwd),old)
  assert.deepEqual(store.history(cwd),[])
  assert.throws(()=>store.undo(cwd,record.id))
})

test('partial I/O failure restores earlier changes and preserves a competing file',t=>{
  const {store,cwd,file,write}=setup(t)
  write('earlier.txt','value')
  const old=fs.linkSync
  let injected=false
  t.mock.method(fs,'linkSync',(from,to)=>{
    if(!injected&&to===file('late.txt')){
      injected=true
      write('late.txt','other')
    }
    return old(from,to)
  })
  assert.throws(()=>store.commit(cwd,[{rel:'earlier.txt',before:b('value'),after:b('new')},add('late.txt')]))
  assert.equal(injected,true)
  assert.equal(fs.readFileSync(file('earlier.txt'),'utf8'),'value')
  assert.equal(fs.readFileSync(file('late.txt'),'utf8'),'other')
  assert.deepEqual(fs.readdirSync(cwd).sort(),['earlier.txt','late.txt'])
})

test('backup outside the project and size limits fail before mutation',t=>{
  const {store,cwd,file}=setup(t)
  const nested=new FileStore(file('nested.sqlite'))
  assert.throws(()=>nested.commit(cwd,[add('item.txt')]),/备份库/)
  const large=Buffer.alloc(fileLimit+1)
  assert.throws(()=>store.commit(cwd,[add('large.pdf',large)]),/8 MiB/)
  const exact=large.subarray(0,fileLimit)
  assert.throws(()=>store.commit(cwd,Array.from({length:1+batchLimit/fileLimit},(_,i)=>add(i+'.pdf',exact))),/32 MiB/)
  assert.throws(()=>store.commit(cwd,Array.from({length:changeLimit+1},(_,i)=>add(i+'.txt'))))
  assert.deepEqual(fs.readdirSync(cwd),[])
})

test('recovery after interruption is limited to the previewed set, and valid undo itself is reversible',t=>{
  const {store,cwd,file,write}=setup(t)
  const record=store.commit(cwd,[add('one.md'),add('two.md')])
  // Simulate loss of the host between writes using a disposable history.
  store.db.prepare("UPDATE edits SET state='pending' WHERE id=?").run(record.id)
  fs.unlinkSync(file('two.md'))
  const preview=store.undoChanges(cwd,record.id)
  assert.deepEqual(preview.map(c=>c.rel),['one.md'])
  write('two.md','sample')
  assert.throws(()=>store.undo(cwd,record.id,preview),/重新预览/)
  assert.equal(store.history(cwd).length,1)
  const both=store.undoChanges(cwd,record.id)
  assert.equal(both.length,2)
  const reverted=store.undo(cwd,record.id,both)
  assert.deepEqual(fs.readdirSync(cwd),[])
  store.undo(cwd,reverted.id,store.undoChanges(cwd,reverted.id))
  assert.equal(fs.readFileSync(file('two.md'),'utf8'),'sample')
})

test('a damaged backup, newly occupied deleted path or linked replacement cannot be restored over',t=>{
  const {store,cwd,file,write}=setup(t)
  write('draft.txt','original')
  const rec=store.commit(cwd,[{rel:'draft.txt',before:b('original'),after:null}])
  const preview=store.undoChanges(cwd,rec.id)
  write('draft.txt','new data')
  assert.throws(()=>store.undo(cwd,rec.id,preview),/已变化/)
  assert.equal(fs.readFileSync(file('draft.txt'),'utf8'),'new data')
  fs.unlinkSync(file('draft.txt'))
  store.db.prepare('UPDATE originals SET data=? WHERE edit=?').run(b('wrong'),rec.id)
  assert.throws(()=>store.undoChanges(cwd,rec.id),/校验/)
  assert.equal(fs.existsSync(file('draft.txt')),false)
  const created=store.commit(cwd,[add('new.md')])
  fs.linkSync(file('new.md'),file('other.md'))
  assert.throws(()=>store.undo(cwd,created.id))
  assert.equal(fs.readFileSync(file('other.md'),'utf8'),'sample')
})

test('without filesystem hard links, a replacement either preserves the old path or completes and can be undone',t=>{
  const {store,cwd,file,write}=setup(t)
  write('old.txt','original')
  t.mock.method(fs,'linkSync',()=>{throw Object.assign(Error('unsupported'),{code:'ENOTSUP'})})
  const change={rel:'old.txt',before:b('original'),after:b('new')}
  const receipt=store.commit(cwd,[change,add('created.txt')])
  assert.equal(fs.readFileSync(file('old.txt'),'utf8'),'new')
  assert.equal(fs.readFileSync(file('created.txt'),'utf8'),'sample')
  store.undo(cwd,receipt.id)
  assert.equal(fs.readFileSync(file('old.txt'),'utf8'),'original')
  assert.deepEqual(fs.readdirSync(cwd),['old.txt'])
  t.mock.method(fs,'renameSync',()=>{throw Object.assign(Error('locked'),{code:'EPERM'})})
  assert.throws(()=>store.commit(cwd,[change]))
  assert.equal(fs.readFileSync(file('old.txt'),'utf8'),'original')
  assert.deepEqual(fs.readdirSync(cwd),['old.txt'])
})

test('versioned edits require the same project version even when bytes match, including after database upgrade',t=>{
  const {store,cwd,file,location}=setup(t)
  const db=new DatabaseSync(location+'.files.sqlite')
  db.exec('CREATE TABLE edits(id TEXT PRIMARY KEY, project TEXT NOT NULL, created INTEGER NOT NULL, label TEXT NOT NULL, taskId TEXT, files TEXT NOT NULL, dirs TEXT NOT NULL, state TEXT NOT NULL, undoneBy TEXT)')
  db.close()
  const receipt=store.commit(cwd,[add('branch.txt')],{versionKey:'main'})
  assert.equal(receipt.versionKey,'main')
  store.close()
  assert.equal(store.history(cwd)[0].versionKey,'main')
  assert.throws(()=>store.undoChanges(cwd,receipt.id))
  assert.throws(()=>store.undoChanges(cwd,receipt.id,'other'))
  const changed=store.undoChanges(cwd,receipt.id,'main')
  assert.throws(()=>store.undo(cwd,receipt.id,changed,'other'))
  assert.equal(fs.readFileSync(file('branch.txt'),'utf8'),'sample')
  const reverse=store.undo(cwd,receipt.id,changed,'main')
  assert.equal(reverse.versionKey,'main')
  assert.throws(()=>store.undoChanges(cwd,reverse.id,'other'))
  assert.ok(!fs.existsSync(file('branch.txt')))
})

test('a confirmed preview is single-use across restart and undo, but an entirely rolled-back one may retry',t=>{
  const {store,base,cwd,write}=setup(t)
  const options={previewId:'reviewed-selection-1'}
  assert.equal(store.byPreview(cwd,options.previewId),null)
  const receipt=store.commit(cwd,[add('item.md')],options)
  store.close()
  assert.deepEqual(store.byPreview(cwd,options.previewId),receipt)
  const other=path.join(base,'other')
  fs.mkdirSync(other)
  assert.equal(store.byPreview(other,options.previewId),null)
  store.undo(cwd,receipt.id)
  assert.throws(()=>store.commit(cwd,[add('item.md')],options),/不能重复/)
  assert.equal(store.byPreview(cwd,options.previewId).undone,true)
  write('item.md','sample')
  const change={rel:'item.md',before:b('sample'),after:b('next')}
  const denial=t.mock.method(fs,'renameSync',()=>{throw Error('locked')})
  const next={previewId:'reviewed-selection-2'}
  assert.throws(()=>store.commit(cwd,[change],next))
  assert.equal(store.byPreview(cwd,next.previewId),null)
  denial.mock.restore()
  const fresh=store.commit(cwd,[change],next)
  assert.equal(store.byPreview(cwd,next.previewId).id,fresh.id)
})
