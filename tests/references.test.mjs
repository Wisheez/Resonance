import test from 'node:test'
import assert from 'node:assert/strict'
import { parseDOIs, lookupDOIs } from '../references.mjs'

test('finds three distinct DOIs in citation order and respects balanced parentheses', () => {
  assert.deepEqual(parseDOIs(
    '题录（DOI：10.1016/S0012-821X(00)00001-2），doi:10.1016/s0012-821x(00)00001-2。' +
    '(https://doi.org/10.12345/alpha_(b)).;10.1000/foo:3/X_9,10.1000/four'
  ), ['10.1016/S0012-821X(00)00001-2', '10.12345/alpha_(b)', '10.1000/foo:3/X_9'])
})

test('recognizes DOIs adjoining Chinese citation marks and a spaced DOI label', () => {
  assert.deepEqual(parseDOIs('《论文》10.1000/paper【文献】DOI :10.1000/book。'),
    ['10.1000/paper', '10.1000/book'])
})

test('recognizes inline code in pasted Markdown', () => {
  assert.deepEqual(parseDOIs('DOI \x6010.1000/paper\x60'), ['10.1000/paper'])
})

test('does not extract credentials, URLs with unrelated origins, paths or hidden query values', () => {
  assert.deepEqual(parseDOIs(
    'https://dx.doi.org/10.1103/abc?key=x&next=10.1000/secret#10.1000/private\n' +
    'token="10.1000/auth" https://example.org/10.1000/unrelated C:\\docs\\10.1000/file\n' +
    '10.1000/sk-examplecredential https://example.org/?q=doi:10.1000/hidden；另见10.1000/public。'
  ), ['10.1103/abc', '10.1000/public'])
})

test('rejects malformed, partial and unbounded identifiers without scanning arbitrary objects', () => {
  assert.deepEqual(parseDOIs({ text:'10.1000/private' }), [])
  for (const invalid of [
    'a10.1000/not', '10.1/a', '10.1234567890/a', '10.1000/', '10.1000/.', '10.1000/a/../b',
    '10.1000/abc%20private', '10.1000/abc=x', '10.1000/abc@host', '10.1000/https://host',
    '10.1000/a(b', '10.1000/' + 'x'.repeat(300), '10.1000/C:/Users/private', '10.1000/a\x01private',
    '10.1000/key:sensitive'
  ]) assert.deepEqual(parseDOIs(invalid), [], invalid)
})

test('no DOI means no lookups and no registry claim', async () => {
  let count = 0
  assert.equal(await lookupDOIs('Zhang et al., 2023. 仅附题名', undefined, () => { count++ }), '')
  assert.equal(count, 0)
})

test('passes only the encoded DOI to the fixed registry and formats only matched bibliographic fields', async () => {
  const requests = []
  const result = await lookupDOIs(
    '未公开的引文。https://doi.org/10.1000/A:1/b?api_key=private 10.1000/a:1/B', undefined,
    async (...args) => {
      requests.push(new Request(...args))
      return Response.json({ status:'ok', message:{
        DOI:'10.1000/a:1/B', title:['<i>测试</i>\n\t题目\u202e'], 'container-title':['地质学报'],
        author:[{ family:'Wang', given:'X.' }, { family:'Other' }],
        published:{ 'date-parts':[[2024, 7]] }, URL:'https://example.invalid/', abstract:'无关内容'
      } })
    })
  assert.equal(requests.length, 1)
  const [req] = requests
  assert.equal(req.url, 'https://api.crossref.org/works/10.1000%2FA%3A1%2Fb')
  assert.equal(req.method, 'GET')
  assert.equal(req.body, null)
  assert.deepEqual([...req.headers], [['accept', 'application/json']])
  assert.equal(req.redirect, 'error')
  assert.equal(req.credentials, 'omit')
  assert.equal(req.referrerPolicy, 'no-referrer')
  for (const value of ['Crossref', '测试 题目', '地质学报', 'Wang', 'X.', '2024', 'https://doi.org/10.1000/A:1/b'])
    assert.ok(result.includes(value), value)
  assert.match(result, /元数据.*(?:不能|不代表|不等于).*支持/)
  assert.doesNotMatch(result, /[<>\u202e]|Other|example|无关|未公开|private/)
})

test('limits untrusted fields and handles an organization author and incomplete publication dates', async () => {
  const result = await lookupDOIs('10.1234/a', undefined, async () => Response.json({ message:{
    DOI:'10.1234/a', title:['地球' + '学'.repeat(3000)], author:[{ name:'研究所' }],
    'published-online':{ 'date-parts':[[2021]] }, 'container-title':[{ bogus:'恶意内容' }]
  } }))
  assert.ok(result.length < 500)
  assert.match(result, /地球/)
  assert.match(result, /2021/)
  assert.match(result, /研究所/)
  assert.doesNotMatch(result, /恶意|\[object|undefined|null/)
})

test('isolates 404, network failure and mismatched metadata without declaring any paper nonexistent', async () => {
  const result = await lookupDOIs('10.1000/a 10.1000/b 10.1000/c', undefined, async url => {
    if (url.endsWith('a')) return new Response('internal', { status:404 })
    if (url.endsWith('b')) throw new Error('internal')
    return Response.json({ message:{ DOI:'10.1000/d', title:['错误题名'] } })
  })
  assert.match(result, /10\.1000\/a.*404/)
  assert.match(result, /10\.1000\/b.*网络/)
  assert.match(result, /10\.1000\/c.*不匹配|10\.1000\/c.*不一致/)
  assert.doesNotMatch(result, /不存在|internal|错误题名/)
})

test('reports unavailable service, unparsable responses and missing DOI as unverified', async () => {
  const result = await lookupDOIs('10.1000/a 10.1000/b 10.1000/c', undefined, async url => {
    if (url.endsWith('a')) return new Response('internal', { status:429 })
    if (url.endsWith('b')) return new Response('internal')
    return Response.json({ message:{ title:['冒名'] } })
  })
  for (const letter of ['a', 'b', 'c'])
    assert.match(result, new RegExp('10\\.1000/' + letter + '.*未核实'))
  assert.match(result, /429/)
  assert.doesNotMatch(result, /不存在|internal|冒名/)
})

test('cancels an oversized stream without relying on its declared size', async () => {
  let cancelled = false
  const result = await lookupDOIs('10.1000/a', undefined, async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(1024 * 1024)) },
    cancel() { cancelled = true }
  }), { headers:{ 'content-length':'8' } }))
  assert.equal(cancelled, true)
  assert.match(result, /未核实/)
})

test('propagates user cancellation before and during a request', async () => {
  const ctrl = new AbortController()
  const pending = lookupDOIs('10.1000/a', ctrl.signal, async (_url, { signal }) => {
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once:true })
      ctrl.abort()
    })
  })
  await assert.rejects(pending, { name:'AbortError' })
  let requests = 0
  await assert.rejects(lookupDOIs('10.1000/b', ctrl.signal, () => { requests++ }), { name:'AbortError' })
  assert.equal(requests, 0)
})

test('returns control on cancellation even if the transport does not honor the signal', async () => {
  const ctrl = new AbortController()
  const result = lookupDOIs('10.1000/stalled', ctrl.signal, () => new Promise(() => {}))
  ctrl.abort()
  await assert.rejects(Promise.race([result, new Promise(resolve => setImmediate(resolve))]), { name:'AbortError' })
})
