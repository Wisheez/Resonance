'use strict'
// This page only receives public connection metadata. Network and vault access
// are in the host, never in the webview, presets, drafts or localStorage.
const Providers=(()=>{
  const protocols={
    openai:['OpenAI 兼容 · Chat Completions','https://api.openai.com/v1','本机 LM Studio 可填 http://127.0.0.1:1234/v1'],
    responses:['OpenAI · Responses','https://api.openai.com/v1','使用 Responses 的基础地址，省略 /responses'],
    anthropic:['Anthropic · Messages','https://api.anthropic.com/v1','使用 Messages 的基础地址，省略 /messages'],
    ollama:['Ollama · 本机','http://127.0.0.1:11434','仅限本机回环服务，请先在本机安装模型']
  }
  const saved=new Map(),catalog=new Map()
  const is=id=>typeof id==='string'&&/^api_[0-9a-f]{32}$/.test(id)
  const get=id=>saved.get(id)
  const list=()=>[...saved.values()]
  const models=id=>catalog.get(id)||[]
  const label=(id,t)=>get(id)?.name||((t?.memberNames?.[id]||'API 成员')+'（已移除）')
  const description=id=>{
    const p=get(id)
    return p?[protocols[p.kind][0],p.model,p.baseUrl].join(' · '):'连接已移除，请在成员管理中重新选择。'
  }
  const avatar=id=>'<span class="ava api-avatar '+(get(id)?.kind||'removed')+'">'+icon(get(id)?.kind==='ollama'?'laptop':'layers')+'</span>'
  let unavailable=false,serial=0,waiting=null,fromMembers=null
  function sync(m){
    if(!Array.isArray(m.providers))return
    saved.clear()
    for(const {id,name,model,kind,baseUrl,hasKey} of m.providers)
      if(is(id)&&Object.hasOwn(protocols,kind))saved.set(id,{id,name,model,kind,baseUrl,hasKey})
    for(const id of catalog.keys())if(!saved.has(id))catalog.delete(id)
    unavailable=!!m.providerError
  }
  const btn=(id,text,cls='subtle',sym='')=>'<button type="button" id="'+id+'" class="'+cls+'">'+(sym?icon(sym):'')+text+'</button>'
  function cancel(){
    if(waiting?.kind==='models')send('provider.cancel',{request:waiting.request})
    waiting=null
    if($('apiKey'))$('apiKey').value=''
  }
  function display(title,body,actions){
    cancel()
    modal(title,'<div id="apiPanel">'+body+'<div role="status" id="apiStatus"></div></div>',null)
    const dialog=$('modal')
    dialog.querySelector('footer').innerHTML=actions
    dialog.querySelector('.dialogBody').scrollTop=0
  }
  function leave(){
    cancel()
    $('modal').close()
    if(fromMembers)join()
  }
  function join(id){
    const source=fromMembers
    fromMembers=null
    if(!Room.visible()||source&&(source.t?.id!==task?.id||source.t?.rev!==task?.rev||!task&&source.cwd!==Room.currentFolder()))
      return toast('请在要使用的讨论中打开成员管理。')
    Members.editor(task,id,source?.chosen)
  }
  function open(id=null,source=null){
    if(busy)return toast('请先等当前操作完成，再调整连接。')
    Modes.cancel()
    Modes.refresh(task?.cwd||Room.currentFolder(),task?.mode==='room'?task:null)
    fromMembers=source
    if(unavailable)return modal('无法读取连接','<p>请备份并检查本机服务配置库。其他客户端仍可使用。</p>',null)
    if(id&&get(id))return edit(get(id))
    if(!saved.size&&!id)return edit()
    home()
  }
  function home(highlight){
    const canJoin=Room.visible()&&(!task||task.state==='listening')
    const rows=list().map(p=>'<div class="api-row'+(p.id===highlight?' fresh':'')+'">'+
      '<button type="button" data-api-edit="'+p.id+'" title="'+esc(description(p.id))+'">'+avatar(p.id)+
      '<span><b>'+esc(p.name)+'</b><small>'+esc(p.model)+' · '+esc(new URL(p.baseUrl).host)+'</small></span>'+icon('pen')+'</button>'+
      (canJoin?'<button type="button" class="mild" data-api-join="'+p.id+'">加入讨论</button>':'')+'</div>').join('')
    display('API 与本地模型',
      '<div class="api-caption"><span>已保存的连接</span><span>'+saved.size+' / 12</span></div>'+
      (rows||'<p>还没有连接。可接入本机 Ollama 或使用密钥连接远程模型。</p>')+
      '<p class="api-note">'+icon('shield')+'<span>仅参与文本讨论。默认只发送本轮问题、主动引用和角色要求。可在「团队与权限」中开放历史、记忆或附件文字。'+(canJoin?'':'请在发起讨论或等待发言时选择成员。')+'</span></p>',
      btn('apiClose',fromMembers?'返回成员':'完成')+btn('apiNew','添加连接','primary','plus'))
    $('apiClose').onclick=leave
    $('apiNew').disabled=saved.size>=12
    $('apiNew').onclick=()=>edit()
    $('apiPanel').onclick=e=>{
      const row=e.target.closest('button')
      if(row?.dataset.apiEdit)edit(get(row.dataset.apiEdit))
      if(row?.dataset.apiJoin)join(row.dataset.apiJoin)
    }
    $('apiPanel').querySelector('.fresh')?.scrollIntoView({block:'nearest'})
  }
  function status(text,bad=false){
    const s=$('apiStatus')
    s.textContent=text
    s.classList.toggle('bad',bad)
    if(text)s.scrollIntoView({block:'nearest'})
  }
  function request(kind,args){
    if(waiting)return
    const request='provider-'+(++serial)
    const panel=$('apiPanel')
    waiting={kind,request,panel,enable:[...$('modal').querySelectorAll('#apiPanel :enabled,footer button:enabled')]}
    waiting.enable.forEach(el=>el.disabled=true)
    status(kind==='models'?'正在查询模型列表…':'正在更新本机配置…')
    send('provider.'+kind,{request,...args})
  }
  function remove(p){
    display('移除「'+p.name+'」？','<p>将从本机移除该连接和保存的密钥。已有记录与专属记忆将保留，使用此成员的讨论需重新选择成员。同名新连接也不会继承原身份。</p>',
      btn('apiBack','取消')+btn('apiRemove','确认移除','red'))
    $('apiBack').onclick=()=>home()
    $('apiRemove').onclick=()=>request('remove',{id:p.id,confirmed:true})
  }
  const local=url=>{try{return ['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname)}catch{return false}}
  function setOptions(values){
    const el=$('apiModels')
    el.replaceChildren()
    for(const name of values){
      const item=document.createElement('option');item.value=name;el.append(item)
    }
  }
  function edit(p=null){
    const lock=p?' disabled':''
    const kinds=Object.entries(protocols).map(([id,[text]])=>'<option value="'+id+'"'+(p?.kind===id?' selected':'')+'>'+text+'</option>').join('')
    display(p?'编辑连接':'添加连接',
      '<div class="api-grid"><label>成员名<input id="apiName" placeholder="例如  数据评审" maxlength="20" autocomplete="off"'+lock+'></label>'+
      '<label>接口协议<select id="apiKind"'+lock+'>'+kinds+'</select></label></div>'+
      '<label>基础地址<input id="apiUrl" spellcheck="false" maxlength="1024" autocomplete="off"'+lock+'></label><small id="apiHint"></small>'+
      '<label>API 密钥<input type="password" id="apiKey" maxlength="8192" autocomplete="off" spellcheck="false"></label>'+
      (p?.hasKey&&local(p.baseUrl)?'<label class="r-check"><input type="checkbox" id="apiForget">移除已保存的本机密钥</label>':'')+
      '<label for="apiModel">默认模型 ID</label><div class="api-picker"><input id="apiModel" list="apiModels" placeholder="手动输入或从列表选择" maxlength="128" autocomplete="off" spellcheck="false">'+
      '<datalist id="apiModels"></datalist>'+btn('apiFetch','获取模型','mild','redo')+'</div>'+
      '<p class="api-note">'+icon('shield')+'<span>获取模型会向此地址查询列表，并发送已填写或保存的密钥。请先核对地址。保存仅写入本机，密钥由 Windows 当前账户加密。'+(p?'更换名称、协议或地址请新建连接。':'')+'</span></p>',
      (p?btn('apiDelete','移除','subtle','trash')+'<span class="spacer"></span>':'')+
      btn('apiBack',saved.size?'返回':'取消')+btn('apiSave','保存连接','primary'))
    const kind=$('apiKind'),url=$('apiUrl'),model=$('apiModel'),key=$('apiKey'),name=$('apiName')
    if(p){
      name.value=p.name;url.value=p.baseUrl;model.value=p.model
      setOptions(models(p.id))
      $('apiDelete').onclick=()=>remove(p)
    }
    function hint(){
      const [,base,help]=protocols[kind.value]
      url.placeholder=base
      $('apiHint').textContent=help
      key.placeholder=p?.hasKey?'已加密保存，留空保留原密钥':local(url.value)?'本机可留空，密钥至少 8 位':'输入至少 8 位的服务密钥'
    }
    const reset=()=>{setOptions([]);status('');hint()}
    kind.onchange=()=>{
      key.value='';model.value=''
      url.value=kind.value==='ollama'?protocols.ollama[1]:''
      reset()
    }
    url.oninput=()=>{key.value='';reset()}
    key.oninput=reset
    if($('apiForget'))$('apiForget').onchange=e=>{key.value='';key.disabled=e.target.checked;reset()}
    $('apiBack').onclick=()=>saved.size?home():leave()
    function submit(lookup){
      if(key.value&&key.value.length<8)return status('密钥至少 8 位。本机服务不需要密钥时请留空。',true)
      if(!lookup&&!name.value.trim())return status('请填写独立的成员名称。',true)
      if(!url.value.trim())return status('请填写并核对基础地址。',true)
      if(!lookup&&!model.value.trim())return status('请填写模型 ID 或先获取列表。',true)
      const profile={kind:kind.value,baseUrl:url.value.trim(),name:name.value.trim()||'测试连接',model:lookup?'':model.value.trim()}
      request(lookup?'models':'save',{profile,key:key.value,forgetKey:!!$('apiForget')?.checked,...(p?{id:p.id}:{}),confirmed:!lookup})
    }
    $('apiFetch').onclick=()=>submit(true)
    $('apiSave').onclick=()=>submit(false)
    hint()
    ;(p?model:name).focus()
  }
  function receive(m){
    if(!['provider.changed','provider.models','error'].includes(m.type)||!/^provider-\d+$/.test(m.request))return false
    const current=waiting?.request===m.request&&$('modal').open&&$('apiPanel')===waiting.panel
    if(m.type==='provider.changed'){
      updateClients(m)
      if(!task&&Room.visible())Room.refresh()
      if(m.removed){
        catalog.delete(m.id)
        if(task?.mode==='room'&&task.members?.includes(m.id))Room.show(task,true)
      }
    }
    if(!current)return true
    waiting.enable.forEach(el=>el.disabled=false)
    waiting=null
    if(m.type==='error'){status(m.message,true);return true}
    if(m.type==='provider.models'){
      setOptions(m.models)
      if(m.models.length===1&&!$('apiModel').value)$('apiModel').value=m.models[0]
      status(m.models.length?'已获取 '+m.models.length+' 个模型。可从输入框的下拉列表选择。':'未列出模型，请手动填写模型 ID。')
      $('apiModel').focus()
    }else{
      if(!m.removed)catalog.set(m.id,Array.from($('apiModels').options,o=>o.value))
      home(m.id)
      status(m.removed?'已移除连接。':'已保存。加入讨论并确认成员后生效。')
    }
    return true
  }
  document.getElementById('modal').addEventListener('close',()=>{
    if(!$('modal').open){cancel();fromMembers=null}
  })
  return {is,get,label,list,models,sync,open,receive,avatar,description}
})()
