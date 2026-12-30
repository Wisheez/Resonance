import { spawnSync } from 'node:child_process'
import { readSync } from 'node:fs'
import path from 'node:path'

const python = path.join(import.meta.dirname, 'runtime', 'python', 'python.exe')
const maxBytes = 8 * 1024 * 1024

// Fixed source only. Never put a filename or any document content in argv.
// -I ignores PYTHONPATH, user site packages and the current directory.
// -B keeps imports from writing bytecode.
const preview = String.raw`
import ctypes as c, io, os, sys

# Limit committed memory before loading the parser. Exit without a preview
# when nested jobs are not available under this Windows process policy.
class Limits(c.Structure):
    _fields_ = [
        ("cpu", c.c_int64 * 2), ("flags", c.c_uint32),
        ("working_set", c.c_size_t * 2), ("processes", c.c_uint32),
        ("affinity", c.c_size_t), ("priority", c.c_uint32), ("scheduling", c.c_uint32),
        ("io", c.c_uint64 * 6), ("process_memory", c.c_size_t), ("other", c.c_size_t * 3)
    ]

kernel = c.WinDLL("kernel32", use_last_error=True)
kernel.CreateJobObjectW.restype = c.c_void_p
job = c.c_void_p(kernel.CreateJobObjectW(None, None))
limits = Limits(flags=0x100, process_memory=192 * 1024 * 1024)  # JOB_OBJECT_LIMIT_PROCESS_MEMORY
if not (job and kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits))
        and kernel.AssignProcessToJobObject(job, c.c_void_p(-1))):
    sys.exit(1)

from pypdf import PdfReader

# No commands, remote resources, or writes. Permit lazy codec imports from
# this isolated Python installation only.
def local(event, args):
    if event == 'open':
        name, mode, flags = args
        if not (isinstance(name, str) and name.startswith(sys.base_prefix + os.sep)
                and not flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)):
            raise PermissionError()
    elif event.startswith(('socket.', 'subprocess.', 'os.system', 'os.spawn', 'os.exec')):
        raise PermissionError()

sys.addaudithook(local)
data = sys.stdin.buffer.read(8 * 1024 * 1024 + 1)
if not data.startswith(b'%PDF-') or len(data) > 8 * 1024 * 1024:
    sys.exit(1)
reader = PdfReader(io.BytesIO(data), strict=True)
if reader.is_encrypted:
    sys.exit(1)
result = ''
for i in range(min(2, len(reader.pages))):
    result += (reader.pages[i].extract_text() or '')[:4096] + '\n'
    if len(result) >= 4096:
        break
sys.stdout.buffer.write(result[:4096].encode('utf-8', 'replace'))
`

export function pdfPreview(fd, size) {
  if (process.platform !== 'win32' || size < 8 || size > maxBytes) return ''
  try {
    const input = Buffer.alloc(size)
    if (readSync(fd, input, 0, size, 0) !== size || input.toString('latin1', 0, 5) !== '%PDF-') return ''
    const child = spawnSync(python, ['-I', '-B', '-c', preview], {
      cwd: path.dirname(python), env: { SystemRoot: process.env.SystemRoot },
      shell: false, windowsHide: true, timeout: 2500, maxBuffer: 24 * 1024,
      input, encoding: 'utf8'
    })
    return !child.error && child.status === 0 ? child.stdout : ''
  } catch { return '' } // Optional runtime, unreadable/scanned or unsupported PDF.
}
