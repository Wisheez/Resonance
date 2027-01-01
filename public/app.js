'use strict'
const $=id=>document.getElementById(id)
const shapes={
 server:'M3 4h18v6H3zM3 14h18v6H3zM6.5 7h.5M6.5 17h.5',
 trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
 copy:'M9 9h12v12H9zM15 5V3H3v12h2',panelRight:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M15 4v16',
 folderPlus:'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z M12 10.5v6m-3-3h6',
 pin:'m14 3 7 7-3 1-4 4-.5 4.5-9-9L9 10l4-4zM9 15l-6 6',
 compose:'M13 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6M16.8 3.2a2.35 2.35 0 0 1 3.4 3.3L12 14.6l-4 1 1-4.1Z',
 task:'M9 4H6a2.5 2.5 0 0 0-2.5 2.5v12A2.5 2.5 0 0 0 6 21h12a2.5 2.5 0 0 0 2.5-2.5v-12A2.5 2.5 0 0 0 18 4h-3M9 3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3H9zM12 10v7m-3.5-3.5h7',
 up:'M12 20V4m-7.5 7.5L12 4l7.5 7.5',tick:'m5 12 4.3 4.4L19 6.7',
 layers:'m12 3-10 5 10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
 pen:'m4 16-1 5 5-1L20 8a3 3 0 0 0-4-4ZM14 6l4 4',
 sliders:'M3 7h3m6 0h9M3 17h9m6 0h3M6 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M12 17a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
 bulb:'M9 17v-1.4C9 13 5.5 13 5.5 8.8a6.5 6.5 0 1 1 13 0C18.5 13 15 13 15 15.6V17ZM10 21h4',
 review:'M11 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9l4 4v3M9 8h5m-5 4h2m3 7 1-3 5-5a1.8 1.8 0 0 1 2.5 2.5l-5 5L14 20Z',
 book:'M12 6C8 3 5 3 2 4V19C5 18 8 18 12 21C16 18 19 18 22 19V4C19 3 16 3 12 6V21',
 clip:'M21 11 12 20a6 6 0 0 1-8-9l9-9a4.3 4.3 0 0 1 6 6l-9 9a2 2 0 1 1-3-3l8-8',
 display:'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 17v4m-4 0h8',
 sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.3 1.3m11.4 11.4L19 19M5 19l1.3-1.3M17.7 6.3 19 5M7.5 12a4.5 4.5 0 1 0 9 0 4.5 4.5 0 1 0-9 0',
 moon:'M21 14a9.4 9.4 0 0 1-11-11 9.2 9.2 0 1 0 11 11Z',
 tag:'M3 4a1 1 0 0 1 1-1h8l9 9a1.5 1.5 0 0 1 0 2l-7 7a1.5 1.5 0 0 1-2 0l-9-9ZM8 8h.1',
 redo:'M3 11a9 9 0 0 1 15.5-5.3L21 8M21 3v5h-5M21 13a9 9 0 0 1-15.5 5.3L3 16m0 5v-5h5',
 memory:'M17 12a7 7 0 1 0-10 4.5V21l5-2h1m5-4v7m-3.5-3.5h7',
 next:'m5 6 6 6-6 6m8-12 6 6-6 6',
 plus:'M12 5v14M5 12h14',search:'M20.5 20.5 16 16M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Z',
 panel:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M9 4v16',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 5 2.2c-1 .8-2 1-2 2.6M12 17h.01',
 chevron:'m9 5 7 7-7 7',down:'m6 9 6 6 6-6',arrow:'M4 12h16m-7-7 7 7-7 7',
 folder:'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z M3 10h18',
 chat:'M20.5 14a3 3 0 0 1-3 3H10l-6.5 4V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3v8ZM8 8h8m-8 4h5',
 approve:'M8 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-2M8 2h8v4H8ZM8 13l3 3 5-6',
 code:'m7 7-5 5 5 5m10-10 5 5-5 5m-4-13-2 16',
 check:'m8 12 3 3 5-6M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z',
 shield:'M12 2 3.5 5.5V11c0 6 5 9 8.5 11 3.5-2 8.5-5 8.5-11V5.5ZM8 12l3 3 5-6',
 history:'M3 4v5h5M3.5 9A9 9 0 1 1 4 16m8-9v5l4 2',
 export:'M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4M12 3v12m-5-5 5 5 5-5',
 branch:'M6 4v12m0 0a3 3 0 1 0 0 6 3 3 0 1 0 0-6Zm12-8a3 3 0 1 0 0-6 3 3 0 1 0 0 6Zm0 0q0 8-12 8',
 stop:'M6 6h12v12H6Z',close:'M6 6l12 12M18 6 6 18',files:'M10 3h6l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3Zm4 0v6h6M9 13h6m-6 4h4',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2', alert:'M12 8v5m0 3v.3M12 2 1 21h22Z',
 laptop:'M4 16V5h16v11M2 19h20'
}
const icon=k=>'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="'+shapes[k]+'"/></svg>'
document.querySelectorAll('[data-icon]').forEach(n=>n.outerHTML=icon(n.dataset.icon))

// An envelope of crossing curves echoes the small mark in the sidebar.
document.querySelectorAll('.wave').forEach((node,index)=>{
  const id='ribbon'+index
  const traces=Array.from({length:13},(_,i)=>{
    const t=i/12
    const points=Array.from({length:131},(_,j)=>{
      const x=Math.PI*j/130
      const y=40+(33-5*t)*Math.pow(Math.sin(x),1.55)*Math.sin(3.8*x-2.65*t-.35)
      return 2*j+','+y.toFixed(2)
    })
    return '<polyline points="'+points.join(' ')+'"/>'
  })
  node.innerHTML='<svg viewBox="0 0 260 80" fill="none" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true"><defs><linearGradient id="'+id+'" gradientUnits="userSpaceOnUse" x1="0" x2="260"><stop stop-color="#54bffc" stop-opacity="0"/><stop offset=".24" stop-color="#38a9f4"/><stop offset=".53" stop-color="#4666e9"/><stop offset=".78" stop-color="#9072ea"/><stop offset="1" stop-color="#ab81fa" stop-opacity="0"/></linearGradient></defs><g stroke="url(#'+id+')">'+traces.join('')+'</g></svg>'
})

const scheme=matchMedia('(prefers-color-scheme: dark)')
let appearance='system'
function applyTheme(value){
  const modes={system:'display',light:'sun',dark:'moon'}
  appearance=Object.hasOwn(modes,value)?value:'system'
  document.documentElement.dataset.theme=appearance==='system'?(scheme.matches?'dark':'light'):appearance
  $('theme').innerHTML=icon(modes[appearance])
  for(const el of $('themes').children)el.setAttribute('aria-pressed',String(appearance===el.dataset.themeValue))
}
try{applyTheme(localStorage.getItem('resonance.appearance'))}catch{applyTheme('system')}
scheme.addEventListener('change',()=>applyTheme(appearance))
function themeMenu(open){
  $('themes').hidden=!open
  $('theme').setAttribute('aria-expanded',String(open))
  if(open)$('themes').querySelector('[aria-pressed=true]').focus()
}
document.addEventListener('click',e=>{
  const option=e.target.closest('[data-theme-value]')
  if(option){
    applyTheme(option.dataset.themeValue)
    try{localStorage.setItem('resonance.appearance',appearance)}catch{}
    $('theme').focus()
  }
  themeMenu(!!e.target.closest('#theme')&&$('themes').hidden)
})
document.addEventListener('keydown',e=>{
  if(e.isComposing||$('modal').open)return
  if(e.key==='Escape'&&!$('themes').hidden){themeMenu(false);$('theme').focus()}
  if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k'){
    e.preventDefault()
    themeMenu(false)
    document.body.classList.remove('compact')
    $('search').focus();$('search').select()
  }
})
$('themes').addEventListener('focusout',e=>{
  if(e.relatedTarget&&!$('themes').contains(e.relatedTarget)&&e.relatedTarget!==$('theme'))themeMenu(false)
})
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const lastPart=s=>s.split(/[\\/]/).filter(Boolean).pop()||s
const time=at=>new Date(at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
const day=at=>new Date(at).toLocaleDateString('zh-CN',{month:'short',day:'numeric'})
const date=at=>new Date(at).toLocaleString('zh-CN',{hour12:false})
const labels={proposal:'正在提案',response:'正在回应',planned:'等待你批准',execute:'副本执行中',preview:'待确认变更',review:'正在验收',reviewed:'等待你决定',failed:'需要处理',stopped:'已停止',closed:'已结束'}
Object.assign(labels,{splitting:'正在拆分',parallelPlan:'待确认分工',parallelRun:'并行执行中',parallelResults:'待汇总',listening:'等你发言',speaking:'发言中',halted:'已中断',archived:'已归档'})
const retryNames={proposal:'重试提案',response:'重试回应',execute:'重新批准执行',review:'仅重试验收'}
const names=new Proxy({agy:'Antigravity',codex:'Codex',claude:'Claude Code',me:'你',system:'Resonance'},{get:(base,id)=>Providers.is(id)?Providers.label(id,task):base[id]})
const agentOf={proposal:'agy',response:'codex',execute:'codex',review:'agy'}
const actor=t=>TaskTeam.actor(t)
let tasks=[], task=null, busy=null, clients={},project=null,matches=null,initialized=false, pendingFolder=null, requested=0, pendingProject=false, timer, showStart=false, offline=false
let currentID=null,activeTask=null, forceBottom=false,dialogAction=null
const drafts=new Map()
const api=window.chrome?.webview
const send=(type,m={})=>api?.postMessage({type,...m})
const ava=who=>Providers.is(who)?Providers.avatar(who):who==='me'?'<span class="ava self">你</span>':'<span class="ava"><img src="'+(Members.ids.includes(who)?who:'codex')+'.svg" alt=""></span>'
const button=(act,txt,cls='',sym='')=>'<button data-action="'+act+'" class="'+cls+'">'+(sym?icon(sym):'')+txt+'</button>'
const badge=(state,caption=labels[state])=>'<span class="badge '+(['failed','halted'].includes(state)?'warn':['closed','stopped','archived'].includes(state)?'pale':agentOf[state]||['speaking','splitting','parallelRun'].includes(state)?'live':'')+'">'+esc(caption)+'</span>'
function toast(s){
  clearTimeout(timer)
  $('toast').textContent=s
  $('toast').hidden=false
  timer=setTimeout(()=>$('toast').hidden=true,4200)
}
function modal(title,content,action,ok='知道了'){
  dialogAction=action
  $('modal').innerHTML='<h2>'+esc(title)+'<button data-action="dismiss" class="iconButton" aria-label="关闭">'+icon('close')+'</button></h2><div class="dialogBody">'+content+'</div><footer>'+(action?button('dismiss','取消'):'')+button('accept',ok,'primary')+'</footer>'
  if(!$('modal').open)$('modal').showModal()
}
function help(){
  modal('使用指南','<h3>并行任务</h3><p>先在「新建任务」选项目，再点「并行任务」。手动拆分或让 AI 建议 2–3 份可独立完成的任务。核对每位执行者和交叉验收者后再批准。暂停会停止该次调用，重试从头执行这一项。不同版本需要你选择，写回前还可逐项取消勾选。</p><h3>工作区文件与备份</h3><p>从项目旁的 ⋯、任务页或项目讨论的更多菜单打开「工作区文件」。可新建、编辑、重命名和删除支持的文件。预览后确认才会写入。每次写入会自动备份，切换到「备份」可核对反向变更并撤销。若当前文件与备份后的版本不符，会停止覆盖。</p><p>AI 执行者在临时副本中产生候选改动。点「查看变更」逐项勾选和确认，才会写回原目录并开始验收。未选项会丢弃。发生冲突请先放弃旧预览并重新规划。</p><h3>API 与本地模型</h3><p>从左栏添加连接。选择协议，填入成员名称、基础地址和模型 ID，远程服务需填写密钥。获取模型会向指定服务查询列表，保存时不发起网络请求。点击「加入讨论」核对成员并保存。接口默认只接收本次问题、主动引用和角色要求，启用历史、记忆或资料后，相关文字也会发送给该服务。回复会保存在本机并可能在后续讨论中共享。请核实服务商的隐私政策与费用。</p><h3>团队与权限</h3><p>在新讨论或等待发言时设置每位成员的角色与读取权限。团队预设可以跨项目复用，但不包含资料、记忆或自动发言轮数。保存记忆时选择「项目共享」或指定成员，并在研究面板查看每位成员本轮收到的内容。专属记忆只交给指定客户端，但公开发言仍可能披露相关信息。</p><h3>选择 AI 成员</h3><p>点「添加成员」或左栏的 ＋，选择一至六位 AI，展开箭头可查看程序路径。项目会记住新讨论的组合。已有讨论保留自己的成员，轮次结束后可更换。加入成员后，下次发言可能会向其提供本场历史与启用的记忆。</p><h3>项目记忆与上下文</h3><p>点讨论顶部的研究面板图标，查看目标、进度、记忆和上下文。点「阶段交接」核对摘录后保存。已启用的记忆可在同目录新讨论中继承。只读讨论不会自动向 GitHub 写入。需要连续讨论时，在「主持人模式」里选择其他模式和轮数。</p><h3>按项目整理</h3><p>点侧栏「项目」旁的文件夹加号，选择本地文件夹。点项目名展开或收起，点右侧的 ＋ 发起讨论，点 ⋯ 新建任务、置顶或改显示名称。按 Ctrl + K 可搜索项目和记录。</p><p>同一文件夹下的任务和讨论会自动归在一起。可用独立讨论旁的 ⋯ 调整侧栏分组，这不会改变原讨论的目录、可用资料或记忆。要使用项目文件，请从项目旁的 ＋ 新建讨论。</p><h3>多人讨论</h3><p>首轮各自作答，之后轮流先说，默认逐轮暂停。输入 @Codex、@Claude、@Antigravity 或 @自定义成员名 加空格可指定发言人，点击「继续一轮」让当前所选成员接着讨论。引用、收藏和分支在消息下方。</p><p>只有你确认的项目记忆会用于同一目录的新讨论。讨论只读。需要实施时，通过「更多」转入任务，核对草稿，另行批准执行。</p><h3>01　连接同一个项目</h3><p>选择本机项目文件夹。如果使用 GitHub，请选已克隆的仓库。相关成员共用当前文件和分支，协作台不会自动提交或推送。</p><h3>02　每轮由你决定</h3><p>任务可用原有双人协作，或点「自定义分工」，选择不同的本机客户端负责规划和执行，由一至两位非执行者独立验收。执行者先复核方案，获批后才可以在工作副本内生成改动。你勾选并确认后才写回。Codex 可在副本中运行命令，Claude Code 和 Antigravity 只能编辑副本文件。可选文字顾问仅在首次规划前收到核对过的任务目标，不会额外获得项目文件或后续发言。重试咨询需要再次确认，选择「再讨论一轮」会跳过尚未完成的顾问。</p><h3>03　查看进度和历史</h3><p>点击消息里的活动记录查看时间与公开进度。运行期间关闭窗口会最小化。执行转入验收或需要决策时会唤起窗口。停止不会撤销已写入的文件。可以用「导出」单独保存记录。</p><h3>04　连接与隐私</h3><p>使用所选成员自己的 CLI 登录与模型服务，可能消耗额度。这里展示 Resonance 发起的独立会话，不读取其他窗口的聊天或内部思维链。长任务只转发原目标和最近的部分上下文。</p><p>历史保存在本机 %LOCALAPPDATA%\\DuoDesk。任务可能出现在本机进程参数或客户端记录里，请勿输入密码、密钥或不允许发给模型的材料。</p>',null)
}
function history(){Projects.render()}
let detected={}, checkTimer
function updateClients(m){
  Providers.sync(m)
  clients=m.clients
  detected=m.details||{}
  monitors()
  clearTimeout(checkTimer)
  Members.updateEditor()
  if(Members.visible().some(k=>!Providers.is(k)&&!clients[k])){
    checkTimer=setTimeout(()=>{ if(!document.hidden&&!offline)send('checkClients') },6000)
  }
  if(!m.manual)return
  const key=m.manual, info=detected[key]||{}
  const issue=info.code==='ENOENT'?'未找到可用的命令行程序。':('无法访问程序文件，错误码 '+esc(info.code||'未知')+'。')
  const title=names[key]+(clients[key]?' 已找到':' 检测结果')
  const text=clients[key]?'当前使用的命令行程序':issue+' 已检查默认安装目录和 PATH，以下是其中一个检查位置。'
  modal(title,'<p>'+text+'</p><p class="pathname">'+esc(info.path||'没有可用路径')+'</p><p>检测仅检查本地文件，不调用模型或验证登录。'+(clients[key]?'':'当前草稿已保留，修复后可直接重检。')+'</p>',clients[key]?null:()=>send('checkClients',{manual:key}),clients[key]?'知道了':'重新检测')
}
window.addEventListener('focus',()=>{if(initialized&&!offline)send('checkClients')})
function monitors(){
  $('monitors').innerHTML='<div class="cap">'+(Room.visible()?'讨论成员':'任务成员')+Members.menuButton()+'</div>'+Members.visible().map(w=>{
    const working=activeTask&&(actor(activeTask)===w||activeTask.state==='parallelRun'&&activeTask.parallel?.jobs.some(j=>j.agent===w&&j.status==='running')||activeTask.calls?.some(c=>c.who===w&&c.status==='active'))
    const code=detected[w]?.code
    const status=working?activeTask.state==='parallelRun'?'执行中':TaskTeam.stage(activeTask):!initialized?'检查中':Providers.is(w)?clients[w]?'已配置':'已移除':clients[w]?'待命':code&&code!=='ENOENT'?'访问失败':'未找到'
    return '<button class="person" title="'+(working?'查看当前任务':Providers.is(w)?esc(Providers.description(w)):'点击重新检测并查看程序路径')+'" data-action="'+(working?'live':'check-'+w)+'">'+ava(w)+'<span><b>'+esc(names[w])+'</b><small>'+(Room.visible()?'讨论成员':TaskTeam.duty(w,task))+'</small></span><em class="'+(working?'blue':clients[w]?'online':'warn')+'">'+status+'</em></button>'
  }).join('')
}
function repoLabel(r){
  if(!r)return '正在检查项目…'
  if(!r.git)return r.dirty===-1?'无法读取仓库信息':'本地文件夹'
  return [r.remote||'本地仓库',r.branch,r.dirty<0?'变更数量未知':r.dirty?r.dirty+' 个待提交路径':'工作区干净'].join('  ·  ')
}
const taskDrafts=new Map()
let pendingTaskDraft=''
function switchTaskProject(next,{carry=false,draft=''}={}){
  const old=Projects.keyOf(project?.cwd),key=Projects.keyOf(next?.cwd)
  const field=$('goal'),memory=$('taskInherit')
  if(old!==key){
    const previous={text:field.value,memory:memory.checked}
    const saved=taskDrafts.get(key)||Session.readDraft('new-task:'+key)
    const move=carry&&!project&&next&&!draft&&previous.text&&!saved?.text
    if(move)Session.clear('new-task:'+old)
    else taskDrafts.set(old,previous)
    const selected=move?previous:saved
    taskDrafts.delete(key)
    field.value=selected?.text||''
    memory.checked=!!next&&selected?.memory===true
  }
  TaskTeam.changeProject(project,next,carry&&!draft)
  project=next
  if(!task&&!Room.visible())monitors()
  if(draft){field.value=draft.slice(0,4500);memory.checked=false}
  Session.remember(field)
}
function selectProject(path,draft=''){
  Research.close()
  if(!path)return
  if(!draft&&(task||Room.visible()))home()
  pendingTaskDraft=draft
  pendingProject=true
  send('inspect',{path,request:++requested})
  refreshHome()
}
const previousTask=()=>tasks.find(t=>t.mode!=='room')
function refreshHome(){
  TaskTeam.refresh()
  if(!task&&!Room.visible())Session.restore($('goal'))
  $('kbTask').hidden=!project
  $('goal').readOnly=pendingProject
  $('taskInherit').disabled=pendingProject
  $('parallelNew').disabled=pendingProject||!!busy||offline
  $('taskFiles').disabled=pendingProject||!!busy||offline
  $('picker').querySelector('span').textContent=pendingProject?'正在检查…':project?lastPart(project.cwd):'选择项目文件夹'
  $('picker').title=project?.cwd||''
  $('picker').className=project?'selected':''
  $('selected').innerHTML=project?icon(project.repo.git?'branch':'folder')+'<span title="'+esc(project.cwd)+'">'+esc(repoLabel(project.repo))+'</span>':previousTask()&&!pendingProject?'<button data-action="previous">上次项目　'+esc(lastPart(previousTask().cwd))+'</button>':''
  $('start').disabled=offline||!!busy||pendingProject||!initialized
}
function remember(){Room.remember();if(task&&$('note'))drafts.set(task.id,$('note').value)}
function home(){
  remember()
  Room.leave()
  task=null
  currentID=null
  $('home').hidden=false
  $('thread').hidden=true
  $('headline').textContent='新建任务'
  $('tools').innerHTML=busy?button('live','返回运行中的任务','mild','clock'):'<span class="local">'+icon('laptop')+'历史保存在本机</span>'
  refreshHome()
  history()
  $('goal').focus()
  monitors()
}
function format(s){return Rich.format(s)}
function renderEntry(e,i,t){
  const stamp='<time title="'+date(e.at)+'">'+time(e.at)+'</time>'
  if(e.invalidated){
    const label=e.kind==='activity'?'活动记录':e.title
    const content=e.kind==='activity'?e.step.items.map(l=>'<p>'+esc(l.text)+'</p>').join(''):format(e.text)
    return '<details class="invalid-review" data-index="'+i+'"><summary>'+icon('chevron')+
      '<b>验收失效</b><span>'+esc(TaskTeam.label(e.who,t))+' · '+esc(label)+'</span>'+stamp+
      '</summary><div class="body">'+content+'</div></details>'
  }
  if(e.kind==='activity'){
    const live=i===t.entries.length-1&&agentOf[t.state]
    const logs=e.step.items
    const summary=live?(logs.at(-1)?.text||'正在连接客户端…'):(logs.length+' 条活动记录')
    return '<details data-index="'+i+'" class="log '+(live?'running':'')+'"><summary>'+(live?ava(e.who):icon('chevron'))+'<b>'+esc(TaskTeam.label(e.who,t))+' · '+esc(e.title)+'</b><span>'+esc(summary)+'</span>'+stamp+'</summary><div class="logs">'+(logs.length?logs.map(l=>'<p><time>'+time(l.at)+'</time><span>'+esc(l.text)+'</span></p>').join(''):'等待客户端返回公开进度。')+'</div></details>'
  }
  if(e.kind==='files')return '<details class="files" data-index="'+i+'"><summary>'+icon('files')+e.title+' · '+(e.files.length?'列出 '+e.files.length+' 个路径':'查看摘要')+icon('down')+'</summary><p>'+esc(e.text)+'</p>'+e.files.map(f=>'<div>'+esc(f)+'</div>').join('')+'</details>'
  if(e.kind==='warning')return '<div class="warning">'+icon('alert')+'<span><b>'+esc(e.title)+'</b>'+esc(e.text)+'</span></div>'
  return '<article class="'+e.who+'">'+ava(e.who)+'<div><div class="author"><strong>'+esc(TaskTeam.label(e.who,t))+'</strong><span>'+esc(e.title)+'</span>'+stamp+'</div><div class="body">'+format(e.text)+'</div></div></article>'
}
function scrollBottom(){$('feed').scrollTop=$('feed').scrollHeight}
function atBottom(){return $('feed').scrollHeight-$('feed').clientHeight-$('feed').scrollTop<92}
function showTask(t,select=false){
  if(t.mode==='room')return Room.show(t,select)
  Room.leave()
  const old=task
  const changed=old?.id!==t.id
  const follow=changed||forceBottom||atBottom()
  const open=changed?[]:[...$('chat').querySelectorAll('details[open]')].map(d=>d.dataset.index)
  const oldTop=$('feed').scrollTop
  if(changed||old.state!==t.state)remember()
  task=t
  currentID=t.id
  $('home').hidden=true
  $('thread').hidden=false
  $('headline').textContent=t.title
  $('headline').title=t.title
  $('tools').innerHTML=badge(t.state,TaskTeam.stage(t))+button('workspace','工作区文件','subtle','files')+button('task-roster','任务分工','subtle','sliders')+button('export','导出','subtle','export')
  $('context').innerHTML='<button data-action="project" title="'+esc(t.cwd)+'">'+icon('folder')+'<b>'+esc(lastPart(t.cwd))+'</b><span>'+esc(repoLabel(t.repo))+'</span></button><b>第 '+t.round+' 轮</b>'
  let round=null
  $('chat').innerHTML=(t.parallel?Parallel.render(t):'')+t.entries.map((e,i)=>{
    const title=round!==e.round?'<div class="round">第 '+e.round+' 轮　'+day(e.at)+'</div>':''
    round=e.round
    return title+renderEntry(e,i,t)
  }).join('')
  $('chat').querySelectorAll('details[data-index]').forEach(d=>{d.open=open.includes(d.dataset.index)})
  if(changed||old.state!==t.state||select||actor(old)!==actor(t)||TaskTeam.invalid(old)!==TaskTeam.invalid(t)||t.parallel) dock(t)
  if(t.parallel)$('feed').scrollTop=changed?0:oldTop
  else if(follow)scrollBottom()
  else $('feed').scrollTop=oldTop
  $('bottom').hidden=atBottom()
  forceBottom=false
  history()
}
function dock(t){
  if(t.mode==='room')return Room.dock(t)
  const b=button
  if(t.state==='closed') $('dock').innerHTML='<div class="controls"><span>此任务已结束，记录已保存</span>'+b('clone','同项目新建任务','mild','plus')+'</div>'
  else if(busy&&busy!==t.id)$('dock').innerHTML='<div class="controls"><span>另一个任务正在运行</span>'+b('live','返回运行中的任务','mild')+'</div>'
  else if(t.parallel&&['splitting','parallelPlan','parallelRun','parallelResults'].includes(t.state))$('dock').innerHTML=Parallel.dock(t)
  else if(t.state==='preview'){
    $('dock').innerHTML='<div class="controls"><b>待确认 '+Number(t.preview?.rows?.length||0)+' 项变更</b><span class="spacer"></span>'+b('workspace-preview','查看变更','primary','files')+'</div>'
  }
  else if(agentOf[t.state]){
    $('dock').innerHTML='<div class="controls"><span class="spin"></span><b>'+esc(TaskTeam.label(actor(t),t))+' '+esc(TaskTeam.stage(t))+'</b><time id="elapsed"></time><span class="spacer"></span>'+b('stop','停止','red','stop')+'</div>'
    tick()
  }else if(t.parallel){
    const retry=t.retry==='review'&&!TaskTeam.invalid(t)
    const again=t.parallel.review?.order?.length&&t.approval&&(t.state==='reviewed'||TaskTeam.invalid(t))
    $('dock').innerHTML='<div class="controls">'+b('parallel-finish','结束任务','subtle')+'<span class="spacer"></span>'+b('parallel-replan','重新分工')+(retry?b('retry','重试未完成验收','primary'):again?b('review','全部重新验收','mild'):'')+'</div>'
  }else{
    const retry=['failed','stopped'].includes(t.state)?(Providers.is(TaskTeam.actor(t,t.retry))?'重试咨询':retryNames[t.retry]):null
    const done=t.state==='reviewed'
    const main=retry|| (done?'生成修改预览':'批准副本执行')
    const actions=TaskTeam.invalid(t)?
      (t.approval?b('review','全部重新验收'):'')+b('discuss','重新规划','primary'):
      (done||t.retry==='execute'?b('review',done?'仅重新验收':'仅验收现有结果'):'')+b('discuss','再讨论一轮')+b(retry?'retry':'execute',main,'primary')
    $('dock').innerHTML='<div class="reply">'+TaskTeam.retryHint(t)+'<textarea aria-label="补充要求" id="note" rows="2" maxlength="2400" placeholder="需要补充要求吗？写在这里，再选择下一步…"></textarea><div class="controls">'+b('finish','结束任务','subtle')+'<span class="spacer"></span>'+actions+'</div></div>'
    $('note').value=drafts.get(t.id)||''
    Session.restore($('note'))
  }
}
function tick(){
  if(!$('elapsed')||!task)return
  const at=task.mode==='room'?(task.calls.find(c=>c.status==='active')?.at||Date.now()):task.entries.at(-1).at
  const sec=Math.max(0,Math.floor((Date.now()-at)/1000))
  $('elapsed').textContent=Math.floor(sec/60)+' 分 '+sec%60+' 秒'
}
setInterval(tick,1000)
function exportText(){
  const bodyText='# '+task.title+'\n\n项目　'+lastPart(task.cwd)+'\n\n'+repoLabel(task.repo)+'\n\n'+task.entries.map(e=>{
    const body=e.kind==='activity'?e.step.items.map(l=>'- '+date(l.at)+'　'+l.text).join('\n'):e.text
    const status=e.invalidated?'【验收失效，仅供留档】':''
    return '## 第 '+e.round+' 轮 · '+status+TaskTeam.label(e.who,task)+' · '+e.title+'\n\n'+date(e.at)+'\n\n'+body+(e.files?.length?'\n\n'+e.files.map(f=>'- '+f).join('\n'):'')
  }).join('\n\n')
  const escape=s=>s.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&')
  return bodyText
    .replace(new RegExp(escape(task.cwd).replaceAll('\\\\','[\\\\/]')+'(?=[\\\\/\\s，。；、！？"\\x27]|$)','gi'),'.')
    .replace(/(?<!\w)(?:(?:file:\/\/\/)?[a-z]:[\\/](?![\\/])|\\\\(?=[^\s\\]+\\))[^\r\n\t"<>\u3000，。；！？、]*/gi,'[本地路径已隐藏]')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('![','!\\[')
}
function create(){
  const text=$('goal').value.trim()
  if(!text){$('goal').focus();return toast('请先写下本次任务目标。')}
  if(busy)return toast('请先等待正在运行的任务。')
  if(!project){showStart=true;return send('pickFolder')}
  TaskTeam.create({text,title:Rich.title(text),path:project.cwd,useMemory:$('taskInherit').checked})
}
function act(a,b){
  const t=task
  if(a.startsWith('parallel-'))return Parallel.act(a,b,t)
  if(a.startsWith('session-'))return Session.act(a,b)
  if(a==='workspace')return WorkspaceFiles.open(t?.cwd||project?.cwd)
  if(a==='workspace-preview'&&t?.state==='preview')return WorkspaceFiles.open(t.cwd,t)
  if(a==='task-team')return TaskTeam.edit()
  if(a==='task-reset')return TaskTeam.reset()
  if(a==='task-roster'&&t&&t.mode!=='room')return TaskTeam.info(t)
  if(a==='task-insights')return Research.active()?Research.close():Research.open(project?.cwd)
  if(a==='stop')Modes.cancel()
  if(a.startsWith('project-'))return Projects.action(a,b)
  if(['r-new','new','pick','r-pick','r-unlink','r-create','create','live','previous','clone'].includes(a))Projects.cancel()
  if(a.startsWith('r-'))return Room.action(a,b)
  if(a==='accept'||a==='dismiss'){
    $('modal').close()
    const callback=dialogAction
    dialogAction=null
    if(a==='accept')callback?.()
  }
  else if(a==='new'){home();$('search').value='';matches=null;history()}
  else if(a==='help')help()
  else if(a==='providers')Providers.open()
  else if(a.startsWith('check-')&&Providers.is(a.slice(6)))Providers.open(a.slice(6))
  else if(a.startsWith('check-')&&Members.ids.includes(a.slice(6)))send('checkClients',{manual:a.slice(6)})
  else if(a==='collapse'){
    const compact=document.body.classList.toggle('compact')
    $(compact?'expand':'collapse').focus()
  }
  else if(a==='pick'){showStart=false;send('pickFolder')}
  else if(a==='previous'&&previousTask())selectProject(previousTask().cwd)
  else if(a==='create')create()
  else if(a==='live'&&busy)send('open',{id:busy})
  else if(a==='bottom')scrollBottom()
  else if(a==='clone'&&t){home();selectProject(t.cwd)}
  else if(a==='project'&&t)modal('共享项目','<p>'+esc(t.cwd)+'</p><p>'+esc(repoLabel(t.repo))+'</p><p>两个客户端都在这个目录工作。仓库和分支信息按阶段刷新。文件对比可能包含同时进行的外部修改。</p>')
  else if(a==='export'&&t)send('export',{text:exportText()})
  else if(t){
    const data={id:t.id,rev:t.rev,text:$('note')?.value||''}
    const go=()=>{forceBottom=true;send(a,data)}
    if(TaskTeam.invalid(t)){
      if(a==='review')return TaskTeam.recheck(t,go)
      if(a==='retry'||a==='execute')return toast('验收已失效，请先重新规划。')
    }
    if(a==='stop'&&t.mode==='room')modal('停止当前发言？','<p>完整答复将保留。你可以稍后重试未完成的发言，或选择放弃。</p>',go,'确认停止')
    else if(a==='stop')modal('停止当前任务？','<p>会中断本次调用。已经写入的文件将保留，程序不会自动接着运行。</p>',go,'确定停止')
    if(a==='finish')modal('结束并保留记录？','<p>此任务将归档。之后仍可查阅和导出，或在同一项目下创建新任务。</p>',go,'结束任务')
    if(a==='execute'||(a==='retry'&&t.retry==='execute')){
      TaskTeam.approve(t,a,data,go)
    }else if(a==='retry')TaskTeam.retry(t,data,go)
    else if(['review','discuss'].includes(a))go()
  }
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button')
 if(!b||b.disabled)return
 if(b.dataset.open){Projects.cancel();send('open',{id:b.dataset.open})}
 if(b.dataset.action)act(b.dataset.action,b)
})
$('dock').addEventListener('input',e=>{if(e.target.id==='note'&&task)drafts.set(task.id,e.target.value)})
$('goal').addEventListener('keydown',e=>{if(!e.isComposing&&e.ctrlKey&&e.key==='Enter'&&!$('start').disabled)create()})
$('search').addEventListener('input',()=>{matches=null;history();if($('search').value)send('search',{text:$('search').value})})
$('feed').addEventListener('scroll',()=>$('bottom').hidden=atBottom())
function receive({data:m}){
  if(m.type==='clientPicker'){
    send('checkClients')
    if(m.message){if($('modal').open&&$('memberNotice'))$('memberNotice').textContent=m.message;else toast(m.message)}
    return
  }
  if(Parallel.receive(m)||WorkspaceFiles.receive(m)||Updates.receive(m)||Providers.receive(m))return
  if(Library.receive(m)||Research.receive(m)||Projects.receive(m))return
  if(Room.receive(m))return
  if(m.type==='folder'&&!initialized){pendingFolder=m;return}
  if(m.type==='init'){
    Providers.sync(m)
    tasks=m.tasks
    clients=m.clients||{}
    initialized=true
    busy=m.busy
    if(!tasks.length&&!pendingFolder)Room.start()
    else home()
    updateClients(m)
    Updates.init()
    if(pendingFolder){const p=pendingFolder;pendingFolder=null;receive({data:p})}
  }
  if(m.type==='clients')updateClients(m)
  if(m.type==='folder'){
    if(!m.path){showStart=false;return}
    selectProject(m.path,m.draft)
  }
  if(m.type==='project'&&m.request===requested){
    pendingProject=false
    const incoming=pendingTaskDraft
    pendingTaskDraft=''
    // Resolve short names and aliases before checking for a conflicting draft.
    const dest=Projects.keyOf(m.cwd)
    const previous=()=>dest===Projects.keyOf(project?.cwd)?$('goal').value:
      (taskDrafts.get(dest)||Session.readDraft('new-task:'+dest))?.text||''
    const existing=previous()
    const apply=()=>{
      if(requested!==m.request||pendingProject||previous()!==existing)return toast('项目或草稿已变化，请重新核对。')
      switchTaskProject(m,{carry:true,draft:incoming})
      if(incoming&&(task||Room.visible()))home()
      else refreshHome()
      if(showStart){showStart=false;toast('项目已选好。核对后点击「开始讨论」。')}
      if(!task&&!Room.visible())$('goal').focus()
    }
    if(incoming&&existing.trim()&&existing!==incoming){
      refreshHome()
      return modal('替换未发送的任务草稿？','<p>已有任务内容尚未发送。取消会保留原草稿。</p><p class="pathname">'+esc(m.cwd)+'</p><p>'+esc(incoming.slice(0,260))+'</p>',apply,'替换草稿')
    }
    apply()
  }
  if(m.type==='matches'&&m.text===$('search').value){matches=m.ids;history()}
  if(m.type==='task'){
    const t=m.task
    if(m.select&&!m.busy&&!Session.visible(t)){
      const next=tasks.find(Session.visible)
      if(next)send('open',{id:next.id});else Room.start()
      return
    }
    const isNew=!tasks.some(row=>row.id===t.id)
    const {id,title,cwd,state,round,updated,mode,standalone,members,advisor,reviewInvalid,project:roomProject}=t
    tasks=[{id,title,cwd,state,round,updated,mode,standalone,members,advisor,reviewInvalid,project:roomProject},...tasks.filter(v=>v.id!==id)].sort((a,b)=>b.updated-a.updated)
    if(isNew&&m.select){
      Projects.reveal(t)
      if(!t.parent&&!t.parallel)Session.clear((mode?'new-room:':'new-task:')+Projects.keyOf(t.standalone?null:t.cwd))
    }
    busy=m.busy
    if(!busy||busy===t.id)activeTask=busy?t:null
    if(isNew&&m.select){if(!mode&&!t.parallel){$('goal').value='';TaskTeam.started()}$('search').value='';matches=null}
    if(m.select&&agentOf[state]){Session.clear('task:'+id);drafts.delete(id);if(currentID===id&&$('note'))$('note').value=''}
    if((m.select&&!pendingProject)||currentID===id)showTask(t,m.select)
    else{
      history()
      if(!task){
        refreshHome()
        if(!busy&&!Room.visible())$('tools').innerHTML='<span class="local">'+icon('laptop')+'历史保存在本机</span>'
      }
      else if(!busy&&!$('note')){remember();dock(task)}
    }
    monitors()
  }
  if(m.type==='saved'&&m.path)toast('已导出至 '+m.path)
  if(m.type==='error'){
    if(m.request===requested){pendingProject=false;pendingTaskDraft='';showStart=false}
    refreshHome()
    toast(m.message)
  }
  if(m.type==='fatal'){offline=true;refreshHome();modal('Resonance 暂时不可用','<p>'+esc(m.message)+'</p>')}
}
Members.init()
Room.init()
if(api){api.addEventListener('message',receive);send('ready')}
else receive({data:{type:'fatal',message:'请通过桌面上的「Resonance」快捷方式打开。'}})
