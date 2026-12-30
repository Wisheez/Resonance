'use strict'
// A real UI with the local Workspace and mock providers. No credential, network,
// shell command, external service, or project execution is involved.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const executablePath=require('./edge.cjs')()
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
const api=Array.from({length:4},(_,i)=>'api_'+String(i+1).padStart(32,'0'))
const profiles=api.map((id,i)=>({id,name:['实验设计','反例审查','数据质量','资料整理'][i],model:'test-'+i,
  baseUrl:'https://adviser'+i+'.invalid/v1',kind:'openai',hasKey:true}))
const cli=['agy','codex','claude']
const goal='比较图件与样品的编号，指出不同之处。<img src=x>'
;(async()=>{
  const {Workspace}=await import('../workflow.mjs')
  const temp=fs.realpathSync.native(os.tmpdir())
  const root=fs.mkdtempSync(path.join(temp,'task-ui-'))
  const first=path.join(root,'资料甲'),other=path.join(root,'资料乙')
  for(const folder of [first,other])fs.mkdirSync(folder)
  const browser=await chromium.launch({executablePath,headless:true,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  let desk
  const errors=[],calls=[],messages=[]
  try{
    const p=await browser.newPage({locale:'zh-CN',viewport:{width:1300,height:830},serviceWorkers:'block',colorScheme:'light'})
    p.setDefaultTimeout(5500)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin==='https://duo.local'&&u.pathname==='/favicon.ico')return r.fulfill({status:204})
      const f=path.resolve(pages,decodeURIComponent(u.pathname.slice(1)))
      if(u.origin!=='https://duo.local'||!f.startsWith(pages+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
        errors.push('Blocked request '+u.pathname);return r.abort()
      }
      return r.fulfill({path:f})
    })
    await p.addInitScript(()=>{
      window.chrome||={}
      window.chrome.webview={postMessage:m=>void window.toTaskHost(m),addEventListener:(_,fn)=>window.fromHost=m=>fn({data:m})}
    })
    let pick=first,current,pending=Promise.resolve(),failConsult=true,failSecond=true
    const push=m=>{
      if(m.type==='task')current=structuredClone(m.task)
      if(m.type==='error'||m.type==='fatal')errors.push(m.message)
      const data=structuredClone(m)
      pending=pending.then(()=>p.evaluate(value=>window.fromHost(value),data))
    }
    const run=async r=>{
      calls.push({id:r.agent,phase:r.phase,prompt:r.prompt,cwd:r.cwd})
      r.onEvent({kind:'activity',text:'核对内容'})
      if(r.agent===api[1]&&failConsult){failConsult=false;throw Error('模拟第二位顾问中断')}
      if(r.phase==='review'&&r.agent==='codex'&&failSecond){failSecond=false;throw Error('模拟第二位验收者中断')}
      return '已按任务目标整理编号对照建议。'
    }
    desk=new Workspace(':memory:',push,{
      detect:()=>Object.fromEntries(cli.map(id=>[id,'mock'])),
      providers:{list:()=>profiles,get:id=>profiles.find(p=>p.id===id),run,close(){}},
      runAgent:run,inspectRepo:async()=>({git:false}),snapshot:async()=>({}),changes:()=>({summary:'模拟无变动',files:[]})
    })
    await p.exposeFunction('toTaskHost',async m=>{
      messages.push(m)
      if(m.type==='update.status')return
      if(m.type==='pickFolder')return push({type:'folder',path:pick,draft:''})
      await desk.handle(m)
    })
    const act=a=>p.locator('[data-action="'+a+'"]:visible').first().click()
    const el=id=>p.locator('#'+id)
    const consult=i=>p.locator('input[name="taskConsultant"][value="'+api[i]+'"]')
    const review=id=>p.locator('input[name="taskReviewer"][value="'+id+'"]')
    const ok=p.locator('#modal footer [data-action=accept]'),cancel=p.locator('#modal footer [data-action=dismiss]')
    const shot=async name=>{
      await p.mouse.move(0,0)
      await p.evaluate(()=>document.fonts.ready)
      const overflow=await p.evaluate(()=>[...document.querySelectorAll('body,#home,#welcome,#taskTeamControls,#rail,#thread,#context,#chat,#dock,.controls,.road,dialog,.dialogBody,#taskTeamEditor,.task-reviewers,.task-consult-list,.task-consult-row,#taskConsent,#taskConsultGoal')].filter(e=>{
        const rect=e.getBoundingClientRect()
        return e.clientWidth&&(e.scrollWidth>e.clientWidth+4||rect.left< -1||rect.right>innerWidth+1)
      }).map(e=>e.id||e.className))
      if(process.env.RESONANCE_SHOTS){
        fs.mkdirSync('.qa',{recursive:true})
        await p.screenshot({path:path.resolve('.qa','task-team-'+name+'.png'),animations:'disabled',caret:'hide'})
      }
      assert.deepEqual(overflow,[],name)
    }
    const choose=async path=>{
      pick=path
      await act('pick')
      await p.waitForFunction(cwd=>document.getElementById('picker').title===cwd,path)
    }
    const consent=async()=>{
      await el('taskConsultGoal').waitFor()
      assert.equal(await el('taskConsultGoal').textContent(),goal)
      assert.equal(await el('taskConsultGoal').locator('img').count(),0)
      assert.ok(await ok.isDisabled())
      await el('taskConsultConfirm').check()
      assert.ok(await ok.isEnabled())
      await ok.click()
    }
    await p.goto('https://duo.local/index.html')
    await el('roomGoal').waitFor()
    await act('new')
    await choose(first)
    await el('taskAdvisor').selectOption('claude')
    assert.match(await el('taskIntro').innerText(),/Claude Code/)
    await el('taskTeamSetup').click()
    await p.click('[data-task-preset=trio]')
    assert.equal(await el('taskPlanner').inputValue(),'agy')
    assert.equal(await el('taskExecutor').inputValue(),'codex')
    assert.ok(await review('claude').isChecked())
    assert.ok(await review('codex').isDisabled())
    await p.locator('.task-consults summary').click()
    await consult(0).check();await consult(1).check();await consult(2).check()
    assert.ok(await consult(3).isDisabled())
    await shot('roles')
    await ok.click()
    assert.equal(await p.locator('#monitors .person').count(),6)
    await shot('configured')
    await choose(other)
    assert.ok(await el('taskConsultants').isHidden(),'Consultants must not follow the next project')
    await choose(first)
    assert.ok(await el('taskConsultants').isHidden())
    await el('taskTeamSetup').click()
    await el('taskPlanner').selectOption('codex')
    assert.equal(await el('taskExecutor').inputValue(),'agy')
    await el('taskExecutor').selectOption('claude')
    assert.ok(await review('claude').isDisabled())
    await review('codex').uncheck()
    assert.ok(await ok.isDisabled())
    await review('agy').check();await review('codex').check()
    await p.locator('.task-consults summary').click()
    await consult(0).check();await consult(1).check()
    await p.setViewportSize({width:850,height:620})
    await p.emulateMedia({colorScheme:'dark'})
    await shot('editor-small')
    await ok.click()
    assert.match(await el('executorLabel').innerText(),/Claude Code/)
    await el('goal').fill(goal)
    await shot('home-small')
    await act('create')
    assert.equal(calls.length,0)
    const recipientList=await el('taskConsent').innerText()
    assert.ok(recipientList.includes(profiles[0].baseUrl)&&recipientList.includes(profiles[1].baseUrl))
    assert.ok(!recipientList.includes(profiles[2].baseUrl))
    await shot('confirm')
    await cancel.click()
    assert.equal(messages.some(m=>m.type==='create'),false)
    // A user-facing consent is tied to the exact service details that were shown.
    await act('create')
    const clientUpdate=async list=>{
      push({type:'clients',providers:list,clients:{agy:true,codex:true,claude:true,...Object.fromEntries(api.map(id=>[id,true]))}})
      await pending
    }
    await clientUpdate(profiles.map((v,i)=>i? v:{...v,model:'newer-model'}))
    await consent()
    assert.equal(messages.some(m=>m.type==='create'),false)
    await clientUpdate(profiles)
    await el('goal').press('Control+Enter');await consent()
    await p.waitForSelector('[data-action=retry]')
    assert.equal(current.retry,'proposal')
    assert.equal(current.consultIndex,1)
    assert.deepEqual(calls.map(c=>c.id),api.slice(0,2))
    assert.equal(calls.some(c=>c.cwd||c.prompt.includes(first)),false)
    await act('retry')
    assert.ok(!(await el('taskConsent').innerText()).includes(profiles[0].baseUrl))
    assert.ok((await el('taskConsent').innerText()).includes(profiles[1].baseUrl))
    await cancel.click()
    assert.equal(calls.length,2)
    await act('retry');await consent()
    await p.waitForSelector('[data-action=execute]')
    assert.equal(current.state,'planned')
    assert.deepEqual(calls.map(c=>c.id),[api[0],api[1],api[1],'codex','claude'])
    assert.equal(messages.findLast(m=>m.type==='retry').consultationConfirmed,true)
    await act('task-roster')
    assert.match(await el('modal').innerText(),/Claude Code/)
    await ok.click()
    await act('execute')
    assert.match(await el('modal').innerText(),/允许 Claude Code 修改/)
    assert.match(await el('modal').innerText(),/不运行命令/)
    assert.match(await el('modal').innerText(),/Antigravity、Codex/)
    await shot('approval')
    await cancel.click()
    assert.ok(!calls.some(c=>c.phase==='execute'))
    await act('execute');await ok.click()
    await p.waitForSelector('[data-action=retry]')
    assert.equal(current.retry,'review')
    assert.equal(current.reviewIndex,1)
    assert.equal(calls.filter(c=>c.phase==='execute').length,1)
    await act('retry')
    assert.match(await el('modal').innerText(),/Codex/)
    await ok.click()
    await p.waitForSelector('[data-action=review]')
    assert.equal(current.state,'reviewed')
    assert.deepEqual(calls.filter(c=>c.phase==='review').map(c=>c.id),['agy','codex','codex'])
    assert.deepEqual(calls.filter(c=>c.phase==='execute').map(c=>c.id),['claude'])
    await p.setViewportSize({width:1300,height:830})
    await shot('reviewed')
    await act('discuss')
    await p.waitForSelector('[data-action=execute]')
    assert.equal(calls.filter(c=>api.includes(c.id)).length,3)
    await pending
    assert.deepEqual(errors,[])
    console.log('PASS · task presets, project boundaries, 6-member cap, stale consent, opt-in API retry, CLI planning, one writer and multi-review')
  }finally{
    await browser.close();desk?.close()
    const dir=fs.realpathSync.native(root)
    if(path.dirname(dir)===temp&&/^task-ui-[a-z0-9]+$/i.test(path.basename(dir)))fs.rmSync(dir,{recursive:true,force:true})
  }
})().catch(e=>{console.error(e);process.exitCode=1})
