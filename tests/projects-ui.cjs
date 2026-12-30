'use strict'
// Isolated project sidebar regression. No real WebView bridge, data, agents or project I/O.
const {chromium}=require('playwright')
const edgeExecutable=require('./edge.cjs')()
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
const qa=path.resolve('.qa')
fs.mkdirSync(qa,{recursive:true})
for(const key of ['TEMP','TMP','TMPDIR'])process.env[key]=qa

const A='D:\\Studies\\页岩储层研究',B='D:\\Studies\\沉积相分析',C='D:\\Archive\\页岩储层研究'
const blank='D:\\Studies\\野外剖面记录'
const now=Date.now()-180000
const clients={agy:true,codex:true}
const basename=p=>path.win32.basename(p)
const key=p=>path.win32.normalize(p).replace(/[\\/]+$/,'').toLowerCase()
function room(n,cwd,title,standalone=false){
  return {id:'room:'+n,mode:'room',state:'listening',round:1,updated:now-n*420000,
    title,cwd,standalone,project:standalone?'独立讨论':basename(cwd)}
}
const rows=[
  room(1,A,'岩相与有机碳的关系'),
  {id:'figures',state:'planned',round:1,updated:now-900000,title:'整理分井对比图',cwd:A.toLowerCase()},
  room(3,B,'沉积环境的判别依据'),
  room(4,B,'剖面图的配色方案'),
  room(5,'D:\\Rooms\\One','组会汇报提纲',true),
  room(6,'D:\\Rooms\\Two','学术写作练习',1)
]
function discussion(row){
  const answers=[
    ['me','想研究岩相与有机碳含量的关系，第一张图应该怎么画？'],
    ['agy','建议先按井分组，画出**各岩相的有机碳分布**。把样品点叠加到箱线图上，方便看出哪些岩相的观测还比较少。'],
    ['codex','可以把它做成一组小图，每口井占一列。\n- 横轴按相同顺序排列岩相，纵轴统一量程。\n- 在每组下方标注样品数，保留缺测位置。']
  ]
  const entries=answers.map(([who,text],i)=>({
    id:row.id+'-'+i,who,text,at:row.updated-60000+i*30000,round:1,turn:1,
    kind:i?'answer':'user',title:i?'独立观点':'核心议题',target:'both',files:[]
  }))
  return {...row,template:'科研学术讨论',models:{},turn:1,rev:1,memories:[],entries,
    calls:['agy','codex'].map(who=>({who,status:'complete',round:1}))}
}

;(async()=>{
  const browser=await chromium.launch({headless:true,
    executablePath:edgeExecutable,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  const errors=[]
  try{
    const wide={width:1360,height:880}
    const p=await browser.newPage({viewport:wide,locale:'zh-CN',colorScheme:'dark',serviceWorkers:'block'})
    p.setDefaultTimeout(4000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin==='https://duo.local'&&u.pathname==='/favicon.ico')return r.fulfill({status:204})
      const f=path.resolve(pages,decodeURIComponent(u.pathname.slice(1)))
      if(u.origin!=='https://duo.local'||!f.startsWith(pages+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
        errors.push('Blocked request '+u.pathname)
        return r.abort()
      }
      return r.fulfill({path:f})
    })
    await p.addInitScript(()=>{
      window.posts=[]
      window.chrome||={}
      window.chrome.webview={postMessage:m=>window.posts.push(structuredClone(m)),
        addEventListener:(_,handler)=>window.fromDesk=data=>handler({data})}
    })
    const push=m=>p.evaluate(x=>window.fromDesk(x),m)
    const posts=()=>p.evaluate(()=>window.posts)
    const last=async type=>(await posts()).findLast(m=>m.type===type)
    const groups=p.locator('#history .project-group')
    const rec=id=>p.locator('.record[data-open="'+id+'"]')
    const group=id=>groups.filter({has:rec(id)})
    const named=text=>groups.filter({hasText:text})
    const act=a=>p.locator('[data-action="'+a+'"]:visible').first().click()
    const checkMessages=async()=>{
      const types=(await posts()).map(m=>m.type)
      assert.ok(types.includes('ready'))
      const allowed=['ready','update.status','checkClients','open','pickFolder','inspect','pickFiles','search']
      assert.deepEqual(types.filter(type=>!allowed.includes(type)),[],'Browsing and creating drafts must not start an agent')
    }
    const boot=async tasks=>{
      if(p.url()!=='about:blank')await checkMessages()
      await p.goto('https://duo.local/index.html')
      await push({type:'init',clients,tasks,busy:null})
      await p.waitForSelector('#addProject')
    }
    const inspect=async (count,cwd,required=false)=>{
      const sent=(await posts()).slice(count).filter(m=>m.type==='inspect')
      if(!sent.length&&!required)return
      assert.equal(sent.length,1,'Expected one inspection of the selected project')
      assert.equal(key(sent[0].path),key(cwd))
      await push({type:'project',cwd,repo:{git:false},request:sent[0].request})
    }
    const open=async row=>{
      await rec(row.id).click()
      assert.equal((await last('open')).id,row.id)
      await push({type:'task',task:discussion(row),select:true,busy:null})
      await p.waitForSelector('#roomText:enabled')
      assert.equal(await p.locator('#headline').innerText(),row.title)
    }
    const newRoom=async (parent,cwd)=>{
      const n=(await posts()).length
      await parent.locator('.project-toggle').hover()
      await parent.locator('.project-new').click()
      await inspect(n,cwd)
      await p.waitForSelector('#roomGoal:visible')
      assert.equal(key(await p.locator('#roomFolder').getAttribute('title')),key(cwd))
    }
    const menu=async (parent,action)=>{
      await parent.locator('.project-toggle').hover()
      await parent.locator('.project-more').click()
      await act('project-'+action)
    }
    const search=async text=>{
      await p.locator('#search').fill(text)
      if(text)await push({type:'matches',text,ids:[]})
    }
    const shot=async name=>{
      await p.mouse.move(1,1)
      await p.evaluate(async()=>{
        await document.fonts.ready
        await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))
      })
      await p.waitForTimeout(150)
      const over=await p.evaluate(()=>{
        const names='body,main,#rail,#history,.project-group,#home,#roomStart,#thread,#feed,#dock,.compose,.r-bar,.r-actions,.r-foot'
        return [...document.querySelectorAll(names)].filter(n=>{
          const r=n.getBoundingClientRect()
          return n.clientWidth>0&&(n.scrollWidth-n.clientWidth>4||r.left< -2||r.right>innerWidth+2)
        }).map(n=>[n.id||n.className||n.tagName,n.clientWidth,n.scrollWidth])
      })
      await p.screenshot({path:path.join(qa,'projects-'+name+'.png'),animations:'disabled',caret:'hide'})
      assert.deepEqual(over,[],name+' horizontal overflow')
    }

    await boot(rows)
    assert.equal(await groups.count(),3,'Two project paths plus one independent group')
    assert.equal(await group(rows[0].id).locator('.record').count(),2,'Case variants should share a project')
    assert.equal(await group(rows[0].id).locator('[data-open="figures"]').count(),1)
    const standalone=p.locator('#history .project-group.standalone')
    assert.match(await standalone.innerText(),/独立讨论/)
    assert.equal(await standalone.locator('.record').count(),2)
    await act('r-new')
    await shot('home')
    await open(rows[0])
    await shot('chat')
    await p.setViewportSize({width:850,height:620})
    await shot('small')
    await p.setViewportSize(wide)
    await act('r-new')
    await p.locator('#theme').click()
    await p.locator('[data-theme-value="light"]').click()
    await p.waitForSelector('html[data-theme=light]')
    await shot('light')

    // Same leaf name, unrelated parent paths. Unsent messages must stay with the selected room.
    const other=room(7,C,'旧资料整理')
    const tasks=[...rows,other]
    await boot(tasks)
    assert.equal(await groups.count(),4)
    assert.equal(await group(other.id).locator('.record').count(),1)
    await open(rows[0])
    await p.locator('#roomText').fill('保留我在第一组的发言')
    await open(other)
    assert.equal(await p.locator('#roomText').inputValue(),'')
    await open(rows[0])
    assert.equal(await p.locator('#roomText').inputValue(),'保留我在第一组的发言')

    // Newly selected folders must not inherit another folder's files.
    await newRoom(group(rows[0].id),A)
    await p.locator('#roomGoal').fill('甲项目尚未发送的问题')
    await act('r-file')
    assert.ok(await last('pickFiles'))
    await push({type:'pickedFiles',paths:[A+'\\岩相表.txt']})
    await p.waitForSelector('#startFiles button')
    await newRoom(group(rows[2].id),B)
    assert.equal(await p.locator('#startFiles button').count(),0)
    assert.equal(await p.locator('#roomGoal').inputValue(),'')
    await newRoom(group(rows[0].id),A)
    assert.equal(await p.locator('#roomGoal').inputValue(),'甲项目尚未发送的问题')
    assert.equal(await p.locator('#startFiles button').count(),1)
    const taskCount=(await posts()).length
    await menu(group(other.id),'task')
    await inspect(taskCount,C)
    await p.waitForSelector('#goal:visible')
    assert.equal(key(await p.locator('#picker').getAttribute('title')),key(C))

    await p.locator('#addProject').click()
    assert.ok(await last('pickFolder'))
    const count=(await posts()).length
    await push({type:'folder',path:blank,draft:''})
    await inspect(count,blank,true)
    const empty=named(basename(blank))
    await empty.waitFor()
    assert.equal(await empty.locator('.record').count(),0)
    assert.equal(await groups.count(),5)

    const alias='储层对比图集'
    await menu(group(rows[0].id),'rename')
    await p.locator('#projectAlias').fill(alias)
    await act('accept')
    await named(alias).waitFor()
    assert.equal(await named(alias).locator('.record').count(),2)
    assert.equal(await group(other.id).filter({hasText:alias}).count(),0)
    await named(alias).locator('.project-toggle').click()
    await rec(rows[0].id).waitFor({state:'hidden'})
    await boot(tasks)
    await empty.waitFor()
    assert.equal(await named(alias).count(),1)
    assert.ok(await rec(rows[0].id).isHidden(),'Collapsed state must survive a reload')
    await search(alias)
    await rec(rows[0].id).waitFor()
    assert.ok(await rec(other.id).isHidden())
    await search(basename(A))
    await rec(rows[0].id).waitFor()
    await rec(other.id).waitFor()
    await search('')
    await rec(rows[0].id).waitFor({state:'hidden'})
    await named(alias).locator('.project-toggle').click()
    await rec(rows[0].id).waitFor()
    await newRoom(empty,blank)
    await menu(empty,'pin')
    assert.ok((await groups.first().innerText()).includes(basename(blank)))
    await menu(empty,'pin')

    // Filing a standalone discussion is a local display choice only.
    const fileTo=async(id,name)=>{
      await rec(id).hover()
      await rec(id).locator('..').locator('.thread-file').click()
      await act('session-file')
      await p.locator('#fileUnder').selectOption({label:name})
      await act('accept')
    }
    await fileTo(rows[4].id,alias)
    assert.equal(await named(alias).locator('.record').count(),3)
    await boot(tasks)
    assert.equal(await named(alias).locator('.record').count(),3)
    await open(rows[4])
    assert.ok((await p.locator('#context').innerText()).includes('独立讨论'))
    assert.equal(await p.locator('#dock [data-action=r-file]').count(),0)
    await fileTo(rows[4].id,'独立讨论')
    assert.equal(await standalone.locator('.record').count(),2)
    await menu(empty,'remove')
    await act('accept')
    await boot(tasks)
    assert.equal(await empty.count(),0)

    // Cancelling a picker or failing inspection must not silently change the active project.
    await newRoom(group(rows[0].id),A)
    await p.locator('#addProject').click()
    await push({type:'folder',path:'',draft:''})
    assert.equal(key(await p.locator('#roomFolder').getAttribute('title')),key(A))
    await group(rows[2].id).locator('.project-new').click()
    await push({type:'error',request:(await last('inspect')).request,message:'目录不可用'})
    assert.equal(key(await p.locator('#roomFolder').getAttribute('title')),key(A))
    await group(rows[2].id).locator('.project-new').click()
    const stale=(await last('inspect')).request
    await open(other)
    await push({type:'project',cwd:B,repo:{git:false},request:stale})
    assert.equal(await p.locator('#headline').innerText(),other.title)

    // Inert marker tags must stay text in both project/record labels and message bodies.
    const marker='<b data-ui-marker>对照</b>'
    const special=room(9,'D:\\Studies\\资料集','整理'+marker)
    special.project=marker
    await boot([...tasks,special])
    assert.ok((await rec(special.id).textContent()).includes(marker))
    await menu(group(special.id),'rename')
    await p.locator('#projectAlias').fill('目录'+marker)
    await act('accept')
    assert.ok((await p.locator('#history').textContent()).includes('目录'+marker))
    const sample=discussion(special)
    sample.entries[0].text=marker
    await push({type:'task',task:sample,select:true,busy:null})
    assert.ok((await p.locator('#chat').textContent()).includes(marker))
    assert.equal(await p.locator('[data-ui-marker]').count(),0)
    await checkMessages()
    assert.deepEqual(errors,[])
    console.log('PASS · project grouping, independent rooms, directory identity, drafts, attachment isolation, project actions, alias and collapse persistence, search, escaping, two sizes and both themes')
  }catch(e){
    console.error(errors)
    throw e
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
