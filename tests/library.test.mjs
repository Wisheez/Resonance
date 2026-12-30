import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,linkSync,symlinkSync,mkdirSync,realpathSync,rmSync} from 'node:fs'
import {library,gitOverview} from '../library.mjs'

function fixture(t){
  const temp=realpathSync.native(os.tmpdir())
  const root=mkdtempSync(path.join(temp,'lib-preview-'))
  const dir=path.join(root,'项目甲')
  mkdirSync(dir)
  t.after(()=>{
    assert.equal(path.dirname(realpathSync.native(root)),temp)
    assert.match(path.basename(root),/^lib-preview-[a-z0-9]+$/i)
    rmSync(root,{recursive:true,force:true})
  })
  const write=(rel,data='演示')=>writeFileSync(path.join(dir,rel),data)
  const request=(action,rel='',rels=[])=>library({path:dir,action,rel,rels},realpathSync.native)
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath='+(process.platform==='win32'?'NUL':'/dev/null'),
    '-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd:dir,windowsHide:true,env:{...process.env,GIT_ALLOW_PROTOCOL:''}})
  return {dir,root,request,write,git}
}

test('资料浏览只列出本层材料，过滤隐藏、凭据、系统和硬链接',async t=>{
  const {dir,write,request}=fixture(t)
  mkdirSync(path.join(dir,'地质示例'));write('地质示例/开题报告.md')
  for(const file of ['.env.txt','工作表.xlsx','credentials.json','script.js','~$论文.docx','密码.csv','原文.txt'])write(file)
  linkSync(path.join(dir,'原文.txt'),path.join(dir,'副本.txt'))
  if(process.platform==='win32'){
    write('不可见.txt')
    execFileSync(path.join(process.env.SystemRoot,'System32','attrib.exe'),['+H',path.join(dir,'不可见.txt')],{windowsHide:true})
    await assert.rejects(request('preview','不可见.txt'))
  }
  assert.deepEqual((await request('list')).rows,[{name:'地质示例',dir:true},{name:'工作表.xlsx',dir:false}])
  assert.deepEqual((await request('list','地质示例')).rows,[{name:'开题报告.md',dir:false}])
  await assert.rejects(request('attach','',['原文.txt']))
  await assert.rejects(request('preview','credentials.json'))
  await assert.rejects(request('list','.git'))
})

test('目录穿越、链接、Windows 数据流和超额资料均不允许',async t=>{
  const {dir,root,write,request}=fixture(t)
  writeFileSync(path.join(root,'outside.txt'),'外部')
  symlinkSync(root,path.join(dir,'junction'),process.platform==='win32'?'junction':'dir')
  write('本机.txt')
  for(const v of ['../outside.txt','/outside.txt','..\\outside.txt','本机.txt:abc.txt','junction/outside.txt','C:/d.txt','.git/config.txt']){
    await assert.rejects(request('preview',v))
    await assert.rejects(request('attach','',[v]))
  }
  await assert.rejects(request('list','junction'))
  await assert.rejects(request('attach','',Array(9).fill('本机.txt')))
  await assert.rejects(request('attach','',['本机.txt','本机.txt']))
  assert.deepEqual((await request('list')).rows,[{name:'本机.txt',dir:false}])
  assert.deepEqual((await request('attach','',['本机.txt'])).paths,[path.join(dir,'本机.txt')])
})
test('预览限制摘录、隐藏密钥并按需返回离线图片，SVG 和伪造图片只显示文件信息',async t=>{
  const {write,request}=fixture(t)
  write('摘要.md','研究样本\npassword=not-public\n'+'资料'.repeat(1000))
  const {file}=await request('preview','摘要.md')
  assert(file.excerpt.length<=1600)
  assert.doesNotMatch(file.excerpt,/not-public/)
  await assert.rejects(request('attach','',['摘要.md']),/凭据/)
  assert.match(file.excerpt,/研究样本/)
  write('原图.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNI+A8AAcIBYLQwMpMAAAAASUVORK5CYII=','base64'))
  const png=(await request('preview','原图.png')).file
  assert.equal(png.image.width,1)
  assert.equal(png.image.mime,'image/png')
  for(const f of ['绘图.svg','伪图.png']){
    write(f,'<script>test_marker</script>')
    assert.doesNotMatch(JSON.stringify((await request('preview',f)).file),/test_marker|base64/)
  }
})
test('Git 浏览只使用本地上游引用，展示分支、提交、改动、领先和落后，远端地址不外传',async t=>{
  const {dir,git,request,write}=fixture(t)
  git('init','-q','-b','main')
  const commit=s=>{write('a.txt',s);git('add','a.txt');git('commit','--no-gpg-sign','-q','-m',s)}
  commit('one')
  git('branch','cached')
  git('branch','--set-upstream-to=cached','main')
  git('config','remote.origin.url','https://sample:fake-password@github.com/samples/papers.git')
  commit('two')
  write('extra.txt')
  const overview=await gitOverview(dir)
  assert.equal(overview.branch,'main')
  assert.match(overview.head,/^[a-f0-9]{10,}$/)
  assert.equal(overview.upstream,'cached')
  assert.equal(overview.ahead,1)
  assert.equal(overview.behind,0)
  assert.equal(overview.dirty,1)
  assert.doesNotMatch(JSON.stringify(overview),/fake-password|https:/)
  git('checkout','-q','cached')
  git('branch','--set-upstream-to=main','cached')
  const {repo}=await request('git')
  assert.equal(repo.ahead,0)
  assert.equal(repo.behind,1)
})
