'use strict'
const Session=(()=>{
  const base='resonance.research.v3.'
  const get=(name,other)=>{try{return JSON.parse(localStorage.getItem(base+name))??other}catch{return other}}
  const save=(name,value)=>{try{
    if(value===null)localStorage.removeItem(base+name)
    else localStorage.setItem(base+name,JSON.stringify(value))
  }catch{toast('本机存储不可用，无法恢复这次更改。')}}
  const pinned=new Set(get('pinned',[])),trash=new Set(get('trash',[]))
  const visible=t=>!trash.has(t.id)||t.id===busy
  const order=(a,b)=>Number(pinned.has(b.id))-Number(pinned.has(a.id))||b.updated-a.updated
  const inputKey=el=>{
    if(el.id==='roomText'&&task?.mode==='room')return 'room:'+task.id
    if(el.id==='note'&&task&&!task.mode)return 'task:'+task.id
    if(el.id==='goal'&&!pendingProject)return 'new-task:'+Projects.keyOf(project?.cwd)
    if(el.id==='roomGoal')return 'new-room:'+Projects.keyOf(Room.currentFolder())
    return ''
  }
  const sensitive=/(?:password|secret|token|api[_-]?key|密码|密钥|口令|授权码|cookie|authorization)\s*[:：=＝]|(?:sk-|gh[pousr]_|github_pat_|Bearer\s+)[\w.-]{6,}|PRIVATE KEY/i
  function remember(el){
    if(!el)return
    const key=inputKey(el)
    if(!key)return
    const text=el.value
    const meta=el.id==='goal'?{memory:$('taskInherit').checked}:
      el.id==='roomText'||el.id==='roomGoal'?Room.draftInfo(el):{}
    save('draft.'+key,text.trim()&&!sensitive.test(text)?{text,...meta}:null)
  }
  function readDraft(key){
    const value=get('draft.'+key,null)
    // Pre-4.2.1 drafts only had text. Never assume the intended audience of a legacy reply.
    if(typeof value==='string')return {text:value,legacy:true}
    return typeof value?.text==='string'?value:null
  }
  function restore(el){
    if(!el||el.value)return
    const key=inputKey(el)
    if(!key)return
    const v=readDraft(key)
    if(!v)return
    el.value=v.text.slice(0,el.maxLength)
    if(el.id==='goal')$('taskInherit').checked=v.memory===true
    if(el.id==='roomGoal'||el.id==='roomText')Room.restoreInfo(el,v)
  }
  function clear(id){save('draft.'+id,null)}
  document.addEventListener('input',e=>{if(e.target.matches?.('textarea'))remember(e.target)})
  document.addEventListener('change',e=>{
    if(e.target.id==='taskInherit')remember($('goal'))
    if(e.target.id==='kbHomeCheck')remember($('roomGoal'))
    if(e.target.id==='rTarget')remember($('roomText'))
  })
  function close(){$('modal').close();dialogAction=null}
  function options(id){
    const t=tasks.find(x=>x.id===id)
    if(!t)return
    const active=t.id===busy
    const actions=[
      button('session-pin',pinned.has(id)?'取消置顶':'在组内置顶','subtle','pin'),
      !busy&&button('session-rename','重命名','subtle','pen'),
      t.mode==='room'&&t.standalone&&button('session-file','调整侧栏分组','subtle','folder'),
      !busy&&t.mode==='room'&&t.state!=='archived'&&button('session-archive','结束并归档','subtle','check'),
      !active&&button('session-trash','移到回收站','subtle','trash')
    ].filter(Boolean).join('')
    modal('会话管理','<p class="pathname">'+esc(t.title)+'</p><div id="sessionMenu" class="r-menu" data-record="'+esc(id)+'">'+actions+'</div>')
  }
  function recycle(){
    const removed=tasks.filter(t=>trash.has(t.id))
    modal('本机回收站','<p>仅隐藏侧栏记录，原讨论、任务和已确认的项目记忆均保留。</p>'+
      (removed.length?removed.map(t=>'<div class="memo"><p>'+esc(t.title)+'</p><button class="mild" data-action="session-restore" data-record="'+esc(t.id)+'">恢复</button></div>').join(''):'<p>暂无记录。</p>'))
  }
  function act(a,b){
    if(a==='session-bin')return recycle()
    if(a==='session-more')return options(b.closest('.thread-row').querySelector('.record').dataset.open)
    const id=b.dataset.record||$('sessionMenu')?.dataset.record
    const t=tasks.find(x=>x.id===id)
    if(!t)return
    close()
    if(a==='session-pin'){
      if(pinned.has(id))pinned.delete(id);else pinned.add(id)
      save('pinned',[...pinned]);history()
    }
    if(a==='session-file')Projects.fileRecord(id)
    if(a==='session-rename'){
      modal('重命名会话','<label class="r-field">标题<input class="r-input" maxlength="100" id="sessionTitle" value="'+esc(t.title)+'"></label>',()=>{
        const title=$('sessionTitle').value.trim()
        if(title)send('session.rename',{id,title})
      },'保存')
      $('sessionTitle').select()
    }
    if(a==='session-archive')modal('结束并归档？','<p>归档后可查看、导出或从原消息建立分支。未发送的草稿不会成为正式发言。</p>',()=>send('session.archive',{id,confirmed:true}),'结束并归档')
    if(a==='session-trash')modal('移到本机回收站？','<p>从侧栏隐藏此记录，可在「项目」旁的回收站恢复。不会删除项目文件或记忆。</p>',()=>{
      if(busy===id)return
      trash.add(id);save('trash',[...trash])
      if(currentID===id)Room.start()
      history()
    },'移到回收站')
    if(a==='session-restore'){
      trash.delete(id);save('trash',[...trash]);Projects.reveal(t);history()
      send('open',{id})
    }
  }
  return {act,visible,order,remember,restore,clear,pinned,readDraft}
})()
