import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { redact } from './adapters.mjs'
import { createHash } from 'node:crypto'
import { speakerName } from './discussion.mjs'
import { isAgentId, isProviderId } from './modes.mjs'
import { officePreview, wordArchive } from './office.mjs'
import { pdfPreview } from './pdf-preview.mjs'

const text = /\.(?:txt|md|markdown|csv|tsv|jsonl?|ya?ml|xml|log|tex|bib|rst|toml|sql|las|rtf)$/i
const document = /\.(?:pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|bmp|tiff?|svg)$/i
const privateName = /^(?:\.git|\.gitconfig|\.git-credentials|\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker|\.config|\.codex|\.gemini|\.npmrc|\.netrc|\.env(?:[._-].*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?)$/i
const credential = /(?:^|[._-])(?:passwords?|passwds?|credentials?|secrets?|tokens?|service[_-]?account|private[_-]?key|api[_-]?key|auth|cookies?)(?:[._-]|$)|密码|密钥|凭据/i
const maxExcerpt = 1600
const safeText = s => redact(String(s ?? '').replace(/((?:密码|密钥|口令|token|password|api[_-]?key)\s*：)[^\r\n]*/gi, '$1[已隐藏]'))

function local(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || /^[\\/]{2}/.test(p) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(p)) ||
    /[:\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(p.slice(path.parse(p).root.length)))
    throw new Error('请从本地项目文件夹中选择材料。')
  if (p.split(/[\\/]/).some(part => privateName.test(part) || /[. ]$/.test(part)))
    throw new Error('无法附加凭据、隐藏配置或版本库中的私有文件。')
  return p
}

function validate(root, p) {
  const rel = path.relative(root, local(p))
  if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep))
    throw new Error('材料必须是当前项目内的文件，不能通过链接访问项目外部。')
  if (rel.split(path.sep).some(part => credential.test(part)) || redact(p) !== p)
    throw new Error('文件可能包含凭据，请移除后再发送。')
  if (!text.test(p) && !document.test(p))
    throw new Error('不支持此文件类型，请选择文本、文档、表格或图片。')
}

function textPreview(fd, size) {
  const chunk = Buffer.alloc(Math.min(size, 16384))
  const bytes = chunk.subarray(0, readSync(fd, chunk, 0, chunk.length, 0))
  const utf16 = bytes[0] === 255 && bytes[1] === 254
  if (!utf16 && bytes.includes(0)) return ''
  try {
    return new TextDecoder(utf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes, { stream: true })
  } catch { return '' }
}

function excerpt(fd, file, size) {
  const raw = text.test(file) ? textPreview(fd, size) :
    /\.pdf$/i.test(file) ? pdfPreview(fd, size) :
    /\.(docx|xlsx)$/i.test(file) ? officePreview(fd, size, /\.xlsx$/i.test(file)) : ''
  // Assignment redaction cannot match passwords stored below a column heading.
  if (/(?:^|[,;\t\r\n]) *["']?(?:密码|密钥|口令|password|secret|(?:access[_-]?)?token|api[_-]?key)["']? *(?:[,;\t\r\n]|$)/i.test(raw))
    throw new Error('材料疑似包含凭据列，请移除该列后再选择。')
  const safe = safeText(raw).trim()
  return safe.length > maxExcerpt ? safe.slice(0, maxExcerpt - 1).toWellFormed() + '…' : safe
}

// Only an explicit, bounded image selection may become a direct CLI attachment.
function imageDigest(fd,file,size){
  if(size<12||size>8*1024*1024||file.includes(',')||!/\.(png|jpe?g|webp)$/i.test(file))return ''
  const data=Buffer.alloc(size)
  if(readSync(fd,data,0,size,0)!==size)return ''
  const png=/\.png$/i.test(file)&&data.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
  const jpeg=/\.jpe?g$/i.test(file)&&data.subarray(0,3).toString('hex')==='ffd8ff'
  const webp=/\.webp$/i.test(file)&&data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP'
  return (png||jpeg||webp)?createHash('sha256').update(data).digest('hex'):''
}
export function currentImages(cwd,files=[]){
  const paths=[]
  let remaining=16*1024*1024
  for(const f of files){
    if(!f.digest||f.size>remaining||!/\.(png|jpe?g|webp)$/i.test(f.path))continue
    try{
      const [current]=prepareMaterials(cwd,[f.path])
      if(current.digest===f.digest&&current.path===f.path){paths.push(current.path);remaining-=current.size}
    }catch{ /* A deleted, inaccessible or replaced file cannot be an image argument. */ }
  }
  return paths
}

// Revalidate even native picker results. No directory scans, temporary copies or shell commands.
export function prepareMaterials(cwd, paths = []) {
  if (!Array.isArray(paths) || paths.length > 8) throw new Error('每次最多选择 8 个材料文件。')
  if (!paths.length) return []
  const chosen = new Map()
  try {
    const root = local(realpathSync.native(local(cwd)))
    if (path.dirname(root) === root) throw new Error('请选择具体的项目文件夹。')
    for (const selected of paths) {
      local(selected)
      // Windows file dialogs and TEMP can use 8.3 parent directory aliases.
      // Require the alias to resolve to this same project before walking down it.
      let lexicalRoot=root
      if(process.platform==='win32' && /~\d+[\\/]/.test(selected)){
        let p=path.dirname(selected)
        for(let n=0;n<40&&p!==path.dirname(p);n++,p=path.dirname(p)){
          if(realpathSync.native(p)===root){lexicalRoot=p;break}
        }
      }
      validate(lexicalRoot,selected)
      const file = realpathSync.native(selected)
      validate(root, file)
      if (chosen.has(file)) continue
      const spec = lstatSync(file, { bigint: true })
      if (!spec.isFile() || spec.nlink !== 1n) throw new Error('请选择普通项目文件，不支持目录或硬链接。')
      const fd = openSync(file, 'r')
      try {
        const opened = fstatSync(fd, { bigint: true })
        if (opened.dev !== spec.dev || opened.ino !== spec.ino || opened.nlink !== 1n ||
          realpathSync.native(selected) !== file) throw new Error('材料文件已更换，请重新选择。')
        const size = Number(opened.size)
        const digest=imageDigest(fd,file,size)
        chosen.set(file, { name: path.basename(file), path: file, size, excerpt: excerpt(fd, file, size), ...(digest?{digest}:{}) })
      } finally { closeSync(fd) }
    }
    return [...chosen.values()]
  } catch (e) {
    if (e.code) throw new Error('无法读取材料，请确认项目文件仍存在且可访问。')
    throw e
  }
}

const publicEntry = e => e && !e.private && !e.hidden && e.shareable !== false
const visible = e => publicEntry(e) && !e.superseded
const pad = n => String(n).padStart(2, '0')
function date(ms, short = false) {
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const clock = pad(d.getHours()) + ':' + pad(d.getMinutes())
  return short ? clock : d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + clock
}

// Both formats consume the same allowlisted fields. Keep prompts, step metadata, file
// contents and absolute paths out of the document, including the list of marked messages.
function minutes(t) {
  const clean = s => {
    let value = safeText(s).replace(/\r\n?/g, '\n').replace(/[\ufffe\uffff]/g, '').toWellFormed().trim()
    if (t.cwd) value = value.replaceAll(t.cwd, '.').replaceAll(t.cwd.replaceAll('\\', '/'), '.')
    return value.replace(/(?<!\w)(?:(?:file:\/\/\/)?[a-z]:[\\/](?![\\/])|\\\\(?=[^\s\\]+\\))(?:[^\r\n\t:"'“”<>，。；！？、[\]()]{0,768}[\\/])?[^\s"'“”<>，。；！？、[\]()]*/gi, '[本地路径已隐藏]')
  }
  const line = s => clean(s).replace(/\s+/g, ' ')
  const rows = []
  const add = (style, text, extra) => { if (text) rows.push({ style, text, ...extra }) }
  // Only public, attributable entries can be quoted. A redo replaces the
  // stand-alone answer but does not retract an earlier public quotation.
  const sources = t.entries.filter(e => publicEntry(e) &&
    (e.kind === 'user' && e.who === 'me' || ['summary','answer'].includes(e.kind) && isAgentId(e.who)))
  const entries = sources.filter(visible)
  const byId = new Map(sources.filter(e=>e.id).map(e=>[e.id,e]))
  const aliases = new Map()
  const name = (id,entry) => line(speakerName(id,entry.memberNames,t.memberNames))
  for(const e of sources)for(const id of [e.who,e.target]){
    if(!isProviderId(id))continue
    const key=name(id,e).toLowerCase()
    if(!aliases.has(key))aliases.set(key,new Set())
    aliases.get(key).add(id)
  }
  const speaker = (entry,id=entry.who) => {
    const label=name(id,entry)
    const ids=aliases.get(label.toLowerCase())
    return ids?.size>1&&ids.has(id)?label+'（连接 '+([...ids].indexOf(id)+1)+'）':label
  }
  const topic = line(t.title)
  add('Title', topic ? '讨论纪要　' + topic : '讨论纪要')
  const project = line(t.project) || line(t.cwd ? path.basename(t.cwd) : '')
  const template = line(t.template)
  add('Meta', [project && '项目　' + project, template && '形式　' + template, date(t.created)].filter(Boolean).join('　　'))
  const labeled = entries.map((e, i) => ({
    e, id: i + 1, round: Number.isInteger(e.round) && e.round > 0 ? e.round : 1,
    label: [e.star && '已收藏', line(e.tag)].filter(Boolean).join('，')
  }))
  const marks = labeled.filter(r => r.label)
  if (marks.length) {
    add('Heading1', '重点标记')
    for (const { e, id, round, label } of marks) {
      const note = line(e.text)
      const sample = note.length > 42 ? note.slice(0, 41).toWellFormed() + '…' : note
      add('IndexItem', '第 ' + round + ' 轮　' + speaker(e) + '　' + label + '　' + sample, { link: id })
    }
  }
  if (!entries.length) add('Normal', '尚无可导出的公开发言。')
  let previous
  for (const { e, id, round, label } of labeled) {
    if (previous !== round) add('Heading1', '第 ' + round + ' 轮')
    previous = round
    const title = line(e.title)
    const author = speaker(e)
    const type = e.kind === 'summary' ? '阶段总结' : (title !== author && title !== '主持人发言' ? title : '')
    const directed=e.who==='me'&&isAgentId(e.target)?'@'+speaker(e,e.target):''
    add('Speaker', [author, directed, type, date(e.at, true), label].filter(Boolean).join('　'), label ? { id } : {})
    const q=e.quote, original=byId.get(q?.id)
    if (visible(q) && (!q.id || original && original.who===q.who) && q.kind !== 'activity' && q.text) {
      const changed=original?.superseded?'（原答复已更新）':''
      add('Citation', '引用' + speaker(original||q) + '的发言' + changed + '　' + clean(q.text))
    }
    add('Normal', clean(e.text))
    if(e.registry)add('Citation','Crossref 登记信息　'+clean(e.registry))
    const files = (e.files ?? []).filter(visible).map(f => line(f.name).split(/[\\/]/).at(-1)).filter(Boolean)
    if (files.length) add('Meta', '参考材料　' + files.join('、'))
  }
  return rows
}

const xml = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export function minutesMarkdown(t) {
  return minutes(t).map(({ style, text, link, id }) => {
    // Avoid turning a pasted HTML fragment or Markdown image into a remote request.
    const value = xml(text).replaceAll('![', '!\\[')
    if (style === 'Title') return '# ' + value
    if (style === 'Heading1') return '## ' + value
    if (link) return '- [' + value.replace(/[[\]]/g, '\\$&') + '](#msg' + link + ')'
    if (style === 'Speaker') return (id ? '<a id="msg' + id + '"></a>\n\n' : '') + '**' + value + '**'
    if (style === 'Citation') return '> ' + value.replaceAll('\n', '\n> ')
    return value
  }).join('\n\n') + '\n'
}

export function minutesDocx(t) {
  const paragraphs = minutes(t).map(({ style, text, link, id }) => {
    let content = '<w:r><w:t xml:space="preserve">' +
      xml(text).replaceAll('\n', '</w:t><w:br/><w:t xml:space="preserve">') + '</w:t></w:r>'
    if (id) content = '<w:bookmarkStart w:id="' + id + '" w:name="msg' + id + '"/>' +
      content + '<w:bookmarkEnd w:id="' + id + '"/>'
    if (link) content = '<w:hyperlink w:anchor="msg' + link + '">' + content + '</w:hyperlink>'
    return '<w:p><w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' + content + '</w:p>'
  })
  return wordArchive(paragraphs.join(''))
}
