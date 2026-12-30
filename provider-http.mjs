// Stateless HTTP model transports. No CLI, files, SDK sessions, tools or redirects.
import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import {BlockList,isIP} from 'node:net'
import {redact} from './adapters.mjs'

const kinds=new Set(['openai','responses','anthropic','ollama'])
const loopbacks=new Map([['127.0.0.1','127.0.0.1'],['localhost','127.0.0.1'],['[::1]','::1']])
const blocked=new BlockList()
for(const prefix of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12',
  '192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15',
  '198.51.100.0/24','203.0.113.0/24','224.0.0.0/3','168.63.129.16/32',
  '2001::/23','2001:db8::/32','2002::/16','3fff::/20',
]){
  const [ip,n]=prefix.split('/')
  blocked.addSubnet(ip,Number(n),isIP(ip)===6?'ipv6':'ipv4')
}
const globalV6=new BlockList()
globalV6.addSubnet('2000::',3,'ipv6')
const maxResponse=2*1024*1024
const maxReply=64000
const supportsText=part=>part&&typeof part.text==='string'
const exposesKey=(value,key)=>key&&value.includes(key)
const cloudModel=name=>/(?:^|[:/-])cloud(?:$|[:/-])/i.test(name)
const cancelled=()=>new DOMException('本轮请求已停止。','AbortError')
class ProviderError extends Error {}
function fail(message){throw new ProviderError(message)}
function requireThat(condition,message){if(!condition)fail(message)}

function publicAddress(ip){
  const family=isIP(ip)
  if(family===4)return !blocked.check(ip,'ipv4')
  return family===6&&!ip.includes('%')&&globalV6.check(ip,'ipv6')&&!blocked.check(ip,'ipv6')
}
function publicDomain(name){
  const parts=name.split('.')
  return name.length<=253&&parts.length>=2&&parts.every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p))&&
    !/(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|corp|intranet|private|arpa|onion|alt)$/.test(name)&&
    !parts.some(p=>/^(?:metadata|instance-data|metadata-service)$/.test(p))
}
export function normalizeBaseUrl(value,kind){
  requireThat(kinds.has(kind),'请选择支持的 API 协议。')
  const bad='请输入 API 根地址，不含用户名、密钥、查询参数或完整请求路由。'
  requireThat(typeof value==='string'&&value.length<=1024&&!/[\x00-\x1f\x7f]/.test(value),bad)
  const raw=value.trim()
  // Check the original authority before the WHATWG parser can normalize
  // hexadecimal/decimal addresses, short forms of IPv4 or dot segments.
  const match=/^(https?):\/\/(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?(\/[a-z0-9._~/-]*)?$/i.exec(raw)
  requireThat(match&&redact(raw)===raw,bad)
  const host=match[2].toLowerCase()
  let u
  try{u=new URL(raw)}catch{fail(bad)}
  requireThat(u.hostname===host&&!u.username&&!u.password&&!u.search&&!u.hash,bad)
  const local=loopbacks.has(host)
  if(kind==='ollama')requireThat(local,'Ollama 仅支持本机 127.0.0.1、localhost 或 [::1]。')
  if(!local){
    requireThat(u.protocol==='https:','远程 API 必须使用 HTTPS。')
    const address=host.replace(/^\[|\]$/g,'')
    requireThat(isIP(address)?publicAddress(address):publicDomain(host),'仅支持公网 HTTPS 或明确的本机回环地址。')
  }
  const path=match[4]||''
  requireThat(!path.includes('//')&&!path.split('/').some(p=>p==='.'||p==='..'),bad)
  let base=path.replace(/\/$/,'')
  if(kind==='ollama'&&base.endsWith('/api')){
    base=base.slice(0,-4)
    requireThat(!base.endsWith('/api'),bad)
  }
  requireThat(!/\/(?:chat\/completions|responses|messages|models|api\/(?:chat|tags))$/i.test(base),bad)
  return u.origin+base
}

export function validateProviderModel(value=''){
  if(value==='')return ''
  requireThat(typeof value==='string'&&value.length<=128&&
    /^[A-Za-z0-9_\p{Script=Han}][A-Za-z0-9_.:/\p{Script=Han}-]*$/u.test(value)&&
    !value.includes('..')&&value.split('/').every(p=>p&&p!=='.')&&redact(value)===value,
    '模型 ID 无效，请核对名称、路径或标签。')
  return value
}

// Supply the exact checked address to the socket in the same lookup. Reject a
// mixed public/private answer rather than trusting a resolver's first choice.
function checkedLookup(hostname,options,callback){
  const local=loopbacks.get(hostname)
  if(local)return callback(null,local,isIP(local))
  dns.lookup(hostname,{all:true,verbatim:true},(error,records)=>{
    if(error||!Array.isArray(records)||!records.length)return callback(new ProviderError('无法解析模型服务地址。'))
    if(records.some(r=>!publicAddress(r.address)||r.family!==isIP(r.address)))
      return callback(new ProviderError('已拒绝解析到本机、内网或保留地址的远程 API。'))
    const record=records.find(r=>r.family===4)||records[0]
    callback(null,record.address,record.family)
  })
}
// A credential must be safe to redact wherever a service might echo it.
// Accept no credential on loopback rather than masking ordinary letters in answers.
export function validateProviderKey(key){
  requireThat(typeof key==='string'&&/^[!-~]{8,8192}$/.test(key),
    'API 密钥须为 8 至 8192 个可见 ASCII 字符。请更换短密钥；无认证的本机服务请留空或移除旧密钥。')
  return key
}
function endpoint(profile,key){
  const kind=profile?.kind,base=normalizeBaseUrl(profile?.baseUrl,kind)
  const local=loopbacks.has(new URL(base).hostname)
  if(key!=='')validateProviderKey(key)
  requireThat(local||key,'远程 API 需要密钥。')
  requireThat(!exposesKey(base,key),'请从 API 地址中移除密钥。')
  return {kind,base}
}
function statusMessage(code){
  if(code>=300&&code<400)return '已拒绝 API 重定向，请填写最终服务地址。'
  if(code===401||code===403)return 'API 认证失败，请核对密钥和模型访问权限。'
  if(code===404)return '未找到 API 路由或模型，请核对根地址和模型 ID。'
  if(code===429)return '模型服务达到限额或请求过于频繁，请稍后重试。'
  if(code>=500)return '模型服务暂时不可用，请稍后重试。'
  return '模型服务拒绝请求，请核对协议、模型和请求参数。'
}
function request({base,kind},key,route,payload,signal,timeoutMs){
  if(signal?.aborted)throw cancelled()
  const url=new URL(base+route)
  const headers={Accept:'application/json','Accept-Encoding':'identity'}
  if(kind==='anthropic')headers['anthropic-version']='2023-06-01'
  if(key){
    if(kind==='anthropic')headers['x-api-key']=key
    else headers.Authorization='Bearer '+key
  }
  const body=payload===null?null:Buffer.from(JSON.stringify(payload),'utf8')
  if(body){
    requireThat(body.length<=512*1024,'本轮输入过长，请缩短讨论内容。')
    headers['Content-Type']='application/json'
    headers['Content-Length']=body.length
  }
  requireThat(Number.isSafeInteger(timeoutMs)&&timeoutMs>=1&&timeoutMs<=45*60*1000,'请求超时设置无效。')
  // The native clients never follow redirects. A fresh direct connection avoids
  // sharing credentials with other profiles, ambient proxy agents or cookies.
  const client=url.protocol==='https:'?https:http
  return new Promise((resolve,reject)=>{
    let done=false,req,res
    const abort=()=>finish(cancelled())
    const timeout=setTimeout(()=>finish(new ProviderError('模型服务请求超时。')),timeoutMs)
    const badData=()=>finish(new ProviderError('模型服务未返回完整有效的 JSON。'))
    const large=()=>finish(new ProviderError('模型服务返回内容过大，已停止读取。'))
    function finish(error,result){
      if(done)return
      done=true
      clearTimeout(timeout)
      signal?.removeEventListener('abort',abort)
      if(error){
        res?.destroy()
        req?.destroy()
        reject(error)
      }else resolve(result)
    }
    function networkError(error){
      finish(error instanceof ProviderError?error:new ProviderError('无法连接模型服务，请检查网络、服务地址和 TLS 证书。'))
    }
    signal?.addEventListener('abort',abort,{once:true})
    try{
      req=client.request(url,{
        method:body?'POST':'GET',headers,agent:false,autoSelectFamily:false,lookup:checkedLookup,
        minVersion:'TLSv1.2',rejectUnauthorized:true,maxHeaderSize:32768,
      },response=>{
        res=response
        res.on('error',badData)
        res.on('aborted',badData)
        if(done){res.destroy();return}
        if(res.statusCode!==200)return finish(new ProviderError(statusMessage(res.statusCode)))
        if(Number(res.headers['content-length'])>maxResponse)return large()
        if(!/^application\/(?:[a-z0-9.+-]+\+)?json(?:;|$)/i.test(res.headers['content-type']||'')||
          !/^identity$/i.test(res.headers['content-encoding']||'identity'))return badData()
        const chunks=[]
        let total=0
        res.on('data',chunk=>{
          if(done)return
          total+=chunk.length
          if(total>maxResponse)return large()
          chunks.push(chunk)
        })
        res.on('end',()=>{
          if(done)return
          if(!res.complete)return badData()
          let data
          try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total)))}
          catch{return badData()}
          if(!data||typeof data!=='object'||Array.isArray(data)||data.error!=null)return badData()
          finish(null,data)
        })
      })
      req.on('error',networkError)
      req.end(body)
    }catch(error){networkError(error)}
  })
}

export async function listModels({profile,key='',signal,timeoutMs=15000}){
  const target=endpoint(profile,key)
  const ollama=target.kind==='ollama'
  const data=await request(target,key,ollama?'/api/tags':'/models',null,signal,timeoutMs)
  const rows=ollama?data.models:data.data
  requireThat(Array.isArray(rows),'模型清单格式无效，请检查所选协议。')
  const ids=new Set()
  for(const row of rows){
    const name=ollama?(row?.name||row?.model):row?.id
    if(typeof name!=='string'||!name||exposesKey(name,key))continue
    if(ollama&&(row.remote_model||row.remote_host||cloudModel(name)))continue
    try{ids.add(validateProviderModel(name))}catch{}
    if(ids.size===200)break
  }
  return [...ids]
}

function noTools(value){
  if(!value)return
  for(const name of ['tool_calls','function_call','tool_call','tool_use','server_tool_use','tool_results']){
    const item=value[name]
    if(item!=null&&(!Array.isArray(item)||item.length))fail('检测到工具调用，已拒绝本次答复。API 成员仅支持文本。')
  }
}
const incomplete='模型未完成本轮纯文本答复，已暂停。'
const unsupported='答复包含工具调用或非文本内容，已拒绝。'
function blocks(parts,kind){
  requireThat(Array.isArray(parts),incomplete)
  const result=[]
  for(const part of parts){
    noTools(part)
    if(kind==='anthropic'&&['thinking','redacted_thinking'].includes(part?.type))continue
    requireThat(part?.type===(kind==='responses'?'output_text':'text')&&supportsText(part),unsupported)
    result.push(part.text)
  }
  return result.join('\n')
}
function decode(kind,data){
  noTools(data)
  if(kind==='responses'){
    requireThat(data.status==='completed'&&!data.incomplete_details,incomplete)
    if(!data.output&&typeof data.output_text==='string')return data.output_text
    requireThat(Array.isArray(data.output),incomplete)
    const result=[]
    for(const item of data.output){
      noTools(item)
      if(item?.type==='reasoning')continue
      requireThat(item?.type==='message'&&item.role==='assistant',unsupported)
      requireThat(!item.status||item.status==='completed',incomplete)
      result.push(blocks(item.content,kind))
    }
    return result.join('\n')
  }
  if(kind==='anthropic'){
    requireThat(data.stop_reason!=='tool_use',unsupported)
    requireThat(data.role==='assistant'&&['end_turn','stop_sequence'].includes(data.stop_reason),incomplete)
    return blocks(data.content,kind)
  }
  const local=kind==='ollama'
  if(!local)requireThat(Array.isArray(data.choices)&&data.choices.length===1,incomplete)
  const choice=local?data:data.choices[0]
  const message=choice?.message
  noTools(choice);noTools(message)
  requireThat(!['tool_calls','function_call'].includes(choice?.finish_reason),unsupported)
  requireThat(local?data.done===true&&(!data.done_reason||data.done_reason==='stop'):choice?.finish_reason==='stop',incomplete)
  requireThat(message&&(!message.role||message.role==='assistant')&&!message.refusal,incomplete)
  return typeof message.content==='string'?message.content:blocks(message.content,kind)
}

function report(kind,data,emit){
  const u=data.usage||{}
  const [input,output,cached=null]=kind==='ollama'?[data.prompt_eval_count,data.eval_count]:
    kind==='openai'?[u.prompt_tokens,u.completion_tokens,u.prompt_tokens_details?.cached_tokens]:
    [u.input_tokens,u.output_tokens,kind==='anthropic'?u.cache_read_input_tokens:u.input_tokens_details?.cached_tokens]
  const count=n=>Number.isSafeInteger(n)&&n>=0
  if(!count(input)||!count(output)||cached!==null&&!count(cached))return
  emit({kind:'usage',usage:{input,output,cached},text:'输入 '+input+' · 输出 '+output+(cached===null?'':' · 缓存 '+cached)})
}

export async function runProvider({profile,key='',prompt,model,signal,onEvent=()=>{},timeoutMs=180000}){
  if(signal?.aborted)throw cancelled()
  const target=endpoint(profile,key),kind=target.kind
  const name=validateProviderModel(model===''||model===undefined?profile.model:model)
  requireThat(name&&!exposesKey(name,key),'请填写有效的模型 ID。')
  requireThat(kind!=='ollama'||!cloudModel(name),'本机 Ollama 仅支持本地模型。')
  requireThat(typeof prompt==='string'&&prompt.trim()&&prompt.length<=128000,'请填写有效且长度适当的讨论文本。')
  const input=key?prompt.replaceAll(key,'[已隐藏]'):prompt
  const messages=[{role:'user',content:input}]
  const route={openai:'/chat/completions',responses:'/responses',anthropic:'/messages',ollama:'/api/chat'}[kind]
  const payload=kind==='responses'?{model:name,input,stream:false,store:false}:
    {model:name,messages,stream:false,...(kind==='anthropic'?{max_tokens:4096}:{})}
  onEvent({kind:'activity',text:'正在等待文本答复'})
  const data=await request(target,key,route,payload,signal,timeoutMs)
  if(signal?.aborted)throw cancelled()
  let answer=decode(kind,data)
  requireThat(answer.length<=maxReply,'模型答复过长，未采用截断内容。')
  answer=answer.replace(/<\s*(think(?:ing)?|analysis|reasoning)\b[^>]*>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi,'')
  if(key)for(const secret of new Set([key,encodeURIComponent(key)]))answer=answer.replaceAll(secret,'[已隐藏]')
  const safe=redact(answer).trim()
  requireThat(safe,incomplete)
  requireThat(safe.length<=maxReply,'模型答复过长，已暂停。')
  report(kind,data,onEvent)
  return safe
}
