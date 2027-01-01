'use strict'
// The editable team exists in the new-task form only. All task actions are
// derived from the host's immutable task record, never from that form.
const TaskTeam=(()=>{
  const cli=['agy','codex','claude']
  let custom=null
  function classic(id){
    const planner=id==='claude'?'claude':'agy'
    return {planner,executor:'codex',reviewers:[planner],consultants:[]}
  }
  function roles(t){
    if(!t)return custom||classic($('taskAdvisor').value)
    if(t.parallel){
      const p=t.parallel
      return {planner:p.planner,reviewers:p.review?.order||[...new Set(p.jobs.map(j=>j.reviewer))],consultants:[]}
    }
    return t.taskTeam||classic(t.advisor)
  }
  const group=team=>[...new Set([team.planner,team.executor,...team.reviewers,...(team.consultants||[])])]
  const ids=t=>t?.parallel?[...new Set([...(t.parallel.auto?[t.parallel.planner]:[]),...t.parallel.jobs.flatMap(j=>[j.agent,j.reviewer])])]:group(roles(t))
  function label(id,t){
    if(!Providers.is(id))return names[id]||'成员'
    const p=Providers.get(id)
    return (t?.memberNames?.[id]||p?.name||'文字顾问')+(p?'':'（已移除）')
  }
  const namesOf=(arr,t)=>arr.map(id=>label(id,t)).join('、')
  function duty(id,t){
    const {planner,executor,reviewers}=roles(t)
    if(t?.parallel)return [planner===id&&t.parallel.auto?'规划':'',t.parallel.jobs.some(j=>j.agent===id)?'执行':'',reviewers.includes(id)?'验收':''].filter(Boolean).join(' · ')||'参与成员'
    if(Providers.is(id))return '文字顾问'
    if(id===executor)return '复核与执行'
    return id===planner?reviewers.includes(id)?'规划与验收':'规划者':'独立验收'
  }
  function actor(t,phase=t?.state){
    if(!t||t.mode==='room')return null
    const team=roles(t)
    if(phase==='splitting')return team.planner
    if(phase==='proposal')return team.consultants?.[t.consultIndex||0]||team.planner
    if(phase==='response'||phase==='execute')return team.executor
    if(phase==='review')return team.reviewers[t.reviewIndex||0]
    return null
  }
  const invalid=t=>!!t?.reviewInvalid&&t.state!=='closed'
  function stage(t){
    if(invalid(t))return '验收失效'
    if(t.state==='proposal'&&Providers.is(actor(t)))return '正在咨询'
    if(t.state==='response')return '正在复核'
    if(t.state==='review'&&roles(t).reviewers.length>1)
      return '验收 '+((t.reviewIndex||0)+1)+' / '+roles(t).reviewers.length
    return labels[t.state]
  }
  function writerNote(id){
    return id==='codex'?'Codex 获批后可在工作副本中编辑文件、运行命令。':
      label(id)+' 获批后仅可编辑副本文件，不运行命令。需要运行程序的验证仍待核对。'
  }
  function refresh(){
    const {planner,executor,reviewers,consultants}=roles()
    $('taskIntro').textContent=label(planner)+' 规划，'+label(executor)+' 复核。你批准后才会执行。'
    $('simpleAdvisor').hidden=!!custom
    $('taskTeamSetup').querySelector('span').textContent=custom?'调整分工':'自定义分工'
    $('taskTeamReset').hidden=!custom
    $('taskConsultants').hidden=!consultants.length
    $('taskConsultants').textContent=consultants.length?'文字顾问 · '+namesOf(consultants)+'　提交前核对目标与地址':''
    $('taskConsultants').title=namesOf(consultants)
    $('executorLabel').textContent=label(executor)+' 执行'
    $('advisorLabel').textContent=namesOf(reviewers)+' 验收'
    $('taskPlanLabel').textContent=label(planner)+' 规划'
    $('taskTeamControls').title=writerNote(executor)
  }
  function reset(){
    custom=null
    refresh()
    if(!task&&!Room.visible())monitors()
  }
  function changeProject(previous,next,carry){
    if(!custom?.consultants.length)return
    if(Projects.keyOf(previous?.cwd)===Projects.keyOf(next?.cwd)||!previous&&carry)return
    custom={...custom,consultants:[]}
  }
  function started(){
    if(custom?.consultants.length)custom={...custom,consultants:[]}
  }
  function edit(){
    if(task||Room.visible()||pendingProject||busy)return toast('请先等待当前操作结束。')
    const cwd=project?.cwd,team=structuredClone(roles())
    const options=cli.map(id=>'<option value="'+id+'">'+esc(names[id])+'</option>').join('')
    const known=[...new Set([...Providers.list().map(p=>p.id),...team.consultants])]
    const reviewers=cli.map(id=>'<label>'+ava(id)+'<span>'+esc(names[id])+'</span>'+
      '<input type="checkbox" name="taskReviewer" value="'+id+'"></label>').join('')
    const advisors=known.map(id=>{
      const profile=Providers.get(id)
      return '<label class="task-consult-row">'+ava(id)+'<span><b>'+esc(label(id))+'</b><small>'+
        esc(profile?profile.model+' · '+profile.baseUrl:'已移除，请取消勾选')+'</small></span>'+
        '<input type="checkbox" name="taskConsultant" value="'+id+'"></label>'
    }).join('')
    const body='<div id="taskTeamEditor">'+
      '<div class="task-template"><button type="button" data-task-preset="pair">双人协作</button><button type="button" data-task-preset="trio">三人协作</button><span id="taskTeamCount"></span></div>'+
      '<div class="task-role-grid"><label>规划者<select id="taskPlanner">'+options+'</select></label>'+
      '<label>执行者<select id="taskExecutor">'+options+'</select></label></div>'+
      '<p id="taskWriterHint"></p><div class="task-subheading">独立验收 <small>选择 1–2 位，执行者不可自验</small></div>'+
      '<div class="task-reviewers">'+reviewers+'</div>'+
      '<details class="task-consults" '+(team.consultants.length||known.length&&known.length<=3?'open':'')+'>'+
      '<summary>'+icon('chevron')+'文字顾问 <small id="taskConsultCount"></small></summary>'+
      '<p>'+(known.length?'仅在首次规划前提供任务目标，不附加项目目录、资料、记忆或后续发言。提交前会逐一列出接收方。':'暂无可选服务。可在侧栏「API 与本地模型」添加连接，再回到这里选择。')+'</p>'+
      '<div class="task-consult-list">'+advisors+'</div></details>'+
      '<p id="taskTeamNotice" role="status"></p></div>'
    modal('任务分工',body,()=>{
      if(task||Room.visible()||pendingProject||busy||project?.cwd!==cwd)return toast('当前项目已变更，请重新设置。')
      if(problem())return toast(problem())
      const isClassic=team.executor==='codex'&&team.reviewers.length===1&&team.reviewers[0]===team.planner&&!team.consultants.length
      custom=isClassic?null:structuredClone(team)
      if(isClassic)$('taskAdvisor').value=team.planner
      refresh();monitors()
    },'使用此分工')
    const el=$('taskTeamEditor')
    function problem(){
      if(team.planner===team.executor)return '规划者和执行者需要使用不同的客户端。'
      if(!team.reviewers.length||team.reviewers.includes(team.executor))return '请选择至少一位独立验收者。'
      if(group(team).length>6)return '每个任务最多六位成员，请减少文字顾问。'
      if(team.consultants.some(id=>!Providers.get(id)))return '请先取消已移除的文字顾问。'
      return ''
    }
    function render(){
      $('taskPlanner').value=team.planner
      $('taskExecutor').value=team.executor
      $('taskWriterHint').textContent=writerNote(team.executor)
      const count=group(team).length
      $('taskTeamCount').textContent=count+' / 6 位成员'
      $('taskConsultCount').textContent='可选 · 已选 '+team.consultants.length+' 位'
      for(const box of el.querySelectorAll('input')){
        const review=box.name==='taskReviewer'
        box.checked=(review?team.reviewers:team.consultants).includes(box.value)
        box.disabled=review?box.value===team.executor:!box.checked&&(count>=6||!Providers.get(box.value))
      }
      const bad=problem()
      const missing=group(team).filter(id=>!Providers.is(id)&&!clients[id])
      $('taskTeamNotice').textContent=bad||(missing.length?'本机尚未检测到 '+namesOf(missing)+'。启动前请检查客户端。':'保存分工不会发起调用。启动后成员固定，调整团队请新建任务。')
      $('taskTeamNotice').classList.toggle('task-invalid',!!bad)
      $('modal').querySelector('footer [data-action=accept]').disabled=!!bad
      for(const b of el.querySelectorAll('[data-task-preset]')){
        const trio=b.dataset.taskPreset==='trio'
        b.setAttribute('aria-pressed',String(team.executor==='codex'&&team.planner==='agy'&&team.reviewers.length===1&&team.reviewers[0]===(trio?'claude':'agy')))
      }
    }
    el.onchange=e=>{
      const {id,name,value,checked}=e.target
      if(id==='taskPlanner'||id==='taskExecutor'){
        const role=id==='taskPlanner'?'planner':'executor'
        const other=role==='planner'?'executor':'planner'
        if(team[other]===value)team[other]=team[role]
        team[role]=value
        team.reviewers=team.reviewers.filter(w=>w!==team.executor)
        if(!team.reviewers.length)team.reviewers=[team.planner]
      }else if(name==='taskReviewer'||name==='taskConsultant'){
        const chosen=team[name==='taskReviewer'?'reviewers':'consultants']
        if(checked&&!chosen.includes(value))chosen.push(value)
        if(!checked&&chosen.includes(value))chosen.splice(chosen.indexOf(value),1)
      }
      render()
    }
    el.onclick=e=>{
      const button=e.target.closest('[data-task-preset]')
      if(!button)return
      Object.assign(team,classic('agy'))
      if(button.dataset.taskPreset==='trio')team.reviewers=['claude']
      render()
    }
    render()
  }
  function describe(t){
    const team=roles(t)
    const row=(role,ids)=>'<div class="task-who"><span>'+role+'</span><b>'+esc(namesOf(ids,t))+'</b></div>'
    return '<div class="task-assignment">'+row('规划者',[team.planner])+row('复核与执行',[team.executor])+
      row('独立验收',team.reviewers)+(team.consultants?.length?row('文字顾问',team.consultants):'')+'</div>'
  }
  function info(t){
    if(t?.parallel)return modal('并行任务分工',t.parallel.jobs.map(j=>'<h3>'+esc(label(j.agent,t))+' 执行 · '+esc(label(j.reviewer,t))+' 验收</h3><p>'+esc(j.text||'待填写')+'</p>').join('')+'<p>每人使用独立副本。只有你勾选的文件才写回；共同交付时由未参与该文件的指定成员验收，无法独立验收的部分请人工核对。</p>')
    modal('本次任务分工',describe(t)+'<p>'+esc(writerNote(roles(t).executor))+'</p>'+
      '<p>只有你明确批准的本轮可以执行。每位验收者独立查看成果，不参与写入。文字顾问仅参与开始时的目标咨询。</p>')
  }
  function confirmConsultants(goal,ids,t,action){
    const recipients=()=>ids.map(id=>{
      const profile=Providers.get(id)
      return profile?{id,name:profile.name,model:profile.model,url:profile.baseUrl}:null
    })
    const recipientsAtPrompt=recipients()
    const retry=!!t
    if(!ids.length||recipientsAtPrompt.some(p=>!p||retry&&p.model!==t.consultantModels?.[p.id])){
      return toast(retry?'顾问已移除或模型已变化。请选择「再讨论一轮」跳过剩余顾问。':'顾问连接已移除，请重新选择任务分工。')
    }
    const rows=recipientsAtPrompt.map(p=>'<div class="task-consult-row">'+ava(p.id)+'<span><b>'+esc(p.name)+' · '+esc(p.model)+'</b><small>'+esc(p.url)+'</small></span></div>').join('')
    const hint=retry?'仅重试未完成的顾问，不重复已完成的咨询。「再讨论一轮」会跳过剩余顾问。':'仅在首次规划前咨询。顾问意见会交给本机规划者。'
    modal(retry?'重新核对未完成的咨询':'核对文字顾问与任务目标',
      '<div id="taskConsent"><p>'+hint+' 不附加项目文件、目录、记忆或后续发言。请先检查目标原文中是否含有路径、密钥或未获授权的资料。</p>'+
      '<div class="task-consult-list">'+rows+'</div><div class="task-subheading">任务目标原文</div>'+
      '<div tabindex="0" id="taskConsultGoal">'+esc(goal)+'</div>'+
      '<label class="r-check"><input type="checkbox" id="taskConsultConfirm">我已核对服务地址和目标全文，同意本次发送。</label></div>',()=>{
        if(!$('taskConsultConfirm').checked||JSON.stringify(recipients())!==JSON.stringify(recipientsAtPrompt))
          return toast('接收方或模型已变化，请重新核对。')
        action({consultationConfirmed:true,consultantModels:Object.fromEntries(recipientsAtPrompt.map(p=>[p.id,p.model]))})
      },retry?'确认重试咨询':'确认并发送')
    const accept=$('modal').querySelector('footer [data-action=accept]')
    accept.disabled=true
    $('taskConsultConfirm').onchange=e=>{accept.disabled=!e.target.checked}
  }
  function create(data){
    const chosen=custom?structuredClone(custom):null
    if(chosen)data.taskTeam=chosen
    else data.advisor=$('taskAdvisor').value
    const launch=consent=>{
      if(task||Room.visible()||busy||offline||pendingProject||project?.cwd!==data.path||
         $('goal').value.trim()!==data.text||$('taskInherit').checked!==data.useMemory||
         JSON.stringify(chosen)!==JSON.stringify(custom))return toast('任务内容或分工已变化，请重新提交。')
      send('create',{...data,...consent})
      $('taskInherit').checked=false
      $('start').disabled=true
    }
    if(chosen?.consultants.length)confirmConsultants(data.text,chosen.consultants,null,launch)
    else launch({})
  }
  function approve(t,a,data,go){
    const team=roles(t)
    const warning=a==='retry'?'上次可能已经修改文件，请先核对现有结果。':''
    modal('允许 '+label(team.executor,t)+' 修改工作副本？',
      '<p class="pathname">'+esc(t.cwd)+'</p><p>'+esc(repoLabel(t.repo))+'</p>'+describe(t)+
      '<p>'+warning+esc(writerNote(team.executor))+' 本次会复制受支持的本地文件，排除隐藏项和部分不支持的资料。请核对项目范围。你确认并应用所选变更后，才会在原项目由 '+esc(namesOf(team.reviewers,t))+' 验收。</p>'+
      (data.text?'<p>补充要求　'+esc(data.text)+'</p>':''),()=>{
        if(task?.id!==t.id||task.rev!==t.rev||busy||offline)return toast('任务状态已变化，请重新核对。')
        data.confirmed=true
        go()
      },'批准副本执行')
  }
  function recheck(t,go){
    if(!t.approval)return toast('缺少执行后的版本记录，请重新规划。')
    const reviewers=roles(t).reviewers
    modal('全部重新验收？',
      '<p>请先将项目恢复到执行后的原版本。系统会核对工作区，版本不一致时不会调用验收者。</p>'+
      '<p>由 '+esc(namesOf(reviewers,t))+' 从头验收。本次只读，不会再次执行或修改文件。</p>',()=>{
        if(task?.id!==t.id||task.rev!==t.rev||!invalid(task)||!task.approval||busy||offline)
          return toast('任务状态已变化，请重新核对。')
        go()
      },'核对并验收')
  }
  function retry(t,data,go){
    const team=roles(t),id=actor(t,t.retry)
    if(t.retry==='proposal'&&Providers.is(id)){
      return confirmConsultants(t.goal,team.consultants.slice(t.consultIndex||0),t,consent=>{
        if(task?.id!==t.id||task.rev!==t.rev||busy||offline)return toast('任务状态已变化，请重新核对。')
        Object.assign(data,consent);go()
      })
    }
    if(t.retry==='review'&&(t.taskTeam||t.parallel)){
      const rest=team.reviewers.slice(t.reviewIndex||0)
      return modal('重试未完成的验收？','<p>接下来由 '+esc(namesOf(rest,t))+' 继续验收，不重复已完成的验收，不再执行或写入文件。</p>',()=>{
        if(task?.id===t.id&&task.rev===t.rev&&!busy&&!offline)go()
      },'继续验收')
    }
    go()
  }
  function retryHint(t){
    if(invalid(t)){
      const hint=t.approval?'若保留当前改动，请重新规划。全部重新验收需要恢复到执行后的原版本。':
        '缺少可核对的执行后版本。请先重新规划，确认新方案后再批准写入。'
      return '<p class="task-retry-hint" role="status">'+hint+'</p>'
    }
    if(!t.retry||!t.taskTeam)return ''
    const id=actor(t,t.retry)
    const text=Providers.is(id)?'文字顾问 '+label(id,t)+' 未完成。「再讨论一轮」将跳过剩余顾问。':
      t.retry==='review'?'验收中断，重试从 '+label(id,t)+' 开始，不会再次执行。':
      '待重试 · '+label(id,t)+' · '+labels[t.retry]
    return '<p class="task-retry-hint">'+esc(text)+'</p>'
  }
  return {actor,stage,invalid,roles,ids,label,duty,edit,reset,refresh,changeProject,started,info,create,approve,retry,retryHint,recheck}
})()
