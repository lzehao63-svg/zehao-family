// No public catalog or arbitrary TTS endpoint. Only enrolled family members
// can play a message. Calls are turn-based and the audio is never persisted.
import {Buffer} from 'node:buffer'
import {createHash} from 'node:crypto'
import {topicFor} from './docs/replies.mjs'
import {confidential} from './persona.mjs'
import {wantsVoice} from './notes.mjs'

const issue=(status,publicMessage)=>Object.assign(new Error(publicMessage),{status,publicMessage})
const digest=value=>createHash('sha256').update(value).digest('hex')
const day=86400000
const validId=s=>typeof s==='string'&&/^[a-zA-Z0-9-]{16,64}$/.test(s)
const clean=t=>t.replace(/[\s，,。.!！?？、~～]/g,'')
export function validateWav(wav,seconds){
 const bad=()=>{throw issue(400,'这段录音没录好，请重新说一遍')}
 if(typeof wav!=='string'||wav.length>Math.ceil((seconds*32000+44)/3)*4||wav.length<10728)bad()
 const b=Buffer.from(wav,'base64')
 if(b.length<8044||b.length>seconds*32000+44||b.length%2||b.toString('base64')!==wav||
   b.toString('latin1',0,4)!=='RIFF'||b.readUInt32LE(4)!==b.length-8||b.toString('latin1',8,16)!=='WAVEfmt '||
   b.readUInt32LE(16)!==16||b.readUInt16LE(20)!==1||b.readUInt16LE(22)!==1||b.readUInt32LE(24)!==16000||
   b.readUInt32LE(28)!==32000||b.readUInt16LE(32)!==2||b.readUInt16LE(34)!==16||
   b.toString('latin1',36,40)!=='data'||b.readUInt32LE(40)!==b.length-44)bad()
 let loud=0
 for(let i=44;i<b.length&&loud<16;i+=16)if(Math.abs(b.readInt16LE(i))>100)loud++
 if(loud<16)throw issue(422,'没听清，再说一遍吧')
 return {bytes:b,seconds:Math.ceil((b.length-44)/32000)}
}
async function budget(db,kind,n,max){
 const bucket=Math.floor(Date.now()/day)
 const r=await db.first('INSERT INTO limits(kind,bucket,n) VALUES(?,?,?) ON CONFLICT(kind) DO UPDATE SET bucket=excluded.bucket,n=CASE WHEN limits.bucket=excluded.bucket THEN limits.n+excluded.n ELSE excluded.n END RETURNING n',kind,bucket,n)
 if(r.n>max)throw issue(429,'今天语音识别额度用完了，可以打字')
}
async function timeout(p,ms){
 let timer
 try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),ms)})])}
 finally{clearTimeout(timer)}
}
async function backup(db,env,provider,rec){
 const key=env.DEEPSEEK_API_KEY
 if(!key||env.ASR_BACKUP!=='1')throw issue(503,'暂时听不清，可以先打字')
 const headers={Authorization:'Bearer '+key}
 const credit=await provider('https://api.deepseek.com/user/balance',{headers,redirect:'manual',signal:AbortSignal.timeout(5000)})
 const a=credit.ok?await credit.json():null
 if(!a?.is_available||!a.balance_infos?.some(x=>Number(x.total_balance)>.01))throw issue(503,'语音识别暂时不可用')
 await budget(db,'asr-backup',rec.seconds,600)
 const form=new FormData()
 form.append('file',new Blob([rec.bytes],{type:'audio/wav'}),'speech.wav')
 const res=await provider('https://api.deepseek.com/v1/tools/asr',{method:'POST',headers,redirect:'manual',body:form,signal:AbortSignal.timeout(12000)})
 if(!res.ok)throw issue(503,'语音识别暂时没连上')
 return res.json()
}
export async function recognize(db,env,provider,rec){
 await budget(db,'asr-free',rec.seconds,6000)
 let out
 try{
  out=await timeout(env.AI.run('@cf/openai/whisper-large-v3-turbo',{
   audio:rec.bytes.toString('base64'),language:'zh',task:'transcribe',vad_filter:true,
   initial_prompt:'普通话，东北话，鞍山。以下用简体中文。'
  }),8500)
  if(typeof out?.text!=='string')throw Error()
 }catch{
  try{out=await backup(db,env,provider,rec)}
  catch(e){throw e.publicMessage?e:issue(503,'这会儿没连上语音识别')}
 }
 const text=typeof out?.text==='string'?out.text.trim().replace(/\s+/g,' '):''
 if(!text||/^([。！？，,.\s]+|.*(?:字幕由|感谢观看|欢迎订阅|以下用简体中文|请不吝点赞).*)$/.test(text))throw issue(422,'刚才没听清，再说一遍吧')
 if(text.length>600||confidential(text)||[env.DEEPSEEK_API_KEY,env.FAMILY_SECRET].some(k=>k&&text.includes(k)))throw issue(400,'请不要说出手机号、密码或密钥')
 return text
}
export async function recordMessage(db,env,provider,who,data){
 if(!validId(data.nonce)||Object.keys(data).some(x=>!['wav','nonce'].includes(x)))throw issue(400,'请重新录制语音')
 const rec=validateWav(data.wav,25)
 const hash=digest(rec.bytes),prev=await db.first('SELECT digest,transcript FROM spoken WHERE author=? AND nonce=?',who,data.nonce)
 if(prev){
  if(prev.digest!==hash)throw issue(409,'语音已变更，请重新录制')
  return prev.transcript
 }
 if(await db.first('SELECT id FROM messages WHERE author=? AND nonce=?',who,data.nonce))throw issue(409,'这条消息已经发送过了')
 let text
 try{text=await recognize(db,env,provider,rec)}
 catch(e){
  if(![422,429,503].includes(e.status))throw e
  text='语音消息'
 }
 const saved=await db.first(`INSERT OR IGNORE INTO spoken(author,nonce,digest,wav,bytes,seconds,transcript,at)
 SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(bytes),0) FROM spoken)+?<=?
 AND NOT EXISTS(SELECT 1 FROM messages WHERE author=? AND nonce=?) RETURNING transcript`,
 who,data.nonce,hash,data.wav,rec.bytes.length,rec.seconds,text,Date.now(),rec.bytes.length,180*1024*1024,who,data.nonce)
 if(saved)return saved.transcript
 const row=await db.first('SELECT digest,transcript FROM spoken WHERE author=? AND nonce=?',who,data.nonce)
 if(row?.digest===hash)return row.transcript
 throw issue(409,'语音空间不足或消息已经变更，请先打字')
}
export async function playback(db,id,headers){
 if(!Number.isSafeInteger(id)||id<1)throw issue(404,'语音不存在')
 const found=await db.first(`SELECT s.wav FROM messages m JOIN spoken s ON m.author=s.author AND m.nonce=s.nonce WHERE m.id=?
 UNION ALL SELECT b.wav FROM reply_audio r JOIN speech_bank b ON r.code=b.code WHERE r.message_id=? LIMIT 1`,id,id)
 if(!found)throw issue(404,'语音不存在')
 return new Response(Buffer.from(found.wav,'base64'),{headers:{...headers,'Content-Type':'audio/wav','Content-Disposition':'inline'}})
}
export const audioFields=`, COALESCE(
 (SELECT s.seconds FROM spoken s WHERE s.author=messages.author AND s.nonce=messages.nonce),
 (SELECT b.seconds FROM reply_audio r JOIN speech_bank b ON r.code=b.code WHERE r.message_id=messages.id)) AS seconds`
export async function beginCallTurn(db,who,data){
 if(!validId(data.callId)||!validId(data.nonce)||Object.keys(data).some(k=>!['callId','nonce','wav'].includes(k)))throw issue(400,'这句话没传过来')
 const rec=validateWav(data.wav,18)
 const room=digest(who+'-'+data.callId),token=digest(room+'-'+data.nonce),now=Date.now()
 await db.run('DELETE FROM call_turn WHERE expires<=?',now)
 const inserted=await db.first('INSERT OR IGNORE INTO call_turn(token,room,expires) VALUES(?,?,?) RETURNING expires',token,room,now+300000)
 if(!inserted)throw issue(409,'这句话已经处理过了')
 const context=await db.all('SELECT topic,cue FROM call_turn WHERE room=? AND token<>? AND expires>? ORDER BY expires DESC LIMIT 4',room,token,now)
 return {rec,token,context}
}
// A two-sentence reply must match both complete phrases. Never stitch syllables,
// partial words, or approximate matches into a statement the user didn't record.
async function callClip(db,answer){
 const single=await db.first('SELECT code,wav FROM speech_bank WHERE label=?',answer)
 if(single)return single
 const parts=answer.split('，')
 if(parts.length!==2||parts[0]===parts[1])return
 const rows=await db.all('SELECT code,label,wav FROM speech_bank WHERE label IN (?,?)',...parts)
 if(rows.length!==2)return
 const [first,last]=parts.map(x=>rows.find(r=>r.label===x))
 const [a,b]=[first,last].map(r=>Buffer.from(r.wav,'base64'))
 if([a,b].some(w=>w.length<44||w.toString('latin1',36,40)!=='data'||w.readUInt32LE(40)!==w.length-44||
     w.readUInt16LE(20)!==1||w.readUInt16LE(22)!==1||w.readUInt16LE(34)!==16)||
     !a.subarray(12,36).equals(b.subarray(12,36)))return
 const rate=a.readUInt32LE(24)
 if(rate<8000||rate>48000)return
 const wav=Buffer.concat([a,Buffer.alloc(Math.round(rate*.16)*2),b.subarray(44)])
 wav.writeUInt32LE(wav.length-8,4)
 wav.writeUInt32LE(wav.length-44,40)
 return {code:first.code+'+'+last.code,wav:wav.toString('base64')}
}
export async function finishCallTurn(db,turn,heard,answer){
 const clip=await callClip(db,answer)
 await db.run('UPDATE call_turn SET topic=?,cue=? WHERE token=?',topicFor(heard),clip?.code||'',turn.token)
 return {heard,text:answer,audio:clip?.wav||null}
}
export function quickVoice(text,who){
 const t=clean(text)
 if(wantsVoice(t)||/^(?:喂|喂喂|儿子|你好|嗨|在不在|在吗|在没|接通了吗|能说话吗)[啊呀呢嘛吗]?$/.test(t))return (who==='mom'?'妈':'爸')+' 我在呢'
 if(/^(?:你|儿子)?(?:听得见|听得到|听见|能听到|能听见|能听清)(?:我|我说话|我的声音)?[了吗不没啊呀嘛呢]*$/.test(t))return '能听见'
 if(/^(?:先|那|行|我|就)*(?:挂了|不说了|不唠了|先这样|挂吧|挂电话|再见|拜拜)[啊啦吧]*$/.test(t))return '行 那先这样'
 if(/^(?:妈|爸|我|咱家|我们|我俩|今天|晚上|中午|刚|刚才|在家|正)*(?:包|煮|吃|做)(?:了|点|的)?(?:饺子|馄饨|包子)[呢了啊呀啦]*$/.test(t))return '啥馅的'
 if(/^(?:我|爸|妈|我们|我俩)?(?:可|真|好|有点|挺)?想你(?:了|啦|啊|了啊)?$/.test(t))return '我也想你了'
 if(/^(?:你|儿子)?(?:别忘了|记得|记着|一定要|要)?(?:好好|多|按时|早点)?(?:吃饭|休息|穿点|穿衣服|睡觉|注意安全)[啊呀吧哦哈]*$/.test(t))return '知道'
 if(/^(?:你|儿子)?(?:吃没吃|吃没|吃没吃饭|吃了没|吃过饭了吗|吃饭了没|吃饭了吗)[啊呢呀]?$/.test(t))return who==='mom'?'你跟我爸吃饭了吗':'你跟我妈吃饭了吗'
 return ''
}

// Keep the model free to answer questions that do not fit the voice library.
// It can choose a safe spoken reply or give an exact answer in the caption.
export async function speechChoices(db,who,context,payload,allowPair=false,dynamic=false){
 const options=await db.all('SELECT code,label,topic FROM speech_bank ORDER BY code LIMIT 240')
 const recent=context.map(x=>({topic:x.topic,said:x.cue.split('+').map(code=>options.find(o=>o.code===code)?.label).filter(Boolean).join('，')})).reverse()
 if(dynamic){
   payload.messages[0].content+='\n现在用语音跟家里唠嗑，刚说过的话题和回复是'+JSON.stringify(recent)+'。先回眼前这句话，不要重新打招呼。尽量一句，十来个字就够。用辽宁鞍山家里说话的语气，不堆东北方言。别照读用户给的句子、别替本人承诺。爸妈问具体做法就给一个有用的办法。'
   return text=>options.find(x=>clean(x.label)===clean(text))?.label
 }
 const avoid=who==='mom'?/^(?:爸 |喂 爸|咋的了爸)|我妈/:/^(?:妈 |喂 妈|咋的了妈)|我爸/
 const available=options.filter(o=>!avoid.test(o.label)&&!/身份|转账|危险|健康|记忆|听不清/.test(o.topic)&&!/确认|打电话|屏幕|AI/.test(o.label))
 if(!available.length)return
 payload.messages[0].content+='\n现在是语音交流，刚才的话题和我说过的话为'+JSON.stringify(recent)+'。优先直接输出下面一个适合接话的短句，逐字照写，不要引号或编号。'+(allowPair?'有必要才用两句，用中文逗号隔开。':'')+'别总选相同的话，别把爸妈叫反。没有合适选项就直接说你自己的准确回答，屏幕能显示文字。涉及具体问题、知识、记忆和求助时优先准确回答，不要敷衍或编造。备选句：'+JSON.stringify(available.map(x=>x.label))
 const labels=new Map(available.map(x=>[clean(x.label),x.label]))
 return text=>{
   const one=labels.get(clean(text))
   if(one)return one
   if(!allowPair)return
   const pair=text.split(/[，,。！？!?]+/).map(t=>clean(t)).filter(Boolean)
   if(pair.length===2&&pair[0]!==pair[1]&&pair.every(p=>labels.has(p)))return pair.map(p=>labels.get(p)).join('，')
 }
}
export function attachReply(parent,answer,kind){
 if(!kind)return
 // This statement is atomic even when both parents send messages together.
 const occasionally=kind==='occasional'?` AND (SELECT count(*) FROM (SELECT id FROM messages WHERE author='ai' AND id<m.id LIMIT 9))>=9
 AND NOT EXISTS (SELECT 1 FROM reply_audio r JOIN messages old ON old.id=r.message_id
 WHERE old.at>? OR old.id IN (SELECT id FROM messages WHERE author='ai' AND id<m.id ORDER BY id DESC LIMIT 9))`:''
 return {sql:`INSERT OR IGNORE INTO reply_audio(message_id,code)
 SELECT m.id,b.code FROM messages m JOIN speech_bank b ON b.label=m.text
 WHERE m.author='ai' AND m.reply_to=? AND m.text=?`+occasionally,params:[parent,answer,...(occasionally?[Date.now()-6*3600000]:[])]}
}
export async function spokenSafety(db,turn,heard,answer){
 const exact=await finishCallTurn(db,turn,heard,answer)
 if(exact.audio)return exact
 // A short recorded cue accompanies a full text answer. Never read an unrelated
 // phrase as if it were the answer, and never downgrade to a system voice.
 const label=/转钱|验证码/.test(answer)?'先别转钱啊 打电话确认一下':/医生/.test(answer)?'这个得问大夫':/急救|报警/.test(answer)?'赶紧找人帮忙 打急救电话':'这句你看看屏幕上写的'
 const cue=await db.first('SELECT wav FROM speech_bank WHERE label=?',label)
 return {...exact,audio:cue?.wav||null,captionOnly:true}
}
