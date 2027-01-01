'use strict'
// The sidebar never owns the working directory of an existing discussion.
// User-defined group names, folds, and manual filing are local display preferences.
const Projects=(()=>{
  const storageKey='resonance.projects.v1'
  const loose=':standalone'
  const keyOf=path=>path?path.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase():loose
  const independent=t=>t.mode==='room'&&!!t.standalone
  const roots=new Map(), folded=new Set(), filed=new Map()
  let picking=false,request=null,serial=0,folderMenu=null,items=new Map(),lastSelected=null
  function load(){
    try{
      const data=JSON.parse(localStorage.getItem(storageKey)||'{}')
      if(Array.isArray(data.roots))for(const item of data.roots){
        if(typeof item?.cwd!=='string'||!/^[a-z]:[\\/]/i.test(item.cwd))continue
        roots.set(keyOf(item.cwd),{cwd:item.cwd,alias:typeof item.alias==='string'?item.alias.slice(0,100):'',
          pinned:!!item.pinned,added:Number(item.added)||0})
      }
      if(Array.isArray(data.folded))for(const key of data.folded)if(typeof key==='string')folded.add(key)
      if(Array.isArray(data.filed))for(const pair of data.filed){
        if(Array.isArray(pair)&&typeof pair[0]==='string'&&typeof pair[1]==='string')filed.set(...pair.slice(0,2))
      }
    }catch{}
  }
  load()
  function save(){
    try{localStorage.setItem(storageKey,JSON.stringify({roots:[...roots.values()],folded:[...folded],filed:[...filed]}))}
    catch{toast('无法保存侧栏偏好，当前窗口仍可使用。')}
  }
  function store(cwd){
    const key=keyOf(cwd)
    if(!roots.has(key))roots.set(key,{cwd,alias:'',added:0,pinned:false})
    return roots.get(key)
  }
  function groups(){
    const map=new Map()
    function group(cwd){
      const key=keyOf(cwd)
      if(!map.has(key)){
        const info=roots.get(key)
        map.set(key,{key,cwd,name:cwd?info?.alias||lastPart(cwd):'独立讨论',
          pinned:!!info?.pinned,recent:info?.added||0,rows:[]})
      }
      return map.get(key)
    }
    for(const item of roots.values())group(item.cwd)
    for(const t of tasks)if(Session.visible(t)&&!independent(t)&&t.cwd)group(t.cwd)
    for(const t of tasks){
      if(!Session.visible(t))continue
      const bucket=independent(t)?map.get(filed.get(t.id))||group(''):group(t.cwd||'')
      bucket.recent=Math.max(bucket.recent,Number(t.updated)||0)
      bucket.rows.push(t)
    }
    const result=[...map.values()]
    for(const f of result)f.rows.sort(Session.order)
    const count=new Map()
    for(const f of result)count.set(f.name.toLowerCase(),(count.get(f.name.toLowerCase())||0)+1)
    for(const f of result)f.duplicate=count.get(f.name.toLowerCase())>1
    result.sort((a,b)=>Number(!a.cwd)-Number(!b.cwd)||Number(b.pinned)-Number(a.pinned)||b.recent-a.recent)
    items=map
    return result
  }
  function tool(action,cls,label,sym){
    return '<button type="button" class="iconButton '+cls+'" data-action="project-'+action+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+icon(sym)+'</button>'
  }
  function record(t,g,canFile){
    const selected=t.id===currentID,active=t.id===busy
    const stamp=new Date(t.updated).toDateString()===new Date().toDateString()?time(t.updated):day(t.updated)
    const invalid=t.reviewInvalid&&t.state!=='closed'
    const state=invalid?'验收失效':labels[t.state]||'',organised=independent(t)&&g.cwd
    const hint=(organised?'独立讨论 · 仅在此分组显示':'')||state
    const title=esc(t.title)+' · '+esc(hint)+' · '+esc(stamp)
    const mark=active?'active':(['failed','halted'].includes(t.state)?'interrupted':(t.state==='planned'||t.state==='reviewed'||t.state==='preview'||t.state==='parallelPlan'||t.state==='parallelResults')?'decision':'')
    return '<div class="thread-row '+(selected?'chosen':'')+' '+mark+(invalid?' review-invalid':'')+'">'+
      '<button class="record '+(selected?'chosen':'')+'" data-open="'+esc(t.id)+'" aria-current="'+selected+'" title="'+title+'">'+
      icon(Session.pinned.has(t.id)?'pin':t.mode==='room'?'chat':'approve')+'<strong>'+esc(t.title)+'</strong><small>'+esc(hint)+'</small><time>'+esc(stamp)+'</time></button>'+
      '<button class="iconButton thread-file" data-action="session-more" title="会话管理" aria-label="会话管理">'+icon('more')+'</button>'+'</div>'
  }
  function block(g,q,canFile,ids){
    const match=!q||[g.name,g.cwd].some(s=>s.toLowerCase().includes(q))
    const rows=match?g.rows:g.rows.filter(t=>ids.has(t.id)||[t.title,t.project].some(s=>s?.toLowerCase().includes(q)))
    if(!match&&!rows.length)return ''
    const open=!!q||!folded.has(g.key)
    const label=g.cwd?g.name+' · '+g.cwd:g.name
    const currentFolder=task?null:Room.visible()?Room.currentFolder():project?.cwd
    const current=task?g.rows.some(t=>t.id===currentID):g.cwd&&g.key===keyOf(currentFolder)
    const parent=g.duplicate&&g.cwd?'<small class="parent-path" dir="auto">'+esc(g.cwd.replace(/[\\/][^\\/]+[\\/]?$/,''))+'</small>':''
    const folder=g.cwd?'folder':'chat'
    return '<section class="project-group'+(g.cwd?'':' standalone')+(current?' current-project':'')+'" data-group="'+esc(g.key)+'">'+
      '<div class="project-head"><button class="project-toggle" data-action="project-toggle" aria-expanded="'+open+'" title="'+esc(label)+'">'+
      icon('chevron')+icon(folder)+'<span><strong>'+esc(g.name)+'</strong>'+parent+'</span>'+(g.pinned?icon('pin'):'')+'</button>'+
      '<div class="project-actions">'+(g.cwd?tool('more','project-more','项目选项','more'):'')+
      tool('new','project-new',g.cwd?'在此项目发起讨论':'新建独立讨论','plus')+'</div></div>'+
      '<div class="project-rows"'+(open?'':' hidden')+'>'+
      (rows.length?rows.map(t=>record(t,g,canFile)).join(''):'<button class="start-here" data-action="project-new">'+icon('compose')+'发起讨论</button>')+
      '</div></section>'
  }
  function render(){
    const nav=$('history'),q=$('search').value.trim().toLowerCase(),list=groups()
    const count=list.filter(g=>g.cwd).length
    const ids=new Set(matches||[])
    const top=nav.scrollTop
    const blocks=list.map(g=>block(g,q,count>0,ids)).join('')
    const empty=!count&&!q?'<button class="add-folder" data-action="project-add">'+icon('folderPlus')+'添加项目文件夹</button>':''
    $('total').textContent=count||''
    $('addProject').disabled=!initialized||offline
    nav.innerHTML=empty+(blocks||(!q?'':'<div class="empty">没有匹配的项目或记录</div>'))
    nav.scrollTop=top
    if(currentID&&currentID!==lastSelected){
      const row=nav.querySelector('.record.chosen')
      const focus=row?.offsetParent?row:row?.closest('.project-group')?.querySelector('.project-toggle')
      focus?.scrollIntoView({block:'nearest'})
    }
    lastSelected=currentID
  }
  function focusGroup(key,focus=false){
    const row=[...$('history').querySelectorAll('.project-group')].find(s=>s.dataset.group===key)
    if(focus)row?.querySelector('.project-toggle')?.focus({preventScroll:true})
    row?.querySelector('.project-head')?.scrollIntoView({block:'nearest'})
  }
  function clearSearch(){
    $('search').value='';matches=null
  }
  function reveal(t){
    const key=independent(t)?filed.get(t.id)||loose:keyOf(t.cwd)
    if(folded.delete(key))save()
  }
  function openDraft(m,kind){
    const key=keyOf(m?.cwd)
    clearSearch()
    if(folded.delete(key))save()
    if(kind==='task'){
      if(pendingProject){pendingProject=false;requested++}
      showStart=false
      switchTaskProject(m)
      home()
    }else Room.forProject(m)
    focusGroup(key)
  }
  function inspect(kind,path){
    if(!path)return openDraft(null,'room')
    request={id:'sidebar-'+(++serial),kind,path}
    send('inspect',{path,request:request.id})
  }
  function cancel(){request=null}
  function receive(m){
    if(m.type==='folder'&&picking){
      picking=false
      if(m.draft)return false
      if(m.path)inspect('add',m.path)
      return true
    }
    if(!['project','error'].includes(m.type)||typeof m.request!=='string'||!m.request.startsWith('sidebar-'))return false
    if(m.request!==request?.id)return true
    const {kind,path}=request
    request=null
    if(m.type==='error'){toast(m.message);return true}
    if(!m.cwd||kind!=='add'&&keyOf(path)!==keyOf(m.cwd)){
      toast('项目目录已改变，请重新选择文件夹。')
      return true
    }
    if(kind==='add'){store(m.cwd).added=Date.now();save()}
    openDraft(m,kind)
    return true
  }
  function closeMenu(){
    $('modal').close();dialogAction=null
  }
  function menu(g){
    folderMenu=g
    const operations=button('project-research','项目概览与记忆','subtle','book')+
      button('project-workspace','工作区文件与备份','subtle','files')+
      button('project-files','浏览项目资料','subtle','folder')+
      button('project-new','发起讨论','subtle','compose')+
      button('project-task','新建任务','subtle','task')+
      button('project-rename','重命名项目','subtle','pen')+
      button('project-pin',g.pinned?'取消置顶':'置顶项目','subtle','pin')+
      (!g.rows.length?button('project-remove','从侧栏移除','subtle','close'):'')
    modal('项目选项','<p class="pathname">'+esc(g.cwd)+'</p><div class="r-menu">'+operations+'</div>')
  }
  function fileRecord(id){
    const t=tasks.find(t=>t.id===id)
    if(!t||!independent(t))return
    const choices=[...items.values()].filter(f=>f.cwd)
    const options=choices.map(f=>'<option value="'+esc(f.key)+'" '+(filed.get(id)===f.key?'selected':'')+'>'+esc(f.name+(f.duplicate?' · '+f.cwd:''))+'</option>').join('')
    modal('调整侧栏分组','<label class="r-field">显示位置<select id="fileUnder"><option value="">独立讨论</option>'+options+'</select></label>'+
      '<p>只调整这条独立讨论在侧栏的位置。讨论继续使用原来的独立目录，不会读取所选项目的资料或记忆。</p>',()=>{
      const dest=$('fileUnder').value
      if(dest&&items.has(dest))filed.set(id,dest)
      else filed.delete(id)
      folded.delete(dest||loose);save();clearSearch();render();focusGroup(dest||loose)
    },'保存')
  }
  function action(a,b){
    if(a==='project-add'){
      if(offline||!initialized||picking)return
      cancel();picking=true;send('pickFolder');return
    }
    if(a==='project-file')return fileRecord(b.closest('.thread-row').querySelector('.record').dataset.open)
    const menuAction=$('modal').contains(b)
    const g=menuAction?folderMenu:items.get(b.closest('.project-group')?.dataset.group)
    if(!g)return
    if(a==='project-toggle'){
      if($('search').value.trim()){
        const body=b.closest('.project-group').querySelector('.project-rows')
        body.hidden=!body.hidden;b.setAttribute('aria-expanded',String(!body.hidden));return
      }
      if(folded.has(g.key))folded.delete(g.key)
      else folded.add(g.key)
      save();render();focusGroup(g.key,true);return
    }
    if(a==='project-more')return menu(g)
    if(menuAction)closeMenu()
    if(a==='project-research')return Research.open(g.cwd,task?.mode==='room'&&keyOf(task.cwd)===g.key?task:null)
    if(a==='project-workspace')return WorkspaceFiles.open(g.cwd)
    if(a==='project-files')return Research.files(g.cwd)
    if(a==='project-new'||a==='project-task')return inspect(a==='project-task'?'task':'room',g.cwd)
    if(a==='project-rename'){
      modal('重命名项目','<label class="r-field">侧栏显示名称<input class="r-input" id="projectAlias" maxlength="100" value="'+esc(g.name)+'"></label>'+
        '<p>只修改本机侧栏的显示名称，文件夹和讨论标题保持不变。留空可恢复原名。</p>',()=>{
        const value=$('projectAlias').value.trim()
        store(g.cwd).alias=value===lastPart(g.cwd)?'':value
        save();clearSearch();render();focusGroup(g.key)
      },'保存')
      $('projectAlias').select()
    }else if(a==='project-pin'){
      store(g.cwd).pinned=!g.pinned;save();render();focusGroup(g.key)
    }else if(a==='project-remove'&&!g.rows.length){
      modal('从侧栏移除这个空项目？','<p class="pathname">'+esc(g.cwd)+'</p><p>磁盘上的文件不会变动。可随时重新添加。</p>',()=>{
        if(tasks.some(t=>keyOf(t.cwd)===g.key||filed.get(t.id)===g.key))return
        roots.delete(g.key);folded.delete(g.key);save()
        if(!task&&Room.visible()&&keyOf(Room.currentFolder())===g.key)Room.forProject(null)
        if(!task&&!Room.visible()&&keyOf(project?.cwd)===g.key){switchTaskProject(null);refreshHome()}
        render()
      },'移除')
    }
  }
  return {render,action,receive,reveal,keyOf,cancel,fileRecord}
})()
