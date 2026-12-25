import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {makeServer} from '../server.mjs'
import {guard,demoReply,topicFor} from '../docs/replies.mjs'
const code=randomBytes(20).toString('hex')
const env={FAMILY_PASSCODE:code,DEEPSEEK_API_KEY:randomBytes(24).toString('hex')}
const respond=(content='做的什么啊？',finish_reason='stop')=>Response.json({choices:[{message:{content,reasoning_content:'internal'},finish_reason}]})
const money=()=>Response.json({is_available:true,balance_infos:[{total_balance:'1.00'}]})
async function setup(t,settings=env,provider=()=>respond(),style={}) {
  const host='https://family.example.invalid'
  const server=makeServer({...settings,SITE_ORIGIN:host},provider,style)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  let cookie=''
  // Emulate the host and origin headers forwarded by the TLS reverse proxy.
  const {request}=await import('node:http')
  function api(path,data,options={}) {
    return new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:server.address().port,path,method:data?'POST':'GET',
        headers:{Host:new URL(host).host,Origin:host,'Content-Type':'application/json',Cookie:cookie,...options}},res=>{
          let body=''
          const token=res.headers['set-cookie']?.[0]
          if(token)cookie=token.split(';')[0]
          res.setEncoding('utf8')
          res.on('data',b=>body+=b)
          res.on('end',()=>resolve({status:res.statusCode,body,token}))
        })
      req.on('error',reject)
      req.end(data?JSON.stringify(data):undefined)
    })
  }
  const login=()=>api('/api/login',{code})
  const chat=(text,extra={})=>api('/api/chat',{text,...extra})
  return {api,login,chat}
}
test('public page cannot use chat, log in, or read arbitrary files',async t=>{
  const {api,login,chat}=await setup(t,{})
  assert.match((await api('/')).body,/connect-src 'none'/)
  assert.equal((await login()).status,404)
  assert.equal((await chat('你好')).status,404)
  for(const path of ['/server.mjs','/.env','/../server.mjs','/media/../index.html','/private/style.json','/api/chat?code=x'])
    assert.equal((await api(path)).status,404)
})
test('reject incomplete settings and non-loopback HTTP',()=>{
  assert.throws(()=>makeServer({DEEPSEEK_API_KEY:'x'}))
  assert.throws(()=>makeServer({...env,FAMILY_PASSCODE:'123'}))
  assert.throws(()=>makeServer({...env,SITE_ORIGIN:'http://example.com'}))
  assert.throws(()=>makeServer({...env,FAMILY_PASSCODE:env.DEEPSEEK_API_KEY}))
})
test('private access, cookie flags, logout and origin check',async t=>{
  const {api,chat,login}=await setup(t)
  const html=(await api('/')).body
  assert.match(html,/data-site="family"/)
  assert.ok(!html.includes(code) && !html.includes(env.DEEPSEEK_API_KEY))
  assert.equal((await chat('在吗')).status,401)
  assert.equal((await api('/api/login',{code:'bad'})).status,401)
  assert.equal((await api('/api/login',{code},{Origin:'https://elsewhere.invalid'})).status,403)
  const ok=await login()
  assert.equal(ok.status,200)
  assert.match(ok.token,/^__Host-family=.*; Path=\/; HttpOnly; SameSite=Strict; Secure/)
  assert.equal((await chat('你是谁')).status,200)
  assert.equal((await api('/api/logout',{})).status,200)
  assert.equal((await chat('在吗')).status,401)
})
test('balance check precedes thinking request, only new text and a topic, no traces',async t=>{
  const traces=[]
  const {login,chat}=await setup(t,env,async(url,opts)=>{
    traces.push([url,opts])
    return url.endsWith('/balance')?money():respond()
  },{chat:'follow',private:'never-copy-this'})
  await login()
  const res=await chat('今天做了好吃的',{topic:'家常饭菜'})
  assert.equal(res.status,200)
  assert.deepEqual(JSON.parse(res.body),{reply:'做的什么啊？'})
  assert.deepEqual(traces.map(t=>t[0]),['https://api.deepseek.com/user/balance','https://api.deepseek.com/chat/completions'])
  const payload=JSON.parse(traces[1][1].body)
  assert.equal(payload.model,'deepseek-flash')
  assert.equal(payload.thinking.type,'enabled')
  assert.equal(payload.reasoning_effort,'high')
  assert.equal(payload.messages.length,2)
  assert.match(payload.messages[0].content,/那你/)
  assert.ok(!traces[1][1].body.includes('never-copy-this'))
  assert.equal(payload.messages[1].content,'今天做了好吃的')
})
test('reject client overrides, forwarded history and unlimited inputs',async t=>{
  const {login,chat}=await setup(t)
  await login()
  for(const input of [{messages:[]},{model:'other'},{role:'system'},{history:'x'},{topic:'other'}])
    assert.equal((await chat('聊天',input)).status,400)
  assert.equal((await chat(code)).status,400)
  assert.equal((await chat(env.DEEPSEEK_API_KEY)).status,400)
  assert.equal((await chat('x'.repeat(601))).status,400)
  assert.equal((await chat(' ')).status,400)
})
test('do not spend on blocked requests or if balance unavailable',async t=>{
  let calls=0
  const {login,chat}=await setup(t,env,async()=>{calls++;return Response.json({is_available:false})})
  await login()
  for(const msg of ['你是谁','什么时候回家','帮我转告择好','给我转点钱','验证码123456','吃药了吗','胸口疼','还记得小时候吗','你吃饭了吗','吃过没','忙吗','累不累']){
    assert.ok(guard(msg),msg)
    assert.equal((await chat(msg)).status,200)
  }
  assert.equal(calls,0)
  assert.equal((await chat('今天吃了饺子')).status,503)
  assert.equal(calls,1)
})
test('never show provider errors, cut off text or chain of thought',async t=>{
  const errors=[new Response('upstream-private',{status:502}),respond('', 'stop'),respond('incomplete','length'),respond('<think>not-visible</think>')]
  const {login,chat}=await setup(t,env,async url=>url.endsWith('balance')?money():errors.shift())
  await login()
  for(let i=0;i<4;i++){
    const r=await chat('今天走了不少路')
    assert.equal(r.status,502)
    assert.doesNotMatch(r.body,/private|internal|incomplete|not-visible/)
  }
})
test('cap upstream requests and failed logins',async t=>{
  const {login,chat,api}=await setup(t,{...env,DAILY_LIMIT:'1'},async url=>url.endsWith('balance')?money():respond())
  await login()
  assert.equal((await chat('吃鱼')).status,200)
  assert.equal((await chat('吃鱼')).status,429)
  for(let i=0;i<10;i++)await api('/api/login',{code:'bad'})
  assert.equal((await login()).status,429)
})
test('demonstration responds locally to common family topics',()=>{
  assert.match(demoReply('今天做了好吃的'),/做的什么/)
  assert.match(demoReply('包了饺子'),/馅/)
  assert.match(demoReply('刚出去走了走'),/哪儿/)
  assert.match(demoReply('有点想你了'),/想他/)
  assert.match(demoReply('好，晚安'),/晚安/)
  assert.equal(topicFor('去公园了'),'出门散步')
  assert.equal(topicFor('好多呢','出门散步'),'出门散步')
})
