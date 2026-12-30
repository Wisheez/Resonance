import assert from 'node:assert/strict'
import {test} from 'node:test'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import {once} from 'node:events'
import {normalizeBaseUrl,validateProviderModel,listModels,runProvider} from '../provider-http.mjs'

// Never use a configured account, environment key, DNS resolver or external host.
const key='local-fixture-value-41'
const prompt='只回答示例中的问题。'
const model='研究组/Qwen_3.5:8b'
const openai={choices:[{finish_reason:'stop',message:{role:'assistant',content:'答复'}}],
  usage:{prompt_tokens:9,completion_tokens:4,prompt_tokens_details:{cached_tokens:2}}}
const responses={status:'completed',output:[{type:'reasoning',summary:[{text:'HIDDEN'}]},
  {type:'message',status:'completed',role:'assistant',content:[{type:'output_text',text:'答复'}]}],
  usage:{input_tokens:9,output_tokens:4,input_tokens_details:{cached_tokens:2}}}
const anthropic={type:'message',role:'assistant',stop_reason:'end_turn',
  content:[{type:'thinking',thinking:'HIDDEN'},{type:'text',text:'答复'}],
  usage:{input_tokens:9,output_tokens:4,cache_read_input_tokens:2}}
const ollama={message:{role:'assistant',content:'答复',thinking:'HIDDEN'},done:true,done_reason:'stop',
  prompt_eval_count:9,eval_count:4}
const cases={openai,responses,anthropic,ollama}
function json(res,data,status=200){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(data))
}
async function local(t){
  const mock={requests:[],respond:(_req,res)=>json(res,openai)}
  const server=http.createServer(async(req,res)=>{
    const data=[]
    for await(const bytes of req)data.push(bytes)
    const body=data.length?JSON.parse(Buffer.concat(data).toString()):null
    mock.requests.push({url:req.url,method:req.method,headers:req.headers,body})
    mock.respond(req,res)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  mock.profile=(kind='openai')=>({kind,model,id:'fixture',name:'模拟',baseUrl:base+(kind==='ollama'?'':'/v1')})
  t.after(()=>{server.closeAllConnections();server.close()})
  return mock
}

test('API root validation allows canonical public TLS or exact loopback only',()=>{
  for(const kind of Object.keys(cases)){
    assert.equal(normalizeBaseUrl('http://127.0.0.1:11434/',kind),'http://127.0.0.1:11434')
    assert.equal(normalizeBaseUrl('http://[::1]:11434',kind),'http://[::1]:11434')
    assert.equal(normalizeBaseUrl('HTTP://LOCALHOST:11434/',kind),'http://localhost:11434')
  }
  assert.equal(normalizeBaseUrl('http://localhost:11434/api/','ollama'),'http://localhost:11434')
  assert.throws(()=>normalizeBaseUrl('http://localhost:11434/api/api','ollama'))
  assert.equal(normalizeBaseUrl('https://Api.Example.COM:443/foo/bar/v1/','responses'),'https://api.example.com/foo/bar/v1')
  for(const input of [
    'ftp://example.org/v1','file:///c:/folder','javascript:alert(1)','http://api.example.org/v1',
    'https://127.0.0.2','http://127.1','http://127.0.0.01','http://0x7f000001','http://2130706433',
    'https://[0:0:0:0:0:0:0:1]','http://[::ffff:127.0.0.1]','https://[::ffff:7f00:1]',
    'https://[fe80::1]','https://[fd00:ec2::254]','https://[2001:db8::1]','https://[2002:a00:1::1]',
    'https://192.168.1.8','https://10.0.0.1','https://172.31.1.4','https://100.100.100.200',
    'https://169.254.169.254','https://168.63.129.16','https://internal.local','https://metadata.google.internal',
    'https://x.localhost','https://localhost.','https://localhost:00080','https://localhost:65536',
    'https://user:secret@example.com','https://@example.com','https://example.com/v1?','https://example.com#',
    'https://example.com/v1/../v1','https://example.com/%2e%2e','https://example.com/v1%2Fa',
    'https://example.com\\evil','https://example.com:80//v1','https://example.com\r\nX-Test: hi',
    'https://example.com/v1/chat/completions','https://example.com/v1/models','https://example.com/v1/responses',
    'https://example.com/v1/messages','https://example.com/api/chat','https://example.com/api/tags',
    null,undefined,{},''
  ])assert.throws(()=>normalizeBaseUrl(input,'openai'),e=>!e.message.includes('secret'),String(input))
  assert.throws(()=>normalizeBaseUrl('https://example.org','ollama'),/本机/)
  assert.throws(()=>normalizeBaseUrl('http://localhost','other'),/协议/)
})

test('model IDs support tags, hierarchical names and Chinese but never paths or credential-shaped values',()=>{
  for(const valid of ['',model,'_my-model','qwen:14b','foo/bar:model-v3','中文','a'.repeat(128)])
    assert.equal(validateProviderModel(valid),valid)
  for(const bad of ['..','a/../b','a././b','a//b','../secret','/abc','abc/','foo\\bar','--flag','x\n',':v2','abc..def',
    'a'.repeat(129),'sk-example-fake-token-123456',false,{},7])
    assert.throws(()=>validateProviderModel(bad),/模型/)
})

test('model discovery is GET-only, protocol-specific, bounded, unique and credential-free',async t=>{
  const mock=await local(t)
  for(const kind of Object.keys(cases)){
    mock.respond=(_req,res)=>json(res,kind==='ollama'?{models:[
      {name:model},{name:model},{model:'beta:8b'},{name:'x:cloud'},{name:'remote',remote_host:'HIDDEN'},
      {name:'test:14b-cloud'},{name:key},{name:'../secret'}]}:
      {data:[{id:model},{id:model},{id:'beta:8b'},{id:key},{id:'../bad'},{id:null}]})
    const ids=await listModels({profile:mock.profile(kind),key})
    assert.deepEqual(ids,[model,'beta:8b'])
    const call=mock.requests.at(-1)
    assert.equal(call.method,'GET')
    assert.equal(call.body,null)
    assert.equal(call.url,kind==='ollama'?'/api/tags':'/v1/models')
    assert.equal(call.headers[kind==='anthropic'?'x-api-key':'authorization'],kind==='anthropic'?key:'Bearer '+key)
  }
  mock.respond=(_req,res)=>json(res,{data:Array.from({length:300},(_,i)=>({id:'model-'+i}))})
  assert.equal((await listModels({profile:mock.profile()})).length,200)
})

test('all chat protocols use a single stateless text request and only report final public content and usage',async t=>{
  const mock=await local(t)
  for(const [kind,result] of Object.entries(cases)){
    mock.respond=(_req,res)=>json(res,result)
    const events=[]
    const profile=mock.profile(kind)
    profile.private='/HIDDEN/folder/path'
    const text=await runProvider({profile,key,model:'override:v2',prompt,onEvent:e=>events.push(e),images:['private.png'],cwd:'private'})
    assert.equal(text,'答复')
    assert.deepEqual(events.filter(e=>e.kind==='usage').map(e=>e.usage),[{input:9,output:4,cached:kind==='ollama'?null:2}])
    assert.doesNotMatch(JSON.stringify(events),/HIDDEN|local-fixture/)
    const {method,url,headers,body}=mock.requests.at(-1)
    assert.equal(method,'POST')
    assert.equal(url,{openai:'/v1/chat/completions',responses:'/v1/responses',anthropic:'/v1/messages',ollama:'/api/chat'}[kind])
    assert.equal(body.model,'override:v2')
    assert.equal(body.stream,false)
    if(kind==='responses'){assert.equal(body.input,prompt);assert.equal(body.store,false)}
    else assert.deepEqual(body.messages,[{role:'user',content:prompt}])
    if(kind==='anthropic'){
      assert.equal(headers['x-api-key'],key)
      assert.equal(headers['anthropic-version'],'2023-06-01')
      assert.equal(headers.authorization,undefined)
      assert.ok(body.max_tokens>0)
    }else assert.equal(headers.authorization,'Bearer '+key)
    assert.doesNotMatch(JSON.stringify(body),/HIDDEN|local-fixture|private|tool|file|cwd|image/)
  }
  assert.equal(mock.requests.length,4)
})

test('local keyless inference, reasoning suppression and literal key masking',async t=>{
  const mock=await local(t)
  const profile={...mock.profile(),baseUrl:mock.profile().baseUrl.replace('127.0.0.1','localhost')}
  assert.equal(await runProvider({profile,prompt}),'答复')
  assert.equal(mock.requests[0].headers.authorization,undefined)
  mock.respond=(_req,res)=>json(res,{choices:[{finish_reason:'stop',message:{
    content:'<think>HIDDEN</think>有效 '+key+' '+key+' <analysis>HIDDEN</analysis>',reasoning_content:'HIDDEN'}}],
    usage:{prompt_tokens:-1,completion_tokens:4}})
  const events=[]
  const text=await runProvider({profile,prompt:prompt+key,key,onEvent:e=>events.push(e)})
  assert.doesNotMatch(JSON.stringify(mock.requests.at(-1).body),/local-fixture/)
  assert.match(text,/有效/)
  assert.doesNotMatch(text,/HIDDEN|local-fixture/)
  assert.equal(events.some(e=>e.kind==='usage'),false)
})

test('tools, incomplete outputs, refusals and private-only responses do not count as success',async t=>{
  const mock=await local(t)
  for(const [kind,result] of [
    ['openai',{choices:[{finish_reason:'stop',message:{content:'text',tool_calls:[{name:'HIDDEN'}]}}]}],
    ['openai',{choices:[{finish_reason:'length',message:{content:'truncated'}}]}],
    ['openai',{choices:[{finish_reason:'stop',message:{content:'<thinking>HIDDEN</thinking>'}}]}],
    ['responses',{...responses,output:[...responses.output,{type:'function_call',arguments:'HIDDEN'}]}],
    ['responses',{...responses,status:'incomplete'}],
    ['anthropic',{...anthropic,content:[{type:'tool_use',input:'HIDDEN'}]}],
    ['anthropic',{...anthropic,stop_reason:'max_tokens'}],
    ['ollama',{...ollama,message:{content:'text',tool_calls:[{name:'HIDDEN'}]}}],
    ['ollama',{...ollama,done:false}],
  ]){
    mock.respond=(_req,res)=>json(res,result)
    const emitted=[]
    await assert.rejects(runProvider({profile:mock.profile(kind),prompt,onEvent:e=>emitted.push(e)}),
      e=>/纯文本|工具调用|完整/.test(e.message)&&!e.message.includes('HIDDEN'))
    assert.equal(emitted.some(e=>e.kind==='usage'),false)
  }
})

test('no redirect, no raw server errors, no invalid media, bounded response sizes',async t=>{
  const mock=await local(t)
  const profile=mock.profile()
  const bad=e=>!e.message.includes('HIDDEN')&&!e.message.includes(key)&&!e.message.includes('127.0.0.1')
  for(const code of [301,302,303,307,308,400,401,403,404,413,429,500]){
    const before=mock.requests.length
    mock.respond=(_req,res)=>{
      res.setHeader('Location',profile.baseUrl+'/SHOULD-NOT-FOLLOW')
      json(res,{error:'HIDDEN'+key},code)
    }
    await assert.rejects(runProvider({profile,prompt,key}),e=>bad(e)&&(code>=400||/重定向/.test(e.message)))
    assert.equal(mock.requests.length,before+1)
  }
  for(const handler of [
    (_req,res)=>json(res,{error:{message:'HIDDEN '+key}}),
    (_req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<html>HIDDEN</html>')},
    (_req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end('HIDDEN'+key)},
    (_req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.write('x'.repeat(2*1024*1024));res.end('HIDDEN')},
    (_req,res)=>json(res,{choices:[{finish_reason:'stop',message:{content:'x'.repeat(64001)}}]}),
  ]){
    mock.respond=handler
    await assert.rejects(runProvider({profile,prompt,key}),bad)
  }
})

test('timeouts and aborts settle pending requests and never retry',async t=>{
  const mock=await local(t)
  const profile=mock.profile()
  mock.respond=()=>{}
  await assert.rejects(runProvider({profile,prompt,timeoutMs:40}),/超时/)
  const ac=new AbortController()
  const pending=runProvider({profile,prompt,signal:ac.signal})
  setTimeout(()=>ac.abort(),30)
  await assert.rejects(pending,{name:'AbortError'})
  const count=mock.requests.length
  await assert.rejects(listModels({profile,signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.equal(mock.requests.length,count)
})

test('invalid profiles and keys fail locally before sending any credentials',async t=>{
  const mock=await local(t)
  for(const short of ['x','1234567']){
    await assert.rejects(runProvider({profile:mock.profile(),prompt,key:short}),/8/)
    await assert.rejects(listModels({profile:mock.profile(),key:short}),/8/)
  }
  for(const invalid of ['any:cloud','q:4b-cloud','example/cloud','q:CLOUD']){
    await assert.rejects(runProvider({profile:mock.profile('ollama'),model:invalid,prompt}),/本地模型/)
  }
  await assert.rejects(runProvider({profile:mock.profile(),prompt,key:key+'\r\nHeader: injected'}),/密钥/)
  await assert.rejects(runProvider({profile:{...mock.profile(),baseUrl:'https://api.example.org/v1'},prompt}),/密钥/)
  await assert.rejects(runProvider({profile:{...mock.profile(),model:''},prompt}),/模型/)
  await assert.rejects(runProvider({profile:mock.profile(),prompt:'a'.repeat(128001)}),/输入|文本/)
  assert.equal(mock.requests.length,0)
})

test('remote DNS answers are checked and pinned to a public address before connecting',async t=>{
  let resolverCalls=0,answers,result
  t.mock.method(dns,'lookup',(_name,_options,cb)=>{resolverCalls++;cb(null,answers)})
  t.mock.method(https,'request',(url,options)=>{
    options.lookup(url.hostname,{},(error,address,family)=>{
      result={url,options,error,address,family}
    })
    throw Error('HIDDEN mock stop before socket')
  })
  for(const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.0.1','fd00::1','::1','::ffff:127.0.0.1',null]){
    answers=[{address:'93.184.216.34',family:4}]
    if(ip)answers.push({address:ip,family:ip.includes(':')?6:4})
    const before=resolverCalls
    result=null
    await assert.rejects(listModels({profile:{kind:'openai',baseUrl:'https://api.example.org/v1'},key}),/无法连接/)
    assert.equal(resolverCalls,before+1)
    assert.equal(result.url.hostname,'api.example.org')
    assert.equal(result.options.agent,false)
    assert.equal(result.options.rejectUnauthorized,true)
    assert.equal(result.options.autoSelectFamily,false)
    if(!ip){
      assert.ifError(result.error)
      assert.equal(result.address,answers[0].address)
      assert.equal(result.family,4)
    }else assert.match(result.error?.message,/内网/)
  }
})
