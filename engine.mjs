import { createInterface } from 'node:readline'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { Workspace } from './workflow.mjs'
import { backupHistory, HistoryBackupError } from './history-backup.mjs'
const send=value=>process.stdout.write(JSON.stringify(value)+'\n')
try {
  const root=path.join(process.env.LOCALAPPDATA,'DuoDesk')
  mkdirSync(root,{recursive:true})
  // Workspace recovers interrupted tasks on open. Preserve the prior state first.
  const history=await backupHistory(root)
  const desk=new Workspace(history,send)
  const input=createInterface({input:process.stdin,crlfDelay:Infinity})
  input.on('line',line=>{
    try { void desk.handle(JSON.parse(line.replace(/^\uFEFF/,''))) }
    catch { send({type:'error',message:'无法识别本次操作。'}) }
  })
  input.on('close',()=>{ if(desk.active) desk.active.controller.abort();else desk.close() })
} catch (error) {
  send({type:'fatal',message:error instanceof HistoryBackupError ? error.message :
    '无法打开本地历史数据库，请检查用户目录的访问权限和磁盘空间。'})
}
