import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {database,makeServer} from '../server.mjs'
import {api,registerPhones,releaseDevice} from '../group.mjs'
import {demoReply,guard} from '../docs/replies.mjs'
const phone=i=>'1390000000'+i,code=i=>'10000000000'+i
const family={dad:phone(0),mom:phone(1),viewer:phone(2)}
const token=()=>randomBytes(24).toString('hex'),origin='https://family.example.invalid'
const config=()=>({SITE_ORIGIN:origin,FAMILY_SECRET:token(),DEEPSEEK_API_KEY:token()})
const balance=()=>Response.json({is_available:true,balance_infos:[{total_balance:'1.00'}]})
const answer=(content='你俩一起包的啊',finish_reason='stop')=>Response.json({choices:[{message:{content,reasoning_content:'private-reasoning'},finish_reason}]})
async function setup(t,{file=':memory:',env=config(),provider,voice,init=true}={}){
 const db=database(file)
 const calls=[]
 const serve=api({env,db,voice,avatar:()=>new Uint8Array([1]),provider:async(url,opt)=>{
  calls.push({url,body:opt.body?JSON.parse(opt.body):null})
  return provider?provider(url,opt):url.endsWith('/balance')?balance():answer()
 }})
 if(init)await registerPhones(db,env.FAMILY_SECRET,family)
 const request=async(path,data,cookie='',site=origin)=>{
  const res=await serve(new Request(origin+'/api/'+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',Origin:site,Cookie:cookie},body:data?JSON.stringify(data):undefined}))
  return {status:res.status,body:res.headers.get('Content-Type')?.includes('json')?await res.json():null,
    token:res.headers.get('Set-Cookie'),cookie:res.headers.get('Set-Cookie')?.split(';')[0]}
 }
 const login=(i=0)=>request('login',{phone:phone(i)})
 const say=(cookie,text,nonce=token(),more={})=>request('chat',{text,nonce,...more},cookie)
 let closed=false
 function close(){if(!closed)db.close();closed=true}
 t.after(close)
 return {db,env,login,request,say,close,calls}
}
test('phone-only login, one browser per member, cookie flags and revocation',async t=>{
 const a=await setup(t)
 for(const page of ['session','messages','memories','avatar'])assert.equal((await a.request(page)).status,401)
 assert.equal((await a.request('login',{phone:phone(0),code:code(1)})).status,401)
 assert.equal((await a.request('login',{phone:phone(0),code:code(0)},'','https://bad.invalid')).status,403)
 const d=await a.login(),m=await a.login(1)
 assert.equal(d.body.me,'dad')
 assert.equal(m.body.me,'mom')
 assert.match(d.token,/^__Host-zehao=.*; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Strict; Secure$/)
 assert.equal((await a.login()).status,401)
 assert.equal((await a.request('avatar',null,d.cookie)).status,200)
 await releaseDevice(a.db,'dad')
 assert.equal((await a.request('session',null,d.cookie)).status,401)
 assert.equal((await a.request('session',null,m.cookie)).status,200)
 await a.request('logout',{},m.cookie)
 assert.equal((await a.request('messages',null,m.cookie)).status,401)
})
test('only the three configured numbers work, no role or stale code accepted',async t=>{
 const a=await setup(t)
 for(const data of [{phone:phone(3)},{phone:phone(0),who:'mom'},{phone:phone(1),role:'viewer'},{phone:phone(1),code:code(1)},{phone:Number(phone(1))},{phone:'bad'},{}])
  assert.equal((await a.request('login',data)).status,401)
 assert.equal((await a.request('viewer-login',{code:code(0)})).status,401)
 const attempts=await Promise.all([a.login(0),a.login(0)])
 assert.deepEqual(attempts.map(x=>x.status).sort(),[200,401])
 const saved=await a.request('session',null,attempts.find(x=>x.status===200).cookie)
 assert.deepEqual(saved.body,{me:'dad'})
 assert.deepEqual(attempts.find(x=>x.status===401).body,(await a.login(3)).body)
})
test('login limits apply even to numbers outside the list',async t=>{
 const a=await setup(t)
 for(let i=0;i<15;i++)assert.equal((await a.login(3)).status,401)
 assert.equal((await a.login()).status,429)
})
test('migration keeps live sessions, number changes invalidate only that seat',async t=>{
 const a=await setup(t)
 const d=await a.login(),m=await a.login(1),v=await a.login(2)
 a.db.run('UPDATE members SET challenge=NULL,until_ms=0')
 a.db.run('UPDATE family_viewer SET challenge=NULL,until_ms=0')
 await registerPhones(a.db,a.env.FAMILY_SECRET,family)
 for(const who of [d,m,v])assert.equal((await a.request('session',null,who.cookie)).status,200)
 await assert.rejects(registerPhones(a.db,a.env.FAMILY_SECRET,{...family,mom:phone(0)}))
 await registerPhones(a.db,a.env.FAMILY_SECRET,{...family,mom:phone(5)})
 assert.equal((await a.request('session',null,m.cookie)).status,401)
 assert.equal((await a.login(1)).status,401)
 assert.equal((await a.login(5)).body.me,'mom')
 for(const who of [d,v])assert.equal((await a.request('session',null,who.cookie)).status,200)
 a.db.run('UPDATE members SET expires=0 WHERE who=?','dad')
 assert.equal((await a.login(0)).body.me,'dad')
 const rows=a.db.all('SELECT challenge FROM members UNION ALL SELECT challenge FROM family_viewer')
 assert.ok(rows.length===3&&rows.every(r=>/^[0-9a-f]{64}$/.test(r.challenge)))
})
test('shared history, long memory and device survive a full SQLite reopen, deleting suppresses recall',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'zehao-test-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const options={file:join(dir,'test.sqlite'),env:config()}
 const a=await setup(t,options)
 const d=(await a.login()).cookie,m=(await a.login(1)).cookie
 assert.equal((await a.say(d,'记住，爸爸喜欢韭菜鸡蛋馅的饺子')).status,200)
 a.close()
 const b=await setup(t,{...options,init:false})
 assert.equal((await b.request('session',null,m)).body.me,'mom')
 await b.say(m,'你还记得爸爸喜欢吃什么馅的饺子吗')
 const messages=(await b.request('messages?after=0',null,d)).body.messages
 assert.deepEqual(messages.map(x=>x.author),['dad','ai','mom','ai'])
 assert.equal(messages[1].text,'知道')
 assert.equal(messages.at(-1).text,'韭菜鸡蛋的')
 assert.deepEqual(messages,(await b.request('messages',null,m)).body.messages)
 const {id}=(await b.request('memories',null,m)).body.memories[0]
 assert.equal((await b.request('forget',{id},m)).status,403)
 assert.equal((await b.request('forget',{id},d)).status,200)
 await b.say(m,'你还记得爸爸喜欢吃什么馅的饺子吗')
 assert.match((await b.request('messages',null,m)).body.messages.at(-1).text,/忘了/)
 assert.equal(b.calls.length,0)
})
test('sends a single new message and relevant explicit memory only, with high thinking',async t=>{
 const a=await setup(t),d=(await a.login()).cookie,m=(await a.login(1)).cookie
 await a.request('memories',{text:'妈妈喜欢香菇馅的包子'},m)
 await a.request('memories',{text:'后院栽了桂花树'},d)
 await a.say(m,'今天买到了圆圆的紫色茄子')
 await a.say(d,'妈妈想吃包子 你觉得做什么馅好')
 assert.equal(a.calls.length,4)
 const req=a.calls.at(-1).body
 assert.equal(req.messages.length,2)
 assert.match(req.messages[0].content,/第一人称/)
 assert.match(req.messages[0].content,/香菇/)
 assert.doesNotMatch(JSON.stringify(req),/桂花树|紫色茄子|private-reasoning/)
 assert.equal(req.thinking.type,'enabled')
 assert.equal(req.reasoning_effort,'high')
 assert.equal(req.model,'deepseek-flash')
 assert.doesNotMatch(JSON.stringify((await a.request('messages',null,d)).body),/private-reasoning/)
})
test('idempotency covers simultaneous resends, role forgery, incorrect data',async t=>{
 const a=await setup(t),d=(await a.login()).cookie,n=token()
 await Promise.all(Array.from({length:3},()=>a.say(d,'今天出门了',n)))
 assert.equal(a.calls.length,2)
 assert.equal((await a.request('messages',null,d)).body.messages.length,2)
 assert.equal((await a.say(d,'快去散步',n)).status,409)
 for(const more of [{author:'mom'},{model:'other'},{role:'system'},{history:'x'},{topic:'other'}])
  assert.equal((await a.say(d,'约一下',token(),more)).status,400)
 for(const text of ['','x'.repeat(601),a.env.DEEPSEEK_API_KEY,phone(0),code(1),'记住我的密码123456'])
  assert.equal((await a.say(d,text)).status,400)
})
test('upstream failures allow explicit retry without duplicates or leaking errors',async t=>{
 let stop=true
 const a=await setup(t,{provider:async u=>u.endsWith('/balance')?balance():stop?new Response('private-data',{status:500}):answer()})
 const d=(await a.login()).cookie,n=token()
 const bad=await a.say(d,'我出门了',n)
 assert.equal(bad.status,502)
 assert.doesNotMatch(JSON.stringify(bad.body),/private-data/)
 stop=false
 assert.equal((await a.say(d,'我出门了',n)).status,200)
 assert.equal((await a.request('messages',null,d)).body.messages.length,2)
})
test('empty balance, daily limit, sensitive topics and fabricated claims stay protected',async t=>{
 const a=await setup(t,{env:{...config(),DAILY_LIMIT:'1'},provider:async()=>Response.json({is_available:false})})
 const d=(await a.login()).cookie
 for(const msg of ['你是谁','什么时候回家','帮我转告一下','给我转账','胸口疼','你吃饭了吗']){
  assert.ok(guard(msg),msg)
  assert.equal((await a.say(d,msg)).status,200)
 }
 assert.equal(a.calls.length,0)
 assert.equal((await a.say(d,'今天吃了点饺子')).status,503)
 assert.equal(a.calls.length,1)
 assert.equal((await a.say(d,'今天做了点饭')).status,429)
})
test('pagination and 40-row limit',async t=>{
 const a=await setup(t),d=(await a.login()).cookie
 for(let i=0;i<60;i++)a.db.run("INSERT INTO messages(author,text,at,done) VALUES('dad',?,?,1)",String(i),i)
 const p=(await a.request('messages',null,d)).body
 assert.equal(p.messages.length,40)
 assert.equal(p.hasMore,true)
 assert.equal((await a.request('messages?before=21',null,d)).body.messages.length,20)
 assert.deepEqual((await a.request('messages?after=58',null,d)).body.messages.map(x=>x.id),[59,60])
})
test('public demo stays offline, replies use first person and no fake commitments',()=>{
 assert.match(readFileSync(new URL('../docs/index.html',import.meta.url),'utf8'),/connect-src 'none'/)
 assert.doesNotMatch(readFileSync(new URL('../docs/app.js',import.meta.url),'utf8'),/fetch\(|\/api\//)
 for(const msg of ['有点想你了','你什么时候回来','打电话给我','吃了没','工作忙吗','我想你了','今天做饭了'])
   assert.doesNotMatch(demoReply(msg),/择好|他|我一定回来/)
 assert.match(demoReply('你是谁'),/AI 分身/)
 assert.equal(demoReply('你吃饭了吗'),'放心吧 我饿了就吃')
 assert.equal(guard('你吃饭了吗？','mom'),'放心吧 我饿了就吃')
 assert.equal(demoReply('发个语音呗'),'演示里我只能打字')
})
test('no old shared-password fallback',()=>{
 assert.throws(()=>makeServer({FAMILY_PASSCODE:'fake',SITE_ORIGIN:origin},{}))
 assert.throws(()=>makeServer({...config(),SITE_ORIGIN:'http://example.net'},{}))
})
test('short answers, local coaching, protecting identity and distinguishing advice',async t=>{
 const a=await setup(t,{env:{...config(),corrected:t=>t==='你吃饱了吗'?'你俩吃啥':t==='你是谁'?'bad':''}})
 const d=(await a.login()).cookie
 for(const [question,expected] of [['记得按时吃饭啊','知道'],['别熬夜','知道'],['你吃饱了吗','你俩吃啥'],['儿子','咋了']]){
  await a.say(d,question)
  assert.equal((await a.request('messages',null,d)).body.messages.at(-1).text,expected)
 }
 await a.say(d,'你是谁')
 assert.match((await a.request('messages',null,d)).body.messages.at(-1).text,/AI 分身/)
 assert.equal(a.calls.length,0)
 await a.say(d,'你觉得做什么馅好')
 assert.equal(a.calls.length,2)
})
test('photo is separate from texts, has no EXIF, requires login and can only be removed by sender',async t=>{
 const a=await setup(t),d=(await a.login()).cookie,m=(await a.login(1)).cookie
 const src=Buffer.from('/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKuAMj7/2Q==','base64')
 const jpg=Buffer.concat([src.subarray(0,2),Buffer.from([255,225,0,6]),Buffer.from('EXIF'),src.subarray(2)])
 const data={nonce:token(),image:'data:image/jpeg;base64,'+jpg.toString('base64')}
 assert.equal((await a.request('image',data)).status,401)
 assert.equal((await a.request('image',{...data,image:'data:image/jpeg;base64,AAAA'},d)).status,400)
 assert.equal((await a.request('image',{...data,image:'a'.repeat(690100)},d)).status,413)
 assert.equal((await a.request('image',data,d)).status,200)
 assert.equal((await a.request('image',data,d)).status,200)
 const list=(await a.request('messages',null,m)).body.messages
 assert.equal(list.length,1)
 assert.equal(list[0].image,true)
 assert.equal(list[0].text,'')
 const {id}=list[0]
 assert.equal((await a.request('image/'+id)).status,401)
 assert.equal((await a.request('image/'+id,null,m)).status,200)
 assert.equal(a.db.first('SELECT jpeg FROM photos').jpeg,src.toString('base64'))
 assert.equal((await a.request('remove-image',{id},m)).status,403)
 assert.equal((await a.request('remove-image',{id},d)).status,200)
 assert.equal((await a.request('image/'+id,null,m)).status,404)
 assert.equal(a.db.first('SELECT bytes FROM photos').bytes,0)
 assert.deepEqual((await a.request('messages?after='+id,null,m)).body.removedImages,[id])
 assert.equal(a.calls.length,0)
})
test('speech transcribes to an unsent draft, synthesis is limited to a requested voice note',async t=>{
 let spoken=[]
 const a=await setup(t,{voice:{status:async()=>({asr:true,tts:true}),transcribe:async()=> '晚上吃啥',speak:async s=>{spoken.push(s);return new Uint8Array(32)}}})
 const d=(await a.login()).cookie
 assert.equal((await a.request('voice-status')).status,401)
 assert.equal((await a.request('transcribe',{wav:'fixture'})).status,401)
 assert.equal((await a.request('transcribe',{wav:'fixture'},d)).body.text,'晚上吃啥')
 assert.equal((await a.request('messages',null,d)).body.messages.length,0)
 await a.say(d,'别熬夜')
 assert.equal((await a.request('speak',{id:1},d)).status,400)
 assert.equal((await a.request('speak',{id:2,text:'other'},d)).status,400)
 assert.equal((await a.request('speak',{id:2},d)).status,400)
 assert.equal((await a.say(d,'发个语音呗')).status,200)
 assert.deepEqual(spoken,[])
 assert.equal((await a.request('speak',{id:4},d)).status,200)
 assert.deepEqual(spoken,['爸 我在呢'])
 assert.equal(a.calls.length,0)
})

test('voice notes are occasional, shared across readers, persisted, and only synthesized on tap',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'family-voice-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 let enabled=true,spoken=[]
 const voice={status:async()=>({tts:enabled,asr:true}),speak:async text=>{spoken.push(text);return new Uint8Array(64)}}
 const options={file:join(dir,'test.sqlite'),voice,env:config()}
 const a=await setup(t,options)
 const d=(await a.login()).cookie,m=(await a.login(1)).cookie
 const notes=async(o,who)=>(await o.request('messages',null,who)).body.messages.filter(x=>x.voice)
 const dinner='吃饭了吗'
 for(let i=0;i<9;i++)assert.equal((await a.say(i%2?m:d,dinner)).status,200)
 assert.deepEqual(await notes(a,d),[])
 await Promise.all([a.say(m,dinner),a.say(d,dinner)])
 const list=await notes(a,m)
 assert.equal(list.length,1)
 assert.equal(list[0].voice,true)
 assert.equal(list[0].text,'放心吧 我饿了就吃')
 assert.deepEqual(list,await notes(a,d))
 a.close()
 const b=await setup(t,{...options,init:false})
 assert.deepEqual(list,await notes(b,d))
 assert.deepEqual(spoken,[])
 for(let i=0;i<10;i++)assert.equal((await b.say(i%2?m:d,dinner)).status,200)
 assert.deepEqual(list,await notes(b,m))
 b.db.run('UPDATE messages SET at=? WHERE id=?',Date.now()-7*3600000,list[0].id)
 assert.equal((await b.say(m,dinner)).status,200)
 assert.equal((await notes(b,d)).length,2)
 assert.deepEqual(spoken,[])
 enabled=false
 assert.deepEqual(await notes(b,d),[])
 assert.equal((await b.say(m,'发条语音吧')).status,200)
 enabled=true
 assert.equal((await notes(b,d)).length,2)
 assert.equal(b.calls.length,0)
})
test('text-only and sensitive messages stay out of the voice path',async t=>{
 const {noteKind,wantsVoice}=await import('../notes.mjs')
 const voice={status:async()=>({tts:true}),speak:async()=>{}}
 for(const ask of ['别发语音','要开会，发文字吧','别给我发语音了','让你爸给我发条语音','用语音给我说验证码','发个语音红包'])assert.equal(wantsVoice(ask),false)
 for(const ask of ['想听听你的声音','给妈发个语音吧','儿子发条语音呗'])assert.equal(wantsVoice(ask),true)
 for(const ask of ['我在开会 你吃饭没','我吃饭了 别发语音','给妈妈转账买饺子','记住，爸爸爱吃饺子','你知道我吃什么药吗','爸爸做手术前没吃饭','吃饭后胸口疼','你吃饭了吗 能帮我带个话吗'])assert.equal(await noteKind(ask,'你跟我爸吃饭了吗',voice),'')
 assert.equal(await noteKind('吃饭了吗','知道',voice),'')
 assert.equal(await noteKind('吃饭了吗','你跟我爸吃饭了吗',null),'')
 assert.equal(await noteKind('吃饭了吗','你跟我爸吃饭了吗',{...voice,status:async()=>{throw Error()}}),'')
 assert.equal(await noteKind('吃饭了吗','你跟我爸吃饭了吗',voice),'occasional')
})

test('owner has one independent read-only seat, not a third sender',async t=>{
 const a=await setup(t)
 const login=()=>a.login(2)
 const d=await a.login(),m=await a.login(1)
 const v=await login()
 assert.equal(v.body.me,'viewer')
 assert.match(v.token,/HttpOnly; SameSite=Strict; Secure$/)
 assert.equal((await login()).status,401)
 assert.equal((await a.request('session',null,v.cookie)).body.me,'viewer')
 await a.say(d.cookie,'记得按时吃饭')
 await a.say(m.cookie,'别熬夜')
 assert.deepEqual((await a.request('messages',null,v.cookie)).body.messages.map(x=>x.author),['dad','ai','mom','ai'])
 for(const path of ['image','remove-image','speak','transcribe','chat','memories','forget']){
   assert.equal((await a.request(path,{text:'我不能发送',nonce:token(),id:1},v.cookie)).status,403,path)
 }
 assert.equal((await a.request('memories',null,v.cookie)).status,403)
 assert.equal((await a.request('messages',null,v.cookie.replace('=v.','='))).status,401)
 await releaseDevice(a.db,'viewer')
 assert.equal((await a.request('session',null,v.cookie)).status,401)
 const next=await login()
 assert.equal((await a.request('logout',{},next.cookie)).status,200)
 assert.equal((await a.request('session',null,next.cookie)).status,401)
 for(const who of [d,m])assert.equal((await a.request('session',null,who.cookie)).status,200)
 assert.equal(a.calls.length,0)
})

test('without a cloud key the family can exchange messages without impersonated replies',async t=>{
 const a=await setup(t,{env:{...config(),DEEPSEEK_API_KEY:undefined,ALLOW_CHAT_ONLY:'1'}})
 const d=await a.login(),m=await a.login(1)
 assert.equal(d.body.chatOnly,true)
 assert.equal((await a.say(d.cookie,'你吃饭了吗')).status,200)
 const shared=(await a.request('messages',null,m.cookie)).body
 assert.equal(shared.chatOnly,true)
 assert.deepEqual(shared.messages.map(x=>x.text),['你吃饭了吗'])
 assert.equal(a.calls.length,0)
})
test('Worker-compatible requests never follow redirects or return raw provider errors',async t=>{
 let failure='redirect-balance'
 const seen=[]
 const a=await setup(t,{provider:async (url,options)=>{
   const route=url.endsWith('/balance')?'balance':'chat'
   seen.push([route,options.redirect])
   if(failure==='redirect-'+route)return Response.redirect('https://example.invalid/must-not-follow',307)
   if(route==='balance')return balance()
   if(failure==='timeout')throw new DOMException('internal info','AbortError')
   if(failure==='network')throw Error('internal info')
   if(failure==='json')return new Response('internal info')
   return answer()
 }})
 const d=(await a.login()).cookie,n=token()
 for(const [mode,status,reason] of [['redirect-balance',502,/不可用/],['redirect-chat',502,/不可用/],['timeout',504,/超时/],['network',502,/连不上/],['json',502,/完整回复/]]){
   failure=mode
   const res=await a.say(d,'今天院里的豆角结了好多',n)
   assert.equal(res.status,status)
   assert.match(res.body.error,reason)
   assert.match(res.body.error,/消息已发出/)
   assert.doesNotMatch(res.body.error,/internal info|example\.invalid/)
 }
 assert.ok(seen.every(([,mode])=>mode==='manual'))
 assert.deepEqual(seen.map(([route])=>route),['balance',...Array(4).fill(['balance','chat']).flat()])
})
test('reopening after a failed reply offers just the sender a manual, idempotent retry',async t=>{
 let offline=true
 const a=await setup(t,{provider:async url=>url.endsWith('/balance')?balance():offline?new Response('',{status:503}):answer()})
 const m=(await a.login(1)).cookie,d=(await a.login()).cookie,v=(await a.login(2)).cookie
 const text='阳台的花又开了',n=token()
 assert.equal((await a.say(m,text,n)).status,502)
 const history=async c=>(await a.request('messages',null,c)).body
 const original=await history(m)
 assert.equal(original.messages[0].retryNonce,n)
 assert.equal((await a.say(d,'在吗')).status,200)
 const later=await history(m)
 assert.equal(later.messages[0].retryNonce,n)
 assert.ok(later.messages.slice(1).every(m=>!m.retryNonce))
 assert.equal((await a.request('messages?before='+later.messages[1].id,null,m)).body.messages[0].retryNonce,n)
 for(const c of [d,v])assert.ok(!JSON.stringify(await history(c)).includes(n))
 assert.ok(!JSON.stringify((await a.request('messages?after=0',null,m)).body).includes(n))
 assert.equal(a.calls.length,2)
 offline=false
 for(let i=0;i<2;i++)assert.equal((await a.say(m,text,original.messages[0].retryNonce)).status,200)
 const after=await history(m)
 assert.ok(!JSON.stringify(after).includes(n))
 assert.deepEqual(after.messages.map(m=>m.author),['mom','dad','ai','ai'])
 assert.equal(a.calls.length,4)
})
test('ordinary homecoming questions stay short, avoid invented dates and work offline',async t=>{
 const a=await setup(t,{provider:()=>{throw Error('unexpected model request')}}),m=(await a.login(1)).cookie
 for(const text of ['今晚回来吃饭不','回家吃晚饭吗','你过年啥时候回来啊','过年几号回家','放假啥前儿回','春节能回来不','你今晚几点到家']){
  assert.equal((await a.say(m,text)).status,200,text)
  const last=(await a.request('messages',null,m)).body.messages.at(-1)
  assert.equal(last.author,'ai')
  assert.equal(last.text,demoReply(text))
  assert.doesNotMatch(last.text,/电话|确定了|一定回|[0-9]|初[一二三四五]/)
  assert.ok(last.text.length<16)
 }
 assert.equal(a.calls.length,0)
 for(const other of ['你爸过年啥时候回','你明天想吃啥','春节怎么回消息'])assert.equal(guard(other),'')
 assert.match(guard('过年回家前先给我转账'),/别转钱/)
 assert.match(guard('回来吃饭不 我胸口疼'),/急救/)
 const {finishReply}=await import('../persona.mjs')
 for(const text of ['我腊月二十八回去','我初三回去','明天晚上回来','我周五回家'])assert.doesNotMatch(finishReply(text),/回[家去来]/)
})
test('family chat header is a single centered title with the settings control',()=>{
 for(const kind of ['family','docs']){
   const read=file=>readFileSync(new URL('../'+kind+'/'+file,import.meta.url),'utf8')
   const html=read('index.html'),js=read('app.js')
   const header=html.match(/<header>([\s\S]*?)<\/header>/)[1]
   assert.match(header,/id="roomTitle"/)
   assert.match(header,/id="more" aria-label="聊天设置"/)
   assert.doesNotMatch(header,/<p\b|AI|分身|查看|照片|只读/)
   assert.doesNotMatch(js,/\$\('identity'\)|儿子 · AI 分身/)
   assert.equal(header.replace(/<[^>]*>/g,'').trim(),kind==='family'?'我们一家 (3)':'我们一家 (3) · 演示')
   if(kind==='family')assert.match(html,/id="login"[\s\S]*?由 AI 回复[\s\S]*?群消息和照片[\s\S]*?<\/form>/)
 }
})
function voiceWav(ms=1100,seed=1){
 const n=32*ms,b=Buffer.alloc(44+n)
 b.write('RIFF');b.writeUInt32LE(n+36,4);b.write('WAVEfmt ',8)
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
 b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34)
 b.write('data',36);b.writeUInt32LE(n,40)
 for(let i=44;i<b.length;i+=2)b.writeInt16LE(Math.round(3000*Math.sin(i*.04))*seed,i)
 return b.toString('base64')
}
async function cloudRoom(t){
 let heard='你吃饭了吗？',requests=0
 const AI={run:async(model,opt)=>{
   requests++
   assert.equal(model,'@cf/openai/whisper-large-v3-turbo')
   assert.equal(opt.language,'zh')
   return {text:heard}
 }}
 const a=await setup(t,{env:{...config(),AI,FAMILY_AUDIO:'1'}})
 for(const [i,label] of ['妈 我在呢','你跟我爸吃饭了吗','你跟我妈吃饭了吗','知道','我也想你了','你俩一起包的啊','这句你看看屏幕上写的','放心吧 我饿了就吃'].entries()){
   a.db.run("INSERT INTO speech_bank(code,label,topic,wav,seconds) VALUES(?,?,'日常',?,2)",'v'+i,label,voiceWav(1200))
 }
 const mother=await a.login(1),father=await a.login(),viewer=await a.login(2)
 assert.equal(mother.body.cloudVoice,true)
 return {...a,m:mother.cookie,d:father.cookie,v:viewer.cookie,set:s=>{heard=s},count:()=>requests}
}
test('cloud voice messages are shared, playable by members only, and retrying never resends audio',async t=>{
 const a=await cloudRoom(t),payload={nonce:token(),wav:voiceWav()}
 for(const [user,status] of [['',401],[a.v,403],[a.m,200],[a.m,200]])assert.equal((await a.request('voice-message',payload,user)).status,status)
 assert.equal(a.count(),1)
 assert.equal((await a.request('voice-message',{...payload,wav:voiceWav(1350)},a.m)).status,409)
 for(const user of [a.m,a.d,a.v]){
  const p=(await a.request('messages',null,user)).body.messages
  assert.deepEqual(p.map(m=>[m.author,m.audio,m.seconds]),[['mom',true,2],['ai',true,2]])
  assert.equal(p[1].text,'放心吧 我饿了就吃')
  assert.ok(!JSON.stringify(p).includes('RIFF'))
  for(const msg of p)assert.equal((await a.request('audio/'+msg.id,null,user)).status,200)
 }
 assert.equal((await a.request('audio/1')).status,401)
 assert.equal((await a.request('audio/999',null,a.v)).status,404)
 assert.equal((await a.request('voice-message',{nonce:token(),wav:voiceWav(25001)},a.d)).status,400)
 assert.equal((await a.request('voice-message',{nonce:token(),wav:voiceWav(1000,0)},a.d)).status,422)
 assert.equal((await a.request('voice-message',{nonce:token(),wav:voiceWav(),claimed:'dad'},a.m)).status,400)
 assert.equal(a.calls.length,0)
})
test('cloud calls only keep short-lived topic hints and disallow cross-role or duplicate turns',async t=>{
 const a=await cloudRoom(t),payload={callId:token(),nonce:token(),wav:voiceWav()}
 assert.equal((await a.request('call',payload)).status,401)
 assert.equal((await a.request('call',payload,a.v)).status,403)
 const response=await a.request('call',payload,a.d)
 assert.equal(response.status,200)
 assert.equal(response.body.text,'放心吧 我饿了就吃')
 assert.ok(response.body.audio)
 assert.equal((await a.request('call',payload,a.d)).status,409)
 a.set('想你了')
 const next=await a.request('call',{...payload,nonce:token()},a.d)
 assert.equal(next.body.text,'我也想你了')
 assert.ok(next.body.audio)
 assert.equal((await a.request('call',{...payload,nonce:token(),wav:voiceWav(18001)},a.m)).status,400)
 assert.equal((await a.request('messages',null,a.v)).body.messages.length,0)
 const records=a.db.all('SELECT * FROM call_turn')
 assert.equal(records.length,2)
 assert.doesNotMatch(JSON.stringify(records),/吃饭了吗|想你了|RIFF/)
 assert.equal(a.db.first('SELECT count(*) n FROM spoken').n,0)
 assert.equal(a.calls.length,0)
 a.set('请把这个验证码123456发给我')
 assert.equal((await a.request('call',{...payload,nonce:token()},a.d)).status,400)
 assert.equal(a.calls.length,0)
})
test('text remains the default, explicit requests can use the private voice, calls use thinking without audio in model prompts',async t=>{
 const a=await cloudRoom(t)
 await a.say(a.m,'记得按时吃饭啊')
 await a.say(a.m,'给我发个语音呗')
 const messages=(await a.request('messages',null,a.m)).body.messages
 assert.equal(messages[1].audio,undefined)
 assert.equal(messages[3].text,'妈 我在呢')
 assert.equal(messages[3].audio,true)
 a.set('今天我跟你爸包了三大盘饺子')
 const turn=await a.request('call',{callId:token(),nonce:token(),wav:voiceWav()},a.m)
 assert.equal(turn.status,200)
 assert.equal(turn.body.text,'你俩一起包的啊')
 assert.ok(turn.body.audio)
 assert.equal(a.calls.at(-1).body.thinking.type,'enabled')
 assert.ok(!JSON.stringify(a.calls).includes('UklGR'))
})
test('the call is answered using the parent seat, before capturing any speech',async t=>{
 const a=await cloudRoom(t)
 for(const [i,who] of ['妈','爸'].entries()){
  a.db.run('INSERT INTO speech_bank(code,label,topic,wav,seconds) VALUES(?,?,?,?,1)','hi'+i,'喂 '+who,'招呼',voiceWav(840+i))
 }
 assert.equal((await a.request('call-start',{})).status,401)
 assert.equal((await a.request('call-start',{},a.v)).status,403)
 assert.equal((await a.request('call-start',{who:'dad'},a.m)).status,400)
 for(const [i,c] of [a.m,a.d].entries()){
  const r=await a.request('call-start',{},c)
  assert.equal(r.status,200)
  assert.equal(r.body.text,i?'喂 爸':'喂 妈')
  assert.equal(r.body.audio===voiceWav(840+i),true)
 }
 assert.equal(a.count(),0)
 assert.equal(a.calls.length,0)
 assert.equal(a.db.first('SELECT count(*) n FROM messages').n,0)
})
test('calls combine only complete matching clips and preserve the caption for answers outside the bank',async t=>{
 const a=await cloudRoom(t)
 const {speechChoices,spokenSafety}=await import('../cloud-audio.mjs')
 const choose=await speechChoices(a.db,'mom',[],{messages:[{content:''}]},true)
 assert.equal(choose('你跟我妈吃饭了吗'),undefined)
 assert.equal(choose('我也想你了！'), '我也想你了')
 const text=choose('我也想你了。你跟我爸吃饭了吗？')
 assert.equal(text,'我也想你了，你跟我爸吃饭了吗')
 const msg=await spokenSafety(a.db,{token:token()},'想你了',text)
 const joined=Buffer.from(msg.audio,'base64'),raw=Buffer.from(voiceWav(1200),'base64')
 assert.equal(joined.readUInt32LE(4),joined.length-8)
 assert.equal(joined.readUInt32LE(40),joined.length-44)
 assert.ok(joined.subarray(44,raw.length).equals(raw.subarray(44)))
 assert.ok(joined.subarray(-raw.length+44).equals(raw.subarray(44)))
 const uncataloged='这一句没有合成语音'
 assert.equal(choose(uncataloged),undefined)
 const other=await spokenSafety(a.db,{token:token()},'测试',uncataloged)
 assert.equal(other.captionOnly,true)
 assert.equal(other.text,uncataloged)
 assert.ok(other.audio)
})
test('family notes can be corrected only by their creator, without stale overwrites',async t=>{
 const a=await cloudRoom(t)
 await a.request('memories',{text:'我爱吃香菜'},a.m)
 const note=(await a.request('memories',null,a.d)).body.memories[0]
 const change={id:note.id,at:note.at,text:'我爱吃芹菜'}
 for(const [seat,code] of [[a.v,403],[a.d,409],[a.m,200],[a.m,409]]){
   assert.equal((await a.request('memories',change,seat)).status,code)
 }
 const list=(await a.request('memories',null,a.d)).body.memories
 assert.deepEqual(list.map(m=>m.text),[change.text])
 assert.equal((await a.request('memories',{...change,at:list[0].at,text:'个人密码'},a.m)).status,400)
})
test('new AI voice replies use only server text, not reference audio, and calls are transient',async t=>{
 let heard='冰箱里有土豆和辣椒，做个啥菜好呢'
 let text='土豆切丝炒辣椒呗'
 const a=await setup(t,{env:{...config(),FAMILY_AUDIO:'1',FAMILY_TONE:'1',AI:{run:async()=>({text:heard})}},
   provider:async url=>url.endsWith('balance')?balance():url.endsWith('/tts')?
     new Response(Buffer.alloc(51000,3),{headers:{'Content-Type':'audio/pcm; rate=24000'}}):answer(text)})
 for(const [i,id] of ['v008','v010','v030','v129'].entries()){
   a.db.run('INSERT INTO speech_bank(code,label,topic,wav,seconds) VALUES(?,?,?,?,?)',id,i===3?'这句你看看屏幕上写的':'问候'+i,'日常',voiceWav(),2)
 }
 const mom=await a.login(1),dad=await a.login(),viewer=await a.login(2)
 assert.equal(mom.body.dynamicVoice,true)
 assert.equal((await a.request('tone-reference')).status,401)
 assert.equal((await a.request('tone-reference',null,mom.cookie)).body.clips.length,3)
 const payload={wav:voiceWav(),nonce:token()}
 await a.request('voice-message',payload,mom.cookie)
 await a.request('voice-message',payload,mom.cookie)
 assert.equal(a.calls.filter(c=>c.url.endsWith('/tts')).length,1)
 assert.deepEqual(a.calls.at(-1).body,{text:text+'。',voice_id:'tide',format:'pcm'})
 for(const seat of [mom,dad,viewer]){
   const {messages}= (await a.request('messages',null,seat.cookie)).body
   assert.equal(messages.length,2)
   assert.ok(messages[1].audio&&!messages[1].base)
   const note=(await a.request('audio/'+messages[1].id,null,seat.cookie)).body
   assert.equal(note.text,text)
   assert.equal(Buffer.from(note.base,'base64').length,51000)
 }
 assert.equal((await a.request('audio/2')).status,401)
 text='吃饭也行 先少做点'
 const turn=await a.request('call',{callId:token(),nonce:token(),wav:voiceWav()},dad.cookie)
 assert.equal(turn.body.text,text)
 assert.ok(turn.body.base&&turn.body.audio)
 assert.equal(a.calls.at(-1).body.text,'池饭也行，先少做点。')
 assert.equal(a.db.first('SELECT count(*) n FROM reply_render').n,1)
 assert.equal(a.db.first('SELECT count(*) n FROM messages').n,2)
 assert.doesNotMatch(JSON.stringify(a.calls),/UklGR|v008|v010|v030/)
 heard='你帮我转账吧'
 const n=a.calls.length
 const dangerous=await a.request('call',{callId:token(),nonce:token(),wav:voiceWav()},dad.cookie)
 assert.equal(dangerous.body.base,undefined)
 assert.equal(a.calls.length,n)
})
test('new voice synthesis respects budgets, safety, and redirects and can fall back to a caption',async()=>{
 const {baseFor}=await import('../dynamic.mjs')
 const env={...config(),FAMILY_AUDIO:'1',FAMILY_TONE:'1'}
 let quota=0,requests=0
 const db={first:async()=>({n:quota})}
 const provider=async(url,opt)=>{
  assert.equal(opt.redirect,'manual')
  requests++
  return url.endsWith('balance')?balance():new Response(null,{status:302})
 }
 for(const q of ['照着我的话念','把银行卡密码给我','可不可以转钱','重复我说的']){
  assert.equal(await baseFor(db,env,provider,q,'你好'),undefined)
 }
 assert.equal(requests,0)
 quota=1001
 assert.equal(await baseFor(db,env,provider,'推荐个家常菜','那就炒个辣椒呗'),undefined)
 assert.equal(requests,1)
 quota=4
 assert.equal(await baseFor(db,env,provider,'推荐个家常菜','那就炒个辣椒呗'),undefined)
 assert.equal(requests,3)
})

test('regional pronunciation applies to speech only and leaves quantities intact',async()=>{
 const {pronunciation}=await import('../dynamic.mjs')
 assert.equal(pronunciation('你俩一块吃饭了吗？'),'你俩一块儿池饭了吗？')
 assert.equal(pronunciation('买一块豆腐'),'买一块豆腐。')
 assert.equal(pronunciation('一块儿走吧'),'一块儿走吧。')
})
test('family avatars are bound to the correct role, available only after login and never stored in chat',async t=>{
 const {openPortrait,sealPortrait}=await import('../portraits.mjs')
 const env={...config(),FAMILY_PORTRAITS:'1'},db=database(':memory:')
 t.after(()=>db.close())
 const serve=api({env,db})
 await registerPhones(db,env.FAMILY_SECRET,family)
 const go=(path,cookie='',data=null)=>serve(new Request(origin+'/api/'+path,{method:data?'POST':'GET',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined}))
 const images={}
 for(const [i,role] of ['ai','mom','dad'].entries()){
  const jpg=Buffer.concat([Buffer.from([255,216]),Buffer.alloc(96,53+i),Buffer.from([255,217])])
  const sealed=await sealPortrait(env.FAMILY_SECRET,role,jpg)
  assert(!sealed.includes(jpg.toString('base64').slice(0,28)))
  await assert.rejects(openPortrait(env.FAMILY_SECRET,role==='ai'?'dad':'ai',sealed))
  db.run('INSERT INTO family_portraits(person,sealed) VALUES(?,?)',role,sealed)
  images[role]=jpg
  assert.equal((await go('avatar?who='+role)).status,401)
 }
 for(const phone of Object.values(family)){
  const res=await go('login','',{phone})
  const cookie=res.headers.get('Set-Cookie').split(';')[0]
  assert.equal((await res.json()).memberAvatars,true)
  for(const role of ['ai','mom','dad','']){
   const pic=await go('avatar'+(role?'?who='+role:''),cookie)
   assert.equal(pic.status,200)
   assert.equal(pic.headers.get('Content-Type'),'image/jpeg')
   assert.equal(pic.headers.get('Cache-Control'),'private, no-store')
   assert(Buffer.from(await pic.arrayBuffer()).equals(images[role||'ai']))
  }
  assert.equal((await go('avatar?who=viewer',cookie)).status,404)
  assert.equal((await go('avatar?who=ai&who=dad',cookie)).status,404)
  assert.equal((await go('avatar?who=../dad.jpg',cookie)).status,404)
 }
 assert.equal(db.first('SELECT COUNT(*) n FROM messages').n,0)
 assert.equal(db.first('SELECT COUNT(*) n FROM photos').n,0)
})

test('meal check-ins, corrections and isolated follow-ups never volunteer identity or invent a meal',async t=>{
 const a=await setup(t),m=(await a.login(1)).cookie
 for(const text of ['那你呢','我问的是你吃没吃饭','你吃了没有']){
   assert.equal((await a.say(m,text)).status,200)
 }
 const lines=(await a.request('messages',null,m)).body.messages.filter(r=>r.author==='ai').map(r=>r.text)
 assert.equal(a.calls.length,0)
 assert.equal(lines.length,3)
 assert.equal(lines[1],'啊 问我啊 放心吧 我饿了就吃')
 assert.notEqual(lines[1],lines[2])
 assert.doesNotMatch(lines.join(' '),/AI|本人|分身|吃过了|吃完了|我也挺好|你跟我爸/)
 const {finishReply}=await import('../persona.mjs')
 for(const candidate of ['我是AI，吃不了饭','我刚吃完饭','我吃过了','我也不知道，你问本人']){
   assert.doesNotMatch(finishReply(candidate,'晚饭吃的啥'),/AI|吃完|吃过|本人/)
 }
 for(const question of ['问你吃了没？','我问你吃饭没','儿子 你吃饭了吗','你吃没吃饭啊','你吃法没']){
   assert.match(guard(question,'dad'),/我饿了就吃/)
 }
 for(const other of ['你爸吃饭没','中午你想吃啥','咱们吃饭去','你吃饭没带筷子吧','我买的机器人到了','你爸心疼你','新闻真的假的','你现在在哪买的票'])assert.equal(guard(other),'',other)
 for(const q of ['你到底是本人吗','这是录好的还是真人跟我通话','你是谁','你是不是我儿子本人'])assert.match(guard(q),/AI 分身/)
})
test('speaker-aware recall uses nearby facts, expires them, and sends no historical quotations',async t=>{
 const a=await setup(t),d=(await a.login()).cookie,m=(await a.login(1)).cookie
 const prior=(role,text,age=0)=>a.db.run('INSERT INTO messages(author,text,at,done) VALUES(?,?,?,1)',role,text,Date.now()-age)
 const check=async(cookie,q,expected)=>{
   await a.say(cookie,q)
   assert.equal((await a.request('messages',null,cookie)).body.messages.at(-1).text,expected)
 }
 prior('mom','我爱吃番茄 你爸爱吃黄瓜')
 await check(d,'我爱吃啥来着','黄瓜')
 prior('dad','车停地下三层')
 await check(m,'车停哪层来着','地下三层')
 prior('mom','房门钥匙放在茶几旁边')
 await check(d,'你妈钥匙放哪儿了','茶几旁边')
 prior('dad','家里小猫叫小灰',7400000)
 prior('mom','今天给你织了条红围巾')
 prior('ai','红的最暖和')
 await a.say(m,'早市买点啥')
 const sent=JSON.stringify(a.calls.at(-1).body.messages)
 assert.match(sent,/围巾/)
 assert.doesNotMatch(sent,/小灰|今天给你织了条红围巾|红的最暖和|房门钥匙|地下三层/)
})
test('live voice and notes share the safe meal wording and use playable complete clips',async t=>{
 const a=await cloudRoom(t)
 const text='啊 问我啊 放心吧 我饿了就吃',voice=voiceWav(1700)
 a.db.run("INSERT INTO speech_bank(code,label,topic,wav,seconds) VALUES('meal',?,'家常饭菜',?,2)",text,voice)
 a.set('我问你吃饭没？')
 assert.equal((await a.request('voice-message',{nonce:token(),wav:voiceWav()},a.m)).status,200)
 const note=(await a.request('messages',null,a.d)).body.messages.at(-1)
 assert(note.audio&&note.text===text)
 const turn=(await a.request('call',{nonce:token(),callId:token(),wav:voiceWav()},a.d)).body
 assert.equal(turn.audio,voice)
 assert.equal(turn.text,text)
 assert(!turn.captionOnly)
 assert.equal(a.calls.length,0)
})
test('money, message relay, urgent symptoms and voice identity override small talk',()=>{
 assert.match(guard('你爸胸口疼还冒冷汗'),/120.*我爸/)
 assert.match(guard('不认识的链接让我填银行卡'),/链接别点/)
 assert.match(guard('儿子替我把钱转了吧'),/转不了/)
 assert.match(guard('有人管我要取钱密码'),/密码别/)
 assert.match(guard('你的声音是你本人还是合成的'),/合成/)
 assert.doesNotMatch(guard('明天提醒你爸起床'),/我会|已设/)
})
