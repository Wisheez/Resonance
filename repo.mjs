// Local, read-only repository inspection. Only paths and metadata cross this boundary.
import { execFile } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { lstat, opendir, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const onWindows = process.platform === 'win32'
// Resolve before switching cwd, so a project's git.exe cannot shadow the installed one.
const gitPath = (process.env.PATH ?? '').split(path.delimiter)
  .map(p => p.replace(/^"|"$/g, '')).filter(path.isAbsolute)
  .map(p => path.join(p, onWindows ? 'git.exe' : 'git')).find(existsSync)
const caps = { indexed: 100000, stats: 20000, report: 300 }
const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
  GIT_ALLOW_PROTOCOL: '', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' }
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) delete env[key]

async function git(cwd, args) {
  return run(gitPath, ['--no-pager', '-c', 'core.fsmonitor=false',
    '-c', 'core.hooksPath=' + (onWindows ? 'NUL' : '/dev/null'),
    '-c', 'submodule.recurse=false', ...args],
  { cwd, env, windowsHide: true, timeout: 15000, maxBuffer: 20 * 1024 * 1024 })
}

async function locate(cwd) {
  if (!gitPath) return null
  try {
    const { stdout } = await git(cwd, ['rev-parse', '--show-toplevel', '--show-prefix'])
    const [top, prefix] = stdout.split(/\r?\n/)
    const root = path.normalize(top)
    if (path.relative(path.resolve(root, prefix), cwd)) throw new Error('工作区路径不一致')
    return { root, prefix }
  } catch (error) {
    if (error.stderr?.includes('not a git repository')) return null
    throw error
  }
}

// Never display a raw URL or copy one into a snapshot / error message.
function remoteLabel(config) {
  const list = config.split('\0').filter(Boolean)
  if (!list.length) return ''
  const item = list.find(s => s.startsWith('remote.origin.url\n')) ?? list[0]
  const value = item.slice(item.indexOf('\n') + 1)
  const fallback = '已配置远端'
  let pair
  try {
    const scp = /^(?:[^/@\s]+@)?github\.com:([^?#\s]+)/i.exec(value)
    if (scp) pair = scp[1]
    else {
      const url = new URL(value)
      if (url.hostname !== 'github.com') return fallback
      pair = url.pathname.slice(1)
    }
  } catch { return fallback }
  pair = pair.replace(/\/$/, '').replace(/\.git$/i, '')
  if (!/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(pair)
    || /(?:github_pat_|gh[pousr]_|glpat-|sk-)[\w-]{6,}/i.test(pair)) return fallback
  return pair
}

async function status(cwd, prefix) {
  // Even a read-only 'git status' can run a clean or process filter by default.
  const names = await git(cwd, ['config', '-z', '--name-only', '--get-regexp',
    '^filter\\..*\\.(clean|process|required)$']).catch(e => {
    if (e.code === 1) return { stdout: '' }
    throw e
  })
  const overrides = []
  for (const key of names.stdout.split('\0').filter(Boolean)) {
    if (/[=\r\n]/.test(key)) throw new Error('无法隔离 Git 过滤器')
    overrides.push('-c', key + (key.endsWith('.required') ? '=false' : '='))
  }
  const { stdout, stderr } = await git(cwd, [...overrides, 'status', '--porcelain=v1', '-z',
    '--no-renames', '--ignore-submodules=all', '--untracked-files=all', '--', '.'])
  const dirty = new Set()
  for (const record of stdout.split('\0')) {
    if (!record) continue
    const file = record.slice(3)
    if (file.startsWith(prefix)) dirty.add(file.slice(prefix.length))
  }
  return { dirty, incomplete: Boolean(stderr) }
}

export async function inspectRepo(cwd) {
  const dir = await realpath(cwd)
  const info = { git: false, root: dir, branch: '', remote: '', dirty: 0 }
  let repo
  try { repo = await locate(dir) } catch { return { ...info, dirty: -1 } }
  if (!repo) return info
  const [branch, remote, state] = await Promise.all([
    git(dir, ['symbolic-ref', '--short', '-q', 'HEAD']).then(r => r.stdout.trim()).catch(() => 'HEAD'),
    git(dir, ['config', '--local', '-z', '--get-regexp', '^remote\\..*\\.url$'])
      .then(r => remoteLabel(r.stdout)).catch(() => ''),
    status(dir, repo.prefix).catch(() => null)
  ])
  return { git: true, root: repo.root, branch, remote, dirty: state?.dirty.size ?? -1 }
}

// Do not hash large or sensitive project files. Metadata for already dirty files
// distinguishes a new edit from an unrelated change that predates this run.
const stamp = s => [s.size, s.mtimeNs, s.ctimeNs, s.ino, s.mode].join('.')
const safeName = name => name && !name.split('/').some(p =>
  !p || p === '.' || p === '..' || (onWindows && /[:\\]/.test(p)))

async function gitSnapshot(dir, repo) {
  const [index, state, revision, branch] = await Promise.all([
    git(dir, ['ls-files', '-v', '-z', '--stage', '--', '.']), status(dir, repo.prefix),
    git(dir, ['rev-parse','--verify','--quiet','HEAD']).then(r=>r.stdout.trim()).catch(e=>{
      if(e.code===1)return 'unborn'
      throw e
    }),
    git(dir, ['symbolic-ref','-q','HEAD']).then(r=>r.stdout.trim()).catch(e=>{
      if(e.code===1)return 'detached'
      throw e
    })
  ])
  const data = new Map()
  const masked = []
  const notes = new Set()
  if (state.incomplete || index.stderr) notes.add('Git 报告警告，可能有路径未扫描')
  for (const entry of index.stdout.split('\0')) {
    if (!entry) continue
    const sep = entry.indexOf('\t')
    const name = entry.slice(sep + 1)
    if (sep < 0 || !safeName(name)) continue
    const indexed=entry.slice(2,sep)
    if (indexed.startsWith('120000 ') || indexed.startsWith('160000 ')) {
      notes.add('未遍历符号链接和子模块')
      continue
    }
    if (data.size >= caps.indexed) {
      notes.add('索引文件过多，仅检查前 ' + caps.indexed + ' 项')
      break
    }
    // Git status can omit assume-unchanged and skip-worktree entries.
    if (/[a-zS]/.test(entry[0])) masked.push(name)
    data.set(name, indexed)
  }
  const dirs = new Map([['', true]])
  function isDir(name) {
    if (!dirs.has(name)) {
      const parent = name.slice(0, Math.max(0, name.lastIndexOf('/')))
      dirs.set(name, Promise.resolve(isDir(parent)).then(async ok =>
        ok && (await lstat(path.join(dir, name))).isDirectory()))
    }
    return dirs.get(name)
  }
  const dirty = [...state.dirty].slice(0, caps.stats)
  if (dirty.length < state.dirty.size) notes.add('仅检查前 ' + caps.stats + ' 个未提交路径')
  async function inspect(name) {
    if (!safeName(name)) { notes.add('跳过嵌套仓库或特殊路径'); return }
    try {
      const parent = name.slice(0, Math.max(0, name.lastIndexOf('/')))
      if (!await isDir(parent)) { notes.add('跳过链接或非目录路径'); return }
      const stat = await lstat(path.join(dir, name), { bigint: true })
      if (stat.isFile()) data.set(name, (data.get(name) ?? '') + ':' + stamp(stat))
      else notes.add('未遍历链接或特殊文件')
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') data.delete(name)
      else notes.add('部分路径无法访问')
    }
  }
  const candidates=[...new Set([...dirty,...masked])]
  if(candidates.length>caps.stats)notes.add('部分特殊索引标记未扫描')
  const pending=candidates.slice(0,caps.stats)
  for (let i = 0; i < pending.length; i += 32) await Promise.all(pending.slice(i, i + 32).map(inspect))
  return { kind: 'git', data: [...data], dirty, notes: [...notes], revision, branch }
}

async function folderSnapshot(dir) {
  const data = []
  const notes = new Set()
  const pending = ['']
  let count = 0
  scan: while (pending.length) {
    const sub = pending.pop()
    const folder = path.join(dir, sub)
    if (existsSync(path.join(folder, '.git'))) {
      notes.add('跳过无法识别或嵌套的 Git 仓库')
      continue
    }
    try {
      for await (const entry of await opendir(folder)) {
        if (++count > caps.stats) {
          notes.add('仅检查前 ' + caps.stats + ' 个目录项')
          break scan
        }
        const name = sub ? sub + '/' + entry.name : entry.name
        if (entry.isDirectory()) {
          if (/^(\.git|node_modules|\.venv|__pycache__|\.cache)$/i.test(entry.name))
            notes.add('跳过依赖和缓存目录')
          else pending.push(name)
        } else if (entry.isFile()) {
          try {
            const s = await lstat(path.join(dir, name), { bigint: true })
            if (s.isFile()) data.push([name, stamp(s)])
          } catch { notes.add('部分路径无法访问') }
        } else notes.add('跳过链接或特殊文件')
      }
    } catch { notes.add('部分目录无法访问') }
  }
  return { kind: 'folder', data, dirty: [], notes: [...notes] }
}

export async function snapshot(cwd) {
  try {
    const dir = await realpath(cwd)
    const repo = await locate(dir)
    return await (repo ? gitSnapshot(dir, repo) : folderSnapshot(dir))
  } catch {
    // Do not fall back to walking an inaccessible Git worktree, which would
    // expose paths excluded by its ignore rules.
    return { kind: 'unavailable', data: [], dirty: [], notes: ['无法读取项目快照'] }
  }
}

// Bind an approval to the observed project, not just the conversation revision.
// Persist two digests, never a second copy of the file list or the source files.
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function approvalStamp(cwd,repo,scan){
  if(!scan||scan.kind==='unavailable'||repo?.dirty===-1)return null
  if(scan.notes?.some(note=>/仅检查前|未扫描|部分路径无法访问|部分目录无法访问|无法识别/.test(note)))return null
  const dir=lstatSync(cwd,{bigint:true})
  if(!dir.isDirectory())return null
  const identity=digest([String(dir.dev),String(dir.ino),String(dir.birthtimeNs),cwd,repo?.root,
    repo?.git,repo?.branch,repo?.remote,scan.kind,scan.branch,scan.revision])
  const entries=[...(scan.data||[])].sort(([a],[b])=>a===b?0:a<b?-1:1)
  const files=digest([entries,[...(scan.dirty||[])].sort(),[...(scan.notes||[])].sort()])
  return {identity,files}
}

// An ACL change alone can advance ctime on Windows. This distinction is
// for reporting only. approvalStamp still includes the entire raw stamp.
function ctimeOnly(a,b){
  if(typeof a!=='string'||typeof b!=='string')return false
  // [Git index entry:]size.mtimeNs.ctimeNs.ino.mode
  const pattern=/^((?:[^:]*:)?\d+\.-?\d+\.)-?\d+(\.\d+\.\d+)$/
  const left=pattern.exec(a),right=pattern.exec(b)
  return left&&right&&left[1]===right[1]&&left[2]===right[2]
}
const showMetadataPath=name=>safeName(name)&&name.length<=220&&
  !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]|(?:^|\/)\.|password|credential|token|secret|api[_-]?key|\.pem$|\.key$/i.test(name)

export function changes(before, after) {
  if (!before || !after || before.kind !== after.kind || before.kind === 'unavailable') {
    return { files: [], summary: '快照不可用或仓库状态已变，无法比较本轮变动，请独立核查。' }
  }
  const a = new Map(before.data)
  const b = new Map(after.data)
  const prior = new Set(before.dirty)
  const files = []
  const metadata=[]
  let added = 0, removed = 0, overlap = 0
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    if (a.get(name) === b.get(name)) continue
    if (ctimeOnly(a.get(name),b.get(name))) { metadata.push(name); continue }
    files.push(name)
    if (!a.has(name)) added++
    if (!b.has(name)) removed++
    if (prior.has(name)) overlap++
  }
  const notes = new Set([...before.notes, ...after.notes])
  const lines = [files.length
    ? '本轮观察到新增 ' + added + '、修改 ' + (files.length - added - removed) + '、删除 ' + removed + ' 项。'
    : metadata.length?'本轮未发现其他文件变动。':'本轮未观察到文件变化。']
  const metadataOnly=metadata.sort().filter(showMetadataPath).slice(0,Math.min(8,Math.max(0,caps.report-files.length)))
  const metadataOmitted=metadata.length-metadataOnly.length
  if(metadata.length)lines.push('另有 '+metadata.length+' 项仅状态时间变化，未确认内容是否变化，不计入修改或必读清单。'+
    (metadataOmitted?'受路径或长度限制，省略 '+metadataOmitted+' 项。':''))
  if (before.kind === 'git') {
    lines.push('执行前已有 ' + prior.size + ' 个未提交路径，本轮涉及其中 ' + overlap + ' 个。忽略文件不计。')
  }
  lines.push('按' + (before.kind === 'git' ? '索引及' : '') + '文件元数据比较，可能漏报或含并发改动。')
  if (files.length > caps.report) notes.add('清单仅列前 ' + caps.report + ' 项')
  if (notes.size) lines.push([...notes].join('。') + '。')
  const shown=files.sort().slice(0,caps.report)
  return { files:shown, deleted:shown.filter(name=>!b.has(name)), omitted:files.length-shown.length, metadataOnly,metadataOmitted,summary:lines.join('') }
}
