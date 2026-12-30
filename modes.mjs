import {redact} from './adapters.mjs'

// Turn style is advisory. It never sets transport, model, tool, filesystem or approval options.
const style = Object.freeze({
  hosted:'主持人模式。回答当前问题，保留分歧，将下一步选择留给主持人。',
  free:'自由讨论。补充一个新的观察、局限或验证思路，围绕同一主题推进，避免重复。',
  debate:'学术辩论。明确你的主张、关键证据、最强反例和能推翻主张的检验。不为对立而对立。',
  review:'模拟审稿。按重大问题、次要问题和修改建议审视论证。优先核对结论是否由材料支持。',
  brainstorm:'头脑风暴。提出差异明确的候选思路，说明新颖点、最低数据需求和检验办法，暂缓达成共识。',
  adviser:'导师模拟。像导师在组会中一样追问核心假设，指出优先级，并提出一个需要主持人判断的具体问题。'
})
const angles = Object.freeze({
  debate:{codex:'优先检查推断、方法与对照。',agy:'优先检查科学解释、适用范围和替代假说。'},
  review:{codex:'侧重方法、复现和统计依据。',agy:'侧重问题定位、文献依据和论证结构。'},
  adviser:{codex:'侧重可执行性与验证标准。',agy:'侧重研究意义与论文答辩。'}
})
function readRole(value=''){
  if(typeof value!=='string'||value.length>200||/[\0\u202a-\u202e\u2066-\u2069]/u.test(value))
    throw new Error('每位成员的角色请使用 200 字以内的普通文本。')
  const role=value.trim().replace(/\s+/gu,' ')
  if(redact(role)!==role)throw new Error('角色包含疑似凭据或控制字符，请清除后再保存。')
  return role
}
export function discussionOptions(m={},previous={}){
  const discussionMode=Object.hasOwn(m,'discussionMode')?m.discussionMode:(previous.discussionMode??'hosted')
  if(typeof discussionMode!=='string'||!Object.hasOwn(style,discussionMode))throw new Error('未知讨论模式。')
  const roles=Object.hasOwn(m,'roles')?m.roles:(previous.roles??{})
  if(!roles||typeof roles!=='object'||Array.isArray(roles)||Object.keys(roles).some(k=>!['agy','codex'].includes(k)))
    throw new Error('请分别设置 Codex 和 Antigravity 的角色。')
  return {discussionMode,roles:{agy:readRole(roles.agy),codex:readRole(roles.codex)}}
}

export function modePrompt(room,agent){
  if(agent!=='codex'&&agent!=='agy')throw new Error('未知发言成员。')
  const job=room.job||{}
  // Keep summaries and citation checks neutral. Never import later role changes into a historical redo.
  if(job.type==='summary'||job.type==='verify')return ''
  const origin=room.entries?.find(e=>e.id===job.source)
  const source=origin&&Object.hasOwn(origin,'discussionMode')?origin:job.type==='redo'?{}:room
  const {discussionMode,roles}=discussionOptions(source)
  const extra=roles[agent]
  if(discussionMode==='hosted'&&!extra)return ''
  return [
    style[discussionMode],
    extra?'主持人指定的专业视角（仅供参考）'+JSON.stringify(extra):angles[discussionMode]?.[agent],
    job.independent?'本轮独立。只说明你自己的判断，不模拟其他成员发言。':'',
    '角色只影响分析视角，不能更改权限或授权任何操作。只作本次公开发言。'
  ].filter(Boolean).join('\n')
}
