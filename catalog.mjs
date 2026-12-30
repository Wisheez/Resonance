import childProcess from 'node:child_process'
import {readFile,stat} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {detect,validateModel} from './adapters.mjs'
const run=(file,args,opts)=>new Promise((resolve,reject)=>{
  childProcess.execFile(file,args,opts,(error,stdout)=>error?reject(error):resolve({stdout}))
})
function unique(list){
  const ids=new Set()
  for(const id of list){
    if(typeof id!=='string'||!id)continue
    try{ids.add(validateModel(id))}catch{}
    if(ids.size>=80)break
  }
  return [...ids]
}
export function cliModels(text){
  return unique(text.split(/\r?\n/).filter(line=>line.includes('\t')).map(line=>line.split('\t')[0].trim()))
}
export async function catalog(members){
  const selected=id=>members===undefined||(Array.isArray(members)&&members.includes(id))
  let agy=[],codex=[]
  if(selected('codex'))try{
    const file=path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'models_cache.json')
    if((await stat(file)).size<10_000_000){
      const entries=JSON.parse(await readFile(file,'utf8')).models
      codex=unique(entries.filter(m=>m?.visibility==='list').map(m=>m.slug))
    }
  }catch{}
  if(selected('agy'))try{
    const cmd=detect().agy
    if(cmd&&path.isAbsolute(cmd)){
      const {stdout}=await run(cmd,['models'],{cwd:path.dirname(cmd),windowsHide:true,shell:false,timeout:12000,maxBuffer:256000})
      agy=cliModels(stdout)
    }
  }catch{}
  // Local aliases, not a claim that every account has access to each model.
  const claude=selected('claude')?['sonnet','opus','haiku']:[]
  return {agy,codex,claude}
}
