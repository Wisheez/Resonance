'use strict'
// Smoke tests only use synthetic files in .qa and a memory host.
const fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright')
const edgeExecutable=require('./edge.cjs')()
const assert=require('node:assert/strict')
const qa=path.resolve('.qa'),pub=path.resolve(process.env.RESONANCE_READ_PAGES||'public')
fs.mkdirSync(qa,{recursive:true})
for(const k of ['TEMP','TMP','TMPDIR'])process.env[k]=qa
const base=fs.realpathSync.native(qa)
const cwd=fs.mkdtempSync(path.join(base,'lib-ui-'))
const project=path.join(cwd,'岩相对比研究')
fs.mkdirSync(project)
fs.mkdirSync(path.join(project,'样品与剖面'))
fs.writeFileSync(path.join(project,'样品与剖面','野外记录.md'),'上部见纹层，下部富含有机质。\n\n<p data-sample>原文标记</p>')
fs.writeFileSync(path.join(project,'索引.md'),'分井逐一核查岩性描述。')
fs.writeFileSync(path.join(project,'组会图件.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNI+A8AAcIBYLQwMpMAAAAASUVORK5CYII=','base64'))
fs.writeFileSync(path.join(project,'.env.txt'),'隐藏文件')
;(async()=>{
 const {library}=await import('../library.mjs')
 const browser=await chromium.launch({headless:true,executablePath:edgeExecutable,
   args:['--disable-background-networking','--disable-component-update','--no-first-run']})
 const blocked=[],errors=[]
 try{
  const p=await browser.newPage({locale:'zh-CN',colorScheme:'light',viewport:{width:1280,height:800},serviceWorkers:'block'})
  p.setDefaultTimeout(5500)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await p.route('**/*',route=>{
   const u=new URL(route.request().url()),file=path.resolve(pub,decodeURIComponent(u.pathname.slice(1)))
   if(u.origin!=='https://duo.local'||!file.startsWith(pub+path.sep)||!fs.existsSync(file)){blocked.push(u.pathname);return route.abort()}
   if(u.pathname==='/index.html'){
     let source=fs.readFileSync(file,'utf8')
     if(!source.includes('library.js'))source=source.replace('</head>','<link rel="stylesheet" href="library.css"><script defer src="library.js"></script></head>')
     return route.fulfill({contentType:'text/html',body:source})
   }
   return route.fulfill({path:file})
  })
  let delay=0
  await p.exposeFunction('reply',async m=>{
   if(m.type!=='library')return
   try{
     const data=await library(m,fs.realpathSync.native)
     if(delay&&m.rel==='索引.md')await new Promise(r=>setTimeout(r,delay))
     await p.evaluate(msg=>Library.receive(msg),{type:'library',request:m.request,...data})
   }catch(e){await p.evaluate(msg=>Library.receive(msg),{type:'error',request:m.request,message:e.message})}
  })
  await p.addInitScript(()=>{
   window.chrome||={}
   window.posts=[]
   window.chrome.webview={postMessage:m=>{window.posts.push(m.type);void window.reply(m)},
     addEventListener:(_,fn)=>window.fromDesk=data=>fn({data})}
  })
  await p.goto('https://duo.local/index.html')
  await p.evaluate(()=>window.fromDesk({type:'init',clients:{agy:true,codex:true},tasks:[],busy:null}))
  const open=async canAttach=>p.evaluate(({project,canAttach})=>{
     Library.open(project,canAttach?paths=>{window.selection=paths}:null)
  },{project,canAttach})
  const shot=async name=>{
    await p.screenshot({path:path.join(qa,'library-'+name+'.png'),animations:'disabled',caret:'hide'})
    assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('#modal,#libBox,.lib-grid,.lib-left,#libPreview')].filter(n=>n.scrollWidth>n.clientWidth+3).map(n=>n.id||n.className)),[])
  }
  await open(true)
  const folder=p.locator('[data-lib-folder]').first()
  await folder.waitFor()
  assert.equal(await p.getByText('.env.txt').count(),0)
  await folder.click()
  const md=p.locator('[data-lib-rel$="野外记录.md"]')
  await md.click()
  await p.locator('#libPreview pre').waitFor()
  assert.match(await p.locator('#libPreview').innerText(),/上部见纹层/)
  assert.equal(await p.locator('#libPreview [data-sample]').count(),0)
  await p.locator('[data-lib-check$="野外记录.md"]').check()
  await shot('light')
  await p.setViewportSize({width:850,height:620})
  await p.emulateMedia({colorScheme:'dark'})
  await p.locator('#libFilter').fill('野外')
  assert.equal(await p.locator('.lib-file').count(),1)
  await shot('small')
  await p.locator('#libFilter').fill('')
  await p.locator('[data-lib-rel="组会图件.png"]').click()
  await p.waitForSelector('canvas[width="1"]',{state:'attached'})
  await p.locator('#libAttach').click()
  await p.waitForSelector('#modal',{state:'hidden'})
  assert.deepEqual(await p.evaluate(()=>window.selection),[path.join(project,'样品与剖面','野外记录.md')])
  await open(false)
  await p.waitForSelector('[data-lib-rel="索引.md"]')
  assert.equal(await p.locator('[data-lib-check]').count(),0)
  assert.equal(await p.locator('#libAttach').count(),0)
  delay=600
  await p.locator('[data-lib-rel="索引.md"]').click()
  await p.locator('[data-lib-rel="组会图件.png"]').click()
  await p.waitForSelector('canvas[width="1"]',{state:'attached'})
  await p.waitForTimeout(850)
  assert.equal(await p.locator('#libPreview canvas').count(),1)
  await p.keyboard.press('Escape')
  await p.waitForSelector('#modal',{state:'hidden'})
  assert.equal(await p.evaluate(()=>window.posts.some(k=>['room.create','room.next','create'].includes(k))),false)
  assert.deepEqual(blocked,[])
  assert.deepEqual(errors,[])
  console.log('PASS · material tree, file selection, inert text, image preview, stale reply, responsive dialog, no model calls')
 }catch(e){console.error(errors,blocked);throw e}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  assert.equal(path.dirname(fs.realpathSync.native(cwd)),base)
  assert.match(path.basename(cwd),/^lib-ui-[a-z0-9]+$/i)
  fs.rmSync(cwd,{recursive:true,force:true})
})
