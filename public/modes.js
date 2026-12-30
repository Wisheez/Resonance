'use strict'
// Only the visible page can advance. Local settings never carry a request to run models.
const Modes=(()=>{
  const styles={
    hosted:['主持人模式','每轮结束停下，等你发言。'],
    free:['自由讨论','每轮补充一个新角度，首轮各自判断，之后轮流先说。'],
    debate:['学术辩论','陈述依据，提出反例与可检验的分歧。'],
    review:['模拟审稿','分别评审研究方法与论文论证，给出修改建议。'],
    brainstorm:['头脑风暴','扩展候选思路，比较最低数据需求与验证办法。'],
    adviser:['导师模拟','从研究价值和可操作性提问，帮助准备组会或答辩。']
  }
  const cache=new Map(), notes=new Map(), pendingDraft='draft:standalone'
  let armed=null,flow=null,clock=null,automated=false
  const cleanCwd=cwd=>String(cwd||'').replaceAll('/','\\').replace(/\\+$/,'').toLowerCase()
  function scope(cwd,t){
    if(t?.standalone)return 'room:'+t.id
    return cwd?'folder:'+cleanCwd(cwd):pendingDraft
  }
  const key=k=>'resonance.modes.v1.'+k
  const safeText=s=>typeof s==='string'?s.trim().slice(0,200):''
  function valid(v){
    return {discussionMode:Object.hasOwn(styles,v?.discussionMode)?v.discussionMode:'hosted',
      roles:{agy:safeText(v?.roles?.agy),codex:safeText(v?.roles?.codex)}}
  }
  function options(cwd,t){
    const k=scope(cwd,t)
    if(cache.has(k))return cache.get(k)
    if(k!==pendingDraft)try{
      const saved=localStorage.getItem(key(k))
      if(saved)return valid(JSON.parse(saved))
    }catch{}
    return valid(t)
  }
  function remember(k,v){
    cache.set(k,v)
    if(k!==pendingDraft){
      try{localStorage.setItem(key(k),JSON.stringify(v))}
      catch{toast('无法保存本机偏好，当前窗口仍可使用。')}
    }
  }
  function caption(cwd,t){
    const v=options(cwd,t)
    const count=armed?.scope===scope(cwd,t)&&armed.owner===(t?.id||null)?armed.count:0
    return styles[v.discussionMode][0]+(count?' · '+count+' 轮':'')
  }
  function refresh(cwd,t){
    if(armed&&(armed.scope!==scope(cwd,t)||armed.owner!==(t?.id||null)))armed=null
    const text=caption(cwd,t)
    for(const el of document.querySelectorAll('[data-mode-caption]'))el.textContent=text
  }
  function clearTimer(){clearInterval(clock);clock=null}
  function clearBar(){
    const bar=$('modeStatus')
    if(bar){bar.hidden=true;bar.textContent=''}
  }
  function cancel(){
    clearTimer();flow=null;armed=null;clearBar()
  }
  function stopAuto(message){
    const t=task?.mode==='room'?task:null
    cancel()
    refresh(t?.cwd||Room.currentFolder(),t)
    if(message)toast(message)
  }
  function open(t,cwd){
    if(t?.mode!=='room')t=null
    cwd=t?.cwd||cwd
    const k=scope(cwd,t),v=options(cwd,t)
    if(flow)stopAuto('已取消后续自动发言。')
    const picker=Object.entries(styles).map(([id,[name]])=>'<option value="'+id+'" '+(v.discussionMode===id?'selected':'')+'>'+name+'</option>').join('')
    const count=armed?.scope===k&&armed.owner===(t?.id||null)?armed.count:1
    const rounds=Array.from({length:5},(_,i)=>'<option value="'+(i+1)+'" '+(count===i+1?'selected':'')+'>'+(i?('共 '+(i+1)+' 轮'):'只发言一轮')+'</option>').join('')
    function role(id,label){
      return '<label class="r-field">'+label+' 的分析视角<textarea class="r-input" id="role-'+id+'" rows="2" maxlength="200" placeholder="选填，沿用模式默认分工">'+esc(v.roles[id])+'</textarea></label>'
    }
    const body='<div class="modes-settings"><div class="modes-grid">'+
      '<label class="r-field">讨论方式<select id="discussionMode">'+picker+'</select></label>'+
      '<label class="r-field">下次双方发言<select id="modeRounds">'+rounds+'</select></label></div>'+
      '<p id="modeHelp"></p><p id="modeAutoHelp"></p>'+
      role('codex','Codex')+role('agy','Antigravity')+
      '<p>'+(k.startsWith('folder:')?'同一项目目录下共用模式与角色。':'模式和角色仅供这场独立讨论使用。')+
      '单独点名不接续，轮数只对下一次双方发言有效。请勿输入密钥。</p></div>'
    modal('讨论模式与角色',body,()=>{
      const v=valid({discussionMode:$('discussionMode').value,roles:{codex:$('role-codex').value,agy:$('role-agy').value}})
      const sensitive=/(?:密码|密钥|password|api[_-]?key|secret|token|authorization|cookie)\s*[:：=＝]|(?:sk-|gh[pousr]_|github_pat_|Bearer\s+)[\w.-]{6,}|PRIVATE KEY|[\0\u202a-\u202e\u2066-\u2069]/i
      if(Object.values(v.roles).some(role=>sensitive.test(role)))return toast('角色中疑似含有凭据或控制字符，未保存。')
      const n=Number($('modeRounds').value)
      remember(k,v)
      armed=v.discussionMode!=='hosted'&&Number.isInteger(n)&&n>=2&&n<=5?{scope:k,count:n,owner:t?.id||null}:null
      refresh(cwd,t)
      if(armed)toast('下次双方共发言 '+n+' 轮。输入或点击暂停即可取消自动接续。')
    },'保存设置')
    const update=()=>{
      const id=$('discussionMode').value,limit=$('modeRounds')
      limit.disabled=id==='hosted'
      if(limit.disabled)limit.value='1'
      $('modeHelp').textContent=styles[id][1]
      $('modeAutoHelp').hidden=limit.value==='1'
      $('modeAutoHelp').textContent='含下一轮在内，最多调用 '+(Number(limit.value)*2)+' 次模型。每轮结束后留出 10 秒供你插话。切换讨论、暂停或出错后不再接续。'
    }
    $('modeRounds').onchange=update
    $('discussionMode').onchange=update
    update()
  }

  function payload(cwd,t,target){
    const k=scope(cwd,t),v=options(cwd,t)
    if(automated&&flow?.id===t?.id&&flow)return v
    const count=armed?.scope===k&&armed.owner===(t?.id||null)?armed.count:1
    cancel()
    if(count>1&&v.discussionMode!=='hosted'&&(!target||target==='both')){
      flow={key:k,id:t?.id||null,start:(t?.round||0)+1,expected:(t?.round||0)+1,total:count,stage:'waiting'}
    }
    return v
  }
  function applyNote(t){
    const note=notes.get(t.id)
    const input=$('roomText')
    if(!note||task?.id!==t.id||!input||t.state!=='listening')return
    const merged=[input.value,note].filter(Boolean).join('\n')
    if(merged.length>input.maxLength){
      return toast('发言框内容过长，请先整理草稿。插话仍在当前窗口保留。')
    }
    input.value=merged
    notes.delete(t.id)
    input.dispatchEvent(new Event('input',{bubbles:true}))
    input.focus()
  }
  function interrupt(t){
    stopAuto()
    if(task?.id!==t.id)return
    if($('roomText'))return $('roomText').focus()
    modal('准备插话','<p>本轮发言继续。完成后会把以下文字放进你的输入框，等你确认发送。</p>'+
      '<textarea class="r-input" id="modeNote" aria-label="插话草稿" rows="4" maxlength="4500">'+esc(notes.get(t.id)||'')+'</textarea>',()=>{
      const note=$('modeNote').value
      if(!note.trim())return
      notes.set(t.id,note)
      if(task?.id===t.id&&task.state==='listening')applyNote(task)
      else toast('已暂存插话。当前轮结束后请检查并发送。')
    },'保留草稿')
    $('modeNote').focus()
  }
  function status(t,seconds){
    const bar=$('modeStatus')
    if(!bar)return
    const waiting=seconds!=null,round=t.round-flow.start+1
    const description=waiting?'已完成 '+round+' / '+flow.total+' 轮，'+seconds+' 秒后接续':'连续讨论 · '+round+' / '+flow.total+' 轮'
    bar.hidden=false
    if(bar.dataset.phase===(waiting?'pause':'run')&&bar.querySelector('span')){
      bar.querySelector('span').textContent=description;return
    }
    bar.dataset.phase=waiting?'pause':'run'
    bar.innerHTML='<span>'+esc(description)+'</span><button type="button" class="subtle" id="modePause">暂停接续</button><button type="button" class="mild" id="modeInsert">我要插话</button>'
    $('modePause').onclick=()=>stopAuto(waiting?'已停止接续，等你发言。':'本轮继续，之后等你发言。')
    $('modeInsert').onclick=()=>interrupt(t)
  }
  function countdown(t){
    if(clock!==null)return
    const current=flow,expectedRev=t.rev
    let remaining=10
    flow.stage='countdown'
    status(t,remaining)
    const tick=()=>{
      if(flow!==current)return
      const input=$('roomText'),btn=document.querySelector('#dock [data-action="r-continue"]')
      if(document.hidden||$('modal')?.open||task?.id!==current.id||task.state!=='listening'||task.rev!==expectedRev||
         busy||offline||!input||input.value.length||document.activeElement===input||
         $('quoteBox')?.childElementCount||$('chatFiles')?.childElementCount||$('rTarget')?.value!=='both'||
         !btn||btn.disabled||btn.closest('[hidden]')||!$('modeStatus')||$('modeStatus').hidden){
        stopAuto('自动接续已取消。');return
      }
      if(--remaining>0)return status(t,remaining)
      clearTimer();clearBar()
      current.stage='waiting';current.expected++
      automated=true
      try{btn.click()}finally{automated=false}
    }
    clock=setInterval(tick,1000)
  }
  function observe(t,prev){
    if(!t||t.mode!=='room'){cancel();return}
    if(t.standalone&&t.state==='speaking'&&t.round===1&&t.job?.independent&&!prev?.id)cache.delete(pendingDraft)
    refresh(t.cwd,t)
    if(t.state==='listening')applyNote(t)
    if(!flow)return
    if(document.hidden||$('modal')?.open||!$('modeStatus')||
      (flow.id?flow.id!==t.id:flow.key!==scope(t.standalone?'':t.cwd,null))||t.round!==flow.expected||
      !['listening','speaking'].includes(t.state))return cancel()
    if(t.state==='speaking'){
      const source=t.entries.find(e=>e.id===t.job?.source)
      if(t.job?.type!=='discuss'||source?.target!=='both'||flow.stage==='countdown')return cancel()
      flow.id=t.id;flow.stage='running'
      status(t);return
    }
    if(flow.stage==='countdown')return
    if(flow.stage!=='running'||prev?.id!==t.id||prev?.state!=='speaking'||t.round>=flow.start+flow.total-1)return cancel()
    countdown(t)
  }
  function userPause(e){
    if(!flow||automated)return
    if(e.target.closest?.('#modeStatus'))return
    if(e.target.closest?.('#rail, #dock, #tools, #context, .r-actions'))stopAuto()
  }
  document.addEventListener('pointerdown',userPause,true)
  document.addEventListener('input',userPause,true)
  document.addEventListener('click',userPause,true)
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&(flow||armed))stopAuto()})
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&flow)stopAuto('已取消自动接续。')})
  window.addEventListener('pagehide',cancel)
  if(document.getElementById('modal'))new MutationObserver(()=>{
    if(flow&&document.getElementById('modal').open)stopAuto()
  }).observe(document.getElementById('modal'),{attributes:true,attributeFilter:['open']})

  function compare(t){
    if(!t||!t.entries)return
    const entries=t.entries.filter(e=>!e.superseded&&e.kind==='answer'&&['codex','agy'].includes(e.who))
    const rounds=[...new Set(entries.map(e=>e.round))].sort((a,b)=>b-a)
    if(!rounds.length)return toast('等待成员发表观点后再进行对比。')
    const rows=rounds.map(n=>'<option value="'+Number(n)+'">第 '+Number(n)+' 轮</option>').join('')
    modal('观点对比','<div class="mode-compare"><div class="mode-compare-top"><select id="compareRound" aria-label="对比轮次">'+rows+
      '</select><span>按本轮公开回答并列，统计含重试和补充调用</span></div><div class="modes-grid" id="compareBody"></div></div>')
    function draw(){
      const round=Number($('compareRound').value)
      $('compareBody').innerHTML=['codex','agy'].map(who=>{
        const calls=t.calls.filter(c=>c.round===round&&c.who===who)
        const answers=entries.filter(e=>e.round===round&&e.who===who)
        const measured=calls.filter(c=>Number.isFinite(c.usage?.input)&&Number.isFinite(c.usage?.output))
        const tokens=measured.reduce((sum,c)=>sum+c.usage.input+c.usage.output,0)
        const timed=calls.filter(c=>Number.isFinite(c.at)&&Number.isFinite(c.end))
        const seconds=(timed.reduce((v,c)=>v+Math.max(c.end-c.at,0),0)/1000).toFixed(1)
        const stats=[calls.length+' 次调用',timed.length?seconds+' 秒':'',measured.length?tokens.toLocaleString('zh-CN')+' tokens'+(measured.length<calls.length?'（部分）':''):'无用量报告'].filter(Boolean).join(' · ')
        return '<section><h3>'+ava(who)+esc(names[who])+'</h3><small>'+stats+'</small>'+
          (answers.length?answers.map(e=>'<div class="body">'+format(e.text)+'</div>').join(''):'<p>本轮没有这位成员的完整回答。</p>')+'</section>'
      }).join('')
    }
    $('compareRound').onchange=draw;draw()
  }
  return {open,compare,payload,observe,cancel,refresh,caption}
})()
