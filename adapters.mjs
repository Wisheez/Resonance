import childProcess from 'node:child_process'
import { readdirSync, statSync, lstatSync, realpathSync, readFileSync, openSync, closeSync, fstatSync, readSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const windows = process.platform === 'win32'
const maxLine = 16 * 1024 * 1024
const agents = ['codex', 'agy', 'claude']

function localPath(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /^[\\/]{2}/.test(file) ||
      /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(file) ||
      file.split(/[\\/]/).some(s => /[. ]$/.test(s))) return false
  return !windows || (/^[a-z]:[\\/]/i.test(file) && !file.slice(2).includes(':'))
}

// Only the desktop host writes these overrides. A broken override is never
// silently replaced with another installation or a shell wrapper on PATH.
function clientOverrides(local) {
  if (!localPath(local)) return {}
  const file = path.join(local, 'DuoDesk', 'clients.json')
  try {
    const st = lstatSync(file)
    if (!st.isFile() || st.size > 65536) return null
    const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null
  } catch (e) { return e.code === 'ENOENT' ? {} : null }
}

function configured(agent, file) {
  const code = 'EINVAL'
  if (!localPath(file) || path.basename(file).toLowerCase() !== agent + '.exe')
    return { custom:true, path:'', code }
  try {
    if (!lstatSync(file).isFile() || !localPath(realpathSync.native(file)) ||
        path.basename(realpathSync.native(file)).toLowerCase() !== agent + '.exe')
      return { custom:true, path:file, code }
    return { custom:true, path:file, code:'' }
  } catch (error) { return { custom:true, path:file, code:error.code || 'EUNKNOWN' } }
}

function claudeCandidates(dirs, profile, local) {
  const files = []
  if (localPath(profile)) files.push(path.join(profile,'.local','bin',windows ? 'claude.exe' : 'claude'))
  if (!windows) return files
  if (localPath(local)) files.push(path.join(local,'Programs','ClaudeCode','claude.exe'))
  const prefix = new Set(dirs.filter(localPath))
  if (localPath(process.env.npm_config_prefix)) prefix.add(process.env.npm_config_prefix)
  if (localPath(process.env.APPDATA)) prefix.add(path.join(process.env.APPDATA,'npm'))
  if (localPath(profile)) prefix.add(path.join(profile,'AppData','Roaming','npm'))
  // Modern npm installs put only .cmd/.ps1 shims on PATH. Do not read or
  // invoke those shims or accept an arbitrary package.json "bin" command.
  const native = 'claude-code-win32-' + (process.arch === 'arm64' ? 'arm64' : 'x64')
  for (const dir of prefix) {
    const scope = path.join(dir,'node_modules','@anthropic-ai')
    const root = path.join(scope,'claude-code')
    files.push(path.join(root,'bin','claude.exe'),
      path.join(root,'node_modules','@anthropic-ai',native,'claude.exe'),
      path.join(scope,native,'claude.exe'))
  }
  return files
}

function mtime(file) {
  try {
    const info = statSync(file)
    return info.isFile() ? info.mtimeMs : null
  } catch {
    return null
  }
}

// Explorer normally starts the app without Codex's version-specific bin directory on PATH.
export function detect(details = {}) {
  const local = process.env.LOCALAPPDATA
  const profile = process.env.USERPROFILE
  const dirs = (process.env.PATH || '').split(path.delimiter)
    .map(dir => dir.trim().replace(/^"|"$/g, '')).filter(dir => path.isAbsolute(dir))
  const custom = clientOverrides(local)
  const installed = { codex: [], agy: [], claude: claudeCandidates(dirs, profile, local) }
  const roots = new Set([local, profile && path.join(profile, 'AppData', 'Local')])
  for (const base of roots) {
    if (!windows || !base || !path.isAbsolute(base)) continue
    installed.agy.push(path.join(base, 'agy', 'bin', 'agy.exe'))
    const root = path.join(base, 'OpenAI', 'Codex', 'bin')
    installed.codex.push(path.join(root, 'codex.exe'))
    try {
      installed.codex.push(...readdirSync(root)
        .map(name => path.join(root, name, 'codex.exe'))
        .map(file => ({ file, time: mtime(file) }))
        .filter(item => item.time !== null)
        .sort((a, b) => b.time - a.time).map(item => item.file))
    } catch { /* Fall back to explicitly installed CLI executables. */ }
  }
  for (const agent of Object.keys(installed)) {
    if (!custom || Object.hasOwn(custom,agent)) {
      const chosen = configured(agent,custom?.[agent])
      installed[agent] = chosen.code ? '' : chosen.path
      details[agent] = chosen
      continue
    }
    installed[agent].push(...dirs.map(dir => path.join(dir, windows ? agent + '.exe' : agent)))
    // A CLI installed from packaged Codex can be redirected into LocalCache.
    // Explorer processes cannot see it at the ordinary %LOCALAPPDATA% alias.
    if (windows && agent === 'agy') {
      for (const base of roots) {
        if (base && path.isAbsolute(base)) installed.agy.push(path.join(base, 'Packages',
          'OpenAI.Codex_2p2nqsd0c76g0', 'LocalCache', 'Local', 'agy', 'bin', 'agy.exe'))
      }
    }
    const candidates = new Set(installed[agent])
    installed[agent] = ''
    let issue
    for (const file of candidates) {
      if (agent === 'claude' && !localPath(file)) continue
      let code
      try {
        if (statSync(file).isFile()) {
          installed[agent] = file
          break
        }
        code = 'EISDIR'
      } catch (e) {
        code = e.code || 'EUNKNOWN'
      }
      if (!issue || (issue.code === 'ENOENT' && code !== 'ENOENT')) issue = { path:file, code }
    }
    details[agent] = installed[agent] ? { path:installed[agent], code:'' } : (issue || {path:'',code:'ENOENT'})
  }
  return installed
}

// Mask common credentials in public text. Raw tool commands, input, output and diagnostic
// streams are excluded separately by the event allowlist below.
export function redact(value) {
  return stripVTControlCharacters(String(value ?? ''))
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi, '[私钥已隐藏]')
    .replace(/(\b(?:https?|socks5h?|ssh|git):\/\/)[^\s/]+@/gi, '$1[已隐藏]@')
    .replace(/(\b(?:authorization|cookie|set-cookie)\s*[:：]\s*)[^\r\n]*/gi, '$1[已隐藏]')
    .replace(/\b(Bearer|Basic)\s+[\w.~+\-/]+=*/gi, '$1 [已隐藏]')
    .replace(/([?&]key=)[^&\s#]+/gi, '$1[已隐藏]')
    .replace(/((?:^|[^\w.-])["'“‘]?(?:[\w.-]*[._-])?(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|(?:access|refresh)?token|password|passwd|secret|authorization|cookie|set-cookie|密码|密钥)["'”’]?\s*[:=：＝]\s*)(?:\[已隐藏\]|"[^"\r\n]*"|'[^'\r\n]*'|“[^”\r\n]*”|‘[^’\r\n]*’|[^\s,;&}\]，；。]+)/gim, '$1[已隐藏]')
    .replace(/\b(?:sk-[\w-]{8,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,}|AIza[\w-]{20,}|ya29\.[\w.-]{12,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[已隐藏]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

function friendlyError(label, details, code) {
  const checks = [
    [/DUODESK_ACTION_DENIED/, '客户端拒绝了本次工具操作，未完成核对。请检查项目范围和文件权限，或补充项目内准确路径再重试。'],
    [/\b401\b|not logged in|login required|not authenticated|invalid_api_key|unauthenticated|unauthorized|please (?:log|sign) in|authentication[ _-](?:failed|required|error)/i, '登录已失效或认证失败。请在相应客户端检查账号或服务商设置。'],
    [/\b429\b|quota|rate[_ -]?limit|resource_exhausted|insufficient (?:balance|credit)|credit balance|usage limit/i, '当前额度不足或请求过于频繁，请检查服务商用量或稍后重试。'],
    [/\b403\b|permission_denied|forbidden/i, '服务拒绝访问。请检查账号权限或所选模型是否可用。'],
    [/unexpected eof|\beof\b|stream (?:disconnected|closed|terminated)|econnreset|connection reset|broken pipe/i, '回复流中断，未确认完整回答。请检查网络、代理和模型服务后重试。'],
    [/timed? ?out|context deadline exceeded|failed to connect|connection refused|network (?:error|unreachable)|dns error|connectex/i, '连接失败或超时，请检查网络、代理及服务商状态。'],
    [/invalid (?:model|argument)|model (?:not found|unavailable)|\b40[04]\b/i, '服务不接受此请求，请检查模型和接口配置。'],
    [/\b50[0234]\b|internal server error|service unavailable/i, '服务暂时不可用，请稍后重试。'],
    [/sandbox|access is denied|permission denied|拒绝访问|EACCES|EPERM/i, '本地权限或沙箱初始化失败，请检查项目和客户端的访问权限。'],
    [/unknown (?:flag|option)|unrecognized (?:option|argument)|unexpected argument|flag provided but not defined/i, '当前客户端版本不支持所需的命令行参数，请检查 CLI 版本。'],
  ]
  const hint = checks.find(([pattern]) => pattern.test(details))?.[1]
  return new Error(label + ' ' + (hint ?? (code ? '运行失败（退出码 ' + code + '），请检查 CLI 的登录和服务状态。' : '没有返回完整的最终回答，已暂停。')))
}

function childEnvironment(agent,access) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(?:CODEX_(?!HOME$|API_KEY$).*|(?:DUODESK|RESONANCE)_.*)$/i.test(key)) delete env[key]
    if (access && !access.project &&
        /^(?:PWD|OLDPWD|INIT_CWD|GIT_.*|VSCODE_.*|NODE_OPTIONS|NODE_PATH|BUN_OPTIONS|BASH_ENV|ENV|PYTHONPATH)$/i.test(key)) delete env[key]
    if (agent === 'claude' &&
        /^(?:CODEX_.*|GEMINI_.*|OPENAI_.*|NODE_OPTIONS|NODE_PATH|BUN_OPTIONS|BUN_RUNTIME_TRANSPILER_CACHE_PATH|CLAUDECODE|CLAUDE_CODE_(?!OAUTH_TOKEN$|USE_BEDROCK$|USE_VERTEX$|USE_FOUNDRY$).*|CLAUDE_PLUGIN_.*)$/i.test(key)) delete env[key]
  }
  if (agent === 'claude') {
    env.DISABLE_AUTOUPDATER = '1'
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
  }
  env.NO_COLOR = '1'
  return env
}

// A fixed OS signature check runs before any Windows Claude executable.
// No project text or path is interpolated into this script or its arguments.
const verifyScript = String.raw`$ErrorActionPreference = "Stop"; $f = $env:RESONANCE_VERIFY_FILE; $s = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $f; if ($s.Status -ne "Valid" -or $s.SignerCertificate.GetNameInfo("SimpleName",$false) -ne "Anthropic, PBC") {exit 3}; $v = [Diagnostics.FileVersionInfo]::GetVersionInfo($f); if ($v.ProductName -ne "Claude Code" -or [version]$v.FileVersion -lt [version]"2.1.248") {exit 4}`
export async function verifyClaudeProgram(file, signal) {
  if (!windows) return
  if (signal?.aborted) throw new DOMException('本轮任务已停止。', 'AbortError')
  const root = process.env.SystemRoot || 'C:\\Windows'
  if (!localPath(root) || !localPath(file) || path.basename(file).toLowerCase() !== 'claude.exe')
    throw new Error('Claude Code 可执行文件路径无效。')
  const ps = path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const before = statSync(file,{bigint:true})
  await new Promise((resolve,reject) => {
    childProcess.execFile(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',verifyScript],{
      cwd:path.dirname(ps),shell:false,windowsHide:true,timeout:20000,signal,maxBuffer:8192,
      env:{ SystemRoot:root,windir:root,RESONANCE_VERIFY_FILE:file,PATH:path.join(root,'System32') },
    },error => {
      if (signal?.aborted) return reject(new DOMException('本轮任务已停止。','AbortError'))
      if (!error) return resolve()
      reject(new Error(error.code === 4 ? '请安装支持受限模式的新版 Claude Code。' :
        '无法验证 Claude Code 的 Anthropic 数字签名，请检查官方安装和本地证书状态。'))
    })
  })
  const after = statSync(file,{bigint:true})
  if (!before.isFile() || ['dev','ino','size','mtimeNs','ctimeNs'].some(k => before[k] !== after[k]))
    throw new Error('Claude Code 程序在校验期间发生变化，请重新检测。')
}

function publicMessage(text) {
  if (typeof text !== 'string') return ''
  return redact(text.replace(/<\s*(think(?:ing)?|analysis|reasoning)\b[^>]*>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi, '')).trim()
}

function toolActivity(tool) {
  switch (tool) {
    case 'command_execution': case 'run_command': case 'bash': case 'shell': return '运行命令'
    case 'file_change': case 'edit': case 'write': case 'write_to_file': return '更新文件'
    case 'view_file': case 'read': case 'read_file': return '阅读文件'
    case 'grep': case 'glob': case 'grep_search': case 'find_by_name': case 'codebase_search': return '搜索项目'
    case 'list_dir': case 'ls': return '查看目录'
    case 'web_search': case 'search_web': return '查询外部资料'
    case 'mcp_tool_call': return '调用已配置的工具'
    case 'todo_list': case 'todo_write': return '更新任务清单'
    case 'view_image': return '查看图片'
    default: return ''
  }
}

// Accept only public fields, and require both a final message and a completion event.
// A partial result followed by EOF must never trigger the next agent.
class AccessViolation extends Error {
  constructor(){super('客户端报告了权限外的工具操作，本次调用已停止，已拒绝该答复。请核对已有文件变化。')}
}

const agyWrites=new Set(['write_file','edit_file','write_to_file','replace_file_content','multi_replace_file_content'])
const claudeWrites=new Set(['Write','Edit'])
const protectedNames=['.git','.agents','.claude','.gemini','.codex','.ssh','.aws','.env','.vscode']
const samePath=(a,b)=>windows?a.toLowerCase()===b.toLowerCase():a===b

// A ticket can only narrow the host-authorized execution phase. Neither
// model output nor discussion permissions can select an executor or root.
function authorize(agent,phase,cwd,ticket){
  if(phase!=='execute')return null
  // Preserve the pre-4.3 Codex path for callers already gated by the task engine.
  if(agent==='codex'&&ticket===undefined)return {legacy:true}
  const valid=ticket&&typeof ticket==='object'&&!Array.isArray(ticket)&&
    ['approved','executor','root'].every(k=>Object.hasOwn(ticket,k))&&
    ticket.approved===true&&ticket.executor===agent&&ticket.root===cwd
  if(!valid)throw new Error('执行阶段需要本次批准，执行成员与项目必须一致。')
  try{
    if(localPath(cwd)&&path.dirname(cwd)!==cwd&&!samePath(os.homedir(),cwd)&&
       samePath(realpathSync.native(cwd),cwd)){
      const info=lstatSync(cwd,{bigint:true})
      if(info.isDirectory())return info
    }
  }catch{}
  throw new Error('执行阶段的项目目录不可用或已改变，请重新选择和批准。')
}

function sameDirectory(cwd,original){
  try{
    const dir=lstatSync(cwd,{bigint:true})
    if(dir.isDirectory()&&dir.dev===original.dev&&dir.ino===original.ino&&samePath(realpathSync.native(cwd),cwd))return
  }catch{}
  throw new AccessViolation()
}

// Defense in depth for *reported* paths. The CLI permission policy must
// enforce the scope itself; a received event is not a pre-operation callback.
function projectTarget(cwd,value,scope,allowDirectory=false){
  if(!scope||typeof value!=='string'||!value||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value)||
    /^[\\/]{2}/.test(value)||/^[a-z]:(?![\\/])/i.test(value)||value.split(/[\\/]/).includes('..'))throw new AccessViolation()
  sameDirectory(cwd,scope)
  const file=path.resolve(cwd,value)
  const rel=path.relative(cwd,file)
  if(allowDirectory&&!rel)return '.'
  if(!localPath(file)||!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||redact(rel)!==rel)
    throw new AccessViolation()
  let current=cwd
  for(const name of rel.split(path.sep)){
    if(protectedNames.includes(name.toLowerCase())||/^\.env[._-]/i.test(name)||
      (windows&&/^(?:nul|aux|con|prn|com\d|lpt\d)(?:\.|$)/i.test(name)))throw new AccessViolation()
    current=path.join(current,name)
    try{
      const item=lstatSync(current)
      const valid=current===file?(item.isFile()&&item.nlink===1||allowDirectory&&item.isDirectory()):item.isDirectory()
      if(!valid||item.isSymbolicLink()||!samePath(realpathSync.native(current),current))throw new AccessViolation()
    }catch(e){
      if(e.code!=='ENOENT')throw new AccessViolation()
    }
  }
  return rel.split(path.sep).join('/')
}

// A transcript is a second line of defense, not proof of prevention. In
// particular, Antigravity can report a provider search after it was requested.
function checkReportedTool(agent,name,access,scope){
  if(scope&&agent==='codex')return
  if((agent==='agy'&&agyWrites.has(name))||(agent==='claude'&&claudeWrites.has(name))){
    if(scope)return
    throw new AccessViolation()
  }
  if(agent==='agy'&&/^(?:write|edit|delete|move|rename|create|patch|remove)(?:_|$)/.test(name))throw new AccessViolation()
  if(!access&&!scope){
    if(agent==='codex'&&['file_change','mcp_tool_call','collab_tool_call'].includes(name))throw new AccessViolation()
    if(agent==='agy'&&/^(?:mcp(?:_|$)|run_command$|command$|shell$|bash$|write$|edit$|delete_file$|invoke_subagent$)/.test(name))
      throw new AccessViolation()
    if(agent!=='claude')return
  }
  if(!access)access={project:true,web:false}
  if(agent==='claude'){
    if(name==='EndConversation')return
    if(!access.project||!['Read','Glob','Grep'].includes(name))throw new AccessViolation()
    return
  }
  if(agent==='codex'){
    if(['agent_message','reasoning','todo_list','error'].includes(name))return
    if(name==='web_search'&&access.web)return
    if(!access.project||['web_search','mcp_tool_call','file_change','collab_tool_call'].includes(name))throw new AccessViolation()
    return
  }
  const browser=['search_web','web_search','read_url','read_url_content','view_content_chunk']
  const files=['read','read_file','view_file','view_file_outline','view_code_item','list_dir','ls',
    'grep','grep_search','find_by_name','glob','codebase_search','search_dir','find_file','view_image']
  if((!access.project||!access.web)&&
     !(access.project&&files.includes(name))&&!(access.web&&browser.includes(name)))throw new AccessViolation()
  if(/^(?:mcp(?:_|$)|write_file$|edit_file$|run_command$|command$|shell$|bash$|write_to_file$)/.test(name))throw new AccessViolation()
}

// Never run an event's command. Accept a narrow, single-file read syntax only.
// This includes the Windows wrapper emitted by Codex exec --json.
function codexReadFile(command) {
  if(typeof command!=='string'||command.length>8192||/[\r\n\0]/.test(command))return
  // Windows event strings may still escape every backslash after JSON parsing.
  // Device and UNC paths remain forbidden by the local path checks below.
  let inner=windows?command.trim().replaceAll('\\\\','\\'):command.trim()
  const wrapper=/^(?:"([^"]+)"|'([^']+)'|(.+?))\s+(?:(?:-NoLogo|-NoProfile|-NonInteractive)\s+)*-Command\s+(.+)$/i.exec(inner)
  if(wrapper){
    const shell=(wrapper[1]||wrapper[2]||wrapper[3]).replaceAll('/','\\').toLowerCase()
    const programs=process.env.ProgramFiles||'C:\\Program Files'
    const system=process.env.SystemRoot||'C:\\Windows'
    const desktop=path.win32.join(process.env.USERPROFILE||os.homedir(),'.cache','codex-runtimes',
      'codex-primary-runtime','dependencies','native','powershell','pwsh.exe')
    if(!['powershell','powershell.exe','pwsh','pwsh.exe',desktop.toLowerCase(),
      path.win32.join(programs,'PowerShell','7','pwsh.exe').toLowerCase(),
      path.win32.join(system,'System32','WindowsPowerShell','v1.0','powershell.exe').toLowerCase()].includes(shell))return
    inner=wrapper[4]
    if(/^"[^"]*"$/.test(inner))inner=inner.slice(1,-1)
  }
  const pattern=/^Get-Content\s+((?:(?:-Raw|-Encoding\s+UTF8)\s+)*)-LiteralPath\s+(?:'((?:[^']|'')+)'|"([^"$\x60]+)")((?:\s+(?:-Raw|-Encoding\s+UTF8))*)$/i
  const match=pattern.exec(inner)
  if(!match)return
  const flags=(match[1]+match[4]).trim().toLowerCase().split(/\s+/)
  if(new Set(flags).size!==flags.length)return
  const file=match[2]?.replaceAll("''","'")||match[3]
  if(localPath(file)&&!/[‘’“”]/.test(file))return file
}

// A zero exit code alone cannot prove the file was returned. Compare with
// the complete local UTF-8 text, allowing only PowerShell's extra newline.
// The raw command and file content never enter the public event channel.
function verifiedText(cwd,root,file,output){
  const max=2*1024*1024
  if(!root||!file||typeof output!=='string'||!output.trim()||output.length>max+2)return
  let fd
  try{
    const rel=projectTarget(cwd,file,root)
    if(rel.split('/').some(name=>name.startsWith('.')||
      /(?:^|[._-])(?:passwords?|credentials?|secrets?|tokens?|api[_-]?key|auth|cookies?|id_rsa|id_ed25519)(?:[._-]|$)|密码|密钥|凭据/i.test(name)))return
    const info=lstatSync(file,{bigint:true})
    if(!info.isFile()||info.nlink!==1n||info.size<1n||info.size>BigInt(max))return
    fd=openSync(file,'r')
    const unchanged=()=> {
      const current=fstatSync(fd,{bigint:true})
      return ['dev','ino','size','mtimeNs','ctimeNs','nlink'].every(k=>info[k]===current[k])
    }
    if(!unchanged())return
    const bytes=Buffer.alloc(Number(info.size))
    if(readSync(fd,bytes,0,bytes.length,0)!==bytes.length||bytes.includes(0)||!unchanged())return
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replaceAll('\r\n','\n')
    const result=output.replaceAll('\r\n','\n')
    if(result===text||result===text+'\n')return rel
  }catch{ /* Inaccessible, linked or unsupported content remains unverified. */ }
  finally{if(fd!==undefined)closeSync(fd)}
}

function transcript(agent, emit, cwd, round, access, scope, review=false) {
  // Only a completed, named direct read inside the selected project can
  // corroborate a review. Search results and directory listings are not reads.
  function readPath(value) {
    if(typeof value!=='string'||!value||/[\r\n\t\0]/.test(value))return ''
    const relative=path.relative(cwd,path.resolve(cwd,value))
    if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)||redact(relative)!==relative)return ''
    return relative.split(path.sep).join('/')
  }
  function localFile(value) {
    if(typeof value!=='string'||!value||value.includes('\0')) return ''
    const relative=path.relative(cwd,path.resolve(cwd,value))
    if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)) return ''
    return ' · '+redact(relative).replace(/[\r\n\t]/g,' ').slice(0,240)
  }
  const state = { answer: '', complete: false, failed: false, info: '' }
  const activity = text => emit({ kind: 'activity', text })
  const progress = text => emit({ kind: 'progress', text })
  // Only accept counts from the terminal event. Never infer costs or missing
  // values from character lengths, event deltas or account-level quota.
  function reportUsage(raw) {
    if (!round || !raw || state.complete || state.failed) return
    const count = value => Number.isSafeInteger(value) && value >= 0
    const { input_tokens: input, output_tokens: output, cached_input_tokens: cached = null } = raw
    if (!count(input) || !count(output) || (cached !== null && !count(cached))) return
    const text = '输入 ' + input + ' · 输出 ' + output + (cached === null ? '' : ' · 缓存 ' + cached)
    emit({ kind: 'usage', usage: { input, output, cached }, text })
  }
  function diagnostic(text) {
    if (typeof text === 'string') state.info = (state.info + '\n' + text).slice(-16384)
  }
  // Defer evidence until the entire turn and CLI process have succeeded.
  const evidence=new Map()
  let reviewRoot
  if(review&&agent==='codex'){
    try{reviewRoot=lstatSync(cwd,{bigint:true})}catch{}
  }
  function observeRead(type,item){
    const {id,command}=item
    if(typeof id!=='string'||!id||id.length>128||state.complete||state.failed)return
    if(type==='item.started'){
      if(evidence.has(id)){evidence.set(id,null);return}
      if(evidence.size>=1000||item.status!=='in_progress')return
      const file=codexReadFile(command)
      evidence.set(id,file?{command,file}:null)
    }else if(evidence.has(id)){
      const prior=evidence.get(id)
      if(!prior?.file||prior.command!==command||item.error||item.is_error||item.success===false||
         (type==='item.completed'&&(item.status!=='completed'||item.exit_code!==0))){
        evidence.set(id,null)
      }else if(type==='item.completed'){
        const rel=verifiedText(cwd,reviewRoot,prior.file,item.aggregated_output)
        evidence.set(id,rel?{rel}:null)
      }
    }
  }
  function reportReads(){
    const seen=new Set()
    for(const item of evidence.values()){
      if(!item?.rel||seen.has(item.rel))continue
      seen.add(item.rel)
      emit({kind:'activity',text:'阅读文件完成 · '+item.rel,evidence:true,readPath:item.rel})
    }
  }
  function codex(event) {
    const { type, item } = event
    if (item && ['item.started','item.updated','item.completed'].includes(type))checkReportedTool(agent,item.type,access,scope)
    if(reviewRoot&&item?.type==='command_execution'&&['item.started','item.updated','item.completed'].includes(type))
      observeRead(type,item)
    if (type === 'turn.started') activity('已接收任务')
    if (type === 'turn.completed') {
      reportUsage(event.usage)
      state.complete = true
    }
    if (type === 'turn.failed' || type === 'turn.aborted') {
      state.failed = true
      diagnostic(event.error?.message)
    }
    if (type === 'error') {
      diagnostic(event.message)
      if (/reconnecting|retrying/i.test(event.message)) activity('连接中断，客户端正在重试')
    }
    if (!item || !['item.started', 'item.completed'].includes(type)) return
    const name = toolActivity(item.type)
    if (name) {
      const details=item.type==='file_change'&&Array.isArray(item.changes)?item.changes.slice(0,5).map(c=>localFile(c.path)).join(''):''
      if (type === 'item.started') activity('正在' + name + details)
      else if (item.status === 'failed' || item.exit_code) activity(name + '未成功')
      else activity(name + '完成' + details)
    } else if (item.type === 'agent_message' && type === 'item.completed') {
      const message = publicMessage(item.text)
      if (!message) return
      if (item.phase === 'commentary') progress(message)
      else if (item.phase == null || item.phase === 'final_answer') {
        if (state.answer) progress(state.answer)
        state.answer = message
        if (round && !state.failed && !state.complete) emit({ kind: 'preview', text: message })
      }
    }
  }
  const shown = new Set()
  const reads = new Map()
  const writes = new Map()
  function finishWrite(id,error,value){
    const previous=writes.get(id)
    const target=value==null?previous:projectTarget(cwd,value,scope)
    if(!target||previous&&!samePath(previous,target))throw new AccessViolation()
    writes.delete(id)
    if(error){
      state.failed=true
      diagnostic('DUODESK_ACTION_DENIED')
      activity('更新文件未成功')
      return
    }
    projectTarget(cwd,target,scope)
    activity('更新文件完成'+localFile(target))
  }
  function claude(event) {
    // Never emit assistant deltas, tool inputs/outputs, system metadata, or
    // thinking blocks. Only the terminal public result is a complete answer.
    if (event.type === 'system' && event.subtype === 'init') activity('已接收任务')
    if (event.type === 'system' && event.subtype === 'permission_denied') {
      state.failed = true
      diagnostic('DUODESK_ACTION_DENIED')
    }
    if (event.type === 'error' || (event.type === 'assistant' && event.error)) {
      state.failed = true
      diagnostic(event.error?.message || event.error || event.message)
    }
    const content=event.message?.content
    if(event.type==='assistant'&&Array.isArray(content)){
      for(const block of content)if(block?.type==='tool_use'||block?.type==='server_tool_use'){
        if(event.parent_tool_use_id||block.type==='server_tool_use')throw new AccessViolation()
        checkReportedTool('claude',block.name,access,scope)
      }
    }
    if (Array.isArray(content) && !event.parent_tool_use_id) {
      for (const item of content) {
        if (event.type === 'assistant' && item?.type === 'tool_use') {
          if(claudeWrites.has(item.name)){
            if(!scope||state.complete||typeof item.id!=='string'||!item.id||writes.has(item.id)||reads.has(item.id))throw new AccessViolation()
            const target=projectTarget(cwd,item.input?.file_path,scope)
            writes.set(item.id,target)
            activity('正在更新文件'+localFile(target))
            continue
          }
          if (!['Read','Glob','Grep','EndConversation'].includes(item.name)) {
            state.failed=true
            diagnostic('DUODESK_ACTION_DENIED')
            continue
          }
          if (item.name==='EndConversation')continue
          if(scope){
            const direct=item.name==='Read'
            const location=direct?item.input?.file_path:item.input?.path
            if(direct||location)projectTarget(cwd,location,scope,!direct)
          }
          const file=item.name==='Read'?localFile(item.input?.file_path):''
          const target=item.name==='Read'?readPath(item.input?.file_path):''
          const label=item.name==='Read'?'阅读文件':'搜索项目'
          if(typeof item.id==='string'&&item.id)reads.set(item.id,{label,file,target})
          activity('正在'+label+file)
        }
        if (event.type==='user'&&item?.type==='tool_result'&&writes.has(item.tool_use_id)){
          finishWrite(item.tool_use_id,item.is_error||event.tool_use_result?.is_error)
          continue
        }
        if (event.type === 'user' && item?.type === 'tool_result' && reads.has(item.tool_use_id)) {
          const {label,file,target}=reads.get(item.tool_use_id)
          reads.delete(item.tool_use_id)
          if(item.is_error || event.tool_use_result?.is_error)activity(label+'未成功')
          else emit({kind:'activity',text:label+'完成'+file,evidence:Boolean(target),...(target?{readPath:target}:{})})
        }
      }
    }
    if (event.type !== 'result')return
    if(writes.size)throw new AccessViolation()
    if(event.permission_denials?.length){
      state.failed=true
      diagnostic('DUODESK_ACTION_DENIED')
      return
    }
    if(state.complete || event.subtype!=='success' || event.is_error ||
       (event.stop_reason!=null && event.stop_reason!=='end_turn')) {
      state.failed=true
      diagnostic(event.result)
      if(Array.isArray(event.errors))for(const error of event.errors)diagnostic(error)
      return
    }
    state.answer=publicMessage(event.result)
    const usage=event.usage
    if(usage)reportUsage({input_tokens:usage.input_tokens,output_tokens:usage.output_tokens,
      cached_input_tokens:usage.cache_read_input_tokens??null})
    state.complete=true
  }
  function agy(event) {
    if (event.init) activity('已接收任务')
    const step = event.step_update
    if(step?.step_type==='tool'){
      const name=String(step.tool_name||'').replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase()
      checkReportedTool(agent,name,access,scope)
      const params=step.tool_info?.parameters
      const reported=params?.Path??params?.path??params?.AbsolutePath??params?.absolute_path??params?.file_path??
        params?.FilePath??params?.DirectoryPath??params?.SearchPath
      if(scope&&reported&&!agyWrites.has(name))projectTarget(cwd,reported,scope,true)
      if(agyWrites.has(name)){
        if(state.complete)throw new AccessViolation()
        const info=step.tool_info
        const value=reported??params?.TargetFile??params?.target_file
        const index=step.step_index
        if(!Number.isInteger(index))throw new AccessViolation()
        if(step.state==='ACTIVE'){
          const target=projectTarget(cwd,value,scope)
          if(writes.has(index)&&!samePath(writes.get(index),target))throw new AccessViolation()
          if(!writes.has(index))activity('正在更新文件'+localFile(target))
          writes.set(index,target)
        }else{
          finishWrite(index,step.state!=='DONE'||step.error||info?.error||info?.is_error||info?.success===false,value)
        }
        return
      }
    }
    if (step && typeof step.step_type === 'string' && !shown.has(step.step_index + '/' + step.state)) {
      // step_update.text_delta can contain non-public model data. Only map known
      // step names to fixed activity labels, and wait for the full result.response.
      shown.add(step.step_index + '/' + step.state)
      if (step.step_type === 'agent_response' && step.state === 'ACTIVE') activity('整理回复')
      if (step.step_type === 'tool') {
        const name = String(step.tool_name || '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
        const label = toolActivity(name) || '调用工具'
        const info = step.tool_info
        const params=info?.parameters
        const direct=['view_file','read','read_file'].includes(name)
        const supplied=params?.Path??params?.path??params?.AbsolutePath??params?.absolute_path??params?.file_path??params?.FilePath
        if (step.state === 'ACTIVE') {
          if(direct&&Number.isInteger(step.step_index))reads.set(step.step_index,readPath(supplied))
          activity('正在' + label)
        }
        else if (step.state !== 'DONE' || step.error || info?.error || info?.is_error || info?.success === false) {
          reads.delete(step.step_index)
          activity(label + '未成功')
        } else {
          const target=direct?(supplied==null?reads.get(step.step_index):readPath(supplied)):''
          reads.delete(step.step_index)
          emit({kind:'activity',text:label+'完成'+(target?localFile(target):''),
            evidence:Boolean(target),...(target?{readPath:target}:{})})
        }
      }
    }
    if (event.error) {
      diagnostic(event.error.message ?? event.error)
      state.failed = true
    }
    const result = event.result
    if (result) {
      if(writes.size)throw new AccessViolation()
      if (result.denied_actions?.length) {
        diagnostic('DUODESK_ACTION_DENIED')
        activity('客户端拒绝了部分工具操作')
        state.failed = true
        return
      }
      if (result.status !== 'SUCCESS') {
        state.failed = true
        diagnostic(result.status)
        diagnostic(result.response)
        diagnostic(result.error?.message ?? result.error)
        return
      }
      state.answer = publicMessage(result.response)
      reportUsage(result.usage)
      state.complete = true
    }
  }
  function line(raw) {
    if (!raw.trim()) return
    let event
    try { event = JSON.parse(raw.trim()) } catch {
      diagnostic(raw)
      return
    }
    if (!event || typeof event !== 'object') return
    if (agent === 'codex') codex(event)
    else if(agent === 'claude')claude(event)
    else agy(event)
  }
  return { state, line, diagnostic, reportReads }
}

function terminate(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  if (!windows) {
    try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
    return
  }
  // Stop this invocation and its own children, never another open client or shared server.
  const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
  try {
    const result = childProcess.spawnSync(taskkill, ['/PID', String(child.pid), '/T', '/F'],
      { stdio: 'ignore', windowsHide: true, timeout: 5000 })
    if (result.status !== 0) child.kill()
  } catch { child.kill() }
}

export function validateModel(model = '') {
  if (model !== '' && (typeof model !== 'string' || model.length > 128 ||
      !/^[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i.test(model) || redact(model) !== model)) {
    throw new Error('模型 ID 无效。请填写客户端支持的模型 ID 或留空使用默认模型。')
  }
  return model
}

function discussionAccess(phase,access){
  if(phase!=='round')return null
  if(access===undefined)return {project:true,web:true}
  if(!access||typeof access!=='object'||Array.isArray(access)||
    !Object.hasOwn(access,'project')||!Object.hasOwn(access,'web')||
    typeof access.project!=='boolean'||typeof access.web!=='boolean')
    throw new Error('讨论权限格式无效，请重新确认成员权限。')
  return {project:access.project,web:access.web}
}

function requireEmptyWorkspace(cwd,images){
  if(!Array.isArray(images)||images.length)throw new Error('无项目权限的成员不能接收图片附件。')
  try{
    if(localPath(cwd)&&lstatSync(cwd).isDirectory()&&readdirSync(cwd).length===0)return
  }catch{}
  throw new Error('无项目权限时必须使用独立空目录，本次未启动客户端。')
}

function command(agent, phase, prompt, model, images, access, scope, cwd) {
  const selection = model ? ['--model', model] : []
  const files=access?.project??true
  const web=access?.web??false
  const edit=phase==='execute'&&Boolean(scope)
  if(agent==='claude'){
    // Fail closed if a client does not support any of these options. Safe mode
    // preserves CLI sign-in. Organization-enforced policy remains authoritative.
    const settings={disableAllHooks:true,autoMemoryEnabled:false,permissions:{deny:[
      'Read(./.env*)','Read(./**/.env*)','Read(./.git/**)','Read(./**/.git/**)',
      'Read(./.ssh/**)','Read(./.aws/**)','Read(./**/credentials*)','Read(./**/secrets*)'
    ]}}
    if(edit){
      for(const tool of ['Write','Edit'])for(const name of protectedNames){
        settings.permissions.deny.push(tool+'(./'+name+(name==='.env'?'*)':'/**)'))
      }
    }
    const tools=edit?'Read,Glob,Grep,Edit,Write':files?'Read,Glob,Grep':''
    const denied=['mcp__*','Bash','PowerShell','NotebookEdit','Agent','Task','WebFetch','WebSearch','Skill']
    if(!edit)denied.push('Write','Edit')
    if(!files)denied.push('Read','Glob','Grep')
    return {
      args:['--print','--verbose','--output-format','stream-json','--input-format','text',
        '--no-session-persistence','--restricted','--safe-mode','--no-chrome',
        '--disable-slash-commands','--strict-mcp-config','--permission-mode',edit?'acceptEdits':'dontAsk',
        '--permission-prompts','none','--tools',tools,
        '--disallowedTools',denied.join(','),
        '--settings',JSON.stringify(settings),...selection],
      input:prompt
    }
  }
  if (agent === 'codex') {
    const policy = edit ? 'workspace-write' : 'read-only'
    const media=phase==='round'&&files?images.flatMap(file=>['--image',file]):[]
    // Use the built-in web tool. The local command sandbox remains read-only.
    // shell_tool controls command exposure. unified_exec alone does not remove
    // execution tools. Unsupported feature names must fail, never be retried.
    const disabled=['apps','browser_use','computer_use','hooks','plugins','multi_agent_v2','image_generation']
    if(!files)disabled.push('shell_tool','shell_snapshot','view_image','code_mode','code_mode_host','code_mode_only')
    const discussion = !edit ? [...(phase==='round'?['--web-search',web?'live':'disabled']:[]),'--no-read-memories',
      ...disabled.flatMap(name=>['--disable',name]),'-c','mcp_servers={}',
      ...(!files?['--ignore-user-config','-c','project_doc_max_bytes=0']:[])] : []
    return {
      args: ['--no-daemon', '--ask-for-approval', 'never', 'exec', '--json', '--ephemeral',
        '--skip-git-repo-check', '--no-subagents', '--color', 'never', '--sandbox', policy,
        ...discussion, ...selection, ...media, '-'],
      input: phase==='review'?prompt+"\n\n验收读取方式：对需要核对的普通 UTF-8 文本文件，逐个单独运行 Get-Content -LiteralPath '文件完整绝对路径' -Raw -Encoding UTF8，每次一条命令，不使用管道、拼接或输出截断。请直接检查内容，仅在答复中列出必要的依据，不回显敏感信息。":prompt,
    }
  }
  // agy 1.6 ignores piped text in -p mode. Bound CreateProcess command length,
  // including the extra quoting required by libuv on Windows.
  let escapedSize = prompt.length
  let slashes = 0
  for (const c of prompt) {
    if (c === '"') escapedSize += slashes + 1
    slashes = c === '\\' ? slashes + 1 : 0
  }
  if (windows && escapedSize + slashes > 30_000) throw new Error('Antigravity 的任务上下文过长，请缩短输入或新建讨论。')
  // Restrict this one invocation only. Do not change the user's global or IDE settings.
  const deny=edit?['command(*)','mcp(*)']:['write_file(*)','command(*)','mcp(*)']
  if(!files)deny.push('read_file(*)')
  if(!web)deny.push('read_url(*)')
  if(!files||!web)deny.push('execute_url(*)','download_url(*)')
  if(edit)for(const name of protectedNames)deny.push('write_file('+path.join(cwd,name).replaceAll('\\','/')+')')
  const settings = ['--settings',JSON.stringify({
    permissions:{deny,...(edit?{allow:[]}:{})},allowNonWorkspaceAccess:false,
    toolPermission:!files&&!web?'strict':'request-review'
  })]
  if(windows&&escapedSize+slashes+settings[1].length>31_000)throw new Error('工作目录或发言过长，请缩短后重试。')
  return {
    args: ['--mode', edit?'accept-edits':'plan', '--no-server', '--sandbox', '--disable-slash-commands',
      '--output-format', 'stream-json', '--print-timeout', edit?'120m':'45m', ...settings, ...selection, '-p', prompt],
    input: '',
  }
}

export async function runAgent({ agent, phase, cwd, prompt, model, images=[], signal, access, execution, onEvent = () => {},
  timeoutMs = (phase === 'execute' ? 120 : 45) * 60_000 }) {
  const cancelled = () => new DOMException('本轮任务已停止。', 'AbortError')
  if (signal?.aborted) throw cancelled()
  if (!agents.includes(agent) ||
      !['proposal', 'response', 'execute', 'review', 'round'].includes(phase)) throw new Error('协作角色或阶段不正确。')
  const selection = validateModel(model)
  if (!path.isAbsolute(cwd) || typeof prompt !== 'string' || !prompt.trim()) throw new Error('请选择有效的项目目录并填写任务。')
  const scope=authorize(agent,phase,cwd,execution)
  const limits=discussionAccess(phase,access)
  if(limits&&!limits.project)requireEmptyWorkspace(cwd,images)
  const label = {codex:'Codex',agy:'Antigravity',claude:'Claude Code'}[agent]
  const details={}
  const file = detect(details)[agent]
  if(!file&&details[agent].custom)throw new Error(label+' 自定义路径不可用，请重新选择对应的可执行文件或恢复自动检测。')
  if (!file) throw new Error('未找到 ' + label + ' 命令行程序，请检查安装和 PATH。')
  if(agent==='claude')await verifyClaudeProgram(file,signal)
  if(signal?.aborted)throw cancelled()
  if(agent==='claude'&&limits&&!limits.project)requireEmptyWorkspace(cwd,images)
  if(scope&&!scope.legacy)sameDirectory(cwd,scope)
  const { args, input } = command(agent, phase, prompt, selection, images, limits, scope, cwd)

  return new Promise((resolve, reject) => {
    let child
    try {
      child = childProcess.spawn(file, args, {
        cwd, env: childEnvironment(agent,limits), windowsHide: true, shell: false,
        detached: !windows, stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch {
      reject(new Error(label + ' 无法启动，请检查项目路径和客户端安装。'))
      return
    }
    let pending = ''
    let stopped = null
    const { state, diagnostic, line, reportReads } = transcript(agent, onEvent, cwd, phase === 'round',limits,scope,phase==='review')
    function releasePipes() {
      child.stdout.destroy()
      child.stderr.destroy()
      child.stdin.destroy()
    }
    const stop = error => {
      if (stopped) return
      stopped = error
      // Descendants can inherit stdout even after the original process exits.
      // Never let inherited handles stall a cancellation indefinitely.
      if (child.exitCode !== null || child.signalCode !== null) releasePipes()
      else child.once('exit', releasePipes)
      terminate(child)
    }
    const abort = () => stop(cancelled())
    const timer = setTimeout(() => stop(new Error(label + ' 本次任务已超时，已停止并等待你的决定。')), timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })

    function receive(text, flush = false) {
      if (stopped) return
      const lines = (pending + text).split('\n')
      pending = flush ? '' : lines.pop()
      if (pending.length > maxLine || lines.some(entry => entry.length > maxLine)) {
        stop(new Error(label + ' 单条消息过大，已暂停。'))
        return
      }
      try {
        for (const entry of lines) {
          if (stopped) break
          line(entry)
        }
      } catch (error) {
        stop(error instanceof AccessViolation ? error : new Error(label + ' 消息处理失败，已暂停。'))
      }
    }
    child.stdout.setEncoding('utf8').on('data', receive)
    child.stderr.setEncoding('utf8').on('data', diagnostic)
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      stream.on('error', error => {
        diagnostic(error.code)
        state.failed = true
      })
    }
    child.once('error', error => {
      diagnostic(error.code)
      state.failed = true
    })
    child.once('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      receive('', true)
      if (stopped) reject(stopped)
      else if (code !== 0 || state.failed || !state.complete || !state.answer) reject(friendlyError(label, state.info, code))
      else {
        try{reportReads();resolve(state.answer)}
        catch{reject(new Error(label+' 无法保存读取记录，请核对成果。'))}
      }
    })
    child.stdin.end(input, 'utf8')
  })
}
