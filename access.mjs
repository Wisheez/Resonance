import {mkdtempSync,realpathSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {redact} from './adapters.mjs'
import {agentIds,isAgentId,isProviderId} from './modes.mjs'

const switches=['project','web','history','sharedMemory','memberMemory']
const check=(ok,message)=>{if(!ok)throw new Error(message)}
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
function keyed(v){
  check(record(v)&&Object.keys(v).every(isAgentId),'团队配置包含未知成员。')
  return v
}
function configurationIds(values,previous,include){
  keyed(values);keyed(previous)
  check(Array.isArray(include)&&include.every(isAgentId),'团队配置包含未知成员。')
  return [...new Set([...agentIds,...include,...Object.keys(values),...Object.keys(previous)])]
}

// The only recognized controls are read-only inputs to a discussion. There is
// intentionally no switch for execution, shell, approval, paths or CLI flags.
export function checkedAccess(values={},previous={},include=[]){
  return Object.fromEntries(configurationIds(values,previous,include).map(id=>{
    const fields=Object.hasOwn(values,id)?values[id]:{}
    check(record(fields)&&Object.keys(fields).every(k=>switches.includes(k)&&typeof fields[k]==='boolean'),'无效权限，请检查成员设置。')
    const external=isProviderId(id)
    const rights=Object.fromEntries(switches.map(k=>{
      const fallback=external?previous[id]?.[k]===true:previous[id]?.[k]!==false
      return [k,Object.hasOwn(fields,k)?fields[k]:fallback]
    }))
    if(id==='claude'||external)rights.web=false
    return [id,rights]
  }))
}
export function checkedPositions(values={},previous={},include=[]){
  return Object.fromEntries(configurationIds(values,previous,include).map(id=>{
    const input=Object.hasOwn(values,id)?values[id]:previous[id]??''
    check(typeof input==='string'&&input.length<=32&&!/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(input)&&redact(input)===input,
      '角色名称请使用 32 字以内的普通文本，不要输入凭据。')
    return [id,input.trim()]
  }))
}
export function setTeam(t,m){
  const ids=m.members===undefined?t.members:m.members
  t.access=checkedAccess(m.access,t.access,ids)
  t.positions=checkedPositions(m.positions,t.positions,ids)
}
export function teamSnapshot(t){
  const keep=record=>Object.fromEntries(t.members.map(id=>[id,record[id]]))
  return {members:[...t.members],memberNames:keep(t.memberNames||{}),access:keep(t.access),positions:keep(t.positions),roles:keep(t.roles||{}),discussionMode:t.discussionMode}
}
export function effectiveAccess(t,source,agent){
  check(isAgentId(agent),'无效成员。')
  const then=checkedAccess(source?.access,{},[agent])[agent],now=checkedAccess(t.access,{},[agent])[agent]
  return Object.fromEntries(switches.map(k=>[k,then[k]&&now[k]]))
}

// Do not launch a client in the project when the host disabled project access.
// Use a fresh, unshared empty directory. Never remove a non-empty directory.
export function discussionDirectory(project,access){
  if(access.project)return {cwd:project,close(){}}
  const base=realpathSync.native(tmpdir())
  const diff=path.relative(project,base)
  check(path.isAbsolute(diff)||diff==='..'||diff.startsWith('..'+path.sep),'临时目录位于当前项目内，无法为该成员隔离工作目录。请更换临时目录。')
  const cwd=mkdtempSync(path.join(base,'resonance-empty-'))
  return {cwd,close(){try{rmdirSync(cwd)}catch{}}}
}
