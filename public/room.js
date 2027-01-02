'use strict'
const Room=(()=>{
 const draftsById=new Map(),logs=new Map()
 const tags=['已核实事实','文献支持','推测与假设','存在争议','证据不足','已确认决策']
 const examples={
   'r-example':['科研学术讨论','科研方向探索示例','先梳理现有数据和文献能支撑哪些研究问题。请独立提出 2–3 个论文方向，比较创新性、证据缺口、工作量和发表潜力。可以否定既有方案，不预设研究指标或方法。'],
   'r-review':['论文审稿与修改','','请从审稿人的角度指出最影响结论可信度的三处问题。分别说明证据位置和可行的修改建议。'],
   'r-read':['文献精读与分析','','请结合所选文献，梳理研究问题、方法和关键证据。哪些结论可以从原图表推导，哪些还需要验证？']
 }
 const visible=()=>!$('roomStart').hidden||task?.mode==='room'
 const running=t=>t.state==='speaking'
 const here=()=>task?.mode==='room'?task:null
 const initial=()=>({text:'',target:'both',files:[],quote:null,route:null,memory:true})
 const folderDrafts=new Map()
 let fresh=initial()
 let selection=null,waiting=false,choosing=null,picking=null,pendingSend=null
 function draft(t=here()){
   if(!t)return fresh
   if(!draftsById.has(t.id))draftsById.set(t.id,initial())
   return draftsById.get(t.id)
 }
 // A visible @name may be reused by a different service. Bind unsent text to
 // stable identities, not display names, endpoints or credentials.
 function routing(text,t,d){
   const team=Members.selected(t)
   const mention=text.match(/^\s*[@＠](Claude[ \t]+Code(?=\s|[，,:：。！？!?、；;]|$)|[^\s，,:：。！？!?、；;]+)/iu)?.[1]
   const token=mention?.toLowerCase().replace(/[ \t]+/g,' ')||''
   const builtin=new Map([['codex','codex'],['agy','agy'],['antigravity','agy'],['claude','claude'],['claude code','claude'],
     ['双方','both'],['全体','both'],['所有人','both']])
   const id=token?builtin.get(token)||team.find(w=>Providers.is(w)&&(w===token||
     (t?.memberNames?.[w]||Providers.get(w)?.name)?.toLowerCase()===token)):d.target
   const targets=id==='both'?team.slice():team.includes(id)?[id]:[]
   return {token,targets:targets.sort(),id}
 }
 function bindDraft(d,text,t){
   const now=routing(text,t,d)
   if(!text.trim())d.route=null
   else if(!d.route||d.route.token!==now.token){
     d.route={token:now.token,targets:now.targets}
   }
   d.text=text
 }
 function draftInfo(el){
   const t=el.id==='roomText'?here():null,d=draft(t)
   bindDraft(d,el.value,t)
   if(!t)d.memory=$('kbHomeCheck').checked
   return {target:d.target,recipients:d.route?.targets||[],memory:d.memory}
 }
 function restoreInfo(el,v){
   const t=el.id==='roomText'?here():null,d=draft(t)
   d.text=el.value
   d.target=typeof v.target==='string'&&v.target?v.target:'both'
   const now=routing(d.text,t,d)
   d.route={token:now.token,targets:Array.isArray(v.recipients)?v.recipients.filter(id=>typeof id==='string'):[]}
   if(!t){d.memory=v.memory!==false;$('kbHomeCheck').checked=d.memory}
 }
 function checkRoute(t,d,text,retry){
   const now=routing(text,t,d)
   if(!now.token&&!t)return false
   if(!now.targets.length){
     toast(now.token?'原点名成员不在当前团队，请修改或移除开头的 @ 点名。':'原收件人已移除，请重新选择发言人。')
     return true
   }
   const previous=d.route?.targets||[]
   const changed=previous.join()!==now.targets.join()
   const conflict=now.token&&d.target!=='both'&&now.id!==d.target
   if(!changed&&!conflict)return false
   const field=t?$('roomText'):$('roomGoal'),cwd=selection?.cwd
   const label=w=>Providers.is(w)?(Providers.get(w)?.name||t?.memberNames?.[w]||'原 API 成员')+'（'+w.slice(-6)+'）':names[w]||'原成员'
   const info=changed?'草稿原来的接收人已变化或无法确认。即便名称相同，新连接也可能指向不同的服务。':'开头的 @ 点名与下拉选择不一致，点名将优先。'
   modal('重新确认接收人', '<p>'+info+'</p><p>原接收人　'+esc(previous.map(label).join('、')||'未记录')+'</p>'+
     '<p>即将发送给　<strong>'+esc(now.targets.map(label).join('、'))+'</strong></p>',()=>{
     if(busy||task?.id!==t?.id||task?.rev!==t?.rev||selection?.cwd!==cwd||!field.isConnected||
       field.value.trim()!==text||routing(text,t,d).targets.join()!==now.targets.join())
       return toast('当前内容或接收人已变化，请再次核对。')
     retry()
   },'确认发送')
   return true
 }
 const rb=(a,s,cls='',sym='')=>button('r-'+a,s,cls,sym)
 const sub=(id,caption,ico)=>rb(id,caption,'subtle',ico)
 const actionButton=(a,id,label,cls='',sym='')=>'<button data-action="r-'+a+'" data-id="'+esc(id)+'" class="'+cls+'">'+(sym?icon(sym):'')+esc(label)+'</button>'
 const input=(id,value,max=100,placeholder='')=>'<input class="r-input" id="'+id+'" value="'+esc(value)+'" placeholder="'+esc(placeholder)+'" maxlength="'+max+'">'
 const field=(label,control)=>'<label class="r-field">'+label+control+'</label>'
 const textArea=(id,value,limit)=>'<textarea class="r-input" id="'+id+'" rows="4" maxlength="'+limit+'">'+esc(value)+'</textarea>'
 const select=(id,options,cur)=>'<select id="'+id+'">'+options.map(([key,text])=>'<option value="'+esc(key)+'" '+(cur===key?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select>'
 const close=()=>{$('modal').close();dialogAction=null}
 function init(){
   Object.assign(shapes,{
     bookmark:'M6 4Q6 3 7 3H17Q18 3 18 4V21L12 17L6 21Z',
     more:'M5 12h.1M12 12h.1M19 12h.1',
     quote:'M3 5h7v7l-4 6H3l3-6H3ZM14 5h7v7l-4 6h-3l3-6h-3Z'
   })
   $('roomGoal').addEventListener('keydown',e=>{if(!e.isComposing&&e.ctrlKey&&e.key==='Enter'&&!$('rStartButton').disabled)create()})
   $('dock').addEventListener('keydown',e=>{if(e.target.id==='roomText'&&!e.isComposing&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();next(false)}})
   $('dock').addEventListener('input',e=>{if(e.target.id==='roomText')remember()})
   $('dock').addEventListener('change',e=>{
     if(e.target.id==='rTarget'&&here()){
       const d=draft()
       if(!d.route?.token)d.route=null
     }
     remember()
   })
 }
 function remember(){
   if(!here()||!$('roomText'))return
   const d=draft()
   d.target=$('rTarget').value
   bindDraft(d,$('roomText').value,here())
 }
 function leave(){
   Modes.cancel();Research.close()
   $('roomStart').hidden=true
   $('welcome').hidden=false
   document.body.classList.remove('meeting','inRoom')
   $('homeFooter').hidden=false
 }
 // Keep unsubmitted text and files in this window, scoped to the selected folder.
 function forProject(m,carry=false){
   const old=Projects.keyOf(selection?.cwd),key=Projects.keyOf(m?.cwd)
   if(old!==key){
     const area=$('roomGoal')
     draftInfo(area)
     const previous={draft:fresh,text:area.value,name:$('projectName').value,template:$('rTemplate').value}
     const saved=folderDrafts.get(key)
     const move=carry&&!selection&&m&&(previous.text||previous.name)&&
       !saved?.text&&!saved?.draft.files.length&&!saved?.name&&!Session.readDraft('new-room:'+key)
     if(move)Session.clear('new-room:'+old)
     else folderDrafts.set(old,previous)
     folderDrafts.delete(key)
     const next=move?previous:saved
     fresh=next?.draft||initial()
     area.value=next?.text||''
     $('projectName').value=next?.name||''
     $('rTemplate').value=next?.template||'科研学术讨论'
     $('kbHomeCheck').checked=fresh.memory
   }
   serial++;waiting=false;choosing=null;selection=m
   start()
   Session.remember($('roomGoal'))
 }
 function start(){
   Modes.cancel();Research.close()
   if(pendingProject){pendingProject=false;requested++;showStart=false}
   remember()
   task=null;currentID=null
   $('search').value='';matches=null
   document.body.classList.remove('inRoom')
   document.body.classList.add('meeting')
   $('thread').hidden=true;$('home').hidden=false
   $('welcome').hidden=true;$('roomStart').hidden=false
   $('headline').textContent='讨论草稿';$('headline').title=''
   $('tools').innerHTML=busy?button('live','返回进行中的讨论或任务','mild','clock'):'<span class="local">'+icon('shield')+'讨论阶段只读</span>'
   Session.restore($('roomGoal'))
   refresh();history();monitors()
   $('roomGoal').focus()
 }
 function files(d,container){
   if(!$(container))return
   $(container).innerHTML=d.files.map((file,i)=>actionButton('remove',i,lastPart(file)+' ×','material','files')).join('')
 }
 function updateHint(cwd,info,plans){
   if(selection&&Projects.keyOf(cwd)===Projects.keyOf(selection.cwd)){
     selection.inheritance=info
     if(plans)selection.memberPlans=plans
   }
   if(!selection)return
   const count=selection.inheritance?.ids?.length||0
   const split=Members.selected().some(w=>{
     const rights=Teams.rights(selection.cwd,w)
     return !rights.sharedMemory||!rights.memberMemory||selection.memberPlans?.[w]?.memberCount
   })
   $('kbHomeCount').textContent=split?'按成员权限继承记忆':'继承 '+count+' 条项目记忆'+(selection.inheritance?.skipped?' · '+selection.inheritance.skipped+' 条未选入':'')
   $('kbHomeCount').title='具体内容见「项目概览 → 上下文」。这里控制所有成员的记忆总开关。'
 }
 function addFromLibrary(cwd,id,paths){
   const t=here()
   if(task?.id!==id||(!t&&!visible())||t&&t.state!=='listening'||Projects.keyOf(cwd)!==Projects.keyOf(t?.cwd||selection?.cwd))return false
   const d=draft(),next=[...new Set([...d.files,...paths])]
   if(next.length>8)return '每条消息最多 8 份附件。'
   d.files=next;files(d,t?'chatFiles':'startFiles');return true
 }
 function refresh(){
   Members.hero()
   Modes.refresh(selection?.cwd)
   $('kbHome').hidden=!selection
   if(selection)updateHint(selection.cwd,selection.inheritance)
   const b=$('roomFolder')
   b.className=selection?'selected':''
   b.querySelector('span').textContent=waiting?'正在检查…':selection?lastPart(selection.cwd):'关联项目文件夹'
   b.title=selection?.cwd||'未关联项目时，所选成员在独立空文件夹内讨论。'
   $('roomHint').innerHTML=selection?'<span title="'+esc(selection.cwd)+'">'+esc(repoLabel(selection.repo))+' · 同一目录共用已确认的记忆</span>'+sub('unlink','取消关联'):''
   $('rStartButton').disabled=waiting||offline||!!busy||!initialized
   files(fresh,'startFiles')
 }
 function create(confirmed=false){
   const text=$('roomGoal').value.trim()
   if(!text){$('roomGoal').focus();return toast('请先写下想讨论的问题。')}
   if(offline||busy||waiting||!initialized)return toast('请等待当前操作完成。')
   bindDraft(fresh,text,null)
   if(!confirmed&&checkRoute(null,fresh,text,()=>create(true)))return
   $('rStartButton').disabled=true
   const members=Members.selected()
   const models=Teams.models(selection?.cwd,members)
   send('room.create',{members,...Teams.payload(selection?.cwd,members),...Modes.payload(selection?.cwd,null),title:Rich.title(text),memoryEnabled:!selection||$('kbHomeCheck').checked,path:selection?.cwd,standalone:!selection,text,project:$('projectName').value,files:fresh.files,models,template:$('rTemplate').value})
 }
 function receive(m){
   if(m.type==='folder'&&linkRequest?.pick){
     const old=linkRequest;linkRequest=null
     if(m.draft)return false
     if(!m.path||task?.id!==old.id)return true
     linkRequest={...old,pick:false,request:'link-'+(++serial)}
     send('inspect',{path:m.path,request:linkRequest.request})
     return true
   }
   if(m.type==='project'&&typeof m.request==='string'&&m.request.startsWith('link-')){
     const old=linkRequest
     if(m.request!==old?.request)return true
     linkRequest=null
     if(old.id===task?.id&&old.rev===task.rev&&!busy){
       modal('在此项目继续讨论？','<p class="pathname">'+esc(m.cwd)+'</p><p>会在这个项目建立新的讨论副本，保留原始独立讨论和公开发言。不会复制原记忆、附件或任务授权。</p><p>你下次发言时，所选成员可查阅所选目录，并使用其中已确认的项目记忆。现在不会调用模型。</p>',()=>{
         if(task?.id===old.id&&task.rev===old.rev)call('link',{confirmed:true,path:m.cwd})
       },'建立项目副本')
     }
     return true
   }
   if(m.type==='catalog'){
     if($('modal').open&&$('fetchModels')?.dataset.request===m.request){
       const counts=[]
       for(const id of Members.ids){
         const list=$(id+'Model-history')
         if(!list)continue
         const options=m.models?.[id]||[]
         const seen=new Set([...list.options].map(o=>o.value))
         for(const value of options){
           if(seen.has(value))continue
           const opt=document.createElement('option');opt.value=value;opt.label=id==='agy'?'客户端列表':id==='claude'?'客户端别名':'本机缓存';list.append(opt)
         }
         counts.push(names[id]+' '+options.length+' 个')
       }
       $('fetchModels').disabled=false;$('modelStatus').textContent=counts.join(' · ')+'。点击输入框的下拉箭头选择。'
     }
     return true
   }
   if(m.type==='folder'&&choosing&&initialized){
     choosing=null
     if(!m.path)return true
     if(m.draft)return false
     waiting=true;refresh()
     send('inspect',{path:m.path,request:'room-'+(++serial)})
     return true
   }
   if(m.type==='project'&&typeof m.request==='string'&&m.request.startsWith('room-')){
     if(m.request==='room-'+serial){
       if(!$('roomStart').hidden)forProject(m,true)
       else waiting=false
     }
     return true
   }
   if(m.type==='pickedFiles'){
     const owner=picking;picking=null
     if(!owner)return true
     const paths=[...new Set([...owner.files,...m.paths])]
     if(paths.length>8)toast('每条消息最多附加 8 份资料。')
     else owner.files=paths
     if(!here())refresh()
     else files(draft(),'chatFiles')
     return true
   }
   if(m.type==='handoff'){
     if(here()){const team=Members.selected(task);Members.setAdvisor(team.includes('claude')&&!team.includes('agy')?'claude':'agy')}
     selectProject(m.path,m.draft)
     return true
   }
   if(m.type==='roomFile'){
     if(m.base64)send('exportWord',{base64:m.base64})
     else send('export',{text:m.text})
     return true
   }
   if(m.type==='roomEvent'){
     logs.set(m.id+m.who,m)
     if(task?.id===m.id){
       const follow=atBottom()
       progress(task)
       if(follow)scrollBottom()
     }
     return true
   }
   if(m.type==='task'){
     if(m.task.mode==='room')updateHint(m.task.cwd,m.task.newRoomPlan||m.task.inheritance,m.task.newMemberPlans||m.task.memberPlans)
     if(!running(m.task))for(const who of Members.ids)logs.delete(m.task.id+who)
     if(m.task.mode==='room'&&m.select&&running(m.task)){
       if(pendingSend===m.task.id){Session.clear('room:'+pendingSend);draftsById.delete(pendingSend);pendingSend=null;if($('roomText'))$('roomText').value=''}
       if(!tasks.some(v=>v.id===m.task.id)){
         $('roomGoal').value='';fresh=initial();$('kbHomeCheck').checked=true
         if(m.task.standalone)$('projectName').value=''
       }
     }
     if(!m.busy && !$('roomStart').hidden) {
       $('rStartButton').disabled=waiting||offline
       $('tools').innerHTML='<span class="local">'+icon('shield')+'讨论阶段只读</span>'
     }
   }
   if(m.type==='error'||m.type==='fatal'){
     Modes.cancel()
     if(m.request==='room-'+serial){
       waiting=false
       m.message+=' 已保留原来的项目和草稿。'
     }
     pendingSend=null
     if(!$('roomStart').hidden)refresh()
     if(m.type==='fatal')$('rStartButton').disabled=true
   }
   return false
 }
 let serial=0,linkRequest=null
 function message(e,t){
   if(e.kind==='warning')return '<div class="warning">'+icon('alert')+'<span><b>'+esc(e.title)+'</b>'+esc(e.text)+'</span></div>'
   const me=e.who==='me',muted=e.superseded
   const tag=e.tag?'<span class="annotation t'+tags.indexOf(e.tag)+'">'+esc(e.tag)+'</span>':''
   const quote=e.quote?'<blockquote>'+esc(names[e.quote.who])+'　'+esc(e.quote.text)+'</blockquote>':''
   const attachments=e.files?.map(f=>'<div class="fileBadge" title="'+esc(f.path)+'">'+icon('files')+esc(f.name)+'</div>').join('')||''
   const who=me?'我':names[e.who]
   const title=me&&e.target&&e.target!=='both'?'@'+names[e.target]:e.position?e.position+' · '+e.title:e.title
   const a=(k,label,sym,cls='')=>'<button class="iconButton '+cls+'" data-action="r-'+k+'" data-id="'+esc(e.id)+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+icon(sym)+'</button>'
   const archived=['archived','halted','speaking'].includes(t.state)
   const buttons=[
     a('copy','复制原文','copy'),
     me&&!archived&&a('revise','编辑后作为新发言','pen'),
     !archived&&a('quote','引用','quote'),
     a('star',e.star?'已收藏':'收藏','bookmark',e.star?'r-starred':''),
     a('tag','标注','tag'),a('branch','分支','branch'),
     !archived&&!me&&!muted&&canRedo(t,e)&&a('redo','重新回答','redo'),
     a('remember','记住','memory')
   ].filter(Boolean).join('')
   const byline='<div class="r-byline"><b>'+esc(who)+'</b><span>'+esc(title)+'</span><time title="'+esc(date(e.at))+'">'+time(e.at)+'</time>'+tag+'</div>'
   const actions='<div class="r-actions" role="group" aria-label="发言操作">'+buttons+'</div>'
   const post='<article class="r-message '+(me?'r-me':'r-ai')+'" id="entry-'+esc(e.id)+'">'+(me?'<span class="ava self">我</span>':ava(e.who))+
     '<div class="r-post"><div class="r-meta">'+byline+actions+'</div><div class="r-bubble body">'+quote+format(e.text)+
     (e.registry?'<blockquote class="registry">Crossref 登记信息\n'+esc(e.registry)+'</blockquote>':'')+attachments+'</div></div></article>'
   return muted?'<details class="old-reply"><summary>'+esc(who)+' · 查看被替换的原回答</summary>'+post+'</details>':post
 }
 function canRedo(t,e){
   if(!e||!Members.ids.includes(e.who)||!Members.selected(t).includes(e.who))return false
   if(e.kind!=='summary'&&e.requestType!=='summary')return true
   const src=t.entries.find(row=>row.id===e.source)
   const original=src?.access?.[e.who]?.history??!Providers.is(e.who)
   return !!original&&Teams.rights(t.cwd,e.who,t).history
 }
 function progress(t){
   if(!$('rProgress'))return
   $('rProgress').innerHTML=t.calls.filter(c=>c.status==='active').map(c=>{
     const m=logs.get(t.id+c.who)
     return '<div class="r-status">'+ava(c.who)+'<div><b>'+esc(names[c.who])+'</b><span>'+(m?.preview?'公开答复预览':esc(m?.text||'正在准备发言…'))+'</span>'+(m?.preview?'<p>'+esc(m.text)+'</p>':'')+'</div></div>'
   }).join('')
 }
 function show(t,select){
   const old=task,changed=t.id!==old?.id,follow=changed||forceBottom||atBottom()
   const offset=$('feed').scrollTop
   if(old?.id!==t.id||old?.state!==t.state||select){
     if(old?.id!==t.id||!running(t)||$('roomText')?.value)remember()
   }
   if(!running(t))for(const who of Members.ids)logs.delete(t.id+who)
   const teamChanged=!changed&&Members.selected(old).join()!==Members.selected(t).join()
   if(teamChanged){remember();Modes.cancel()}
   task=t;currentID=t.id;forceBottom=false
   $('home').hidden=true;$('welcome').hidden=true;$('roomStart').hidden=true
   $('thread').hidden=false
   document.body.classList.add('meeting','inRoom')
   $('headline').textContent=t.title;$('headline').title=t.title
   $('tools').innerHTML=badge(t.state)+'<button class="subtle" id="researchOpen" data-action="r-insights" aria-label="研究面板" aria-expanded="false" title="项目概览、记忆和上下文">'+icon('panelRight')+'<span>研究面板</span></button>'+sub('memory','项目记忆 <span id="memoryCount">'+t.memories.length+'</span>','book')+sub('export','导出','export')+'<button class="iconButton" data-action="r-more" aria-label="更多" title="更多">'+icon('more')+'</button>'
   $('context').innerHTML='<button data-action="r-settings" title="'+esc(t.cwd)+'">'+icon('folder')+'<b>'+esc(t.project)+'</b><span>'+esc(t.template)+' · '+(t.standalone?'独立讨论':'只读讨论')+'</span></button><div id="room-ops">'+Members.tool(t)+sub('teams','团队与权限','sliders')+(t.standalone?'':sub('library','资料','files'))+sub('compare','观点对比','panel')+sub('modes','<span data-mode-caption>主持人模式</span>','down')+'<b>第 '+t.round+' 轮<span> · '+t.calls.length+' 次调用</span></b></div>'
   let last
   $('chat').innerHTML=t.entries.map(e=>{
     const label=e.round===1?'首轮独立发言':'第 '+e.round+' 轮'
     const row=e.round!==last?'<div class="round">'+label+'　'+day(e.at)+'</div>':''
     last=e.round
     return row+message(e,t)
   }).join('')+'<div id="rProgress" aria-live="polite"></div>'
   progress(t)
   if(changed||teamChanged||old.state!==t.state||select||running(t))dock(t)
   if(follow)scrollBottom()
   else $('feed').scrollTop=offset
   if(old?.id===t.id&&old.state==='speaking'&&old.job?.replace&&t.state==='listening'){
     const replacement=t.entries.find(e=>e.replaces===old.job.replace)
     if(replacement)$('entry-'+replacement.id)?.scrollIntoView({block:'center'})
   }
   $('bottom').hidden=atBottom()
   history()
   Research.onRoom(t);Modes.observe(t,old)
 }
 function dock(t){
   const d=draft(t)
   if(busy&&busy!==t.id){$('dock').innerHTML=button('live','返回进行中的任务','mild');return}
   if(running(t)){
     $('dock').innerHTML='<div class="controls"><span class="spin"></span><b>'+(t.job.independent?'独立发言中':t.job.registry&&!t.calls.some(c=>c.status==='active')?'正在核对公开题录':'正在发言')+'</b><span id="elapsed"></span><span class="spacer"></span>'+button('stop','停止','red','stop')+'</div>'
     return
   }
   if(t.state==='archived'){
     $('dock').innerHTML='<div class="controls">已归档，可从任意一条消息发起分支。<span class="spacer"></span>'+rb('new','新讨论','mild','plus')+'</div>'
     return
   }
   if(t.state==='halted'){
     $('dock').innerHTML='<div class="controls"><b>本轮已暂停</b><span class="spacer"></span>'+sub('discard','放弃剩余发言')+rb('retry','重试未完成的发言','primary','history')+'</div>'
     return
   }
   const team=Members.selected(t)
   const targets=team.length===1?[['both','@'+names[team[0]]]]:[['both','@全体'],...team.map(id=>[id,'@'+names[id]])]
   const target=select('rTarget',targets,d.target)
   const attachment=t.standalone?'':'<button class="iconButton" data-action="r-file" aria-label="添加附件" title="添加附件">'+icon('clip')+'</button>'
   const speakers=new Set(t.entries.filter(e=>e.round===t.round&&e.kind==='answer'&&!e.superseded).map(e=>e.who))
   const scope='<div class="r-scope">'+(speakers.size?'<span>本轮已有 '+speakers.size+' 位成员发言</span>':'')+
     '<span>'+icon('shield')+'讨论只读</span></div>'
   $('dock').innerHTML=scope+'<div class="r-sendbox"><div id="quoteBox"></div><div id="chatFiles" class="fileRow"></div>'+
     '<textarea rows="2" id="roomText" maxlength="4500" aria-label="我的发言" placeholder="写下你的意见，或用 @ 指定发言人…"></textarea>'+
     '<div class="r-foot">'+attachment+'<label class="selectWrap">'+target+icon('down')+'</label>'+
     '<div class="r-tools">'+sub('summary','阶段总结','approve')+sub('verify','文献核实','search')+'</div>'+
     '<span class="spacer"></span>'+rb('continue','继续一轮','subtle','next')+
     '<button class="primary submit" data-action="r-send" aria-label="发送" aria-keyshortcuts="Control+Enter" title="发送 (Ctrl + Enter)">'+icon('up')+'</button></div></div>'
   $('rTarget').setAttribute('aria-label','指定发言人')
   $('roomText').value=d.text
   Session.restore($('roomText'))
   if(d.target!=='both'&&!team.includes(d.target)&&d.text.trim()){
     if(team.length>1){
       const missing=new Option('请重选成员',d.target,true,true)
       missing.disabled=true
       $('rTarget').prepend(missing)
       $('rTarget').value=d.target
     }
     toast('原收件人已移除，保留草稿。请核对后重新选择发言人。')
   }else $('rTarget').value=team.length>1&&team.includes(d.target)?d.target:'both'
   composer(d)
 }
 function composer(d){
   $('quoteBox').innerHTML=d.quote?'<span>'+esc(names[d.quote.who])+'　'+esc(d.quote.text.slice(0,100))+'</span>'+sub('unquote','取消引用'):''
   files(d,'chatFiles')
 }
 function call(type,data={}){
   if(!here())return
   send('room.'+type,{id:task.id,rev:task.rev,...data})
 }
 function next(more,confirmed=false){
   if(!here()||!$('roomText')||busy||pendingSend)return
   remember()
   const d=draft(),text=d.text.trim()
   if(!text&&!more){$('roomText').focus();return toast('写下你的观点，或选择「继续一轮」。')}
   if(!more&&!confirmed&&checkRoute(task,d,text,()=>next(false,true)))return
   if(more&&(text||d.quote||d.files.length))return toast('当前有未发送的内容。请发送或清空后再继续一轮。')
   if(more&&!confirmed){
     const t=task,limited=Members.selected(t).filter(id=>Providers.is(id)&&!Teams.rights(t.cwd,id,t).history)
     if(limited.length){
       Modes.cancel();Modes.refresh(t.cwd,t)
       return modal('继续前核对上下文','<p>'+esc(limited.map(id=>names[id]).join('、'))+' 未开启历史发言，无法看到先前的问题和回答。可先在「团队与权限」中开启历史，或直接输入新的问题。</p>',()=>{
         if(t.id===task?.id&&t.rev===task.rev)next(true,true)
       },'仍继续一轮')
     }
   }
   forceBottom=true;pendingSend=task.id
   call('next',{...Modes.payload(task.cwd,task,more?'both':d.target),text,continue:more,target:more?'both':d.target,quote:d.quote?.id,files:d.files})
 }

 function settings(t){
   const m=t?.models||Teams.models(selection?.cwd,Members.ids)
   const meta=t?field('讨论标题',input('roomTitle',t.title))+field('项目显示名称',input('rProject',t.project))+'<p class="pathname">'+esc(t.cwd)+'</p>':''
   const team=Members.selected(t)
   const fields=team.map(id=>field(esc(names[id])+' 模型 ID',Rich.modelPicker(id+'Model',m[id]||'',id))).join('')
   modal(t?'讨论设置':'选择模型',meta+fields+'<p>只显示本场成员。留空使用各自默认模型，可手输 ID 或选择近期记录。刷新不提交对话。'+(team.some(Providers.is)?'API 列表可在「API 与本地模型」中获取。':'')+(team.includes('agy')?'查询 Antigravity 模型列表可能联网。':'')+'</p><button id="fetchModels" type="button" class="mild">'+icon('redo')+'刷新模型列表</button><p id="modelStatus" aria-live="polite"></p>',()=>{
     const models=Object.fromEntries(team.map(id=>[id,$(id+'Model').value.trim()]))
     Rich.rememberModels(models)
     if(t)call('settings',{models,title:$('roomTitle').value,project:$('rProject').value})
     else Teams.rememberModels(selection?.cwd,models)
   },'保存')
   $('fetchModels').onclick=()=>{
     const b=$('fetchModels');b.dataset.request='models-'+(++modelSerial);b.disabled=true
     $('modelStatus').textContent='正在查询可选模型…';send('catalog',{request:b.dataset.request,members:team})
   }
 }
 let modelSerial=0
 function memory(t,e){Research.edit(t,null,e)}
 function stats(t){
   const list=[...new Set([...Members.selected(t),...t.calls.map(c=>c.who)])].filter(id=>Members.ids.includes(id)||Providers.is(id)).map(w=>{
     const calls=t.calls.filter(c=>c.who===w)
     const available=calls.filter(c=>Number.isFinite(c.usage?.input)&&Number.isFinite(c.usage?.output))
     const sum=k=>available.reduce((n,c)=>n+c.usage[k],0).toLocaleString('zh-CN')
     return '<h3>'+esc(names[w])+'　'+calls.length+' 次</h3><p>已完成 '+calls.filter(c=>c.status==='complete').length+' 次，返回用量 '+available.length+' 次。</p><p>'+(available.length?'输入 '+sum('input')+'　输出 '+sum('output')+' tokens':'客户端尚未提供具体用量。')+'</p>'
   }).join('')
   modal('本次讨论用量',list+'<p>统计包含重试，不含父讨论。仅累计客户端实际提供的用量，费用请以服务商记录为准。</p>')
 }
 function action(a,b){
   const key=a.slice(2),id=b.dataset.id,t=here()
   if(key==='teams'){
     if($('modal').open)close()
     if(busy||t&&t.state!=='listening')return toast('请在讨论等待你发言时调整团队。')
     return Teams.open(t)
   }
   if(key==='members')return Members.editor(t)
   if(key==='insights')return Research.active()?Research.close():Research.open(t?.cwd||selection?.cwd,t)
   if(key==='modes')return Modes.open(t,t?.cwd||selection?.cwd)
   if(key==='compare')return Modes.compare(t)
   if(key==='workspace'&&t&&!t.standalone)return WorkspaceFiles.open(t.cwd)
   if(key==='library')return Research.files(t?.cwd||selection?.cwd)
   if(key==='handover'){close();if(!busy)return Research.handoff(t);return toast('请等本轮结束。')}
   if(key==='new')return start()
   if(key==='pick'){Research.close();choosing=true;send('pickFolder');return}
   if(key==='unlink')return forProject(null)
   if(key==='models')return settings()
   if(key==='create')return create()
   if(Object.hasOwn(examples,a)){
     const [tpl,name,text]=examples[a]
     $('rTemplate').value=tpl
     if(name&&!$('projectName').value)$('projectName').value=name
     const area=$('roomGoal')
     if(!area.value.trim())area.value=text
     else area.value=(area.value+'\n'+text).slice(0,4500)
     area.dispatchEvent(new Event('input',{bubbles:true}))
     area.focus();return
   }
   if(key==='file'){
     const path=t?.cwd||selection?.cwd
     if(!path||t?.standalone)return toast('请先关联项目文件夹，再添加其中的资料。')
     picking=draft();send('pickFiles',{path});return
   }
   if(key==='remove'){
     draft().files.splice(Number(id),1)
     return files(draft(),t?'chatFiles':'startFiles')
   }
   if(!t)return
   const e=t.entries.find(v=>v.id===id)
   if(key==='copy'&&e)return Rich.copy(e.text)
   if(key==='revise'&&e?.who==='me'&&$('roomText')){
     const use=()=>{
       if(task?.id!==t.id||!$('roomText'))return
       const d=draft()
       d.target=e.target||'both'
       d.text=e.text.slice(0,4500)
       const now=routing(d.text,t,d)
       d.route={token:now.token,targets:d.target==='both'?[...(e.members||Members.selected(t))].sort():[d.target]}
       dock(t)
       Session.remember($('roomText'))
       $('roomText').focus()
     }
     if($('roomText').value.trim())return modal('替换现有草稿？','<p>原消息不变。将原文放入输入框，核对后可作为新发言发送。</p>',use,'替换草稿')
     return use()
   }
   if(['send','continue'].includes(key))return next(key==='continue')
   if(key==='quote'||key==='unquote'){
     if(!$('roomText'))return toast('请先等待发言完成。')
     const d=draft()
     d.quote=e||null;composer(d);$('roomText').focus();return
   }
   if(key==='more'){
     const items=[sub('teams','团队与权限','sliders'),sub('members','管理讨论成员','plus'),sub('handover','整理阶段交接','bookmark'),sub('settings','讨论设置','code'),sub('stats','用量统计','history'),sub('favorites','本场收藏','bookmark')]
     if(!busy&&!t.standalone)items.push(sub('workspace','工作区文件与备份','files'))
     if(!busy&&t.state!=='halted'&&!t.standalone)items.push(sub('handoff','转入任务协作','approve'))
     if(!busy&&t.state!=='halted'&&t.standalone)items.push(sub('link','在项目中继续讨论','folder'))
     if(!busy&&t.state!=='archived')items.push(sub('finish','结束并归档','check'))
     return modal('讨论选项','<div class="r-menu">'+items.join('')+'</div><p>讨论成员只读。你可在工作区手动编辑文件，或转入任务后批准 AI 在副本中执行，再逐项确认写回。</p>')
   }
   if(key==='favorites'){
     const stars=t.entries.filter(e=>e.star)
     return modal('本场收藏',stars.length?stars.map(e=>'<div class="memo"><p>'+esc(e.text)+'</p>'+actionButton('jump',e.id,'第 '+e.round+' 轮 · 定位发言','mild')+'</div>').join(''):'<p>点击消息下的「收藏」即可保存观点。</p>')
   }
   if(key==='jump'){
     close()
     const el=$('entry-'+id)
     if(el){const d=el.closest('details');if(d)d.open=true;el.scrollIntoView({block:'center'});el.animate([{opacity:.3},{opacity:1}],500)}
     return
   }
   if(key==='stats')return stats(t)
   if(busy){if($('modal').open)close();return toast('请先等待当前发言结束，或停止本轮。')}
   if(key==='settings')return settings(t)
   if(key==='link'&&t.standalone){close();linkRequest={id:t.id,rev:t.rev,pick:true};send('pickFolder');return}
   if(key==='star')return call('mark',{entry:id,star:!e.star})
   if(key==='tag')return modal('标注发言',field('你对这条消息的判断',select('markTag',[['','无标注'],...tags.map(s=>[s,s])],e.tag||''))+'<p>标注只影响这条消息，不会自动写入项目记忆。</p>',()=>call('mark',{entry:id,tag:$('markTag').value}),'保存标注')
   if(key==='branch')return modal('从这条消息发起分支',field('新讨论标题',input('branchTitle',('分支 · '+t.title).slice(0,100)))+'<p>复制到这条消息为止的讨论。原讨论保持不变，分支等你发言后才调用模型。</p>',()=>call('branch',{entry:id,title:$('branchTitle').value}),'建立分支')
   if(key==='redo'&&canRedo(t,e))return modal('让 '+names[e.who]+' 重新回答？','<p>重新调用该成员，原回答保留供查看，新的回答用于后续讨论。</p>',()=>call('redo',{entry:id}),'重新回答')
   if(key==='retry')return call('retry')
   if(key==='discard')return modal('放弃本轮剩余发言？','<p>保留已完成的回答。放弃后可以提出新问题，不能再从当前中断点重试。</p>',()=>call('discard',{confirmed:true}),'放弃并继续')
   if(key==='memory'||key==='remember')return memory(t,e)
   if(key==='forget')return modal('移除这条项目记忆？','<p>'+esc(t.memories.find(m=>m.id===id)?.text)+'</p><p>后续不再作为项目记忆传递。既有聊天记录保持原样。</p>',()=>call('memory',{remove:id,confirmed:true}),'确认移除')
   if(key==='summary'||key==='verify'){
     const verify=key==='verify'
     const form=verify?field('文献题名、DOI 或完整引用',textArea('verifyText','',2200))+'<label class="r-check"><input type="checkbox" id="verifyRegistry">另向 Crossref 查询最多 3 个公开 DOI</label><p>仅勾选时向 Crossref 提交识别出的 DOI。所选成员会根据输入检索文献。请复查原文链接，登记信息无法证明文中结论。</p>':'<p>整理共识、分歧、证据缺口和待验证问题。不会自动写入项目记忆。</p><p id="summaryScope" hidden>该成员未开启历史发言，无法总结过往讨论。请换一位成员，或先到「团队与权限」中调整。</p>'
     modal(verify?'文献核实':'阶段总结',form+field('由谁来完成',select('askWhom',Members.selected(t).map(id=>[id,names[id]]),Members.selected(t).includes('codex')?'codex':Members.selected(t)[0])),()=>call(key,{target:$('askWhom').value,registry:verify&&$('verifyRegistry').checked,text:verify?$('verifyText').value:''}),verify?'开始核实':'生成总结')
     if(verify){
       const limit=()=>{
         const locked=!Teams.rights(t.cwd,$('askWhom').value,t).web
         if(locked)$('verifyRegistry').checked=false
         $('verifyRegistry').disabled=locked
         $('verifyRegistry').parentElement.title=locked?'该成员未开启网页工具，仅可核对已有资料。':''
       }
       $('askWhom').onchange=limit;limit()
     }else{
       const check=()=>{
         const id=$('askWhom').value,missing=!Teams.rights(t.cwd,id,t).history
         $('summaryScope').hidden=!missing
         $('modal').querySelector('[data-action=accept]').disabled=missing
       }
       $('askWhom').onchange=check;check()
     }
     return
   }
   if(key==='export')return modal('导出讨论纪要','<p>导出公开发言、标注、收藏和阶段总结。不会附带项目记忆和运行日志。</p><div class="r-menu">'+sub('word','Word 文档（.docx）','files')+sub('md','Markdown（.md）','files')+'</div>')
   if(key==='word'||key==='md'){close();return call('export',{format:key==='word'?'docx':'md'})}
   if(key==='handoff'){close();return call('handoff')}
   if(key==='finish')return modal('结束本次讨论？','<p>归档后可查看、导出或从原消息建立分支。未发送的草稿不会归档。</p>',()=>call('finish'),'结束并归档')
 }
 return {init,visible,refresh,updateHint,restoreInfo,draftInfo,addFromLibrary,start,leave,receive,action,remember,show,dock,forProject,currentFolder:()=>selection?.cwd}
})()
