import test from 'node:test'
import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { inflateRawSync, crc32 } from 'node:zlib'

import * as materials from '../materials.mjs'
const { prepareMaterials } = materials

function fixture(t) {
  const base = realpathSync.native(import.meta.dirname)
  const tmp = mkdtempSync(path.join(base, 'materials-'))
  t.after(() => {
    const target = realpathSync.native(tmp)
    assert.equal(path.dirname(target), base)
    assert.match(path.basename(target), /^materials-\w+$/)
    rmSync(target, { recursive: true, force: true })
  })
  const cwd = path.join(tmp, '本地 项目')
  mkdirSync(cwd)
  function file(name, data = '测试') {
    const p = path.join(cwd, name)
    mkdirSync(path.dirname(p), { recursive: true })
    writeFileSync(p, data)
    return p
  }
  return { cwd, file }
}

test('previews only the chosen text, once, with bounded redacted excerpts and canonical names', t => {
  const { cwd, file } = fixture(t)
  const doc = file('样本/公开.md', '\uFEFF核对单位\napi_key="secret example"\n' + '文'.repeat(50000) + '尾部')
  file('未选中.txt', '不要显示')
  const files = prepareMaterials(cwd, [doc, doc])
  assert.equal(files.length, 1)
  assert.equal(files[0].name, '公开.md')
  assert.equal(files[0].path, realpathSync.native(doc))
  assert.match(files[0].excerpt, /^核对单位\n.*已隐藏/)
  assert.doesNotMatch(JSON.stringify(files), /secret|尾部|不要显示/)
  assert.ok(files[0].excerpt.length <= 1600)
  assert.deepEqual(prepareMaterials(cwd), [])
})

test('rejects relative paths, outside files, directories, large selections and path lists from untrusted objects', t => {
  const { cwd, file } = fixture(t)
  const doc = file('备注.txt')
  for (const paths of [doc, [{ path: doc }], ['备注.txt'], [cwd], [file('../本地 项目外/备注.txt')],
    [path.join(cwd, '不存在.txt')], Array(9).fill(doc)]) {
    assert.throws(() => prepareMaterials(cwd, paths), /项目|材料|文件/)
  }
})

test('rejects out-of-tree junction targets and hard links', t => {
  const { cwd, file } = fixture(t)
  const external = file('../外部/测试.txt')
  const link = path.join(cwd, '链接')
  symlinkSync(path.dirname(external), link, 'junction')
  assert.throws(() => prepareMaterials(cwd, [path.join(link, '测试.txt')]), /项目|链接/)
  const hard = path.join(cwd, '副本.txt')
  linkSync(external, hard)
  assert.throws(() => prepareMaterials(cwd, [hard]), /项目|链接/)
})

test('rejects credentials, repository internals, local code launchers and Windows alternate streams', t => {
  const { cwd, file } = fixture(t)
  for (const name of ['.env', '.env.test.json', '.git/notes.md', '.aws/notes.md', 'id_rsa.txt',
    'secret.pem', 'Credentials.json', 'service-account.json', 'client_secret_123.json', 'tokens.txt',
    'login.EXE', 'installer.msi', 'tool.ps1', 'tool.cmd', 'shortcut.lnk', 'data.xlsm', 'run.vbs']) {
    assert.throws(() => prepareMaterials(cwd, [file(name)]), /材料|文件|凭据|项目/, name)
  }
  assert.throws(() => prepareMaterials(cwd, [file('doc.txt') + ':stream.txt']), /材料|文件|项目/)
})

test('preserves references to images and PDFs without including arbitrary bytes', t => {
  const { cwd, file } = fixture(t)
  const paths = [file('图.png', 'raw image'), file('报告.pdf', 'raw pdf')]
  const files = prepareMaterials(cwd, paths)
  assert.deepEqual(files.map(f => f.path), paths)
  assert.deepEqual(files.map(f => f.excerpt), ['', ''])
})

const at = new Date(2026, 11, 20, 10, 5).valueOf()
const conversation = {
  title: '采样 <讨论> & 校对', project: '示例项目', template: '自由讨论', round: 2, created: at,
  cwd: 'C:\\Users\\private_user\\sample', session: '内部编号',
  entries: [
    { who: 'me', kind: 'user', at, round: 1, text: '请核对数据。', files: [
      { name: '统计.csv', path: 'C:\\Users\\private_user\\统计.csv', excerpt: '原始数据' }
    ] },
    { who: 'agy', kind: 'activity', text: '内部进度', star: true },
    { who: 'system', kind: 'warning', text: '内部诊断' },
    { who: 'codex', kind: 'answer', text: '被替代的旧结论', superseded: true },
    { who: 'agy', kind: 'answer', text: '不公开', private: true },
    { who: 'agy', kind: 'answer', round: 1, at, text: '检查计量单位。', star: true, tag: '待核实' },
    { who: 'codex', kind: 'answer', round: 2, at, text: '建议复测。\npassword=example-pass',
      quote: { who: 'agy', text: '采用哪种单位？' } },
    { who: 'codex', kind: 'summary', round: 2, at, text: '仍需核对来源。' }
  ]
}

function checkMinutes(content) {
  for (const word of ['采样', '校对', '示例项目', '自由讨论', '2026', '请核对数据', '统计.csv', 'Antigravity',
    'Codex', '待核实', '检查计量单位', '采用哪种单位', '建议复测', '仍需核对来源', '已隐藏'])
    assert.ok(content.includes(word), word)
  assert.doesNotMatch(content, /内部|private_user|原始数据|不公开|旧结论|example-pass/)
  assert.equal(content.split('仍需核对来源').length, 2)
}

test('Markdown minutes include the discussion and references but omit logs, secrets and replaced replies', () => {
  assert.equal(typeof materials.minutesMarkdown, 'function')
  const md = materials.minutesMarkdown(conversation)
  checkMinutes(md)
  assert.doesNotMatch(md, /<讨论>/)
  assert.match(md, /^# /)
  assert.match(md, /^## .*第\s*2\s*轮/m)
})

// Read standard local ZIP records independently of the production Office reader.
function unzip(archive) {
  const parts = {}
  let pos = 0
  while (archive.readUInt32LE(pos) === 0x04034b50) {
    const nameEnd = pos + 30 + archive.readUInt16LE(pos + 26)
    const name = archive.toString('utf8', pos + 30, nameEnd)
    const start = nameEnd + archive.readUInt16LE(pos + 28)
    const end = start + archive.readUInt32LE(pos + 18)
    const bytes = archive.subarray(start, end)
    const raw = archive.readUInt16LE(pos + 8) === 8 ? inflateRawSync(bytes) : bytes
    assert.equal(crc32(raw), archive.readUInt32LE(pos + 14))
    assert.equal(raw.length, archive.readUInt32LE(pos + 22))
    parts[name] = raw.toString('utf8')
    pos = end
  }
  assert.equal(archive.readUInt32LE(pos), 0x02014b50)
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50)
  assert.equal(archive.readUInt32LE(archive.length - 6), pos)
  return parts
}

test('导出保留公开旧答复的引用快照、明确点名与重名连接的身份差异', () => {
  const a='api_'+'a'.repeat(32), b='api_'+'b'.repeat(32)
  const t={...conversation,memberNames:{[a]:'评审',[b]:'评审'},entries:[
    {id:'old',who:a,kind:'answer',text:'最初判断。未引用部分。',superseded:true},
    {id:'new',who:a,kind:'answer',text:'修正判断。',replaces:'old'},
    {id:'follow',who:'me',kind:'user',text:'核对依据',target:b,quote:{id:'old',who:a,text:'最初判断。'}},
    {id:'later',who:b,kind:'answer',text:'新连接回答。'},
    {id:'hidden',who:a,kind:'answer',text:'不公开资料',superseded:true,hidden:true},
    {id:'bad',who:'me',kind:'user',text:'追问',quote:{id:'hidden',who:a,text:'不公开资料'}},
    {id:'missing',who:'me',kind:'user',text:'另一次追问',quote:{id:'unknown',who:a,text:'缺失来源'}},
    {id:'log',kind:'activity',who:a,text:'活动详情'},
    {id:'badlog',who:'me',kind:'user',text:'说明',quote:{id:'log',who:a,text:'活动详情'}}
  ]}
  for(const body of [materials.minutesMarkdown(t),unzip(materials.minutesDocx(t))['word/document.xml']]){
    assert.match(body,/引用评审（连接 1）的发言（原答复已更新）　最初判断。/)
    assert.match(body,/@评审（连接 2）/)
    assert.match(body,/修正判断。/)
    assert.doesNotMatch(body,/未引用部分|不公开资料|活动详情|缺失来源|api_[a-f0-9]{32}/)
  }
})

test('Word minutes are a real Office package with escaped text, navigable headings and linked bookmarks', () => {
  assert.equal(typeof materials.minutesDocx, 'function')
  const archive = materials.minutesDocx(conversation)
  assert.ok(Buffer.isBuffer(archive))
  const parts = unzip(archive)
  const xml = parts['word/document.xml']
  checkMinutes(xml)
  assert.match(parts['[Content_Types].xml'], /wordprocessingml\.document\.main\+xml/)
  assert.match(parts['_rels/.rels'], /Target="word\/document.xml"/)
  assert.match(parts['word/_rels/document.xml.rels'], /Target="styles.xml"/)
  assert.match(parts['word/styles.xml'], /w:styleId="Heading1"/)
  assert.match(xml, /&lt;讨论&gt; &amp; 校对/)
  assert.match(xml, /w:bookmarkStart/)
  const anchor = xml.match(/w:anchor="(\w+)"/)?.[1]
  assert.ok(anchor && xml.includes('w:name="' + anchor + '"'))
  assert.doesNotMatch(JSON.stringify(parts), /private_user|内部|TargetMode=.*External/)
})

test('Word excerpts read paragraph text and entities only, skipping review comments and hiding credentials', t => {
  const { cwd, file } = fixture(t)
  // Python zipfile fixture. document.xml contains two runs, a password line,
  // and comments.xml contains private review text.
  const data = Buffer.from('UEsDBBQAAAAIADNWnl1wkaYpWgAAAKYAAAARAAAAd29yZC9kb2N1bWVudC54bWyzKbdKyU8uzU3NK7GzKbdKyk+pBNEFIKIIRJTYPdva/bK9X0EtMbfAWsFGHyQEIouQlDztaHs2bwKKnD7UEGSTChKLi8vzi1JsUyuAhuWkGmLRoQ9zhD6SywBQSwMEFAAAAAgAM1aeXUQSCQwUAAAAFAAAABEAAAB3b3JkL2NvbW1lbnRzLnhtbLMptyqxe7Kj99mMfc+X7LLRB3EBUEsBAhQAFAAAAAgAM1aeXXCRpilaAAAApgAAABEAAAAAAAAAAAAAAIABAAAAAHdvcmQvZG9jdW1lbnQueG1sUEsBAhQAFAAAAAgAM1aeXUQSCQwUAAAAFAAAABEAAAAAAAAAAAAAAIABiQAAAHdvcmQvY29tbWVudHMueG1sUEsFBgAAAAACAAIAfgAAAMwAAAAAAA==', 'base64')
  const [doc] = prepareMaterials(cwd, [file('草稿.docx', data)])
  assert.match(doc.excerpt, /测量 & 分析\npassword=.*已隐藏/)
  assert.doesNotMatch(doc.excerpt, /example1|不显示|w:t/)
})

test('Excel previews use referenced strings and cached values, not formulas, unused strings or hidden rows', t => {
  const { cwd, file } = fixture(t)
  // Python zipfile fixture with two shared strings, an inline string, a
  // formula with a cached result, and an additional hidden row.
  const data = Buffer.from('UEsDBBQAAAAIADNWnl2MISA+LAAAADoAAAAUAAAAeGwvc2hhcmVkU3RyaW5ncy54bWyzKS4usbMpzrSzKbF72jv1yd5eG32ggD5IBCL6ZEfvsxn7ni/ZhZDQB2kCAFBLAwQUAAAACAAzVp5dNcnUMYcAAADEAAAAGAAAAHhsL3dvcmtzaGVldHMvc2hlZXQxLnhtbLMpzy/KLs5ITS2xswFTLokliXY2RfnldjbJCiW2SsVKdjZldgY2+mV2NvrJUMHMvJzMvNTgkiKgZGaxnU2J3fONm230gWbog7hgdXY2aXZPdvQ+61z+YmGPhqaNfhrIIEMjAz1TuGH6YHuAhEJGZkpKap6tkqESWGuZnSUIoCnUR3KhPsLhAFBLAQIUABQAAAAIADNWnl2MISA+LAAAADoAAAAUAAAAAAAAAAAAAACAAQAAAAB4bC9zaGFyZWRTdHJpbmdzLnhtbFBLAQIUABQAAAAIADNWnl01ydQxhwAAAMQAAAAYAAAAAAAAAAAAAACAAV4AAAB4bC93b3Jrc2hlZXRzL3NoZWV0MS54bWxQSwUGAAAAAAIAAgCIAAAAGwEAAAAA', 'base64')
  const [xls] = prepareMaterials(cwd, [file('表格.xlsx', data)])
  assert.match(xls.excerpt, /单位\s+米\s+120\.5/)
  assert.doesNotMatch(xls.excerpt, /不执行|不显示|99999/)
})

test('truncated Office packages give a reference and no partial or binary excerpt', t => {
  const { cwd, file } = fixture(t)
  const data = materials.minutesDocx(conversation)
  const paths = [file('文件.docx', data.subarray(0, data.length - 7)), file('文档.xlsx', 'PK')]
  const files = prepareMaterials(cwd, paths)
  assert.deepEqual(files.map(f => f.path), paths)
  assert.deepEqual(files.map(f => f.excerpt), ['', ''])
})

test('exports strip local path echoes and private quotes without losing references, participants or DOI URLs', () => {
  const input = {
    ...conversation,
    entries: [
      { id: 'x1', who: 'agy', kind: 'answer', private: true, text: '仅限内部' },
      { who: 'me', kind: 'user', text: '检查 ' + conversation.cwd + '\\数据 1.csv', star: true },
      { who: 'codex', kind: 'summary', text: 'C:/Users/private_user/demo.txt\nhttps://doi.org/10.0000/example',
        quote: { id: 'x1', who: 'agy', text: '仅限内部' } }
    ]
  }
  const md = materials.minutesMarkdown(input)
  const xml = unzip(materials.minutesDocx(input))['word/document.xml']
  for (const body of [md, xml]) {
    assert.doesNotMatch(body, /private_user|仅限内部/)
    assert.match(body, /主持人/)
    assert.match(body, /阶段总结/)
    assert.match(body, /数据 1.csv/)
    assert.match(body, /https:\/\/doi\.org\/10\.0000\/example/)
  }
})

test('a credential column blocks the path as well as the excerpt, including on Windows CRLF', t => {
  const { cwd, file } = fixture(t)
  for (const input of ['名称,password,登录\n示例,sensitive-value,1\n','名称,"密码"\r\n示例,sensitive-value\r\n']) {
    const pwd = file('用户.csv', input)
    assert.throws(() => prepareMaterials(cwd, [pwd]), /凭据/)
  }
})

test('Word previews redact Chinese credential assignments', t => {
  const { cwd, file } = fixture(t)
  const doc = file('备注.docx', materials.minutesDocx({ ...conversation, entries: [
    { who: 'me', kind: 'user', text: '密码：sensitive-value' }
  ] }))
  const files = prepareMaterials(cwd, [doc])
  assert.doesNotMatch(JSON.stringify(files), /sensitive-value/)
})

test('exports avoid UNC server and user directories with spaces while keeping public references', () => {
  const text = '附件 “D:\\Users\\test person\\sample\\xyz.docx” 和 \\\\example\\private\\project\\record.txt\nhttps://example.invalid/data'
  const md = materials.minutesMarkdown({ ...conversation, entries: [{who:'me',kind:'user',text}] })
  assert.doesNotMatch(md, /person|private|project|Users/)
  assert.match(md, /https:\/\/example\.invalid\/data/)
})
