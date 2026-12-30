import { readSync } from 'node:fs'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

// Only read explicitly named ZIP32 parts into memory. Oversized, encrypted or
// unsupported documents remain available to the agent by path. Never extract.
function xmlReader(fd, size) {
  const limit = 2 * 1024 * 1024
  function read(pos, n) {
    if (pos < 0 || n > limit || pos + n > size) throw new Error('ZIP 范围超限')
    const buf = Buffer.alloc(n)
    if (readSync(fd, buf, 0, n, pos) !== n) throw new Error('ZIP 文件不完整')
    return buf
  }
  const tail = read(size - 22, 22)
  if (tail.readUInt32LE() !== 0x06054b50 || tail.readUInt16LE(10) > 4096)
    throw new Error('不支持此 ZIP 格式')
  const index = read(tail.readUInt32LE(16), tail.readUInt32LE(12))
  const records = new Map()
  let i = 0
  for (let n = 0; n < tail.readUInt16LE(10); n++) {
    if (index.readUInt32LE(i) !== 0x02014b50) throw new Error('ZIP 目录不完整')
    const end = i + 46 + index.readUInt16LE(i + 28)
    records.set(index.toString('utf8', i + 46, end), i)
    i = end + index.readUInt16LE(i + 30) + index.readUInt16LE(i + 32)
  }
  return key => {
    const pos = records.get(key)
    if (pos === undefined) return ''
    const method = index.readUInt16LE(pos + 10)
    if (index.readUInt16LE(pos + 8) & 1 || ![0, 8].includes(method) || index.readUInt32LE(pos + 24) > limit)
      throw new Error('不支持预览此部件')
    const offset = index.readUInt32LE(pos + 42)
    const header = read(offset, 30)
    if (header.readUInt32LE() !== 0x04034b50) throw new Error('ZIP 部件不完整')
    const bytes = read(offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28), index.readUInt32LE(pos + 20))
    const xml = method === 8 ? inflateRawSync(bytes, { maxOutputLength: limit }) : bytes
    if (xml.length !== index.readUInt32LE(pos + 24) || crc32(xml) !== index.readUInt32LE(pos + 16))
      throw new Error('ZIP 校验失败')
    const value = new TextDecoder('utf-8', { fatal: true }).decode(xml)
    if (value.includes('<!')) throw new Error('不支持预览此 XML')
    return value
  }
}

const entities = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
function decode(s) {
  return s.replace(/&(lt|gt|quot|apos|amp|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (_, key) =>
    entities[key] ?? String.fromCodePoint(Number(key.slice(1).replace(/^x/, '0x'))))
}

// Scan simple OOXML text nodes only. No external entities, links, fields,
// metadata, comments, formula evaluation or workbook code are loaded.
function *tokens(xml) {
  for (const [part] of xml.matchAll(/<[^<>]*>|[^<>]+/g)) {
    const tag = part.match(/^<(\/?[\w:.-]+)/)?.[1]
    yield [tag, part]
    if (tag && part.endsWith('/>')) yield ['/' + tag, '']
  }
}

function wordText(xml) {
  if (/<w:(?:vanish|webHidden)\b/.test(xml)) return ''
  let value = '', active = false
  for (const [tag, part] of tokens(xml)) {
    if (tag === 'w:t') active = true
    else if (tag === '/w:t') active = false
    else if (tag === '/w:p' || tag === 'w:br') value += '\n'
    else if (tag === 'w:tab') value += '\t'
    else if (!tag && active) value += decode(part.slice(0, 16384))
    if (value.length >= 16384) break
  }
  return value.slice(0, 16384)
}

function sheetText(read) {
  if (/\bstate=["'](?:very)?hidden["']/i.test(read('xl/workbook.xml'))) return ''
  const xml = read('xl/worksheets/sheet1.xml')
  if (!xml || /<col\b[^<>]*\bhidden=["'](?:1|true)["']/.test(xml)) return ''
  const strings = []
  let item = '', active = false
  for (const [tag, part] of tokens(read('xl/sharedStrings.xml'))) {
    if (tag === 'si') item = ''
    else if (tag === '/si') strings.push(item)
    else if (tag === 't') active = true
    else if (tag === '/t') active = false
    else if (!tag && active) item += decode(part)
    if (strings.length >= 4096) break
  }
  let result = '', hidden = false, shared = false, cell = ''
  active = false
  for (const [tag, part] of tokens(xml)) {
    if (tag === 'row') hidden = /\bhidden=["'](?:1|true)["']/.test(part)
    if (hidden) continue
    if (tag === 'c') {
      shared = /\bt=["']s["']/.test(part)
      cell = ''
    } else if (tag === 'v' || tag === 't') active = true
    else if (tag === '/v' || tag === '/t') active = false
    else if (!tag && active) cell += decode(part)
    else if (tag === '/c') result += (shared ? (/^\d+$/.test(cell) ? strings[Number(cell)] ?? '' : '') : cell) + '\t'
    else if (tag === '/row') result += '\n'
    if (result.length >= 16384) break
  }
  return result.slice(0, 16384)
}

export function officePreview(fd, size, excel) {
  try {
    const read = xmlReader(fd, size)
    return excel ? sheetText(read) : wordText(read('word/document.xml'))
  } catch { return '' }
}

// The application runs on plain Node 24. Write a small standard ZIP32 package
// with known part names, no temporary files and no Office process or automation.
function zip(parts) {
  const files = [], directory = []
  let offset = 0
  for (const [key, value] of Object.entries(parts)) {
    const name = Buffer.from(key)
    const raw = Buffer.from(value)
    const bytes = deflateRawSync(raw)
    const record = Buffer.alloc(30)
    record.writeUInt32LE(0x04034b50)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(8, 8)
    record.writeUInt16LE(33, 12) // DOS epoch, 1980-01-01
    record.writeUInt32LE(crc32(raw), 14)
    record.writeUInt32LE(bytes.length, 18)
    record.writeUInt32LE(raw.length, 22)
    record.writeUInt16LE(name.length, 26)
    const index = Buffer.alloc(46)
    index.writeUInt32LE(0x02014b50)
    index.writeUInt16LE(20, 4)
    record.copy(index, 6, 4)
    index.writeUInt32LE(offset, 42)
    files.push(record, name, bytes)
    directory.push(index, name)
    offset += record.length + name.length + bytes.length
  }
  const end = Buffer.alloc(22)
  const central = Buffer.concat(directory)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...files, central, end])
}

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageBase = 'http://schemas.openxmlformats.org/package/2006/'
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
const relation = (kind, file) => '<Relationships xmlns="' + packageBase + 'relationships">' +
  '<Relationship Id="rId1" Type="' + office + '/' + kind + '" Target="' + file + '"/></Relationships>'

function style(id, name, size, before = 0, bold = false, color = '000000') {
  return '<w:style w:type="paragraph" w:styleId="' + id + '"' + (id === 'Normal' ? ' w:default="1"' : '') +
    '><w:name w:val="' + name + '"/>' + (id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>') +
    '<w:next w:val="Normal"/><w:qFormat/><w:pPr>' + (bold ? '<w:keepNext/>' : '') +
    '<w:spacing w:before="' + before + '" w:after="120" w:line="264" w:lineRule="auto"/>' +
    (id === 'Citation' ? '<w:ind w:left="420"/>' : '') +
    (id === 'Heading1' ? '<w:outlineLvl w:val="0"/>' : '') +
    '</w:pPr><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/>' +
    (bold ? '<w:b/>' : '') + '<w:color w:val="' + color + '"/><w:sz w:val="' + size + '"/>' +
    '<w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:style>'
}

export function wordArchive(body) {
  return zip({
    '[Content_Types].xml': '<Types xmlns="' + packageBase + 'content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="' + mime + 'document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="' + mime + 'styles+xml"/></Types>',
    '_rels/.rels': relation('officeDocument', 'word/document.xml'),
    'word/_rels/document.xml.rels': relation('styles', 'styles.xml'),
    'word/styles.xml': '<w:styles xmlns:w="' + word + '">' +
      style('Normal', 'Normal', 24) + style('Title', 'Title', 36, 0, true) +
      style('Heading1', 'heading 1', 30, 240, true) + style('Speaker', '发言人', 24, 120, true) +
      style('Citation', '引用发言', 22, 0, false, '474F58') +
      style('Meta', '来源与时间', 21, 0, false, '545C66') +
      style('IndexItem', '重点标记', 22, 0, false, '23576A') + '</w:styles>',
    'word/document.xml': '<w:document xmlns:w="' + word + '"><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:bottom="1440" ' +
      'w:left="1440" w:right="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
  })
}
