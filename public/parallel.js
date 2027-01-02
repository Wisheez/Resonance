'use strict'
// Parallel tasks share ordinary task history. The host owns job state, copied
// projects and candidate bytes. This view only submits explicit decisions.
const Parallel=(()=>{
  const cli=['agy','codex','claude']
  const status={queued:'待执行',running:'执行中',done:'已完成',failed:'未完成',stopped:'已停止',skipped:'已跳过'}
  const kinds={create:'新增',edit:'修改',delete:'删除'}
  const label=id=>cli.includes(id)?names[id]:'未知成员'
  const pending=j=>['failed','stopped'].includes(j.status)
  const same=t=>task?.id===t.id&&task.rev===t.rev
  const stale=()=>toast('任务或项目已变化，请重新核对。')
  const accept=()=>$('modal').querySelector('footer [data-action=accept]')
  const action=(key,title,style='subtle',agent='')=>'<button type="button" class="'+style+'" data-action="parallel-'+key+'"'+
    (agent?' data-agent="'+esc(agent)+'"':'')+'>'+esc(title)+'</button>'
  const heading=t=>'<div class="parallel-context" title="'+esc(t.cwd)+'">'+icon('folder')+'<span>'+esc(t.cwd)+'</span></div>'
  let serial=0,diffSession=null
  function post(key,t,data={}){
    const request='parallel-'+(++serial)
    send('parallel',{action:key,request,...(t?{id:t.id,...(key==='stop'?{}:{rev:t.rev})}:{}),...data})
    return request
  }
  function submit(t,action,data={}){
    if(!same(t)||busy||offline)return stale()
    post(action,t,{...data,confirmed:true})
  }
  function field(id,value,limit,placeholder){
    return '<textarea id="'+id+'" rows="2" maxlength="'+limit+'" placeholder="'+esc(placeholder)+'">'+esc(value)+'</textarea>'
  }
  function options(ids,value){
    return ids.map(w=>'<option value="'+w+'"'+(value===w?' selected':'')+'>'+esc(label(w))+(clients[w]?'':' · 未检测')+'</option>').join('')
  }

  // Planning creates a proposal. Only the later approval can start writers.
  function form(t=null){
    if(busy||offline||pendingProject)return toast('请先等当前操作完成。')
    if(!t&&(task||Room.visible()))return stale()
    const cwd=t?.cwd||project?.cwd
    if(!cwd)return toast('请先在「新建任务」中选择项目文件夹。')
    const initial=t?.parallel?.jobs||[]
    const selected=t?initial.map(j=>j.agent):cli.filter(id=>clients[id])
    const planner=selected.includes(t?.parallel?.planner)?t.parallel.planner:selected[0]
    let auto=false
    const rows=cli.map(id=>{
      const original=initial.find(row=>row.agent===id)
      const others=cli.filter(other=>other!==id)
      const reviewer=original?.reviewer||others.find(other=>selected.includes(other))||others[0]
      return '<div class="parallel-assignment" data-worker="'+id+'"><label class="parallel-worker">'+
        '<input type="checkbox" name="parallelMember" value="'+id+'" '+(selected.includes(id)?'checked':'')+'>'+ava(id)+esc(label(id))+'</label>'+
        '<textarea data-p-text="'+id+'" aria-label="'+esc(label(id))+' 的子任务" rows="2" maxlength="2400" '+
        'placeholder="填写具体任务、预期文件与验收标准">'+esc(original?.text||'')+'</textarea>'+
        '<label class="parallel-reviewer"><select data-p-review="'+id+'" aria-label="'+esc(label(id))+' 的验收者">'+options(others,reviewer)+'</select></label></div>'
    }).join('')
    const body='<div id="parallelForm">'+heading({cwd})+
      (t?'<p class="parallel-goal">'+esc(t.goal)+'</p>':
      '<label class="parallel-field">总目标'+field('parallelGoal',$('goal').value,4500,'描述要完成的工作和限制条件')+'</label>'+
      '<div class="parallel-switch"><button type="button" data-p-mode="manual">手动拆分</button>'+
      '<button type="button" data-p-mode="auto">AI 建议分工</button>'+
      '<label id="parallelPlannerRow">规划者<select id="parallelPlanner">'+options(cli,planner)+'</select></label></div>')+
      '<div class="parallel-title">分配子任务 <span id="parallelCount"></span></div>'+
      '<div class="parallel-columns" aria-hidden="true"><span>执行者</span><span id="parallelTextLabel">子任务与预期成果</span><span>独立验收者</span></div>'+rows+
      (!t?'<label class="r-check parallel-share"><input type="checkbox" id="parallelMemory">向参与成员提供本项目已启用的共享记忆</label>':t.parallel.useMemory?'<p class="parallel-note">本次启用了项目共享记忆。</p>':'')+
      '<p class="parallel-note" id="parallelInfo"></p><p role="status" id="parallelIssue"></p></div>'
    modal(t?'确认并行分工':'新建并行任务',body,()=>{
      if(problem())return toast(problem())
      if(t)return submit(t,'approve',{jobs:jobs()})
      if(task||Room.visible()||project?.cwd!==cwd||pendingProject||busy||offline)return stale()
      const list=jobs()
      post('create',null,{path:cwd,goal:$('parallelGoal').value.trim(),jobs:list,
        planner:auto?$('parallelPlanner').value:list[0].agent,auto,useMemory:$('parallelMemory').checked})
    },t?'批准副本执行':'创建分工草案')
    const root=$('parallelForm')
    const assignments=[...root.querySelectorAll('.parallel-assignment')]
    function jobs(){
      return assignments.filter(el=>el.querySelector('input').checked).map(el=>({
        agent:el.dataset.worker,text:auto?'':el.querySelector('textarea').value.trim(),reviewer:el.querySelector('select').value
      }))
    }
    function problem(){
      if(!t&&!$('parallelGoal').value.trim())return '请填写总目标。'
      const selected=jobs()
      if(selected.length<2)return '请至少勾选两位执行成员。'
      const group=new Set(selected.flatMap(j=>[j.agent,j.reviewer]))
      if(auto)group.add($('parallelPlanner').value)
      const missing=[...group].filter(id=>!clients[id])
      if(missing.length)return '未检测到 '+missing.map(label).join('、')+'，请更换成员或检查本机客户端。'
      if(!auto&&selected.some(j=>!j.text))return '请为已选成员填写各自的子任务。'
      return ''
    }
    function refresh(){
      if(!t){
        for(const b of root.querySelectorAll('[data-p-mode]'))b.setAttribute('aria-pressed',String(auto===(b.dataset.pMode==='auto')))
        $('parallelTextLabel').textContent=auto?'确认建议后可编辑子任务':'子任务与预期成果'
        $('parallelPlannerRow').hidden=!auto
        accept().textContent=auto?'请求只读建议':'创建分工草案'
      }
      for(const row of assignments){
        const enabled=row.querySelector('input').checked
        row.querySelector('textarea').hidden=!enabled||auto
        row.querySelector('.parallel-reviewer').hidden=!enabled
      }
      $('parallelCount').textContent='已选 '+jobs().length+' / 3'
      $('parallelInfo').textContent=t?'每人只在独立副本中执行。Codex 可运行命令，其他成员仅编辑文件。写回原项目仍需你逐项确认。':
        auto?'只调用规划者拆分任务。收到建议后可编辑分工，确认前不会启动执行者。':
        '创建草案不会调用 AI。每项由另一位成员验收。'
      const issue=problem()
      $('parallelIssue').textContent=issue
      accept().disabled=!!issue
    }
    root.addEventListener('click',e=>{
      const b=e.target.closest('[data-p-mode]')
      if(!b)return
      auto=b.dataset.pMode==='auto';refresh()
    })
    // When an untouched default assignment changes, keep the implied
    // reviewers amongst those selected. Preserve explicit choices.
    const customized=new Set(initial.map(j=>j.agent))
    root.oninput=e=>{
      if(e.target.dataset.pReview)customized.add(e.target.dataset.pReview)
      if(e.target.name==='parallelMember')suggestReviewers()
      refresh()
    }
    function suggestReviewers(){
      const ids=jobs().map(j=>j.agent)
      if(ids.length<2)return
      ids.forEach((id,i)=>{
        const r=root.querySelector('[data-p-review="'+id+'"]')
        if(!customized.has(id))r.value=ids[(i+1)%ids.length]
      })
    }
    root.onchange=refresh
    suggestReviewers()
    refresh()
    root.querySelector('textarea:not([hidden])')?.focus()
  }

  function render(t){
    const plan=t.parallel,jobs=plan.jobs
    const summary=plan.summary||{},conflicts=summary.conflicts?.length||0,rows=summary.rows?.length||0
    const count=jobs.filter(j=>j.status==='done').length
    const running=jobs.filter(j=>j.status==='running').length
    const cards=jobs.map(j=>{
      const id=j.agent,phase=Object.hasOwn(status,j.status)?j.status:'queued'
      const text=phase==='running'?j.progress:pending(j)?j.error:''
      const actions=phase==='running'&&t.state==='parallelRun'?action('stop','停止此项','subtle',id):
        t.state==='parallelResults'&&!plan.invalid&&pending(j)?action('retry','重试','mild',id)+action('skip','跳过','subtle',id):''
      return '<div class="parallel-job" data-p-job="'+esc(id)+'" data-p-state="'+phase+'">'+
        '<div class="parallel-line"><b>'+ava(id)+esc(label(id))+'</b><span class="parallel-phase">'+esc(status[phase])+'</span>'+
        '<span class="parallel-file-count">'+(phase==='done'?Number(j.files||0)+' 个变更':'')+'</span>'+
        '<span class="parallel-actions">'+actions+'</span></div>'+
        '<div class="parallel-description">'+esc(j.text||'等待分配子任务')+'</div>'+
        '<div class="parallel-meta">验收　'+esc(label(j.reviewer))+
        (j.skipped?'　·　副本省略 '+Number(j.skipped)+' 项':'')+'</div>'+
        (text?'<div class="parallel-message">'+esc(text)+'</div>':'')+
        (j.answer?'<details data-index="parallel-'+esc(id)+'"><summary>'+icon('chevron')+'查看公开答复</summary><div class="body">'+format(j.answer)+'</div></details>':'')+
        '</div>'
    }).join('')
    return '<section id="parallelBoard" aria-label="并行任务看板"><div class="parallel-title">并行任务'+
      '<span role="status">'+(running?running+' 项执行中　·　':'')+count+' / '+jobs.length+' 完成</span></div>'+
      '<div class="parallel-goal">'+esc(t.goal)+'</div>'+cards+
      (t.state==='parallelResults'?'<div class="parallel-summary"><b>候选变更</b><span>'+rows+' 个无冲突文件</span>'+
        '<span class="'+(conflicts?'parallel-warn':'')+'">'+conflicts+' 处冲突</span></div>':'')+
      (plan.review?.manual?.length?'<p class="parallel-notice">需你独立核查　'+esc(plan.review.manual.join('、'))+'</p>':'')+
      (plan.error?'<p class="parallel-notice">'+esc(plan.error)+'</p>':'')+'</section>'
  }
  function dock(t){
    const plan=t.parallel
    const footer=(hint,buttons)=>'<div class="controls parallel-controls"><b>'+esc(hint)+'</b><span class="spacer"></span>'+buttons+'</div>'
    if(busy&&busy!==t.id)return footer('另一个任务正在运行',button('live','返回运行中的任务','mild'))
    if(t.state==='splitting')return footer('正在拆分任务',action('stop','停止规划','red'))
    if(t.state==='parallelRun')return footer('正在各自的副本中执行',action('stop','停止全部','red'))
    if(t.state==='parallelPlan')return plan.invalid?
      footer('项目已变化，请刷新后再批准',action('finish','结束任务')+action('replan','刷新方案','primary')):
      footer('先核对每位成员的任务和验收者',action('finish','结束任务')+action('approve','核对并批准','primary'))
    if(t.state==='parallelResults'){
      const jobs=plan.jobs,ready=jobs.some(j=>j.status==='done')&&!jobs.some(pending)
      const next=ready&&!plan.invalid?action('merge',plan.summary?.conflicts?.length?'处理冲突':'汇总结果','primary'):''
      return footer(plan.invalid?'项目已改变':jobs.some(pending)?'请重试或跳过未完成项':ready?'请核对结果':'没有可汇总的结果',
        action('finish','结束任务')+action('replan','重新分工','mild')+next)
    }
    return ''
  }
  function act(a,b,t){
    const key=a.slice('parallel-'.length)
    if(key==='new')return form()
    if(!t?.parallel||!same(t))return stale()
    const id=b.dataset.agent
    const j=id?t.parallel.jobs.find(job=>job.agent===id):null
    if(key==='stop'){
      if(!['splitting','parallelRun'].includes(t.state)||id&&j?.status!=='running')return stale()
      const title=id?'停止 '+label(id)+' 的子任务？':t.state==='splitting'?'停止规划？':'停止全部子任务？'
      modal(title,'<p>'+(id?'其他成员继续执行。':'已完成的答复将保留。')+'停止会中断当前调用。重试将从头开始，不会自动写回项目。</p>',()=>{
        const current=task
        if(current?.id!==t.id||current.state!==t.state||id&&!current.parallel.jobs.some(job=>job.agent===id&&job.status==='running'))return stale()
        post('stop',current,id?{agent:id}:{})
      },'确认停止')
      return
    }
    if(busy||offline)return toast('请先等当前操作结束。')
    if(key==='approve'&&t.state==='parallelPlan'&&!t.parallel.invalid)return form(t)
    if(key==='finish')return modal('结束这项并行任务？','<p>保留公开记录，丢弃未应用的候选变更。不会修改原项目。</p>',()=>submit(t,'finish'),'结束任务')
    if(key==='replan')return modal('重新分工？','<p>这批尚未应用的候选变更会被丢弃。已写回的文件不会撤销。返回分工草案后，可编辑各项任务并重新批准。此操作不会调用模型。</p>',()=>submit(t,'replan'),'重新分工')
    if(t.state!=='parallelResults')return stale()
    if(j&&pending(j)){
      if(key==='retry'){
        modal('重试 '+label(id)+' 的子任务',heading(t)+'<label class="parallel-field">核对或修改子任务'+
          field('parallelRetry',j.text,2400,'子任务')+'</label><p>将从新的工作副本重新开始这一项，其他已完成结果保留。写回时仍需确认。</p>',
          ()=>{const text=$('parallelRetry').value.trim();if(text)submit(t,'retry',{agent:id,text})},'批准重试')
        const input=$('parallelRetry')
        input.oninput=()=>{accept().disabled=!input.value.trim()}
        input.oninput()
        return
      }
      if(key==='skip')return modal('跳过 '+label(id)+' 的子任务？','<p>'+esc(j.text)+'</p><p>汇总不包含此项。其他已完成结果将保留。</p>',()=>submit(t,'skip',{agent:id}),'确认跳过')
    }
    if(key==='merge')return merge(t)
    stale()
  }
  const fileKind=kind=>kinds[kind]||'变更'
  const bytes=f=>f?Number(f.size).toLocaleString()+' B':'无文件'
  const authorList=r=>r.jobIds.map(label).join('、')
  function merge(t){
    const {rows=[],conflicts=[]}=t.parallel.summary||{}
    const ready=t.parallel.jobs.filter(j=>j.status==='done')
    if(!ready.length||t.parallel.jobs.some(pending)||t.parallel.invalid)return stale()
    const textReviewers=[...new Set(ready.filter(j=>j.files===0).map(j=>j.reviewer))]
    const emptyApproval=()=>textReviewers.length?{reviewText:true}:{finishEmpty:true}
    const emptyAction=textReviewers.length?'开始文字验收':'结束任务'
    const emptyHint=textReviewers.length?'没有要写回的文件。确认后会调用 '+textReviewers.map(label).join('、')+' 进行只读交叉验收，仅核对文字成果。':
      '全部文件已跳过。确认后会结束本次任务，不会调用模型或写入文件。'
    const parts=rows.length?'<div class="parallel-rows">'+rows.map(r=>'<div><span>'+esc(fileKind(r.kind))+'</span><b>'+
      esc(r.rel)+'</b><small>'+esc(authorList(r))+'</small></div>').join('')+'</div>':''
    const coauthored=rows.some(r=>r.jobIds.length>1)
    const head='<p class="parallel-note">'+ready.length+' 项子任务已完成。'+
      (rows.length||conflicts.length?'接下来生成逐文件预览，尚未写入原项目。':esc(emptyHint))+
      (coauthored?'相同改动会合并。若验收者均为文件作者，该文件需由你核查。':'')+'</p>'
    if(!conflicts.length){
      return modal('汇总并行成果',heading(t)+head+parts,()=>submit(t,'merge',{choices:{},...(rows.length?{}:emptyApproval())}),rows.length?'生成预览':emptyAction)
    }
    const list=conflicts.map((r,i)=>'<button type="button" data-p-path="'+i+'"><span>'+esc(r.rel)+'</span><small>待选择</small></button>').join('')
    const root='<div id="parallelMerge">'+heading(t)+'<div class="parallel-stats"><b id="parallelChosen"></b>'+
      '<span>'+rows.length+' 个无冲突文件将一并进入预览</span></div><div class="parallel-grid">'+
      '<div id="parallelPaths" aria-label="冲突路径">'+list+'</div><div id="parallelViewer">'+
      '<div id="parallelVariants"></div><div id="parallelDiff" aria-live="polite"></div>'+
      '<div id="parallelPick"></div></div></div><p id="parallelNotice" role="status"></p></div>'
    const choices=new Map()
    const payload=()=>Object.fromEntries(choices)
    const empty=()=>!rows.length&&conflicts.every(r=>choices.get(r.rel)===null)
    const linked=r=>(r.related||[]).find(path=>choices.get(path))
    const valid=()=>conflicts.every(r=>choices.has(r.rel)&&!(choices.get(r.rel)&&linked(r)))
    modal('处理文件冲突',root,()=>{
      if(!same(t)||!valid())return stale()
      diffSession=null
      submit(t,'merge',{choices:payload(),...(empty()?emptyApproval():{})})
    },'生成预览')
    const dialog=$('parallelMerge'),buttons=[...dialog.querySelectorAll('[data-p-path]')]
    let index=0
    function refresh(){
      let total=rows.length
      buttons.forEach((b,i)=>{
        const r=conflicts[i],key=choices.get(r.rel)
        b.setAttribute('aria-pressed',String(index===i))
        const state=b.querySelector('small')
        state.textContent=key?label(key):key===null?'已跳过':'待选择'
        state.classList.toggle('chosen',!!key)
        if(key)total++
      })
      $('parallelChosen').textContent='已处理 '+choices.size+' / '+conflicts.length+' 处冲突'
      accept().disabled=!valid()
      accept().textContent=total||!valid()?'生成预览':emptyAction
      if(empty())$('parallelNotice').textContent=emptyHint
    }
    function inspect(i,agent){
      index=i
      const row=conflicts[i]
      const option=row.options.find(o=>o.jobId===agent)||row.options[0],selected=choices.get(row.rel)
      $('parallelVariants').innerHTML='<strong>'+esc(option.rel)+'</strong><div>'+
        row.options.map(o=>'<button type="button" data-p-variant="'+esc(o.jobId)+'" aria-pressed="'+(o.jobId===option.jobId)+'">'+
          ava(o.jobId)+esc(label(o.jobId))+' · '+esc(fileKind(o.kind))+'</button>').join('')+'</div>'
      const blocked=linked(row)
      const choice=selected===option.jobId
      $('parallelPick').innerHTML='<button type="button" data-p-choice="skip" class="subtle">跳过此文件</button>'+
        '<button type="button" data-p-choice="'+esc(option.jobId)+'" class="mild" disabled>'+
        (choice?'已选用 ':'选择 ')+esc(label(option.jobId))+' 版本</button>'
      const notice=$('parallelNotice')
      notice.textContent=blocked?'路径与已选的「'+blocked+'」冲突。请先跳过其中一个。':
        row.related?.length?'当前路径与「'+row.related.join('、')+'」不能同时应用。':'各版本分别与原文件对比。生成预览后仍需勾选确认才会写回。'
      notice.classList.toggle('parallel-warn',!!blocked)
      $('parallelDiff').textContent='正在读取差异…'
      const s={dialog,t,option,blocked}
      diffSession=s
      s.request=post('diff',t,{agent:option.jobId,rel:option.rel})
      refresh()
    }
    dialog.onclick=e=>{
      const b=e.target.closest('button')
      if(!b||b.disabled)return
      if(!same(t))return stale()
      const {pPath,pVariant,pChoice}=b.dataset
      if(pPath!==undefined){
        const i=Number(pPath)
        return inspect(i,choices.get(conflicts[i].rel))
      }
      if(pVariant)return inspect(index,pVariant)
      if(!pChoice)return
      const path=conflicts[index].rel
      choices.set(path,pChoice==='skip'?null:pChoice)
      const next=conflicts.findIndex(c=>!choices.has(c.rel))
      if(next<0){
        refresh()
        const skip=pChoice==='skip'
        $('parallelNotice').textContent=empty()?emptyHint:skip?'已跳过「'+path+'」。':'已选择 '+label(pChoice)+' 提交的版本。'
        $('parallelNotice').classList.remove('parallel-warn')
        const choose=$('parallelPick').lastElementChild
        choose.textContent=(skip?'选择 ':'已选用 ')+label(choose.dataset.pChoice)+' 版本'
      }else{
        inspect(next)
        buttons[next].focus()
      }
    }
    inspect(0)
  }
  function receive(m){
    if(!/^parallel-\d+$/.test(m.request))return false
    if(m.type!=='error'&&m.type!=='parallel')return false
    const s=diffSession
    if(!s||s.request!==m.request){
      if(m.type==='error'&&!m.action?.includes('diff'))toast(m.message||'操作未完成。')
      return true
    }
    if(!$('modal').open||!s.dialog.isConnected||!same(s.t))return true
    const view=$('parallelDiff'),o=s.option
    const matches=(f,n)=>f===null?n===null:f&&Number.isSafeInteger(f.size)&&f.size===n&&f.rel===o.rel
    if(m.type==='error'||!matches(m.before,o.beforeSize)||!matches(m.after,o.afterSize)){
      view.textContent=m.message||'内容与版本清单不符，请关闭后重新核对。'
      return true
    }
    $('parallelPick').lastElementChild.disabled=!!s.blocked
    view.innerHTML='<div class="parallel-size">原文件 '+esc(bytes(m.before))+'　→　'+esc(label(o.jobId))+' 版本 '+esc(bytes(m.after))+'</div>'
    const text=[m.before,m.after].every(f=>!f||typeof f.text==='string')
    const delta=text?WorkspaceFiles.compare(m.before?.text||'',m.after?.text||''):null
    const unavailable=!delta||!delta.plus&&!delta.minus
    if(unavailable){
      view.insertAdjacentHTML('beforeend','<div class="parallel-changes"><p>无法逐行比较或只有格式差异，请核对大小与摘要。</p>'+
        [m.before,m.after].map(f=>'<code>'+esc(f?.hash||'—')+'</code>').join('')+'</div>')
      return true
    }
    const {rows}=delta
    let page=Math.max(0,Math.floor(rows.findIndex(r=>r[2]!==' ')/140))
    const last=Math.floor((rows.length-1)/140)
    view.insertAdjacentHTML('beforeend','<div class="parallel-changes" tabindex="0"></div><div class="parallel-pager"></div>')
    const pane=view.querySelector('.parallel-changes'),bar=view.querySelector('.parallel-pager')
    function draw(){
      pane.innerHTML=rows.slice(140*page,140*page+140).map(([a,b,sign,line])=>
        '<div class="parallel-diff-row '+(sign==='+'?'plus':sign==='−'?'minus':'')+'"><span>'+esc(a)+'</span><span>'+esc(b)+'</span><b>'+sign+'</b><code>'+esc(line)+'</code></div>').join('')
      pane.scrollTop=0
      bar.innerHTML='<span>+'+delta.plus+'　−'+delta.minus+'</span>'+(last?'<button type="button" class="subtle" data-p-page="-1" '+(!page?'disabled':'')+'>上一页</button>'+
        (page+1)+' / '+(last+1)+'<button type="button" class="subtle" data-p-page="1" '+(page===last?'disabled':'')+'>下一页</button>':'')
    }
    bar.onclick=e=>{
      const b=e.target.closest('[data-p-page]')
      if(b&&!b.disabled){page+=Number(b.dataset.pPage);draw()}
    }
    draw()
    const first=pane.querySelector('.plus,.minus')
    if(first)pane.scrollTop=Math.max(0,first.offsetTop-pane.offsetTop-50)
    return true
  }
  return {act,dock,render,receive}
})()
