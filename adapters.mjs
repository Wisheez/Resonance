import childProcess from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const windows = process.platform === 'win32'
const maxLine = 16 * 1024 * 1024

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
  const installed = { codex: [], agy: [] }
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
    [/\b401\b|not logged in|login required|not authenticated|invalid_api_key|unauthenticated|unauthorized|please (?:log|sign) in|authentication (?:failed|required)/i, '登录已失效或认证失败。请在相应客户端检查账号或服务商设置。'],
    [/\b429\b|quota|rate[_ -]?limit|resource_exhausted|insufficient (?:balance|credit)/i, '当前额度不足或请求过于频繁，请检查服务商用量或稍后重试。'],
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

function childEnvironment() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(?:CODEX_(?!HOME$|API_KEY$).*|(?:DUODESK|RESONANCE)_.*)$/i.test(key)) delete env[key]
  }
  env.NO_COLOR = '1'
  return env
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
function transcript(agent, emit, cwd, round) {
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
  function codex(event) {
    const { type, item } = event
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
  function agy(event) {
    if (event.init) activity('已接收任务')
    const step = event.step_update
    if (step && typeof step.step_type === 'string' && !shown.has(step.step_index + '/' + step.state)) {
      // step_update.text_delta can contain non-public model data. Only map known
      // step names to fixed activity labels, and wait for the full result.response.
      shown.add(step.step_index + '/' + step.state)
      if (step.step_type === 'agent_response' && step.state === 'ACTIVE') activity('整理回复')
      if (step.step_type === 'tool') {
        const name = String(step.tool_name || '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
        const label = toolActivity(name) || '调用工具'
        const info = step.tool_info
        if (step.state === 'ACTIVE') activity('正在' + label)
        else if (step.state !== 'DONE' || step.error || info?.error || info?.is_error || info?.success === false) {
          activity(label + '未成功')
        } else {
          // A completed read/search is an observable event, not proof that all deliverables were verified.
          const evidence = ['view_file', 'read', 'read_file', 'grep', 'grep_search', 'codebase_search', 'find_by_name'].includes(name)
          const file=evidence?localFile(info?.parameters?.Path||info?.parameters?.path):''
          emit({ kind: 'activity', text: label + '完成' + file, evidence })
        }
      }
    }
    if (event.error) {
      diagnostic(event.error.message ?? event.error)
      state.failed = true
    }
    const result = event.result
    if (result) {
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
    else agy(event)
  }
  return { state, line, diagnostic }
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

function command(agent, phase, prompt, model, images) {
  const selection = model ? ['--model', model] : []
  if (agent === 'codex') {
    const policy = phase === 'execute' ? 'workspace-write' : 'read-only'
    const media=phase==='round'?images.flatMap(file=>['--image',file]):[]
    // Use the built-in web tool. The local command sandbox remains read-only.
    const discussion = phase === 'round' ? ['--web-search', 'live', '--no-read-memories',
      '--disable','apps','--disable','browser_use','-c','mcp_servers={}'] : []
    return {
      args: ['--no-daemon', '--ask-for-approval', 'never', 'exec', '--json', '--ephemeral',
        '--skip-git-repo-check', '--no-subagents', '--color', 'never', '--sandbox', policy,
        ...discussion, ...selection, ...media, '-'],
      input: prompt,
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
  const readOnly = phase === 'round' ? ['--settings',JSON.stringify({
    permissions:{deny:['write_file(*)','command(*)','mcp(*)']},allowNonWorkspaceAccess:false
  })] : []
  return {
    args: ['--mode', 'plan', '--no-server', '--sandbox', '--disable-slash-commands',
      '--output-format', 'stream-json', '--print-timeout', '45m', ...readOnly, ...selection, '-p', prompt],
    input: '',
  }
}

export async function runAgent({ agent, phase, cwd, prompt, model, images=[], signal, onEvent = () => {},
  timeoutMs = (phase === 'execute' ? 120 : 45) * 60_000 }) {
  const cancelled = () => new DOMException('本轮任务已停止。', 'AbortError')
  if (signal?.aborted) throw cancelled()
  if (!['codex', 'agy'].includes(agent) ||
      !['proposal', 'response', 'execute', 'review', 'round'].includes(phase) ||
      (agent === 'agy' && phase === 'execute')) throw new Error('协作角色或阶段不正确。')
  const selection = validateModel(model)
  if (!path.isAbsolute(cwd) || typeof prompt !== 'string' || !prompt.trim()) throw new Error('请选择有效的项目目录并填写任务。')
  const label = agent === 'codex' ? 'Codex' : 'Antigravity'
  const file = detect()[agent]
  if (!file) throw new Error('未找到 ' + label + ' 命令行程序，请检查安装和 PATH。')
  const { args, input } = command(agent, phase, prompt, selection, images)

  return new Promise((resolve, reject) => {
    let child
    try {
      child = childProcess.spawn(file, args, {
        cwd, env: childEnvironment(), windowsHide: true, shell: false,
        detached: !windows, stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch {
      reject(new Error(label + ' 无法启动，请检查项目路径和客户端安装。'))
      return
    }
    let pending = ''
    let stopped = null
    const { state, diagnostic, line } = transcript(agent, onEvent, cwd, phase === 'round')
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
      } catch {
        stop(new Error(label + ' 消息处理失败，已暂停。'))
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
      else resolve(state.answer)
    })
    child.stdin.end(input, 'utf8')
  })
}
