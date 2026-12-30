'use strict'
// End-to-end with a real SQLite workspace, mocked clients and only synthetic notes.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {chromium}=require('playwright')
const edge=require('./edge.cjs')()
;(async()=>{
  const {Workspace}=await import('../workflow.mjs')
  const temp=fs.realpathSync.native(os.tmpdir())
  const dir=fs.mkdtempSync(path.join(temp,'rs-scope-'))
  const project=path.join(dir,'样品对比研究')
  fs.mkdirSync(project)
  const browser=await chromium.launch({executablePath:edge,headless:true})
  let ws
  try{
    const p=await browser.newPage({viewport:{width:1600,height:940},locale:'zh-CN',colorScheme:'dark',serviceWorkers:'block'})
    p.setDefaultTimeout(7000)
    const calls=[],errors=[],exports=[]
    let queue=Promise.resolve(),room
    const push=m=>{
      if(m.type==='error')errors.push(m.message)
      if(m.task)room=structuredClone(m.task)
      const copy=structuredClone(m)
      queue=queue.then(()=>p.evaluate(msg=>window.incoming(msg),copy))
      return queue
    }
    const replies={
      codex:'先按井统计**独立样品数**。如果同一深度有平行样，单列复测次数，避免重复计入。',
      agy:'先核对层位和岩相是否可比。建议把缺测层段留空，并说明采样覆盖的差异。',
      claude:'建议加一列证据来源。把实测、从图件读取和待确认的结论分别标记。'
    }
    ws=new Workspace(path.join(dir,'history.sqlite'),push,{
      detect:()=>({agy:'mock',codex:'mock',claude:'mock'}),
      inspectRepo:async()=>({git:false}),
      runAgent:async a=>{calls.push(a);return replies[a.agent]}
    })
    const base=path.resolve('public')
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
    await p.route('**/*',r=>{
      const url=new URL(r.request().url())
      if(url.pathname==='/favicon.ico')return r.fulfill({status:204})
      const file=path.resolve(base,url.pathname.slice(1))
      if(!file.startsWith(base+path.sep)||url.origin!=='https://duo.local'||!fs.existsSync(file)){
        errors.push(url.pathname);return r.abort()
      }
      return r.fulfill({path:file})
    })
    await p.addInitScript(()=>{
      window.chrome||={}
      window.chrome.webview={addEventListener:(_,fn)=>window.incoming=data=>fn({data}),postMessage:m=>{void window.postHost(m)}}
    })
    await p.exposeFunction('postHost',async m=>{
      if(m.type==='update.status')return
      if(m.type==='pickFolder')return push({type:'folder',path:project,draft:''})
      if(m.type==='export'){exports.push(m.text);return}
      await ws.handle(m)
    })
    const click=a=>p.locator('button[data-action="'+a+'"]:visible').first().click()
    const k=a=>p.locator('#researchPanel [data-kb="'+a+'"]:visible').first().click()
    const el=id=>p.locator('#'+id)
    const screen=async label=>{
      await queue;await p.mouse.move(2,2)
      if(process.env.RESONANCE_SHOTS)await p.locator('#toast').waitFor({state:'hidden'})
      await p.waitForTimeout(180)
      const issues=await p.evaluate(()=>[...document.querySelectorAll('main,#home,#researchPanel,#kbBody,#kbFooter,#room-ops,#thread,#context,.r-foot,.kb-viewer,#modal[open],#modal[open] .dialogBody')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+4).map(e=>e.id||e.className))
      assert.deepEqual(issues,[])
      if(process.env.RESONANCE_SHOTS){
        fs.mkdirSync('.qa',{recursive:true})
        await p.screenshot({path:'.qa/scope-'+label+'.png',animations:'disabled',caret:'hide'})
      }
    }
    const add=async(audience,text,expected)=>{
      await click('r-memory')
      await el('kbAudience').selectOption(audience)
      await el('memoryText').fill(text)
      await el('kbCategory').selectOption('研究目标')
      await click('accept')
      await p.waitForFunction(n=>document.querySelector('#memoryCount')?.textContent===String(n),expected)
    }
    await p.goto('https://duo.local/index.html')
    await click('r-pick');await p.waitForSelector('#roomFolder.selected')
    await click('r-teams')
    await p.locator('[data-team-view=codex]').click()
    await el('teamPosition').fill('数据审核')
    await el('teamRole').fill('检查重复记录的计数方式。')
    await el('team-web').uncheck()
    await p.locator('[data-team-view=agy]').click()
    await el('teamPosition').fill('地质解释')
    await el('teamRole').fill('核对层位和采样条件。')
    await el('team-history').uncheck()
    await p.locator('[data-team-add=claude]').click()
    await p.locator('[data-team-view=claude]').click()
    await el('teamPosition').fill('证据审查')
    await el('teamRole').fill('标注无法复核的推论。')
    await el('team-project').uncheck()
    await el('team-history').uncheck()
    await screen('settings')
    await click('accept')
    await p.waitForSelector('#teamsReview')
    await el('teamConsent').check()
    await screen('review')
    await click('accept')
    assert.equal(calls.length,0)
    await el('roomGoal').fill('比较样品之前，应该如何核对数据和证据？')
    await click('r-create');await p.waitForSelector('#roomText:enabled')
    assert.equal(room.members.length,3)
    assert.equal(calls.length,3)
    const claude=calls.find(c=>c.agent==='claude')
    assert.equal(claude.access.project,false)
    assert.notEqual(claude.cwd,project)
    assert.doesNotMatch(claude.prompt,/样品对比研究|地质解释|重复记录的计数方式/)
    assert.match(claude.prompt,/证据审查/)
    await add('shared','优先比较相同层位的样品。',1)
    await add('codex','剔除重复统计前保留原始编号。',2)
    await add('claude','优先追问结论对应的证据。',3)
    await el('researchOpen').click()
    await k('notes');await screen('notes')
    await el('kbScope').selectOption('codex')
    assert.equal(await p.locator('#kbList .kb-note').count(),1)
    await k('edit');assert.ok(await el('kbAudience').isDisabled());await click('dismiss')
    await k('export');await p.waitForTimeout(150)
    assert.match(exports[0],/相同层位/)
    assert.doesNotMatch(exports[0],/原始编号|追问结论/)
    await k('context')
    await el('kbMember').selectOption('claude')
    await screen('context')
    assert.match(await el('kbBody').innerText(),/优先追问结论/)
    assert.doesNotMatch(await el('kbBody').innerText(),/保留原始编号/)
    await el('kbMember').selectOption('codex')
    assert.match(await el('kbBody').innerText(),/保留原始编号/)
    await el('researchClose').click()
    await click('r-continue');await p.waitForFunction(()=>document.querySelectorAll('.r-ai').length===6)
    await p.waitForSelector('#roomText:enabled')
    assert.equal(calls.length,6)
    for(const c of calls.slice(3)){
      assert.match(c.prompt,/优先比较相同层位/)
      assert.equal(c.prompt.includes('保留原始编号'),c.agent==='codex')
      assert.equal(c.prompt.includes('优先追问结论'),c.agent==='claude')
      if(c.agent!=='codex')assert.doesNotMatch(c.prompt,/缺测层段留空|实测、从图件读取|平行样/)
    }
    await el('researchOpen').click();await k('context')
    await el('kbMember').selectOption('claude')
    await p.emulateMedia({colorScheme:'light'})
    await screen('audit')
    await p.setViewportSize({width:850,height:620})
    await screen('small')
    await el('researchClose').click()
    await click('r-verify')
    await el('askWhom').selectOption('claude')
    assert.ok(await el('verifyRegistry').isDisabled())
    await click('dismiss')
    await click('r-new')
    await screen('home-small')
    await queue
    assert.deepEqual(errors,[])
    console.log('PASS · team roles, independent scope, file and history restrictions, shared-only export, per-member audit and DOI control')
  }finally{
    await browser.close()
    ws?.close()
    const target=fs.realpathSync.native(dir)
    if(path.dirname(target)===temp&&/^rs-scope-[\w-]+$/.test(path.basename(target)))fs.rmSync(target,{recursive:true})
  }
})().catch(e=>{console.error(e);process.exitCode=1})
