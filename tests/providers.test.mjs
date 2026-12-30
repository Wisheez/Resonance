import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {ProviderRegistry,vault} from '../providers.mjs'
import {Workspace} from '../workflow.mjs'

// No deployed profile, API account, CLI or network. Real DPAPI is tested only
// with generated values under the current Windows account.
const secret=()=>randomUUID().replaceAll('-','')
const meta={name:'论文助手',kind:'openai',baseUrl:'https://api.example.org/v1',model:'研究组/模型:8b'}
const local={name:'本机',kind:'ollama',baseUrl:'http://127.0.0.1:11434',model:'local:8b'}
const authz={phase:'round',prompt:'模拟问题',access:{web:false}}
const fixtureToken='opaque-fixture-'
const publicKeys=['baseUrl','hasKey','id','kind','model','name']
function checkSafe(data,...keys){
  const text=typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data)
  for(const value of keys)assert.ok(!text.includes(value),'private content reached an unauthorized surface')
}
function storage(t,close){
  const parent=realpathSync.native(tmpdir())
  const root=mkdtempSync(path.join(parent,'provider-test-'))
  const cwd=path.join(root,'隔离的研究项目')
  mkdirSync(cwd)
  t.after(()=>{
    close?.()
    assert.equal(path.dirname(realpathSync.native(root)),parent)
    assert.match(path.basename(root),/^provider-test-[a-z0-9]+$/i)
    rmSync(root,{recursive:true,force:true})
  })
  return {cwd,root,file:path.join(root,'test.sqlite')}
}
function fake(overrides={}){
  const secrets=new Map(),calls=[],lists=[]
  const deps={
    protect(mode,p,value){
      if(mode==='seal'){
        const token=fixtureToken+secret()
        secrets.set(token,{id:p.id,key:value})
        return token
      }
      const stored=secrets.get(value)
      if(!stored||stored.id!==p.id)throw Error('模拟保护校验失败')
      return stored.key
    },
    async models(args){lists.push(args);return ['模拟模型:1','模拟模型:2']},
    async run(args){
      calls.push(args)
      args.onEvent?.({kind:'usage',usage:{input:7,output:3,cached:null}})
      return '独立公开答复'
    },
    ...overrides,
  }
  return {deps,calls,lists}
}
const save=(registry,profile,key,id)=>registry.save({profile,key,confirmed:true,...(id?{id}:{})})
function host(t,deps={}){
  let workspace
  const {cwd,file}=storage(t,()=>workspace?.close())
  const log=[],cli=[]
  const boot=()=>{
    const providers=new ProviderRegistry(file,deps)
    workspace=new Workspace(file,m=>log.push(structuredClone(m)),{
      providers,detect:()=>({codex:'mock',agy:'mock',claude:'mock'}),
      runAgent:async args=>{cli.push(args);return '本机公开答复'},
      inspectRepo:async()=>({git:false}),snapshot:async()=>({}),changes:()=>({files:[],summary:'未变更'})
    })
  }
  boot()
  const latest=()=>log.findLast(e=>e.type==='task')?.task
  async function send(type,m={}){
    const r=latest()
    await workspace.handle({...(type.startsWith('room.')?{id:r?.id,rev:r?.rev}:{}),type,...m})
    return log.at(-1)
  }
  return {log,cli,send,cwd,file,latest,get workspace(){return workspace},restart(){workspace.close();boot()}}
}

test('provider edits preserve opaque identity, credentials survive restart and never appear in public profiles',async t=>{
  let r
  const {file}=storage(t,()=>r?.close())
  const f=fake()
  const first=secret(),second=secret(),db=file+'.providers.sqlite'
  r=new ProviderRegistry(file,f.deps)
  assert.deepEqual(r.list(),[])
  assert.equal(existsSync(db),false)
  const initial=save(r,{...meta,baseUrl:meta.baseUrl+'/'},first)
  assert.match(initial.id,/^api_[a-f0-9]{32}$/)
  assert.deepEqual(Object.keys(initial).sort(),publicKeys)
  assert.equal(initial.baseUrl,meta.baseUrl)
  assert.equal(initial.hasKey,true)
  checkSafe(r.list(),first,fixtureToken)
  initial.name='仅改变返回值'
  assert.equal(r.get(initial.id).name,meta.name)
  r.close()
  checkSafe(readFileSync(db),first)
  r=new ProviderRegistry(file,f.deps)
  assert.equal(r.list().length,1)
  const changed=save(r,{...meta,model:'model:updated'},'',initial.id)
  assert.equal(changed.id,initial.id)
  assert.equal(changed.hasKey,true)
  await r.run({...authz,agent:changed.id})
  assert.ok(f.calls.at(-1).key===first)
  assert.equal(f.calls.at(-1).model,changed.model)
  save(r,changed,second,changed.id)
  await r.run({...authz,agent:changed.id,model:'explicit-model'})
  assert.ok(f.calls.at(-1).key===second)
  assert.equal(f.calls.at(-1).model,'explicit-model')
  checkSafe(r.list(),first,second,fixtureToken)
  assert.throws(()=>r.remove({id:initial.id}),/确认/)
  r.remove({id:initial.id,confirmed:true})
  assert.equal(r.get(initial.id),null)
  r.close()
  checkSafe(readFileSync(db),first,second,fixtureToken)
  r=new ProviderRegistry(file,f.deps)
  assert.deepEqual(r.list(),[])
  const replacement=save(r,meta,second)
  assert.notEqual(replacement.id,initial.id)
  await assert.rejects(r.run({...authz,agent:initial.id}),/移除|不可用/)
})

test('registration enforces confirmation, unique names, reserved identities and immutable credentials destinations',async t=>{
  const f=fake(),r=new ProviderRegistry(':memory:',f.deps)
  t.after(()=>r.close())
  const key=secret()
  assert.throws(()=>r.save({profile:meta,key}),/确认/)
  assert.throws(()=>save(r,meta,''),/密钥/)
  for(const name of ['codex','CLAUDE','agy','Antigravity','主持人','所有人','api_trial','__proto__','constructor','bad name','<img>'])
    assert.throws(()=>save(r,{...meta,name},key))
  assert.throws(()=>save(r,{...meta,kind:'other'},key),/协议/)
  assert.throws(()=>save(r,{...meta,model:''},key),/模型/)
  assert.throws(()=>save(r,{...meta,model:key},key),e=>!e.message.includes(key))
  assert.throws(()=>save(r,{...meta,baseUrl:meta.baseUrl+'/'+key},key),e=>!e.message.includes(key))
  assert.throws(()=>save(r,{...local,model:'test:cloud'}),/云端|本地/)
  const row=save(r,meta,key)
  assert.throws(()=>save(r,{...meta,model:key},'',row.id),e=>!e.message.includes(key))
  for(const edits of [{name:'另一个名字'},{baseUrl:'https://another.example.org/v1'},{kind:'anthropic'}]){
    assert.throws(()=>save(r,{...meta,...edits},'',row.id),/绑定|更换/)
    await assert.rejects(r.models({id:row.id,profile:{...meta,...edits}}),/绑定|更换/)
  }
  assert.throws(()=>r.save({id:row.id,profile:meta,confirmed:true,forgetKey:true}),/密钥/)
  assert.throws(()=>r.save({id:row.id,profile:meta,confirmed:true,key,forgetKey:true}),/同时/)
  assert.throws(()=>save(r,meta,key),/名称/)
  assert.deepEqual(r.get(row.id),row)
  assert.equal(f.calls.length+f.lists.length,0)
  const machine=save(r,local,key)
  const cleared=r.save({profile:local,id:machine.id,confirmed:true,forgetKey:true})
  assert.equal(cleared.hasKey,false)
  await r.run({...authz,agent:machine.id})
  assert.equal(f.calls.at(-1).key,'')
  for(let i=0;i<10;i++)save(r,{...local,name:'本机'+i})
  assert.throws(()=>save(r,{...local,name:'超限'}),/12/)
})

test('model probing neither registers nor overwrites profiles and does not fall back to the CLI',async t=>{
  const f=fake(),h=host(t,f.deps),first=secret(),trial=secret()
  const models=await h.send('provider.models',{profile:{...meta,model:''},key:trial,request:'provider-1'})
  assert.equal(models.type,'provider.models')
  assert.equal(h.workspace.providers.list().length,0)
  assert.equal(existsSync(h.file+'.providers.sqlite'),false)
  const saved=await h.send('provider.save',{request:'provider-2',profile:meta,confirmed:true,key:first})
  assert.equal(saved.type,'provider.changed')
  assert.ok(saved.clients[saved.id])
  assert.equal(saved.providers.length,1)
  await h.send('provider.models',{request:'provider-3',profile:meta,id:saved.id,key:trial})
  await h.send('provider.models',{request:'provider-4',profile:meta,id:saved.id})
  assert.ok(f.lists[1].key===trial&&f.lists[2].key===first)
  const cat=await h.send('catalog',{members:[saved.id],request:'catalog-1'})
  assert.deepEqual(cat.models[saved.id],[meta.model])
  assert.equal(f.lists.length,3)
  assert.equal((await h.send('provider.save',{profile:meta,key:trial,request:'other',confirmed:true})).type,'error')
  assert.equal((await h.send('create',{advisor:saved.id,path:h.cwd,text:'测试任务'})).type,'error')
  assert.equal(h.cli.length+f.calls.length,0)
  h.restart()
  await h.send('ready')
  const init=h.log.findLast(m=>m.type==='init')
  assert.equal(init.providers[0].id,saved.id)
  checkSafe(h.log,first,trial,fixtureToken)
})

test('API requests are text-only, cancellable, and restricted to room rounds with no web tools',async t=>{
  const f=fake(),r=new ProviderRegistry(':memory:',f.deps)
  t.after(()=>r.close())
  const key=secret(),agent=save(r,meta,key).id
  for(const changes of [{phase:'execute'},{phase:'proposal'},{phase:'review'},{phase:'response'},
    {images:['mock.png']},{access:{web:true}},{access:{}}])
    await assert.rejects(r.run({...authz,agent,...changes}),/讨论文本/)
  await assert.rejects(r.run({...authz,agent,signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.equal(f.calls.length,0)
  await r.run({...authz,agent,images:[],cwd:'LOCAL-HIDDEN',files:['LOCAL-HIDDEN'],timeoutMs:111})
  const {key:given,profile,...data}=f.calls[0]
  assert.ok(given===key)
  assert.equal(data.timeoutMs,111)
  checkSafe({profile,data},key,'LOCAL-HIDDEN',fixtureToken)
})

test('public activity, disk history and exports omit service credentials; removed IDs cannot inherit new names',async t=>{
  const f=fake(),h=host(t,f.deps),key=secret()
  const saved=await h.send('provider.save',{request:'provider-1',confirmed:true,key,profile:meta})
  const id=saved.id
  const file=path.join(h.cwd,'研究材料.txt')
  writeFileSync(file,'私有摘录')
  await h.send('room.create',{text:'第一个公开问题',path:h.cwd,members:[id,'codex'],files:[file]})
  const r=h.latest()
  assert.equal(r.state,'listening')
  assert.equal(h.cli.length,1)
  assert.equal(f.calls.length,1)
  assert.ok(f.calls[0].key===key)
  assert.deepEqual(r.access[id],{project:false,web:false,history:false,sharedMemory:false,memberMemory:false})
  checkSafe(f.calls[0].prompt,h.cwd,'研究材料.txt','私有摘录','本机公开答复')
  assert.ok(r.entries.some(e=>e.who===id&&e.text==='独立公开答复'))
  assert.equal(r.memberNames[id],meta.name)
  assert.equal(r.calls.find(c=>c.who===id).usage.input,7)
  await h.send('room.next',{text:'@'+meta.name+' 只请你回应'})
  assert.equal(h.cli.length,1)
  assert.equal(f.calls.length,2)
  checkSafe(f.calls[1].prompt,'第一个公开问题','私有摘录','本机公开答复','研究材料.txt',h.cwd)
  await h.send('room.export',{format:'md'})
  const doc=h.log.findLast(e=>e.type==='roomFile')
  assert.ok(doc.text.includes(meta.name))
  h.restart()
  await h.send('ready')
  assert.equal(h.latest().id,r.id)
  const removed=await h.send('provider.remove',{request:'provider-2',id,confirmed:true})
  assert.ok(removed.removed&&!removed.clients[id])
  const replacement=await h.send('provider.save',{request:'provider-3',confirmed:true,key,profile:meta})
  assert.notEqual(replacement.id,id)
  const before=f.calls.length
  const denied=await h.send('room.next',{text:'@'+meta.name+' 测试旧身份'})
  assert.equal(denied.type,'error')
  assert.equal(f.calls.length,before)
  assert.equal(h.cli.length,1)
  checkSafe(h.log,key,fixtureToken)
  for(const suffix of ['','.rooms.sqlite','.providers.sqlite'])checkSafe(readFileSync(h.file+suffix),key)
})

test('a pending model query can be cancelled, errors are bounded to the request, and the lock is released',async t=>{
  const key=secret()
  let state='pending',signal
  const h=host(t,{...fake().deps,models:async args=>{
    signal=args.signal
    if(state==='fail')throw Error('模拟连接失败')
    if(state==='done')return ['ok']
    return new Promise(resolve=>signal.addEventListener('abort',()=>resolve(['stale']),{once:true}))
  }})
  const pending=h.send('provider.models',{profile:meta,key,request:'provider-2'})
  assert.equal(h.workspace.modelRequests.size,1)
  const blocked=await h.send('provider.save',{profile:meta,key,confirmed:true,request:'provider-3'})
  assert.equal(blocked.type,'error')
  await h.send('provider.cancel',{request:'provider-4'})
  assert.equal(signal.aborted,false)
  await h.send('provider.cancel',{request:'provider-2'})
  await pending
  assert.equal(signal.aborted,true)
  assert.equal(h.workspace.modelRequests.size,0)
  assert.ok(!h.log.some(e=>e.type==='provider.models'&&e.request==='provider-2'))
  state='fail'
  const failure=await h.send('provider.models',{profile:meta,key,request:'provider-5'})
  assert.equal(failure.type,'error')
  assert.equal(failure.request,'provider-5')
  state='done'
  const ok=await h.send('provider.models',{profile:meta,key,request:'provider-6'})
  assert.deepEqual(ok.models,['ok'])
  checkSafe(h.log,key,fixtureToken)
})

test('room stop aborts the single pending API call; retry keeps its registered identity and a protected key',async t=>{
  const started=Promise.withResolvers()
  const key=secret()
  let attempts=0
  const h=host(t,{...fake().deps,run:async({signal,key:actual})=>{
    assert.ok(actual===key)
    attempts++
    if(attempts===1){
      started.resolve(signal)
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('用户停止')),{once:true}))
    }
    if(attempts===2)throw Error('模拟连接失败')
    return '有效答复'
  }})
  const id=(await h.send('provider.save',{request:'provider-1',confirmed:true,key,profile:meta})).id
  const run=h.send('room.create',{text:'模拟取消',path:h.cwd,members:[id]})
  const signal=await started.promise
  const denied=await h.send('provider.remove',{request:'provider-2',confirmed:true,id})
  assert.equal(denied.type,'error')
  await h.send('stop',{id:h.latest().id})
  await run
  assert.equal(signal.aborted,true)
  assert.equal(h.latest().state,'halted')
  await h.send('room.retry')
  assert.equal(h.latest().state,'halted')
  await h.send('room.retry')
  assert.equal(h.latest().state,'listening')
  assert.equal(h.latest().entries.filter(e=>e.kind==='answer').length,1)
  assert.equal(attempts,3)
  assert.equal(h.cli.length,0)
  checkSafe(h.log,key,fixtureToken)
})

test('invalid stored rows are ignored without affecting valid profiles',t=>{
  let r
  const {file}=storage(t,()=>r?.close()),f=fake()
  r=new ProviderRegistry(file,f.deps)
  const good=save(r,local)
  r.close()
  const db=new DatabaseSync(file+'.providers.sqlite')
  try{
    const statement=db.prepare('INSERT INTO endpoints VALUES(?,?,?,?,?,?)')
    const put=(...args)=>statement.run(...args)
    put('bad','恶意编号','openai','https://api.example.org/v1','sample','opaque')
    put('api_'+secret(),'错误协议','invalid','https://api.example.org/v1','sample','opaque')
    put('api_'+secret(),'缺少密钥','openai','https://api.example.org/v1','sample','')
    put('api_'+secret(),'非本机','ollama','http://192.168.0.10','sample','')
  }finally{db.close()}
  r=new ProviderRegistry(file,f.deps)
  assert.deepEqual(r.list(),[good])
})

test('short placeholders cannot damage formulas, and credentials never appear in model lists or replies',async t=>{
  const key=secret().slice(0,8)
  const model='fixture-model'
  const formula='函数 y = 2x + 1，取 x = 5 时 y = 11。'
  let requests=0
  const localServer=createServer((request,response)=>{
    requests++
    request.resume()
    response.writeHead(200,{'Content-Type':'application/json'})
    response.end(JSON.stringify(request.method==='GET'?{data:[{id:key},{id:model+'-'+key},{id:model}]}:
      {choices:[{finish_reason:'stop',message:{role:'assistant',content:formula+' '+key}}]}))
  })
  localServer.listen(0,'127.0.0.1')
  await once(localServer,'listening')
  t.after(()=>{localServer.closeAllConnections();localServer.close()})
  const registry=new ProviderRegistry(':memory:',{protect:fake().deps.protect})
  t.after(()=>registry.close())
  const profile={...meta,model,baseUrl:'http://127.0.0.1:'+localServer.address().port+'/v1'}
  for(const short of ['x','1234567']){
    assert.throws(()=>save(registry,profile,short),/8/)
    await assert.rejects(registry.models({profile,key:short}),/8/)
  }
  assert.equal(requests,0)
  const p=save(registry,profile,key)
  const names=await registry.models({id:p.id,profile})
  assert.ok(names.length===1&&names[0]===model)
  const text=await registry.run({...authz,agent:p.id})
  assert.ok(text.includes(formula))
  checkSafe(text,key)
})

test('legacy short credentials remain editable by ID but cannot be reused, listed as models or sent',async t=>{
  let r
  const {file}=storage(t,()=>r?.close())
  const f=fake()
  const first=new ProviderRegistry(file,f.deps)
  const db=first.database()
  const rows=[local,meta].map(profile=>{
    const row={...profile,id:'api_'+secret()}
    const sealed=f.deps.protect('seal',row,'x')
    db.prepare('INSERT INTO endpoints VALUES(?,?,?,?,?,?)').run(row.id,row.name,row.kind,row.baseUrl,row.model,sealed)
    return row
  })
  first.close()
  r=new ProviderRegistry(file,f.deps)
  for(const row of rows){
    const {id}=row
    assert.equal(r.get(id).hasKey,true)
    await assert.rejects(r.run({...authz,agent:id}),/8/)
    await assert.rejects(r.models({id,profile:row}),/8/)
    assert.throws(()=>save(r,row,'',id),/8/)
    assert.equal(r.get(id).id,id)
  }
  assert.equal(f.lists.length+f.calls.length,0)
  const [machine,remote]=rows
  const cleared=r.save({id:machine.id,profile:machine,confirmed:true,forgetKey:true})
  assert.equal(cleared.id,machine.id)
  assert.equal(cleared.hasKey,false)
  assert.throws(()=>r.save({id:remote.id,profile:remote,confirmed:true,forgetKey:true}),/密钥/)
  const replacement=secret()
  const fixed=save(r,{...remote,model:'updated:model'},replacement,remote.id)
  assert.equal(fixed.id,remote.id)
  r.close()
  r=new ProviderRegistry(file,f.deps)
  await r.run({...authz,agent:machine.id})
  assert.equal(f.calls.at(-1).key,'')
  await r.run({...authz,agent:remote.id})
  assert.ok(f.calls.at(-1).key===replacement)
  checkSafe(r.list(),replacement,fixtureToken)
})

const dpapiAvailable=process.platform==='win32'&&existsSync(path.join(import.meta.dirname,'..','runtime','ProviderVault.exe'))
test('real Windows DPAPI round trip binds the ciphertext to endpoint identity and persists across restart',
  {skip:dpapiAvailable?false:'Requires a Windows build with runtime/ProviderVault.exe'},async t=>{
  let r
  const {file}=storage(t,()=>r?.close())
  const key=secret()
  const profile={...meta,id:'api_'+secret()}
  const encrypted=vault('seal',profile,key)
  checkSafe(encrypted,key)
  assert.ok(vault('open',profile,encrypted)===key)
  for(const change of [{kind:'responses'},{id:'api_'+secret()},{baseUrl:'https://other.example.org/v1'}])
    assert.throws(()=>vault('open',{...profile,...change},encrypted),err=>!err.message.includes(key))
  assert.throws(()=>vault('open',profile,'invalid-ciphertext'),err=>!err.message.includes(key))
  const request=async args=>{assert.ok(args.key===key);return 'ok'}
  r=new ProviderRegistry(file,{run:request})
  const item=save(r,meta,key)
  r.close()
  checkSafe(readFileSync(file+'.providers.sqlite'),key)
  r=new ProviderRegistry(file,{run:request})
  assert.equal(await r.run({...authz,agent:item.id}),'ok')
  checkSafe(r.list(),key,encrypted)
})
