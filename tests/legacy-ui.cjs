const { chromium } = require('playwright')
const edgeExecutable=require('./edge.cjs')()
const path=require('path')
const fs=require('fs')
const {strict:assert}=require('assert')
;(async()=>{
 const project=fs.mkdtempSync(path.join(fs.realpathSync.native(require('node:os').tmpdir()),'rs-legacy-'))
 const browser=await chromium.launch({executablePath:edgeExecutable,headless:true})
 try {
 const page=await browser.newPage({viewport:{width:1280,height:820}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
 await page.route('**/*',route=>{
  let name=new URL(route.request().url()).pathname.split('/').at(-1)
  if(name==='favicon.ico')return route.fulfill({status:204})
  if(!fs.existsSync('public/'+name))return route.abort()
  return route.fulfill({path:'public/'+name})
 })
 await page.addInitScript(()=>{
    window.posts=[]
    window.chrome ||= {}
    window.chrome.webview={postMessage(m){window.posts.push(m)},addEventListener(type,fn){window.fromDesk=m=>fn({data:m})}}
 })
 await page.goto('https://duo.local/index.html')
 const push=data=>page.evaluate(d=>window.fromDesk(d),data)
 const shot=async name=>{if(process.env.RESONANCE_SHOTS){fs.mkdirSync('.qa',{recursive:true});await page.screenshot({path:'.qa/legacy-'+name+'.png'})}}
 const action=a=>page.locator('button[data-action="'+a+'"]:visible').first().click({timeout:2500})
 const last=()=>page.evaluate(()=>window.posts.at(-1))
 assert.equal((await last()).type,'ready')
 await push({type:'init',clients:{agy:true,codex:true},tasks:[]})
 await action('new')
 await shot('home')
 await page.setViewportSize({width:850,height:620})
 await shot('small')
 const cwd='C:\\work\\demo',repo={git:true,remote:'local/demo',branch:'main',dirty:0}
 await action('pick')
 assert.equal((await last()).type,'pickFolder')
 await push({type:'folder',path:cwd,draft:'请比较两个文件'})
 await push({type:'project',cwd,repo,request:(await last()).request})
 await push({type:'clients',clients:{agy:false,codex:true},details:{agy:{path:'not-present',code:'ENOENT'}}})
 await action('check-agy')
 assert.equal((await last()).type,'checkClients')
 await push({type:'clients',clients:{agy:true,codex:true},manual:'agy',details:{agy:{path:'safe-folder/agy.exe'}}})
 assert((await page.locator('dialog').innerText()).includes('safe-folder/agy.exe'))
 await action('accept')
 assert.equal(await page.locator('#goal').inputValue(),'请比较两个文件')
 // A native picker or second launch can report a short name for the same directory.
 await push({type:'folder',path:'C:\\WORK\\DEMO~1',draft:'另一份草稿'})
 await push({type:'project',cwd,repo,request:(await last()).request})
 assert.equal(await page.locator('#modal[open]').count(),1,'canonical project must retain its draft')
 await action('dismiss')
 assert.equal(await page.locator('#goal').inputValue(),'请比较两个文件')
 await push({type:'clients',clients:{agy:false,codex:true},details:{agy:{path:'not-present',code:'EPERM'}}})
 assert((await page.locator('#monitors').innerText()).includes('访问失败'))
 await action('create')
 assert.equal((await last()).text,'请比较两个文件')
 assert.equal((await last()).type,'create')
 const {Workspace}=await import('../workflow.mjs')
 let task
 const desk=new Workspace(':memory:',m=>{if(m.task)task=structuredClone(m.task)},{
   detect:()=>({agy:'mock',codex:'mock'}),inspectRepo:async()=>({git:false}),snapshot:async()=>({}),
   changes:()=>({summary:'没有额外路径',files:[]}),runAgent:async a=>{a.onEvent({kind:'activity',text:'合成测试',evidence:true});return '合成测试答复'}
 })
 await desk.handle({type:'create',text:'测试原任务审批与验收',path:project})
 await desk.handle({type:'execute',id:task.id,rev:task.rev,confirmed:true})
 assert.equal(task.state,'reviewed')
 desk.close()
 task.cwd=cwd
 task.repo=repo
 let all=task.entries
 task.entries=all.slice(0,5)
 task.state='planned'
 task.retry=null
 const show=()=>push({type:'task',task,select:true,busy:null})
 await show()
 await shot('planned')
 await action('execute')
 assert.equal(await page.evaluate(()=>window.posts.some(m=>m.type==='execute')),false)
 await action('dismiss')
 await action('execute')
 await action('accept')
 assert.equal((await last()).type,'execute')
 assert((await last()).confirmed)
 task.state='execute'
 task.entries=all.slice(0,7)
 await push({type:'task',task,select:true,busy:task.id})
 await action('stop')
 await action('accept')
 assert.equal((await last()).type,'stop')
 task.state='reviewed'
 task.entries=all.slice(0,10)
 task.entries.push({who:'agy',kind:'answer',phase:'review',round:1,at:Date.now(),text:'## 验收结果\n对照输出，未发现不符。<script>throw Error()</script>',title:'独立验收'})
 await show()
 assert.equal(await page.locator('article script').count(),0)
 await shot('reviewSmall')
 await page.setViewportSize({width:1280,height:820})
 await page.locator('#feed').evaluate(el=>el.scrollTop=el.scrollHeight)
 await shot('review')
 await action('discuss')
 assert.equal((await last()).type,'discuss')
 task.entries.push({who:'codex',kind:'answer',round:1,at:Date.now(),title:'复核',text:'已读取 '+cwd+'\\notes.md。外部路径 D:\\other\\private\\data.md。'})
 await show()
 await action('export')
 assert.equal((await last()).type,'export')
 assert.match((await last()).text,/项目　demo/)
 assert.match((await last()).text,/notes\.md/)
 assert.doesNotMatch((await last()).text,/C:\\work|D:\\other|<script>/i)
 await action('new')
 await action('help')
 await action('accept')
 assert(!errors.length,JSON.stringify(errors))
 console.log('Passed UI checks · folder, discussion, cancel/approve, stop, history, export, guide, untrusted HTML')
 } finally{await browser.close();fs.rmdirSync(project)}
})().catch(e=>{console.error(e);process.exitCode=1})
