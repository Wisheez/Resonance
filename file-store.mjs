// Local, synchronous workspace transactions. Only the coordinator can submit
// confirmed bytes. Backups and their undo journal live outside the project.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {safeName,visible} from './library.mjs'
import {redact} from './adapters.mjs'

export const fileLimit=8*1024*1024,batchLimit=32*1024*1024,changeLimit=100
const win=process.platform==='win32'
const texts=/\.(?:txt|md|markdown|csv|tsv|jsonl?|ya?ml|xml|log|tex|bib|rst|toml|sql|las|rtf|js|jsx|mjs|cjs|ts|tsx|css|html?|py|r|rmd|ipynb|cs|java|cpp|c|h|hpp|go|rs|sh|ps1|bat|cmd|ini|cfg|conf|vue|svelte|qmd|jl|m|matlab|lua|rb|kt|dart|swift|scss|less|mdx|properties|gradle)$/i
const other=/\.(?:pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|bmp|tiff?|svg)$/i
const deny=/^(?:conin\$|conout\$|(?:com|lpt)[¹²³]|autorun\.inf|web\.config|agents\.md|claude\.md|gemini\.md|desktop\.ini|thumbs\.db|__pycache__|node_modules|venv|system volume information)(?:\.|$)/i
const part=s=>s.length<=240&&s.trim()===s&&s.isWellFormed()&&safeName(s)&&!deny.test(s)&&
  !/[\x7f\u200b-\u200f\u2060\ufeff]|(?:^|[ ._-])(?:secrets?|private|access)[._-]?(?:keys?|tokens?)(?:[ ._-]|$)/i.test(s)
export function allowedPath(rel,dir=false){
  if(typeof rel!=='string'||rel.length>2048)return false
  if(rel==='')return dir===true
  const parts=rel.split('/')
  return parts.length<=48&&parts.every(part)&&(dir===true||texts.test(rel)||other.test(rel))
}
export const textPath=rel=>allowedPath(rel)&&texts.test(rel)
const key=s=>win?s.toLowerCase():s
const hash=value=>value===null?null:createHash('sha256').update(value).digest('hex')
const blocked='仅支持项目内可见的普通文件，请排除链接、受保护文件和无效路径。'
const conflict='文件已变化、已移除或目标已存在，请刷新并重新预览。'
const unavailable='文件暂不可用，请核对权限、磁盘空间和文件占用。'
class FileError extends Error {}
function requireThat(condition,message=blocked){if(!condition)throw new FileError(message)}
function checked(fn){
  try{return fn()}catch(e){if(e instanceof FileError)throw e;throw new FileError(unavailable)}
}
const stat=p=>fs.lstatSync(p,{bigint:true,throwIfNoEntry:false})
const fingerprint=s=>[s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs,s.birthtimeNs,s.nlink,s.mode].join('/')
const folderId=s=>[s.dev,s.ino,s.birthtimeNs].join('/')
const ordinary=(s,dir)=>s&&!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1n)
const within=(root,file)=>{const rel=path.relative(root,file);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)}
function rootId(cwd){
  requireThat(typeof cwd==='string'&&path.isAbsolute(cwd)&&(!win||/^[a-z]:\\/i.test(cwd)))
  requireThat(key(path.resolve(cwd))===key(cwd)&&path.dirname(cwd)!==cwd&&key(os.homedir())!==key(cwd))
  const names=cwd.slice(path.parse(cwd).root.length).split(path.sep)
  requireThat(part(path.basename(cwd))&&!names.some(s=>/^\.(?:git|ssh|aws|config|gemini|codex|claude|kube|azure|docker|env|gnupg|agents)$/i.test(s)))
  const s=stat(cwd)
  requireThat(ordinary(s,true)&&key(fs.realpathSync.native(cwd))===key(cwd))
  return hash(JSON.stringify([key(cwd),folderId(s)]))
}
export function projectIdentity(cwd){return checked(()=>rootId(cwd))}
function resolve(cwd,rel,dir=false){
  requireThat(allowedPath(rel,dir))
  const parents=[cwd],parts=rel?rel.split('/'):[]
  let p=cwd,s
  for(let i=0;i<parts.length;i++){
    p=path.join(p,parts[i])
    s=stat(p)
    if(!s){
      requireThat(!dir)
      return {file:path.join(cwd,rel),parents}
    }
    requireThat(ordinary(s,dir||i<parts.length-1))
    parents.push(p)
  }
  requireThat(key(fs.realpathSync.native(p))===key(p))
  return {file:p,parents,s}
}
function checkVisible(paths){requireThat(visible([...new Set(paths)]).every(Boolean))}
function readOne(name){
  const before=stat(name)
  requireThat(ordinary(before,false))
  requireThat(before.size<=BigInt(fileLimit),'单个文件不能超过 8 MiB。')
  const fd=fs.openSync(name,'r')
  try{
    const stable=()=>fingerprint(fs.fstatSync(fd,{bigint:true}))===fingerprint(before)
    requireThat(stable(),conflict)
    const b=Buffer.alloc(Number(before.size))
    requireThat(fs.readSync(fd,b,0,b.length,0)===b.length&&stable()&&fingerprint(stat(name))===fingerprint(before),conflict)
    return b
  }finally{fs.closeSync(fd)}
}
function validateText(rel,b){
  if(!b||!texts.test(rel))return
  let text
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(b)}catch{throw new FileError('请使用 UTF-8 文本，其他编码的文件不参与修改。')}
  requireThat(!text.includes('\0')&&redact(text)===text,'可能包含凭据或非文本内容，已阻止操作。')
}
function readBatch(cwd,rels,cap){
  const id=rootId(cwd)
  const targets=rels.map(rel=>resolve(cwd,rel))
  checkVisible(targets.flatMap(t=>t.parents))
  let total=0
  const data=targets.map((t,i)=>{
    requireThat(rootId(cwd)===id&&resolve(cwd,rels[i]).file===t.file)
    if(!t.s){requireThat(!stat(t.file),conflict);return null}
    total+=Number(t.s.size)
    requireThat(total<=cap,'文件合计大小超限，请减少所选文件。')
    const b=readOne(t.file)
    requireThat(fingerprint(stat(t.file))===fingerprint(t.s),conflict)
    validateText(rels[i],b)
    return b
  })
  requireThat(rootId(cwd)===id)
  return data
}
function listFiles(cwd,rel){
  const id=rootId(cwd),{file,parents}=resolve(cwd,rel,true)
  checkVisible(parents)
  let truncated=false,excluded=0,seen=0
  const rows=[],handle=fs.opendirSync(file)
  try{
    let ent
    while((ent=handle.readSync())){
      if(++seen>8000||rows.length>=2500){truncated=true;break}
      const dir=ent.isDirectory(),child=rel?rel+'/'+ent.name:ent.name
      if(!allowedPath(child,dir)||ent.isSymbolicLink()||!dir&&!ent.isFile()){excluded++;continue}
      try{
        const s=stat(path.join(file,ent.name))
        if(!ordinary(s,dir)){excluded++;continue}
        rows.push({name:ent.name,dir,text:!dir&&textPath(child),size:dir?0:Number(s.size)})
      }catch{excluded++}
    }
  }finally{handle.closeSync()}
  const flags=visible(rows.map(e=>path.join(file,e.name)))
  requireThat(rootId(cwd)===id&&resolve(cwd,rel,true).file===file)
  const filtered=rows.filter((_,i)=>flags[i]).sort((a,b)=>Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
  return {rows:filtered,truncated,excluded:excluded+rows.length-filtered.length}
}

function normalize(changes){
  requireThat(Array.isArray(changes)&&changes.length>0&&changes.length<=changeLimit,'一次可确认 1–100 个文件变更。')
  const names=new Set()
  let total=0
  const rows=changes.map(({rel,before,after})=>{
    requireThat(allowedPath(rel)&&!names.has(key(rel)))
    names.add(key(rel))
    for(const b of [before,after])if(b!==null){
      requireThat(Buffer.isBuffer(b)&&b.length<=fileLimit,'单个文件不能超过 8 MiB。')
      total+=b.length
      requireThat(total<=batchLimit,'一次操作的原件和新内容合计不能超过 32 MiB。')
      validateText(rel,b)
    }
    const oldHash=hash(before),newHash=hash(after)
    requireThat(oldHash!==newHash,'文件内容没有变化。')
    return {rel,before,after,oldHash,newHash,kind:before===null?'create':after===null?'delete':'modify'}
  })
  for(const {rel} of rows){
    let parent=path.posix.dirname(rel)
    while(parent!=='.'){requireThat(!names.has(key(parent)));parent=path.posix.dirname(parent)}
  }
  return rows
}
function ensureParents(cwd,rel,created){
  let dir=cwd
  for(const name of rel.split('/').slice(0,-1)){
    dir=path.join(dir,name)
    if(!stat(dir)){
      fs.mkdirSync(dir)
      created.push({rel:path.relative(cwd,dir).split(path.sep).join('/'),id:folderId(stat(dir))})
    }
    requireThat(ordinary(stat(dir),true)&&key(fs.realpathSync.native(dir))===key(dir))
  }
}
function removeEmpty(cwd,dirs){
  for(const item of [...dirs].reverse()){
    try{
      requireThat(item.rel&&allowedPath(item.rel,true))
      const {file,s}=resolve(cwd,item.rel,true)
      if(folderId(s)===item.id)fs.rmdirSync(file)
    }catch{/* Keep directories which now hold other work. */}
  }
}
// A replacement is staged beside the destination and swapped with one rename.
// Never move the original aside before discovering whether the volume supports
// hard links. For a new path, both installation methods are no-clobber.
function install(cwd,id,row,created){
  const {rel,oldHash,newHash,after}=row
  requireThat(rootId(cwd)===id)
  let target=resolve(cwd,rel)
  if(after!==null)ensureParents(cwd,rel,created)
  const file=target.file,folder=path.dirname(file)
  const temp=path.join(folder,'.resonance-'+randomUUID())
  let staged=false
  try{
    if(after!==null){
      const fd=fs.openSync(temp,'wx',0o600);staged=true
      try{fs.writeFileSync(fd,after);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    }
    target=resolve(cwd,rel)
    requireThat(rootId(cwd)===id&&hash(target.s?readOne(file):null)===oldHash,conflict)
    if(target.s){
      requireThat((target.s.mode&0o222n)!==0n,'只读文件不能修改，请先核对文件权限。')
      if(staged){
        if(!win)fs.chmodSync(temp,Number(target.s.mode&0o777n))
        fs.renameSync(temp,file)
        staged=false
      }else fs.unlinkSync(file)
    }else if(staged){
      requireThat(rootId(cwd)===id&&!resolve(cwd,rel).s,conflict)
      try{fs.linkSync(temp,file)}
      catch(e){
        if(!['ENOTSUP','EOPNOTSUPP','EPERM','ENOSYS','EINVAL'].includes(e.code))throw e
        requireThat(rootId(cwd)===id&&!resolve(cwd,rel).s,conflict)
        fs.copyFileSync(temp,file,fs.constants.COPYFILE_EXCL)
      }
    }
  }finally{
    if(staged)fs.unlinkSync(temp)
  }
  requireThat(hash(after===null?(stat(file)?readOne(file):null):readOne(file))===newHash,conflict)
}
function metadata(row){
  return {id:row.id,label:row.label,taskId:row.taskId,created:row.created,
    versionKey:row.versionKey,previewId:row.previewId,
    files:JSON.parse(row.files),undone:!!row.undoneBy,recovery:row.state==='pending'}
}

export class FileStore{
  constructor(location){
    this.file=location===':memory:'?location:path.resolve(location+'.files.sqlite')
  }
  close(){this.db?.close();this.db=null}
  database(cwd){
    if(this.file!==':memory:'){
      const dest=path.join(fs.realpathSync.native(path.dirname(this.file)),path.basename(this.file))
      requireThat(!within(cwd,dest),'项目不能包含本机备份库，请选择具体的工作目录。')
      const s=stat(dest)
      requireThat(!s||ordinary(s,false))
    }
    if(!this.db){
      this.db=new DatabaseSync(this.file)
      this.db.exec('PRAGMA busy_timeout=4000; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;'+
        'CREATE TABLE IF NOT EXISTS edits(id TEXT PRIMARY KEY, project TEXT NOT NULL, created INTEGER NOT NULL, label TEXT NOT NULL, taskId TEXT, files TEXT NOT NULL, dirs TEXT NOT NULL, state TEXT NOT NULL, undoneBy TEXT, versionKey TEXT, previewId TEXT);'+
        'CREATE INDEX IF NOT EXISTS edits_by_project ON edits(project, created);'+
        'CREATE TABLE IF NOT EXISTS originals(edit TEXT NOT NULL, rel TEXT NOT NULL, oldHash TEXT, newHash TEXT, data BLOB, PRIMARY KEY(edit,rel))')
      const columns=this.db.prepare('PRAGMA table_info(edits)').all().map(col=>col.name)
      if(!columns.includes('versionKey'))this.db.exec('ALTER TABLE edits ADD COLUMN versionKey TEXT')
      if(!columns.includes('previewId'))this.db.exec('ALTER TABLE edits ADD COLUMN previewId TEXT')
      this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS once_per_preview ON edits(previewId) WHERE previewId IS NOT NULL AND state!='failed'")
    }
    return this.db
  }
  read(cwd,rel){return this.readMany(cwd,[rel])[0]}
  readMany(cwd,rels){
    return checked(()=>{
      requireThat(Array.isArray(rels)&&rels.length<=256)
      return readBatch(cwd,rels,batchLimit*2)
    })
  }
  list(cwd,dir=''){return checked(()=>listFiles(cwd,dir))}
  history(cwd){
    return checked(()=>{
      const id=rootId(cwd)
      if(!this.db&&this.file!==':memory:'&&!fs.existsSync(this.file))return []
      return this.database(cwd).prepare("SELECT * FROM edits WHERE project=? AND state!='failed' ORDER BY created DESC,rowid DESC LIMIT 100").all(id).map(metadata)
    })
  }
  byPreview(cwd,previewId){
    return checked(()=>{
      const project=rootId(cwd)
      requireThat(typeof previewId==='string'&&previewId.length>0&&previewId.length<=128)
      if(!this.db&&this.file!==':memory:'&&!fs.existsSync(this.file))return null
      const row=this.database(cwd).prepare("SELECT * FROM edits WHERE project=? AND previewId=? AND state!='failed'").get(project,previewId)
      return row?metadata(row):null
    })
  }
  commit(cwd,changes,options={}){return checked(()=>this.#apply(cwd,changes,options))}
  #apply(cwd,changes,{label='文件变更',taskId=null,versionKey=null,previewId=null}={},undoing=null){
    requireThat(versionKey===null||typeof versionKey==='string'&&versionKey.length>0&&versionKey.length<=8192)
    requireThat(previewId===null||typeof previewId==='string'&&previewId.length>0&&previewId.length<=128)
    const project=rootId(cwd),rows=normalize(changes)
    const now=readBatch(cwd,rows.map(r=>r.rel),batchLimit)
    for(const [i,row] of rows.entries())requireThat(hash(now[i])===row.oldHash,conflict)
    requireThat(rootId(cwd)===project)
    const db=this.database(cwd),id=randomUUID(),created=[],applied=[]
    const files=rows.map(({rel,kind})=>({rel,kind}))
    db.exec('BEGIN IMMEDIATE')
    try{
      if(undoing)requireThat(!db.prepare('SELECT undoneBy FROM edits WHERE id=?').get(undoing.id)?.undoneBy,conflict)
      if(previewId)requireThat(!db.prepare("SELECT 1 FROM edits WHERE previewId=? AND state!='failed'").get(previewId),
        '该预览已有写入或恢复记录，请核查备份，不能重复应用。')
      db.prepare('INSERT INTO edits(id,project,created,label,taskId,files,dirs,state,versionKey,previewId) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id,project,Date.now(),redact(label).slice(0,140),taskId,JSON.stringify(files),'[]','pending',versionKey,previewId)
      const insert=db.prepare('INSERT INTO originals VALUES (?,?,?,?,?)')
      for(const row of rows)insert.run(id,row.rel,row.oldHash,row.newHash,row.before)
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
    try{
      for(const row of rows){
        install(cwd,project,row,created)
        applied.push(row)
      }
      const final=readBatch(cwd,rows.map(r=>r.rel),batchLimit)
      for(const [i,row] of rows.entries())requireThat(hash(final[i])===row.newHash,conflict)
      db.exec('BEGIN IMMEDIATE')
      try{
        db.prepare("UPDATE edits SET state='done',dirs=? WHERE id=?").run(JSON.stringify(created),id)
        if(undoing)requireThat(db.prepare('UPDATE edits SET undoneBy=? WHERE id=? AND undoneBy IS NULL').run(id,undoing.id).changes===1,conflict)
        db.exec('COMMIT')
      }catch(e){db.exec('ROLLBACK');throw e}
    }catch(e){
      for(const row of applied.reverse()){
        try{install(cwd,project,{rel:row.rel,oldHash:row.newHash,newHash:row.oldHash,after:row.before},[])}catch{/* Do not overwrite newer edits. */}
      }
      if(rootId(cwd)===project)removeEmpty(cwd,created)
      let restored=false
      try{restored=readBatch(cwd,rows.map(r=>r.rel),batchLimit).every((b,i)=>hash(b)===rows[i].oldHash)}catch{}
      if(restored)db.prepare("UPDATE edits SET state='failed',undoneBy='rolled-back' WHERE id=?").run(id)
      else throw new FileError('部分变更无法自动恢复，备份已保留，请核查工作区和备份记录。')
      throw e
    }
    if(undoing&&rootId(cwd)===project)removeEmpty(cwd,JSON.parse(undoing.dirs))
    return metadata(db.prepare('SELECT * FROM edits WHERE id=?').get(id))
  }
  #reverse(cwd,id,versionKey){
    const project=rootId(cwd),db=this.database(cwd)
    requireThat(typeof id==='string')
    const original=db.prepare('SELECT * FROM edits WHERE project=? AND id=?').get(project,id)
    requireThat(original&&!original.undoneBy,'备份不可用或已撤销。')
    requireThat(original.versionKey===null||original.versionKey===versionKey,'项目版本或 Git 分支已变化，请切回备份时的版本后再撤销。')
    const rows=db.prepare('SELECT * FROM originals WHERE edit=? ORDER BY rowid').all(id)
    const files=JSON.parse(original.files)
    requireThat(rows.length&&rows.length<=changeLimit&&rows.length===files.length&&
      rows.every((row,i)=>row.rel===files[i].rel),'备份记录不完整。')
    const now=readBatch(cwd,rows.map(r=>r.rel),batchLimit)
    const changes=[]
    rows.forEach((row,i)=>{
      const after=row.data===null?null:Buffer.from(row.data)
      requireThat(hash(after)===row.oldHash,'备份内容校验失败。')
      const current=hash(now[i])
      if(original.state==='pending'&&current===row.oldHash)return
      requireThat(current===row.newHash,'写入后的文件已变化，不能直接撤销，请先核查工作区。')
      changes.push({rel:row.rel,before:now[i],after})
    })
    requireThat(changes.length,'未发现需要恢复的变更。')
    return {original,changes}
  }
  undoChanges(cwd,id,versionKey){return checked(()=>this.#reverse(cwd,id,versionKey).changes)}
  undo(cwd,id,expected,versionKey){
    return checked(()=>{
      const {original,changes}=this.#reverse(cwd,id,versionKey)
      // A recovery plan only includes files written before interruption.
      // Re-evaluate the exact set and both byte images before applying it.
      if(expected!==undefined)requireThat(Array.isArray(expected)&&expected.length===changes.length&&
        changes.every((row,i)=>expected[i]?.rel===row.rel&&hash(expected[i].before)===hash(row.before)&&
          hash(expected[i].after)===hash(row.after)),'备份恢复范围已变化，请重新预览并确认。')
      return this.#apply(cwd,changes,{label:'撤销 · '+original.label,taskId:original.taskId,versionKey},original)
    })
  }
}
