'use strict'
// Same local page and event bridge as production, with synthetic, offline jobs.
// No filesystem, CLI or account operations are performed by the mock host.
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs')
const {chromium}=require('playwright')
const executablePath=require('./edge.cjs')()
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
const cwd='D:\\示例\\样品复核'
const agents=['agy','codex','claude']
const labels={agy:'Antigravity',codex:'Codex',claude:'Claude Code'}
const goal='生成样品编号清单和一份缺失项报告。'
const assigned=['检查重复样品并生成对照清单。','汇总编号、采样位置与缺失值。','逐项列出资料来源和待核对项。']
const jobs=agents.map((agent,i)=>({agent,text:assigned[i],reviewer:agents[(i+1)%3],status:'queued',skipped:0,files:0}))
const base={id:'parallel-ui',flowVersion:5,rev:1,title:'样品编号一致性复核',cwd,goal,state:'parallelPlan',round:1,updated:Date.now(),
  repo:{git:false},parallel:{jobs,planner:'agy',useMemory:false},entries:[{who:'me',title:'任务目标',round:1,at:Date.now(),kind:'user',text:goal}]}
const file=(rel,text)=>({rel,size:Buffer.byteLength(text),text,hash:'e5'.repeat(32)})
const original='编号,样品\n1,样品甲\n2,样品乙\n'
const a='编号,样品\n1,样品甲\n2,样品乙\n3,样品丙\n'
const b='编号,样品\n1,样品甲\n2,乙样\n'
const rel='资料/编号.csv'
const variant=(jobId,rel,after,before=null)=>({jobId,rel,kind:after===null?'delete':before===null?'create':'edit',beforeSize:before===null?null:Buffer.byteLength(before),afterSize:after===null?null:Buffer.byteLength(after)})
const changed={rel,related:[],options:[variant('agy',rel,a,original),variant('codex',rel,b,original)]}
const conflict={rel:'新报告.md',related:[],options:[variant('codex','新报告.md','新报告'),variant('claude','新报告.md','替代稿')]}
;(async()=>{
  const browser=await chromium.launch({headless:true,executablePath,args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  try{
    const p=await browser.newPage({locale:'zh-CN',colorScheme:'light',viewport:{width:1340,height:880},serviceWorkers:'block'})
    const errors=[]
    p.setDefaultTimeout(7500)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.route('**/*',r=>{
      const u=new URL(r.request().url()),f=path.resolve(pages,decodeURIComponent(u.pathname.slice(1)))
      if(u.origin==='https://duo.local'&&u.pathname==='/favicon.ico')return r.fulfill({status:204})
      if(u.origin!=='https://duo.local'||!f.startsWith(pages+path.sep)||!fs.statSync(f,{throwIfNoEntry:false})?.isFile()){
        errors.push('Blocked '+u.pathname);return r.abort()
      }
      return r.fulfill({path:f})
    })
    await p.addInitScript(()=>{
      window.sent=[]
      window.chrome||={}
      window.chrome.webview={postMessage:m=>window.sent.push(m),addEventListener:(_,receive)=>window.incoming=data=>receive({data})}
    })
    const send=m=>p.evaluate(m=>window.incoming(m),m)
    const last=k=>p.evaluate(k=>window.sent.filter(m=>m.type===k).at(-1),k)
    const actions=async()=>p.evaluate(()=>window.sent.filter(m=>m.type==='parallel'))
    const action=(name,agent)=>p.locator('button[data-action="'+name+'"]'+(agent?'[data-agent="'+agent+'"]':'')+':visible').first().click()
    const lastAction=async key=>{
      const m=await last('parallel')
      assert.equal(m.action,key)
      assert.match(m.request,/^parallel-\d+$/)
      return m
    }
    const task=(t,busy=false)=>send({type:'task',task:t,select:true,busy:busy?t.id:null})
    const el=id=>p.locator('#'+id)
    const ok=p.locator('#modal footer [data-action=accept]')
    const cancel=p.locator('#modal footer [data-action=dismiss]')
    const shape=async label=>{
      await p.mouse.move(1,1)
      await p.evaluate(()=>document.fonts.ready)
      const overflow=await p.evaluate(()=>[...document.querySelectorAll('body,#home,#welcome,#taskTeamControls,#thread,#tools,#context,#chat,#dock,.parallel-controls,#parallelBoard,.parallel-job,.parallel-line,#modal[open],#modal[open] .dialogBody,#parallelForm,.parallel-assignment,#parallelMerge,.parallel-grid,#parallelVariants,#parallelPick')].filter(e=>{
        const b=e.getBoundingClientRect()
        return e.clientWidth&&(e.scrollWidth>e.clientWidth+3||b.left< -1||b.right>innerWidth+1)
      }).map(e=>e.id||e.className))
      if(process.env.RESONANCE_SHOTS){
        fs.mkdirSync('.qa',{recursive:true})
        await p.screenshot({path:'.qa/parallel-'+label+'.png',animations:'disabled',caret:'hide'})
      }
      assert.deepEqual(overflow,[],label)
    }

    await p.goto('https://duo.local/index.html')
    await send({type:'init',tasks:[],clients:{agy:true,codex:true,claude:true},busy:null})
    await action('new')
    await el('goal').fill(goal)
    await action('pick')
    await send({type:'folder',path:cwd,draft:''})
    await send({type:'project',request:(await last('inspect')).request,cwd,repo:{git:false}})
    await shape('entry')
    await p.setViewportSize({width:850,height:620})
    await shape('entry-small')
    await action('parallel-new')
    assert.equal(await el('parallelGoal').inputValue(),goal)
    assert.ok(await ok.isDisabled())
    for(const [i,id] of agents.entries()){
      const member=p.locator('[name=parallelMember][value="'+id+'"]')
      await member.check()
      await p.fill('[data-p-text="'+id+'"]',assigned[i])
      assert.equal(await p.locator('[data-p-review="'+id+'"] option[value="'+id+'"]').count(),0)
    }
    assert.ok(await ok.isEnabled())
    await shape('manual-small')
    // At the smallest desktop size, choices and the sharing scope must
    // remain visible together, without scrolling past an enabled footer.
    assert.ok(await p.evaluate(()=>{
      const body=document.querySelector('#modal .dialogBody').getBoundingClientRect()
      return [...document.querySelectorAll('[data-p-text],[data-p-review],#parallelMemory,#parallelInfo')].every(el=>{
        const r=el.getBoundingClientRect()
        return r.height>0&&r.top>=body.top-1&&r.bottom<=body.bottom+1
      })
    }),'Worker assignments or memory disclosure clipped at 850 × 620')
    await p.setViewportSize({width:1340,height:880})
    await shape('manual')
    await cancel.click()
    assert.equal((await actions()).length,0)
    assert.equal(await el('goal').inputValue(),goal)

    // An external folder choice may finish while the parallel form is open.
    // Neither that modal nor the next project should reuse the first audience.
    const other='D:\\示例\\另一个项目'
    async function projectSwitch(path){
      await send({type:'folder',path,draft:''})
      await send({type:'project',request:(await last('inspect')).request,cwd:path,repo:{git:false}})
      assert.equal(await el('picker').getAttribute('title'),path)
    }
    await action('parallel-new')
    await p.click('[data-p-mode=auto]')
    await el('parallelMemory').check()
    await projectSwitch(other)
    if(await ok.isVisible())await ok.click()
    assert.equal((await actions()).length,0)
    await action('parallel-new')
    assert.equal(await el('parallelGoal').inputValue(),'')
    assert.ok(!await el('parallelMemory').isChecked())
    await cancel.click()
    await projectSwitch(cwd)
    await action('parallel-new')
    assert.equal(await el('parallelGoal').inputValue(),goal)
    await p.click('[data-p-mode=auto]')
    await p.uncheck('[name=parallelMember][value=claude]')
    await p.uncheck('[name=parallelMember][value=agy]')
    assert.ok(await ok.isDisabled())
    await p.check('[name=parallelMember][value=agy]')
    assert.equal(await p.locator('[data-p-review=codex]').inputValue(),'agy')
    await p.check('[name=parallelMember][value=claude]')
    await el('parallelPlanner').selectOption('claude')
    assert.ok(!(await el('parallelMemory').isChecked()))
    await shape('auto')
    await ok.click()
    const create=await lastAction('create')
    assert.deepEqual([create.planner,create.auto,create.path,create.goal,create.useMemory],['claude',true,cwd,goal,false])
    assert.ok(!create.confirmed)
    assert.ok(create.jobs.every(j=>j.text===''&&j.agent!==j.reviewer))
    await task({...base,state:'splitting'},true)
    assert.equal(await p.locator('[data-action=parallel-approve]').count(),0)
    await task(base)
    await action('parallel-approve')
    await p.fill('[data-p-text="codex"]','补充缺口清单。')
    await cancel.click()
    assert.equal((await actions()).length,1)
    await action('parallel-approve')
    await p.fill('[data-p-text="codex"]','补充缺口清单。')
    await ok.click()
    const approve=await lastAction('approve')
    assert.equal(approve.jobs.find(j=>j.agent==='codex').text,'补充缺口清单。')
    assert.equal(approve.confirmed,true)
    assert.equal(approve.id,base.id)

    const done=jobs.map((job,i)=>({...job,status:'done',files:2,answer:'成员 '+labels[job.agent]+' 完成 '+(i+1)+' 组材料的核对。'}))
    const run={...base,state:'parallelRun',rev:3,parallel:{...base.parallel,jobs:[done[0],
      {...jobs[1],progress:'正在整理测点与样品的编号关系…',status:'running'},
      {...jobs[2],progress:'正在核对资料来源…',status:'running'}]}}
    await task(run,true)
    assert.equal(await p.locator('[data-p-job]').count(),3)
    await shape('run')
    await action('parallel-stop','codex')
    await task({...run,rev:4},true)
    await ok.click()
    const stop=await lastAction('stop')
    assert.equal(stop.agent,'codex')
    assert.ok(stop.rev===undefined)
    await p.locator('#dock [data-action=parallel-stop]').click()
    await ok.click()
    assert.equal((await lastAction('stop')).agent,undefined)
    const partial={...base,state:'parallelResults',rev:8,parallel:{...base.parallel,jobs:[done[0],
      {...jobs[1],status:'stopped'},{...jobs[2],status:'failed',error:'中断 <img src=x onerror=alert(1)>'}
    ]}}
    await task(partial)
    assert.equal(await p.locator('#parallelBoard img[src=x]').count(),0)
    assert.equal(await p.locator('[data-action=parallel-merge]').count(),0)
    await action('parallel-retry','codex')
    await el('parallelRetry').fill('仅核对缺失编号')
    await ok.click()
    const retry=await lastAction('retry')
    assert.equal(retry.text,'仅核对缺失编号')
    assert.equal(retry.agent,'codex')
    assert.ok(retry.confirmed)
    await action('parallel-skip','claude')
    await ok.click()
    assert.equal((await lastAction('skip')).agent,'claude')
    await p.setViewportSize({width:850,height:620})
    await p.emulateMedia({colorScheme:'dark'})
    await task(run,true)
    await shape('small')
    await task({...base,rev:10,parallel:{...base.parallel,invalid:true}})
    assert.equal(await p.locator('[data-action=parallel-approve]').count(),0)
    await action('parallel-replan')
    await ok.click()
    assert.ok((await lastAction('replan')).confirmed)

    const result={...base,state:'parallelResults',rev:11,parallel:{...base.parallel,jobs:done,
      summary:{rows:[{rel:'索引.md',kind:'create',jobIds:['claude']}],conflicts:[changed,conflict]}}}
    const showDiff=async(rel,before,after,request)=>send({type:'parallel',action:'diff',request:request||(await lastAction('diff')).request,
      before:before===null?null:file(rel,before),after:after===null?null:file(rel,after)})
    await task(result)
    await action('parallel-merge')
    assert.ok(await ok.isDisabled())
    const stale=(await lastAction('diff')).request
    await p.click('[data-p-variant="codex"]')
    await showDiff(rel,original,b)
    await showDiff(rel,original,a,stale)
    assert.match(await el('parallelDiff').innerText(),/乙样/)
    assert.doesNotMatch(await el('parallelDiff').innerText(),/样品丙/)
    await shape('conflict-small')
    await p.click('[data-p-choice="codex"]')
    assert.ok(await ok.isDisabled())
    await showDiff(conflict.rel,null,'新报告')
    await p.click('[data-p-choice="skip"]')
    assert.ok(!await ok.isDisabled())
    await ok.click()
    const merge=await lastAction('merge')
    assert.equal(merge.confirmed,true)
    assert.deepEqual(merge.choices,{[rel]:'codex',[conflict.rel]:null})
    assert.ok(!merge.reviewText&&!merge.finishEmpty)
    assert.equal((await last('workspace')),undefined)

    const linked=(name,other,id)=>({rel:name,related:[other],options:[variant(id,name,'A')]})
    const related={...result,rev:12,parallel:{...result.parallel,summary:{rows:[],conflicts:[
      linked('note.txt','note.txt/a.txt','codex'),linked('note.txt/a.txt','note.txt','agy')
    ]}}}
    await task(related)
    await action('parallel-merge')
    await showDiff('note.txt',null,'A')
    await p.click('[data-p-choice="codex"]')
    await showDiff('note.txt/a.txt',null,'A')
    assert.ok(await p.locator('[data-p-choice="agy"]').isDisabled())
    await p.click('[data-p-choice="skip"]')
    const beforeStale=(await actions()).length
    await task({...related,rev:13})
    await ok.click()
    assert.equal((await actions()).length,beforeStale)
    await p.setViewportSize({width:1360,height:850})
    await task(result)
    await action('parallel-merge')
    await showDiff(rel,original,a)
    await shape('conflict')
    await cancel.click()

    for(const textOnly of [false,true]){
      const chosenJobs=[...done.slice(0,2),{...done[2],files:textOnly?0:1}]
      await task({...result,rev:20+Number(textOnly),parallel:{...result.parallel,jobs:chosenJobs,summary:{rows:[],conflicts:[changed]}}})
      await action('parallel-merge')
      await showDiff(rel,original,a)
      await p.click('[data-p-choice="skip"]')
      assert.equal(await ok.innerText(),textOnly?'开始文字验收':'结束任务')
      assert.match(await el('parallelNotice').innerText(),textOnly?/调用 Antigravity 进行只读交叉验收/:/不会调用模型/)
      await ok.click()
      const op=await lastAction('merge')
      assert.equal(op.reviewText,textOnly?true:undefined)
      assert.equal(op.finishEmpty,textOnly?undefined:true)
      assert.deepEqual(op.choices,{[rel]:null})
    }

    const prose={...result,rev:22,parallel:{...result.parallel,jobs:done.map(j=>({...j,files:0})),summary:{rows:[],conflicts:[]}}}
    await task(prose)
    await action('parallel-merge')
    assert.match(await el('modal').innerText(),/只读交叉验收/)
    for(const name of Object.values(labels))assert.ok((await el('modal').innerText()).includes(name))
    await ok.click()
    assert.deepEqual((await lastAction('merge')).choices,{})
    assert.equal((await lastAction('merge')).reviewText,true)
    await task({...result,rev:23,state:'preview',preview:{id:'demo',rows:[{rel}]}})
    assert.equal(await p.locator('[data-action=workspace-preview]').count(),1)
    assert.equal(await p.locator('[data-action=parallel-merge]').count(),0)
    await task({...prose,state:'reviewed',rev:24})
    await action('parallel-replan')
    await ok.click()
    assert.equal((await lastAction('replan')).rev,24)
    await action('parallel-finish')
    await ok.click()
    assert.equal((await lastAction('finish')).id,base.id)
    assert.deepEqual(errors,[])
    console.log('PASS · parallel assignments, approved dispatch, scoped pause, stale actions, retry and skip, version comparison, path dependencies, two themes')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
