'use strict'
// Offline WebView bridge. Backend snapshot and branch checks have their own tests.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {chromium}=require('playwright')
const executablePath=require('./edge.cjs')()
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
const now=Date.now()
const step={phase:'review',items:[{at:now,text:'阅读文件完成 · report.md'}]}
const entry=(who,kind,title,text,extra={})=>({who,kind,title,text,round:1,at:now,...extra})
function stale(){
  return {id:'review-test',cwd:'D:\\Research\\图件复核',repo:{git:true,branch:'main',dirty:1},rev:6,round:1,
    title:'核对图件中的样品编号',state:'failed',updated:now,retry:'review',reviewIndex:1,
    taskTeam:{planner:'agy',executor:'codex',reviewers:['agy','claude'],consultants:[]},
    reviewInvalid:true,approval:{identity:'original',files:'original'},
    entries:[
      entry('me','user','任务目标','核对样品编号是否连续，并生成核对清单。'),
      entry('agy','answer','提出方案','先检查编号和空值，再比对图中标记。'),
      entry('codex','answer','执行任务','清单已保存到 report.md。',{phase:'execute'}),
      entry('system','files','执行前后对比','本轮观察到新增 1 项。',{files:['report.md']}),
      entry('agy','activity','独立验收','',{step,invalidated:true}),
      entry('agy','answer','独立验收','原清单的编号连续。',{phase:'review',invalidated:true}),
      entry('system','warning','验收已失效','工作区发生变化。本轮验收意见已失效，请核对分支与文件。',{reviewWarning:true})
    ]}
}
;(async()=>{
  const browser=await chromium.launch({executablePath,headless:true,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  try{
    const p=await browser.newPage({viewport:{width:1280,height:990},colorScheme:'dark',locale:'zh-CN',serviceWorkers:'block'})
    const errors=[]
    p.setDefaultTimeout(5000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin==='https://duo.local'&&u.pathname==='/favicon.ico')return r.fulfill({status:204})
      const f=path.resolve(pages,decodeURIComponent(u.pathname.slice(1)))
      if(u.origin!=='https://duo.local'||!f.startsWith(pages+path.sep)||!fs.existsSync(f)){
        errors.push('Unexpected request '+u.pathname)
        return r.abort()
      }
      return r.fulfill({path:f})
    })
    await p.addInitScript(()=>{
      window.sent=[];window.chrome||={}
      window.chrome.webview={postMessage:m=>window.sent.push(m),addEventListener:(_,fn)=>window.receiveFixture=data=>fn({data})}
    })
    const push=m=>p.evaluate(m=>window.receiveFixture(m),m)
    const messages=()=>p.evaluate(()=>window.sent.filter(m=>['retry','review','execute','discuss','finish','export'].includes(m.type)))
    const where=action=>p.locator('[data-action="'+action+'"]:visible').first()
    const click=action=>where(action).click()
    const count=action=>p.locator('#dock [data-action="'+action+'"]').count()
    const show=task=>push({type:'task',task,busy:null,select:true})
    const shot=async label=>{
      await p.mouse.move(1,1)
      await p.evaluate(()=>document.fonts.ready)
      const overflow=await p.evaluate(()=>[...document.querySelectorAll('body,#chat,#thread,#dock,.controls,#tools,#modal[open],#modal[open] .dialogBody,.invalid-review')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+4).map(el=>el.id||el.className))
      assert.deepEqual(overflow,[])
      if(process.env.RESONANCE_SHOTS){
        fs.mkdirSync('.qa',{recursive:true})
        await p.screenshot({path:path.join('.qa','review-'+label+'.png'),animations:'disabled',caret:'hide'})
      }
    }
    await p.goto('https://duo.local/index.html')
    const task=stale()
    await push({type:'init',clients:{agy:true,codex:true,claude:true},tasks:[task]})
    await show(task)
    assert.match(await p.locator('#tools .badge').innerText(),/验收失效/)
    assert.match(await p.locator('#history .record small').innerText(),/验收失效/)
    assert.equal(await count('execute'),0)
    assert.equal(await count('retry'),0)
    assert.equal(await count('review'),1)
    assert.match(await where('review').innerText(),/全部重新验收/)
    assert.match(await where('discuss').innerText(),/重新规划/)
    assert.ok(await p.locator('.invalid-review').count())
    const archived=p.locator('details.invalid-review').filter({hasText:'原清单的编号连续'})
    assert.ok(!await archived.evaluate(el=>el.open))
    assert.doesNotMatch(await p.locator('#chat').innerText(),/原清单的编号连续/)
    await shot('invalid')
    await archived.locator('summary').click()
    assert.match(await p.locator('#chat').innerText(),/原清单的编号连续/)
    await click('export')
    const md=(await messages()).at(-1).text
    assert.match(md,/验收.{0,2}失效.{0,90}\n\n[^\n]*\n\n原清单的编号连续/)
    assert.doesNotMatch(md,/D:\\Research/)
    await p.fill('#note','保留我的复验要求')
    await click('review')
    assert.match(await p.locator('#modal').innerText(),/Antigravity、Claude Code/)
    assert.match(await p.locator('#modal').innerText(),/原版本|执行后/)
    await click('dismiss')
    assert.equal((await messages()).length,1)
    await p.setViewportSize({width:850,height:620})
    await p.emulateMedia({colorScheme:'light'})
    await shot('narrow')
    await click('review')
    await shot('confirm')
    // Stale confirmations cannot dispatch an action against a newer task.
    await show({...task,rev:7})
    await click('accept')
    assert.equal((await messages()).length,1)
    await click('review')
    await click('accept')
    const request=(await messages()).at(-1)
    assert.deepEqual(request,{type:'review',text:'保留我的复验要求',rev:7,id:task.id})
    await show({...task,approval:null,rev:8})
    assert.equal(await count('review'),0)
    assert.equal(await count('retry'),0)
    assert.equal(await count('execute'),0)
    await click('discuss')
    assert.equal((await messages()).at(-1).type,'discuss')
    // A normal interrupt keeps the ordinary resume action. An archived verdict
    // remains marked even when a later review cycle has completed.
    await show({...task,reviewInvalid:false,rev:9})
    assert.equal(await count('retry'),1)
    await click('retry')
    assert.match(await p.locator('#modal').innerText(),/Claude Code/)
    await click('accept')
    assert.equal((await messages()).at(-1).type,'retry')
    await show({...task,reviewInvalid:false,state:'reviewed',round:2,retry:null,rev:10,entries:[
      ...task.entries,{...entry('claude','answer','独立验收','本轮核对完成。',{phase:'review'}),round:2}
    ]})
    assert.equal(await count('execute'),1)
    assert.equal(await count('review'),1)
    assert.equal(await archived.count(),1)
    assert.match(await p.locator('#chat').innerText(),/本轮核对完成/)
    assert.ok(!(await messages()).some(m=>m.type==='execute'||m.confirmed))
    assert.deepEqual(errors,[])
    console.log('PASS · invalid review history, guarded full recheck, stale confirmation, replan, ordinary retry and recovery')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
