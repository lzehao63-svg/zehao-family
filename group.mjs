import {isPortrait,openPortrait} from './portraits.mjs'
import {enabled as hasTone,baseFor,reference,renderFields,attachRender,readRender} from './dynamic.mjs'
import {validateWav,recordMessage,recognize,beginCallTurn,quickVoice,speechChoices,attachReply,spokenSafety,playback,audioFields} from './cloud-audio.mjs'
import {noteKind,wantsVoice} from './notes.mjs'
import {bodyLimit,savePhoto,getPhoto,deletePhoto,present} from './media.mjs'
import {createHash,createHmac,randomBytes} from 'node:crypto'
import {completion,finishReply,direct,related,confidential,memorySafe,memoryText,writesMemory} from './persona.mjs'
const safe=(status,message)=>Object.assign(new Error(message),{status,publicMessage:message})
const day=86400000, hash=s=>createHash('sha256').update(s).digest('hex')
const authError=()=>safe(401,'暂时无法登录。请检查手机号，或先在原设备退出。')
const locked=()=>safe(401,'请重新登录')
const seats=['dad','mom','viewer']
const phoneFormat=/^1[3-9]\d{9}$/
function identity(secret,phone) {
 return createHmac('sha256',secret).update('family:phone:v1:'+phone).digest('hex')
}

// Reuse the existing slots. A zero deadline distinguishes a phone lookup
// from a legacy one-use challenge. No phone number is written to the database.
export function phoneRecords(secret,phones){
 if(typeof secret!=='string'||secret.length<32||seats.some(who=>typeof phones?.[who]!=='string'||!phoneFormat.test(phones[who]))||new Set(seats.map(w=>phones[w])).size!==3)throw Error('请登记三个不同的家庭手机号')
 return seats.map(who=>({who,lookup:identity(secret,phones[who])}))
}
export function registrationStatements(secret,phones){
 return phoneRecords(secret,phones).map(({who,lookup})=>{
   const [table,column,id]=who==='viewer'?['family_viewer','slot',1]:['members','who',who]
   const changed='until_ms=0 AND challenge IS NOT NULL AND challenge<>excluded.challenge'
   return {sql:`INSERT INTO ${table}(${column},challenge,until_ms) VALUES(?,?,0)
    ON CONFLICT(${column}) DO UPDATE SET
    session=CASE WHEN ${changed} THEN NULL ELSE session END,
    expires=CASE WHEN ${changed} THEN NULL ELSE expires END,
    challenge=excluded.challenge,until_ms=0
    WHERE challenge IS NOT excluded.challenge OR until_ms<>0`,params:[id,lookup]}
 })
}
export async function registerPhones(db,secret,phones){
 const statements=registrationStatements(secret,phones)
 if(db.batch)return db.batch(statements)
 for(const {sql,params} of statements)await db.run(sql,...params)
}
export async function releaseDevice(db,who){
 if(!seats.includes(who))throw Error('请选择家庭成员')
 if(who==='viewer')return db.run('UPDATE family_viewer SET session=NULL,expires=NULL WHERE slot=1')
 return db.run('UPDATE members SET session=NULL,expires=NULL WHERE who=?',who)
}
export const headers={
 'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
 'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
 'Permissions-Policy':'camera=(), geolocation=(), microphone=(self)','Cross-Origin-Resource-Policy':'same-origin',
 'X-Frame-Options':'DENY','X-Robots-Tag':'noindex, noarchive'
}
const json=(o,status=200,cookie)=>new Response(JSON.stringify(o),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8',...(cookie?{'Set-Cookie':cookie}:{})}})
async function read(req) {
 const cap=bodyLimit(new URL(req.url).pathname)
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))throw safe(415,'请求格式不正确')
 if(!req.body || Number(req.headers.get('content-length'))>cap)throw safe(413,'消息太长，请分开发')
 const stream=req.body.getReader(), decoder=new TextDecoder()
 let size=0,str=''
 while(true){
  const {value,done}=await stream.read()
  if(done)break
  size+=value.length
  if(size>cap){await stream.cancel();throw safe(413,'消息太长，请分开发')}
  str+=decoder.decode(value,{stream:true})
 }
 try {
  const obj=JSON.parse(str+decoder.decode())
  if(obj && typeof obj==='object' && !Array.isArray(obj))return obj
 }catch{}
 throw safe(400,'消息格式不对')
}
async function limit(db,kind,period,max,now=Date.now()){
 const row=await db.first('INSERT INTO limits(kind,bucket,n) VALUES(?,?,1) ON CONFLICT(kind) DO UPDATE SET bucket=excluded.bucket,n=CASE WHEN limits.bucket=excluded.bucket THEN limits.n+1 ELSE 1 END RETURNING n',kind,Math.floor(now/period))
 if(row.n>max)throw safe(429,kind==='daily'?'今天的 AI 回复额度用完了，明天再试吧':'操作有点频繁，请稍后再试')
}
export async function generate(key,provider,payload,timeoutMs=45000) {
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),timeoutMs)
 const call=async (route,body)=>{
  // Our Workers compatibility date only supports manual/follow. Never forward
  // credentials to a redirect destination. All non-2xx responses fail below.
  let res
  try{
   res=await provider('https://api.deepseek.com/'+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    redirect:'manual',signal:abort.signal,body:body?JSON.stringify(body):undefined})
  }catch(e){
   if(abort.signal.aborted||e?.name==='AbortError')throw safe(504,'分身回复超时了')
   throw safe(502,'暂时连不上分身')
  }
  if(res.status===401||res.status===403)throw safe(503,'分身连接失败，请让择好检查服务授权')
  if(res.status===402)throw safe(503,'家用服务余额不足')
  if(res.status===429)throw safe(429,'服务有点忙，稍后再试')
  if(!res.ok)throw safe(502,'模型服务暂时不可用')
  try{return await res.json()}catch{
   if(abort.signal.aborted)throw safe(504,'分身回复超时了')
   throw safe(502,'暂时没收到完整回复')
  }
 }
 try{
  const balance=await call('user/balance')
  if(balance?.is_available!==true||!Array.isArray(balance.balance_infos)||!balance.balance_infos.some(b=>Number(b?.total_balance)>0))throw safe(503,'未确认可用余额，已暂停 AI 回复')
  const out=await call('chat/completions',payload)
  const choice=out?.choices?.[0],content=choice?.message?.content
  const reply=typeof content==='string'?content.trim():''
  if(!reply || reply.length>680 || choice.finish_reason!=='stop' || /<\/?think|reasoning_content/i.test(reply))throw safe(502,'暂时没收到完整回复')
  return finishReply(reply,payload.messages.at(-1).content)
 }finally{clearTimeout(timer)}
}
const memoryList=db=>db.all('SELECT id,author,text,at FROM memories ORDER BY id DESC LIMIT 200')
async function remember(db,who,text){
 if(!text||text.length>120 || !memorySafe(text))throw safe(400,'请只记普通家事，最多 120 字，不要包含隐私或密码')
 const same=await db.first('SELECT id FROM memories WHERE author=? AND text=?',who,text)
 if(same)return
 const r=await db.first('INSERT OR IGNORE INTO memories(author,text,at) SELECT ?,?,? WHERE (SELECT count(*) FROM memories)<200 RETURNING id',who,text,Date.now())
 if(!r)throw safe(409,'记忆已满或已存在，请查看群记忆')
}
async function respond(db,env,who,t,provider,{spoken=false,context=[],id}={}){
 if(wantsVoice(t))return (who==='mom'?'妈':'爸')+' 我在呢'
 if(writesMemory(t)){
   if(!id)return '这句发群里让我记一下呗'
   await remember(db,who,memoryText(t))
   return '知道'
 }
 const hits=related(t,who,await memoryList(db))
 const recent=id?await db.all("SELECT author,text FROM messages WHERE id<? AND text!='' AND at>? ORDER BY id DESC LIMIT 5",id,Date.now()-7200000):[]
 const fixed=(spoken&&quickVoice(t,who))||direct(t,who,hits,env.corrected,recent,context)
 if(fixed)return fixed
 if(!env.DEEPSEEK_API_KEY)throw safe(503,'分身暂时没连上')
 await limit(db,'daily',day,Number(env.DAILY_LIMIT||80),Date.now()+8*3600000)
 const payload=completion(t,who,recent,hits)
 const choices=spoken?await speechChoices(db,who,context,payload,!id,hasTone(env)):null
 const reply=await generate(env.DEEPSEEK_API_KEY,provider,payload,spoken?25000:45000)
 return choices?.(reply)||reply
}
async function chat(db,env,who,data,provider,voice,cloud=false) {
 if(typeof data.text!=='string'||!data.text.trim()||data.text.length>600||typeof data.nonce!=='string'||!/^[a-zA-Z0-9-]{16,64}$/.test(data.nonce)||Object.keys(data).some(k=>!['text','nonce'].includes(k)))throw safe(400,'消息格式无效或超过 600 字')
 const t=data.text.trim(),now=Date.now()
 if(confidential(t)||(env.DEEPSEEK_API_KEY&&t.includes(env.DEEPSEEK_API_KEY))||t.includes(env.FAMILY_SECRET))throw safe(400,'请不要把手机号、密码或密钥发进群')
 if(writesMemory(t)&&(!memoryText(t)||memoryText(t).length>120||!memorySafe(memoryText(t))))throw safe(400,'请只记普通家事，最多 120 字，不要包含隐私或密码')
 const existing=await db.first('SELECT id,text,done FROM messages WHERE author=? AND nonce=?',who,data.nonce)
 if(existing && existing.text!==t)throw safe(409,'这条消息已变更，请重新发送')
 if(existing?.done)return json({ok:true})
 await limit(db,'chat-'+who,60000,14)
 const slot=await db.first('INSERT INTO messages(author,text,at,nonce,lease) VALUES(?,?,?,?,?) ON CONFLICT(author,nonce) DO UPDATE SET lease=excluded.lease WHERE messages.done=0 AND messages.lease<? AND messages.text=excluded.text RETURNING id,lease',who,t,now,data.nonce,now+52000,now)
 if(!slot)return json({ok:true})
 try{
  let answer=''
  if(!env.DEEPSEEK_API_KEY){
    // A private family room can function before the owner adds a fresh model key.
    // Never fabricate AI messages or send private text to a public demo.
    if(writesMemory(t))await remember(db,who,memoryText(t))
    await db.run('UPDATE messages SET done=1,lease=0 WHERE id=? AND lease=?',slot.id,slot.lease)
    return json({ok:true})
  }
  const asked=cloud&&hasTone(env)&&/(?:用语音|语音回答|语音回我|回个语音|发语音告诉我)/.test(t)
  const spoken=asked||cloud&&!!await db.first('SELECT 1 AS recorded FROM spoken WHERE author=? AND nonce=?',who,data.nonce)
  answer=await respond(db,env,who,t,provider,{id:slot.id,spoken})
  if(!answer)throw safe(502,'未获得完整回复')
  const kind=cloud?(spoken||wantsVoice(t)?'requested':await noteKind(t,answer,{speak:true,status:async()=>({tts:true})}))
    :db.storeReply?await noteKind(t,answer,voice):''
  const insert="INSERT OR IGNORE INTO messages(author,text,at,reply_to,done) SELECT 'ai',?,?,id,1 FROM messages WHERE id=? AND lease=?"
  const params=[answer,Date.now(),slot.id,slot.lease]
  if(!cloud&&kind)db.storeReply(insert,params,kind)
  else if(cloud&&kind){
   const base=kind==='requested'&&hasTone(env)&&!await db.first('SELECT code FROM speech_bank WHERE label=?',answer)
     ?await baseFor(db,env,provider,t,answer):null
   await db.batch([{sql:insert,params},attachReply(slot.id,answer,kind),...(base?[attachRender(slot.id,answer,base)]:[]),
    {sql:'UPDATE messages SET done=1,lease=0 WHERE id=? AND lease=?',params:[slot.id,slot.lease]}])
   return json({ok:true})
  }else await db.run(insert,...params)
  await db.run('UPDATE messages SET done=1,lease=0 WHERE id=? AND lease=?',slot.id,slot.lease)
  return json({ok:true})
 }catch(e){
  await db.run('UPDATE messages SET lease=0 WHERE id=? AND lease=?',slot.id,slot.lease)
  throw safe(e.publicMessage?e.status:502,'消息已发出，'+(e.publicMessage||'分身暂时没回上'))
 }
}
export function api({db,env,avatar,provider=fetch,voice,localPortrait}){
 if((!env.DEEPSEEK_API_KEY&&env.ALLOW_CHAT_ONLY!=='1')||typeof env.FAMILY_SECRET!=='string'||env.FAMILY_SECRET.length<32||!Number.isSafeInteger(Number(env.DAILY_LIMIT||80))||Number(env.DAILY_LIMIT||80)<1||Number(env.DAILY_LIMIT||80)>500)throw Error('家庭服务未完成配置')
 const site=new URL(env.SITE_ORIGIN),secure=site.protocol==='https:'
 const cloud=env.FAMILY_AUDIO==='1'&&!!(env.AI?.run||env.ASR_BACKUP==='1')
 const tone=cloud&&hasTone(env)
 const portraits=!!localPortrait||env.FAMILY_PORTRAITS==='1'
 const features={...(cloud?{cloudVoice:true}:{}),...(tone?{dynamicVoice:true}:{}),...(portraits?{memberAvatars:true}:{})}
 if((!secure&&!(site.protocol==='http:'&&site.hostname==='127.0.0.1'))||site.href!==site.origin+'/')throw Error('请配置独立 HTTPS 域名或本机回环地址')
 const name=secure?'__Host-zehao':'zehaoLocal',attrs='; Path=/; HttpOnly; SameSite=Strict'+(secure?'; Secure':'')
 return async req=>{
  try{
   const url=new URL(req.url),path=url.pathname,now=Date.now(),post=req.method==='POST'
   if(url.origin!==site.origin || (post&&req.headers.get('origin')!==site.origin) || req.headers.get('sec-fetch-site')==='cross-site')throw safe(403,'请从家庭网址打开')
   if(!post&&req.method!=='GET')throw safe(405,'请求方法不支持')
   if(path==='/api/login' && post){
    const data=await read(req)
    await limit(db,'phone-login',300000,15)
    if(Object.keys(data).length!==1||typeof data.phone!=='string'||!phoneFormat.test(data.phone))throw authError()
    const lookup=identity(env.FAMILY_SECRET,data.phone)
    const seat=await db.first("SELECT who FROM members WHERE challenge=? AND until_ms=0 UNION ALL SELECT 'viewer' AS who FROM family_viewer WHERE slot=1 AND challenge=? AND until_ms=0",lookup,lookup)
    if(!seat||!seats.includes(seat.who))throw authError()
    const viewing=seat.who==='viewer'
    const token=(viewing?'v.':'')+randomBytes(32).toString('base64url')
    // The claim is atomic: an existing, live session is never displaced.
    const target=viewing?'family_viewer':'members'
    const slot=viewing?'slot=1':'who=?'
    const claimed=await db.first(`UPDATE ${target} SET session=?,expires=? WHERE ${slot}
      AND challenge=? AND until_ms=0 AND (session IS NULL OR expires IS NULL OR expires<=?) RETURNING expires`,
      hash(token),now+30*day,...(viewing?[]:[seat.who]),lookup,now)
    if(!claimed)throw authError()
    return json({me:seat.who,...features,...(!env.DEEPSEEK_API_KEY?{chatOnly:true}:{})},200,name+'='+token+'; Max-Age=2592000'+attrs)
   }
   const token=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)
   if(!token)throw locked()
   const viewing=token.startsWith('v.')
   const person=viewing
     ?await db.first("SELECT 'viewer' AS who FROM family_viewer WHERE slot=1 AND session=? AND expires>?",hash(token),now)
     :await db.first('SELECT who FROM members WHERE session=? AND expires>?',hash(token),now)
   if(!person)throw locked()
   const who=person.who
   if(viewing && !(post ? path==='/api/logout' :
       ['/api/session','/api/messages','/api/avatar'].includes(path)||(tone&&path==='/api/tone-reference')||/^\/api\/image\/\d+$/.test(path)||(cloud&&/^\/api\/audio\/\d+$/.test(path))))
      throw safe(403,'只能查看家庭群消息、语音和照片')
   if(!post){
    if(path==='/api/session')return json({me:who,...features,...(!env.DEEPSEEK_API_KEY?{chatOnly:true}:{})})
    if(path==='/api/voice-status')return json(cloud?{asr:true,tts:true}:await voice?.status?.()||{asr:false,tts:false})
    if(tone&&path==='/api/tone-reference'){
      await limit(db,'tone-ref-'+who,60000,18)
      return json({clips:await reference(db)})
    }
    if(cloud&&/^\/api\/audio\/\d+$/.test(path)){
      const id=Number(path.slice(11))
      const render=tone&&Number.isSafeInteger(id)?await readRender(db,id):null
      return render?json(render):await playback(db,id,headers)
    }
    if(/^\/api\/image\/\d+$/.test(path))return await getPhoto(db,Number(path.slice(11)),headers)
    if(path==='/api/avatar'){
      const role=url.searchParams.get('who')??'ai'
      if(!isPortrait(role)||url.searchParams.size>1)throw safe(404,'头像不存在')
      if(portraits){
        const pic=localPortrait?localPortrait(role):await openPortrait(env.FAMILY_SECRET,role,
          (await db.first('SELECT sealed FROM family_portraits WHERE person=?',role))?.sealed)
        return new Response(pic,{headers:{...headers,'Content-Type':'image/jpeg'}})
      }
      if(role!=='ai')throw safe(404,'还没有设置头像')
      return new Response(await avatar(),{headers:{...headers,'Content-Type':'image/png'}})
    }
    if(path==='/api/memories')return json({memories:await memoryList(db)})
    if(path==='/api/messages'){
     const after=url.searchParams.has('after'),before=url.searchParams.has('before')
     const cursor=Number(url.searchParams.get(after?'after':'before')??0)
     if((before&&after)||!Number.isSafeInteger(cursor)||cursor<0)throw safe(400,'无法读取该段聊天')
     const history=after?'WHERE id>? ORDER BY id ASC':before?'WHERE id<? ORDER BY id DESC':'ORDER BY id DESC'
     const extra=voice&&db.storeReply?', EXISTS (SELECT 1 FROM voice_notes WHERE message_id=messages.id) AS note':''
     // Only return a retry handle to the original author, never to observers.
     // Reopening or paging through the chat must not trigger a model request.
     const recovery=!viewing&&!after
     const retry=recovery?`, CASE WHEN author=? AND done=0 AND lease<? AND text<>''
      AND NOT EXISTS (SELECT 1 FROM messages a WHERE a.reply_to=messages.id)
      THEN nonce END AS retryNonce`:''
     const rows=await db.all('SELECT id,text,at,author'+extra+(cloud?audioFields:'')+(tone?renderFields:'')+retry+' FROM messages '+history+' LIMIT 41',...(recovery?[who,now]:[]),...(after||before?[cursor]:[]))
     const messages=rows.slice(0,40)
     if(cloud)for(const m of messages){
      if(m.generated)m.seconds=m.generated
      delete m.generated
      if(m.seconds)m.audio=true
      else delete m.seconds
     }
     if(recovery)for(const m of messages)if(!m.retryNonce)delete m.retryNonce
     if(extra){
      let available=false
      if(messages.some(m=>m.note))try{available=(await voice.status()).tts===true}catch{}
      for(const m of messages){
       if(available&&m.note&&m.author==='ai')m.voice=true
       delete m.note
      }
     }
     const pending=!!await db.first('SELECT 1 AS active FROM messages WHERE lease>? LIMIT 1',now)
     return json({chatOnly:!env.DEEPSEEK_API_KEY,messages:after?messages:messages.reverse(),hasMore:rows.length>40,pending,removedImages:await present(db,messages)})
    }
   }else{
    const data=await read(req)
    if(path==='/api/logout'){
     await db.run(viewing?'UPDATE family_viewer SET session=NULL,expires=NULL WHERE session=?':'UPDATE members SET session=NULL,expires=NULL WHERE session=?',hash(token))
     return json({ok:true},200,name+'=; Max-Age=0'+attrs)
    }
    if(path==='/api/image'){
     await limit(db,'photo-'+who,60000,12)
     await savePhoto(db,who,data)
     return json({ok:true})
    }
    if(path==='/api/remove-image'){
     await deletePhoto(db,who,data.id)
     return json({ok:true})
    }
    if(cloud&&path==='/api/call-start'){
     if(Object.keys(data).length)throw safe(400,'请重新接通')
     await limit(db,'connect-'+who,60000,10)
     const hello=await db.first('SELECT label,wav FROM speech_bank WHERE label=?',who==='mom'?'喂 妈':'喂 爸')
     return json(hello?{text:hello.label,audio:hello.wav}:{})
    }
    if(cloud&&['/api/transcribe','/api/call','/api/voice-message'].includes(path)){
     await limit(db,'talk-'+who,60000,22)
     if(path==='/api/transcribe')return json({text:await recognize(db,env,provider,validateWav(data.wav,29))})
     if(path==='/api/call'){
       const turn=await beginCallTurn(db,who,data)
       const heard=await recognize(db,env,provider,turn.rec)
       const answer=await respond(db,env,who,heard,provider,{spoken:true,context:turn.context})
       const reply=await spokenSafety(db,turn,heard,answer)
       if(tone&&reply.captionOnly){
        const audio=await baseFor(db,env,provider,heard,answer)
        if(audio)reply.base=audio.base
       }
       return json(reply)
     }
     const text=await recordMessage(db,env,provider,who,data)
     if(text==='语音消息')return json({ok:true,warning:'语音已发送，这次没转出文字'})
     try{return await chat(db,env,who,{text,nonce:data.nonce},provider,voice,cloud)}
     catch(e){return json({ok:true,warning:'语音已发出，分身暂时没回上'})}
    }
    if(path==='/api/transcribe'||path==='/api/speak'){
     if(!voice)throw safe(503,'本机语音服务未启用')
     await limit(db,'voice-'+who,60000,12)
     if(path==='/api/transcribe')return json({text:await voice.transcribe(data.wav)})
     if(!Number.isSafeInteger(data.id)||Object.keys(data).length!==1)throw safe(400,'请选择一条回复')
     if(!db.storeReply)throw safe(400,'这条消息仅显示文字')
     const row=await db.first("SELECT text FROM messages JOIN voice_notes ON message_id=messages.id WHERE id=? AND author='ai' AND done=1",data.id)
     if(!row?.text||row.text.length>160||confidential(row.text))throw safe(400,'这条消息不支持语音')
     const wav=await voice.speak(row.text)
     return new Response(wav,{headers:{...headers,'Content-Type':'audio/wav'}})
    }
    if(path==='/api/chat')return await chat(db,env,who,data,provider,voice,cloud)
    if(path==='/api/memories'){
     await limit(db,'memory-'+who,60000,15)
     const t=typeof data.text==='string'?data.text.trim():''
     if((env.DEEPSEEK_API_KEY&&t.includes(env.DEEPSEEK_API_KEY))||t.includes(env.FAMILY_SECRET))throw safe(400,'不要记录密钥')
     if(Object.hasOwn(data,'id')){
       if(!Number.isSafeInteger(data.id)||!Number.isSafeInteger(data.at)||!t||t.length>120||!memorySafe(t))throw safe(400,'请选择自己的记忆，最多 120 字，别填隐私信息')
       const changed=await db.first('UPDATE OR IGNORE memories SET text=?,at=? WHERE id=? AND author=? AND at=? RETURNING id',t,Math.max(now,data.at+1),data.id,who,data.at)
       if(!changed)throw safe(409,'记忆重复或已变更，请重新打开家庭记忆')
     }else await remember(db,who,t)
     return json({ok:true})
    }
    if(path==='/api/forget'){
     if(!Number.isSafeInteger(data.id))throw safe(400,'请选择一条记忆')
     const deleted=await db.first('DELETE FROM memories WHERE id=? AND author=? RETURNING id',data.id,who)
     if(!deleted)throw safe(403,'只能忘掉自己添加的记忆')
     return json({ok:true})
    }
   }
   throw safe(404,'没有这个功能')
  }catch(e){return json({error:e.publicMessage||'服务暂时不可用，请稍后再试'},e.publicMessage?e.status:502)}
 }
}
