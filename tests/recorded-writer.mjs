// Simulate the already-applied writes of a 4.3 task for the pre-existing
// snapshot, approval, crash and review tests. The injected CLI in those
// fixtures writes its own scratch files, including partial writes.
// tests/workspace*.{mjs,cjs} exercise the real copy/selection/approval path.
export async function recordedWriter(request,invoke){
  return {text:await invoke(request),changes:[],skipped:0}
}
