'use strict'
// Actual page, task coordinator, work copies, SQLite and writeback. Only the
// folder picker and CLI clients are fixtures. No accounts or remote services.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {chromium}=require('playwright')
const executablePath=require('./edge.cjs')()
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
;(async()=>{
  const {Workspace}=await import('../workflow.mjs')
  const parent=fs.realpathSync.native(os.tmpdir())
  const root=fs.mkdtempSync(path.join(parent,'rs-parallel-ui-'))
  const project=path.join(root,'复核案例'),db=path.join(root,'synthetic.sqlite')
  fs.mkdirSync(project)
  const common='编号.csv',extra='复核.md',skip='未选.txt'
  const original=Buffer.from('\uFEFF序号,样品\r\n001,甲\r\n')
  const versions={codex:'序号,样品\n002,甲\n',claude:'序号,样品\n003,甲\n'}
  const note='合成对照说明'
  fs.writeFileSync(path.join(project,common),original)
  function checkProject(applied=false){
    assert.deepEqual(fs.readdirSync(project).sort(),(applied?[common,extra]:[common]).sort())
    assert.deepEqual(fs.readFileSync(path.join(project,common)),applied?Buffer.from(versions.codex):original)
    if(applied)assert.equal(fs.readFileSync(path.join(project,extra),'utf8'),note)
  }
  const copies=new Map(),reviewed=[],errors=[],requests=[],gate=Promise.withResolvers()
  let browser,host,current,timer,queue=Promise.resolve()
  try{
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run']})
    const p=await browser.newPage({locale:'zh-CN',serviceWorkers:'block',colorScheme:'dark',viewport:{width:1280,height:840}})
    p.setDefaultTimeout(20000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.route('**/*',r=>{
      const url=new URL(r.request().url())
      if(url.origin==='https://duo.local'&&url.pathname==='/favicon.ico')return r.fulfill({status:204})
      const file=path.resolve(pages,decodeURIComponent(url.pathname.slice(1)))
      if(url.origin!=='https://duo.local'||!file.startsWith(pages+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){
        errors.push('Unexpected resource '+url.pathname)
        return r.abort()
      }
      return r.fulfill({path:file})
    })
    await p.addInitScript(()=>{
      window.chrome||={}
      window.chrome.webview={postMessage:m=>{void window.toHost(m)},addEventListener:(_,fn)=>window.fromHost=data=>fn({data})}
    })
    const push=m=>{
      const frozen=structuredClone(m)
      if(m.type==='task')current=frozen.task
      if(m.type==='error'||m.type==='fatal')errors.push(m.message)
      queue=queue.then(()=>p.evaluate(data=>window.fromHost(data),frozen))
    }
    const runAgent=async a=>{
      const id=a.agent
      assert.ok(Object.hasOwn(versions,id))
      if(a.phase==='execute'){
        assert.deepEqual(a.execution,{approved:true,root:a.cwd,executor:id})
        assert.equal(path.dirname(fs.realpathSync.native(a.cwd)),parent)
        assert.ok(!a.prompt.includes(project)&&!copies.has(id))
        copies.set(id,a.cwd)
        if(copies.size===2)gate.resolve()
        else timer=setTimeout(()=>gate.reject(Error('Writers did not overlap')),15000)
        await gate.promise
        clearTimeout(timer)
        assert.equal(new Set(copies.values()).size,2)
        checkProject()
        assert.deepEqual(fs.readdirSync(a.cwd),[common])
        assert.deepEqual(fs.readFileSync(path.join(a.cwd,common)),original)
        fs.writeFileSync(path.join(a.cwd,common),versions[id])
        fs.writeFileSync(path.join(a.cwd,id==='codex'?skip:extra),id==='codex'?'不应写回':note)
        a.onEvent({kind:'progress',text:'已生成候选材料。'})
        checkProject()
        return '已在副本中生成两项改动。'
      }
      assert.equal(a.phase,'review')
      assert.equal(a.cwd,project)
      assert.ok(!a.execution)
      checkProject(true)
      const own=id==='codex'?common:extra,assigned=id==='codex'?extra:common
      assert.ok(a.prompt.includes(assigned))
      for(const excluded of [own,skip,'不应写回','上位验收意见'])assert.ok(!a.prompt.includes(excluded))
      const content=fs.readFileSync(path.join(a.cwd,assigned),'utf8')
      assert.equal(content,id==='codex'?note:versions.codex)
      reviewed.push([id,assigned])
      a.onEvent({kind:'activity',text:'读取完成',readPath:assigned,evidence:true})
      return '上位验收意见 · 核对通过'
    }
    const boot=()=>new Workspace(db,push,{detect:()=>({codex:'mock',claude:'mock',agy:'mock'}),runAgent})
    host=boot()
    const jobs=new Set()
    await p.exposeFunction('toHost',async m=>{
      requests.push(m)
      if(m.type==='update.status')return
      if(m.type==='pickFolder')return push({type:'folder',path:project,draft:''})
      const job=host.handle(m)
      jobs.add(job)
      try{await job}finally{jobs.delete(job)}
    })
    const wait=selector=>p.waitForSelector(selector)
    const drain=async()=>{await Promise.all([...jobs]);await queue}
    const restart=async()=>{await drain();host.close();host=boot();await p.reload()}
    const act=k=>p.locator('[data-action="'+k+'"]:visible').first().click()
    const file=k=>p.locator('[data-workspace="'+k+'"]:visible').first().click()
    const accept=p.locator('#modal footer [data-action=accept]')
    const writes=()=>requests.filter(m=>m.type==='workspace'&&m.action==='apply')
    await p.goto('https://duo.local/index.html')
    await wait('#roomGoal')
    await act('new')
    await act('pick')
    await wait('#picker.selected')
    await p.fill('#goal','分别核对编号，最后人工选择同一文件的版本。')
    await act('parallel-new')
    await p.uncheck('[name=parallelMember][value=agy]')
    for(const [id,reviewer] of [['codex','claude'],['claude','codex']]){
      await p.check('[name=parallelMember][value="'+id+'"]')
      await p.fill('[data-p-text="'+id+'"]','从 '+id+' 的角度复核一条编号。')
      await p.selectOption('[data-p-review="'+id+'"]',reviewer)
    }
    await accept.click()
    await wait('[data-action=parallel-approve]')
    assert.equal(current.state,'parallelPlan')
    assert.equal(current.parallel.jobs.length,2)
    assert.equal(copies.size,0)
    await act('parallel-approve')
    await act('dismiss')
    assert.equal(copies.size,0)
    await act('parallel-approve')
    await accept.click()
    await wait('[data-action=parallel-merge]')
    await drain()
    assert.equal(current.state,'parallelResults')
    assert.equal(current.parallel.summary.conflicts.length,1)
    assert.equal(current.parallel.summary.rows.length,2)
    assert.equal(copies.size,2)
    assert.ok([...copies.values()].every(folder=>!fs.existsSync(folder)))
    checkProject()
    await restart()
    await wait('[data-action=parallel-merge]')
    await act('parallel-merge')
    assert.ok(await accept.isDisabled())
    for(const [id,marker] of [['claude','003,甲'],['codex','002,甲']]){
      await p.click('[data-p-variant="'+id+'"]')
      await p.locator('#parallelDiff').getByText(marker,{exact:true}).waitFor()
      assert.match(await p.locator('#parallelDiff').innerText(),/001,甲/)
    }
    await p.click('[data-p-choice=codex]')
    await accept.click()
    await wait('[data-action=workspace-preview]')
    await drain()
    assert.deepEqual(requests.findLast(m=>m.type==='parallel'&&m.action==='merge').choices,{[common]:'codex'})
    assert.equal(current.preview.rows.length,3)
    assert.equal(writes().length,0)
    checkProject()
    await restart()
    await act('workspace-preview')
    await wait('#workspaceLines')
    assert.equal(await p.locator('[data-ws-index]:checked').count(),0)
    await p.locator('[data-workspace=diff]').filter({hasText:common}).click()
    await p.locator('#workspaceLines .added').filter({hasText:'002,甲'}).waitFor()
    assert.ok(!(await p.locator('#workspaceLines').innerText()).includes('003,甲'))
    for(const rel of [common,extra])await p.getByRole('checkbox',{name:'选择 '+rel,exact:true}).check()
    await file('confirm')
    assert.match(await p.locator('.workspace-confirm').innerText(),/未勾选的 1 项/)
    assert.equal(writes().length,0)
    assert.deepEqual(reviewed,[])
    checkProject()
    await file('apply')
    await wait('#dock [data-action=review]')
    await drain()
    assert.equal(current.state,'reviewed')
    assert.deepEqual(writes()[0].selected.sort(),[common,extra].sort())
    checkProject(true)
    assert.deepEqual(reviewed.sort(),[['claude',common],['codex',extra]])
    const evidence=current.entries.filter(e=>e.step?.phase==='review')
    assert.equal(evidence.length,2)
    assert.ok(evidence.every(e=>e.step.evidence&&e.step.readFiles.length===1))
    await restart()
    await wait('#dock [data-action=review]')
    await act('workspace')
    await wait('#workspaceFiles [data-workspace=file]')
    await file('history')
    await wait('[data-workspace=undo]')
    await file('undo')
    await wait('#workspaceLines')
    await file('confirm')
    await file('apply')
    await wait('#workspaceFiles [data-workspace=file]')
    await drain()
    assert.equal(writes().length,2)
    assert.deepEqual(writes()[1].selected.sort(),[common,extra].sort())
    checkProject()
    assert.equal(reviewed.length,2)
    assert.deepEqual(errors,[])
    console.log('PASS · parallel board, independent copies, conflict selection, selective preview, cross-review and byte-exact restore across restarts')
  }catch(e){
    console.error('Parallel UI diagnostics',current?.state,current?.parallel?.error,errors,current?.parallel?.jobs.map(j=>[j.agent,j.status,j.error]))
    throw e
  }finally{
    clearTimeout(timer)
    await browser?.close()
    host?.close()
    const real=fs.realpathSync.native(root)
    if(path.dirname(real)===parent&&/^rs-parallel-ui-[\w-]+$/.test(path.basename(real)))fs.rmSync(real,{recursive:true})
  }
})().catch(e=>{console.error(e);process.exitCode=1})
