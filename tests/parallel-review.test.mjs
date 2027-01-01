import test from 'node:test'
import assert from 'node:assert/strict'
import {routeReview,assignedPaths,parallelReviewPrompt} from '../parallel-review.mjs'

const job=(agent,reviewer,files=1)=>({agent,reviewer,status:'done',text:'TASK_'+agent,answer:'ANSWER_'+agent,files})
const row=(rel,deleted=false)=>({rel,before:Buffer.from('OLD_PRIVATE'),after:deleted?null:Buffer.from('NEW_PRIVATE')})
function fixture(){
  return {cwd:'D:\\Project',goal:'GOAL',entries:[{text:'PREVIOUS_REVIEW'}],reviewIndex:1,
    parallel:{jobs:[job('agy','codex',2),job('codex','agy'),job('claude','codex',0)],
      owners:{'a.md':['agy'],'B.txt':['codex'],'skip.md':['agy']}}}
}

test('selected files and public text are assigned independently, without other suggestions or prior verdicts',()=>{
  const t=fixture()
  t.parallel.jobs[0].text+=' skip.md'
  t.goal+=' B.txt 资料\\撤回.txt'
  t.parallel.summary={conflicts:[{rel:'资料/撤回.txt'}]}
  const r=routeReview(t,[row('a.md'),row('B.txt',true)])
  assert.equal(t.reviewIndex,0)
  assert.deepEqual(r.order,['codex','agy'])
  assert.deepEqual(r.manual,[])
  assert.deepEqual(assignedPaths(t),[{name:'a.md',deleted:false}])
  const p=parallelReviewPrompt(t,'SHARED_NOTE')
  for(const input of [t.cwd,'GOAL','SHARED_NOTE','TASK_agy','TASK_claude','ANSWER_claude','请直接读取 "a.md"'])assert.ok(p.includes(input),input)
  assert.doesNotMatch(p,/skip\.md|撤回\.txt|B\.txt|TASK_codex|ANSWER_agy|ANSWER_codex|PRIVATE|PREVIOUS_REVIEW/)
  t.reviewIndex=1
  assert.deepEqual(assignedPaths(t),[{name:'B.txt',deleted:true}])
  const second=parallelReviewPrompt(t)
  assert.match(second,/已删除，核对是否仍存在 "B.txt"/)
  assert.match(second,/TASK_codex/)
  assert.doesNotMatch(second,/TASK_agy|TASK_claude|a\.md|ANSWER_|PREVIOUS_REVIEW|SHARED_NOTE/)
})

test('coauthors never arbitrate their own version; manual-only paths produce no model assignment',()=>{
  const t=fixture()
  t.parallel.jobs.pop()
  t.parallel.owners={'shared.md':['agy','codex']}
  assert.deepEqual(routeReview(t,[row('shared.md')]),{order:[],assignments:{},manual:['shared.md']})
  assert.deepEqual(assignedPaths(t),[])
  assert.throws(()=>parallelReviewPrompt(t))
  t.parallel.jobs[1].reviewer='claude'
  const review=routeReview(t,[row('shared.md')])
  assert.deepEqual(review.order,['claude'])
  assert.deepEqual(review.manual,[])
  assert.deepEqual(assignedPaths(t),[{name:'shared.md',deleted:false}])
  assert.doesNotMatch(parallelReviewPrompt(t),/TASK_agy/)
  t.parallel.jobs[0].reviewer='claude'
  routeReview(t,[row('shared.md')])
  assert.equal(assignedPaths(t).length,1)
  assert.match(parallelReviewPrompt(t),/TASK_agy/)
  t.parallel.owners['shared.md'].push('claude')
  assert.throws(()=>assignedPaths(t))
})

test('skipped work and unselected files cannot become text reviews, and writers cannot self-review',()=>{
  const t=fixture()
  t.parallel.jobs[0].status='skipped'
  const r=routeReview(t,[])
  assert.deepEqual(r.order,['codex'])
  assert.deepEqual(assignedPaths(t),[])
  const p=parallelReviewPrompt(t)
  assert.match(p,/ANSWER_claude/)
  assert.doesNotMatch(p,/TASK_agy|TASK_codex|ANSWER_agy|ANSWER_codex|请直接读取/)
  t.parallel.jobs[2].reviewer='claude'
  assert.throws(()=>routeReview(t,[]))
  t.parallel.jobs[2].reviewer='api_'+'a'.repeat(32)
  assert.throws(()=>routeReview(t,[]))
})

test('long review prompts flag omissions and never split a path or expose credentials',()=>{
  const t=fixture()
  const edits=Array.from({length:100},(_,i)=>row('docs/'.repeat(44)+i+'.txt'))
  t.parallel.owners=Object.fromEntries(edits.map(e=>[e.rel,['agy']]))
  t.parallel.jobs[2].answer='password=SECRET_TEST\n'+'z'.repeat(10000)
  routeReview(t,edits)
  const text=parallelReviewPrompt(t)
  assert.ok(text.length<20000)
  assert.match(text,/个路径未列出/)
  assert.doesNotMatch(text,/SECRET_TEST/)
  for(const line of text.split('\n').filter(s=>s.startsWith('请直接读取 '))){
    assert.ok(t.parallel.owners[JSON.parse(line.slice('请直接读取 '.length))])
  }
  for(const bad of ['../a.txt','unknown.md','.env'])assert.throws(()=>routeReview(t,[row(bad)]))
})
