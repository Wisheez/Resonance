import {routeReview} from './parallel-review.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {statSync} from 'node:fs'
import {redact} from './adapters.mjs'
import {FileStore,textPath} from './file-store.mjs'
import {createStage,rewriteForStage,scrubStageText} from './file-stage.mjs'
import {approvalStamp} from './repo.mjs'

const check=(ok,message)=>{if(!ok)throw Error(message)}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const conflict='文件或项目版本已经变化，请关闭预览，刷新后重新核对。'
const stale='该预览已过期或不属于当前项目，请重新预览。'
const maxText=1024*1024
const bom=Buffer.from([0xef,0xbb,0xbf])
function decode(rel,data){
  if(!textPath(rel)||data.length>maxText||data.includes(0))return null
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(data)
    return redact(text)===text?text:null
  }catch{return null}
}
function fileInfo(rel,bytes){
  if(bytes===null)return null
  return {rel,size:bytes.length,hash:hash(bytes),text:decode(rel,bytes)}
}
function encode(rel,content,old){
  check(typeof content==='string'&&content.isWellFormed()&&!content.includes('\0')&&textPath(rel),'请填写可编辑的 UTF-8 文本文件。')
  check(content.length<=maxText&&redact(content)===content,'文本过大、疑似含凭据或含控制字符，请核对。')
  const original=old===null?'':decode(rel,old)
  check(original!==null,'不能就地编辑非 UTF-8、受限或过大的文件。')
  const lineBreaks=new Set(original.match(/\r\n|\n|\r/g)||[])
  check(lineBreaks.size<=1,'原文件混用多种换行符。为避免误改，请使用外部编辑器。')
  const output=Buffer.from(content.replace(/\r\n|\n|\r/g,[...lineBreaks][0]||'\n'))
  const data=old?.subarray(0,3).equals(bom)?Buffer.concat([bom,output]):output
  check(data.length<=maxText,'可编辑文本最大为 1 MiB。')
  return data
}
function describe(id,changes,meta){
  return {id,...meta,rows:changes.map(({rel,before,after})=>({rel,
    kind:before===null?'create':after===null?'delete':'edit',
    beforeSize:before?.length??null,afterSize:after?.length??null,
    beforeHash:before===null?null:hash(before),afterHash:after===null?null:hash(after)}))}
}
function directoryId(cwd){
  const info=statSync(cwd,{bigint:true})
  return [info.dev,info.ino,info.birthtimeNs].join('/')
}
function versionKey(cwd,repo,scan){
  const id=directoryId(cwd)
  check(repo&&repo.dirty!==-1,'无法核对项目版本，请先检查目录。')
  if(!repo.git)return hash(id)
  check(scan?.kind==='git','无法确认 Git 版本。')
  return hash(JSON.stringify([id,repo.root,repo.branch,scan.branch,scan.revision]))
}
function checkedSelection(m,rows,all){
  const keys=m.selected
  check(m.confirmed===true,'请先明确确认要应用的变更。')
  const allowed=new Set(rows.map(r=>r.rel))
  check(Array.isArray(keys)&&keys.length>0&&keys.length<=allowed.size&&
    new Set(keys).size===keys.length&&keys.every(k=>allowed.has(k))&&(!all||keys.length===allowed.size),
    '选择的文件与原预览不符。请重新确认。')
  return new Set(keys)
}
async function checkBaseline(host,t){
  const repo=await host.api.inspectRepo(t.cwd)
  const scan=await host.api.snapshot(t.cwd,'preview')
  const mark=approvalStamp(t.cwd,repo,scan)
  check(mark&&mark.identity===t.approval?.identity&&mark.files===t.approval?.files,
    '工作区或分支已变化，无法应用。请放弃该预览，核对后重新规划。')
  return {repo,identity:versionKey(t.cwd,repo,scan)}
}

// No production writer receives the original project as its working directory.
// The copy is short-lived. Only changed bytes are kept for explicit selection.
export async function executeInCopy(request,invoke,store,beginCopy){
  beginCopy()
  const {cwd,signal,execution}=request
  check(execution?.approved===true&&execution.root===cwd&&execution.executor===request.agent,'缺少执行批准。')
  signal.throwIfAborted()
  const stage=await createStage(cwd,store,{signal})
  try{
    signal.throwIfAborted()
    check(stage.cwd!==cwd,'无法建立独立工作副本。')
    const mapped={...request,cwd:stage.cwd,prompt:rewriteForStage(request.prompt,cwd,stage.cwd),
      execution:{...execution,root:stage.cwd},
      onEvent:e=>request.onEvent({...e,text:scrubStageText(e.text||'',stage.cwd)})}
    const text=await invoke(mapped)
    signal.throwIfAborted()
    const result=await stage.collect()
    signal.throwIfAborted()
    check(Array.isArray(result.changes),'未能核对副本变更。')
    return {text:scrubStageText(text,stage.cwd),changes:result.changes,skipped:result.skipped??stage.skipped??0}
  }finally{
    if(!stage.close())request.onEvent({kind:'activity',text:'未能完整清理临时副本，请核对系统临时目录中的 rs-stage 文件夹。'})
  }
}

export class FileWorkspace{
  constructor(host,file,directory){
    this.host=host
    this.location=file
    this.directory=directory
  }
  get store(){return this.storage??=new FileStore(this.location)}
  close(){this.storage?.close();this.manual=null}
  async identity(cwd){
    const repo=await this.host.api.inspectRepo(cwd)
    return versionKey(cwd,repo,repo?.git?await this.host.api.snapshot(cwd,'manual'):null)
  }
  async prepare(cwd,m){
    this.manual=null
    const store=this.store,rel=m.rel,op=m.op
    const labels={create:'新建文件',edit:'编辑文件',rename:'重命名文件',delete:'移到备份',undo:'撤销变更'}
    check(Object.hasOwn(labels,op),'未知文件操作。')
    const identity=await this.identity(cwd)
    let changes
    if(op==='undo'){
      changes=store.undoChanges(cwd,m.backupId,identity)
    }else{
      const before=store.read(cwd,rel)
      if(op==='create'){
        check(before===null,'目标文件已存在，请改用其他名称。')
        changes=[{rel,before:null,after:encode(rel,m.text,null)}]
      }else{
        check(before!==null&&hash(before)===m.hash,conflict)
        if(op==='rename'){
          check(typeof m.to==='string'&&m.to.toLowerCase()!==rel.toLowerCase()&&store.read(cwd,m.to)===null,'目标文件已存在或名称未改变。')
          changes=[{rel,before,after:null},{rel:m.to,before:null,after:before}]
        }else if(op==='delete')changes=[{rel,before,after:null}]
        else{
          const after=encode(rel,m.text,before)
          check(!before.equals(after),'文件内容没有变化。')
          changes=[{rel,before,after}]
        }
      }
    }
    const preview=describe(randomUUID(),changes,{label:labels[op],skipped:0})
    this.manual={cwd,preview,op,changes,identity,backupId:m.backupId,until:Date.now()+30*60*1000}
    return {preview}
  }
  // Persist task state and the proposed edits together, without placing file
  // contents in the WebView task, messages, conversation exports or prompts.
  queue(t,changes,skipped,consume){
    const {db}=this.host
    const preview=describe(randomUUID(),changes,{label:'任务变更',taskId:t.id,skipped,identity:t.approval.identity})
    db.exec('PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS pending_files(task TEXT, preview TEXT, rel TEXT, original BLOB, proposed BLOB, PRIMARY KEY(task,rel))')
    db.exec('BEGIN IMMEDIATE')
    try{
      const insert=db.prepare('INSERT INTO pending_files VALUES (?,?,?,?,?)')
      for(const {rel,before,after} of changes)insert.run(t.id,preview.id,rel,before,after)
      const updated={...t,state:'preview',preview}
      this.host.persist(updated)
      consume?.()
      db.exec('COMMIT')
      Object.assign(t,updated)
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  pending(t,rel=null){
    const query='SELECT * FROM pending_files WHERE task=? AND preview=?'
    const data=this.host.db.prepare(query+(rel===null?'':' AND rel=?')).all(t.id,t.preview.id,...(rel===null?[]:[rel]))
    check(data.length===(rel===null?t.preview.rows.length:1),stale)
    return data.map(x=>{
      const row=t.preview.rows.find(r=>r.rel===x.rel)
      const before=x.original===null?null:Buffer.from(x.original)
      const after=x.proposed===null?null:Buffer.from(x.proposed)
      check(row&&(before===null?null:hash(before))===row.beforeHash&&
        (after===null?null:hash(after))===row.afterHash,'候选文件校验失败，请放弃旧预览并重新生成。')
      return {rel:x.rel,before,after}
    })
  }
  finish(t){
    const db=this.host.db
    db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE')
    try{
      db.prepare('DELETE FROM pending_files WHERE task=? AND preview=?').run(t.id,t.preview.id)
      const updated={...t}
      delete updated.preview
      this.host.persist(updated)
      db.exec('COMMIT')
      delete t.preview
      Object.assign(t,updated)
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  // A crash between the file transaction and saving the task must not turn
  // the same proposal into a second write or a misleading "not applied".
  recover(t){
    if(t.state!=='preview'||!t.preview)return false
    const receipt=this.store.byPreview(t.cwd,t.preview.id)
    if(!receipt)return false
    t.state='failed'
    t.reviewInvalid=true
    t.retry='review'
    t.reviewIndex=0
    t.approval=null
    this.host.add(t,'system','warning','写回记录需要核对',
      '上次写回中断，已保留备份记录。请核对工作区和备份，重新规划后再继续。不会重复写入。',{backupId:receipt.id})
    this.finish(t)
    return true
  }
  async handle(m){
    const host=this.host
    check(typeof m.request==='string'&&/^ws-\d{1,12}$/.test(m.request),'文件请求编号无效。')
    const action=m.action
    const respond=data=>{host.send({type:'workspace',request:m.request,action,...data})}
    const taskId=m.taskId
    const t=taskId?host.read(taskId):null
    if(t)check(t.rev===m.rev&&t.cwd===m.path&&t.state==='preview'&&t.preview?.id===m.id&&t.preview.taskId===t.id,stale)
    if(t&&this.recover(t)){
      host.notify(t,true)
      throw Error('已有写回记录，请关闭预览，核对工作区和备份。')
    }
    if(action==='discard'){
      check(t&&m.confirmed===true,'请确认放弃该任务的全部候选变更。')
      if(t.parallel)host.parallel.discard(t)
      else{t.state='planned';t.reviewIndex=0}
      host.add(t,'me','user','放弃预览','已放弃这一批候选文件，没有写回原项目。')
      this.finish(t)
      respond({message:'已放弃变更，原项目未写入。'})
      host.notify(t,true)
      return
    }
    const cwd=this.directory(m.path)
    check(cwd===m.path,'项目路径已变化，请重新选择目录。')
    if(!t){
      if(action==='list')return respond(await this.store.list(cwd,m.dir))
      if(action==='history')return respond({history:this.store.history(cwd).map(b=>({id:b.id,label:b.label,at:b.created,count:b.files.length,files:b.files.map(c=>c.rel),undone:b.undone}))})
      if(action==='read'){
        const data=this.store.read(cwd,m.rel)
        check(data!==null,'文件已不存在，请刷新。')
        return respond({file:fileInfo(m.rel,data)})
      }
      if(action==='prepare')return respond(await this.prepare(cwd,m))
      check(this.manual&&this.manual.preview.id===m.id&&this.manual.cwd===cwd&&Date.now()<this.manual.until,stale)
    }
    const batch=t?t.preview:this.manual.preview
    if(action==='diff'){
      check(batch.rows.some(r=>r.rel===m.rel),stale)
      const row=t?this.pending(t,m.rel)[0]:this.manual.changes.find(c=>c.rel===m.rel)
      return respond({before:fileInfo(row.rel,row.before),after:fileInfo(row.rel,row.after)})
    }
    check(action==='apply','未知工作区操作。')
    const selected=checkedSelection(m,batch.rows,!t)
    if(!t){
      const {op,changes,identity,backupId}=this.manual
      check(identity===await this.identity(cwd),conflict)
      const receipt=op==='undo'?this.store.undo(cwd,backupId,changes,identity):this.store.commit(cwd,changes,{label:batch.label,versionKey:identity})
      this.manual=null
      return respond({message:op==='undo'?'已恢复原版本。':'已应用并保存本机备份。',backupId:receipt?.id||backupId})
    }
    const {repo,identity}=await checkBaseline(host,t)
    const edits=this.pending(t).filter(c=>selected.has(c.rel))
    check(edits.length===selected.size,stale)
    const review=t.parallel?routeReview(t,edits):null
    const receipt=this.store.commit(cwd,edits,{label:'任务 · '+t.title.slice(0,54),taskId:t.id,versionKey:identity,previewId:t.preview.id})
    const rels=edits.map(c=>c.rel),omitted=batch.rows.length-rels.length
    t.state=review&&!review.order.length?'reviewed':'review';t.reviewIndex=0;t.approval=null
    host.add(t,'me','user','确认写回','已应用 '+rels.length+' 项，放弃 '+omitted+' 项。验收只核对已应用的成果。')
    host.add(t,'system','files','执行前后对比','确认后已保存备份并应用勾选的 '+rels.length+' 个文件。'+
      (omitted?'未选项已丢弃。':''),{files:rels,deleted:edits.filter(c=>c.after===null).map(c=>c.rel),omitted:0,backupId:receipt.id})
    if(review?.manual.length)host.add(t,'system','warning','需主持人核对','以下文件的指定验收者参与了相同内容的生成，未自动验收：'+review.manual.join('、'))
    try{this.finish(t)}catch{
      throw Error('文件已写入且备份已保存，但任务状态未能保存。请检查磁盘空间并重新打开任务，勿重复应用。')
    }
    if(t.state==='reviewed'){
      respond({message:'已应用并备份，请人工核对共同交付的文件。',backupId:receipt.id})
      host.notify(t,true);return
    }
    respond({message:'已应用并备份，开始只读验收。',backupId:receipt.id})
    try{
      const scan=await host.api.snapshot(cwd,'after')
      const mark=approvalStamp(cwd,repo,scan)
      const actual=this.store.readMany(cwd,rels)
      const exact=edits.every((c,i)=>{
        const bytes=actual[i]
        return c.after===null?bytes===null:bytes!==null&&c.after.equals(bytes)
      })
      if(exact&&mark?.identity===batch.identity)t.approval=mark
    }catch{/* review will invalidate if no reliable post-apply snapshot exists */}
    return t
  }
}
