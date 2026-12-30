import {Knowledge,memoryPlan} from './knowledge.mjs'
import {setTeam,teamSnapshot,effectiveAccess,discussionDirectory} from './access.mjs'
import {agentIds,checkedMembers,discussionOptions,isAgentId,isProviderId} from './modes.mjs'
import {validateProviderModel} from './providers.mjs'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import path from 'node:path'
import {redact,validateModel} from './adapters.mjs'
import {prepareMaterials,currentImages,minutesMarkdown,minutesDocx} from './materials.mjs'
import {context,people,speakerName,promptFor,sayable,tags,templateHints} from './discussion.mjs'

const requireThat=(ok,msg)=>{if(!ok)throw new Error(msg)}
const clean=(v='',max=4500)=>{
  requireThat(typeof v==='string' && v.length<=max && !v.includes('\0'),'内容过长或格式无效。')
  return redact(v.trim())
}
const uid=()=>randomUUID()
const roomID=()=>'room:'+uid()
const entry=(t,who,kind,title,text,props={})=>{
  const e={id:uid(),at:Date.now(),round:t.round,turn:t.turn,who,kind,title,text,...props}
  if(props.replaces){
    // Keep all versions at the original position for branching, prompts and minutes.
    const old=find(t,props.replaces)
    old.superseded=true
    t.entries.splice(t.entries.indexOf(old)+1,0,e)
  }else t.entries.push(e)
  return e
}
function models(changes={},current={},members=[]){
  requireThat(changes&&typeof changes==='object'&&!Array.isArray(changes)&&Object.keys(changes).every(isAgentId),
    '请按成员 ID 设置模型。')
  const keys=new Set([...agentIds,...members,...Object.keys(changes),...Object.keys(current).filter(isAgentId)])
  return Object.fromEntries([...keys].map(id=>{
    const check=isProviderId(id)?validateProviderModel:validateModel
    return [id,check(Object.hasOwn(changes,id)?changes[id]:current[id])]
  }))
}
function provider(registry,id){
  const row=registry?.get(id)
  requireThat(row&&row.id===id&&typeof row.name==='string'&&row.name.trim(),'API 成员已移除或尚未注册，请在讨论设置中重新选择。')
  return row
}
function captureNames(registry,members,previous={}){
  const names={...previous}
  for(const id of members)names[id]=isProviderId(id)?provider(registry,id).name:people[id]
  return names
}
function checkProfileFields(registry,m,previous={}){
  // Off-roster settings are useful when switching teams. Never accept a new
  // service ID from a client payload merely because it has the right shape.
  for(const field of ['access','models','positions','roles']){
    for(const id of Object.keys(m[field]||{})){
      if(isProviderId(id)&&!Object.hasOwn(previous[field]||{},id))provider(registry,id)
    }
  }
}
const mentions=new Map([['codex','codex'],['antigravity','agy'],['agy','agy'],['claude','claude'],
  ['claude code','claude'],['双方','both'],['全体','both'],['所有人','both']])
function targetOf(t,m,text,defaultTarget='both'){
  let target=m.target??defaultTarget
  if(/^\s*[@＠]/u.test(text)){
    const mention=text.match(/^\s*[@＠](Claude[ \t]+Code(?=\s|[，,:：。！？!?、；;]|$)|[^\s，,:：。！？!?、；;]+)/iu)?.[1]
    const key=mention?.toLowerCase().replace(/[ \t]+/g,' ')
    const candidates=t.members.filter(id=>isProviderId(id)&&t.memberNames?.[id]?.toLowerCase()===key)
    if(mentions.has(key))candidates.push(mentions.get(key))
    if(isProviderId(key))candidates.push(key)
    requireThat(candidates.length<=1,'有同名成员，请从发言人列表中选择。')
    target=candidates[0]
  }
  requireThat(target==='both'||isAgentId(target),'未识别发言对象。请用 @ 加成员名并在名称后留空格，或用 @全体。')
  requireThat(target==='both'||t.members.includes(target),speakerName(target,t.memberNames)+' 不在本场讨论中，请先在讨论设置中添加。')
  return target
}
function orderedTurn(t){
  const offset=(t.turn-1)%t.members.length
  return [...t.members.slice(offset),...t.members.slice(0,offset)]
}
function restoreRoom(data){
  const t=JSON.parse(data)
  t.members=checkedMembers(t.members)
  // Never resolve an archived identity by display name against today's registry.
  t.memberNames={...t.memberNames,...Object.fromEntries(t.members.map(id=>[id,speakerName(id,t.memberNames)]))}
  setTeam(t,{})
  return t
}
function find(t,id){
  const e=t.entries.find(e=>e.id===id&&sayable(e))
  requireThat(e,'未找到原消息。')
  return e
}

export class Rooms{
  constructor(host,file,directory){
    this.host=host
    this.directory=directory
    this.root=path.dirname(file)
    this.db=new DatabaseSync(file===':memory:'?file:file+'.rooms.sqlite')
    this.knowledge=new Knowledge(this.db,id=>!!this.host?.providers?.get(id))
    this.db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, updated INTEGER NOT NULL,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY, folder TEXT NOT NULL, created INTEGER NOT NULL, text TEXT NOT NULL);')
    for(const {data} of this.db.prepare("SELECT data FROM rooms WHERE json_extract(data,'$.state')='speaking'").all()){
      const t=restoreRoom(data)
      for(const c of t.calls) if(c.status==='active') c.status='interrupted'
      // The last completed answer can reach disk just before run() settles.
      if(t.job?.pending?.length===0){
        t.state='listening';t.job=null
      }else{
        t.state='halted'
        entry(t,'system','warning','上次讨论中断','未自动重启。可重试尚未完成的发言。')
      }
      this.persist(t)
    }
  }
  list(){
    return this.db.prepare("SELECT id,updated,'room' mode,json_extract(data,'$.title') title,json_extract(data,'$.state') state,json_extract(data,'$.cwd') cwd,json_extract(data,'$.round') round,json_extract(data,'$.project') project,json_extract(data,'$.standalone') standalone,json_extract(data,'$.members') members,json_extract(data,'$.memberNames') memberNames FROM rooms ORDER BY updated DESC,rowid DESC").all()
      .map(row=>({...row,members:checkedMembers(row.members==null?undefined:JSON.parse(row.members)),memberNames:JSON.parse(row.memberNames||'{}')}))
  }
  search(q){
    return this.db.prepare("SELECT DISTINCT r.id FROM rooms r,json_each(r.data,'$.entries') e WHERE instr(lower(json_extract(e.value,'$.text')),?) OR instr(lower(json_extract(r.data,'$.project')),?) OR instr(lower(json_extract(r.data,'$.cwd')),?) OR instr(lower(json_extract(r.data,'$.title')),?)").all(q,q,q,q).map(r=>r.id)
  }
  read(id){
    requireThat(typeof id==='string','讨论编号无效。')
    const row=this.db.prepare('SELECT data FROM rooms WHERE id=?').get(id)
    requireThat(row,'未找到该讨论。')
    return restoreRoom(row.data)
  }
  memories(t){
    return this.knowledge.list(t.cwd)
  }
  persist(t){
    t.rev++; t.updated=Date.now()
    this.db.prepare('INSERT OR REPLACE INTO rooms VALUES (?,?,?)').run(t.id,t.updated,JSON.stringify(t))
  }
  notify(t,select=false){
    const view=this.knowledge.inspect(t.cwd,t.memoryEnabled!==false,t.access)
    if(t.memoryEnabled===false)view.newRoomPlan=memoryPlan(view.memories).info
    // Fresh discussions can have different project defaults from the current room.
    // Report the existence of enabled private notes even if disabled here.
    view.newMemberPlans=Object.fromEntries(Object.keys(view.memberPlans).map(id=>[id,{memberCount:view.memories.filter(n=>n.audience===id&&n.enabled).length}]))
    this.host.notify({...t,...view},select)
  }
  save(t,select=false){this.persist(t);this.notify(t,select)}
  ensure(cwd){requireThat(this.directory(cwd)===cwd,'原项目路径已更改，请重新选择项目。')}
  newRoom(m,previous={}){
    const goal=clean(m.text), template=m.template||'科研学术讨论'
    requireThat(goal,'请写下想讨论的问题。')
    requireThat(typeof template==='string' && Object.hasOwn(templateHints,template),'请选择有效的讨论模板。')
    const members=checkedMembers(m.members)
    checkProfileFields(this.host.providers,m,previous)
    const memberNames=captureNames(this.host.providers,members)
    const selectedModels=models(m.models,{},members)
    const team={}
    setTeam(team,m)
    const id=roomID()
    let folder=m.path
    if(m.standalone===true){
      folder=path.resolve(this.root,'spaces',id.slice(5))
      mkdirSync(folder,{recursive:true})
    }
    const cwd=this.directory(folder)
    return {id,mode:'room',...team,cwd,goal,standalone:m.standalone===true,project:clean(m.project,100)||(m.standalone?'独立讨论':path.basename(cwd)),
      template,title:clean(m.title,100)||goal.replace(/\s+/g,' ').slice(0,54),rev:0,round:1,turn:0,entries:[],calls:[],
      state:'listening',members,memberNames,models:selectedModels,memoryEnabled:m.memoryEnabled!==false,created:Date.now()}
  }
  async handle(m){
    const create=m.type==='room.create'
    let t=create?this.newRoom(m):this.read(m.id)
    if(!create)requireThat(t.rev===m.rev,'讨论已更新，请按最新内容操作。')
    if(m.type==='room.export'){
      const docx=m.format==='docx'
      return this.host.send(docx?{type:'roomFile',base64:minutesDocx(t).toString('base64')}:{type:'roomFile',text:minutesMarkdown(t)})
    }
    if(m.type==='room.mark'){
      const e=find(t,m.entry)
      if(Object.hasOwn(m,'tag')){
        requireThat(m.tag===''||tags.includes(m.tag),'无效标注。')
        e.tag=m.tag
      }
      if(typeof m.star==='boolean')e.star=m.star
      return this.save(t)
    }
    if(m.type==='room.memory'){
      this.knowledge.write(t.cwd,m,t)
      return this.save(t)
    }
    if(m.type==='room.settings'){
      checkProfileFields(this.host.providers,m,t)
      setTeam(t,m)
      if(typeof m.memoryEnabled==='boolean')t.memoryEnabled=m.memoryEnabled
      if(Object.hasOwn(m,'members')){
        const members=checkedMembers(m.members)
        t.memberNames=captureNames(this.host.providers,members,t.memberNames)
        if(members.join(',')!==t.members.join(',')){
          requireThat(!t.job?.pending?.length,'本轮尚有未完成的发言。请先重试或明确放弃本轮，再调整成员。')
          t.members=members
          // A new order starts at the first selected member on the next group question.
          t.turn=0
        }
      }
      t.models=models(m.models,t.models,t.members)
      if(Object.hasOwn(m,'roles')||Object.hasOwn(m,'discussionMode'))Object.assign(t,discussionOptions(m,t))
      t.title=clean(m.title??t.title,100)||t.title
      t.project=clean(m.project??t.project,100)||t.project
      return this.save(t)
    }
    if(t.state==='halted')requireThat(['room.branch','room.finish','room.retry','room.discard'].includes(m.type),
      '仍有未完成的发言，请先重试或确认放弃，也可以从已有消息发起分支。')
    if(m.type==='room.handoff'){
      this.ensure(t.cwd)
      requireThat(!t.standalone,'独立讨论未关联项目，请新建任务并选择目标目录。')
      const body='议题 · '+t.title+'\n原始问题\n'+t.goal.slice(0,1050)+'\n\n讨论摘录（只作参考，未批准执行）\n'+context(t.entries,2920)
      return this.host.send({type:'handoff',path:t.cwd,draft:body.slice(0,4450)})
    }
    if(m.type==='room.link'){
      requireThat(t.standalone&&m.confirmed===true,'仅在明确确认后才能将独立讨论引入项目。')
      requireThat(this.directory(m.path)===m.path&&m.path!==t.cwd,'请重新选择目标项目。')
      // The user granted service access to an independent discussion, not to
      // the destination project's files, memories, or copied conversation.
      const access=Object.fromEntries(agentIds.map(id=>[id,t.access[id]]))
      const linked=this.newRoom({path:m.path,text:t.goal,template:t.template,title:('接续 · '+t.title).slice(0,100),
        members:t.members,models:t.models,access,positions:t.positions,memoryEnabled:t.memoryEnabled},t)
      Object.assign(linked,discussionOptions(t))
      linked.entries=t.entries.filter(e=>sayable(e)).map(({files,...e})=>e)
      linked.parent=t.id
      linked.round=t.round
      linked.turn=t.turn
      linked.openingMemoryIds=[]
      entry(linked,'system','warning','已在项目内建立副本','保留了原来的公开发言。没有复制原目录的记忆、附件、调用用量或授权。下一次发言将使用当前项目的资料和记忆。')
      return this.save(linked,true)
    }
    if(m.type==='room.branch'){
      const point=find(t,m.entry)
      const entries=t.entries.slice(0,t.entries.indexOf(point)+1)
      for(const e of entries)if(e.superseded&&!entries.some(h=>h.replaces===e.id))delete e.superseded
      const roster=point.members||entries.find(e=>e.id===point.source)?.members
      const turn=roster&&roster.join(',')!==t.members.join(',')?0:(point.turn??point.round)
      const b={...t,id:roomID(),parent:t.id,created:Date.now(),rev:0,round:point.round,turn,
        title:clean(m.title,100)||('分支 · '+t.title).slice(0,100),entries,state:'listening',calls:[],job:null}
      return this.save(b,true)
    }
    requireThat(t.state!=='archived','本次讨论已结束，可从任意消息发起分支。')
    if(m.type==='room.finish'){
      t.state='archived';t.job=null
      return this.save(t)
    }
    if(m.type==='room.discard'){
      requireThat(t.state==='halted','当前没有需要放弃的发言。')
      requireThat(m.confirmed===true,'请确认放弃未完成的发言。')
      t.state='listening';t.job=null
      entry(t,'system','warning','已放弃未完成的发言','主持人已确认放弃。已完成的答复仍保留，等待下一次发言。')
      return this.save(t)
    }
    this.ensure(t.cwd)
    if(m.type==='room.retry'){
      requireThat(t.state==='halted'&&t.job?.pending?.length,'当前没有需要重试的发言。')
      return this.run(t)
    }
    requireThat(t.state==='listening','请等待当前发言结束。')
    if(m.type==='room.redo'){
      const old=find(t,m.entry)
      requireThat(isAgentId(old.who)&&!old.superseded,'这条发言无法重新生成。')
      requireThat(t.members.includes(old.who),'请先在讨论设置中重新添加 '+speakerName(old.who,old.memberNames,t.memberNames)+'，再让该成员重答。')
      const src=t.entries.find(e=>e.id===old.source)
      requireThat(src,'原问题已不可用。')
      const original=old.kind==='summary'?'summary':old.requestType||'discuss'
      // One original response per author and request. Recompute the boundary by
      // identity because earlier edits may have shifted the stored positions.
      const cutoff=old.independent?t.entries.indexOf(src)+1:
        t.entries.findIndex(e=>e.source===src.id&&e.who===old.who)
      t.job={type:original==='discuss'?'redo':original,source:src.id,input:old.input,independent:!!old.independent,
        cutoff,pending:[old.who],replace:old.id}
    }else if(m.type==='room.summary'||m.type==='room.verify'){
      const verify=m.type==='room.verify',input=clean(m.text,2200)
      if(verify)requireThat(input,'请填写文献题名、DOI 或完整引用。')
      const target=targetOf(t,m,'',t.members.includes('codex')?'codex':t.members[0])
      requireThat(target!=='both','请选择一位成员。')
      requireThat(!verify||m.registry!==true||t.access[target].web,'该成员已关闭网页工具，无法附加公开题录查询。请取消勾选或选择其他成员。')
      const src=entry(t,'me','user',verify?'文献核实':'阶段总结',verify?'请核实文献及 DOI\n'+input:'请整理阶段共识、分歧、证据和待验证问题。',{target,...teamSnapshot(t)})
      t.job={type:verify?'verify':'summary',input,pending:[target],source:src.id,registry:verify&&m.registry===true}
    }else{
      requireThat(create||m.type==='room.next','无法执行该讨论操作。')
      const text=clean(m.text)||(m.continue===true?'请继续一轮，聚焦当前分歧和可验证的证据。':'')
      requireThat(text,'请填写发言，或选择「继续一轮」。')
      const target=targetOf(t,m,text)
      if(!create)checkProfileFields(this.host.providers,m,t)
      if(!create)t.round++
      if(target==='both')t.turn++
      const q=m.quote?find(t,m.quote):null
      const quote=q?{id:q.id,who:q.who,text:q.text.slice(0,860),memberNames:{[q.who]:speakerName(q.who,q.memberNames,t.memberNames)}}:undefined
      const pending=target==='both'?orderedTurn(t):[target]
      requireThat(!m.files?.length||pending.some(id=>t.access[id].project),'本轮接收人均已关闭项目资料。请先移除附件或修改权限。')
      const files=prepareMaterials(t.cwd,m.files||[])
      if(create){
        const {inheritance:plan,memberPlans}=this.knowledge.inspect(t.cwd,t.memoryEnabled,t.access)
        t.openingPlans=Object.fromEntries(pending.map(id=>[id,{ids:memberPlans[id].ids,skipped:memberPlans[id].enabled?memberPlans[id].skipped:0}]))
        t.openingMemoryIds=plan.ids
        t.openingExcluded=plan.enabled?plan.skipped:0
      }
      Object.assign(t,discussionOptions(m,t))
      const src=entry(t,'me','user',create?'核心议题':'主持人发言',text,{quote,files,target,...teamSnapshot(t)})
      t.job={type:'discuss',source:src.id,independent:create,cutoff:create?t.entries.length:null,pending}
    }
    return this.run(t)
  }
  async run(t){
    const host=this.host,job=t.job
    const source=find(t,job.source)
    const pending=checkedMembers(job.pending)
    requireThat(pending.every(who=>t.members.includes(who)),'本轮待发言成员已不在讨论中，请检查成员设置。')
    // All entry points, including persisted retry jobs and pre-requestType
    // summaries, must check both the original and current history permissions.
    // Do this before saving, announcing a busy state or invoking any member.
    const legacySummary=job.replace&&t.entries.some(e=>e.id===job.replace&&e.kind==='summary')
    if(job.type==='summary'||legacySummary){
      requireThat(pending.every(who=>effectiveAccess(t,source,who).history),
        '阶段总结需要历史发言权限。请确认该成员在原请求和当前设置中均已开启历史发言，或另选成员发起新总结。')
      job.type='summary'
    }
    const profiles=new Map(pending.filter(isProviderId).map(id=>[id,provider(host.providers,id)]))
    const status=host.clientStatus(pending)
    host.send({type:'clients',...status})
    for(const a of pending)requireThat(status.clients[a],speakerName(a,t.memberNames)+' 未找到，点击侧栏成员可重新检测。')
    const controller=new AbortController(),signal=controller.signal
    host.active={id:t.id,controller}
    host.send({type:'busy',value:true})
    t.state='speaking'
    const errors=[]
    try{
      this.save(t,true)
      if(job.registry&&source.registry===undefined&&effectiveAccess(t,source,pending[0]).web){
        const lookup=host.api.lookupDOIs||(await import('./references.mjs')).lookupDOIs
        source.registry=await lookup(job.input,signal)
        signal.throwIfAborted()
        this.save(t)
      }
      const speak=async who=>{
        signal.throwIfAborted()
        const access=effectiveAccess(t,source,who)
        const opening=t.openingPlans?.[who]
        const allowed=job.independent?(opening?.ids??t.openingMemoryIds??[]):null
        const skipped=job.independent&&job.type==='discuss'?(opening?.skipped??t.openingExcluded??0):0
        const memory=this.knowledge.forMember(t.cwd,who,t.memoryEnabled!==false,access,allowed,skipped)
        const audit={}
        const prompt=promptFor(t,who,memory,audit,access)
        const api=isProviderId(who)
        const call={id:uid(),who,round:source.round,at:Date.now(),status:'active',model:t.models?.[who]||profiles.get(who)?.model||'',context:audit}
        t.calls.push(call)
        this.save(t)
        let working
        try{
          if(!api)working=discussionDirectory(t.cwd,access)
          const raw=await host.api.runAgent({agent:who,phase:'round',...(working?{cwd:working.cwd}:{}),access,model:call.model,prompt,signal,
            images:access.project&&who==='codex'?currentImages(t.cwd,source.files):[],
            onEvent:ev=>{
              if(signal.aborted||call.status!=='active')return
              if(ev.kind==='usage'){call.usage=ev.usage;return}
              const preview=ev.kind==='preview',text=redact(ev.text).trim().slice(0,preview?18000:600)
              if(!text)return
              host.send({type:'roomEvent',id:t.id,who,text,preview})
            }})
          signal.throwIfAborted()
          requireThat(typeof raw==='string'&&raw.trim(),'客户端未返回完整的公开回答。')
          const title={summary:'阶段总结',verify:'文献核实',redo:'重新回答',discuss:job.independent?'独立观点':'讨论意见'}[job.type]
          entry(t,who,job.type==='summary'?'summary':'answer',title,redact(raw).trim(),{
            source:job.source,memberNames:{[who]:speakerName(who,source.memberNames,t.memberNames)},
            requestType:job.type==='redo'?'discuss':job.type,input:job.input,position:audit.position,
            round:source.round,turn:source.turn??t.turn,independent:job.independent,replaces:job.replace})
          call.status='complete'
          job.pending=job.pending.filter(a=>a!==who)
        }catch(err){
          call.status=signal.aborted?'stopped':'failed'
          if(!signal.aborted)errors.push(speakerName(who,source.memberNames,t.memberNames)+' · '+redact(err.message))
        }finally{
          working?.close()
          call.end=Date.now()
          this.save(t)
        }
      }
      if(job.independent){
        const settled=await Promise.allSettled(job.pending.map(speak))
        for(const result of settled)if(result.status==='rejected')throw result.reason
      }else{
        for(const who of [...job.pending]){
          await speak(who)
          if(errors.length||signal.aborted)break
        }
      }
    }catch(e){
      if(!signal.aborted)errors.push(redact(e.message))
    }finally{
      if(job.pending.length){
        t.state='halted'
        entry(t,'system','warning',signal.aborted?'已停止':'发言未完成',errors.join('\n')||'已保留完整答复，可重试剩余发言。')
      }else{t.state='listening';t.job=null}
      host.active=null
      host.send({type:'busy',value:false})
      this.save(t)
      host.send({type:'focus'})
    }
  }
  close(){this.db.close()}
}
