'use strict'
// Offline fixture only. A synthetic bridge verifies the rendered message in a real browser.
// The page receives fake clipboard functions; the Windows clipboard is never written.
const {chromium}=require('playwright')
const edgeExecutable=require('./edge.cjs')()
const {strict:assert}=require('node:assert')
const path=require('node:path'),fs=require('node:fs')
const qa=path.resolve('.qa/rich-test')
const pages=path.resolve(process.env.RESONANCE_READ_PAGES||path.join(__dirname,'../public'))
fs.mkdirSync(qa,{recursive:true})
process.env.TEMP=process.env.TMP=process.env.TMPDIR=qa

;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:edgeExecutable,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  const errors=[],requests=[]
  try{
    const p=await browser.newPage({viewport:{width:1150,height:850},locale:'zh-CN',colorScheme:'light',serviceWorkers:'block'})
    const head='<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\'; img-src \'self\'; base-uri \'none\'; form-action \'none\'; object-src \'none\'">'+
      ['style','room','rich'].map(s=>'<link rel="stylesheet" href="'+s+'.css">').join('')+
      '<script defer src="marked.umd.js"></script><script defer src="rich.js"></script>'
    const body='<body class="inRoom"><aside id="rail"></aside><main><div id="thread"><div class="transcript"><div id="feed"><div id="chat">'+
      '<article class="r-message r-ai"><div class="r-post"><div class="r-meta"><b>Codex</b>独立观点</div><div id="content" class="r-bubble body"></div></div></article>'+
      '</div></div></div></div></main><dialog id="modal"></dialog></body>'
    p.setDefaultTimeout(4000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin==='https://duo.local'&&u.pathname==='/')return r.fulfill({body:'<!doctype html><html lang="zh-CN"><head>'+head+'</head>'+body+'</html>',contentType:'text/html; charset=utf-8'})
      if(u.origin==='https://duo.local'&&u.pathname==='/favicon.ico')return r.fulfill({status:204})
      if(u.origin==='https://duo.local'&&/^\/(?:(?:style|room|rich)\.css|(?:marked\.umd|rich)\.js)$/.test(u.pathname))
        return r.fulfill({path:path.join(pages,u.pathname.slice(1))})
      requests.push(r.request().url());return r.abort()
    })
    await p.goto('https://duo.local/')
    const show=text=>p.evaluate(value=>document.getElementById('content').innerHTML=Rich.format(value),text)
    const messages=[
      '## 比较每一口井的预测误差',
      '',
      '先固定**测试井**，再计算其余两口井的样本中位数。这样可以把模型与一个简单、可重复的参照方法进行比较。',
      '',
      '| 留作测试 | 用于训练 | 检查内容 |',
      '| :--- | :---: | :--- |',
      '| 甲井 | 乙、丙 | 检查分布差异 |',
      '| 乙井 | 甲、丙 | 检查深度覆盖 |',
      '| 丙井 | 甲、乙 | 检查样品数量 |',
      '',
      '### 如何比较',
      '分别计算每口井的 $\\mathrm{MAE}$，并报告对应的样本数 $n$。',
      '',
      '$$\\mathrm{MAE}=\\frac{1}{n}\\sum_{i=1}^{n}\\left| y_i - \\hat{y}_i \\right|$$',
      '',
      '1. 比较每一口测试井的误差。',
      '2. 检查最差的一口井，找出主要误差来自哪些井段。',
      '',
      '> 这是示意方法。三口井的结果不足以确定第四口井的表现。'
    ].join('\n')
    await show(messages)
    const q=s=>p.locator('#content').locator(s)
    assert.equal(await q('h2').count(),1)
    assert.equal(await q('h3').count(),1)
    assert.equal(await q('strong').innerText(),'测试井')
    assert.equal(await q('table td').count(),9)
    assert.equal(await q('table td.rich-center').count(),3)
    assert.equal(await q('ol>li').count(),2)
    assert.equal(await q('math').count(),3)
    assert.equal(await q('math mfrac').count(),1)
    assert.equal(await q('math msubsup').count(),1)
    assert.equal(await q('math mover').count(),1)
    assert.equal(await q('blockquote').count(),1)
    for(const [w,h,theme] of [[1150,850,'light'],[850,620,'dark']]){
      await p.setViewportSize({width:w,height:h})
      await p.evaluate(t=>document.documentElement.dataset.theme=t,theme)
      await p.evaluate(()=>document.fonts.ready)
      await p.screenshot({path:path.join(qa,'rich-'+theme+'.png'),animations:'disabled',caret:'hide'})
      assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('main,#thread,#feed,#chat,.r-post,.r-bubble,.rich-message,.rich-formula')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className||e.id)),[])
    }
    await show('A\nB\n\nC\n\n\nD\n\n---\n\n- 附件\n  - 细节\n\n~~~xml\n<script>go()</script>\n~~~')
    assert.equal(await q('.rich-p br').count(),1)
    assert.equal(await q('.rich-extra br').count(),1)
    assert.equal(await q('hr').count(),1)
    assert.equal(await q('ul ul li').count(),1)
    assert.equal(await q('pre code').innerText(),'<script>go()</script>')
    await show('$$\n\\sqrt[3]{X_1}+\\frac{\\Delta t}{3}+\\alpha^2\\times 0.5\n$$\n\n\\(R^2\\)\n\n\\[x\\leq y\\]\n\n$\\begin{align}1&=1\\end{align}$')
    assert.equal(await q('mroot').count(),1)
    assert.equal(await q('msup').count(),2)
    assert.equal(await q('math').count(),3)
    assert.match(await q('.rich-raw').first().textContent(),/\\begin\{align\}/)
    await show('|'+Array(16).fill('很长的标签').join('|')+'|\n|'+Array(16).fill('---').join('|')+'|\n|'+Array(16).fill('1000').join('|')+'|\n\n$$'+('R_1+').repeat(75)+'1$$\n\n~~~txt\n'+('x'.repeat(1400))+'\n~~~')
    assert(await q('.rich-table').evaluate(e=>e.scrollWidth>e.clientWidth))
    assert(await q('.rich-display').evaluate(e=>e.scrollWidth>e.clientWidth))
    assert(await p.locator('#feed').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    const raw='<img src=x onerror="window.fail=1"> <iframe src="/hidden"></iframe>\n\n![remote](https://example.invalid/image.png) [跳转](javascript:alert(1))\n\n<script>alert(0)</script>\n\n$\\text{<script>bad</script>}$ $x^{1}<y$'
    await show(raw)
    assert.equal(await q('img,iframe,a,video,audio,script,svg,object,form,style,button').count(),0)
    assert.match(await p.locator('#content').innerText(),/<img src=x/)
    assert.match(await p.locator('#content').innerText(),/https:\/\/example.invalid/)
    await show('$'+'{'.repeat(100)+'x'+'}'.repeat(100)+'$')
    assert.equal(await q('math').count(),0)
    await show('a'.repeat(93000)+'<img src=x>')
    assert.equal(await q('img').count(),0)
    const models=await p.evaluate(()=>{
      window.task={models:{codex:'current-model'},calls:[{who:'agy',model:'test/provider-model'},{who:'codex',model:'other-model'},{who:'claude',model:'claude-history'}]}
      window.tasks=[{models:{agy:'previously-selected',claude:'claude-project'}}]
      Rich.rememberModels({codex:'test:stable',agy:'sk-LESS_THAN_REAL_TOKEN',claude:'test/recent-claude'})
      Rich.rememberModels({codex:'test:stable'})
      const dialog=document.getElementById('modal')
      dialog.innerHTML=Rich.modelPicker('codexModel','test:stable','codex')+Rich.modelPicker('agyModel','" onfocus="fake','agy')+
        Rich.modelPicker('claudeModel','','claude')
      dialog.showModal()
      return [...dialog.querySelectorAll('datalist')].map(d=>[...d.options].map(o=>o.value))
    })
    assert.deepEqual(models,[['test:stable','current-model','other-model'],['test/provider-model','previously-selected'],
      ['test/recent-claude','claude-history','claude-project']])
    assert.equal(await p.locator('input[onfocus]').count(),0)
    await p.locator('[data-rich-default=codexModel]').click()
    assert.equal(await p.locator('#codexModel').inputValue(),'')
    await p.locator('#codexModel').fill('my-custom-name')
    assert.equal(await p.locator('#codexModel').inputValue(),'my-custom-name')
    assert.equal(await p.evaluate(()=>Rich.title('请帮我比较甲井和乙井的误差。后续要求')), '比较甲井和乙井的误差')
    for(const label of ['Claude Code','Claude','Codex','Antigravity','agy','全体','双方','所有人']){
      assert.equal(await p.evaluate(label=>Rich.title('@'+label+' 请比较不同岩相。'),label),'比较不同岩相')
    }
    const copied=await p.evaluate(async()=>{
      const output=[]
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>output.push(value)}})
      await Rich.copy('粘贴 **原文**')
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:null})
      document.execCommand=cmd=>{
        if(cmd!=='copy')throw Error('Unexpected command')
        output.push(document.activeElement.value);return true
      }
      await Rich.copy('公式 $x^2$')
      output.push(document.querySelectorAll('.rich-copy-field').length)
      return output
    })
    assert.deepEqual(copied,['粘贴 **原文**','公式 $x^2$',0])
    assert.deepEqual(errors,[])
    assert.deepEqual(requests,[])
    console.log('PASS · local Markdown, isolated links, MathML and raw fallback, wide tables, long formulas, clipboard mocks, user-entered model history and defaults')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
