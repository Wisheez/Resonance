'use strict'
// The browser is scoped to one modal. Changing projects invalidates all pending messages.
const Library=(()=>{
  let active=null,serial=0
  const join=(parent,name)=>parent?parent+'/'+name:name
  const base=s=>s.split(/[\\/]/).at(-1)
  const visible=s=>s&&active===s&&$('modal').open&&$('libBox')===s.box
  const status=(s,text='')=>{s.box.querySelector('#libHint').textContent=text}
  function request(s,action,data={}){
    const token='library-'+(++serial)
    s.pending.set(token,{action,...data})
    send('library',{request:token,path:s.cwd,action,...data})
    return token
  }
  function inspectFolder(s,rel){
    if(s.directories.has(rel))return
    s.directories.set(rel,{limit:120})
    request(s,'list',{rel})
  }
  function reload(s){
    s.pending.clear()
    status(s)
    s.opened=new Set(['']);s.directories.clear()
    s.focus=''
    $('libGit').textContent='正在检查本地 Git 状态…'
    $('libPreview').innerHTML=idle()
    inspectFolder(s,'')
    request(s,'git')
    tree(s)
    summary(s)
  }
  const idle=()=>'<div class="lib-intro">'+icon('book')+'<strong>选择文件查看预览</strong><span>仅按需读取，预览不会调用模型。</span></div>'
  const htmlItem=(label,rel,symbol='')=>'<button type="button" class="lib-row" data-lib-rel="'+esc(rel)+'" title="'+esc(rel)+'">'+(symbol?icon(symbol):'')+'<span>'+esc(label)+'</span></button>'
  function tree(s){
    const q=$('libFilter').value.trim().toLowerCase()
    const list=$('libList'),top=list.scrollTop
    function contents(parent){
      const data=s.directories.get(parent)
      if(!data)return ''
      if(data.error)return '<div class="lib-muted">'+esc(data.error)+'</div>'
      if(!data.rows)return '<div class="lib-muted">正在读取文件名…</div>'
      let html='',n=0
      for(const {name,dir} of data.rows){
        const rel=join(parent,name)
        const opened=s.opened.has(rel)
        const child=dir&&opened?contents(rel):''
        if(q&&!rel.toLowerCase().includes(q)&&!child)continue
        if(++n>data.limit){
          html+='<button class="lib-more" data-lib-page="'+esc(parent)+'">显示更多</button>'
          break
        }
        if(dir){
          html+='<div class="lib-dir" data-opened="'+!!(opened||child)+'">'+
            '<button type="button" class="lib-row" data-lib-folder="'+esc(rel)+'" aria-expanded="'+!!(opened||child)+'" title="'+esc(rel)+'">'+
            icon('chevron')+icon('folder')+'<span>'+esc(name)+'</span></button>'+
            (child?'<div class="lib-nest">'+child+'</div>':'')+'</div>'
        }else{
          const check=s.attach?'<input type="checkbox" data-lib-check="'+esc(rel)+'" aria-label="选择 '+esc(rel)+'" '+(s.selected.has(rel)?'checked ':'')+(s.sending?'disabled':'')+'>':''
          html+='<div class="lib-file'+(rel===s.focus?' selected':'')+'">'+check+htmlItem(name,rel,'files')+'</div>'
        }
      }
      if(data.truncated)html+='<div class="lib-muted">目录过大，仅显示前 2,500 份支持的资料，最多检查 8,000 项。</div>'
      if(!html&&!q)html='<div class="lib-muted">此目录没有可用资料</div>'
      return html
    }
    list.innerHTML=contents('')||'<div class="lib-muted">已展开目录中未找到匹配项</div>'
    list.scrollTop=top
  }
  function gitLabel(repo){
    if(!repo?.git)return repo?.dirty<0?'无法读取仓库信息':'本地文件夹'
    const labels=[repo.remote||'本地仓库',repo.branch,repo.head||'暂无提交',repo.dirty<0?'变更未知':repo.dirty?repo.dirty+' 个改动路径':'工作区干净']
    if(!repo.upstream)labels.push('无可用上游')
    else labels.push('本地记录 '+repo.upstream,repo.ahead==null?'差异未知':'领先 '+repo.ahead+' · 落后 '+repo.behind)
    return labels.filter(Boolean).join('  ·  ')
  }
  function summary(s){
    if(!s.attach)return
    const b=$('libAttach')
    b.textContent=s.sending?'正在核对…':'添加到草稿'+(s.selected.size?'（'+s.selected.size+'）':'')
    b.disabled=s.sending||!s.selected.size
    $('libSelected').innerHTML=[...s.selected].map(r=>'<button type="button" title="'+esc(r)+'" data-lib-remove="'+esc(r)+'" '+(s.sending?'disabled':'')+'><span>'+esc(base(r))+'</span>'+icon('close')+'</button>').join('')
  }
  function choose(s,rel,checked){
    if(s.sending)return
    status(s)
    if(checked&&s.selected.size>=8)status(s,'每条发言最多选择 8 份资料。')
    else if(checked)s.selected.add(rel)
    else s.selected.delete(rel)
    summary(s);tree(s)
  }
  function preview(s,rel){
    s.focus=rel
    tree(s)
    $('libPreview').innerHTML='<div class="lib-muted">读取预览…</div>'
    s.current=request(s,'preview',{rel})
  }
  function info(file){
    const size=file.size<1024?file.size+' B':file.size<1024**2?(file.size/1024).toFixed(1)+' KB':(file.size/1024**2).toFixed(1)+' MB'
    const source=/\.pdf$/i.test(file.name)?'PDF 仅摘录前两页的可提取文本':/\.xlsx$/i.test(file.name)?'Excel 仅摘录第一张工作表':'文字摘录'
    if(file.excerpt)return size+' · '+source+'，最多 1,600 字'
    if(file.image)return size+' · '+file.image.width+' × '+file.image.height
    return size+' · 仅文件信息'
  }
  async function draw(canvas,image){
    let bitmap
    try{
      const bytes=Uint8Array.from(atob(image.base64),c=>c.charCodeAt(0))
      bitmap=await createImageBitmap(new Blob([bytes],{type:image.mime}))
      if(!canvas.isConnected)return
      const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height))
      canvas.width=Math.max(1,Math.floor(bitmap.width*scale))
      canvas.height=Math.max(1,Math.floor(bitmap.height*scale))
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height)
    }catch{
      if(canvas.isConnected)canvas.replaceWith(document.createTextNode('图片无法预览。'))
    }finally{bitmap?.close()}
  }
  function showFile(s,file){
    const pane=$('libPreview')
    pane.innerHTML='<div class="lib-path">'+esc(s.focus)+'</div><div class="lib-meta">'+esc(info(file))+'</div>'+
      (file.image?'<canvas aria-label="图片预览"></canvas>':file.excerpt?'<pre>'+esc(file.excerpt)+'</pre>':
        '<div class="lib-muted">暂无可用预览。可预览常见文本、部分 PDF、DOCX、XLSX 及小于等于 4 MB 的常规 PNG、JPEG 和 WebP 图片。扫描件和大文件可能只显示文件信息。</div>')
    pane.scrollTop=0
      if(file.excerpt&&typeof Research!=='undefined'){
        const add=document.createElement('button')
        add.className='mild';add.type='button';add.id='libNote'
        add.textContent='摘录到项目记忆…'
        const origin=s.focus
        add.onclick=()=>{if(visible(s)&&!s.sending)Research.extract(s.cwd,origin,file.excerpt)}
        pane.insertBefore(add,pane.querySelector('pre'))
      }
    if(file.image)void draw(pane.querySelector('canvas'),file.image)
  }
  function receive(m){
    if(!['library','error'].includes(m.type)||typeof m.request!=='string'||!m.request.startsWith('library-'))return false
    const s=active
    if(!visible(s)||!s.pending.has(m.request))return true
    const item=s.pending.get(m.request)
    s.pending.delete(m.request)
    const error=m.type==='error'?(m.message||'读取失败'):''
    if(item.action==='git')$('libGit').textContent=error||gitLabel(m.repo)
    if(item.action==='list'){
      const dir=s.directories.get(item.rel)
      if(dir){Object.assign(dir,{error,rows:m.rows,truncated:m.truncated});tree(s)}
    }
    if(item.action==='preview'&&m.request===s.current){
      if(error)$('libPreview').textContent=error
      else showFile(s,m.file)
    }
    if(item.action==='attach'){
      s.sending=false
      summary(s);tree(s)
      if(error)status(s,error)
      else{
        try{
          const result=s.attach(m.paths)
          if(result===false||typeof result==='string'&&result)status(s,result||'草稿已切换，或附件总数超过 8 份。')
          else{
            $('modal').close()
            toast('已加入草稿，请核对后再发送。')
          }
        }catch{status(s,'无法添加，请重新打开当前项目的资料。')}
      }
    }
    return true
  }
  function open(cwd,onAttach=null){
    if(!cwd)return toast('请先关联项目文件夹。')
    const s={cwd,attach:typeof onAttach==='function'?onAttach:null,pending:new Map(),directories:new Map(),selected:new Set()}
    active=s
    modal('项目资料','<div id="libBox">'+
      '<div class="lib-top"><strong title="'+esc(cwd)+'">'+icon('folder')+'<span>'+esc(base(cwd))+'</span></strong>'+
      '<button class="subtle" type="button" id="libRefresh">'+icon('redo')+'刷新</button></div>'+
      '<div id="libGit" role="status"></div><div class="lib-note">仅查看本地状态，未从远程拉取。'+
      (s.attach?'发送后所选成员可访问原文件，请先核对内容。':'仅列出支持的资料和普通目录。')+'</div>'+
      '<div class="lib-grid"><div class="lib-left"><label class="lib-search">'+icon('search')+'<input id="libFilter" type="search" maxlength="120" placeholder="筛选已展开目录" aria-label="筛选已展开目录"></label>'+
      '<div id="libList" aria-label="项目文件"></div></div><div id="libPreview" tabindex="0"></div></div>'+
      (s.attach?'<div id="libSelected"></div>':'')+'<div id="libHint" role="status"></div></div>',null,'关闭')
    s.box=$('libBox')
    const dialog=$('modal')
    dialog.addEventListener('close',()=>{if(!dialog.open&&active===s)active=null},{once:true})
    if(s.attach){
      const footer=dialog.querySelector('footer')
      footer.querySelector('button').className='subtle'
      const btn=document.createElement('button')
      btn.id='libAttach';btn.className='primary';btn.type='button'
      footer.append(btn)
      btn.addEventListener('click',()=>{
        if(!visible(s)||!s.selected.size||s.sending)return
        s.sending=true;status(s);summary(s);tree(s)
        request(s,'attach',{rels:[...s.selected]})
      })
    }
    $('libFilter').addEventListener('input',()=>tree(s))
    s.box.addEventListener('change',e=>{
      if(e.target.matches('[data-lib-check]'))choose(s,e.target.dataset.libCheck,e.target.checked)
    })
    s.box.addEventListener('click',e=>{
      const b=e.target.closest('button')
      if(!b||!visible(s)||s.sending)return
      const d=b.dataset
      if(b.id==='libRefresh')return reload(s)
      if(d.libRel)return preview(s,d.libRel)
      if(d.libRemove)return choose(s,d.libRemove,false)
      if(d.libPage!==undefined){s.directories.get(d.libPage).limit+=120;tree(s)}
      if(d.libFolder){
        if(s.opened.has(d.libFolder))s.opened.delete(d.libFolder)
        else{s.opened.add(d.libFolder);inspectFolder(s,d.libFolder)}
        tree(s)
      }
    })
    reload(s)
    $('libFilter').focus()
  }
  return {open,receive,gitLabel}
})()
