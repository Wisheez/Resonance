// Local project browser. Nothing here submits to agents or mutates project files.
import path from 'node:path'
import {promisify} from 'node:util'
import {execFile,spawnSync} from 'node:child_process'
import {existsSync,lstatSync,realpathSync,openSync,fstatSync,closeSync,readSync} from 'node:fs'
import {opendir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {inspectRepo} from './repo.mjs'
import {prepareMaterials} from './materials.mjs'
import {redact} from './adapters.mjs'

const win=process.platform==='win32'
const gitPath=(process.env.PATH||'').split(path.delimiter)
  .map(s=>s.replace(/^"|"$/g,'')).filter(path.isAbsolute)
  .map(dir=>path.join(dir,win?'git.exe':'git')).find(f=>existsSync(f))
const run=promisify(execFile)
const gitEnv={...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_ALLOW_PROTOCOL:'',LC_ALL:'C'}
for(const k of ['GIT_DIR','GIT_WORK_TREE','GIT_COMMON_DIR','GIT_INDEX_FILE'])delete gitEnv[k]
async function localRef(cwd,args){
  if(!gitPath)return ''
  try{
    const r=await run(gitPath,['--no-pager','-c','core.fsmonitor=false','-c','core.hooksPath='+(win?'NUL':'/dev/null'),
      '-c','submodule.recurse=false',...args],{cwd,windowsHide:true,env:gitEnv,shell:false,maxBuffer:4096,timeout:6500})
    return r.stdout.trim()
  }catch{return ''}
}

// Upstream means the reference already on disk. Never contact the remote.
export async function gitOverview(cwd){
  const {git,branch,remote,dirty}=await inspectRepo(cwd)
  const out={git,branch:redact(branch).slice(0,150),remote:redact(remote),dirty,head:'',upstream:'',ahead:null,behind:null}
  if(!git)return out
  const [head,upstream]=await Promise.all([
    localRef(cwd,['rev-parse','--short=10','--verify','HEAD']),
    localRef(cwd,['rev-parse','--abbrev-ref','--symbolic-full-name','@{upstream}'])
  ])
  if(/^[\da-f]{7,64}$/i.test(head))out.head=head
  if(!upstream||!out.head)return out
  out.upstream=redact(upstream).slice(0,150)
  const diff=await localRef(cwd,['rev-list','--count','--left-right','HEAD...@{upstream}'])
  if(/^\d+\s+\d+$/.test(diff))[out.ahead,out.behind]=diff.split(/\s+/).map(Number)
  return out
}

const permitted=/\.(txt|md|markdown|csv|tsv|jsonl?|ya?ml|xml|log|tex|bib|rst|toml|sql|las|rtf|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|bmp|tiff?|svg)$/i
const privatePart=/(?:^|[ ._-])(?:passwords?|passwds?|credentials?|secrets?|tokens?|service[_-]?account|private[_-]?key|api[_-]?key|auth|cookies?|oauth|id_rsa|id_ecdsa|id_ed25519|keyring|access[_-]?keys?|session[_-]?keys?)(?:[ ._-]|$)|密码|口令|密钥|凭据|私钥/i
const safeName=s=>s&&s[0]!=='.'&&!s.startsWith('~$')&&!/[. ]$/.test(s)&&!/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(s)&&
  !/^(?:node_modules|__pycache__|venv|\$Recycle\.Bin|System Volume Information|desktop\.ini|con|prn|aux|nul|com\d|lpt\d)(?:$|\.)/i.test(s)&&
  !privatePart.test(s)&&redact(s)===s
const canonical=p=>win?p.toLowerCase():p
const same=(a,b)=>canonical(a)===canonical(b)
const unavailable=()=>new Error('该项目资料不可用。请选择项目内的普通文件或文件夹。')

// lstat does not expose Windows Hidden/System attributes. Check only metadata
// with the bundled isolated interpreter used by PDF previews, never a shell.
const python=path.join(import.meta.dirname,'runtime','python','python.exe')
const attrs='import os,json,sys\n'+
  'items=json.loads(sys.stdin.buffer.read().decode("utf-8"))\n'+
  'def ok(p):\n'+
  ' try:\n'+
  '  s=os.stat(p,follow_symlinks=False)\n'+
  '  return int(not s.st_file_attributes & 0x406 and (bool(s.st_file_attributes & 16) or s.st_nlink==1))\n'+
  ' except (OSError,ValueError):return 0\n'+
  'print("".join(str(ok(x)) for x in items))'
export function visible(paths){
  if(!win||!paths.length)return paths.map(()=>true)
  const p=spawnSync(python,['-I','-B','-c',attrs],{cwd:path.dirname(python),shell:false,windowsHide:true,
    input:Buffer.from(JSON.stringify(paths)),encoding:'utf8',timeout:4500,maxBuffer:65536,env:{SystemRoot:process.env.SystemRoot}})
  const result=p.stdout?.trim()
  if(p.status!==0||result?.length!==paths.length||!/^[10]+$/.test(result))
    throw new Error('无法核对 Windows 文件属性。请检查本机 Python 运行环境，或使用原附件按钮。')
  return [...result].map(c=>c==='1')
}

export {safeName}

function resolveParts(root,rel,dir){
  if(typeof rel!=='string'||rel.length>4096||(!dir&&!permitted.test(rel)))throw unavailable()
  const parts=rel?rel.split('/'):[]
  if(parts.length>64||(!dir&&!parts.length)||!parts.every(safeName))throw unavailable()
  const paths=[root]
  let current=root
  for(let i=0;i<parts.length;i++){
    current=path.join(current,parts[i])
    const s=lstatSync(current)
    if(s.isSymbolicLink()||(dir||i!==parts.length-1?!s.isDirectory():!s.isFile()||s.nlink!==1))throw unavailable()
    paths.push(current)
  }
  if(!same(realpathSync.native(current),current))throw unavailable()
  return paths
}
function checked(root,rels,dir=false){
  const all=rels.map(rel=>resolveParts(root,rel,dir))
  if(!visible([...new Set(all.flat())]).every(Boolean))throw unavailable()
  return all.map(parts=>parts.at(-1))
}
async function list(root,rel){
  const [folder]=checked(root,[rel],true)
  const names=[]
  let examined=0,truncated=false
  for await (const ent of await opendir(folder)){
    if(++examined>8000||names.length>=2500){truncated=true;break}
    const dir=ent.isDirectory()
    if(ent.isSymbolicLink()||(!dir&&(!ent.isFile()||!permitted.test(ent.name)))||!safeName(ent.name))continue
    names.push({name:ent.name,dir})
  }
  if(!same(realpathSync.native(folder),folder))throw unavailable()
  const targets=names.map(e=>path.join(folder,e.name))
  const flags=visible(targets)
  const rows=names.filter((e,i)=>{
    if(!flags[i])return false
    if(!win&&!e.dir){try{return lstatSync(targets[i]).nlink===1}catch{return false}}
    return true
  }).sort((a,b)=>Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
  return {rows,truncated}
}

function dimensions(b,mime){
  if(mime==='image/png'&&b.length>=24&&b.toString('ascii',12,16)==='IHDR')return [b.readUInt32BE(16),b.readUInt32BE(20)]
  if(mime==='image/webp'&&b.length>=30){
    const format=b.toString('ascii',12,16)
    if(format==='VP8X'&&!(b[20]&2))return [1+b.readUIntLE(24,3),1+b.readUIntLE(27,3)]
    if(format==='VP8 ')return [b.readUInt16LE(26)&16383,b.readUInt16LE(28)&16383]
    if(format==='VP8L')return [1+(b.readUInt16LE(21)&16383),1+((b.readUIntLE(22,3)>>6)&16383)]
  }
  if(mime==='image/jpeg')for(let i=2;i+9<b.length&&b[i]===255;){
    const marker=b[i+1]
    if(marker===255){i++;continue}
    if(marker===218||marker===217)break
    const length=b.readUInt16BE(i+2)
    if(length<2||length+i+2>b.length)break
    if([192,193,194].includes(marker))return [b.readUInt16BE(i+7),b.readUInt16BE(i+5)]
    i+=2+length
  }
  return [0,0]
}
function image(file){
  if(!file.digest||file.size>4*1024*1024)return
  const fd=openSync(file.path,'r')
  try{
    const s=fstatSync(fd)
    if(!s.isFile()||s.nlink!==1||s.size!==file.size)throw unavailable()
    const b=Buffer.alloc(s.size)
    if(readSync(fd,b,0,s.size,0)!==s.size||createHash('sha256').update(b).digest('hex')!==file.digest)throw unavailable()
    const mime=/\.png$/i.test(file.name)?'image/png':/\.webp$/i.test(file.name)?'image/webp':'image/jpeg'
    const [width,height]=dimensions(b,mime)
    if(!width||!height||width>12000||height>12000||width*height>18000000)return
    return {mime,width,height,base64:b.toString('base64')}
  }finally{closeSync(fd)}
}
export async function library(m,directory){
  try{
    const cwd=directory(m.path)
    if(!same(path.normalize(m.path),cwd)||path.dirname(cwd)===cwd||!safeName(path.basename(cwd))||
       cwd.split(/[\\/]/).some(s=>/^\.(git|aws|ssh|config|azure|gemini|codex|kube|gnupg|docker|env)$/i.test(s)||privatePart.test(s))||redact(cwd)!==cwd)throw unavailable()
    if(m.action==='git')return {repo:await gitOverview(cwd)}
    if(m.action==='list')return await list(cwd,m.rel??'')
    if(m.action==='preview'){
      const [file]=prepareMaterials(cwd,checked(cwd,[m.rel]))
      return {file:{name:file.name,excerpt:file.excerpt,size:file.size,image:image(file)}}
    }
    if(m.action==='attach'){
      if(!Array.isArray(m.rels)||!m.rels.length||m.rels.length>8)throw new Error('每次可选择 1 至 8 份资料。')
      const paths=checked(cwd,m.rels)
      if(new Set(paths.map(canonical)).size!==paths.length)throw new Error('请勿重复选择同一份资料。')
      // Catch likely credentials in bounded text/office excerpts, even when a
      // file was ticked without previewing. The host checks attachments again on send.
      const plain=paths.filter(f=>!/\.(pdf|png|jpe?g|gif|webp|bmp|tiff?|svg)$/i.test(f))
      if(prepareMaterials(cwd,plain).some(f=>/\[(?:私钥)?已隐藏\]/.test(f.excerpt)))
        throw new Error('已选材料可能包含凭据，请先排除相关文件。')
      return {paths}
    }
    throw new Error('无法识别资料操作。')
  }catch(error){
    if(error.code||!(error instanceof Error))throw unavailable()
    throw error
  }
}
