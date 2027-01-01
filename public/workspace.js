'use strict'
// The host owns file paths, the original bytes and every pending change set.
// Text and user edits exist only for this open dialog.
const WorkspaceFiles=(()=>{
  let active=null,serial=0
  const label={create:'新增',edit:'修改',delete:'删除'}
  const visible=s=>active===s&&$('modal').open&&$('workspacePanel')===s.panel
  const pathOf=(dir,name)=>dir?dir+'/'+name:name
  const base=rel=>rel.split(/[\\/]/).filter(Boolean).at(-1)
  const parent=rel=>rel.split('/').slice(0,-1).join('/')
  const size=n=>n==null?'无文件':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB'
  const btn=(key,text,symbol='',cls='subtle',extra='')=>'<button type="button" data-workspace="'+key+'" class="'+cls+'" '+extra+'>'+(symbol?icon(symbol):'')+text+'</button>'
  const row=(key,i,caption,symbol='',chosen=false)=>btn(key,esc(caption),symbol,'workspace-row'+(chosen?' current':''),'data-row="'+i+'" title="'+esc(caption)+'"')
  const spacer='<span class="spacer"></span>'
  const empty=(title,sub,sym='files')=>'<div class="workspace-blank">'+icon(sym)+'<strong>'+esc(title)+'</strong><span>'+esc(sub)+'</span></div>'
  const isText=file=>file&&typeof file.text==='string'
  const opt=n=>n?' disabled':''
  const normalized=text=>text.replace(/\r\n?/g,'\n')
  const currentTask=s=>!s.ai||task?.id===s.ai.id&&task?.rev===s.ai.rev&&task?.state==='preview'&&task?.preview?.id===s.ai.preview.id

  // Bound both CPU and memory for large revisions: keep common endpoints,
  // use a longest common subsequence for modest hunks, otherwise show the
  // changed middle as a complete replacement. Never clip inserted/deleted text.
  function compare(a,b){
    let count=0
    for(const src of [a,b])for(let k=0;k<src.length;k++){
      if((src[k]==='\n'||src[k]==='\r'&&src[k+1]!=='\n')&&++count>60000)return null
    }
    const lines=text=>text?normalized(text).split('\n'):[]
    const x=lines(a),y=lines(b)
    let i=0,j=0,m=x.length,n=y.length,plus=0,minus=0
    const rows=[]
    const same=()=>{rows.push([i+1,j+1,' ',x[i]]);i++;j++}
    const remove=()=>{rows.push([i+1,'','−',x[i++]]);minus++}
    const insert=()=>{rows.push(['',j+1,'+',y[j++]]);plus++}
    while(i<m&&j<n&&x[i]===y[j])same()
    while(i<m&&j<n&&x[m-1]===y[n-1]){m--;n--}
    const offset=i,w=n-j+1,h=m-i+1
    const replacement=w*h>1000000&&w>1&&h>1
    if(!replacement&&w>1&&h>1){
      const table=new Uint16Array(w*h)
      for(let p=m-1;p>=i;p--)for(let q=n-1;q>=j;q--){
        const k=(p-offset)*w+q-offset
        table[k]=x[p]===y[q]?table[k+w+1]+1:Math.max(table[k+w],table[k+1])
      }
      while(i<m&&j<n){
        const k=(i-offset)*w+j-offset
        if(x[i]===y[j])same()
        else if(table[k+w]>=table[k+1])remove()
        else insert()
      }
    }
    while(i<m)remove()
    while(j<n)insert()
    while(i<x.length)same()
    return {rows,plus,minus,replacement}
  }

  function notice(msg='',error=false){
    const target=$('workspaceStatus')
    target.textContent=msg
    target.classList.toggle('error',error)
    if(error)target.scrollIntoView({block:'nearest'})
  }
  function request(s,action,data={}){
    if(!visible(s)||s.locked)return
    if(['prepare','apply','discard'].includes(action)&&(busy||!currentTask(s))){
      notice(busy?'请等待当前操作完成。':'任务状态已变化，请关闭后重新查看。',true);return
    }
    const request='ws-'+(++serial)
    s.pending={request,action,data}
    if(['prepare','apply','discard'].includes(action)){
      s.locked=true
      $('workspaceBody').inert=true
      $('workspaceButtons').inert=true
      $('modal').querySelector('h2 button').disabled=true
      notice(action==='prepare'?'正在核对文件…':action==='discard'?'正在放弃本次变更…':'正在核对版本并备份文件…')
    }
    send('workspace',{request,action,path:s.cwd,...data,...(s.ai?{taskId:s.ai.id,rev:s.ai.rev}:{})})
  }
  function frame(s,body,actions='',hint=''){
    s.pending=null
    $('workspaceBody').innerHTML=body
    $('workspaceButtons').innerHTML=actions
    $('workspaceHeader').innerHTML='<span title="'+esc(s.cwd)+'">'+icon('folder')+'<b>'+esc(base(s.cwd))+'</b></span>'+
      (s.page==='files'||s.page==='history'?'<div class="workspace-tabs">'+['files','history'].map(k=>
        btn(k,k==='files'?'文件':'备份记录',k,'','aria-pressed="'+(s.page===k)+'"')).join('')+'</div>':
        '<small>'+esc(s.page==='edit'||s.page==='preview'?'未写入项目':'核对操作')+'</small>')
    notice(hint)
  }
  function loadFiles(s,dir='',message=''){
    s.page='files';s.editor=null;s.file=null;s.dir=dir;s.preview=null;s.rows=[]
    const up=dir?btn('up','上一级','up'):''
    frame(s,'<div class="workspace-grid"><div class="workspace-list"><div class="workspace-path">'+up+
      '<span title="'+esc(dir)+'">'+esc(dir||'项目根目录')+'</span>'+btn('refresh','', 'redo','iconButton','aria-label="刷新目录" title="刷新目录"')+'</div>'+
      '<label class="workspace-search">'+icon('search')+'<input id="workspaceSearch" type="search" placeholder="筛选当前目录" aria-label="筛选当前目录" autocomplete="off"></label>'+
      '<div class="workspace-items" id="workspaceFiles">正在读取目录…</div></div>'+
      '<div id="workspaceViewer" class="workspace-view">'+empty('选择文件查看内容','编辑、重命名或删除前可以预览变更。')+'</div></div>',
      btn('create','新建文件','plus','primary'),message||'只显示可管理的普通文件。')
    $('workspaceSearch').oninput=()=>files(s)
    request(s,'list',{dir})
  }
  function files(s){
    const query=$('workspaceSearch').value.toLowerCase()
    const target=$('workspaceFiles'),top=target.scrollTop
    const content=s.rows.map(({name,dir},i)=>name.toLowerCase().includes(query)?
      row('file',i,name,dir?'folder':'files',s.focus===pathOf(s.dir,name)):'').join('')
    target.innerHTML=(content||'<p>'+(query?'未找到匹配项':'此目录没有可管理的文件')+'</p>')+
      (s.truncated?'<p>条目较多，仅列出部分内容。</p>':'')
    target.scrollTop=top
  }
  function showFile(s,file){
    const viewer=$('workspaceViewer')
    s.file=file
    const editable=isText(file)
    viewer.innerHTML='<div class="workspace-top"><div><b>'+esc(file.rel)+'</b><small>'+size(file.size)+(editable?' · UTF-8':'')+'</small></div>'+
      (editable?btn('edit','编辑','pen','mild'):'')+btn('rename','重命名')+btn('delete','移到备份','trash','workspace-danger')+'</div>'+
      (editable?'<pre class="workspace-text"></pre>':empty('仅显示文件信息','无法安全展示文本。可执行重命名或移到备份。'))
    if(editable)viewer.querySelector('pre').textContent=file.text||'（空文件）'
    viewer.scrollTop=0
    notice('操作只在本机进行，应用前先备份。')
  }
  function history(s){
    s.page='history';s.preview=null;s.file=null;s.editor=null;s.records=[]
    frame(s,'<div class="workspace-grid"><div class="workspace-list"><div class="workspace-path"><span>备份记录</span>'+btn('history','','redo','iconButton','aria-label="刷新备份"')+'</div>'+
      '<div class="workspace-items" id="workspaceHistory">正在读取…</div></div>'+
      '<div class="workspace-view" id="workspaceViewer"></div></div>','','撤销前会核对每份文件，已发生变化时停止恢复。')
    request(s,'history')
  }
  function showRecord(s,i){
    const target=$('workspaceHistory'),top=target.scrollTop
    target.innerHTML=s.records.map((r,j)=>btn('record','<span>'+esc(r.label)+'<small>'+esc(date(r.at))+' · '+r.count+' 项'+(r.undone?' · 已撤销':'')+'</small></span>','','workspace-row'+(i===j?' current':''),'data-row="'+j+'"')).join('')||'<p>暂无备份</p>'
    target.scrollTop=top
    s.record=s.records[i]
    const r=s.record
    $('workspaceViewer').innerHTML=!r?empty('还没有备份记录','首次应用变更时会在本机生成备份。','history'):
      '<div class="workspace-top"><div><b>'+esc(r.label)+'</b><small>'+esc(date(r.at))+' · '+r.count+' 项变更</small></div>'+
      (r.undone?'<small>已撤销</small>':btn('undo','预览撤销','history','mild'))+'</div><div class="workspace-scroll">'+
      r.files.map(name=>'<div class="workspace-entry">'+icon('files')+esc(name)+'</div>').join('')+'</div>'
  }
  function edit(s,op,existing=null){
    s.page='edit';s.preview=null
    const f=s.file,creating=op==='create',renaming=op==='rename'
    const title=creating?'新建文件':renaming?'重命名文件':'编辑文件'
    const initial=creating?(s.dir?s.dir+'/':''):f.rel
    const text=op==='edit'?normalized(f.text):''
    s.editor=existing||{op,rel:initial,text,initial,original:text}
    frame(s,'<div class="workspace-form"><label for="workspaceName">'+title+'　<span>'+esc(renaming?f.rel:'相对于项目根目录')+'</span></label>'+
      '<input class="r-input" id="workspaceName" autocomplete="off" spellcheck="false" placeholder="例如 reports/result.md" '+(op==='edit'?'readonly':'')+'>'+
      (renaming?'<p>输入新的相对路径。不会覆盖已有文件。</p>':'<textarea id="workspaceText" aria-label="文件内容" autocomplete="off" spellcheck="false" placeholder="输入文本内容…"></textarea>')+'</div>',
      btn('cancelEdit','取消')+btn('prepare','预览变更','review','primary'),
      creating?'UTF-8 文本最多 1 MiB。可用 / 新建子目录，不覆盖同名文件。':renaming?'新旧路径作为一次变更处理。':'UTF-8 文本最多 1 MiB。保存时核对原文件版本。')
    const name=$('workspaceName'),area=$('workspaceText')
    name.value=s.editor.rel
    if(area)area.value=s.editor.text
    const focus=op==='edit'?area:name
    focus.focus()
    if(renaming)focus.select()
    else if(creating)focus.setSelectionRange(name.value.length,name.value.length)
  }
  function syncEditor(s){
    if(s.page!=='edit')return
    s.editor.rel=$('workspaceName').value
    if($('workspaceText'))s.editor.text=$('workspaceText').value
  }
  function prepare(s){
    syncEditor(s)
    const {op,rel,text,original}=s.editor
    if(!rel.trim()||rel.endsWith('/')||rel!==rel.trim())return notice('请填写文件相对路径，首尾不要留空。',true)
    if(op==='edit'&&text===original||op==='rename'&&rel===s.file.rel)return notice('还没有修改。',true)
    if(op!=='rename'&&new TextEncoder().encode(text).length>1048576)return notice('文本超过 1 MiB。请缩短后重试。',true)
    const data=op==='create'?{op,rel,text}:{op,rel:s.file.rel,hash:s.file.hash,...(op==='edit'?{text}:{to:rel})}
    request(s,'prepare',data)
  }
  function preview(s,plan){
    if(!plan?.id||!Array.isArray(plan.rows)||plan.rows.some(r=>!r||!Object.hasOwn(label,r.kind)||typeof r.rel!=='string')||
      new Set(plan.rows.map(r=>r.rel)).size!==plan.rows.length){
      notice('无法核对变更清单，请关闭后重新打开。',true)
      return
    }
    s.page='preview';s.preview=plan
    if(!s.chosen){
      s.chosen=new Set(s.ai?[]:plan.rows.map(r=>r.rel))
      s.viewed=new Set()
      s.unavailable=new Set()
    }
    const count=plan.rows.length
    frame(s,'<div class="workspace-grid"><div class="workspace-list"><div class="workspace-path"><span>变更文件 · '+count+'</span></div>'+
      '<div class="workspace-items" id="workspaceChanges">'+plan.rows.map((r,i)=>
        '<div class="workspace-change">'+(s.ai?'<input type="checkbox" data-ws-index="'+i+'" aria-label="选择 '+esc(r.rel)+'" '+(s.chosen.has(r.rel)?'checked':'')+'>':'')+
        btn('diff','<span>'+esc(r.rel)+'</span><small class="workspace-'+r.kind+'">'+label[r.kind]+'</small>','','workspace-row','data-row="'+i+'" title="'+esc(r.rel)+'"')+'</div>').join('')+'</div></div>'+
      '<div class="workspace-view" id="workspaceViewer"></div></div>',
      (s.ai?btn('discard','放弃全部','','workspace-danger'):btn('back',s.editor?'返回编辑':'返回'))+
      btn('confirm',s.ai?'应用已选':'继续确认','tick','primary'))
    s.diffIndex=Math.min(s.diffIndex||0,count-1)
    summary(s)
    if(count)requestDiff(s,s.diffIndex)
    else $('workspaceViewer').innerHTML=empty('没有待应用的文件','可直接关闭。')
  }
  function summary(s){
    const n=s.chosen.size
    const target=s.panel.querySelector('[data-workspace="confirm"]')
    target.disabled=!n||!!s.diffFailed||[...s.chosen].some(rel=>s.unavailable.has(rel))
    if(s.ai)target.textContent='应用已选（'+n+'）'
  }
  function requestDiff(s,index){
    s.diffIndex=index
    const r=s.preview.rows[index]
    notice((s.ai?'仅勾选要应用的文件，未选变更将丢弃':s.preview.label)+(s.preview.skipped?' · 未包含 '+s.preview.skipped+' 项':''))
    s.panel.querySelectorAll('[data-workspace="diff"]').forEach((b,i)=>b.classList.toggle('current',i===index))
    $('workspaceViewer').innerHTML=empty('正在核对变更…',r.rel,'review')
    s.diffFailed=true;summary(s)
    request(s,'diff',{id:s.preview.id,rel:r.rel})
  }
  function renderDiff(s,m){
    const {before,after}=m,viewer=$('workspaceViewer'),r=s.preview.rows[s.diffIndex]
    const matches=(value,n)=>value===null?n===null:value&&Number.isSafeInteger(value.size)&&value.size===n
    if(!matches(before,r.beforeSize)||!matches(after,r.afterSize)){
      s.unavailable.add(r.rel)
      viewer.innerHTML=empty('预览与文件清单不符','请关闭后重新核对。','alert')
      return
    }
    s.unavailable.delete(r.rel)
    s.viewed.add(r.rel)
    s.diffFailed=false;summary(s)
    const lines=file=>{
      if(!isText(file))return ''
      const ending=file.text.endsWith('\n')||file.text.endsWith('\r')
      const style=file.text.includes('\r\n')?'CRLF':file.text.includes('\n')?'LF':file.text.includes('\r')?'CR':'单行'
      return style+(ending?' · 有尾换行':' · 无尾换行')
    }
    const original=lines(before),updated=lines(after)
    const sizes=size(before?.size)+' → '+size(after?.size)+
      (original&&updated&&original!==updated?'　'+original+' → '+updated:'')
    viewer.innerHTML='<div class="workspace-top"><div><b>'+esc(r.rel)+'</b><small>'+esc(sizes)+'</small></div><span id="workspaceStats"></span></div>'
    const binary=(before&&!isText(before))||(after&&!isText(after))
    const a=before?.text||'',b=after?.text||''
    const diff=binary?null:compare(a,b)
    if(!diff||(!diff.plus&&!diff.minus)){
      const hint=binary?'无法逐行预览此文件，请核对大小与文件摘要。':!diff?
        '总行数超过 60,000 行，请在本机核对详细内容。':!before||!after?'这是一份空文件。':'没有可见的行差异，请核对换行与编码。'
      viewer.insertAdjacentHTML('beforeend','<div class="workspace-scroll"><p>'+hint+'</p>'+
        [before,after].map((file,i)=>'<div class="workspace-fingerprint"><strong>'+(i?'变更后':'变更前')+'</strong>　'+size(file?.size)+'<code>'+esc(file?.hash||'—')+'</code></div>').join('')+'</div>')
      return
    }
    const {rows,plus,minus,replacement}=diff
    $('workspaceStats').innerHTML='<b>+'+plus+'</b><b>−'+minus+'</b>'
    viewer.insertAdjacentHTML('beforeend','<div id="workspaceLines" tabindex="0"></div><div class="workspace-pages" id="workspacePages"></div>')
    let page=Math.floor(rows.findIndex(line=>line[2]!==' ')/160)
    const last=Math.floor((rows.length-1)/160)
    function draw(){
      const lines=$('workspaceLines')
      lines.innerHTML=rows.slice(page*160,page*160+160).map(([left,right,sign,line])=>
        '<div class="workspace-line '+(sign==='+'?'added':sign==='−'?'removed':'')+'"><span>'+left+'</span><span>'+right+'</span><b>'+sign+'</b><code>'+esc(line)+'</code></div>').join('')
      lines.scrollTop=0
      $('workspacePages').innerHTML='<span>'+(replacement?'大段替换 · ':'')+'左侧为原行号，右侧为新行号</span>'+
        (last?spacer+btn('prevLines','上一页','','subtle',opt(!page))+'<span>'+(page+1)+' / '+(last+1)+'</span>'+btn('nextLines','下一页','','subtle',opt(page===last)):'')
    }
    $('workspacePages').onclick=e=>{
      const k=e.target.closest('button')?.dataset.workspace
      if(k==='nextLines'||k==='prevLines'){page+=k==='nextLines'?1:-1;draw()}
    }
    draw()
    const first=$('workspaceLines').querySelector('.added,.removed')
    if(first)$('workspaceLines').scrollTop=Math.max(0,first.offsetTop-$('workspaceLines').offsetTop-68)
  }
  function confirm(s,discard=false){
    if(!discard&&!s.chosen.size)return
    const selected=s.preview.rows.filter(r=>discard||s.chosen.has(r.rel))
    const omitted=s.preview.rows.length-selected.length
    const deleting=selected.filter(r=>r.kind==='delete').length
    const unseen=selected.filter(r=>!s.viewed.has(r.rel)).length
    const destructive=discard||deleting>0
    s.page='confirm'
    const title=discard?'放弃全部变更？':s.op==='undo'?'撤销这次变更？':'确认应用 '+selected.length+' 项变更？'
    const hint=discard?'所有待审文件将被丢弃，项目文件保持原样。':
      '将先核对文件版本，再备份原件并写入。'+(deleting?'其中 '+deleting+' 项会删除原路径的文件。':'')+
      (omitted?'未勾选的 '+omitted+' 项将丢弃。':'')+
      (unseen?'有 '+unseen+' 项还没有打开预览。':'')+(s.ai?'应用后将自动进行只读验收。':'')
    frame(s,'<div class="workspace-confirm"><h3>'+title+'</h3><p class="workspace-root">'+esc(s.cwd)+'</p><p>'+esc(hint)+'</p><div class="workspace-scroll">'+
      selected.map(r=>'<div class="workspace-entry"><b class="workspace-'+r.kind+'">'+label[r.kind]+'</b><span>'+esc(r.rel)+'</span></div>').join('')+
      '</div></div>',btn('backPreview','返回预览')+btn(discard?'discardAll':'apply',discard?'确认放弃':s.op==='undo'?'确认撤销':'确认应用','',destructive?'red':'primary'))
  }
  function back(s){
    if(s.editor)return edit(s,s.editor.op,s.editor)
    if(s.op==='undo')return history(s)
    loadFiles(s,s.dir)
  }
  function dispose(s){
    s.controller.abort()
    s.panel.onchange=null
    s.panel.replaceChildren()
    if(active===s)active=null
  }
  function finish(s){
    if(active!==s)return
    $('modal').close()
    dialogAction=null
    dispose(s)
  }
  function leave(s,exit){
    if(s.locked)return
    syncEditor(s)
    const e=s.editor
    if(!e||e.rel===e.initial&&e.text===e.original)return exit()
    const previous=s.page
    s.page='abandon'
    frame(s,'<div class="workspace-confirm"><h3>放弃未保存的编辑？</h3><p>关闭后草稿不会保留在本机。</p></div>',btn('recover','继续编辑','','primary')+btn('abandon','放弃编辑','','red'))
    s.returnTo=()=>previous==='preview'||previous==='confirm'?preview(s,s.preview):edit(s,e.op,e)
    s.exit=exit
  }
  function process(s,k,index){
    if(s.locked||!visible(s))return
    switch(k){
      case 'files':return loadFiles(s,s.dir)
      case 'history':return history(s)
      case 'create':return edit(s,'create')
      case 'edit':case 'rename':return edit(s,k)
      case 'refresh':return loadFiles(s,s.dir)
      case 'up':return loadFiles(s,parent(s.dir))
      case 'file':{
        const item=s.rows[index],rel=pathOf(s.dir,item.name)
        if(item.dir)return loadFiles(s,rel)
        s.focus=rel;s.file=null;files(s)
        $('workspaceViewer').innerHTML=empty('正在读取…',rel)
        return request(s,'read',{rel})
      }
      case 'record':return showRecord(s,index)
      case 'undo':return request(s,'prepare',{op:k,backupId:s.record.id})
      case 'delete':return request(s,'prepare',{op:k,rel:s.file.rel,hash:s.file.hash})
      case 'cancelEdit':return leave(s,()=>loadFiles(s,s.dir))
      case 'prepare':return prepare(s)
      case 'back':return back(s)
      case 'diff':return requestDiff(s,index)
      case 'confirm':return confirm(s)
      case 'discard':return confirm(s,true)
      case 'backPreview':return preview(s,s.preview)
      case 'apply':return request(s,'apply',{id:s.preview.id,selected:[...s.chosen],confirmed:true})
      case 'discardAll':return request(s,'discard',{id:s.preview.id,confirmed:true})
      case 'abandon':return s.exit()
      case 'recover':return s.returnTo()
    }
  }
  function receive(m){
    if(!['workspace','error'].includes(m.type)||!/^ws-\d+$/.test(m.request))return false
    const s=active
    if(!s||!visible(s)||s.pending?.request!==m.request)return true
    const {action,data}=s.pending
    s.pending=null;s.locked=false
    $('workspaceBody').inert=false
    $('workspaceButtons').inert=false
    $('modal').querySelector('h2 button').disabled=false
    if(m.type==='error'){
      if(action==='list')$('workspaceFiles').textContent='未读取目录'
      if(action==='read'||action==='diff')$('workspaceViewer').innerHTML=empty('无法查看文件','请重新读取并核对。','alert')
      if(action==='diff')s.unavailable.add(data.rel)
      if(action==='history')$('workspaceHistory').textContent='无法读取备份'
      if(action==='apply'||action==='discard'){
        s.panel.querySelector('[data-workspace="'+(action==='apply'?'apply':'discardAll')+'"]').disabled=true
      }
      notice(m.message||'操作未完成，请重新检查。',true)
      return true
    }
    if(action==='list'){s.rows=m.rows;s.truncated=m.truncated;files(s)}
    if(action==='read'&&m.file?.rel===data.rel)showFile(s,m.file)
    if(action==='prepare'){
      s.chosen=null;s.op=data.op;s.diffIndex=0
      preview(s,m.preview)
    }
    if(action==='diff')renderDiff(s,m)
    if(action==='history'){s.records=m.history;showRecord(s,0)}
    if(action==='apply'||action==='discard'){
      const message=m.message||'操作已完成。'
      if(s.ai){finish(s);toast(message)}
      else{loadFiles(s,s.dir,message);s.focus=null}
    }
    return true
  }
  function open(cwd,t=null){
    if(!cwd)return toast('请先选择项目。')
    if(busy)return toast('请等待本轮操作结束。')
    if(t&&(t.state!=='preview'||!t.preview))return toast('当前没有待审变更。')
    if(active)dispose(active)
    const s={cwd,ai:t,dir:'',locked:false,controller:new AbortController()}
    modal(t?'任务变更预览':'工作区文件','<div id="workspacePanel"><div id="workspaceHeader"></div><div id="workspaceBody"></div>'+
      '<div id="workspaceFooter"><span id="workspaceStatus" role="status"></span><div id="workspaceButtons"></div></div></div>',null,'关闭')
    active=s;s.panel=$('workspacePanel')
    const dialog=$('modal'),options={signal:s.controller.signal}
    const close=()=>s.page==='abandon'?s.returnTo():leave(s,()=>finish(s))
    dialog.addEventListener('cancel',e=>{if(visible(s)){e.preventDefault();close()}},options)
    // The shared dialog may have reopened before a previous close is dispatched.
    // Keep this session's listeners until its own panel is no longer visible.
    dialog.addEventListener('close',()=>{if(!visible(s))dispose(s)},options)
    dialog.addEventListener('click',e=>{
      const b=e.target.closest('button')
      if(!b||!visible(s))return
      if(b.dataset.action==='dismiss'){e.stopPropagation();close();return}
      if(e.detail>1&&['apply','discardAll','abandon'].includes(b.dataset.workspace))return
      if(b.dataset.workspace)process(s,b.dataset.workspace,Number(b.dataset.row))
    },options)
    s.panel.onchange=e=>{
      if(!e.target.matches('input[data-ws-index]')||s.locked)return
      const r=s.preview.rows[Number(e.target.dataset.wsIndex)]
      if(e.target.checked)s.chosen.add(r.rel);else s.chosen.delete(r.rel)
      summary(s)
    }
    if(t)preview(s,t.preview);else loadFiles(s)
  }
  return {open,receive,compare}
})()
