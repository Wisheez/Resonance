'use strict'
// Headless integration with a local in-memory Workspace and simulated anonymous models.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright')
const edgeExecutable=require('./edge.cjs')()
const base=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
const qa=path.resolve('.qa')
fs.mkdirSync(qa,{recursive:true})
for(const k of ['TEMP','TMP','TMPDIR'])process.env[k]=qa

// A dedicated document drives choices independently of installed accounts and
// saved room data. No model invocation or desktop postMessage bridge is present.
async function multiMember(browser,shots){
  const p=await browser.newPage({locale:'zh-CN',colorScheme:'light',viewport:{width:1290,height:830},serviceWorkers:'block'})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
  p.setDefaultTimeout(4000)
  await p.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.origin==='https://duo.local'){
      if(u.pathname==='/favicon.ico')return r.fulfill({status:204})
      if(u.pathname==='/')return r.fulfill({contentType:'text/html; charset=utf-8',body:
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
        ['style','room','modes'].map(s=>'<link rel="stylesheet" href="'+s+'.css">').join('')+
        '<script defer src="modes.js"></script></head><body><div id="modeStatus" hidden></div>'+
        '<div id="dock"><textarea id="roomText" maxlength="4500"></textarea><select id="rTarget"><option value="both">全员</option></select>'+
        '<button data-action="r-continue">继续一轮</button></div><dialog id="modal"></dialog></body></html>'})
      if(/^\/(?:(?:style|room|modes)\.css|modes\.js|(?:agy|codex|claude)\.svg)$/.test(u.pathname))
        return r.fulfill({path:path.join(base,u.pathname.slice(1))})
    }
    errors.push('Blocked '+u.pathname);return r.abort()
  })
  await p.addInitScript(()=>{
    const byId=id=>document.getElementById(id)
    window.$=byId
    window.selected=['agy','codex']
    window.Members={selected:()=>window.selected}
    window.names={agy:'Antigravity',codex:'Codex',claude:'Claude Code'}
    window.ava=id=>'<span class="ava"><img alt="" src="'+id+'.svg"></span>'
    window.esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    window.format=window.esc
    window.task=null;window.busy=null;window.offline=false
    window.Room={currentFolder:()=>'/research'}
    window.toast=s=>{window.lastToast=s}
    window.modal=(label,html,cb)=>{
      const d=byId('modal')
      d.innerHTML='<h2>'+label+'</h2><div class="dialogBody">'+html+'</div><footer><button id="ok" class="primary">完成</button></footer>'
      d.showModal();byId('ok').onclick=()=>{d.close();cb?.()}
    }
    window.setInterval=fn=>{window.tick=fn;return 1}
    window.clearInterval=()=>{window.tick=null}
    window.advance=()=>{for(let i=0;i<10;i++)window.tick?.()}
  })
  await p.goto('https://duo.local/')
  const choose=ids=>p.evaluate(ids=>{window.selected=ids;Modes.open(null,'/research')},ids)
  const set=async(ids,n)=>{
    await choose(ids)
    assert.deepEqual(await p.locator('[id^=role-]').evaluateAll(nodes=>nodes.map(e=>e.id.slice(5))),ids)
    await p.selectOption('#discussionMode','debate')
    await p.selectOption('#modeRounds',String(n))
    assert.ok((await p.locator('#modeAutoHelp').innerText()).includes('最多调用 '+n*ids.length+' 次'))
    for(const id of ids)await p.fill('#role-'+id,'专属视角-'+id)
    await p.click('#ok')
  }
  const A=['agy','codex','claude']
  for(const ids of [A,['agy'],['codex'],['claude'],['claude','agy'],['codex','claude'],['agy','codex']]){
    await set(ids,3)
    const payload=await p.evaluate(()=>Modes.payload('/research',null,'both'))
    assert.deepEqual(payload,{discussionMode:'debate',roles:Object.fromEntries(ids.map(id=>[id,'专属视角-'+id]))})
    await p.evaluate(()=>Modes.cancel())
  }
  await choose(A)
  assert.equal(await p.inputValue('#role-claude'),'专属视角-claude')
  await p.selectOption('#discussionMode','hosted')
  assert.ok(await p.isDisabled('#modeRounds'))
  assert.equal(await p.inputValue('#modeRounds'),'1')
  await p.click('#ok')
  const original=await p.evaluate(()=>Modes.payload('/research',{mode:'room',cwd:'/research',id:'old'},'both'))
  assert.deepEqual(Object.keys(original.roles),['agy','codex'])
  assert.equal(original.discussionMode,'hosted')

  const start=async(ids,target='both')=>p.evaluate(([ids,target])=>{
    window.continued=0
    // The real dock removes its composer until the active turn completes.
    document.getElementById('roomText').id='hiddenComposer'
    document.querySelector('#dock button').onclick=()=>window.continued++
    window.task={mode:'room',id:'one',round:1,rev:3,cwd:'/research',state:'speaking',members:ids,
      entries:[{kind:'user',id:'source',target}],job:{type:'discuss',source:'source'}}
    Modes.payload('/research',null,target)
    Modes.observe(task,null)
  },[ids,target])
  const finish=()=>p.evaluate(()=>{
    const old=task
    document.getElementById('hiddenComposer').id='roomText'
    window.task={...old,state:'listening',rev:4}
    Modes.observe(task,old)
    window.advance()
    return window.continued
  })
  await set(['claude'],2)
  await start(['claude'])
  assert.equal(await finish(),1)
  await set(A,3)
  await start(A,'claude')
  assert.equal(await finish(),0)
  await set(A,2)
  await start(['agy'])
  assert.equal(await finish(),0,'A changed roster must cancel pending turns')
  await set(A,2)
  await start(A)
  await p.click('#modeInsert')
  await p.fill('#modeNote','我来补充新的层位依据。')
  await p.click('#ok')
  assert.equal(await finish(),0)
  assert.equal(await p.inputValue('#roomText'),'我来补充新的层位依据。')
  await p.evaluate(()=>{
    const a=(round,who,text)=>({round,kind:'answer',who,text})
    const c=(who,count)=>({round:3,who,at:1,end:2521,usage:{input:count,output:20}})
    Modes.compare({members:['claude'],entries:[
      a(1,'agy','地质观察'),a(1,'codex','验证方法'),
      a(2,'claude','旧版建议'),a(2,'claude','更新后的建议'),
      a(3,'codex','先把整口井作为独立单元，再按井汇报误差。'),
      a(3,'agy','分层对比岩相和样品覆盖，检查训练井是否包含相似岩性。'),
      {...a(3,'claude','这条已被替换'),superseded:true},
      a(3,'claude','把误差最大的井段单独标在剖面上，查看误差是否集中在层位交界处。')
    ],calls:[c('codex',110),c('agy',132),{round:3,who:'claude',status:'failed'},c('claude',172)]})
  })
  const speakers=()=>p.locator('#compareBody section').evaluateAll(nodes=>nodes.map(n=>n.dataset.speaker))
  assert.deepEqual(await speakers(),['codex','agy','claude'])
  assert.equal(await p.locator('#compareRound').inputValue(),'3')
  const clay=p.locator('[data-speaker=claude]')
  assert.match(await clay.innerText(),/Claude Code/)
  assert.match(await clay.innerText(),/192 tokens（部分）/)
  assert.doesNotMatch(await clay.innerText(),/已被替换/)
  for(const [width,height] of [[1290,830],[850,620]]){
    await p.setViewportSize({width,height})
    await p.locator('#compareBody img').evaluateAll(nodes=>Promise.all(nodes.map(e=>e.decode())))
    assert.ok(await p.locator('#compareBody').evaluate(e=>e.clientWidth>=e.scrollWidth-1))
    if(shots)await p.screenshot({path:path.join(qa,'modes-three-'+width+'.png'),animations:'disabled',caret:'hide'})
  }
  await p.selectOption('#compareRound','2')
  assert.deepEqual(await speakers(),['claude'])
  assert.equal(await p.locator('#compareBody .body').first().innerText(),'更新后的建议')
  assert.match(await p.locator('#compareInfo').innerText(),/未保留/)
  await p.selectOption('#compareRound','1')
  assert.deepEqual(await speakers(),['agy','codex'])
  assert.deepEqual(errors,[])
  await p.close()
}

;(async()=>{
 const {Workspace}=await import('../workflow.mjs')
 const browser=await chromium.launch({headless:true,executablePath:edgeExecutable,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
 let desk
 try {
  const p=await browser.newPage({locale:'zh-CN',colorScheme:'dark',viewport:{width:850,height:620},serviceWorkers:'block'})
  const errors=[],calls=[],shots=!!process.env.RESONANCE_SHOTS
  p.setDefaultTimeout(6000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
  await p.route('**/*',r=>{
    const url=new URL(r.request().url())
    if(url.origin==='https://duo.local'&&url.pathname==='/favicon.ico')return r.fulfill({status:204})
    const f=path.resolve(base,decodeURIComponent(url.pathname.slice(1)))
    if(url.origin!=='https://duo.local'||!f.startsWith(base+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
      errors.push('Blocked '+url.pathname);return r.abort()
    }
    return r.fulfill({path:f})
  })
  await p.addInitScript(()=>{
    window.chrome||={}
    window.chrome.webview={postMessage:m=>{void window.toModesDesk(m)},addEventListener:(_,fn)=>window.fromModesDesk=data=>fn({data})}
    // Synthetic ticks only for deterministic testing of the ten-second countdown.
    const start=window.setInterval.bind(window),stop=window.clearInterval.bind(window)
    const pending=new Set()
    window.setInterval=(fn,n,...a)=>{
      if(n===1000&&fn.name==='tick'&&String(fn).includes('countdown')===false&&String(fn).includes('modeStatus')){
        pending.add(fn);return fn
      }
      return start(fn,n,...a)
    }
    window.clearInterval=id=>{if(!pending.delete(id))stop(id)}
    window.advanceModes=seconds=>{for(let n=0;n<seconds;n++)for(const fn of [...pending])fn()}
  })
  let queue=Promise.resolve(),hold=false,go=()=>{},record
  const push=m=>{
    if(m.type==='task')record=structuredClone(m.task)
    if(m.type==='error'||m.type==='fatal')errors.push(m.message)
    const value=structuredClone(m)
    queue=queue.then(()=>p.evaluate(msg=>window.fromModesDesk(msg),value))
  }
  desk=new Workspace(':memory:',push,{
    detect:()=>({agy:'fake',codex:'fake',claude:'fake'}),inspectRepo:async()=>({git:false}),
    runAgent:async a=>{
      calls.push(a)
      assert.equal(a.phase,'round')
      a.onEvent({kind:'usage',usage:{input:178,output:54}})
      if(hold)await new Promise(r=>{go=r})
      if(a.agent==='claude')return '检查每口井的预测是否优于中位数基线，并报告误差最大的层段。'
      return a.agent==='codex'?'把同一口井的样品放在同一组，并逐井比较留出误差。':'分层查看样品覆盖，先判断不同岩相在每口井中是否都有观测。'
    }
  })
  await p.exposeFunction('toModesDesk',async m=>{
    if(m.type==='update.status')return
    if(m.type==='pickFolder')return push({type:'folder',path:qa,draft:''})
    await desk.handle(m)
  })
  await p.goto('https://duo.local/index.html')
  await p.waitForSelector('#roomGoal')
  const btn=async name=>p.locator('button[data-action="'+name+'"]:visible').first().click()
  const expectCount=async n=>{await p.waitForFunction(n=>document.querySelectorAll('.r-message.r-ai').length===n,n);await p.waitForSelector('#roomText:enabled');assert.equal(calls.length,n)}
  const shot=async name=>{if(shots)await p.screenshot({path:path.join(qa,'modes-'+name+'.png'),animations:'disabled',caret:'hide'})}
  const config=async n=>{
    await btn('r-modes')
    await p.locator('#discussionMode').selectOption('debate')
    await p.locator('#modeRounds').selectOption(String(n))
    await p.locator('#role-codex').fill('方法与验证')
    await p.locator('#role-agy').fill('地质解释')
    await shot('settings')
    await btn('accept')
  }
  await btn('r-pick');await p.waitForSelector('#roomFolder.selected')
  await config(2)
  await p.locator('#roomGoal').fill('如何验证模型跨井预测的可靠性？')
  await btn('r-create')
  await expectCount(2)
  await p.waitForSelector('#modePause')
  await shot('countdown')
  assert.match(calls[0].prompt,/学术辩论/)
  assert.match(calls.find(c=>c.agent==='codex').prompt,/方法与验证/)
  assert.doesNotMatch(calls.find(c=>c.agent==='agy').prompt,/方法与验证/)
  await p.evaluate(()=>window.advanceModes(9))
  assert.equal(calls.length,2)
  await p.evaluate(()=>window.advanceModes(1))
  await expectCount(4)
  await p.evaluate(()=>window.advanceModes(90))
  assert.equal(calls.length,4)
  assert.equal(record.round,2)
  assert.equal(await p.locator('#modeStatus').isHidden(),true)
  await p.setViewportSize({width:1300,height:840})
  await btn('r-compare')
  await p.waitForSelector('#compareBody')
  assert.equal(await p.locator('#compareBody section').count(),2)
  assert.match(await p.locator('#compareBody').innerText(),/232 tokens/)
  await p.locator('#compareRound').selectOption('1')
  await shot('compare')
  await btn('accept')
  await config(3)
  await btn('r-continue')
  await expectCount(6)
  await p.locator('#modePause').click()
  await p.evaluate(()=>window.advanceModes(40))
  assert.equal(calls.length,6)
  await config(3)
  hold=true
  await btn('r-continue')
  await p.waitForSelector('#modeInsert')
  await p.locator('#modeInsert').click()
  await p.locator('#modeNote').fill('先查看不同岩相的样品覆盖。')
  await btn('accept')
  hold=false;go()
  await expectCount(8)
  await p.evaluate(()=>window.advanceModes(45))
  assert.equal(calls.length,8)
  assert.equal(await p.locator('#roomText').inputValue(),'先查看不同岩相的样品覆盖。')
  await queue
  // Exercise the real selector, roster payload, host prompt, UI names and role isolation.
  await btn('r-new');await btn('r-members')
  await p.locator('#member-claude').check()
  await btn('accept');await btn('r-modes')
  await p.locator('#discussionMode').selectOption('debate')
  await p.locator('#modeRounds').selectOption('2')
  await p.locator('#role-claude').fill('论文反例审查')
  await p.locator('#role-codex').fill('数据对照分析')
  await p.locator('#role-agy').fill('岩相差异解释')
  await shot('team-settings')
  await btn('accept')
  await p.locator('#roomGoal').fill('请分别检查三口井的证据如何互相印证。')
  await btn('r-create')
  await p.waitForSelector('#modePause')
  await p.waitForSelector('#roomText:enabled')
  assert.equal(calls.length,11)
  for(const [id,view] of Object.entries({agy:'岩相差异解释',codex:'数据对照分析',claude:'论文反例审查'})){
    const prompt=calls.slice(8).find(c=>c.agent===id).prompt
    assert.ok(prompt.includes(view))
    for(const other of ['岩相差异解释','数据对照分析','论文反例审查'])if(view!==other)assert.ok(!prompt.includes(other))
  }
  await p.evaluate(()=>window.advanceModes(10))
  await p.waitForFunction(()=>document.querySelectorAll('.r-message.r-ai').length===6)
  await p.waitForSelector('#roomText:enabled')
  assert.equal(calls.length,14)
  await btn('r-compare')
  assert.equal(await p.locator('#compareBody section').count(),3)
  assert.match(await p.locator('#compareBody [data-speaker=claude]').innerText(),/Claude Code/)
  await shot('team-compare')
  await btn('accept')
  await btn('r-members')
  await p.locator('#member-agy').uncheck()
  await p.locator('#member-codex').uncheck()
  await btn('accept')
  await p.waitForFunction(()=>document.querySelector('#rTarget')?.options.length===1)
  await btn('r-modes')
  assert.equal(await p.locator('.mode-angle').count(),1)
  await p.locator('#modeRounds').selectOption('2')
  await btn('accept');await btn('r-continue')
  await p.waitForSelector('#modePause')
  await p.evaluate(()=>window.advanceModes(10))
  await p.waitForFunction(()=>document.querySelectorAll('.r-message.r-ai').length===8)
  await p.waitForSelector('#roomText:enabled')
  assert.deepEqual(calls.slice(14).map(c=>c.agent),['claude','claude'])
  assert.doesNotMatch(calls.at(-1).prompt,/岩相差异解释|数据对照分析/)
  await btn('r-compare')
  assert.equal(await p.locator('#compareBody section').count(),1)
  await p.locator('#compareRound').selectOption('1')
  assert.equal(await p.locator('#compareBody section').count(),3)
  await btn('accept')
  await queue
  assert.deepEqual(errors,[])
  await multiMember(browser,shots)
  console.log('PASS · seven rosters, scoped roles, countdown, member changes, pause, draft interjection, historical comparison and usage')
 }finally{desk?.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
