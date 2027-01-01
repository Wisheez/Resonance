import {agentIds,isProviderId} from './modes.mjs'
import {people} from './discussion.mjs'

function check(ok,text){if(!ok)throw Error(text)}
const cli=id=>agentIds.includes(id)
const selection=(ids,test,min,max)=>Array.isArray(ids)&&ids.length>=min&&ids.length<=max&&
  new Set(ids).size===ids.length&&Array.from(ids).every(test)

// Each task owns its immutable roster. Follow-up actions use the stored roles,
// never a client-supplied role or the current discussion defaults.
export function validateTeam(team){
  check(team&&typeof team==='object'&&!Array.isArray(team)&&Object.keys(team).every(k=>
    ['planner','executor','reviewers','consultants'].includes(k)),'任务分工无效。')
  const {planner,executor,reviewers,consultants=[]}=team
  check(cli(planner)&&cli(executor)&&planner!==executor,'请选择不同的本机客户端分别规划和执行。')
  check(selection(reviewers,cli,1,2)&&!reviewers.includes(executor),'请指定一至两位独立验收者，执行者不能自行验收。')
  check(selection(consultants,isProviderId,0,4),'文字顾问必须是已保存的 API 或本地模型连接。')
  check(new Set([planner,executor,...reviewers,...consultants]).size<=6,'每个任务最多六位成员。')
  return {planner,executor,reviewers:[...reviewers],consultants:[...consultants]}
}

export function taskRoles(t){
  if(t.parallel){
    const reviewers=t.parallel.review?.order
    check(t.flowVersion===5&&selection(reviewers,cli,1,3),'并行验收分工不完整。')
    return {planner:t.parallel.planner,executor:null,reviewers,consultants:[]}
  }
  if(Object.hasOwn(t,'taskTeam'))return validateTeam(t.taskTeam)
  const advisor=t.advisor==='claude'?'claude':'agy'
  return {planner:advisor,executor:'codex',reviewers:[advisor],consultants:[]}
}

export function initialRoles(m,registry){
  if(!Object.hasOwn(m,'taskTeam')){
    check(m.advisor===undefined||['agy','claude'].includes(m.advisor),'请选择 Claude Code 或 Antigravity 负责提案和验收。')
    return {advisor:m.advisor??'agy'}
  }
  const taskTeam=validateTeam(m.taskTeam)
  const {planner,consultants}=taskTeam
  const memberNames={},consultantModels={}
  if(consultants.length)check(m.consultationConfirmed===true,'请核对发送给文字顾问的目标全文和服务地址。')
  for(const id of consultants){
    const p=registry.get(id)
    check(p?.id===id&&p.model&&m.consultantModels?.[id]===p.model,'顾问连接已移除或模型已改变，请重新核对。')
    memberNames[id]=p.name
    consultantModels[id]=p.model
  }
  return {advisor:planner,taskTeam,memberNames,consultantModels,consultIndex:0,reviewIndex:0}
}

export function taskActor(t,phase){
  const team=taskRoles(t)
  if(phase==='proposal')return team.consultants[t.consultIndex??0]??team.planner
  if(phase==='response'||phase==='execute')return team.executor
  if(phase==='review'){
    const id=team.reviewers[t.reviewIndex??0]
    check(id,'验收进度无效，请重新发起验收。')
    return id
  }
  throw Error('未知任务阶段。')
}

export function roleText(t,phase){
  const {planner,executor,reviewers}=taskRoles(t)
  const p=people[planner],w=people[executor],r=reviewers.map(id=>people[id]).join('、')
  if(phase==='proposal')return '你是规划者 '+p+'，负责制定方案。结合目标、项目资料和已提供的顾问意见，独立提出方案、风险、验收标准，向 '+w+' 提出具体问题。只讨论，不实施，禁止修改文件。'
  if(phase==='response')return '你是 '+w+'。回应 '+p+' 的问题，独立复核可行性、风险和验收标准。列出待用户批准的执行清单。此时只能讨论，禁止写文件或执行方案，回复后等用户批准。'
  if(phase==='execute')return '你是唯一执行者 '+w+'。用户已批准在临时工作副本中准备候选修改，仅在副本目录内按用户目标、批准附言和最新方案完成任务。不要访问或修改原目录、父目录、外部链接或远端。返工只修正批准范围内的问题。先核对已有成果，保护已有未提交改动。列出相对路径、验证结果和未完成项，由用户选定实际写回范围后交给 '+r+' 独立验收。不得启动其他 AI。'+
    (executor==='codex'?'':'仅用本机客户端允许的文件读写工具，不运行命令。写入后先用只读工具核对，内容符合要求就停止编辑，禁止重复创建。若写入报错，停止继续写入，说明已产生的改动和待核对项。需要运行程序的验证请标为待核对。')
  return '你是独立验收者 '+people[taskActor(t,'review')]+'。请用只读工具逐个打开实际产物，核对原始要求、补充内容和验收标准。'+w+' 的汇报仅供定位。不得修改文件、运行改变状态的命令或委托其他成员。给出通过、未通过或证据不足的结论，列出亲自检验的路径、证据和遗漏。未能核查实际产物必须判为证据不足。最后列出需要用户决定的事项。'
}
