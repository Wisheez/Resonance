'use strict'
// Marked is used solely as a local lexer. Its HTML renderer is deliberately never called.
// Everything that comes from a message, model, or storage is written as escaped text.
const Rich=(()=>{
  const safe=s=>String(s??'').replace(/[&<>"']/g,ch=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[ch])
  const note=s=>{if(typeof toast==='function')toast(s)}
  const operators={
    times:'×',cdot:'⋅',div:'÷',pm:'±',mp:'∓',le:'≤',leq:'≤',ge:'≥',geq:'≥',ne:'≠',neq:'≠',
    approx:'≈',equiv:'≡',propto:'∝',sim:'∼',simeq:'≃',to:'→',rightarrow:'→',leftarrow:'←',
    Rightarrow:'⇒',leftrightarrow:'↔',Leftrightarrow:'⇔',infty:'∞',partial:'∂',nabla:'∇',
    in:'∈',notin:'∉',subset:'⊂',subseteq:'⊆',cup:'∪',cap:'∩',mid:'∣',vert:'|',lvert:'|',
    rvert:'|',Vert:'‖',lVert:'‖',rVert:'‖',langle:'⟨',rangle:'⟩',ldots:'…',cdots:'⋯',
    sum:'∑',prod:'∏',int:'∫',iint:'∬',oint:'∮',circ:'∘',degree:'°',forall:'∀',exists:'∃'
  }
  const letters={
    alpha:'α',beta:'β',gamma:'γ',delta:'δ',epsilon:'ϵ',varepsilon:'ε',zeta:'ζ',eta:'η',theta:'θ',
    vartheta:'ϑ',iota:'ι',kappa:'κ',lambda:'λ',mu:'μ',nu:'ν',xi:'ξ',pi:'π',rho:'ρ',varrho:'ϱ',
    sigma:'σ',tau:'τ',upsilon:'υ',phi:'ϕ',varphi:'φ',chi:'χ',psi:'ψ',omega:'ω',
    Gamma:'Γ',Delta:'Δ',Theta:'Θ',Lambda:'Λ',Xi:'Ξ',Pi:'Π',Sigma:'Σ',Upsilon:'Υ',Phi:'Φ',
    Psi:'Ψ',Omega:'Ω',ell:'ℓ'
  }
  // A bounded native MathML subset. Reject the whole expression rather than silently
  // dropping an unknown command, equation layout, unmatched brace or missing operand.
  function math(source){
    if(source.length>1600||!source.trim())throw Error('formula size')
    let at=0,count=0
    const reject=()=>{throw Error('unsupported formula')}
    function spaces(){while(at<source.length&&/\s/.test(source[at]))at++}
    function row(depth,until=''){
      if(depth>24)reject()
      let result=''
      while(true){
        spaces()
        if(at>=source.length||until&&source[at]===until)break
        const base=atom(depth)
        let low='',high=''
        spaces()
        while(source[at]==='^'||source[at]==='_'){
          const sub=source[at++]==='_'
          if(sub?low:high)reject()
          const arg=atom(depth+1,true)
          if(sub)low=arg
          else high=arg
          spaces()
        }
        if(low&&high)result+='<msubsup>'+base+low+high+'</msubsup>'
        else if(low)result+='<msub>'+base+low+'</msub>'
        else if(high)result+='<msup>'+base+high+'</msup>'
        else result+=base
      }
      if(until&&source[at++]!==until)reject()
      return '<mrow>'+result+'</mrow>'
    }
    function atom(depth,one=false){
      spaces()
      if(++count>620||depth>24||at>=source.length)reject()
      const ch=source[at++]
      if(ch==='{')return row(depth+1,'}')
      if(ch==='\\'){
        const m=/^(?:[a-zA-Z]+|[{}_%| ,:;])/.exec(source.slice(at))
        if(!m)reject()
        const cmd=m[0];at+=cmd.length
        const arg=()=>atom(depth+1,true)
        if(/^(?:dfrac|tfrac|frac)$/.test(cmd))return '<mfrac>'+arg()+arg()+'</mfrac>'
        if(cmd==='sqrt'){
          spaces()
          if(source[at]==='['){at++;const root=row(depth+1,']');return '<mroot>'+arg()+root+'</mroot>'}
          return '<msqrt>'+arg()+'</msqrt>'
        }
        if(cmd==='left'||cmd==='right')return arg()
        if(/^(?:bar|overline|hat|widehat|tilde|vec|dot)$/.test(cmd)){
          const accent={bar:'¯',overline:'¯',hat:'^',widehat:'^',tilde:'~',vec:'→',dot:'˙'}[cmd]
          return '<mover accent="true">'+arg()+'<mo>'+accent+'</mo></mover>'
        }
        if(/^(?:text|mathrm|operatorname|textrm|mathbf|mathit)$/.test(cmd)){
          const text=/^\s*\{([^{}\\]*)\}/.exec(source.slice(at))
          if(!text)reject()
          at+=text[0].length
          const val=safe(text[1])
          if(cmd==='mathbf')return '<mtext class="rich-bold">'+val+'</mtext>'
          if(cmd==='mathit')return '<mtext class="rich-italic">'+val+'</mtext>'
          return '<mtext>'+val+'</mtext>'
        }
        if(/^(?:sin|cos|tan|cot|log|ln|exp|lim|arcsin|arccos|arctan|max|min|det|arg|sup|inf|mod)$/.test(cmd))
          return '<mi mathvariant="normal">'+cmd+'</mi>'
        if(/^(?:quad|qquad|,|;|:| )$/.test(cmd))return '<mspace width="'+(cmd==='quad'?'1em':cmd==='qquad'?'2em':'.23em')+'"></mspace>'
        if(Object.hasOwn(letters,cmd))return '<mi>'+letters[cmd]+'</mi>'
        if(Object.hasOwn(operators,cmd))return op(operators[cmd])
        if(/^[{}_%|]$/.test(cmd))return '<mo>'+cmd+'</mo>'
        reject()
      }
      if(/\d/.test(ch)){
        const digits=one?'':(/^\d*(?:\.\d+)?/.exec(source.slice(at))?.[0]||'')
        at+=digits.length
        return '<mn>'+ch+digits+'</mn>'
      }
      if(/^\p{Letter}$/u.test(ch))return '<mi>'+safe(ch)+'</mi>'
      if(/^[+\-=()<>[\]*/.,;:!|±×÷⋅≤≥≠≈∞∑∫−→∂′']$/.test(ch))return op(ch==='-'?'−':ch)
      reject()
    }
    function op(symbol){
      return (symbol==='|'||symbol==='‖'?'<mo stretchy="false">':'<mo>')+safe(symbol)+'</mo>'
    }
    return row(0)
  }
  function formula(token){
    try{
      const body=math(token.text)
      return '<span class="rich-formula'+(token.display?' rich-display':'')+'" title="'+safe(token.raw)+'">'+
        '<math display="'+(token.display?'block':'inline')+'">'+body+'</math></span>'
    }catch{return '<span class="rich-raw">'+safe(token.raw)+'</span>'}
  }
  const mathTokens=[
    {name:'equationBlock',level:'block',
      start:s=>s.search(/\n(?:\$\$|\\\[)/),
      tokenizer(src){
        const m=/^(?:\$\$([\s\S]{1,5000}?)\$\$|\\\[([\s\S]{1,5000}?)\\\])[ \t]*(?=\n|$)/.exec(src)
        if(m)return {type:'equationBlock',text:m[1]||m[2],raw:m[0],display:true}
      }},
    {name:'equation',level:'inline',
      start:s=>s.search(/\$|\\[([]/),
      tokenizer(src){
        const m=/^(?:\\\((.{1,2000}?)\\\)|\\\[([\s\S]{1,3000}?)\\\]|\$\$([\s\S]{1,3000}?)\$\$|\$(?![\s$])([^$\n]{1,2000}?\S|[^\s$])\$(?!\d))/.exec(src)
        if(m)return {type:'equation',text:m[1]||m[2]||m[3]||m[4],raw:m[0],display:!!(m[2]||m[3])}
      }}
  ]
  const lexer=globalThis.marked?.Marked?new globalThis.marked.Marked({
    gfm:true,breaks:true,extensions:mathTokens
  }):null
  function render(tokens,depth=0){
    if(depth>45)throw Error('markup nesting limit')
    const children=t=>render(t.tokens||[],depth+1)
    function cell(c,tag){
      const align=c.align==='right'?' rich-right':c.align==='center'?' rich-center':''
      return '<'+tag+' class="rich-cell'+align+'">'+children(c)+'</'+tag+'>'
    }
    return tokens.map(t=>{
      switch(t.type){
        case 'paragraph':return '<div class="rich-p">'+children(t)+'</div>'
        case 'text':return t.tokens?children(t):safe(t.text)
        case 'br':return '<br>'
        case 'space':{
          const extra=Math.max(0,(t.raw.match(/\n/g)||[]).length-2)
          return extra?'<span class="rich-extra">'+'<br>'.repeat(extra)+'</span>':''
        }
        case 'hr':return '<hr>'
        case 'heading':{
          const level=Math.max(1,Math.min(6,parseInt(t.depth,10)||3))
          return '<h'+level+'>'+children(t)+'</h'+level+'>'
        }
        case 'blockquote':return '<blockquote>'+children(t)+'</blockquote>'
        case 'codespan':return '<code>'+safe(t.text)+'</code>'
        case 'code':{
          const lang=(t.lang||'').split(/\s/)[0]
          return '<div class="rich-code">'+(lang?'<span>'+safe(lang.slice(0,45))+'</span>':'')+
            '<pre><code>'+safe(t.text)+'</code></pre></div>'
        }
        case 'strong':return '<strong>'+children(t)+'</strong>'
        case 'em':return '<em>'+children(t)+'</em>'
        case 'del':return '<del>'+children(t)+'</del>'
        case 'escape':return safe(t.text)
        case 'list':{
          const start=Number.isSafeInteger(t.start)?t.start:1
          const li=t.items.map(item=>'<li>'+children(item)+'</li>').join('')
          return t.ordered?'<ol start="'+start+'">'+li+'</ol>':'<ul>'+li+'</ul>'
        }
        case 'checkbox':return t.checked?'☑ ':'☐ '
        case 'table':return '<div class="rich-table" tabindex="0" role="region" aria-label="消息表格"><table><thead><tr>'+
          t.header.map(c=>cell(c,'th')).join('')+'</tr></thead><tbody>'+
          t.rows.map(row=>'<tr>'+row.map(c=>cell(c,'td')).join('')+'</tr>').join('')+'</tbody></table></div>'
        case 'equationBlock':case 'equation':return formula(t)
        // Do not load remote content, navigate, embed untrusted HTML, or drop addresses.
        case 'link':return '<span class="rich-address">'+safe(t.raw)+'</span>'
        default:return '<span class="rich-raw">'+safe(t.raw??t.text)+'</span>'
      }
    }).join('')
  }
  function format(value){
    const text=String(value??'').replace(/\r\n?/g,'\n')
    // Keep exceptional or extremely large replies visible as-is with the same escaping.
    if(lexer&&text.length<=90000){
      try{return '<div class="rich-message">'+render(lexer.lexer(text))+'</div>'}catch{}
    }
    return '<div class="rich-raw">'+safe(text)+'</div>'
  }

  async function copy(text){
    const value=String(text??'')
    try{
      if(!navigator.clipboard?.writeText)throw Error('unsupported')
      await navigator.clipboard.writeText(value)
      note('已复制原文')
      return true
    }catch{}
    const previous=document.activeElement,sel=document.getSelection()
    const range=sel?.rangeCount?sel.getRangeAt(0).cloneRange():null
    const field=document.createElement('textarea')
    field.readOnly=true;field.className='rich-copy-field';field.value=value
    let ok=false
    try{
      ;(document.querySelector('dialog[open]')||document.body).append(field)
      field.focus({preventScroll:true});field.select()
      ok=document.execCommand('copy')===true
    }catch{}finally{
      field.remove()
      if(previous?.isConnected)previous.focus({preventScroll:true})
      if(range&&sel){try{sel.removeAllRanges();sel.addRange(range)}catch{}}
    }
    note(ok?'已复制原文':'复制未成功，请选中文本后按 Ctrl + C。')
    return ok
  }
  function title(value){
    let source=String(value??'').slice(0,4500)
    const mention=source.match(/^\s*[@＠]([^\s，,:：。！？!?、；;]+)(?=[，,:：。！？!?、；;\s]|$)[，,:：。！？!?、；;\s]*/u)
    if(mention&&typeof Providers!=='undefined'&&Providers.list?.().some(p=>p.name?.toLowerCase()===mention[1].toLowerCase()))source=source.slice(mention[0].length)
    const s=source
      .replace(/^\s*(?:[@＠](?:双方|全体|所有人|Codex|Antigravity|agy|Claude(?:[ \t]+Code)?)(?=[，,:：。！？!?、；;\s]|$)[，,:：。！？!?、；;\s]*)?/i,'')
      .replace(/^(?:#|\*|-|>|\x60|\s)+/,'').replace(/\*\*|\x60/g,'')
      .replace(/^(?:你好[，,！!\s]*|(?:能否|可以|请)?(?:你们|双方)?(?:帮我|帮忙|帮我们|请你们|请问|请)(?:一起)?)[，,\s]*/,'')
      .trim().replace(/[ \t]+/g,' ')
    const first=s.split(/[。！？；!?\n]/).map(part=>part.trim()).find(part=>Array.from(part).length>3)||s
    const chars=Array.from(first)
    if(chars.length<=26)return first||'新讨论'
    const shortened=chars.slice(0,26).join('')
    const stop=Math.max(shortened.lastIndexOf('，'),shortened.lastIndexOf('、'),shortened.lastIndexOf('：'))
    return stop>=13?shortened.slice(0,stop):shortened.trimEnd()+'…'
  }
  // Only store model identifiers, never credentials, prompts or transcripts.
  const recentKey='resonance.recentModels.v1'
  const apiMember=id=>typeof id==='string'&&/^api_[a-f0-9]{32}$/.test(id)
  function valid(id,who){
    if(typeof id!=='string'||id.length>128||/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|AIza|AKIA|eyJ|ya29\.|Bearer[._-])|[a-zA-Z0-9_-]{58,}|(?:password|secret|api_key|access_token)[:=]/i.test(id))return false
    return apiMember(who)?/^[\w\u3400-\u9fff][\w.:/\u3400-\u9fff-]*$/u.test(id)&&
      !id.includes('//')&&!id.endsWith('/')&&!id.split('/').some(s=>s==='.'||s==='..')&&!/^[a-z]:\//i.test(id):
      /^[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i.test(id)
  }
  function recent(){
    try{return JSON.parse(localStorage.getItem(recentKey)||'{}')||{}}catch{return {}}
  }
  function modelChoices(who,current=''){
    const saved=recent()[who]
    const existing=[current,...(Array.isArray(saved)?saved:[])]
    if(typeof task!=='undefined'&&task){
      existing.push(task.models?.[who])
      if(Array.isArray(task.calls))for(const c of task.calls.slice(-48).reverse())if(c.who===who)existing.push(c.model)
    }
    if(typeof tasks!=='undefined'&&Array.isArray(tasks))for(const t of tasks)existing.push(t.models?.[who])
    return [...new Set(existing.filter(id=>valid(id,who)))].slice(0,12)
  }
  function rememberModels(models={}){
    const choices={}
    const providers=typeof Providers==='undefined'?[]:Providers.list?.()||[]
    for(const who of ['agy','codex','claude',...providers.map(p=>p.id).filter(apiMember)])choices[who]=modelChoices(who,models?.[who])
    try{localStorage.setItem(recentKey,JSON.stringify(choices))}catch{}
  }
  function modelPicker(id,value,who){
    const key=safe(id),history=modelChoices(who,value)
    const api=apiMember(who),provider=api&&typeof Providers!=='undefined'&&Providers.get?.(who)
    const model=provider&&valid(provider.model,who)?provider.model:''
    const catalog=provider?Providers.models?.(who)||[]:[]
    const options=[...new Set([...history,model,...catalog].filter(v=>valid(v,who)))].slice(0,500)
    const hint=(api?'服务默认模型':'客户端默认模型')+(model?' · '+model:'')
    const label=v=>v===value?'当前选择':v===model?'服务默认模型':history.includes(v)?'最近使用':'服务模型'
    return '<span class="rich-picker"><input class="r-input" id="'+key+'" list="'+key+'-history" autocomplete="off" spellcheck="false" maxlength="128" placeholder="'+safe(hint)+'" value="'+safe(value)+'">'+
      '<datalist id="'+key+'-history">'+options.map(v=>'<option value="'+safe(v)+'" label="'+label(v)+'"></option>').join('')+'</datalist>'+
      '<button type="button" class="subtle" data-rich-default="'+key+'" title="清空模型 ID，使用'+safe(hint)+'">恢复默认</button></span>'
  }
  document.addEventListener('click',event=>{
    const b=event.target.closest?.('button[data-rich-default]')
    if(!b)return
    event.preventDefault()
    const field=b.closest('.rich-picker')?.querySelector('input')
    if(!field||field.id!==b.dataset.richDefault)return
    field.value='';field.dispatchEvent(new Event('input',{bubbles:true}));field.focus()
  })
  return {format,copy,title,modelPicker,rememberModels}
})()
