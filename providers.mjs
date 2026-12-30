import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import {redact} from './adapters.mjs'
import {normalizeBaseUrl,validateProviderModel,validateProviderKey,listModels,runProvider} from './provider-http.mjs'
export {validateProviderModel}

const check=(ok,message)=>{if(!ok)throw new Error(message)}
const reserved=new Set(['agy','codex','antigravity','claude','claudecode','me','system','all','both','shared','全体','所有人','双方','我','主持人','resonance','constructor','prototype','__proto__'])
const supported=['openai','responses','anthropic','ollama']
const validId=id=>typeof id==='string'&&/^api_[a-f0-9]{32}$/.test(id)
function identifier(s){
  check(typeof s==='string'&&/^[\p{Script=Han}A-Za-z0-9][\p{Script=Han}A-Za-z0-9_.-]{0,19}$/u.test(s)&&redact(s)===s&&
    !reserved.has(s.toLowerCase())&&!s.toLowerCase().startsWith('api_'),'成员名请用 1–20 个汉字、字母或数字，可含 . _ - ，不能使用保留名称。')
  return s
}
const isLocal=url=>['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname)
function fields(input){
  check(input && typeof input==='object' && !Array.isArray(input),'服务配置格式无效。')
  const {kind}=input
  check(supported.includes(kind),'请选择支持的接口协议。')
  const name=identifier(input.name)
  const baseUrl=normalizeBaseUrl(input.baseUrl,kind)
  const model=validateProviderModel(input.model??'')
  check(kind!=='ollama'||!/(?:^|[:/-])cloud(?:$|[:/-])/i.test(model),'本机 Ollama 不接受云端模型。')
  return {name,kind,baseUrl,model}
}
// Existing DPAPI values must remain readable for migration. A short credential
// must never be saved again, used to enumerate models or forwarded to an adapter.
function decodedKey(value){
  check(typeof value==='string'&&/^[!-~]{1,8192}$/.test(value),'密钥必须为不含空格、换行符的字符串。')
  return value
}
const containsKey=(fields,key)=>key&&fields.some(field=>key.length>=8?field.includes(key):field===key)
const binding=p=>createHash('sha256').update(JSON.stringify(['v1',p.id,p.kind,p.baseUrl])).digest('hex')
export function vault(mode,profile,value){
  const exe=path.join(import.meta.dirname,'runtime','ProviderVault.exe')
  const msg='无法使用本机 Windows 密钥保护。请核对安装目录和登录账户，或重新填写密钥。'
  check(process.platform==='win32'&&existsSync(exe)&&['open','seal'].includes(mode),msg)
  const input=[mode,binding(profile),mode==='seal'?Buffer.from(validateProviderKey(value)).toString('base64'):value].join('\n')
  const result=spawnSync(exe,[],{input,cwd:path.dirname(exe),windowsHide:true,shell:false,
    env:{SystemRoot:process.env.SystemRoot,windir:process.env.SystemRoot},encoding:'utf8',timeout:12000,maxBuffer:65536})
  check(!result.error&&result.status===0&&/^[a-zA-Z0-9+/]+=*$/.test(result.stdout),msg)
  return mode==='seal'?result.stdout:decodedKey(Buffer.from(result.stdout,'base64').toString('utf8'))
}
const publicProfile=p=>({id:p.id,name:p.name,kind:p.kind,baseUrl:p.baseUrl,model:p.model,hasKey:!!p.sealed})
const badProfile='这个服务已移除或配置不可用，请在成员管理中重新选择。'
const makeId=()=>'api_'+randomUUID().replaceAll('-','')

// No contact with a provider during discovery. The config file, created only
// on explicit save, is separate from the two history databases and exports.
export class ProviderRegistry{
  constructor(file,{protect=vault,models=listModels,run=runProvider}={}){
    this.file=file===':memory:'?file:file+'.providers.sqlite'
    this.protect=protect
    this.fetchModels=models
    this.request=run
    this.rows=new Map()
    if(this.file!==':memory:'&&existsSync(this.file)){
      try{
        for(const row of this.database().prepare('SELECT * FROM endpoints ORDER BY rowid').all()){
          try{
            check(validId(row.id),badProfile)
            const meta=fields(row)
            if(!meta.model||(!isLocal(meta.baseUrl)&&!row.sealed))continue
            this.rows.set(row.id,{id:row.id,...meta,sealed:row.sealed})
          }catch{/* An invalid profile must not hide local clients or prevent startup. */}
        }
      }catch{this.unavailable=true}
    }
  }
  database(){
    check(!this.unavailable,'本机服务配置库不可用，请先备份并检查数据目录。')
    if(!this.db){
      this.db=new DatabaseSync(this.file)
      this.db.exec('PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS endpoints(id TEXT PRIMARY KEY,name TEXT COLLATE NOCASE UNIQUE NOT NULL,kind TEXT NOT NULL,baseUrl TEXT NOT NULL,model TEXT NOT NULL,sealed TEXT NOT NULL)')
    }
    return this.db
  }
  close(){this.db?.close()}
  list(){return [...this.rows.values()].map(publicProfile)}
  get(id){return this.rows.has(id)?publicProfile(this.rows.get(id)):null}
  #draft(m,forList=false){
    const old=m.id===undefined?null:this.rows.get(m.id)
    check(!Object.hasOwn(m,'id')||old,badProfile)
    const p={id:old?.id||makeId(),...fields(m.profile)}
    check(!old||old.kind===p.kind&&old.baseUrl===p.baseUrl&&old.name===p.name,
      '成员名称、协议和地址绑定在一起，更换服务请新建成员。')
    check(forList||!!p.model,'请填写默认模型 ID。')
    check(!m.key||!m.forgetKey,'不能同时更新和移除密钥。')
    const next=m.key===undefined||m.key===''?'':validateProviderKey(m.key)
    const sealed=m.forgetKey===true?'':old?.sealed||''
    const retaining=sealed&&!next
    const previous=old?.sealed&&(retaining||old.model!==p.model)?this.protect('open',old,old.sealed):''
    const key=retaining?validateProviderKey(previous):next
    check(!containsKey([p.name,p.baseUrl,p.model],next)&&!containsKey([p.model],previous),'请勿将密钥写入名称、地址或模型。')
    check(isLocal(p.baseUrl)||next||sealed,'远程服务需要单独填写 API 密钥。')
    return {p,next,sealed,key}
  }
  save(m){
    check(m.confirmed===true,'需要确认后才会保存服务。')
    const {p,next,sealed}=this.#draft(m)
    check(this.rows.has(p.id)||this.rows.size<12,'最多保存 12 个 API 成员。')
    check(![...this.rows.values()].some(r=>r.id!==p.id&&r.name.toLowerCase()===p.name.toLowerCase()),'成员名称已使用。')
    p.sealed=next?this.protect('seal',p,next):sealed
    this.database().prepare('INSERT INTO endpoints(id,name,kind,baseUrl,model,sealed) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET model=excluded.model,sealed=excluded.sealed')
      .run(p.id,p.name,p.kind,p.baseUrl,p.model,p.sealed)
    this.rows.set(p.id,p)
    return publicProfile(p)
  }
  remove(m){
    check(m.confirmed===true&&this.rows.has(m.id),'请确认需要移除的服务。')
    this.database().prepare('DELETE FROM endpoints WHERE id=?').run(m.id)
    this.rows.delete(m.id)
  }
  async models(m,signal){
    const {p,sealed,key}=this.#draft(m,true)
    return this.fetchModels({profile:publicProfile({...p,sealed}),key,signal})
  }
  async run({agent,phase,model,prompt,signal,onEvent,images=[],access,timeoutMs}){
    check(phase==='round'&&!images?.length&&access?.web===false,'API 成员只接受讨论文本，不能调用本机工具。')
    const p=this.rows.get(agent)
    check(p,badProfile)
    signal?.throwIfAborted()
    const chosen=validateProviderModel(model||p.model)
    const key=p.sealed?validateProviderKey(this.protect('open',p,p.sealed)):''
    check(!containsKey([chosen,p.name,p.baseUrl],key),'模型或服务配置疑似包含敏感内容。')
    return this.request({profile:publicProfile(p),model:chosen,prompt,key,signal,onEvent,timeoutMs})
  }
}
