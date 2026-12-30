import { constants, copyFileSync, lstatSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'

export class HistoryBackupError extends Error {}

function regularFile(file) {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info) return false
  if (!info.isFile()) throw new Error('历史文件路径被占用。')
  return true
}

async function createSnapshot(source, destination) {
  // A private temporary directory isolates even SQLite's journal and WAL files.
  const dir = mkdtempSync(path.join(path.dirname(source), '.resonance-backup-'))
  const temp = path.join(dir, 'snapshot.sqlite')
  try {
    const db = new DatabaseSync(source, { readOnly: true, timeout: 3000 })
    try {
      // The SQLite backup API sees committed WAL data without checkpointing the original.
      await backup(db, temp)
    } finally { db.close() }

    const copy = new DatabaseSync(temp)
    try {
      // Ensure that the snapshot can stand alone even if its source uses WAL.
      copy.exec('PRAGMA journal_mode=DELETE')
      const rows = copy.prepare('PRAGMA integrity_check').all()
      if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
        throw new HistoryBackupError('本地历史备份未通过完整性检查，已暂停启动。请保留 %LOCALAPPDATA%\\DuoDesk 下的原文件，检查 history.sqlite 是否损坏。')
      }
    } finally { copy.close() }

    try {
      copyFileSync(temp, destination, constants.COPYFILE_EXCL)
    } catch (error) {
      // Another instance may have created the snapshot after our initial check.
      if (error.code !== 'EEXIST' || !regularFile(destination)) throw error
    }
  } finally {
    for (const suffix of ['', '-journal', '-shm', '-wal']) rmSync(temp + suffix, { force: true })
    rmdirSync(dir)
  }
}

export async function backupHistory(root) {
  const source = path.join(root, 'history.sqlite')
  const destination = path.join(root, 'history.before-resonance-2.sqlite')
  try {
    if (regularFile(source) && !regularFile(destination)) await createSnapshot(source, destination)
    return source
  } catch (cause) {
    if (cause instanceof HistoryBackupError) throw cause
    throw new HistoryBackupError('本地历史备份失败，已暂停启动。请保留原文件，关闭其他协作台窗口，检查 %LOCALAPPDATA%\\DuoDesk 的访问权限、备份文件名和磁盘空间后重试。', { cause })
  }
}
