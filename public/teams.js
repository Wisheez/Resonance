'use strict'
// A preset is an explicit projection of the editor, not a serialized room.
// Neither a project path nor a conversation, attachment, memory or timer is copied.
const Teams=(()=>{
  const cli=['codex','agy','claude'],limit=6
  const apiId=id=>typeof id==='string'&&/^api_[a-f0-9]{32}$/.test(id)
  const known=id=>cli.includes(id)||apiId(id)
  const profileOf=id=>apiId(id)&&typeof Providers!=='undefined'?Providers.get?.(id):null
  // Look up registrations at the time of each action. A matching name is never an ID.
  function registered(){
    const current=typeof Members!=='undefined'?Members.ids:null
    const api=Array.isArray(current)?current:typeof Providers!=='undefined'?Providers.list?.().map(p=>p.id):[]
    return [...new Set([...cli,...(api||[]).filter(apiId)])]
  }
  const missing=id=>apiId(id)&&!profileOf(id)
  const memberName=(id,t)=>missing(id)?(t?.memberNames?.[id]||'API 成员')+'（已移除）':
    profileOf(id)?.name||names[id]||t?.memberNames?.[id]||'未知成员'
  const webLocked=id=>id==='claude'||apiId(id)
  const flags=['project','web','sharedMemory','memberMemory','history']
  const labels={project:'项目与附件',web:'网页工具',sharedMemory:'共享记忆',memberMemory:'专属记忆',history:'历史发言'}
  const presetKey='resonance.team.presets.v1'
  const preferenceKey=cwd=>'resonance.team.defaults.v1.'+Projects.keyOf(cwd)
  const defaults=new Map()
  let pending=null
  const map=(keys,fn)=>Object.fromEntries(keys.map(id=>[id,fn(id)]))
  const list=members=>Array.isArray(members)&&members.length>0&&members.length<=limit&&
    new Set(members).size===members.length&&members.every(known)
  const modeName=mode=>Modes.choices().find(([id])=>id===mode)?.[1]
  const clean=s=>typeof s==='string'?s.trim():''
  const protect=/(?:密码|密钥|口令|password|passwd|api[_-]?key|secret|token|authorization|cookie)\s*[:：=＝]|(?:sk-|gh[pousr]_|github_pat_|Bearer\s+|AIza|ya29\.|AKIA|eyJ)[\w.-]{6,}|PRIVATE KEY|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]|[a-z]:[\\/]|\\\\|(?:^|\s)(?:~|\.{1,2})?\/[\w.\u3400-\u9fff-]|(?:https?|file|ssh):\/\/|[\w.+-]+@[\w.-]+\.[a-z]+/i
  function identifier(s,id){
    if(!s)return true
    if(s.length>128||protect.test(s)||/[a-z0-9_-]{58,}/i.test(s))return false
    return apiId(id)?/^[\w\u3400-\u9fff][\w.:/\u3400-\u9fff-]*$/u.test(s)&&
      !s.includes('//')&&!s.endsWith('/')&&!s.split('/').some(segment=>segment==='.'||segment==='..'):
      /^[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i.test(s)
  }
  function accessFor(id,value){
    return map(flags,f=>known(id)&&!(webLocked(id)&&f==='web')&&
      (Object.hasOwn(value||{},f)?value[f]===true:cli.includes(id)))
  }
  function profile(cwd){
    const key=preferenceKey(cwd)
    if(!defaults.has(key)){
      let value
      if(cwd)try{value=JSON.parse(localStorage.getItem(key)||'null')}catch{}
      // Registration can arrive after project initialization. Keep the stored ID
      // keys until then, but never emit a removed ID into a fresh room.
      const ids=[...new Set([...registered(),...['models','positions','access']
        .flatMap(field=>Object.keys(value?.[field]||{}).filter(apiId))])]
      defaults.set(key,{
        models:map(ids,id=>{
          const name=clean(value?.models?.[id])
          return identifier(name,id)?name:''
        }),
        positions:map(ids,id=>{
          const p=clean(value?.positions?.[id])
          return p.length<=32&&!protect.test(p)?p:''
        }),
        access:map(ids,id=>accessFor(id,value?.access?.[id]))
      })
    }
    return defaults.get(key)
  }
  function write(cwd,value){
    const key=preferenceKey(cwd)
    defaults.set(key,value)
    if(cwd)try{localStorage.setItem(key,JSON.stringify(value))}catch{return false}
    return true
  }
  function rights(cwd,id,t=null){
    if(!known(id)||missing(id))return map(flags,()=>false)
    const config=t||profile(cwd)
    return accessFor(id,config.access?.[id])
  }
  function models(cwd,members=registered()){
    return map(members.filter(id=>known(id)&&!missing(id)),id=>profile(cwd).models[id]||'')
  }
  function rememberModels(cwd,values){
    const old=profile(cwd)
    const modelIds={...old.models}
    for(const id of registered()){
      if(!Object.hasOwn(values||{},id))continue
      const name=clean(values[id])
      if(!identifier(name,id))return toast('模型 ID 无效或疑似含凭据，未保存。')
      modelIds[id]=name
    }
    if(!write(cwd,{...old,models:modelIds}))toast('模型选择仅保存在当前窗口。')
  }
  function payload(cwd){
    const p=profile(cwd),ids=registered().filter(id=>!missing(id))
    return {positions:map(ids,id=>p.positions[id]||''),access:map(ids,id=>accessFor(id,p.access[id]))}
  }
  function begin(t,cwd){
    const config=t||profile(cwd)
    const members=typeof Members!=='undefined'?Members.selected(t):t?.members||['agy','codex']
    const ids=[...new Set([...registered(),...members.filter(known)])]
    const v=Modes.configuration(cwd,t)
    return {
      members,discussionMode:v.discussionMode,roles:map(ids,id=>clean(v.roles[id])),
      models:map(ids,id=>clean(config.models?.[id])),
      positions:map(ids,id=>clean(config.positions?.[id])),
      access:map(ids,id=>rights(cwd,id,t))
    }
  }
  function validate(v,stored=false){
    if(!list(v.members)||!modeName(v.discussionMode))return '请至少选择一位讨论成员和有效的讨论方式。'
    for(const id of v.members){
      if(!stored&&missing(id))return '团队中有已移除的 API 成员，请移除后重新选择。'
      if(!identifier(v.models[id],id))return memberName(id)+' 的模型 ID 无效或含敏感内容。'
      if(v.roles[id].length>200||v.positions[id].length>32)return memberName(id)+' 的岗位名或职责过长。'
      if(protect.test(v.roles[id])||protect.test(v.positions[id]))return memberName(id)+' 的岗位或职责含路径、疑似凭据或控制字符，请清除后保存。'
    }
    return ''
  }
  function preset(name,v){
    if(!name||name.length>40||protect.test(name)||!list(v?.members)||!modeName(v.discussionMode))return null
    const members=[...v.members]
    if(!members.every(id=>flags.every(f=>typeof v.access?.[id]?.[f]==='boolean')))return null
    const value={name,members,discussionMode:v.discussionMode,
      models:map(members,id=>clean(v.models?.[id])),
      positions:map(members,id=>clean(v.positions?.[id])),
      roles:map(members,id=>clean(v.roles?.[id])),
      access:map(members,id=>accessFor(id,v.access[id]))}
    return validate(value,true)?null:value
  }
  function readPresets(){
    try{
      const items=JSON.parse(localStorage.getItem(presetKey)||'[]')
      if(Array.isArray(items))return items.map(p=>preset(clean(p?.name),p)).filter(Boolean)
    }catch{}
    return []
  }
  function savePresets(items){
    try{localStorage.setItem(presetKey,JSON.stringify(items));return true}
    catch{return false}
  }
  function observe(t,prev){
    if(t.standalone&&t.state==='speaking'&&t.round===1&&t.job?.independent&&!prev?.id)
      defaults.delete(preferenceKey(null))
    if(!pending||t.id!==pending.id||t.rev===pending.rev)return
    const entry=pending
    pending=null
    if(t.members?.join()===entry.members&&t.discussionMode===entry.mode){
      Modes.resetRoom(t);Modes.refresh(t.cwd,t)
      toast('已更新本场团队，下一次发言生效。')
    }
  }
  function webHelp(id){
    if(apiId(id))return 'API 成员仅收发文本，网页工具固定关闭。'
    return {
      codex:'关闭可禁用 Codex 内置搜索，不提供系统断网。',claude:'Claude Code 在此讨论中固定关闭网页工具。',
      agy:'关闭可限制网页读取和下载，仍可能发起云端搜索。'
    }[id]
  }
  function scopeLabel(t,cwd){
    return t?'仅本场讨论':cwd?'此项目的新讨论':'下一场独立讨论'
  }
  function open(t=null){
    if(t?.mode!=='room')t=null
    if(busy||t&&t.state!=='listening')return toast('请在讨论暂停等待你发言时调整团队。')
    Modes.cancel()
    const cwd=t?.cwd||Room.currentFolder()
    Modes.refresh(cwd,t)
    const initial=begin(t,cwd)
    if(!list(initial.members))return toast('请先选择讨论成员。')
    const value=structuredClone(initial)
    const nameOf=id=>memberName(id,t)
    const permissionLabel=(id,f)=>apiId(id)&&f==='project'?'附件文本摘录':labels[f]
    let focus=value.members[0],selectedName='',loadedName='',items=readPresets()
    const scope=scopeLabel(t,cwd)
    const stillCurrent=()=>!busy&&(t?task?.id===t.id&&task.rev===t.rev&&task.state==='listening':
      !task&&Room.visible()&&cwd===Room.currentFolder())
    const check=()=>{
      if(stillCurrent())return true
      toast('讨论或目录已变化，请重新打开团队设置。')
      return false
    }
    const notice=(s,error=false)=>{
      const el=$('teamsHint')
      el.classList.toggle('is-error',error);el.textContent=s
    }
    const uiButton=(action,text,sym='',cls='subtle')=>
      '<button type="button" class="'+cls+'" data-team="'+action+'">'+(sym?icon(sym):'')+text+'</button>'
    function frame(title,content,ok,next,back=false){
      modal(title,content,next,ok)
      if(back){
        const cancel=$('modal').querySelector('footer [data-action="dismiss"]')
        cancel.textContent='返回编辑'
        cancel.removeAttribute('data-action')
        cancel.onclick=()=>edit()
      }
      $('modal').querySelector('.dialogBody').scrollTop=0
    }
    function storeEditor(){
      if(!$('teamsEditor'))return
      value.discussionMode=$('teamMode').value
      value.positions[focus]=$('teamPosition').value.trim()
      value.roles[focus]=$('teamRole').value.trim()
      value.models[focus]=$('teamModel').value.trim()
      for(const f of flags)value.access[focus][f]=!(webLocked(focus)&&f==='web')&&$('team-'+f).checked
    }
    function rosterView(){
      const chosen=value.members.map(id=>
        '<div class="teams-member'+(focus===id?' selected':'')+'">'+
          '<button data-team-view="'+id+'" aria-pressed="'+(focus===id)+'" title="'+esc(nameOf(id))+'">'+
          ava(id)+'<span>'+esc(nameOf(id))+'<small>'+esc(missing(id)?'请移除该成员':value.positions[id]||'未设岗位')+'</small></span></button>'+
          '<button type="button" class="iconButton" data-team-remove="'+id+'" aria-label="移除 '+esc(nameOf(id))+'" title="移除成员" '+(value.members.length===1?'disabled':'')+'>'+icon('close')+'</button></div>'
      ).join('')
      const candidates=registered().filter(id=>!missing(id)&&!value.members.includes(id))
      const full=value.members.length>=limit
      const available=candidates.map(id=>
        '<button class="teams-add" data-team-add="'+id+'" title="'+esc(nameOf(id))+'" '+(full?'disabled':'')+'>'+
        icon('plus')+'<span>'+esc(nameOf(id))+'</span></button>').join('')
      const filter=candidates.length>4&&!full?'<input class="r-input" id="teamsFilter" type="search" maxlength="64" placeholder="筛选可选成员" aria-label="筛选可选成员">':''
      return '<div class="teams-label">发言顺序 <span>'+value.members.length+' / '+limit+'</span></div>'+chosen+
        (full?'<p class="teams-full">已满 6 位，移除后可添加。</p>':'')+filter+'<div class="teams-candidates"'+(full?' hidden':'')+'>'+available+'</div>'
    }
    function profileView(){
      const i=value.members.indexOf(focus),remote=apiId(focus)
      const explanations={
        project:remote?'仅发送本轮指定附件的文本摘录，不提供路径、图片或目录访问。':'关闭后在空白目录发言，不提供项目目录和附件。',web:webHelp(focus),
        sharedMemory:'按项目记忆总开关和已启用条目提供。',memberMemory:'只提供这位成员已启用的专属条目。',
        history:remote?'关闭后仅提供本次消息和明确引用，不另附最初议题。':'关闭后仍提供核心议题、本次消息和明确引用。'
      }
      const toggles=flags.map(f=>{
        const fixed=missing(focus)||webLocked(focus)&&f==='web'
        return '<label class="teams-switch'+(fixed?' fixed':'')+'"><span><b>'+permissionLabel(focus,f)+'</b><small>'+explanations[f]+'</small></span>'+
          '<input type="checkbox" role="switch" id="team-'+f+'" '+(value.access[focus][f]&&!fixed?'checked ':'')+(fixed?'disabled':'')+'></label>'
      }).join('')
      return '<div class="teams-profile-title">'+ava(focus)+'<strong title="'+esc(nameOf(focus))+'">'+esc(nameOf(focus))+'</strong>'+
        (remote?'<small class="teams-api">API</small>':'')+'<span>第 '+(i+1)+' 位</span>'+
        '<button type="button" class="iconButton" data-team="up" aria-label="向前移动" title="向前移动" '+(i?'':'disabled')+'>'+icon('up')+'</button>'+
        '<button type="button" class="iconButton" data-team="down" aria-label="向后移动" title="向后移动" '+(i===value.members.length-1?'disabled':'')+'>'+icon('up')+'</button></div>'+
        '<div class="teams-pair"><label>岗位名称<input class="r-input" id="teamPosition" placeholder="如：地质解释" maxlength="32" value="'+esc(value.positions[focus])+'"></label>'+
        '<label>模型 ID'+Rich.modelPicker('teamModel',value.models[focus],focus)+'</label></div>'+
        '<label class="teams-role">职责与分析视角<textarea class="r-input" id="teamRole" maxlength="200" rows="2" placeholder="可选，例如先识别证据缺口，再提出一项可验证的检查。">'+esc(value.roles[focus])+'</textarea></label>'+
        '<div class="teams-access">'+toggles+'</div>'
    }
    function redisplay(){
      $('teamsRoster').innerHTML=rosterView()
      $('teamsProfile').innerHTML=profileView()
    }
    function presetsView(){
      return '<div class="teams-presets"><div class="teams-selects"><label>本机预设<select id="teamsPreset"><option value="">选择预设</option>'+
        items.map(p=>'<option value="'+esc(p.name)+'" '+(selectedName===p.name?'selected':'')+'>'+esc(p.name)+(p.members.some(missing)?'（成员已移除）':'')+'</option>').join('')+
        '</select></label><label>讨论方式<select id="teamMode">'+
        Modes.choices().map(([id,name])=>'<option value="'+id+'" '+(value.discussionMode===id?'selected':'')+'>'+name+'</option>').join('')+
        '</select></label></div>'+
        '<div class="teams-presets-actions">'+uiButton('load','载入')+uiButton('save','另存预设','plus')+
          uiButton('update','更新')+'<button type="button" class="iconButton" data-team="delete" title="删除预设" aria-label="删除预设">'+icon('trash')+'</button></div></div>'
    }
    function presetActions(){
      const chosen=items.some(p=>p.name===selectedName)
      for(const a of ['load','update','delete'])$('teamsEditor').querySelector('[data-team="'+a+'"]').disabled=!chosen
    }
    function manage(action){
      const index=items.findIndex(p=>p.name===selectedName)
      if(index<0&&action!=='save')return
      const update=action==='update',remove=action==='delete'
      const title=remove?'删除本机预设？':update?'更新本机预设':'另存为团队预设'
      const desc=remove?'已创建的讨论和项目设置不会改变。':
        '仅保存选中成员、顺序、模型、岗位、职责、讨论方式与权限。请勿填写路径、账号、资料内容或私人记忆。'
      const html='<div id="teamsPresetForm">'+(remove?'<strong>'+esc(selectedName)+'</strong>':
        '<label class="r-field">预设名称<input class="r-input" id="teamPresetName" maxlength="40" placeholder="例如：论文审查" value="'+esc(update?selectedName:'')+'"></label>'+
        '<p>'+esc(value.members.map(nameOf).join(' → '))+' · '+esc(modeName(value.discussionMode))+'</p>')+
        '<p>'+desc+'</p><p id="teamPresetError" role="alert"></p></div>'
      frame(title,html,remove?'确认删除':update?'确认更新':'保存预设',()=>{
        if(!check())return
        const name=remove?selectedName:$('teamPresetName').value.trim()
        const next=items.slice()
        if(remove)next.splice(index,1)
        else{
          const data=preset(name,value)
          if(!data)return edit('预设未保存，请检查名称和内容。',true)
          if(update)next[index]=data
          else next.push(data)
        }
        if(!savePresets(next))return edit('无法保存预设，请检查本机存储空间。',true)
        items=next
        if(loadedName===selectedName&&(remove||update))loadedName=remove?'':name
        selectedName=remove?'':name
        edit(remove?'已删除本机预设。':'本机预设已保存。确认应用后，才会更改当前团队。')
      },true)
      const accept=$('modal').querySelector('footer [data-action="accept"]')
      if(remove){$('modal').querySelector('footer button').focus();return}
      const input=$('teamPresetName')
      const validateName=()=>{
        const name=input.value.trim()
        const problem=!name?'请输入预设名称。':protect.test(name)?'预设名称不能含路径、账号或敏感内容。':
          items.some((p,i)=>(!update||i!==index)&&p.name===name)?'已有同名预设，请换一个名称。':''
        $('teamPresetError').textContent=problem
        accept.disabled=!!problem
      }
      input.oninput=validateName;validateName();input.select()
    }
    function load(){
      const p=items.find(entry=>entry.name===selectedName)
      if(!p)return
      if(p.members.some(missing))return notice('此预设引用了已移除的 API 成员，无法载入。请重新选择成员并更新预设。',true)
      value.members=[...p.members];value.discussionMode=p.discussionMode
      for(const field of ['roles','access','models','positions']){
        value[field]={...structuredClone(initial[field]),...structuredClone(p[field])}
      }
      focus=value.members[0];loadedName=p.name
      edit('已载入「'+p.name+'」。只替换编辑草稿，确认后才会应用。')
    }
    function interact(e){
      const b=e.target.closest('button')
      if(!b||b.disabled)return
      const {team,teamView,teamAdd,teamRemove}=b.dataset
      if(!team&&!teamView&&!teamAdd&&!teamRemove)return
      storeEditor()
      if(team==='load')return load()
      if(['save','update','delete'].includes(team)){
        const problem=validate(value)
        if(problem&&team!=='delete')return notice(problem,true)
        return manage(team)
      }
      if(teamView&&value.members.includes(teamView))focus=teamView
      if(value.members.length<limit&&registered().includes(teamAdd)&&!missing(teamAdd)&&!value.members.includes(teamAdd)){
        if(!value.access[teamAdd]){
          for(const field of ['positions','models','roles'])value[field][teamAdd]=''
          value.access[teamAdd]=rights(cwd,teamAdd,t)
        }
        value.members.push(teamAdd);focus=teamAdd
      }
      if(value.members.includes(teamRemove)&&value.members.length>1){
        value.members=value.members.filter(id=>id!==teamRemove)
        if(focus===teamRemove)focus=value.members[0]
      }
      if(team==='up'||team==='down'){
        const i=value.members.indexOf(focus),j=i+(team==='up'?-1:1)
        if(j>=0&&j<value.members.length){value.members.splice(i,1);value.members.splice(j,0,focus)}
      }
      redisplay()
    }
    function edit(info='',error=false){
      const body='<div id="teamsEditor">'+presetsView()+
        '<div class="teams-columns"><aside id="teamsRoster">'+rosterView()+'</aside>'+
        '<section id="teamsProfile">'+profileView()+'</section></div></div>'
      frame('团队与权限',body,'预览设置',()=>{
        storeEditor()
        if(!check())return
        const problem=validate(value)
        if(problem)return edit(problem,true)
        review()
      })
      $('modal').querySelector('footer').insertAdjacentHTML('afterbegin','<span id="teamsHint" role="status"></span>')
      $('teamsPreset').onchange=e=>{selectedName=e.target.value;presetActions()}
      $('teamsEditor').addEventListener('click',interact)
      $('teamsEditor').addEventListener('input',e=>{
        if(e.target.id==='teamsFilter'){
          const q=e.target.value.trim().toLowerCase()
          for(const b of $('teamsRoster').querySelectorAll('[data-team-add]'))
            b.hidden=!b.textContent.toLowerCase().includes(q)
        }
        if(e.target.id==='teamPosition'){
          $('teamsRoster').querySelector('.selected small').textContent=e.target.value.trim()||'未设岗位'
        }
      })
      presetActions()
      notice(info||scope+' · 只读讨论，不授予写入权限。各项独立生效，关闭网页工具不等于断网。',error)
      if(!error&&loadedName&&!info)notice('正在编辑「'+loadedName+'」 · '+scope+'，未应用。')
      if(!error&&value.members.some(missing))notice('本场有已移除的 API 成员。请移除后保存，不会自动替换为同名服务。',true)
    }
    function review(){
      const added=value.members.filter(id=>!initial.members.includes(id))
      const removed=initial.members.filter(id=>!value.members.includes(id))
      let wider=!!added.length
      const summary=value.members.map((id,i)=>{
        const allowed=flags.filter(f=>value.access[id][f])
        const extra=allowed.filter(f=>added.includes(id)||!initial.access[id][f])
        if(extra.length)wider=true
        const model=value.models[id]||profileOf(id)?.model||'默认模型'
        return '<section><strong>'+ava(id)+(i+1)+'　'+esc(nameOf(id))+
          (added.includes(id)?'<em>新成员</em>':'')+'</strong><span>'+
          esc([value.positions[id]||'未设岗位',model].join(' · '))+'</span>'+
          (value.roles[id]?'<p>'+esc(value.roles[id])+'</p>':'')+
          '<div class="teams-rights">'+(allowed.map(f=>'<span'+(extra.includes(f)?' class="added"':'')+'>'+
          (extra.includes(f)?'＋ ':'')+permissionLabel(id,f)+'</span>').join('')||'五项权限均已关闭')+'</div></section>'
      }).join('')
      const html='<div id="teamsReview"><p>'+esc(scope)+' · '+esc(modeName(value.discussionMode))+' · 单轮后暂停</p>'+
        (loadedName?'<p>预设来源　'+esc(loadedName)+'</p>':'')+summary+
        (removed.length?'<p>移出本次团队　'+esc(removed.map(nameOf).join('、'))+'</p>':'')+
        (value.members.some(apiId)?'<p>API 服务会收到本次消息及明确引用，关闭历史后不另附最初议题。开启附件权限后仅附上本轮指定的文本摘录。</p>':'')+
        '<p>＋ 表示新增授权。本次消息和明确引用始终提供。只读讨论不授予写入权限。'+
        (value.members.includes('agy')?'关闭 Antigravity 网页工具仍可能发起云端搜索。':'')+'网页工具开关不隔离网络。确认后不会自动发言。</p>'+
        (wider?'<label class="r-check"><input id="teamConsent" type="checkbox">我已核对新增成员和授权范围，同意应用。</label>':'')+'</div>'
      frame('确认团队与权限',html,t?'应用到本场':cwd?'应用到此项目':'应用到下次讨论',()=>{
        if(!check()||wider&&!$('teamConsent').checked)return
        const problem=validate(value)
        if(problem)return edit(problem,true)
        apply()
      },true)
      const accept=$('modal').querySelector('footer [data-action="accept"]')
      if(wider){
        accept.disabled=true
        $('teamConsent').onchange=e=>{accept.disabled=!e.target.checked}
      }
      $('modal').querySelector('footer button').focus()
    }
    function apply(){
      Modes.cancel()
      // Unselected members keep their previous constraints, not edited or imported values.
      const ids=registered().filter(id=>!missing(id))
      const fields=map(['positions','roles','access','models'],field=>map(ids,id=>{
        const from=value.members.includes(id)?value:initial
        return field==='access'?accessFor(id,from.access[id]):clean(from[field][id])
      }))
      const config={...fields,members:[...value.members],discussionMode:value.discussionMode}
      if(t){
        pending={id:t.id,rev:t.rev,members:config.members.join(),mode:config.discussionMode}
        send('room.settings',{id:t.id,rev:t.rev,...config})
        return
      }
      const saved=write(cwd,{models:fields.models,access:fields.access,positions:fields.positions})
      Members.remember(cwd,config.members)
      Modes.teamDefaults(cwd,config)
      Rich.rememberModels(fields.models)
      Members.hero();monitors();Modes.refresh(cwd);Room.refresh()
      toast(saved?'已应用到'+scope+'，发送后开始讨论。':'本机存储空间不足，团队设置仅在当前窗口可用。')
    }
    edit()
  }
  return {open,observe,rights,models,rememberModels,payload}
})()
