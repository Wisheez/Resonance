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
    detect:()=>({agy:'fake',codex:'fake'}),inspectRepo:async()=>({git:false}),
    runAgent:async a=>{
      calls.push(a)
      assert.equal(a.phase,'round')
      a.onEvent({kind:'usage',usage:{input:178,output:54}})
      if(hold)await new Promise(r=>{go=r})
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
  assert.deepEqual(errors,[])
  console.log('PASS · modes, scoped role instructions, mock two-round countdown, pause, draft interjection, comparison and reported usage')
 }finally{desk?.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
