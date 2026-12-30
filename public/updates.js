'use strict'
// The desktop host owns the version, download, verification and activation.
// UI commands carry no paths, URLs or shell commands. Release text stays plain text.
const Updates=(()=>{
  const repository='https://github.com/Wisheez/Resonance'
  const stages=['idle','checking','current','available','downloading','ready','applying','error']
  const policies={
    auto:'自动检查、下载并校验新版本。下次正常启动时更新，不会自动重启。',
    notify:'自动检查新版本，只在侧栏提示。由你决定何时下载。',
    manual:'仅在你点击「检查更新」时检查新版本。'
  }
  let state={stage:'idle',policy:'manual',managed:false,current:'',latest:'',previous:'',progress:0,notes:'',message:''}
  let initializedHere=false,received=false,bridgeBusy=false,waiting='',timer,confirmedVersion=null
  const text=(v,n)=>typeof v==='string'?v.slice(0,n):''
  const active=()=>bridgeBusy||!!busy
  const changing=()=>!!waiting||['checking','downloading','applying'].includes(state.stage)
  const canApply=()=>state.managed&&state.stage==='ready'&&!!state.latest&&!active()&&!changing()
  const canRevert=()=>state.managed&&!!state.previous&&!active()&&!changing()
  const visible=id=>$('modal').open&&!!$(id)
  function sendOnce(command,extra){
    if(waiting)return
    waiting=command
    clearTimeout(timer)
    // A failed bridge must never replay an install or rollback.
    timer=setTimeout(()=>{
      waiting=''
      state={...state,stage:'error',message:'未收到更新服务的响应。请稍后重新检查。'}
      paint()
    },30000)
    paint()
    send('update.'+command,extra)
  }
  function badge(){
    const entry=$('aboutUpdates')
    if(!entry)return
    const show=['available','ready','downloading'].includes(state.stage)
    const hint=state.stage==='ready'?'更新已就绪':state.stage==='downloading'?'正在下载更新':'有新版本'
    entry.classList.toggle('has-update',show)
    entry.title=show?'关于与更新 · '+hint:'关于与更新'
    entry.setAttribute('aria-label',entry.title)
  }
  function statusLine(){
    const version=state.latest?' '+state.latest:''
    const lines={
      idle:received?'可手动检查新版本':'正在获取版本信息…',
      checking:'正在检查新版本…',current:'已是最新版本',available:'发现新版本'+version,
      downloading:state.progress===100?'正在校验更新包…':'正在下载'+version,
      ready:'更新已就绪'+version,applying:'正在切换版本…',error:'更新未完成'
    }
    return lines[state.stage]
  }
  function paint(){
    badge()
    if(visible('updateConfirm')){
      const valid=stillValid(confirmedVersion)
      $('modal').querySelector('footer [data-action="accept"]').disabled=!valid
      $('updateInvalid').hidden=valid
      $('updateInvalid').textContent=active()?'当前有发言或任务正在进行。请等待完成后再操作。':'版本状态已变化，请关闭并重新确认。'
      return
    }
    if(!visible('updatesPane'))return
    const {managed,current,stage,policy,notes,progress,previous,message}=state
    $('updatesPane').dataset.stage=stage
    $('updateVersion').textContent=current?'版本 '+current:'版本信息未获取'
    $('copyVersion').disabled=!current
    $('updateHeadline').textContent=['apply','rollback'].includes(waiting)?'正在准备重启…':statusLine()
    $('updateGlyph').innerHTML=['checking','downloading','applying'].includes(stage)?'<i class="spin"></i>':
      icon(stage==='error'?'alert':['ready','current'].includes(stage)?'check':stage==='available'?'export':'clock')
    $('updateCheck').disabled=changing()
    $('updateCheck').textContent=stage==='checking'?'正在检查…':stage==='error'?'重新检查':'检查更新'
    $('updateCheck').classList.toggle('primary',['idle','current','error'].includes(stage))
    $('updateMessage').textContent=message
    $('updateMessage').hidden=!message
    $('updateProgressRow').hidden=stage!=='downloading'
    $('updateProgress').value=progress
    $('updatePercent').textContent=progress+'%'
    $('updateDownload').hidden=!managed||stage!=='available'||!state.latest
    $('updateDownload').disabled=changing()
    $('updateApply').hidden=!managed||stage!=='ready'
    $('updateApply').disabled=!canApply()
    $('updateRestartHint').hidden=stage!=='ready'||!managed||!!waiting
    $('updateRestartHint').textContent='也可以稍后正常退出并重新打开应用。'
    $('updateNotesRow').hidden=!notes
    if($('updateNotes').textContent!==notes)$('updateNotes').textContent=notes
    $('updatePolicyRow').hidden=!managed
    $('updatePolicy').value=policy
    $('updatePolicy').disabled=changing()
    $('updateHow').textContent=waiting==='configure'?'正在保存设置…':policies[policy]
    $('updateUnmanaged').hidden=!received||managed
    $('updatePreviousRow').hidden=!managed||!previous
    $('updatePrevious').textContent='上一版本 '+previous
    $('updateRollback').disabled=!canRevert()
    $('updateBusyHint').hidden=!active()||!managed||!previous&&stage!=='ready'
  }
  function copyButton(id,name){
    return '<button type="button" id="'+id+'" class="iconButton" title="'+name+'" aria-label="'+name+'">'+icon('copy')+'</button>'
  }
  async function copy(id,value){
    if(!value)return
    const button=$(id)
    const ok=await Rich.copy(value)
    if(!button.isConnected)return
    button.innerHTML=icon(ok?'tick':'alert')
    $('updateCopied').textContent=ok?'已复制':'复制失败，请选中文本并按 Ctrl + C。'
    setTimeout(()=>{
      if(!button.isConnected)return
      button.innerHTML=icon('copy')
      $('updateCopied').textContent=''
    },2100)
  }
  function show(){
    confirmedVersion=null
    modal('关于与更新',
      '<div id="updatesPane">'+
        '<div class="update-line update-product">'+
          '<img class="brand-mark" src="Resonance.ico" alt="" width="43" height="43">'+
          '<div><strong>Resonance</strong><div class="update-meta"><span id="updateVersion"></span>'+copyButton('copyVersion','复制版本号')+'</div></div>'+
          '<button type="button" id="updateCheck" class="mild">检查更新</button>'+
        '</div>'+
        '<div class="update-status">'+
          '<div class="update-line"><span id="updateGlyph" aria-hidden="true"></span><strong id="updateHeadline" role="status"></strong>'+
            '<button type="button" class="primary" id="updateDownload" hidden>下载更新</button>'+
            '<button type="button" class="primary" id="updateApply" hidden>立即重启更新</button></div>'+
          '<div id="updateProgressRow" class="update-line" hidden><progress id="updateProgress" max="100" aria-label="下载进度"></progress><span id="updatePercent"></span></div>'+
          '<p id="updateMessage" hidden></p><p id="updateRestartHint" hidden></p>'+
        '</div>'+
        '<p id="updateUnmanaged" hidden>当前安装方式不支持应用内安装更新。如有新版，请前往项目仓库的发布页下载。</p>'+
        '<section id="updateNotesRow" class="update-section" hidden>'+
          '<div class="update-line"><strong>更新内容</strong>'+copyButton('copyNotes','复制更新内容')+'</div>'+
          '<div id="updateNotes" tabindex="0" aria-label="更新内容"></div>'+
        '</section>'+
        '<section id="updatePolicyRow" class="update-section" hidden>'+
          '<div class="update-line"><label for="updatePolicy">更新方式</label>'+
          '<select id="updatePolicy" aria-describedby="updateHow"><option value="auto">自动更新</option><option value="notify">仅提醒</option><option value="manual">手动检查</option></select></div>'+
          '<p id="updateHow"></p>'+
        '</section>'+
        '<div id="updatePreviousRow" class="update-line" hidden><span id="updatePrevious"></span><button class="subtle" type="button" id="updateRollback">'+icon('history')+'回退</button></div>'+
        '<p id="updateBusyHint" role="status" hidden>当前有发言或任务正在进行。请等待完成后再重启或回退。</p>'+
        '<div class="update-line update-repo"><span>项目仓库</span><span>'+esc(repository)+'</span>'+copyButton('copyRepo','复制仓库链接')+'</div>'+
      '</div>',null,'完成')
    $('modal').querySelector('footer').insertAdjacentHTML('afterbegin','<span id="updateCopied" role="status"></span>')
    $('copyRepo').onclick=()=>copy('copyRepo',repository)
    $('copyVersion').onclick=()=>copy('copyVersion',state.current)
    $('copyNotes').onclick=()=>copy('copyNotes',state.notes)
    $('updateCheck').onclick=()=>{if(!changing())sendOnce('check')}
    $('updatePolicy').onchange=e=>{
      const policy=e.target.value
      if(state.managed&&!changing()&&policy!==state.policy&&Object.hasOwn(policies,policy))sendOnce('configure',{policy})
    }
    $('updateDownload').onclick=()=>{
      if(state.managed&&!changing()&&state.stage==='available'&&state.latest)sendOnce('download')
    }
    $('updateApply').onclick=()=>ask('apply')
    $('updateRollback').onclick=()=>ask('rollback')
    paint()
  }
  function stillValid(choice){
    if(!choice||state.current!==choice.from)return false
    return choice.action==='apply'?canApply()&&state.latest===choice.to:canRevert()&&state.previous===choice.to
  }
  function ask(action){
    const update=action==='apply'
    const choice={action,from:state.current,to:update?state.latest:state.previous}
    if(!stillValid(choice)){paint();return}
    confirmedVersion=choice
    modal(update?'重启并安装更新？':'回退到上一版本？',
      '<div id="updateConfirm"><p>Resonance 将退出并重新启动。请先保存未发送的内容。</p>'+
      '<div class="update-route"><span>'+esc(choice.from)+'</span>'+icon('arrow')+'<strong>'+esc(choice.to)+'</strong></div>'+
      '<p>'+(update?'重启后使用新版本，原有讨论和任务记录会保留。':'回退后会暂停自动更新，原有讨论和任务记录会保留。')+'</p>'+
      '<p id="updateInvalid" role="alert" hidden></p></div>',()=>{
        if(!stillValid(choice)){show();return}
        confirmedVersion=null
        sendOnce(action)
        show()
      },update?'确认重启更新':'确认回退并重启')
    // A keyboard Enter must not turn the first action into an implicit confirmation.
    $('modal').querySelector('footer [data-action="dismiss"]').focus()
  }
  function receive(m){
    if(m?.type!=='update.state'){
      if(['busy','task','init'].includes(m?.type)){
        bridgeBusy=m.type==='busy'?!!m.value:!!m.busy
        if($('modal')?.open)queueMicrotask(paint)
      }
      return false
    }
    clearTimeout(timer);waiting='';received=true
    state={
      current:text(m.current,80),latest:text(m.latest,80),previous:text(m.previous,80),
      stage:stages.includes(m.stage)?m.stage:'error',
      policy:Object.hasOwn(policies,m.policy)?m.policy:'manual',managed:m.managed===true,
      notes:text(m.notes,24000),message:text(m.message,1500),
      progress:Number.isFinite(m.progress)?Math.max(0,Math.min(100,Math.round(m.progress))):0
    }
    paint()
    return true
  }
  function init(){
    const entry=$('aboutUpdates')
    if(initializedHere||!entry)return
    initializedHere=true
    entry.type='button';entry.classList.add('iconButton')
    entry.innerHTML=icon('redo')
    entry.onclick=show
    badge()
    send('update.status')
  }
  return {init,receive}
})()
