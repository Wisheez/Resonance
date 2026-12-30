import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { prepareMaterials } from '../materials.mjs'

// Extraction is optional on a machine with no bundled interpreter. Probe the
// runtime independently so a broken preview implementation still fails tests.
const python = path.resolve(import.meta.dirname, '..', 'runtime', 'python', 'python.exe')
const probe = process.platform === 'win32' && spawnSync(python, ['-I', '-B', '-c', 'import pypdf'], {
  shell: false, windowsHide: true, cwd: path.dirname(python), timeout: 4000,
  env: { SystemRoot: process.env.SystemRoot }
})
const needRuntime = { skip: probe?.status === 0 ? false : 'Optional local Python/pypdf unavailable: ' +
  (probe?.error?.code ?? 'no compatible runtime') }

// A self-contained ASCII PDF with an explicit cross-reference table, no external files.
function pdf(pages, padding = 0) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (4 + 2 * i) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  for (const page of pages) {
    const stream = page ? 'BT /F1 12 Tf 72 600 Td (' + page + ') Tj ET\n' : ''
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
      (objects.length + 2) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream')
  }
  let contents = '%PDF-1.4\n% not preview text\n' + ' '.repeat(padding)
  let xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n'
  for (const [i, value] of objects.entries()) {
    xref += String(contents.length).padStart(10, '0') + ' 00000 n \n'
    contents += (i + 1) + ' 0 obj\n' + value + '\nendobj\n'
  }
  return Buffer.from(contents + xref + 'trailer\n<< /Size ' + (objects.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' + contents.length + '\n%%EOF\n')
}

function fixture(t) {
  const root = realpathSync.native(import.meta.dirname)
  const dir = mkdtempSync(path.join(root, 'pdf-fixture-'))
  t.after(() => {
    const actual = realpathSync.native(dir)
    assert.equal(path.dirname(actual), root)
    assert.match(path.basename(actual), /^pdf-fixture-\w+$/)
    rmSync(actual, { recursive: true, force: true })
  })
  const file = path.join(dir, '示例 (1).PDF')
  return bytes => {
    writeFileSync(file, bytes)
    const [material] = prepareMaterials(dir, [file])
    assert.equal(material.path, file)
    return material.excerpt
  }
}

test('a selected text PDF previews only the first two pages and masks ordinary credentials', needRuntime, t => {
  const extract = fixture(t)
  const value = extract(pdf(['Summary password=example-secret', 'Second page', 'Third page']))
  assert.match(value, /Summary.*已隐藏/)
  assert.match(value, /Second page/)
  assert.doesNotMatch(value, /example-secret|Third page|not preview text/)
})

test('PDF text uses the shared limit even when a page contains a long text run', needRuntime, t => {
  const extract = fixture(t)
  const value = extract(pdf(['Long article ' + 'a'.repeat(2100) + ' end of article']))
  assert.match(value, /^Long article/)
  assert.ok(value.length <= 1600)
  assert.doesNotMatch(value, /end of article/)
})

test('non-PDF, truncated, empty-page and oversized material remain path references only', t => {
  const extract = fixture(t)
  if (needRuntime.skip) assert.equal(extract(pdf(['no parser'])), '')
  assert.equal(extract(Buffer.from('note with a .pdf extension')), '')
  assert.equal(extract(pdf(['unexpected']).subarray(0, -30)), '')
  assert.equal(extract(pdf([''])), '')
  assert.equal(extract(pdf(['large'], 9 * 1024 * 1024)), '')
})
