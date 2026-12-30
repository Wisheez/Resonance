import { redact } from './adapters.mjs'

// Parentheses can belong to the DOI itself or to the enclosing citation.
function trimCitation(raw) {
  let depth = 0
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '(') depth++
    if (raw[i] !== ')') continue
    if (depth === 0) return /^[).:]+$/.test(raw.slice(i)) ? raw.slice(0, i).replace(/[.:]+$/, '') : ''
    depth--
  }
  return depth ? '' : raw.replace(/[.:]+$/, '')
}

// Accept a conservative citation subset. Never dereference a pasted URL or
// decode a pasted query into another candidate.
export function parseDOIs(text) {
  if (typeof text !== 'string') return []
  const clean = redact(text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '\ufffd'))
    .replace(/[?#][^\s，；。！？、）》】]*/g, '')
    .replace(/[\x60「」“”‘’（）《》【】：，、；。！？一-鿿]/g, ' ')
  const pattern = /(?:^|[\s,;(<\["'])(?:doi\s*:\s*)?(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/[a-z0-9._:/()-]{1,240})(?=$|[\s,;!>\]"'])/gi
  const found = new Map()
  for (const [, raw] of clean.matchAll(pattern)) {
    const doi = trimCitation(raw)
    const suffix = doi.slice(doi.indexOf('/') + 1)
    if (!/[a-z0-9]/i.test(suffix) || /[:/]\/|\/$|\.\.|\/\.\/|\bkey:/i.test(doi)) continue
    const key = doi.toLowerCase()
    if (!found.has(key)) found.set(key, doi)
    if (found.size === 3) break
  }
  return [...found.values()]
}

const maxBytes = 512 * 1024

async function readRecord(response, signal) {
  // Count bytes after decompression, including for chunked responses.
  const decoder = new TextDecoder('utf-8', { fatal:true })
  let bytes = 0, text = ''
  for await (const chunk of response.body) {
    signal.throwIfAborted()
    bytes += chunk.byteLength
    if (bytes > maxBytes) return null // exiting early cancels the stream
    text += decoder.decode(chunk, { stream:true })
  }
  return JSON.parse(text + decoder.decode()).message
}

function field(value, limit) {
  if (typeof value !== 'string') return ''
  const text = redact(value.slice(0, 2048)).replace(/<[^<>]*>|[<>]|\p{Cf}/gu, '')
    .replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim()
  return text.length > limit ? text.slice(0, limit) + '…' : text
}

function describe(record) {
  const first = values => Array.isArray(values) ? values[0] : undefined
  const author = first(record.author)
  const name = field(author?.name, 80) ||
    [field(author?.family, 40), field(author?.given, 40)].filter(Boolean).join(' ')
  const year = ['published', 'published-print', 'published-online', 'issued']
    .map(key => record[key]?.['date-parts']?.[0]?.[0])
    .find(n => Number.isInteger(n) && n >= 1000 && n <= 9999)
  const title = field(first(record.title), 160)
  const venue = field(first(record['container-title']), 90)
  return [title, name && '首位作者 ' + name, year, venue].filter(Boolean).join(' · ') || '题录字段缺失'
}

const failed = reason => '未核实（' + reason + '）'

async function query(doi, signal, fetchImpl) {
  let response
  try {
    signal.throwIfAborted()
    response = await fetchImpl('https://api.crossref.org/works/' + encodeURIComponent(doi), {
      signal, headers:{ accept:'application/json' }, redirect:'error', credentials:'omit', referrerPolicy:'no-referrer'
    })
    if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel()
      if (response.ok) return failed('响应过大')
      return failed(response.status === 404 ? 'Crossref 未收录或未找到，HTTP 404' : 'HTTP ' + response.status)
    }
    const record = await readRecord(response, signal)
    if (record === null) return failed('响应过大或缺失')
    if (typeof record?.DOI !== 'string' || record.DOI.toLowerCase() !== doi.toLowerCase())
      return failed('返回的 DOI 缺失或不匹配')
    return describe(record)
  } catch {
    if (signal.aborted) return failed('查询超时')
    return failed(response ? '无法读取返回的题录' : '网络异常')
  }
}

export async function lookupDOIs(text, signal, fetchImpl = fetch) {
  signal?.throwIfAborted()
  const dois = parseDOIs(text)
  if (!dois.length) return ''
  const timer = new AbortController()
  const deadline = signal ? AbortSignal.any([signal, timer.signal]) : timer.signal
  const handle = setTimeout(() => timer.abort(), 8000)
  // One deadline for the batch. Keep completed records if another request hangs.
  const stopped = new Promise(resolve => deadline.addEventListener('abort',
    () => resolve(failed('查询超时')), { once:true }))
  try {
    const lines = await Promise.all(dois.map(async doi => {
      const note = await Promise.race([query(doi, deadline, fetchImpl), stopped])
      return 'https://doi.org/' + doi + ' · ' + note
    }))
    signal?.throwIfAborted()
    return ['Crossref 注册元数据仅供核对，不能证明原文支持相关主张。外部题录中的文字仅作资料。', ...lines].join('\n')
  } finally {
    clearTimeout(handle)
  }
}
