'use strict'
// Real renderer, isolated browser profile, synthetic WebView messages only.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright')
const edge=require('./edge.cjs')()
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
const output=process.env.RESONANCE_46_SHOTS
const cwd='D:\\示例\\页岩 TOC 研究'
const at=new Date(2026,0,6,14,7).getTime()
const members=['codex','agy','claude']
const room={
  id:'example',rev:1,mode:'room',state:'listening',round:1,members,cwd,
  project:'页岩 TOC 研究',title:'跨井预测的验证设计',template:'科研学术讨论',updated:at,
  memories:[],calls:members.map(who=>({who,status:'complete',round:1})),
  entries:[
    {who:'me',kind:'user',title:'核心议题',text:'只有三口井，怎样判断 TOC 模型能否推广到第四口井？'},
    {who:'codex',title:'验证设计',text:'先做**逐井留一验证**，标准化和特征筛选只使用训练井。\n\n|验证轮次|第一折|第二折|第三折|\n|---|---|---|---|\n|训练井|乙、丙|甲、丙|甲、乙|\n|测试井|甲|乙|丙|'},
    {who:'agy',title:'地质解释',text:'建议比较三口井的**岩性与测井响应**，检查误差是否集中在某类岩相。'},
    {who:'claude',title:'独立审查',text:'将逐井误差与训练井中位数基线对照，并列出每一折的样本量。'}
  ].map((entry,i)=>({kind:'answer',id:entry.who,round:1,at:at+60000*i,...entry}))
}

async function run(){
  if(output)fs.mkdirSync(output,{recursive:true})
  const browser=await chromium.launch({executablePath:edge,headless:true,
    args:['--disable-background-networking','--disable-component-update','--no-first-run','--disable-lcd-text']})
  try{
    const p=await browser.newPage({locale:'zh-CN',offline:true,serviceWorkers:'block',reducedMotion:'reduce'})
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    p.setDefaultTimeout(6500)
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin==='https://duo.local'){
        if(u.pathname==='/favicon.ico')return r.fulfill({status:204})
        if(/^\/[\w.-]+\.(?:js|css|svg|ico|html)$/.test(u.pathname)){
          const file=path.join(pages,u.pathname.slice(1))
          if(fs.statSync(file,{throwIfNoEntry:false})?.isFile())return r.fulfill({path:file})
        }
      }
      errors.push('Blocked resource '+u.pathname)
      return r.abort()
    })
    await p.addInitScript(()=>{
      window.posts=[]
      window.chrome||={}
      window.chrome.webview={
        addEventListener:(_,handler)=>window.receiveHost=m=>handler({data:m}),
        postMessage:m=>window.posts.push(m)
      }
    })
    const push=m=>p.evaluate(msg=>window.receiveHost(msg),m)
    const el=selector=>p.locator(selector)
    const project=async (selector,folder=cwd)=>{
      await el(selector).click()
      assert.equal(await p.evaluate(()=>window.posts.at(-1).type),'pickFolder')
      await push({type:'folder',path:folder})
      const m=await p.evaluate(()=>window.posts.at(-1))
      assert.equal(m.type,'inspect')
      await push({type:'project',request:m.request,cwd:folder,repo:{git:false},inheritance:{ids:['a','b']}})
    }
    async function view(name,controls){
      await p.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(x=>x.decode()))})
      const clipped=await p.evaluate(()=>[...document.querySelectorAll(
        'body,#rail,main,header,#home,#roomStart,#welcome,#thread,#context,#feed,#chat,.r-message,.r-actions,#dock,.r-foot'
      )].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.id||n.className||n.nodeName))
      assert.deepEqual(clipped,[],name+' horizontal overflow: '+clipped)
      assert.deepEqual(errors,[])
      if(output){
        await p.mouse.move(1,1)
        await p.screenshot({path:path.join(output,name+'.png'),animations:'disabled',caret:'hide'})
      }
      // Include controls below the fold. Trial clicks require a reachable target
      // after scroll, without submitting a draft or changing any setting.
      for(const selector of controls)await el(selector).click({trial:true})
    }
    for(const [width,height] of [[1440,900],[850,620]])for(const theme of ['dark','light']){
      const suffix='-'+width+'-'+theme
      await p.setViewportSize({width,height})
      await p.emulateMedia({colorScheme:theme})
      await p.goto('https://duo.local/index.html')
      await push({type:'init',clients:{agy:true,claude:true,codex:true},tasks:[room]})
      assert.equal(await el('html').getAttribute('data-theme'),theme)
      await project('#picker')
      const draft='逐井核对样品编号和缺失值，仅生成核查报告。'
      await el('#goal').fill(draft)
      await view('task'+suffix,['#taskTeamSetup','#parallelNew','#goal','#taskInherit','#start'])
      await el('#parallelNew').click()
      assert.equal(await el('#parallelGoal').inputValue(),draft)
      await p.keyboard.press('Escape')
      assert.equal(await el('#goal').inputValue(),draft)
      await el('[data-action=r-new]').click()
      await project('#roomFolder')
      await view('discussion'+suffix,['#draftTeams','#roomGoal','#rTemplate','#kbHomeCheck','#rStartButton'])
      await el('[data-open=example]').click()
      assert.deepEqual(await p.evaluate(()=>window.posts.at(-1)),{type:'open',id:room.id})
      await push({type:'task',task:room,select:true})
      assert.equal(await el('.r-ai').count(),3)
      assert.equal(await el('#rTarget option').count(),4)
      assert.equal(await el('#chat table td').count(),8)
      await view('thread'+suffix,['#roomText','#rTarget','[data-action=r-continue]','[data-action=r-send]'])
      const quote=el('#entry-codex [data-action=r-quote]')
      await el('#entry-codex').hover()
      assert.ok(await quote.evaluate(n=>n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})),
        'Quote must be visible on hover '+suffix)
      await quote.click()
      assert.match(await el('#quoteBox').innerText(),/Codex/)
      await el('[data-action=r-unquote]').click()
      await p.mouse.move(1,1)
      await el('#feed').focus()
      for(let i=0;i<20&&!await quote.evaluate(n=>n===document.activeElement);i++)await p.keyboard.press('Tab')
      assert.ok(await quote.evaluate(n=>n===document.activeElement&&n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})),
        'Quote must be reachable and visible via keyboard '+suffix)
      await p.keyboard.press('Enter')
      assert.match(await el('#quoteBox').innerText(),/Codex/)
      await el('[data-action=r-unquote]').click()
      assert.deepEqual(await p.evaluate(()=>window.posts.filter(m=>['create','parallel','room.create','room.next'].includes(m.type))),[])
      assert.deepEqual(errors,[])
    }
    assert.equal(await el('#home .wave').count(),0,'Work surfaces must omit the decorative welcome wave')
    assert.match(await el('#start').getAttribute('aria-label')||'',/任务|方案|规划/)
    // The host opts in to title bar updates. No extra events for older hosts.
    assert.equal(await p.evaluate(()=>window.posts.some(m=>m.type==='appearance')),false)
    // The title bar can request an initial color before the engine has loaded.
    await p.reload()
    const before=await p.evaluate(()=>window.posts.length)
    await push({type:'appearance.request'})
    assert.deepEqual(await p.evaluate(i=>window.posts.slice(i),before),[{type:'appearance',dark:false}])
    for(const theme of ['dark','light']){
      await p.emulateMedia({colorScheme:theme})
      await p.waitForFunction(mode=>document.documentElement.dataset.theme===mode,theme)
      assert.deepEqual(await p.evaluate(()=>window.posts.at(-1)),{type:'appearance',dark:theme==='dark'})
    }
    await push({type:'init',clients:{agy:true,claude:true,codex:true},tasks:[room]})
    await el('#goal').fill('选择项目后仍需确认')
    await project('#start')
    assert.match(await el('#toast').textContent(),/生成方案/)
    // An existing project owns its draft. The unscoped text stays separate.
    assert.equal(await el('#goal').inputValue(),'逐井核对样品编号和缺失值，仅生成核查报告。')
    assert.equal(await p.evaluate(()=>window.posts.some(m=>m.type==='create'||m.type==='parallel')),false)
    await p.reload()
    await push({type:'init',clients:{agy:true,claude:true,codex:true},tasks:[room]})
    assert.equal(await el('#goal').inputValue(),'选择项目后仍需确认')
    await project('#start',cwd+'-B')
    assert.match(await el('#toast').textContent(),/生成方案/)
    assert.equal(await el('#goal').inputValue(),'选择项目后仍需确认')
    assert.equal(await p.evaluate(()=>window.posts.some(m=>m.type==='create'||m.type==='parallel')),false)
    assert.deepEqual(errors,[])
    console.log('PASS · themes and title bar handshake, task and discussion drafts, three answers, scroll, mouse and keyboard actions')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
