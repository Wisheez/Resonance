'use strict'
const Research=(()=>{
 const categories=['研究目标','导师要求','数据资料','研究进度','已确认决策','研究发现','失败记录','待验证假设','学术争议','文献线索','阶段交接','其他']
 let box=null,seq=0,tab='overview',filter='',filterCategory='',repo=null,scopeFilter='',member=''
 const shared=n=>n.audience===undefined||n.audience==='shared'
 const audienceLabel=id=>id==='shared'?'项目共享':names[id]+' 专属'
 const audienceOptions=(value='',all=false)=>(all?'<option value="">全部范围</option>':'')+[...new Set(['shared',...Members.ids,...(all?box?.memories?.map(n=>n.audience)||[]:[value]).filter(Providers.is)])].map(id=>'<option value="'+id+'" '+(id===value?'selected':'')+'>'+esc(audienceLabel(id))+'</option>').join('')
 const projectAccess=cwd=>Object.fromEntries(Members.ids.map(id=>[id,Teams.rights(cwd,id)]))
 const recipients=()=>room()?Members.selected(room()):same(Room.currentFolder(),box.cwd)?Members.selected():Members.ids
 const labelOf=id=>names[id]||'未选择'
 function planFor(w){
   if(Providers.is(w)&&(!Providers.get(w)||!box.memberPlans?.[w]))return {...info(),ids:[],chars:0,skipped:0,total:0,available:0,sharedCount:0,memberCount:0}
   return box.memberPlans?.[w]||info()
 }
 function permissionsText(a,who){
   if(!a)return ''
   const grants=[['project',Providers.is(who)?'附件摘录':'项目资料'],['web','网页工具'],['history','历史发言'],['sharedMemory','共享记忆'],['memberMemory','专属记忆']]
   return '<div class="kb-rights">'+grants.map(([k,l])=>'<span class="'+(a[k]?'yes':'no')+'">'+l+' · '+(a[k]?'开':'关')+'</span>').join('')+'</div>'
 }
 function nextCounts(){
   if(!info().enabled)return '此讨论已关闭项目记忆'
   return recipients().map(w=>labelOf(w)+' '+planFor(w).ids.length+' 条').join(' · ')
 }
 const same=(a,b)=>!!a&&!!b&&Projects.keyOf(a)===Projects.keyOf(b)
 const active=()=>!$('researchPanel').hidden
 const row=(k,label,ico='',id='',cls='')=>'<button class="'+cls+'" data-kb="'+k+'" data-id="'+esc(id)+'">'+(ico?icon(ico):'')+esc(label)+'</button>'
 const when=ts=>new Date(ts).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})
 const picker=(id,all,current)=>'<select aria-label="记忆分类" id="'+id+'">'+(all?'<option value="">全部分类</option>':'')+categories.map(c=>'<option '+(current===c?'selected':'')+'>'+c+'</option>').join('')+'</select>'
 const section=(label,body,act='')=>'<section class="kb-section"><div class="kb-cap"><h3>'+esc(label)+'</h3>'+act+'</div>'+body+'</section>'
 const empty=s=>'<p class="kb-empty">'+s+'</p>'
 const noteLabel=n=>'<span class="kb-kind '+(['学术争议','待验证假设','失败记录'].includes(n.category)?'question':'')+'">'+esc(n.category||'其他')+'</span>'
 function source(n){
   const origin=n.source
   return (n.reference?'<p class="kb-ref">'+esc(n.reference)+'</p>':'')+
     (origin?row('source','第 '+origin.round+' 轮 · '+(origin.name||names[origin.who])+' · '+origin.title,'quote',n.id,'kb-source'):'')
 }
 function info(){return box?.inheritance||{ids:[],available:0,total:0,chars:0,skipped:0,limit:3900,enabled:true}}
 function planText(p){
   if(!p.enabled)return '此讨论已关闭项目记忆'
   return '下轮带入 '+p.ids.length+' 条'+(p.skipped?' · 超出长度 '+p.skipped+' 条':'')+(p.total>p.available?' · 停用 '+(p.total-p.available)+' 条':'')
 }
 function note(n,actions=true){
   const selected=recipients().some(id=>planFor(id).ids.includes(n.id))
   return '<div class="kb-note"><div class="kb-meta">'+noteLabel(n)+(n.pinned?icon('pin'):'')+
     '<small>'+when(n.created)+(actions?' · '+(!n.enabled?'已停用':selected?'将带入':'未带入'):'')+'</small></div>'+
     '<div class="kb-owner '+(shared(n)?'':'personal')+'">'+(shared(n)?icon('book'):ava(n.audience))+esc(audienceLabel(n.audience||'shared'))+'</div><p>'+esc(n.text)+'</p>'+source(n)+(actions?'<div class="kb-ops">'+row('edit','编辑','pen',n.id)+row('toggle',n.enabled?'停用':'启用','',n.id)+row('remove','移除','',n.id)+'</div>':'')+'</div>'
 }
 function close(){
   seq++;box=null;repo=null
   $('researchPanel').hidden=true;$('researchPanel').textContent=''
   document.body.classList.remove('with-research')
   $('researchOpen')?.setAttribute('aria-expanded','false')
 }
 function chrome(){
   const label=box.standalone?'独立讨论':lastPart(box.cwd)
   $('researchPanel').innerHTML='<div class="kb-head"><b title="'+esc(box.cwd)+'">'+icon(box.standalone?'chat':'folder')+'<span>'+esc(label)+'</span></b>'+
     '<button id="researchClose" class="iconButton" aria-label="关闭研究面板" data-kb="close">'+icon('close')+'</button></div>'+
     '<nav class="kb-tabs">'+[['overview','概览'],['notes','项目记忆'],['context','上下文']].map(([id,s])=>'<button data-kb="'+id+'" aria-pressed="'+(tab===id)+'">'+s+'</button>').join('')+'</nav>'+
     '<div id="kbBody"></div><div id="kbFooter"></div>'
 }
 const room=()=>box?.id&&task?.id===box.id&&task.mode==='room'?task:null
 function open(cwd,t=null,view='overview'){
   if(!cwd)return toast('请先关联项目文件夹。')
   Modes.cancel()
   const ticket=++seq
   filter='';filterCategory='';scopeFilter='';member='';repo=null;tab=view
   const linked=t?.mode==='room'?t:null
   box={cwd,memberPlans:linked?.memberPlans,access:linked?.access||projectAccess(cwd),id:linked?.id,standalone:!!linked?.standalone,memories:linked?.memories||[],inheritance:linked?.inheritance,loading:!linked}
   $('researchPanel').hidden=false
   $('researchOpen')?.setAttribute('aria-expanded','true')
   document.body.classList.add('with-research')
   chrome();render()
   if(!linked)send('research.view',{path:cwd,access:box.access,request:'kb-'+ticket})
   if(!box.standalone)send('research.git',{path:cwd,request:'kb-git-'+ticket})
 }
 function sync(t){
   if(!active())return
   if(t.id!==box.id)return close()
   box.memories=t.memories||[];box.inheritance=t.inheritance;box.memberPlans=t.memberPlans;box.access=t.access
   $('researchOpen')?.setAttribute('aria-expanded','true')
   render()
 }
 function receive(m){
   if(!['research.view','research.git','error'].includes(m.type)||typeof m.request!=='string'||!m.request.startsWith('kb-'))return false
   if(!box)return true
   if(m.request==='kb-git-'+seq){
     repo=m.type==='error'?{error:m.message}:m.repo
     if(tab==='overview'&&$('kbGit'))$('kbGit').innerHTML=gitBody()
   }else if(m.request==='kb-'+seq){
     box.loading=false
     if(m.type==='error')box.error=m.message
     else if(same(box.cwd,m.cwd)){
       box.error=null;box.memories=m.memories;box.inheritance=m.inheritance;box.memberPlans=m.memberPlans;box.access=m.access
       Room.updateHint(m.cwd,m.inheritance,m.memberPlans)
     }
     render()
   }
   return true
 }
 function list(){
   const shown=box.memories.filter(n=>(!scopeFilter||(n.audience||'shared')===scopeFilter)&&(!filterCategory||filterCategory===n.category)&&(!filter||[n.category,n.text,n.reference,n.source?.title].some(s=>s?.toLowerCase().includes(filter.toLowerCase()))))
   $('kbList').innerHTML=shown.length?shown.map(n=>note(n)).join(''):empty(box.memories.length?'没有匹配的记忆。':'还没有记忆。可以手动新增，或点一条发言下的「记住」。')
 }
 function gitBody(){
   if(!repo)return empty('正在读取本地仓库信息…')
   if(repo.error)return empty('无法读取仓库状态。')
   if(!repo.git)return empty('普通文件夹，未检测到 Git 仓库。')
   return '<div class="kb-repo"><b>'+icon('branch')+esc(repo.branch||'未命名分支')+' <code>'+esc(repo.head||'')+'</code></b><p>'+esc(Library.gitLabel(repo))+'</p>'+
     (repo.upstream?'<p>上游 '+esc(repo.upstream)+'</p>':'')+'<small>依据本地记录，未连接远程更新。</small></div>'
 }
 function overview(){
   const t=room(),p=info(),memo=box.memories
   const items=tasks.filter(x=>Session.visible(x)&&same(x.cwd,box.cwd)),linked=!box.standalone
   const current=memo.filter(n=>n.enabled&&['研究目标','研究进度','阶段交接','导师要求','已确认决策'].includes(n.category)).slice(0,3)
   const questions=memo.filter(n=>n.enabled&&['学术争议','待验证假设','失败记录'].includes(n.category)).slice(0,3)
   const recent=items.slice(0,5).map(r=>row('open',r.title,r.mode==='room'?'chat':'approve',r.id,'kb-recent')).join('')
   const marked=t?.entries.filter(e=>!e.superseded&&(e.star||e.tag||e.kind==='summary')).toReversed().slice(0,6)||[]
   const actions=linked?row('files','项目资料','folder'):''
   const intro='<div class="kb-snapshot"><div><b>'+items.filter(r=>r.mode==='room').length+'</b>讨论</div><div><b>'+items.filter(r=>r.mode!=='room').length+'</b>任务</div><div><b>'+memo.length+'</b>记忆</div></div>'
   return intro+'<div class="kb-shortcuts">'+actions+(t?row('compare','观点对比','panel'):'')+'</div>'+
     (box.standalone?empty('仅本次独立讨论及其分支使用这个目录。侧栏归类不会改变资料权限。'):'')+
     section('目标与进度',current.map(n=>note(n,false)).join('')||empty('保存一条研究目标或阶段交接，下次从这里继续。'),row('add','新增','plus'))+
     section('待验证与分歧',questions.map(n=>note(n,false)).join('')||empty('暂无已保存的假设、争议或失败记录。'))+
     (marked.length?section('本场摘录',marked.map(e=>row('jump',(e.tag||e.title)+' · '+e.text.slice(0,56),'bookmark',e.id,'kb-recent')).join('')):'')+
     (linked?section('Git 状态','<div id="kbGit">'+gitBody()+'</div>',row('refresh','刷新','redo')):'')+
     section('最近记录',recent||empty('还没有讨论或任务。'))+
     '<p class="kb-explain">'+esc(nextCounts())+'。这里只统计同一实际目录的内容。</p>'
 }
 function contextBody(){
   const t=room(),team=recipients()
   if(!team.includes(member))member=team[0]
   const p=planFor(member),rights=box.access?.[member]||Teams.rights(box.cwd,member,t)
   const record=t?.calls?.filter(c=>c.context).toReversed()||[]
   const at=record.findIndex(c=>c.who===member)
   const top='<label class="kb-viewer">下轮预览<select id="kbMember" aria-label="预览成员">'+team.map(id=>'<option value="'+id+'" '+(member===id?'selected':'')+'>'+esc(labelOf(id))+'</option>').join('')+'</select></label>'+permissionsText(rights,member)
   const selected=p.ids.map(id=>box.memories.find(n=>n.id===id)).filter(Boolean)
   const $calls=(at===-1?'<option value="-1">该成员还没有调用记录</option>':'')+record.map((c,i)=>'<option value="'+i+'" '+(i===at?'selected':'')+'>第 '+c.round+' 轮 · '+esc(names[c.who])+' · '+time(c.at)+'</option>').join('')
   return top+'<div class="kb-budget"><b>'+esc(planText(p))+'</b><span>'+p.chars+' / '+p.limit+' 字符</span><progress max="'+p.limit+'" value="'+p.chars+'"></progress></div>'+
     (t?'<label class="r-check kb-check"><input id="kbInherit" type="checkbox" '+(p.enabled?'checked':'')+(busy?' disabled':'')+'>后续发言继承已启用的项目记忆</label>':'')+
     '<p class="kb-explain">共享 '+(p.sharedCount??p.ids.length)+' 条，成员专属 '+(p.memberCount||0)+' 条。按置顶和保存时间整条选取。本次消息和主动引用会发送。API 成员关闭历史后，后续轮次不再附带最初议题。</p>'+
     section('项目记忆预览',selected.map(n=>note(n,false)).join('')||empty('没有将带入的记忆。'),row('notes','管理'))+
     (record.length?section('实际调用记录','<select id="kbCalls" aria-label="选择一次调用">'+$calls+'</select><div id="kbAudit"></div>'):empty(t?'旧版发言没有保存上下文清单。下一次调用后可查看。':'发言后可以按成员查看实际发送的记忆清单。'))
 }
 function audit(){
   const t=room()
   if(!$('kbCalls')||!t)return
   const call=t.calls.filter(c=>c.context).toReversed()[Number($('kbCalls').value)],c=call?.context
   if(!c){$('kbAudit').textContent='';return}
   const original=t.entries.find(e=>e.id===c.source)
   const parts=c.memory.ids.map(id=>box.memories.find(n=>n.id===id))
   const entries=c.history.map(r=>{
     const e=t.entries.find(x=>x.id===r.id)
     return e?row('jump','第 '+e.round+' 轮 · '+names[e.who]+(r.partial?' · 节选':'')+' · '+e.text.slice(0,26),'chat',e.id,'kb-recent'):''
   })
   $('kbAudit').innerHTML=(c.position||c.role?'<p class="kb-explain"><b>'+esc(c.position||names[call.who])+'</b> '+esc(c.role)+'</p>':'')+permissionsText(c.access,call.who)+'<p class="kb-explain">'+esc(c.independent?'首轮互盲 · ':'')+c.memory.ids.length+' 条记忆 · '+c.history.length+' 条历史发言 · '+c.attachmentCount+' 份附件'+
     (c.omittedAttachments?' · 跳过 '+c.omittedAttachments+' 份无文字摘录的附件':'')+(c.omitted?' · 另有 '+c.omitted+' 条较早内容未带入':'')+'。清单记录构造请求的内容，不代表模型已核实资料。</p>'+
     (original?row('jump','本次问题 · '+original.text.slice(0,42),'chat',original.id,'kb-recent'):'')+
     (original?.files||[]).filter(f=>!Providers.is(call.who)||f.excerpt).slice(0,c.attachmentCount).map(f=>'<p class="kb-ref">'+esc(f.name)+' · '+(f.excerpt?'附有摘录':'文件引用')+'</p>').join('')+
     parts.map(n=>n?note(n,false):empty('此条记忆已更新或移除。')).join('')+entries.join('')
 }
 function render(){
   if(!active())return
   const body=$('kbBody'),scroll=body.scrollTop
   const t=room()
   for(const b of $('researchPanel').querySelectorAll('.kb-tabs button'))b.setAttribute('aria-pressed',String(b.dataset.kb===tab))
   $('kbFooter').innerHTML=''
   if(box.loading||box.error){body.innerHTML=empty(esc(box.error||'正在加载…'))+(box.error?row('refresh','刷新','redo'):'');return}
   if(tab==='notes'){
     body.innerHTML='<select id="kbScope" aria-label="按接收范围筛选">'+audienceOptions(scopeFilter,true)+'</select><div class="kb-filter"><input id="kbQuery" class="r-input" type="search" aria-label="搜索记忆" placeholder="搜索记忆" value="'+esc(filter)+'">'+picker('kbFilter',true,filterCategory)+'</div><p class="kb-explain">'+esc(nextCounts())+'。下方可管理本项目全部共享及专属条目。</p><div id="kbList"></div>'
     $('kbScope').onchange=e=>{scopeFilter=e.target.value;list()}
     $('kbQuery').oninput=e=>{filter=e.target.value.trim();list()}
     $('kbFilter').onchange=e=>{filterCategory=e.target.value;list()}
     list()
   }else if(tab==='context'){
     body.innerHTML=contextBody()
     $('kbMember').onchange=e=>{member=e.target.value;render()}
     if($('kbCalls')){$('kbCalls').onchange=audit;audit()}
     if($('kbInherit'))$('kbInherit').onchange=e=>send('room.settings',{id:t.id,rev:t.rev,memoryEnabled:e.target.checked})
   }else body.innerHTML=overview()
   $('kbFooter').innerHTML=(t?row('handover','阶段交接','bookmark'):'')+row('export','导出共享','export')+row('add','新增记忆','plus','','primary')
   body.scrollTop=scroll
 }
 function write(target,data){
   if(busy)return toast('请等待本轮结束后再保存。')
   if(target.id){
     if(task?.id!==target.id||task.rev!==target.rev)return toast('当前讨论已变化，请重新核对。')
     send('room.memory',{id:target.id,rev:target.rev,...data,confirmed:true})
   }else{
     if(!active()||!same(box.cwd,target.cwd))return toast('当前项目已变化，请重新核对。')
     box.loading=true;render()
     send('research.write',{path:target.cwd,access:box.access,request:'kb-'+seq,...data,confirmed:true})
   }
 }
 function edit(t,n=null,e=null,handover=false){
   if(busy)return toast('请等本轮完成后再整理记忆。')
   const target=t||{cwd:box.cwd}
   const choice=n?.category||(handover?'阶段交接':e?.tag==='存在争议'?'学术争议':e?.tag==='已确认决策'?'已确认决策':e?.kind==='summary'?'阶段交接':e?'待验证假设':'研究目标')
   const caption=t?.standalone?'仅此独立目录及其分支':lastPart(target.cwd)
   const memo=(n?.text??e?.text??'').slice(0,1200)
   const origin=n?.source||(e?{who:e.who,round:e.round}:null)
   const subtitle=origin?' · 第 '+origin.round+' 轮 '+names[origin.who]:''
   const title=handover?'确认阶段交接':n?'编辑记忆':e?'从发言保存':'项目记忆'
   const header='<p class="kb-explain" title="'+esc(target.cwd)+'">'+esc(caption+subtitle)+'</p>'
   const audience=n?.audience||(Members.ids.includes(scopeFilter)&&!e&&!handover&&active()&&tab==='notes'&&same(box.cwd,target.cwd)?scopeFilter:'shared')
   const body=header+'<label class="r-field kb-scope-field">接收范围<select id="kbAudience" '+(n?'disabled':'')+'>'+audienceOptions(audience)+'</select></label>'+
    '<div class="kb-edit">'+picker('kbCategory',false,choice)+
    '<label><input id="kbPinned" type="checkbox" '+(n?.pinned||handover?'checked':'')+'>置顶</label><label><input id="kbEnabled" type="checkbox" '+(n?.enabled===false?'':'checked')+'>启用继承</label></div>'+
    '<label class="r-field">核对后保存的内容<textarea class="r-input" rows="5" maxlength="1200" id="memoryText" placeholder="写下研究目标、适用条件或待验证的问题…">'+esc(memo)+'</textarea></label>'+
    '<label class="r-field">依据或来源（选填）<input class="r-input" maxlength="240" id="kbReference" placeholder="如表名、页码、提交号、会议日期" value="'+esc(n?.reference||'')+'"></label>'+
    '<p class="kb-explain">'+(e?.text?.length>1200?'长发言只取前 1,200 字，请核对。':'')+'共享记忆可用于同目录的讨论和已勾选的任务。专属记忆只直接提供给指定成员，公开回答仍可能提及内容，请勿存入秘密或凭据。保存后不能通过编辑改变接收范围。</p>'+
    (!n&&!e&&!handover&&t?'<div class="kb-access">'+row('manage','管理已有记忆（'+t.memories.length+'）','book')+row('trace','上下文清单','layers')+'</div>':'')
   modal(title,body,()=>{
     const text=$('memoryText').value.trim()
     if(!text)return toast('没有新增内容。')
     write(target,{audience:$('kbAudience').value,edit:n?.id,sourceEntry:e?.id,category:$('kbCategory').value,text,pinned:$('kbPinned').checked,enabled:$('kbEnabled').checked,reference:$('kbReference').value.trim()})
   },'确认写入')
   $('memoryText').focus()
 }
 function handoff(t){
   if(busy)return toast('请等待本轮发言完成。')
   const current=t.entries.filter(e=>!e.superseded&&['answer','user','summary'].includes(e.kind))
   const s=current.findLast(e=>e.kind==='summary')
   const chosen=current.filter(e=>e.star||e.tag).slice(-4)
   const lines=['议题 · '+t.title]
   if(s)lines.push('阶段总结摘录（待核对）\n'+s.text.slice(0,470))
   if(chosen.length)for(const e of chosen)lines.push((e.tag||'收藏')+' · '+e.text.slice(0,125))
   else if(!s)for(const w of Members.selected(t)){
     const e=current.findLast(e=>e.who===w)
     if(e)lines.push(names[w]+' 观点摘录（待核对）\n'+e.text.slice(0,245))
   }
   lines.push('下一步 · 请补充需要继续核对的问题')
   edit(t,null,null,true)
   if($('modal').open&&$('memoryText')){
     $('memoryText').value=lines.join('\n\n').slice(0,1200)
     $('kbReference').value=t.title+' · 截至第 '+t.round+' 轮'
   }
 }
 function files(cwd){
   if(!cwd)return toast('请先关联项目文件夹。')
   const t=task?.mode==='room'?task:null
   const attach=t&&!t.standalone&&t.state==='listening'&&same(t.cwd,cwd)||(!task&&Room.visible()&&same(Room.currentFolder(),cwd))
   Library.open(cwd,attach?paths=>Room.addFromLibrary(cwd,t?.id,paths):null)
 }
 function extract(cwd,rel,text){
   if(busy)return toast('请等待当前发言结束。')
   const t=task?.mode==='room'&&same(task.cwd,cwd)?task:null
   $('modal').close();dialogAction=null
   open(cwd,t,'notes')
   edit(t)
   $('kbReference').value=rel.slice(0,240)
   $('kbCategory').value='数据资料'
   $('memoryText').value=text.slice(0,1200)
   $('kbEnabled').checked=false
   $('memoryText').closest('label').firstChild.textContent='文件摘录（最多前 1,200 字，请核对后再启用继承）'
 }
 function jump(t,id){
   if(!t)return
   const el=$('entry-'+id)
   if(el){
     if(innerWidth<1220)close()
     const d=el.closest('details');if(d)d.open=true
     el.scrollIntoView({block:'center'});el.animate([{opacity:.35},{opacity:1}],440)
   }
 }
 let pendingJump=null
 function onRoom(t){
   sync(t)
   if(pendingJump&&pendingJump.id===t.id){jump(t,pendingJump.entry);pendingJump=null}
 }
 document.addEventListener('click',event=>{
   const b=event.target.closest('[data-kb]')
   if(!b)return
   const k=b.dataset.kb,id=b.dataset.id
   if(k==='manage'||k==='trace'){
     $('modal').close();dialogAction=null
     if(task?.mode==='room')open(task.cwd,task,k==='manage'?'notes':'context')
     return
   }
   if(!box)return
   const t=room(),n=box.memories.find(x=>x.id===id)
   if(k==='close')return close()
   if(['notes','context','overview'].includes(k)){tab=k;render();$('kbBody').scrollTop=0;return}
   if(k==='refresh')return open(box.cwd,t,tab)
   if(k==='files')return files(box.cwd)
   if(k==='compare'&&t)return Modes.compare(t)
   if(k==='jump')return jump(t,id)
   if(k==='source'&&n?.source){
     if(t?.id===n.source.id)return jump(t,n.source.entry)
     pendingJump=n.source;close();return send('open',{id:n.source.id})
   }
   if(k==='open'){close();return send('open',{id})}
   if(k==='handover'&&t)return handoff(t)
   if(k==='add')return edit(t)
   if(k==='edit'&&n)return edit(t,n)
   if(k==='toggle'&&n)return write(t||{cwd:box.cwd},{edit:n.id,text:n.text,enabled:!n.enabled})
   if(k==='remove'&&n){
     const target=t||{cwd:box.cwd}
     return modal('移除记忆？','<p>'+esc(n.text)+'</p><p>后续不再带入。已发送的内容和已有发言不会被撤回。</p>',()=>write(target,{remove:n.id}),'确认移除')
   }
   if(k==='export'){
     const publicNotes=box.memories.filter(shared)
     if(!publicNotes.length)return toast('没有可导出的共享记忆。成员专属记忆不会导出。')
     const md=publicNotes.map(x=>'## '+x.category+' · '+(x.enabled?'已启用':'已停用')+(x.pinned?' · 置顶':'')+'\n\n'+x.text+(x.reference?'\n\n依据 · '+x.reference:'')+(x.source?'\n\n来源 · '+x.source.title+' 第 '+x.source.round+' 轮':'')).join('\n\n')
     return send('export',{text:'# 项目记忆 · '+(box.standalone?'独立讨论':lastPart(box.cwd))+'\n\n'+md+'\n'})
   }
 })
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('modal').open&&active())close()})
 return {open,close,edit,handoff,files,receive,onRoom,active,extract}
})()
