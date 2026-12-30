'use strict'
// Offline provider/team contract. Registration changes are local test fixtures only.
const {chromium}=require('playwright')
const executablePath=require('./edge.cjs')()
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs')
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
const qa=path.resolve('.qa');fs.mkdirSync(qa,{recursive:true})
for(const v of ['TEMP','TMP','TMPDIR'])process.env[v]=qa
const cli=['agy','codex','claude']
const apis=Array.from({length:12},(_,i)=>'api_'+(i+1).toString(16).padStart(32,'0'))
const [a,b,c,d]=apis
const team=[...cli,a,b,c]
const denied={project:false,web:false,sharedMemory:false,memberMemory:false,history:false}
;(async()=>{
  const browser=await chromium.launch({executablePath,headless:true,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  const errors=[]
  try{
    const p=await browser.newPage({locale:'zh-CN',colorScheme:'light',serviceWorkers:'block',viewport:{width:1300,height:820}})
    p.setDefaultTimeout(4500)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin==='https://duo.local'){
        if(u.pathname==='/favicon.ico')return r.fulfill({status:204})
        if(u.pathname==='/')return r.fulfill({contentType:'text/html; charset=utf-8',body:
          '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
          ['style','room','members','rich','modes','teams'].map(name=>'<link rel="stylesheet" href="'+name+'.css">').join('')+
          ['rich','modes','teams'].map(name=>'<script defer src="'+name+'.js"></script>').join('')+
          '</head><body><dialog id="modal"></dialog></body></html>'})
        if(/^\/(?:(?:style|room|members|rich|modes|teams)\.css|(?:rich|modes|teams)\.js|(?:agy|claude|codex)\.svg)$/.test(u.pathname))
          return r.fulfill({path:path.join(pages,u.pathname.slice(1))})
      }
      errors.push('Unexpected '+u.pathname);return r.abort()
    })
    await p.addInitScript(()=>{
      const el=id=>document.getElementById(id)
      window.$=el
      window.ProjectPath='D:\\Test\\A'
      window.Projects={keyOf:path=>String(path||'').toLowerCase()}
      window.task=null;window.busy=null;window.sent=[]
      window.toast=s=>{window.lastToast=s}
      window.send=(type,m)=>window.sent.push({type,...m})
      window.esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
      window.icon=()=>'<span></span>'
      window.ava=id=>'<span class="ava">'+(id.startsWith('api_')?'◎':'<img alt="" src="'+id+'.svg">')+'</span>'
      window.names={agy:'Antigravity',codex:'Codex',claude:'Claude Code'}
      window.monitors=()=>{}
      window.Room={visible:()=>true,currentFolder:()=>window.ProjectPath,refresh:()=>{}}
      window.modal=(title,body,cb,ok)=>{
        const box=el('modal')
        box.innerHTML='<h2>'+title+'</h2><div class="dialogBody">'+body+'</div><footer><button data-action="dismiss">取消</button>'+
          '<button data-action="accept" class="primary">'+(ok||'知道了')+'</button></footer>'
        box.onclick=e=>{
          if(!e.target.dataset.action)return
          const yes=e.target.dataset.action==='accept'
          box.close();if(yes)cb?.()
        }
        if(!box.open)box.showModal()
      }
    })
    await p.goto('https://duo.local/')
    const el=id=>p.locator('#'+id)
    const hit=cmd=>p.locator('[data-team="'+cmd+'"]').click()
    const accept=()=>p.locator('#modal footer [data-action=accept]').click()
    const reject=()=>p.keyboard.press('Escape')
    const add=id=>p.locator('[data-team-add="'+id+'"]').click()
    const view=id=>p.locator('[data-team-view="'+id+'"]').click()
    const remove=id=>p.locator('[data-team-remove="'+id+'"]').click()
    const open=()=>p.evaluate(()=>Teams.open(task))
    const storage=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('resonance.team.presets.v1')))
    const shape=async key=>{
      await p.mouse.move(0,0)
      const bad=await p.evaluate(()=>[...document.querySelectorAll('dialog,.dialogBody,.teams-columns,#teamsRoster,#teamsEditor,#teamsProfile,.teams-candidates,.teams-member,.mode-roles,.modes-grid,#compareBody,.mode-angle,.mode-compare section')].filter(e=>{
        const rect=e.getBoundingClientRect()
        return e.clientWidth&&(e.scrollWidth>e.clientWidth+3||rect.right>innerWidth+2||rect.left< -1)
      }).map(e=>e.id||e.className))
      if(process.env.RESONANCE_SHOTS)await p.screenshot({path:path.join(qa,'provider-teams-'+key+'.png'),animations:'disabled',caret:'hide'})
      assert.deepEqual(bad,[],key)
    }
    // Existing CLI preferences may be hydrated before any providers are registered.
    assert.equal(await p.evaluate(()=>Teams.rights(ProjectPath,'codex').web),true)
    assert.equal(await p.evaluate(()=>Teams.rights(ProjectPath,'claude').web),false)
    await p.evaluate(({apis,cli})=>{
      window.roster=[...cli]
      window.profiles=apis.map((id,i)=>({id,name:['证据复核','模型对照','论文审阅','另一个服务'][i]||'文献研究服务候选成员编号'+i,
        model:'默认模型/版本:1',baseUrl:'https://private.invalid/demo',hasKey:true,kind:'mock'}))
      window.Providers={
        is:id=>/^api_[a-f0-9]{32}$/.test(id),get:id=>profiles.find(p=>p.id===id)||null,list:()=>profiles,
        models:()=>['默认模型/版本:1','组织/模型:开发版','_本地:1','bad//entry','test/../entry','https://private.invalid/','a b','<img src=x>']
      }
      window.Members={
        get ids(){return [...cli,...profiles.map(p=>p.id)]},
        selected:t=>[...(t?.members||roster)],remember:(_,ids)=>{window.roster=[...ids]},hero:()=>{}
      }
      window.format=value=>Rich.format(value)
    },{apis,cli})
    assert.deepEqual(await p.evaluate(id=>Teams.rights(ProjectPath,id),a),denied)
    await open()
    assert.equal(await p.locator('[data-team-add]').count(),12)
    await el('teamsFilter').fill('证据')
    assert.equal(await p.locator('[data-team-add]:visible').count(),1)
    await add(a)
    for(const field of Object.keys(denied))assert.equal(await el('team-'+field).isChecked(),false)
    assert.ok(await el('team-web').isDisabled())
    assert.match(await el('teamsProfile').innerText(),/文本摘录/)
    assert.match(await el('teamModel').getAttribute('placeholder'),/默认模型\/版本:1/)
    assert.deepEqual(await p.locator('#teamModel-history option').evaluateAll(opts=>opts.map(o=>o.value)),['默认模型/版本:1','组织/模型:开发版','_本地:1'])
    await el('teamPosition').fill('统计复核')
    await el('teamRole').fill('核对每口井的数据量和误差计算。')
    await el('teamModel').fill('组织/模型:开发版')
    await el('team-project').check()
    await el('team-memberMemory').check()
    await add(b);await add(c)
    assert.ok(await p.locator('[data-team-add="'+d+'"]').isDisabled())
    await view(a)
    await shape('editor')
    await hit('save')
    await el('teamPresetName').fill('六人评议')
    await accept()
    const preset=(await storage())[0]
    assert.deepEqual(preset.members,team)
    assert.deepEqual(preset.access[a],{...denied,project:true,memberMemory:true})
    assert.deepEqual(preset.access[b],denied)
    assert.equal(preset.models[a],'组织/模型:开发版')
    assert.equal(preset.models[b],'')
    assert.doesNotMatch(JSON.stringify(preset),/baseUrl|private\.invalid|hasKey|默认模型|证据复核|D:\\/)
    await accept()
    assert.ok(await p.locator('#modal footer [data-action=accept]').isDisabled())
    assert.match(await el('teamsReview').innerText(),/API 服务会收到/)
    await el('teamConsent').check();await accept()
    const current=await p.evaluate(()=>({ids:Members.selected(),config:Teams.payload(ProjectPath),roles:Modes.payload(ProjectPath,null,'both').roles,models:Teams.models(ProjectPath,roster)}))
    assert.deepEqual(current.ids,team)
    assert.equal(current.roles[a],'核对每口井的数据量和误差计算。')
    assert.equal(current.config.access[a].project,true)
    assert.equal(current.config.access[a].web,false)
    assert.equal(current.models[b],'')
    assert.equal(await p.evaluate(()=>Rich.title('@证据复核 帮我核对误差。')),'核对误差')
    await p.setViewportSize({width:850,height:620})
    await p.evaluate(()=>{document.documentElement.dataset.theme='dark';Modes.open(null,ProjectPath)})
    assert.equal(await p.locator('.mode-angle').count(),6)
    await el('discussionMode').selectOption('debate')
    await el('modeRounds').selectOption('5')
    assert.match(await el('modeAutoHelp').innerText(),/最多调用 30 次/)
    await shape('roles')
    await accept()
    await open()
    await view(c)
    await shape('narrow')
    await remove(c)
    await shape('candidates')
    await reject()
    // The same name with a different ID cannot silently recover another profile's settings.
    await p.evaluate(({a,d})=>{
      window.profiles=profiles.filter(p=>p.id!==a)
      profiles.find(p=>p.id===d).name='证据复核'
      window.roster=['codex','agy']
    },{a,d})
    assert.deepEqual(await p.evaluate(id=>Teams.rights(ProjectPath,id),d),denied)
    assert.deepEqual(await p.evaluate(id=>Teams.rights(ProjectPath,id),a),denied)
    await open()
    await el('teamsPreset').selectOption('六人评议')
    await hit('load')
    assert.match(await el('teamsHint').innerText(),/已移除/)
    assert.equal(await p.locator('[data-team-view]').count(),2)
    await reject()
    await p.evaluate(({team,a})=>{
      const rows=['逐井核对误差。','分岩相比较样品覆盖。','检查图表与正文。','避免把样本条数当成独立井数。','准备中位数基线。','保留证据不足的结论。']
      window.task={id:'room:demo',mode:'room',cwd:ProjectPath,state:'listening',members:team,memberNames:{[a]:'历史复核组'},
        entries:team.map((who,i)=>({who,round:1,kind:'answer',text:rows[i]})),calls:[]}
      Modes.compare(task)
    },{team,a})
    assert.equal(await p.locator('#compareBody section').count(),6)
    assert.match(await p.locator('[data-speaker="'+a+'"]').innerText(),/历史复核组（已移除）/)
    await shape('compare')
    await p.setViewportSize({width:1310,height:840})
    await shape('wide')
    await accept()
    await open()
    assert.match(await el('teamsHint').innerText(),/已移除/)
    await remove(a)
    await accept();await accept()
    const sent=await p.evaluate(()=>window.sent)
    assert.equal(sent.length,1)
    assert.equal(sent[0].type,'room.settings')
    assert.ok(!sent[0].members.includes(a))
    assert.deepEqual(errors,[])
    console.log('PASS · service IDs, private defaults, six-member roles and comparison, selectable aliases, stale preset isolation, layouts and no network')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
