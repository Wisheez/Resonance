// Candidate bytes stay in the local history database. This module never
// reads the project, writes files or dispatches an agent. Only merge() returns
// buffers, for the existing FileWorkspace.queue() and explicit writeback.
import {createHash} from 'node:crypto'
import {agentIds} from './modes.mjs'
import {allowedPath,textPath,fileLimit,batchLimit,changeLimit} from './file-store.mjs'
import {redact} from './adapters.mjs'

const invalid='并行任务的候选文件无效，请重新检查子任务。'
const damaged='候选文件缺失或校验失败，请重新执行相关子任务。'
const tooLarge='候选变更超出文件数量或容量限制，请重新分工并减小范围。'
const unresolved='请为每一项冲突选择有效版本或明确跳过。'
const check=(ok,message=invalid)=>{if(!ok)throw new Error(message)}
const hash=b=>b===null?null:createHash('sha256').update(b).digest('hex')
// Keep Windows collision semantics on every platform, including offline tests.
const key=rel=>rel.toLowerCase()
const order=(a,b)=>a.rel<b.rel?-1:a.rel>b.rel?1:0
const kind=r=>r.beforeHash===null?'create':r.afterHash===null?'delete':'edit'
const size=r=>(r.beforeSize??0)+(r.afterSize??0)
const validJob=job=>agentIds.includes(job)
function scope(task,jobs){
  check(typeof task==='string'&&/^[a-zA-Z0-9_:-]{1,128}$/.test(task))
  check(Array.isArray(jobs)&&jobs.length<=agentIds.length&&new Set(jobs).size===jobs.length&&Array.from(jobs).every(validJob))
}
function ancestors(rel,visit){
  for(let i=rel.indexOf('/');i!==-1;i=rel.indexOf('/',i+1))visit(rel.slice(0,i))
}
function checkPaths(rows){
  const keys=new Set()
  for(const r of rows){
    check(allowedPath(r.rel)&&!keys.has(key(r.rel)))
    keys.add(key(r.rel))
  }
  for(const rel of keys)ancestors(rel,p=>check(!keys.has(p),'不能同时保留文件及其下级路径，请跳过冲突的一方。'))
}
function manifest(task,job,rows){
  return hash(JSON.stringify([task,job,rows.map(r=>[r.rel,r.beforeHash,r.afterHash,r.beforeSize,r.afterSize])]))
}
function inspect(rel,b){
  if(b===null)return null
  check(Buffer.isBuffer(b)&&b.length<=fileLimit,tooLarge)
  if(textPath(rel)){
    let text
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(b)}catch{throw new Error(invalid)}
    check(!text.includes('\0')&&redact(text)===text)
  }
  return b.length
}
function info(rel,data){
  if(data===null)return null
  const text=data.length<=1024*1024&&textPath(rel)?new TextDecoder('utf-8',{fatal:true}).decode(data):null
  return {rel,text,size:data.length,hash:hash(data)}
}
function groupRows(candidates){
  const index=new Map()
  for(const r of candidates){
    const id=key(r.rel)
    if(!index.has(id))index.set(id,{rel:r.rel,options:[],related:[]})
    const group=index.get(id)
    if(group.options.length)check(group.options[0].beforeHash===r.beforeHash,
      '同一路径的原始文件版本不同，请核对工作区后重新执行。')
    group.options.push(r)
  }
  for(const [id,group] of index)ancestors(id,p=>{
    const parent=index.get(p)
    if(!parent)return
    group.related.push(parent.rel)
    parent.related.push(group.rel)
  })
  const simple=[],ambiguous=[]
  for(const group of [...index.values()].sort(order)){
    if(group.related.length||group.options.some(r=>r.afterHash!==group.options[0].afterHash))ambiguous.push(group)
    else simple.push(group)
  }
  return {simple,ambiguous}
}

export class ParallelFiles{
  constructor(db){this.db=db}

  // No schema changes when opening old histories, listing, or clearing an
  // unused task. Per-job replacement is atomic, including a zero-edit result.
  hasData(){
    const tables=this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('parallel_files','parallel_file_sets')").all()
    check(tables.length!==1,damaged)
    return tables.length===2
  }
  transaction(write){
    const db=this.db
    db.exec('PRAGMA secure_delete=ON; SAVEPOINT parallel_candidates')
    try{
      write()
      db.exec('RELEASE parallel_candidates')
    }catch(error){
      db.exec('ROLLBACK TO parallel_candidates; RELEASE parallel_candidates')
      throw error
    }
  }
  save(task,job,changes){
    scope(task,[job])
    check(Array.isArray(changes)&&changes.length<=changeLimit,tooLarge)
    let bytes=0
    const rows=changes.map(c=>{
      check(c&&allowedPath(c.rel))
      const {rel,before,after}=c
      const beforeSize=inspect(rel,before),afterSize=inspect(rel,after)
      bytes+=(beforeSize??0)+(afterSize??0)
      check(bytes<=batchLimit,tooLarge)
      const beforeHash=hash(before),afterHash=hash(after)
      check(beforeHash!==afterHash)
      return {rel,before,after,beforeHash,afterHash,beforeSize,afterSize}
    }).sort(order)
    checkPaths(rows)
    const db=this.db
    this.transaction(()=>{
      db.exec('CREATE TABLE IF NOT EXISTS parallel_file_sets(task TEXT NOT NULL,job TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(task,job));'+
        'CREATE TABLE IF NOT EXISTS parallel_files(task TEXT NOT NULL,job TEXT NOT NULL,rel TEXT NOT NULL,original BLOB,proposed BLOB,beforeHash TEXT,afterHash TEXT,PRIMARY KEY(task,job,rel))')
      db.prepare('DELETE FROM parallel_files WHERE task=? AND job=?').run(task,job)
      const insert=db.prepare('INSERT INTO parallel_files(task,job,rel,original,proposed,beforeHash,afterHash) VALUES (?,?,?,?,?,?,?)')
      for(const r of rows)insert.run(task,job,r.rel,r.before,r.after,r.beforeHash,r.afterHash)
      db.prepare('INSERT OR REPLACE INTO parallel_file_sets(task,job,digest) VALUES (?,?,?)').run(task,job,manifest(task,job,rows))
    })
    return rows.length
  }
  clear(task,job){
    scope(task,job===undefined?[]:[job])
    if(!this.hasData())return
    const args=job===undefined?[task]:[task,job]
    const clause=job===undefined?' WHERE task=?':' WHERE task=? AND job=?'
    this.transaction(()=>{
      this.db.prepare('DELETE FROM parallel_files'+clause).run(...args)
      this.db.prepare('DELETE FROM parallel_file_sets'+clause).run(...args)
    })
  }
  // Read and verify lightweight metadata first. Do not gather all three
  // candidate blobs in memory merely to show a list or check a size limit.
  metadata(task,jobs){
    scope(task,jobs)
    if(!this.hasData())return []
    const records=this.db.prepare('SELECT rel,beforeHash,afterHash,length(original) beforeSize,length(proposed) afterSize FROM parallel_files WHERE task=? AND job=? LIMIT ?')
    const stamp=this.db.prepare('SELECT digest FROM parallel_file_sets WHERE task=? AND job=?')
    return jobs.flatMap(job=>{
      const rows=records.all(task,job,changeLimit+1).sort(order)
      const set=stamp.get(task,job)
      if(!set&&!rows.length)return []
      check(rows.length<=changeLimit&&set?.digest===manifest(task,job,rows),damaged)
      checkPaths(rows)
      check(rows.every(r=>(r.beforeSize??0)<=fileLimit&&(r.afterSize??0)<=fileLimit)&&
        rows.reduce((n,r)=>n+size(r),0)<=batchLimit,tooLarge)
      return rows.map(r=>({...r,jobId:job}))
    })
  }
  load(task,row){
    const {jobId,rel}=row
    const r=this.db.prepare('SELECT original,proposed FROM parallel_files WHERE task=? AND job=? AND rel=?').get(task,jobId,rel)
    check(r,damaged)
    const before=r.original===null?null:Buffer.from(r.original)
    const after=r.proposed===null?null:Buffer.from(r.proposed)
    check(hash(before)===row.beforeHash&&hash(after)===row.afterHash,damaged)
    inspect(rel,before)
    inspect(rel,after)
    return {rel,before,after}
  }
  summary(task,jobs){
    const {simple,ambiguous}=groupRows(this.metadata(task,jobs))
    return {
      rows:simple.map(g=>({rel:g.rel,kind:kind(g.options[0]),jobIds:g.options.map(r=>r.jobId)})),
      conflicts:ambiguous.map(g=>({rel:g.rel,related:g.related.sort(),
        options:g.options.map(r=>({jobId:r.jobId,rel:r.rel,kind:kind(r),beforeSize:r.beforeSize,afterSize:r.afterSize}))}))
    }
  }
  diff(task,job,rel){
    check(allowedPath(rel))
    const row=this.metadata(task,[job]).find(r=>key(r.rel)===key(rel))
    check(row,damaged)
    const {before,after}=this.load(task,row)
    return {before:info(row.rel,before),after:info(row.rel,after)}
  }
  // Each conflicting path needs an explicit job ID or null (skip). Reject
  // stale paths and incompatible parent/child choices before loading any bytes.
  merge(task,jobs,choices={}){
    const {simple,ambiguous}=groupRows(this.metadata(task,jobs))
    check(choices&&[Object.prototype,null].includes(Object.getPrototypeOf(choices))&&
          Reflect.ownKeys(choices).length===ambiguous.length,unresolved)
    const selected=simple.map(g=>({group:g,row:g.options[0]}))
    for(const group of ambiguous){
      const descriptor=Object.getOwnPropertyDescriptor(choices,group.rel)
      check(descriptor&&Object.hasOwn(descriptor,'value'),unresolved)
      if(descriptor.value===null)continue
      const row=group.options.find(r=>r.jobId===descriptor.value)
      check(row,unresolved)
      selected.push({group,row})
    }
    check(selected.length<=changeLimit&&selected.reduce((n,x)=>n+size(x.row),0)<=batchLimit,tooLarge)
    selected.sort((a,b)=>order(a.row,b.row))
    checkPaths(selected.map(x=>x.row))
    const changes=[],owners=[]
    for(const {group,row} of selected){
      // Verify every credited author's bytes, even if metadata reports
      // identical versions. Unselected alternatives stay in SQLite.
      const contributors=group.options.filter(r=>r.afterHash===row.afterHash)
      for(const r of contributors){
        const data=this.load(task,r)
        if(r===row)changes.push(data)
      }
      owners.push([row.rel,contributors.map(r=>r.jobId)])
    }
    return {changes,owners:Object.fromEntries(owners)}
  }
}
