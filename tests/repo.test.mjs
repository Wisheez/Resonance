import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, realpath, rm, mkdir, writeFile, unlink, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { inspectRepo, snapshot, changes } from '../repo.mjs'

async function fixture(t, useGit = true) {
  const base = await realpath(tmpdir())
  const root = await mkdtemp(path.join(base, 'duodesk-repo-'))
  t.after(async () => {
    const target = await realpath(root)
    assert.equal(path.dirname(target), base)
    assert.match(path.basename(target), /^duodesk-repo-[\w-]+$/)
    await rm(target, { recursive: true, force: true })
  })
  const dir = path.join(root, '示例 1')
  await mkdir(dir)
  const write = (file, value = 'hello') => writeFile(path.join(dir, file), value)
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=' +
    (process.platform === 'win32' ? 'NUL' : '/dev/null'), '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd: dir, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_ALLOW_PROTOCOL: '' } })
  if (useGit) git('init', '-q', '-b', 'main')
  return { dir, root, write, git }
}

test('remote URLs and credentials never cross the API', async t => {
  const { dir, git } = await fixture(t)
  assert.deepEqual(await inspectRepo(dir), { root: dir, git: true, branch: 'main', remote: '', dirty: 0 })
  for (const [remote, label] of [
    ['https://someone:fake-password@github.com/org/red.git?token=omit', 'org/red'],
    ['git@github.com:org/blue.git', 'org/blue'],
    ['ssh://git@github.com:22/org/green.git', 'org/green'],
    ['https://username:secret@example.org/bob/project', '已配置远端'],
    ['https://github.com/github_pat_example123/red', '已配置远端']
  ]) {
    git('config', '--local', 'remote.origin.url', remote)
    assert.equal((await inspectRepo(dir)).remote, label)
  }
  assert.doesNotMatch(JSON.stringify(await snapshot(dir)), /github|example123/)
})

test('only current changes appear, including further edits to already dirty and untracked files', async t => {
  const { dir, write, git } = await fixture(t)
  await write('.gitignore', '*.ignored\n')
  for (const file of ['保留.md', 'dirty.txt', 'deleted.txt', 'staged.txt', 'clean.txt']) await write(file)
  git('add', '.')
  git('commit', '-q', '--no-gpg-sign', '-m', 'baseline')
  await write('保留.md', 'pre-existing')
  await write('dirty.txt', 'previous draft')
  await write('staged.txt', 'previous staged')
  git('add', 'staged.txt')
  await write('未跟踪.txt', 'initial')
  await write('保留2.md', 'untouched')
  await write('data.ignored', 'omit')
  assert.equal((await inspectRepo(dir)).dirty, 5)
  const a = JSON.parse(JSON.stringify(await snapshot(dir)))
  assert.equal(a.kind, 'git')
  assert.doesNotMatch(JSON.stringify(a), /data.ignored|previous draft|untouched/)
  assert.deepEqual(changes(a, await snapshot(dir)).files, [])
  for (const file of ['dirty.txt', 'staged.txt', '未跟踪.txt', 'clean.txt', 'new.txt', 'other.ignored'])
    await write(file, 'new content for ' + file)
  await unlink(path.join(dir, 'deleted.txt'))
  const diff = changes(a, await snapshot(dir))
  assert.deepEqual(diff.files, ['clean.txt', 'deleted.txt', 'dirty.txt', 'new.txt', 'staged.txt', '未跟踪.txt'])
  assert.match(diff.summary, /新增 1、修改 4、删除 1/)
  assert.match(diff.summary, /已有 5 .*涉及其中 3/)
})

test('subfolder scope, detached HEAD and changes committed during execution', async t => {
  const { dir, write, git } = await fixture(t)
  const inner = path.join(dir, '子目录')
  await mkdir(inner)
  await write('子目录/x')
  git('add', '.')
  git('commit', '-q', '--no-gpg-sign', '-m', 'initial')
  const a = await snapshot(inner)
  await write('external')
  await write('子目录/x', 'updated')
  await write('子目录/y')
  const info = await inspectRepo(inner)
  assert.equal(info.root, dir)
  assert.equal(info.dirty, 2)
  assert.deepEqual(changes(a, await snapshot(inner)).files, ['x', 'y'])
  git('add', '.')
  git('commit', '-q', '--no-gpg-sign', '-m', 'intermediate')
  git('checkout', '-q', '--detach')
  assert.equal((await inspectRepo(inner)).branch, 'HEAD')
  assert.deepEqual(changes(a, await snapshot(inner)).files, ['x', 'y'])
})

test('inspection does not run project clean filters or fsmonitor hooks', async t => {
  const { dir, write, git } = await fixture(t)
  await write('test.txt')
  git('add', '.')
  git('commit', '-q', '--no-gpg-sign', '-m', 'initial')
  await write('.gitattributes', '*.txt filter=demo\n')
  await write('test.txt', 'changed')
  git('config', '--local', 'filter.demo.clean', 'echo TEST > filter.marker && cat')
  git('config', '--local', 'core.fsmonitor', 'echo TEST > hook.marker')
  assert.equal((await inspectRepo(dir)).dirty, 2)
  assert.equal((await snapshot(dir)).kind, 'git')
  assert.ok(!existsSync(path.join(dir, 'filter.marker')))
  assert.ok(!existsSync(path.join(dir, 'hook.marker')))
})

test('non-Git metadata snapshot skips directory links', async t => {
  const { dir, root, write } = await fixture(t, false)
  assert.deepEqual(await inspectRepo(dir), { root: dir, git: false, branch: '', remote: '', dirty: 0 })
  const outside = path.join(root, 'outside')
  await mkdir(outside)
  await symlink(outside, path.join(dir, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  await write('notes.txt')
  const a = await snapshot(dir)
  await writeFile(path.join(outside, 'secret'), 'no')
  await write('notes.txt', 'changed')
  await write('added')
  assert.equal(a.kind, 'folder')
  assert.deepEqual(changes(a, await snapshot(dir)).files, ['added', 'notes.txt'])
  assert.match(changes(null, a).summary, /无法比较/)
})
