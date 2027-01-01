// A writer works on ordinary copies. Its output remains a proposal until the
// coordinator validates the real project again and applies the approved subset.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {setImmediate as yieldTurn} from 'node:timers/promises'
import {allowedPath,projectIdentity,fileLimit,batchLimit,changeLimit,textPath} from './file-store.mjs'
import {redact} from './adapters.mjs'

const limits={files:512,bytes:64*1024*1024,dirs:256,depth:24}
const win=process.platform==='win32'
const key=s=>win?s.toLowerCase():s
const sha=b=>createHash('sha256').update(b).digest('hex')
const invalid='工作副本中出现受限、不可读取或无法完整预览的文件，未应用更改。'
const tooLarge='工作副本或改动过多，请缩小任务范围并重新生成。'
const changed='工作副本或项目目录已改变，请重新核对。'
const dependencies=/^(?:node_modules|vendor|__pycache__|__pypackages__|venv|site-packages|bower_components|Pods|jspm_packages)$/i
class StageError extends Error {}
function check(ok,message=invalid){if(!ok)throw new StageError(message)}
function fail(error,signal){
  signal?.throwIfAborted()
  throw error instanceof StageError?error:new StageError(invalid)
}
function inside(root,target){
  const rel=path.relative(root,target)
  return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
}

// A Windows client helper can retain its working directory after exiting.
// Never replay the tree walk: later contents no longer belong to this run.
function removeEmptyRoot(cwd,id,attempt=0){
  try{
    if(projectIdentity(cwd)!==id||fs.readdirSync(cwd).length)return false
    fs.rmdirSync(cwd)
    return true
  }catch(e){
    if(attempt<16&&['EBUSY','EPERM','EACCES'].includes(e.code)){
      setTimeout(()=>removeEmptyRoot(cwd,id,attempt+1),Math.min(300000,1000*2**attempt)).unref()
    }
    return false
  }
}

// Never follow a reparse target during cleanup or remove a substituted root.
function cleanup(temp,cwd,id){
  if(!id)return false
  try{
    if(path.dirname(cwd)!==temp||!/^rs-stage-[a-z0-9]+$/i.test(path.basename(cwd))||
      projectIdentity(cwd)!==id)return false
    function remove(dir){
      check(inside(cwd,dir)&&fs.lstatSync(dir).isDirectory()&&key(fs.realpathSync.native(dir))===key(dir))
      const entries=fs.opendirSync(dir)
      try{
        let ent
        while((ent=entries.readSync())){
          const child=path.join(dir,ent.name)
          if(fs.lstatSync(child).isDirectory())remove(child)
          else fs.unlinkSync(child)
        }
      }finally{entries.closeSync()}
      if(dir!==cwd)fs.rmdirSync(dir)
    }
    remove(cwd)
    return removeEmptyRoot(cwd,id)
  }catch{return false}
}

// FileStore checks text and path credentials. Also reject obvious plaintext
// secrets in supported binary containers (including XML-based SVG images).
function readable(rel,bytes){
  if(textPath(rel))return true
  const data=bytes.toString('utf8').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'')
  return redact(data)===data
}

async function scan(root,store,signal,output){
  const identity=projectIdentity(root)
  const dirs=[''],requested=[],files=new Map(),names=new Set()
  const fileCap=limits.files+(output?changeLimit:0)
  const byteCap=limits.bytes+(output?batchLimit:0)
  let skipped=0,bytes=0
  function omit(n=1,message=invalid){
    check(!output,message)
    skipped+=n
  }
  function guard(){
    signal?.throwIfAborted()
    check(projectIdentity(root)===identity,changed)
  }
  for(const dir of dirs){
    await yieldTurn()
    guard()
    const {rows,excluded,truncated}=store.list(root,dir)
    // Filtering is fine when constructing the original view. During collection,
    // hiding a replacement must never be mistaken for deleting its old file.
    if(excluded||truncated)omit((excluded||0)+Number(!!truncated))
    for(const row of rows){
      const rel=dir?dir+'/'+row.name:row.name
      check(allowedPath(rel,row.dir))
      if(rel.split('/').length>limits.depth){omit(1,tooLarge);continue}
      if(row.dir){
        if(dependencies.test(row.name)||fs.existsSync(path.join(root,rel,'.git'))){omit();continue}
        if(dirs.length>=(limits.dirs+(output?changeLimit:0))){omit(1,tooLarge);continue}
        dirs.push(rel)
      }else{
        if(row.size>fileLimit||bytes+row.size>byteCap||requested.length>=fileCap){omit(1,tooLarge);continue}
        bytes+=row.size
        requested.push({rel,size:row.size})
      }
      check(!names.has(key(rel)))
      names.add(key(rel))
    }
  }
  async function load(batch){
    await yieldTurn()
    guard()
    let values
    try{values=store.readMany(root,batch.map(item=>item.rel))}
    catch{
      if(output)throw new StageError(invalid)
      // One withheld text file should not discard the rest of a safe batch.
      if(batch.length===1){omit();return}
      const mid=batch.length>>1
      await load(batch.slice(0,mid))
      await load(batch.slice(mid))
      return
    }
    for(const [i,{rel,size}] of batch.entries()){
      const data=values[i]
      if(!Buffer.isBuffer(data)||data.length!==size||!readable(rel,data)){omit();continue}
      files.set(rel,{data,hash:sha(data)})
    }
  }
  let batch=[],length=0
  for(const item of requested){
    if(batch.length>=256||length+item.size>limits.bytes){
      await load(batch)
      batch=[];length=0
    }
    batch.push(item);length+=item.size
  }
  if(batch.length)await load(batch)
  guard()
  return {dirs,files,skipped}
}

function compare(before,after){
  const changes=[]
  const paths=new Map()
  let bytes=0
  for(const rel of new Set([...before.keys(),...after.keys()])){
    const a=before.get(rel),b=after.get(rel)
    if(a?.hash===b?.hash)continue
    bytes+=(a?.data.length||0)+(b?.data.length||0)
    check(bytes<=batchLimit&&changes.length<changeLimit,tooLarge)
    check(!paths.has(key(rel)),'不支持只变更文件名大小写，请更换名称。')
    paths.set(key(rel),rel)
    changes.push({rel,before:a?Buffer.from(a.data):null,after:b?.data??null})
  }
  for(const name of paths.keys()){
    let parent=path.posix.dirname(name)
    while(parent!=='.'){
      check(!paths.has(parent),'不能将文件和目录相互替换。')
      parent=path.posix.dirname(parent)
    }
  }
  return changes
}

export async function createStage(original,store,{tempRoot=os.tmpdir(),signal}={}){
  let temp,cwd,id,closed=false,cleaned=false
  try{
    signal?.throwIfAborted()
    const identity=projectIdentity(original)
    check(path.isAbsolute(tempRoot)&&(!win||/^[a-z]:[\\/]/i.test(tempRoot)))
    temp=fs.realpathSync.native(tempRoot)
    check(!inside(original,temp),'临时目录位于项目内，无法创建独立工作副本。')
    const {dirs,files,skipped}=await scan(original,store,signal,false)
    check(projectIdentity(original)===identity&&fs.realpathSync.native(temp)===temp,changed)
    cwd=fs.mkdtempSync(path.join(temp,'rs-stage-'))
    id=projectIdentity(cwd)
    const valid=()=>check(!closed&&projectIdentity(cwd)===id&&projectIdentity(original)===identity,changed)
    for(const rel of dirs.slice(1)){
      const dest=path.join(cwd,rel)
      check(key(fs.realpathSync.native(path.dirname(dest)))===key(path.dirname(dest)))
      fs.mkdirSync(dest,{mode:0o700})
    }
    for(const [rel,{data}] of files){
      const dest=path.join(cwd,rel)
      check(key(fs.realpathSync.native(path.dirname(dest)))===key(path.dirname(dest)))
      fs.writeFileSync(dest,data,{flag:'wx',mode:0o600})
    }
    valid()
    return {
      cwd,count:files.size,skipped,
      async collect(){
        try{
          valid()
          const after=await scan(cwd,store,signal,true)
          valid()
          const changes=compare(files,after.files)
          // Withheld originals may never be proposed as new files.
          const added=changes.filter(item=>item.before===null).map(item=>item.rel)
          if(added.length)check(store.readMany(original,added).every(data=>data===null),changed)
          valid()
          return {changes,skipped}
        }catch(e){fail(e,signal)}
      },
      close(){
        if(closed)return cleaned
        closed=true
        files.clear()
        cleaned=cleanup(temp,cwd,id)
        return cleaned
      }
    }
  }catch(e){cleanup(temp,cwd,id);fail(e,signal)}
}

function replaceRoot(value,from,to){
  const forms=folder=>{
    const slash=folder.replaceAll('\\','/')
    return [folder,slash,JSON.stringify(folder).slice(1,-1),slash.replaceAll('/','\\/'),
      pathToFileURL(folder).href,encodeURI(slash),encodeURIComponent(folder)]
  }
  const originals=forms(from)
  const replacements=to?forms(to):[]
  const escape=s=>s.replace(/[.*+?^$()|[\]\\]/g,'\\$&')
  const variants=new Map()
  for(const [i,s] of originals.entries()){
    const k=s.toLowerCase()
    if(!variants.has(k))variants.set(k,replacements[i]??'〔工作副本〕')
  }
  // A Windows display path may mix backslashes, forward slashes and escaped
  // separators. Preserve the original syntax for ordinary and escaped forms.
  const mixed=from.split(/[\\/]/).map(escape).join('[\\\\/]{1,2}')
  const patterns=[...variants.keys()].sort((a,b)=>b.length-a.length).map(escape)
  return String(value??'').replace(new RegExp([...patterns,mixed].join('|'),'giu'),
    s=>variants.get(s.toLowerCase())??to??'〔工作副本〕')
}
export function rewriteForStage(prompt,original,stageCwd){
  return replaceRoot(prompt,original,stageCwd)+'\n\n本轮唯一允许读写的目录是临时工作副本：\n'+stageCwd+
    '\n只在副本内生成待确认的文件变更。不要查找或访问原项目、上级目录或其他绝对路径。'+
    '副本可能省略受限文件，缺失不表示原件不存在。禁止生成链接、隐藏配置、凭据和不受支持的产物。'+
    '不要提交或推送。用相对路径列出拟议变更和验证结果，提示主持人核对，不要声称变更已应用到原项目。'
}
export function scrubStageText(text,stageCwd){
  return replaceRoot(text,stageCwd,null)
}
