import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {ParallelFiles} from '../parallel-files.mjs'
import {fileLimit,changeLimit} from '../file-store.mjs'

const task=randomUUID(),other=randomUUID(),jobs=['codex','agy','claude']
const bytes=s=>typeof s==='string'?Buffer.from(s):s
const edit=(rel,after,before=null)=>({rel,before:bytes(before),after:bytes(after)})
function open(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  return {db,files:new ParallelFiles(db)}
}

test('parallel candidates are lazy, task scoped, durable and replaceable per job',t=>{
  const temp=realpathSync.native(tmpdir())
  const base=mkdtempSync(path.join(temp,'rs-parallel-files-'))
  const file=path.join(base,'history.sqlite')
  let db=new DatabaseSync(file),files=new ParallelFiles(db)
  t.after(()=>{
    db.close()
    const actual=realpathSync.native(base)
    assert.equal(path.dirname(actual),temp)
    assert.match(path.basename(actual),/^rs-parallel-files-[a-z0-9]+$/i)
    rmSync(actual,{recursive:true,force:true})
  })
  assert.deepEqual(files.summary(task,jobs),{rows:[],conflicts:[]})
  files.clear(task)
  assert.equal(db.prepare('SELECT count(*) AS n FROM sqlite_master').get().n,0)
  const row=edit('甲/notes.md','CANDIDATE','BEFORE')
  assert.equal(files.save(task,'codex',[row]),1)
  files.save(other,'codex',[edit(row.rel,'OTHER')])
  files.save(task,'agy',[edit('old.csv',null,'1,2,3')])
  files.save(task,'claude',[])
  db.close()
  db=new DatabaseSync(file)
  files=new ParallelFiles(db)
  const plan=files.summary(task,jobs)
  assert.equal(plan.rows.length,2)
  assert.equal(plan.conflicts.length,0)
  assert.doesNotMatch(JSON.stringify(plan),/CANDIDATE|BEFORE|OTHER|1,2,3/)
  assert.deepEqual(files.merge(task,['codex']).changes,[row])
  assert.deepEqual(files.merge(other,jobs).changes,[edit(row.rel,'OTHER')])
  assert.throws(()=>files.diff(task,'agy',row.rel))
  files.save(task,'agy',[edit('new.csv','7,8')])
  assert.throws(()=>files.diff(task,'agy','old.csv'))
  files.clear(task,'agy')
  assert.deepEqual(files.merge(task,jobs).changes,[row])
  files.clear(task)
  assert.deepEqual(files.merge(task,jobs),{changes:[],owners:{}})
  assert.equal(files.diff(other,'codex',row.rel).after.text,'OTHER')
})

test('identical edits coalesce, zero-byte files remain distinct from deletions and explicit resolution records all winning authors',t=>{
  const {files}=open(t)
  const rel='report.md',empty='zero.txt'
  for(const id of jobs.slice(0,2))files.save(task,id,[edit(rel,'新版本','旧版'),edit(empty,'','abc')])
  const plan=files.summary(task,jobs)
  assert.equal(plan.rows.length,2)
  assert.ok(plan.rows.every(row=>row.kind==='edit'&&row.jobIds.length===2))
  assert.deepEqual(files.merge(task,jobs).owners[rel],jobs.slice(0,2))
  files.save(task,'claude',[edit(rel,'不同版本','旧版'),edit(empty,null,'abc')])
  const {rows,conflicts}=files.summary(task,jobs)
  assert.equal(rows.length,0)
  assert.equal(conflicts.length,2)
  assert.doesNotMatch(JSON.stringify(conflicts),/旧版|新版本|不同版本/)
  const options=conflicts.find(c=>c.rel===empty).options
  assert.equal(options.find(c=>c.jobId==='claude').kind,'delete')
  assert.equal(options.find(c=>c.jobId==='agy').afterSize,0)
  assert.equal(files.diff(task,'codex',empty).after.text,'')
  assert.equal(files.diff(task,'claude',empty).after,null)
  for(const choices of [undefined,{},null,[],{[empty]:'agy'}, {[rel]:'bad',[empty]:null},
    {[rel]:'codex',[empty]:false},{[rel]:null,[empty]:null,extra:null},JSON.parse('{"__proto__":null}')]){
    assert.throws(()=>files.merge(task,jobs,choices))
  }
  const chosen=files.merge(task,jobs,{[rel]:'agy',[empty]:'claude'})
  assert.deepEqual(chosen.owners[rel],['codex','agy'])
  assert.deepEqual(chosen.owners[empty],['claude'])
  assert.deepEqual(chosen.changes.find(r=>r.rel===empty),edit(empty,null,'abc'))
  assert.deepEqual(files.merge(task,jobs,{[rel]:null,[empty]:null}),{changes:[],owners:{}})
})

test('case aliases and nested file/directory collisions require a consistent selection',t=>{
  const {files}=open(t)
  files.save(task,'codex',[edit('A.md','A'),edit('Other/README.md','1')])
  files.save(task,'agy',[edit('a.MD/b.txt','B'),edit('other/readme.MD','2')])
  files.save(task,'claude',[edit('A.md/B.txt/c.txt','C')])
  const plan=files.summary(task,jobs)
  assert.equal(plan.rows.length,0)
  assert.equal(plan.conflicts.length,4)
  const root=plan.conflicts.find(c=>c.rel==='A.md')
  assert.deepEqual(new Set(root.related),new Set(['a.MD/b.txt','A.md/B.txt/c.txt']))
  const alias=plan.conflicts.find(c=>c.options.length===2)
  const choices=Object.fromEntries(plan.conflicts.map(c=>[c.rel,null]))
  choices[alias.rel]='agy'
  choices[root.rel]='codex'
  choices['A.md/B.txt/c.txt']='claude'
  assert.throws(()=>files.merge(task,jobs,choices))
  choices[root.rel]=null
  const result=files.merge(task,jobs,choices)
  assert.deepEqual(new Set(result.changes.map(c=>c.rel)),new Set(['other/readme.MD','A.md/B.txt/c.txt']))
  assert.equal(files.diff(task,'agy',alias.rel).after.text,'2')
  assert.throws(()=>files.merge(task,jobs,{...choices,[alias.rel]:'claude'}))
})

test('mismatched baselines and malformed, oversized, or sensitive changes fail closed',t=>{
  const {files}=open(t)
  const valid=edit('one.txt','new','original')
  files.save(task,'codex',[valid])
  files.save(task,'agy',[edit('ONE.txt','new','drift')])
  assert.throws(()=>files.merge(task,jobs))
  files.save(task,'agy',[edit('ONE.txt','new')])
  assert.throws(()=>files.summary(task,jobs))
  for(const invalid of [[edit('one.txt','abc','abc')],[edit('one.txt',null)],
    [edit('f.txt','1'),edit('F.txt','2')],[edit('F.txt','1'),edit('f.txt/x.csv','1')],
    [edit('invalid.txt',42)],[edit('../evil.txt','bad')],[edit('.env','KEY')],
    [edit('path.txt',Buffer.from([0xff]))],[edit('path.txt','password=do-not-store')],
    [edit('a.txt',Buffer.alloc(fileLimit+1))],Array(changeLimit+1).fill(valid)]){
    assert.throws(()=>files.save(task,'codex',invalid))
  }
  assert.deepEqual(files.merge(task,['codex']).changes,[valid])
  assert.throws(()=>files.save(task,'system',[valid]))
  assert.throws(()=>files.save('','codex',[valid]))
  assert.throws(()=>files.clear(task,null))
  assert.throws(()=>files.summary(task,['codex','codex']))
  assert.throws(()=>files.summary(task,['codex','api_unknown']))
})

test('binary diff exposes metadata only, and verified bytes survive a SQLite round trip',t=>{
  const {files,db}=open(t)
  const rel='notes.pdf',data=Buffer.from([0,127,255,2])
  files.save(task,'codex',[edit(rel,data)])
  const diff=files.diff(task,'codex',rel)
  assert.equal(diff.before,null)
  assert.equal(diff.after.text,null)
  assert.equal(diff.after.size,4)
  assert.match(diff.after.hash,/^[a-f0-9]{64}$/)
  assert.deepEqual(files.merge(task,jobs).changes,[edit(rel,data)])
  db.prepare('UPDATE parallel_files SET proposed=?').run(Buffer.from([1,2,3,4]))
  assert.throws(()=>files.merge(task,jobs))
  assert.throws(()=>files.diff(task,'codex',rel))
  db.exec('DELETE FROM parallel_files')
  assert.throws(()=>files.summary(task,jobs))
})

test('combined limits are checked before loading blobs and replacing a failed job preserves its last valid candidate',t=>{
  const {files}=open(t)
  files.save(task,'codex',Array.from({length:changeLimit},(_,i)=>edit('data/'+i+'.txt','1')))
  files.save(task,'claude',[edit('more.txt','2')])
  assert.throws(()=>files.merge(task,jobs),/范围/)
  assert.throws(()=>files.save(task,'claude',Array.from({length:5},(_,i)=>edit(i+'.pdf',Buffer.alloc(fileLimit)))),/范围/)
  assert.deepEqual(files.merge(task,['claude']).changes,[edit('more.txt','2')])
})

test('a storage failure, or outer task rollback, cannot partially replace or clear candidates',t=>{
  const {files,db}=open(t)
  const original=[edit('saved.csv','A,B')]
  files.save(task,'codex',original)
  db.exec("CREATE TRIGGER block_candidate BEFORE INSERT ON parallel_files WHEN NEW.rel='two.csv' BEGIN SELECT RAISE(ABORT,'fixture'); END")
  assert.throws(()=>files.save(task,'codex',[edit('one.csv','one'),edit('two.csv','two')]))
  assert.deepEqual(files.merge(task,jobs).changes,original)
  db.exec('BEGIN IMMEDIATE')
  files.clear(task,'codex')
  files.save(task,'agy',[edit('tmp.txt','later')])
  db.exec('ROLLBACK')
  assert.deepEqual(files.merge(task,jobs).changes,original)
})

test('a damaged duplicate cannot be credited as a co-author',t=>{
  const {files,db}=open(t)
  const entry=edit('shared.csv','A,B')
  for(const job of jobs)files.save(task,job,[entry])
  db.prepare('UPDATE parallel_files SET proposed=? WHERE job=?').run(Buffer.from('C,D'),'claude')
  assert.throws(()=>files.merge(task,jobs))
})
