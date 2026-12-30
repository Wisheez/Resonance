'use strict'
// A draft has a project-scoped preference. A conversation owns its own immutable
// past turns and an independent roster for its NEXT message.
const Members=(()=>{
  const builtins=['codex','claude','agy'],legacy=['agy','codex']
  const ids=()=>[...builtins,...Providers.list().map(p=>p.id)]
  const executables={codex:'codex.exe',claude:'claude.exe',agy:'agy.exe'}
  const defaults=new Map(),unavailableFallback=new Set()
  const key=cwd=>'resonance.members.v4.'+Projects.keyOf(cwd)
  const stored=v=>Array.isArray(v)&&v.length>0&&v.length<=6&&v.every(w=>builtins.includes(w)||Providers.is(w))&&new Set(v).size===v.length
  const valid=v=>stored(v)&&v.every(w=>ids().includes(w))
  const namesOf=roster=>roster.map(w=>names[w]).join('、')
  function preference(cwd){
    const k=key(cwd)
    if(!defaults.has(k)){
      let saved
      try{saved=JSON.parse(localStorage.getItem(k)||'null')}catch{}
      const available=legacy.filter(w=>clients[w])
      if(!stored(saved)&&!available.length&&!clients.claude)unavailableFallback.add(k)
      defaults.set(k,stored(saved)?saved:available.length?available:clients.claude?['claude']:legacy)
    }
    return [...defaults.get(k)]
  }
  function selected(t){
    if(t&&t.mode!=='room')return [t.advisor==='claude'?'claude':'agy','codex']
    return t?[...(stored(t.members)?t.members:legacy)]:preference(Room.currentFolder())
  }
  function remember(cwd,members){
    const k=key(cwd)
    unavailableFallback.delete(k)
    defaults.set(k,[...members])
    try{localStorage.setItem(k,JSON.stringify(members))}catch{toast('当前选择只在本次打开期间有效。')}
  }
  function setAdvisor(advisor){
    const select=$('taskAdvisor')
    select.value=advisor==='claude'?'claude':'agy'
    $('advisorLabel').textContent=names[select.value]+' 验收'
    $('taskIntro').textContent=names[select.value]+' 提出方案，Codex 回应。你批准后才会执行。'
    if(!task&&!Room.visible())monitors()
  }
  function visible(){
    return task?selected(task):Room.visible()?selected():[$('taskAdvisor').value,'codex']
  }
  function hero(){
    const members=selected()
    $('roomMembers').innerHTML='<button class="roster-pill" data-action="r-members" aria-label="选择讨论成员，当前为'+esc(namesOf(members))+'">'+
      (members.length>3||namesOf(members).length>36?'<span title="'+esc(namesOf(members))+'">'+members.map(ava).join('')+members.length+' 位成员</span>':members.map(w=>'<span>'+ava(w)+esc(names[w])+'</span>').join(''))+'</button>'+
      '<button type="button" class="member-add" data-action="r-members">'+icon('plus')+(members.length>=3?'管理成员':'添加成员')+'</button>'
    $('roomIntro').textContent=members.length===1?'单人讨论，发言后等你回复':'首轮独立回答，默认逐轮等你发言'
  }
  function tool(t){
    const group=selected(t)
    return '<button class="room-team" data-action="r-members" title="管理成员 · '+esc(namesOf(group))+'" aria-label="管理讨论成员"><span class="mini-avatars">'+group.slice(0,3).map(ava).join('')+'</span>'+group.length+' 位</button>'
  }
  function menuButton(){
    if(!Room.visible())return ''
    return '<button class="iconButton" id="manageMembers" aria-label="管理讨论成员" title="管理讨论成员" data-action="r-members">'+icon('plus')+'</button>'
  }
  function pathLine(id){
    if(Providers.is(id))return '<p class="client-location">'+esc(Providers.description(id))+'</p>'
    const info=detected[id]||{}
    return '<p class="client-location">'+esc(info.path||'未找到本机客户端')+'</p>'+
      '<div class="client-commands">'+
      '<button type="button" class="subtle" data-select-cli="'+id+'">'+icon('folder')+'指定 '+executables[id]+'</button>'+
      (info.custom?'<button type="button" class="subtle" data-reset-cli="'+id+'">恢复自动检测</button>':'')+'</div>'
  }
  function detectLabel(id){
    if(Providers.is(id))return Providers.get(id)?'已配置':'已移除'
    const d=detected[id]||{}
    return clients[id]?(d.custom?'自选路径':'已检测'):(d.code&&d.code!=='ENOENT'?'访问失败':'未找到')
  }
  function updateEditor(){
    if(!$('modal').open||!$('teamEditor'))return
    for(const card of $('teamEditor').querySelectorAll('[data-client]')){
      const id=card.dataset.client
      const state=$('clientStatus-'+id),path=$('clientPath-'+id)
      state.textContent=detectLabel(id)
      state.classList.toggle('detected',!!clients[id])
      path.innerHTML=pathLine(id)
    }
  }
  function editor(t,addId,draft){
    if(busy)return toast('请先等当前操作完成，再调整成员。')
    if(t&&t.state!=='listening')return toast(t.state==='halted'?'请先重试或放弃本轮未完成的发言，再调整成员。':'归档后可通过分支创建新讨论。')
    const cwd=t?t.cwd:Room.currentFolder()
    const initial=selected(t).join(',')
    const chosen=draft?[...draft]:selected(t)
    if(Providers.get(addId)&&!chosen.includes(addId)){
      if(!t&&unavailableFallback.has(key(cwd))&&chosen.join()===legacy.join()&&chosen.every(id=>!clients[id]))chosen.length=0
      chosen.push(addId)
    }
    const options=[...new Set([...ids(),...chosen])]
    const fields=options.map(id=>'<div class="client-card" data-client="'+id+'">'+
      '<div class="client-top"><label for="member-'+id+'">'+ava(id)+'<b>'+esc(names[id])+'</b>'+
      '<span id="clientStatus-'+id+'" class="client-status"></span>'+
      '<input type="checkbox" name="member" id="member-'+id+'" value="'+id+'" '+(chosen.includes(id)?'checked':'')+'></label>'+
      '<button type="button" class="iconButton client-expand" data-toggle-cli="'+id+'" title="查看连接或程序路径" aria-label="查看 '+esc(names[id])+' 的连接或路径" aria-expanded="false">'+icon('down')+'</button></div>'+
      '<div id="clientPath-'+id+'" class="client-path" hidden></div></div>').join('')
    const scope=cwd?'同一项目的新讨论':'新的独立讨论'
    const content='<div id="teamEditor"><div class="team-top"><b id="teamCount"></b><span class="spacer"></span><button type="button" id="connectApi" class="subtle">'+icon('server')+'API 与本地模型</button><button type="button" id="rescanClients" class="subtle">'+icon('redo')+'重新检测</button></div>'+
      fields+'<div id="memberOrder"></div><p id="memberNotice" aria-live="polite"></p>'+
      (t?'<label class="r-check"><input type="checkbox" id="rememberTeam">同时用于'+(t.standalone?'新的独立讨论':scope)+'</label>':'')+
      '<p class="member-help">检测只检查本机程序路径。API 成员只参与文本讨论，默认不读项目、历史或记忆。'+
      (t?'更改仅影响后续发言，已有署名保留。':'保存的组合用于'+scope+'。')+'</p></div>'
    modal(t?'管理讨论成员':'添加讨论成员',content,()=>{
      if(!valid(chosen)||busy)return
      if(t&&(task?.id!==t.id||t.rev!==task?.rev)||!t&&(task||!Room.visible()||cwd!==Room.currentFolder()))return toast('讨论已切换，请重新选择。')
      Modes.cancel()
      if(!t||$('rememberTeam').checked)remember(t?.standalone?null:cwd,chosen)
      if(t){
        if(initial!==chosen.join(','))send('room.settings',{id:t.id,rev:t.rev,members:[...chosen]})
        else Modes.refresh(t.cwd,t)
      }else{
        Room.refresh();monitors();$('roomGoal').focus()
      }
    },t?'保存成员':'使用所选成员')
    function refresh(){
      $('teamCount').textContent='已选 '+chosen.length+' / 6'
      for(const card of $('teamEditor').querySelectorAll('[data-client]'))card.classList.toggle('chosen',chosen.includes(card.dataset.client))
      const add=chosen.filter(w=>!initial.split(',').includes(w))
      $('modal').querySelector('[data-action=accept]').disabled=!valid(chosen)
      $('memberOrder').innerHTML=chosen.length<2?'':'<span>轮换顺序</span>'+chosen.map((w,i)=>'<button type="button" data-first="'+w+'" title="将 '+esc(names[w])+' 排到首位" '+(!i?'disabled':'')+'>'+String(i+1)+' '+esc(names[w])+'</button>').join('')
      $('memberNotice').textContent=!chosen.length?'至少选择一位成员。':chosen.length>6?'每场最多六位，请取消部分成员。':!valid(chosen)?'请取消已移除的成员，再确认本场名单。':add.some(Providers.is)?'发送时会把本轮问题与主动引用交给所选服务。请在「团队与权限」核对资料范围。':t&&add.length?'下次发言时，新成员可获得权限范围内的历史、记忆和资料。保存本身不会发送消息。':
        chosen.length>1?'首轮各自作答，此后轮流先发言。点击名称可将其排到首位。':'只调用这一位成员。可随时在轮次之间更换。'
    }
    $('teamEditor').addEventListener('change',e=>{
      if(e.target.name!=='member')return
      const id=e.target.value
      if(e.target.checked&&!chosen.includes(id))chosen.push(id)
      else if(!e.target.checked&&chosen.includes(id))chosen.splice(chosen.indexOf(id),1)
      refresh()
    })
    $('teamEditor').addEventListener('click',e=>{
      const b=e.target.closest('button')
      if(!b)return
      const {toggleCli,selectCli,resetCli,first}=b.dataset
      if(chosen.includes(first)){chosen.splice(chosen.indexOf(first),1);chosen.unshift(first);refresh()}
      if(b.id==='rescanClients'){
        send('checkClients')
        b.textContent='正在检测…'
        setTimeout(()=>{if(b.isConnected)b.innerHTML=icon('redo')+'重新检测'},800)
      }
      if(b.id==='connectApi')return Providers.open(null,{t,chosen,cwd})
      if(options.includes(toggleCli)){
        const detail=$('clientPath-'+toggleCli)
        detail.hidden=!detail.hidden;b.setAttribute('aria-expanded',String(!detail.hidden))
      }
      if(builtins.includes(selectCli)||builtins.includes(resetCli))send(selectCli?'pickClient':'resetClient',{client:selectCli||resetCli})
    })
    updateEditor()
    refresh()
  }
  function init(){
    $('taskAdvisor').onchange=()=>setAdvisor($('taskAdvisor').value)
  }
  return {get ids(){return ids()},selected,visible,hero,tool,menuButton,editor,pathLine,updateEditor,setAdvisor,init,remember}
})()
