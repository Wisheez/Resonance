'use strict'
// Real page, SQLite and room scheduler. No provider request or native file picker.
const {chromium}=require('playwright')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const assert=require('node:assert/strict')
const edge=require('./edge.cjs')()
;(async()=>{
  const {Workspace}=await import('../workflow.mjs')
  const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'res-team-'))
  const a=path.join(root,'资料对比'),b=path.join(root,'研究设计')
  for(const dir of [a,b])fs.mkdirSync(dir)
  const answers={
    claude:'建议把**独立验证**单列出来。先按井或剖面分组，再决定哪些数据用于建模，避免同一位置的样品同时出现在训练和测试中。',
    codex:'先做一张**样品覆盖表**。按井、层位和岩相列出独立样品数，空白格保留为缺测，再比较各组的分布。',
    agy:'我会先核对**沉积相和地层对比**。只有不同井中的地层区间确实可比，才能解释指标差异。'
  }
  const browser=await chromium.launch({headless:true,executablePath:edge})
  let ws
  try{
    const p=await browser.newPage({viewport:{width:1460,height:890},colorScheme:'dark',locale:'zh-CN'})
    const errors=[],calls=[],requests=[],messages=[]
    let selection=a,clients={codex:'installed',agy:'installed',claude:'installed'}
    p.setDefaultTimeout(6800)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    const pages=path.resolve('public')
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.pathname==='/favicon.ico')return r.fulfill({status:204})
      const f=path.resolve(pages,decodeURIComponent(u.pathname.slice(1)))
      if(u.origin!=='https://duo.local'||!f.startsWith(pages+path.sep)||!fs.existsSync(f)){
        errors.push('Unexpected resource '+u.pathname);return r.abort()
      }
      return r.fulfill({path:f})
    })
    await p.addInitScript(()=>{
      window.chrome||={}
      window.chrome.webview={addEventListener:(_,fn)=>window.pushMessage=m=>fn({data:m}),postMessage:m=>{void window.forward(m)}}
    })
    let pipe=Promise.resolve()
    const push=m=>{
      const v=structuredClone(m);messages.push(v)
      pipe=pipe.then(()=>p.evaluate(x=>window.pushMessage(x),v))
      return pipe
    }
    ws=new Workspace(path.join(root,'history.sqlite'),push,{
      detect:details=>{
        for(const k of Object.keys(clients))details[k]={path:'C:\\Tools\\'+k+'.exe',code:clients[k]?'':'ENOENT'}
        return clients
      },
      inspectRepo:async()=>({git:false}),
      runAgent:async args=>{
        calls.push(args.agent)
        args.onEvent({kind:'usage',usage:{input:100,output:60}})
        return answers[args.agent]
      }
    })
    await p.exposeFunction('forward',async m=>{
      requests.push(m)
      if(m.type==='update.status')return
      if(m.type==='pickFolder')return push({type:'folder',path:selection,draft:''})
      if(m.type==='pickClient')return push({type:'clientPicker',message:''})
      if(m.type==='catalog')return push({type:'catalog',models:{claude:['sonnet']},request:m.request})
      await ws.handle(m)
    })
    const el=id=>p.locator('#'+id)
    const click=k=>p.locator('[data-action="'+k+'"]:visible').first().click()
    const current=()=>messages.findLast(m=>m.type==='task').task
    const screen=async name=>{
      await pipe;await p.mouse.move(2,2);await p.waitForTimeout(180)
      const issues=await p.evaluate(()=>[...document.querySelectorAll('body,#home,#roomMembers,#roomStart,#monitors,.person,#teamEditor,.client-top,.r-actions,#room-ops,#context,#dock,.r-foot,#thread,#tools')].filter(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+4).map(n=>n.id||n.className))
      assert.deepEqual(issues,[])
      if(process.env.RESONANCE_SHOTS){fs.mkdirSync('.qa',{recursive:true});await p.screenshot({path:'.qa/team-'+name+'.png',animations:'disabled',caret:'hide'})}
    }
    const set=async ids=>{
      await click('r-members')
      for(const client of ['codex','agy','claude'])await el('member-'+client).setChecked(ids.includes(client))
      await click('accept')
    }
    await p.goto('https://duo.local/index.html')
    await p.waitForSelector('#roomGoal')
    await click('r-pick');await p.waitForSelector('#roomFolder.selected')
    await click('r-members')
    assert.ok(await el('member-agy').isChecked())
    assert.ok(!await el('member-claude').isChecked())
    await el('member-agy').uncheck();await el('member-codex').uncheck()
    assert.ok(await p.locator('button[data-action=accept]').isDisabled())
    await el('member-codex').check();await el('member-claude').check()
    await screen('selector')
    await p.locator('[data-toggle-cli=claude]').click()
    await p.locator('[data-select-cli=claude]').click()
    await p.waitForFunction(()=>!!document.getElementById('clientPath-claude')?.textContent.includes('claude.exe'))
    assert.deepEqual(requests.find(m=>m.type==='pickClient'),{type:'pickClient',client:'claude'})
    await click('accept')
    assert.equal(calls.length,0)
    await click('r-models')
    assert.equal(await el('agyModel').count(),0)
    await el('fetchModels').click()
    await p.waitForSelector('#claudeModel-history option[value=sonnet]',{state:'attached'})
    assert.deepEqual(requests.find(m=>m.type==='catalog').members,['codex','claude'])
    await click('accept')
    await screen('pair')
    selection=b;await click('r-pick');await p.waitForSelector('#roomFolder:has-text("研究设计")')
    assert.ok((await el('roomMembers').innerText()).includes('Antigravity'))
    selection=a;await click('r-pick');await p.waitForSelector('#roomFolder:has-text("资料对比")')
    assert.ok(!(await el('roomMembers').innerText()).includes('Antigravity'))
    await set(['agy','claude','codex'])
    await screen('home')
    await el('roomGoal').fill('不同井的样品数量差异很大，比较岩相之前最应该检查什么？')
    await click('r-create')
    await p.waitForSelector('#roomText:enabled')
    await screen('thread')
    assert.equal(calls.length,3)
    assert.equal(current().state,'listening')
    assert.equal(await p.locator('#rTarget option').count(),4)
    await p.setViewportSize({width:850,height:620})
    await screen('thread-small')
    await el('roomText').fill('保留这条未发送的草稿')
    await el('rTarget').selectOption('agy')
    await set(['claude'])
    await p.waitForFunction(()=>document.querySelectorAll('#rTarget option').length===1)
    assert.equal(await el('roomText').inputValue(),'保留这条未发送的草稿')
    assert.equal(await el('rTarget').inputValue(),'both')
    assert.equal(calls.length,3)
    await click('r-summary')
    assert.equal(await el('askWhom').inputValue(),'claude')
    assert.equal(await p.locator('#askWhom option').count(),1)
    await click('dismiss')
    await click('r-send')
    assert.match(await el('modal').innerText(),/重新确认接收人/)
    await click('dismiss')
    assert.equal(calls.length,3)
    await click('r-send')
    await click('accept')
    await p.waitForFunction(()=>document.querySelectorAll('.r-ai').length===4)
    await p.waitForSelector('#roomText:enabled')
    assert.deepEqual(calls.slice(3),['claude'])
    await click('r-more');await click('r-stats')
    for(const s of ['Antigravity','Claude Code','Codex'])assert.ok((await el('modal').innerText()).includes(s))
    await click('accept')
    await pipe;await p.reload();await p.waitForSelector('#roomText:enabled')
    assert.equal(await p.locator('#rTarget option').count(),1)
    await click('r-new')
    await p.emulateMedia({colorScheme:'light'})
    await set(['codex','claude'])
    await screen('small')
    clients={claude:'installed',codex:'installed',agy:''}
    await click('new');await el('taskAdvisor').selectOption('claude')
    await el('goal').fill('提出一个只读核对方案')
    await click('pick');await p.waitForSelector('#picker.selected')
    await click('create');await p.waitForSelector('button[data-action=execute]')
    assert.deepEqual(calls.slice(-2),['claude','codex'])
    await click('execute');assert.match(await el('modal').innerText(),/Claude Code/)
    await click('dismiss')
    assert.equal(calls.length,6)
    assert.deepEqual(errors,[])
    assert.deepEqual(messages.filter(m=>m.type==='error'),[])
    console.log('PASS · roster UI, per-project choices, explicit CLI picker, targeted summary, old names and drafts, Claude task proposal, no unapproved execution')
  } catch(e){
    if(process.env.RESONANCE_SHOTS)await browser.contexts()[0].pages()[0].screenshot({path:'.qa/team-error.png'})
    throw e
  }finally{
    await browser.close()
    ws?.close()
    const actual=fs.realpathSync.native(root)
    if(path.dirname(actual)===fs.realpathSync.native(os.tmpdir())&&/^res-team-[\w-]+$/.test(path.basename(actual)))fs.rmSync(actual,{recursive:true})
  }
})().catch(e=>{console.error(e);process.exitCode=1})
