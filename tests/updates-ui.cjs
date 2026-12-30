'use strict'
// The WebView and clipboard are mocked. No real version check, download, restart,
// rollback, user data or external web request is involved in this test.
const {chromium}=require('playwright')
const executablePath=require('./edge.cjs')()
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))

;(async()=>{
  const browser=await chromium.launch({executablePath,headless:true,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  const errors=[]
  try{
    const page=await browser.newPage({viewport:{width:1280,height:840},locale:'zh-CN',colorScheme:'light',serviceWorkers:'block'})
    page.setDefaultTimeout(5000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await page.route('**/*',route=>{
      const u=new URL(route.request().url())
      if(u.origin==='https://duo.local'&&u.pathname==='/favicon.ico')return route.fulfill({status:204})
      const f=path.resolve(pages,decodeURIComponent(u.pathname.slice(1)))
      if(u.origin!=='https://duo.local'||!f.startsWith(pages+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
        errors.push('Blocked request '+u.pathname);return route.abort()
      }
      return route.fulfill({path:f})
    })
    await page.addInitScript(()=>{
      window.posts=[];window.copies=[]
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>window.copies.push(s)}})
      window.chrome||={}
      window.chrome.webview={postMessage:m=>window.posts.push(structuredClone(m)),addEventListener:(_,fn)=>window.pushToPage=m=>fn({data:m})}
    })
    const push=m=>page.evaluate(data=>window.pushToPage(data),m)
    const updates=()=>page.evaluate(()=>window.posts.filter(m=>m.type.startsWith('update.')))
    const count=async action=>(await updates()).filter(m=>m.type==='update.'+action).length
    const last=async()=>(await updates()).at(-1)
    const init=busy=>push({type:'init',clients:{agy:true,codex:true},busy,tasks:[]})
    const current={type:'update.state',current:'3.1.0',previous:'',latest:'',stage:'idle',
      policy:'manual',progress:0,managed:true,message:'',notes:''}
    const state=(stage,values={})=>push({...current,stage,...values})
    const el=id=>page.locator('#'+id)
    const hit=id=>el(id).click()
    const accept=page.locator('#modal footer [data-action=accept]')
    const cancel=page.locator('#modal footer [data-action=dismiss]')
    const snap=async name=>{
      const over=await page.evaluate(()=>{
        const nodes='body,#rail,.rail-foot,main,dialog[open],.dialogBody,#updatesPane,.update-line,.update-meta,#updateNotes,.update-route'
        return [...document.querySelectorAll(nodes)].filter(e=>{
          if(!e.clientWidth)return false
          const r=e.getBoundingClientRect()
          return r.left< -1||r.right>innerWidth+1||e.scrollWidth>e.clientWidth+2
        }).map(e=>e.id||e.className||e.tagName)
      })
      assert.deepEqual(over,[],name+' should fit the window')
      if(process.env.RESONANCE_SHOTS){
        fs.mkdirSync('.qa',{recursive:true})
        await page.mouse.move(0,0)
        await page.screenshot({path:path.resolve('.qa','updates-'+name+'.png'),caret:'hide',animations:'disabled'})
      }
    }
    await page.goto('https://duo.local/index.html')
    await init(null)
    assert.deepEqual(await updates(),[{type:'update.status'}])
    await state('idle')
    await hit('aboutUpdates')
    await el('updatesPane').waitFor()
    assert.match(await el('updateVersion').innerText(),/3\.1\.0/)
    assert.ok(await el('updateRollback').isHidden())
    assert.ok(await el('updateApply').isHidden())
    await hit('updateCheck')
    assert.equal(await count('check'),1)
    assert.ok(await el('updateCheck').isDisabled())
    await state('checking')
    assert.ok(await el('updateCheck').isDisabled())
    await state('current')
    assert.equal(await el('updateHeadline').innerText(),'已是最新版本')
    assert.ok(await el('updateCheck').isEnabled())
    await snap('current')
    for(const policy of ['notify','auto','manual']){
      await el('updatePolicy').selectOption(policy)
      assert.deepEqual(await last(),{type:'update.configure',policy})
      await state('current',{policy})
      assert.equal(await el('updatePolicy').inputValue(),policy)
      if(policy==='auto')assert.match(await el('updateHow').innerText(),/不会自动重启/)
    }
    await accept.click()
    const release={latest:'3.2.0',previous:'3.0.0',policy:'notify',
      notes:'本次更新改进了长讨论的阅读体验。\n• 切换项目后保留展开位置。\n• 支持从标题快速定位到原发言。'}
    await state('available',release)
    assert.ok(await el('modal').isHidden(),'A background update must not open a dialog')
    assert.equal(await el('aboutUpdates').evaluate(e=>e.classList.contains('has-update')),true)
    await hit('aboutUpdates')
    await snap('available')
    for(const name of ['copyVersion','copyNotes','copyRepo'])await hit(name)
    assert.deepEqual(await page.evaluate(()=>window.copies),['3.1.0',release.notes,'https://github.com/Wisheez/Resonance'])
    const hostile='<img src="https://example.invalid/unsafe" onerror="window.fail=1"><script>unsafe()</script>'
    await state('available',{...release,notes:hostile,message:hostile})
    assert.equal(await el('updateNotes').textContent(),hostile)
    assert.equal(await el('updateMessage').textContent(),hostile)
    assert.equal(await page.locator('#updatesPane :is(script,a,iframe,object,svg image),#updatesPane img:not(.brand-mark)').count(),0)
    await hit('updateDownload')
    assert.deepEqual(await last(),{type:'update.download'})
    assert.ok(await el('updateDownload').isDisabled())
    await page.setViewportSize({width:850,height:620})
    await page.emulateMedia({colorScheme:'dark'})
    for(const [value,expected] of [[-200,0],[42,42],[103,100]]){
      await state('downloading',{...release,progress:value})
      assert.equal(await el('updateProgress').evaluate(e=>e.value),expected)
      assert.ok(await el('updateRollback').isDisabled())
      if(value===42)await snap('progress')
    }
    await state('ready',{...release,notes:'更新说明'.repeat(400)})
    assert.equal(await count('apply'),0)
    await snap('ready')
    await push({type:'busy',value:true})
    assert.ok(await el('updateApply').isDisabled())
    await push({type:'busy',value:false})
    assert.ok(await el('updateApply').isEnabled())
    await init('working')
    assert.ok(await el('updateApply').isDisabled())
    assert.ok(await el('updateRollback').isDisabled())
    assert.ok(await el('updateBusyHint').isVisible())
    await init(null)
    await hit('updateApply')
    await cancel.click()
    assert.equal(await count('apply'),0)
    await hit('aboutUpdates')
    await hit('updateApply')
    await init('working')
    assert.ok(await accept.isDisabled(),'A new turn must invalidate the pending click')
    await cancel.click()
    await init(null)
    await hit('aboutUpdates')
    await hit('updateApply')
    await state('ready',{...release,latest:'3.2.1'})
    assert.ok(await accept.isDisabled(),'Do not confirm another version')
    await cancel.click()
    await hit('aboutUpdates')
    await hit('updateApply')
    assert.equal(await count('apply'),0)
    await accept.click()
    assert.deepEqual(await last(),{type:'update.apply'})
    assert.equal(await count('apply'),1)
    await state('applying',release)
    assert.ok(await el('updateRollback').isDisabled())
    await state('error',{...release,message:'本机校验未通过。'})
    assert.equal(await el('updateMessage').innerText(),'本机校验未通过。')
    assert.ok(await el('updateCheck').isEnabled())
    await hit('updateRollback')
    assert.match(await el('updateConfirm').innerText(),/暂停自动更新/)
    assert.equal(await count('rollback'),0)
    await snap('rollback')
    await accept.click()
    assert.deepEqual(await last(),{type:'update.rollback'})
    assert.equal(await count('rollback'),1)
    await state('available',{...release,managed:false})
    assert.ok(await el('updateDownload').isHidden())
    assert.ok(await el('updateUnmanaged').isVisible())
    assert.ok(await el('updateRollback').isHidden())
    assert.ok(await el('updatePolicy').isHidden())
    await accept.click()
    await page.locator('[data-action=help]').click()
    await state('current')
    assert.ok((await el('modal').innerText()).includes('使用指南'),'Updater must not replace another dialog')
    assert.equal(await count('status'),1)
    assert.deepEqual(errors,[])
    console.log('PASS · local update bridge, badges, controls, policy, notes escaping, progress, confirmation, busy guard, stale versions, unmanaged installs and two themes')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
