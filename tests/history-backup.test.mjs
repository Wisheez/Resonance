import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'

const engine = new URL('../engine.mjs', import.meta.url)

function fixture(t) {
  const base = realpathSync(tmpdir())
  const local = mkdtempSync(path.join(base, 'resonance-backup-'))
  t.after(() => {
    const actual = realpathSync(local)
    assert.equal(path.dirname(actual), base)
    assert.match(path.basename(actual), /^resonance-backup-[a-z0-9]+$/i)
    rmSync(actual, { recursive: true, force: true })
  })
  const root = path.join(local, 'DuoDesk')
  mkdirSync(root)
  const file = path.join(root, 'history.sqlite')
  const saved = path.join(root, 'history.before-resonance-2.sqlite')
  const rooms = file + '.rooms.sqlite'
  async function start(input = '\uFEFF{"type":"ready"}\r\n') {
    // Use a private, synthetic profile for both the database and CLI discovery.
    const worker = new Worker(engine, {
      stdin: input !== null, stdout: true, stderr: true, execArgv: ['--no-warnings'],
      env: { LOCALAPPDATA: local, USERPROFILE: local, HOME: local, PATH: local, SystemRoot: process.env.SystemRoot },
    })
    let output = ''
    worker.stdout.setEncoding('utf8').on('data', value => { output += value })
    worker.stderr.resume()
    const timer = setTimeout(() => worker.terminate(), 10000)
    try {
      if (input !== null) worker.stdin.end(input)
      const [code] = await once(worker, 'exit')
      assert.equal(code, 0)
    } finally { clearTimeout(timer) }
    return output.trim().split(/\r?\n/).map(line => JSON.parse(line))
  }
  return { root, file, saved, rooms, start }
}

function read(file, query) {
  const db = new DatabaseSync(file, { readOnly: true })
  try { return db.prepare(query).all().map(row => Object.values(row)) }
  finally { db.close() }
}

test('engine snapshots legacy tasks before recovery, and keeps both libraries and JSON lines on restart', async t => {
  const { file, saved, rooms, start, root } = fixture(t)
  const db = new DatabaseSync(file)
  try {
    db.exec('CREATE TABLE tasks(id TEXT PRIMARY KEY, updated INTEGER NOT NULL, data TEXT NOT NULL)')
    const task = { id: 'legacy', title: '旧记录', entries: [], rev: 1, round: 1, state: 'execute', cwd: root }
    db.prepare('INSERT INTO tasks VALUES(?,?,?)').run(task.id, 1, JSON.stringify(task))
  } finally { db.close() }

  const messages = await start()
  assert.equal(messages[0].type, 'init')
  assert.equal(messages[1].task.state, 'stopped')
  assert.ok(existsSync(saved))
  const state = "SELECT json_extract(data,'$.state') FROM tasks"
  assert.deepEqual(read(saved, state), [['execute']])
  assert.deepEqual(read(file, state), [['stopped']])
  const snapshot = readFileSync(saved)
  const newDb = new DatabaseSync(rooms)
  try {
    const room = { id: 'room:test', title: '新讨论', entries: [], calls: [], state: 'listening', cwd: root }
    newDb.prepare('INSERT INTO rooms VALUES(?,?,?)').run(room.id, Date.now() + 100, JSON.stringify(room))
  } finally { newDb.close() }

  const again = await start('invalid\n{"type":"ready"}\n{"type":"open","id":"legacy"}\n')
  assert.equal(again[0].type, 'error')
  assert.deepEqual(again[1].tasks.map(row => row.id).sort(), ['legacy', 'room:test'])
  assert.equal(again.at(-1).task.id, 'legacy')
  assert.deepEqual(readFileSync(saved), snapshot)
  assert.deepEqual(read(file, "SELECT name FROM sqlite_schema WHERE type='table'"), [['tasks']])
})

test('a fresh installation starts normally without copying other data or fabricating a backup', async t => {
  const { file, saved, rooms, start, root } = fixture(t)
  writeFileSync(path.join(root, 'history-other.sqlite'), 'unrelated')
  const [ready] = await start()
  assert.deepEqual(ready.tasks, [])
  assert.ok(existsSync(file) && existsSync(rooms))
  assert.equal(existsSync(saved), false)
  assert.equal((await start())[0].type, 'init')
  assert.deepEqual(read(saved, 'PRAGMA integrity_check'), [['ok']])
})

test('SQLite backup includes committed WAL pages only, leaves the writer alone and never refreshes', async t => {
  const { root, file, saved } = fixture(t)
  const { backupHistory } = await import('../history-backup.mjs')
  const writer = new DatabaseSync(file)
  try {
    writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE data(x); INSERT INTO data VALUES('已提交'); BEGIN IMMEDIATE; INSERT INTO data VALUES('未提交')")
    assert.ok(existsSync(file + '-wal'))
    const original = readFileSync(file)
    const wal = readFileSync(file + '-wal')
    await backupHistory(root)
    assert.deepEqual(readFileSync(file), original)
    assert.deepEqual(readFileSync(file + '-wal'), wal)
    assert.deepEqual(read(saved, 'PRAGMA integrity_check'), [['ok']])
    assert.deepEqual(read(saved, 'SELECT x FROM data'), [['已提交']])
    writer.exec('COMMIT')
    await backupHistory(root)
    assert.deepEqual(read(saved, 'SELECT x FROM data'), [['已提交']])
    assert.deepEqual(read(file, 'SELECT x FROM data'), [['已提交'], ['未提交']])
  } finally { writer.close() }
})

test('concurrent startups preserve the winning snapshot and leave no temporary copies', async t => {
  const { root, file, saved } = fixture(t)
  const { backupHistory } = await import('../history-backup.mjs')
  const db = new DatabaseSync(file)
  try { db.exec('CREATE TABLE data(x); INSERT INTO data VALUES(42)') } finally { db.close() }
  await Promise.all([backupHistory(root), backupHistory(root)])
  assert.deepEqual(read(saved, 'SELECT x FROM data'), [[42]])
  assert.deepEqual(readdirSync(root).sort(), [path.basename(file), path.basename(saved)].sort())
})

test('a pre-existing backup is never replaced or deleted', async t => {
  const { file, saved, start } = fixture(t)
  new DatabaseSync(file).close()
  writeFileSync(saved, '已有备份，必须保留')
  assert.equal((await start())[0].type, 'init')
  assert.equal(readFileSync(saved, 'utf8'), '已有备份，必须保留')
})

test('damaged source aborts startup before Workspace and keeps the original untouched', async t => {
  const { file, root, start } = fixture(t)
  writeFileSync(file, 'HIDDEN not a valid database')
  const messages = await start(null)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].type, 'fatal')
  assert.match(messages[0].message, /备份/)
  assert.doesNotMatch(messages[0].message, /HIDDEN/)
  assert.equal(readFileSync(file, 'utf8'), 'HIDDEN not a valid database')
  assert.deepEqual(readdirSync(root), ['history.sqlite'])
})

test('a readable snapshot with failed integrity checks is not published', async t => {
  const { file, root, start } = fixture(t)
  const db = new DatabaseSync(file)
  try {
    db.exec('CREATE TABLE sample(value INTEGER CHECK (value > 0)); PRAGMA ignore_check_constraints=ON; INSERT INTO sample VALUES(-1)')
  } finally { db.close() }
  const original = readFileSync(file)
  const [fatal] = await start(null)
  assert.equal(fatal.type, 'fatal')
  assert.match(fatal.message, /完整性/)
  assert.deepEqual(readFileSync(file), original)
  assert.deepEqual(readdirSync(root), ['history.sqlite'])
})

test('a conflicting backup directory is preserved and blocks unsafe startup', async t => {
  const { file, saved, rooms, start } = fixture(t)
  new DatabaseSync(file).close()
  mkdirSync(saved)
  writeFileSync(path.join(saved, 'marker'), 'keep')
  const [fatal] = await start(null)
  assert.equal(fatal.type, 'fatal')
  assert.match(fatal.message, /备份/)
  assert.equal(existsSync(rooms), false)
  assert.equal(readFileSync(path.join(saved, 'marker'), 'utf8'), 'keep')
})
