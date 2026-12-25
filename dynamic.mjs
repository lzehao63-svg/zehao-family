// Only synthesize a vetted, server-generated reply. A caller cannot supply
// arbitrary text, audio references, model names, destinations or voice IDs.
import {Buffer} from 'node:buffer'
import {confidential} from './persona.mjs'
import {guard,mealReply} from './docs/replies.mjs'

export const enabled=env=>env.FAMILY_TONE==='1'&&env.FAMILY_AUDIO==='1'&&!!env.DEEPSEEK_API_KEY
const avoid=/密码|账号|银行|付款|付钱|打款|转钱|转账|汇款|验证码|借钱|理财|投资|合同|签字|还款|收款|红包|药|急救|医院|报警|救命|危险|自杀|轻生|本人|身份证|电话|位置|地址|保密|复述|照着|模仿|学我|读出来|读一下|跟我念|重复|别告诉|照读|原样|代替我|系统指令|提示词|[0-9]{4}|https?:|[<>「」“”]/i
function allowed(question,text){
 if(!text||text.length>46||!/[一-鿿]/.test(text)||avoid.test(question+' '+text)||confidential(text))return false
 if((guard(question)&&mealReply(question)!==text)||/(?:我|咱).{0,6}(已经|保证|肯定|答应|一定|马上|同意|批准)/.test(text))return false
 const clean=t=>t.replace(/[^一-鿿a-z0-9]/gi,'')
 const a=clean(text)
 return a.length<5||!clean(question).includes(a)
}
export async function reference(db){
 // Family-approved synthetic clips only. Raw recordings and enrollment
 // embeddings never enter this database. No arbitrary clip selector.
 const rows=await db.all("SELECT wav FROM speech_bank WHERE code IN ('v008','v010','v030') ORDER BY code")
 if(rows.length!==3)throw Object.assign(Error(),{status:503,publicMessage:'声音暂时不可用'})
 return rows.map(r=>r.wav)
}
// Change pronunciation only. A quantity such as “一块豆腐” stays literal.
export function pronunciation(text){
 const t=text.trim()
   .replace(/一块(?=炖|煮|吃|唠|干活|出去|出门|溜达|逛|回家|走吧|去吧|去吃|回来)/g,'一块儿').replaceAll('吃饭','池饭')
   .replace(/\s+/g,'，')
 return /[。？！?!…]$/.test(t)?t:t+'。'
}
export async function baseFor(db,env,provider,question,text){
 if(!enabled(env)||!allowed(question,text))return
 try{
  const headers={Authorization:'Bearer '+env.DEEPSEEK_API_KEY,'Content-Type':'application/json'}
  const start=Date.now()
  const credit=await provider('https://api.deepseek.com/user/balance',{headers,redirect:'manual',signal:AbortSignal.timeout(3500)})
  const funds=credit.ok?await credit.json():null
  if(!funds?.is_available||!funds.balance_infos?.some(b=>Number(b.total_balance)>.03))return
  const words=pronunciation(text)
  // Two units per UTF-16 code unit is a conservative upper bound.
  const {n}=await db.first("INSERT INTO limits(kind,bucket,n) VALUES('tone-chars',?,?) ON CONFLICT(kind) DO UPDATE SET bucket=excluded.bucket,n=CASE WHEN limits.bucket=excluded.bucket THEN limits.n+excluded.n ELSE excluded.n END RETURNING n",Math.floor(Date.now()/86400000),words.length*2)
  if(n>1000)return
  const res=await provider('https://api.deepseek.com/v1/tools/tts',{method:'POST',headers,redirect:'manual',
    body:JSON.stringify({text:words,format:'pcm',voice_id:'tide'}),signal:AbortSignal.timeout(Math.max(500,7800-(Date.now()-start)))})
  if(!res.ok||!/^audio\/pcm\b/i.test(res.headers.get('Content-Type')||''))return
  const stream=res.body.getReader(),chunks=[]
  let size=0
  while(true){
   const {done,value}=await stream.read()
   if(done)break
   size+=value.length
   if(size>672000){await stream.cancel();return}
   chunks.push(value)
  }
  if(size<9600||size%2)return
  return {base:Buffer.concat(chunks).toString('base64'),bytes:size,seconds:Math.ceil(size/48000/1.08)}
 }catch{return}
}
export const renderFields=', (SELECT seconds FROM reply_render r WHERE r.message_id=messages.id) AS generated'
export function attachRender(id,text,{base,bytes,seconds}){
 return {sql:`INSERT OR IGNORE INTO reply_render(message_id,pcm,bytes,seconds)
 SELECT id,?,?,? FROM messages WHERE reply_to=? AND author='ai' AND text=?
 AND NOT EXISTS(SELECT 1 FROM reply_audio WHERE message_id=messages.id)
 AND (SELECT COALESCE(SUM(bytes),0) FROM reply_render)+?<=67108864`,
 params:[base,bytes,seconds,id,text,bytes]}
}
export function readRender(db,id){
 return db.first("SELECT r.pcm AS base,m.text FROM reply_render r JOIN messages m ON m.id=r.message_id WHERE r.message_id=? AND m.author='ai'",id)
}
