'use strict'
// End-to-end test of the real editor, file staging, approval, review and
// persisted undo. Only the AI responses and native folder picker are simulated.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const executablePath=require('./edge.cjs')()
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
;(async()=>{
  const {Workspace}=await import('../workflow.mjs')
  const temp=fs.realpathSync.native(os.tmpdir())
  const home=fs.mkdtempSync(path.join(temp,'res-files-flow-'))
  const db=path.join(home,'test.sqlite'),project=path.join(home,'记录核对')
  fs.mkdirSync(project)
  const first='sample.txt',second='other.txt'
  const before=Buffer.from('\uFEFF样品甲\r\n编号 011\r\n'),after=Buffer.from('\uFEFF样品甲\r\n编号 012\r\n')
  const unselected=Buffer.from('样品乙\n编号 020\n')
  const read=(root,rel)=>fs.readFileSync(path.join(root,rel))
  const assertOriginal=(a=before)=>{
    assert.deepEqual(read(project,first),a)
    assert.deepEqual(read(project,second),unselected)
    assert.deepEqual(fs.readdirSync(project).sort(),[second,first])
  }
  fs.writeFileSync(path.join(project,first),before)
  fs.writeFileSync(path.join(project,second),unselected)
  const events=[],requests=[],calls=[],errors=[]
  let browser,host,current,staged
  let queue=Promise.resolve()
  try{
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run']})
    const page=await browser.newPage({viewport:{width:1270,height:850},locale:'zh-CN',serviceWorkers:'block',colorScheme:'dark'})
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
    await page.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin==='https://duo.local'&&u.pathname==='/favicon.ico')return r.fulfill({status:204})
      const f=path.resolve(pages,decodeURIComponent(u.pathname.slice(1)))
      if(u.origin!=='https://duo.local'||!f.startsWith(pages+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
        errors.push('Unexpected resource '+u.pathname);return r.abort()
      }
      return r.fulfill({path:f})
    })
    await page.addInitScript(()=>{
      window.chrome||={}
      window.chrome.webview={postMessage:m=>{void window.postFiles(m)},addEventListener:(_,callback)=>window.displayFileEvent=data=>callback({data})}
    })
    const push=m=>{
      const copy=structuredClone(m)
      if(m.type==='task')current=copy.task
      if(m.type==='error'||m.type==='fatal')errors.push(m.message)
      events.push(copy)
      queue=queue.then(()=>page.evaluate(v=>window.displayFileEvent(v),copy))
    }
    const run=async a=>{
      calls.push(a.phase)
      if(a.phase==='execute'){
        assert.equal(a.agent,'codex')
        assert.equal(a.execution.approved,true)
        assert.equal(a.execution.root,a.cwd)
        const target=fs.realpathSync.native(a.cwd)
        assert.equal(target,a.cwd)
        assert.notEqual(target.toLowerCase(),project.toLowerCase())
        assert(!target.toLowerCase().startsWith(project.toLowerCase()+path.sep))
        assert.equal(path.basename(target).length>0,true)
        assert.deepEqual(read(target,first),before)
        assert.deepEqual(read(target,second),unselected)
        staged=target
        fs.writeFileSync(path.join(target,first),after)
        fs.writeFileSync(path.join(target,second),'不应写回的变更\n')
        assertOriginal()
        return '在工作副本中修改两份文件，请选择要应用的内容。'
      }
      assert.equal(a.cwd,project)
      assert.ok(!a.execution)
      if(a.phase==='review'){
        assertOriginal(after)
        assert.ok(a.prompt.includes(first))
        assert.ok(!a.prompt.includes('不应写回的变更'))
        a.onEvent({kind:'activity',text:'已读取文件',readPath:first,evidence:true})
        return '已核对写回的文件。'
      }
      assertOriginal()
      return '只查看样品编号，核对后按选择写回。'
    }
    const boot=()=>new Workspace(db,push,{detect:()=>({agy:'mock',codex:'mock',claude:'mock'}),runAgent:run})
    host=boot()
    const running=new Set()
    await page.exposeFunction('postFiles',async m=>{
      requests.push(m)
      if(m.type==='update.status')return
      if(m.type==='pickFolder')return push({type:'folder',path:project,draft:''})
      const job=host.handle(m)
      running.add(job)
      try{await job}finally{running.delete(job)}
    })
    const drain=async()=>{await Promise.all([...running]);await queue}
    const reboot=async()=>{
      await drain()
      host.close()
      host=boot()
      await page.reload()
    }
    const act=key=>page.locator('[data-action="'+key+'"]:visible').first().click()
    const ws=key=>page.locator('[data-workspace="'+key+'"]:visible').first().click()
    const wait=selector=>page.waitForSelector(selector)
    const close=async()=>{
      await page.keyboard.press('Escape')
      await page.waitForSelector('#modal[open]',{state:'hidden'})
    }
    const openButton=async key=>{
      await act(key)
      await wait('#workspaceFiles [data-workspace=file]')
      assert.equal(await page.locator('#workspaceFiles [data-workspace=file]').count(),2)
    }
    const writeRequests=()=>requests.filter(m=>m.type==='workspace'&&m.action==='apply')
    await page.goto('https://duo.local/index.html')
    await wait('#roomGoal')
    await act('new')
    await act('pick')
    await wait('#picker.selected')
    await openButton('workspace')
    await close()
    assert.deepEqual(calls,[])
    await page.fill('#goal','请核对两份文本的编号。')
    await act('create')
    await wait('#dock [data-action=execute]')
    assert.deepEqual(calls,['proposal','response'])
    assertOriginal()
    await act('execute')
    assert.match(await page.locator('#modal').innerText(),/副本/)
    await act('dismiss')
    assertOriginal()
    assert.deepEqual(calls,['proposal','response'])
    await act('execute')
    await act('accept')
    await wait('#dock [data-action=workspace-preview]')
    await drain()
    assert.equal(current.state,'preview')
    assert.equal(current.preview.rows.length,2)
    assert.ok(staged&&!fs.existsSync(staged))
    assertOriginal()
    assert.deepEqual(calls,['proposal','response','execute'])
    const pending=current.preview.id
    await reboot()
    await wait('#dock [data-action=workspace-preview]')
    assert.equal(current.preview.id,pending)
    await act('workspace-preview')
    await wait('#workspaceLines')
    assert.equal(await page.locator('[data-ws-index]:checked').count(),0)
    await page.locator('[data-workspace=diff]').filter({hasText:first}).click()
    await wait('#workspaceLines .added')
    assert.match(await page.locator('#workspaceLines').innerText(),/012/)
    await page.getByRole('checkbox',{name:'选择 '+first,exact:true}).check()
    await ws('confirm')
    assert.match(await page.locator('.workspace-confirm').innerText(),/未勾选的 1 项/)
    await ws('backPreview')
    await wait('#workspaceLines')
    assert.equal(writeRequests().length,0)
    assertOriginal()
    await ws('confirm')
    await ws('apply')
    await wait('#dock [data-action=review]')
    await drain()
    assertOriginal(after)
    assert.equal(current.state,'reviewed')
    assert.deepEqual(calls,['proposal','response','execute','review'])
    assert.deepEqual(writeRequests()[0].selected,[first])
    assert.equal(writeRequests()[0].taskId,current.id)
    assert.deepEqual(current.entries.findLast(e=>e.kind==='files').files,[first])
    assert.equal(current.entries.findLast(e=>e.step?.phase==='review').step.evidence,true)
    await reboot()
    await wait('#dock [data-action=review]')
    await page.locator('.project-head').first().hover()
    await act('project-more')
    await openButton('project-workspace')
    await close()
    await openButton('workspace')
    await ws('history')
    await wait('[data-workspace=undo]')
    const backup=events.findLast(e=>e.type==='workspace'&&e.action==='history').history[0]
    assert.deepEqual(backup.files,[first])
    await ws('undo')
    await wait('#workspaceLines .added')
    assert.match(await page.locator('#workspaceLines .added').first().innerText(),/011/)
    await ws('confirm')
    assert.match(await page.locator('.workspace-confirm').innerText(),/撤销/)
    assertOriginal(after)
    await ws('apply')
    await wait('#workspaceFiles [data-workspace=file]')
    await drain()
    assert.equal(writeRequests().length,2)
    assert.deepEqual(writeRequests()[1].selected,[first])
    assert.ok(!writeRequests()[1].taskId)
    assert.deepEqual(calls,['proposal','response','execute','review'])
    assertOriginal()
    assert.deepEqual(errors,[])
    console.log('PASS · live page, isolated SQLite and working copy, canceled approval, restored proposal, selective writeback, read-only review and persisted undo')
  }catch(e){
    console.error('Integration diagnostics',current?.state,errors,current?.entries?.filter(e=>e.kind==='warning').map(e=>e.title))
    throw e
  }finally{
    await browser?.close()
    host?.close()
    const actual=fs.realpathSync.native(home)
    if(path.dirname(actual)===temp&&/^res-files-flow-[\w-]+$/.test(path.basename(actual)))fs.rmSync(actual,{recursive:true})
  }
})().catch(e=>{console.error(e);process.exitCode=1})
