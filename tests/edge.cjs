'use strict'

// Headless UI tests use an installed Edge. Do not download a browser or
// resolve a binary from the repository working directory.
const {statSync} = require('node:fs')
const path = require('node:path')

function isEdge(file) {
  if (!/^[a-z]:[\\/]/i.test(file) || path.win32.basename(file).toLowerCase() !== 'msedge.exe') return false
  try { return statSync(file).isFile() } catch { return false }
}

module.exports = function edgeExecutable() {
  const explicit = process.env.RESONANCE_EDGE?.trim()
  if (explicit) {
    if (isEdge(explicit)) return explicit
    throw new Error('RESONANCE_EDGE 必须指向本机已安装的 msedge.exe，请填写有效的完整路径。')
  }

  const roots = [
    process.env['ProgramFiles(x86)'],
    process.env.ProgramFiles,
    process.env.ProgramW6432,
    process.env.LOCALAPPDATA
  ]
  for (const root of new Set(roots)) {
    if (!root) continue
    const file = path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    if (isEdge(file)) return file
  }
  throw new Error('界面测试未找到 Microsoft Edge。请先安装 Edge，或将 RESONANCE_EDGE 设置为本机 msedge.exe 的完整路径。')
}
