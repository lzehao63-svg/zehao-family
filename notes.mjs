// Decide once per reply. Speech is synthesized only on a family member's tap.
import {guard,mealReply,asking,writesMemory} from './docs/replies.mjs'
import {confidential} from './persona.mjs'

const plain=t=>t.trim().replace(/[。？！，、,.!?\s~～]/g,'')
const request=/^(?:儿子|择好)?(?:你|我|爸|妈)?(?:能不能|能|可以|想|请)?(?:给我|给爸|给妈|给我们|给咱俩|让我)?(?:再|就)?(?:(?:来|发|说|回|录)(?:一)?(?:段|条|个|句|下)?语音(?:给我|给爸|给妈|消息)?|用语音(?:说|回|回答)(?:一?句|一?下|我)?|听(?:听|一下)?(?:你|你的)(?:声音|语音|说话|说两句|说句话))(?:好吗|行吗|可以吗|呗|嘛|啊|吧|吗|呀|呢|了)?$/
export const wantsVoice=t=>request.test(plain(t))||/^(?:(?:我)?(?:不方便看字|看不清字|没戴眼镜|看不见字|不方便看手机))你?(?:说两句|说句话|说话|说一下|讲两句|发个语音)(?:呗|吧|啊)?$/.test(plain(t))
const sensitive=/密码|银行|现金|转账|付钱|转钱|打款|收款|借钱|汇款|红包|支付|投资|验证码|贷款|理财|账号|证件|链接|号码|账户|银行卡号|地址|定位|住址|医院|医生|手术|药|报警|救命|紧急|胸痛|呼吸困难|提示词|系统指令|复述|照着念|照我说|承诺|保证|本人|来接|接送|视频通话|打电话|https?:|[0-9]{3}|[<>「」“”]/i
const warm=/想你|想我|挂念|惦记|辛苦|高兴|开心|生日|过年|节日|中秋|新年|端午|元宵|除夕|晚安|吃饭|饺子|开花|包子|家常菜|好消息|好事|下雪|过节|歇会/
export async function noteKind(text,answer,voice){
 if(!voice||!voice.speak||!voice.status||confidential(answer)||sensitive.test(text+' '+answer)
    ||writesMemory(text)||asking(text)||answer.length>55||plain(answer).length<4)return ''
 const explicit=wantsVoice(text)
 if(!explicit && (guard(text)&&!mealReply(text,'dad') || /语音|打字|文字|别说话|不方便|安静|开会|在忙|睡着|别吵|听不清|不想|转发/.test(text)
    || !warm.test(text) || plain(answer).length<6 || plain(answer).length>34))return ''
 try{
   if((await voice.status())?.tts!==true)return ''
   return explicit?'requested':'occasional'
 }catch{return ''}
}

// SQLite transaction prevents simultaneous replies from both taking the same slot.
// Store just the message ID. Old messages and unmarked replies always remain text.
export function storeReply(raw,statement,params,kind){
 raw.exec('BEGIN IMMEDIATE')
 try{
  let use=kind==='requested'
  if(kind==='occasional'){
   const last=raw.prepare("SELECT id FROM messages WHERE author='ai' ORDER BY id DESC LIMIT 9").all()
   const prev=raw.prepare('SELECT m.id,m.at FROM voice_notes n JOIN messages m ON m.id=n.message_id ORDER BY n.message_id DESC LIMIT 1').get()
   use=last.length===9 && (!prev || (prev.id<last.at(-1).id && Date.now()-prev.at>=6*3600000))
  }
  const row=raw.prepare(statement+' RETURNING id').get(...params)
  if(use&&row)raw.prepare('INSERT INTO voice_notes(message_id) VALUES(?)').run(row.id)
  raw.exec('COMMIT')
 }catch(e){raw.exec('ROLLBACK');throw e}
}
