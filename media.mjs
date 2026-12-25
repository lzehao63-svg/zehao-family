import {Buffer} from 'node:buffer'

const prefix='data:image/jpeg;base64,'
const MAX_BYTES=500*1024
export const bodyLimit=path=>path==='/api/image'?690000:['/api/transcribe','/api/voice-message','/api/call'].includes(path)?1300000:8192
const refuse=(status,publicMessage)=>{throw Object.assign(new Error(publicMessage),{status,publicMessage})}
const invalid=()=>refuse(400,'图片格式不支持，请重新选择照片')
function jpeg(raw){
 if(typeof raw!=='string'||!raw.startsWith(prefix)||raw.length>prefix.length+Math.ceil(MAX_BYTES/3)*4)invalid()
 const img=Buffer.from(raw.slice(prefix.length),'base64')
 if(img.length>MAX_BYTES||img.length<80||img[0]!==255||img[1]!==216||img.at(-2)!==255||img.at(-1)!==217)invalid()
 // Canvas outputs a single baseline JPEG. Discard APP*, EXIF/GPS and comment segments.
 const keep=[img.subarray(0,2)]
 let i=2,frame=false,quant=false,huff=false
 while(i<img.length-4){
  const from=i
  if(img[i++]!==255)invalid()
  const marker=img[i++],len=img[i]*256+img[i+1],end=i+len
  if(len<2||end>img.length-2)invalid()
  if(marker===192){
   const h=img[i+3]*256+img[i+4],w=img[i+5]*256+img[i+6]
   if(frame||len<11||!h||!w||h>1600||w>1600||img[i+2]!==8)invalid()
   frame=true
  }else if(marker===219)quant=true
  else if(marker===196)huff=true
  else if(marker===218){
   if(!frame||!quant||!huff||len<8||end>=img.length-2)invalid()
   for(let p=img.indexOf(255,end);p>=0&&p<img.length-2;p=img.indexOf(255,p+2)){
    const m=img[p+1]
    if(m!==0 && !(m>=208&&m<=215))invalid()
   }
   keep.push(img.subarray(from))
   return Buffer.concat(keep)
  }else if(marker===254||(marker>=224&&marker<=239)){i=end;continue}
  else if(marker!==221)invalid()
  keep.push(img.subarray(from,end))
  i=end
 }
 invalid()
}

export async function savePhoto(db,who,data){
 if(typeof data.nonce!=='string'||!/^[a-zA-Z0-9-]{16,64}$/.test(data.nonce)||Object.keys(data).some(k=>!['image','nonce'].includes(k)))invalid()
 const image=jpeg(data.image),nonce=data.nonce,encoded=image.toString('base64')
 const saved=await db.first(`INSERT INTO photos(author,nonce,jpeg,bytes,at)
  SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM messages WHERE author=? AND nonce=?)
   AND (SELECT coalesce(sum(bytes),0) FROM photos)+?<=104857600 ON CONFLICT(author,nonce) DO NOTHING RETURNING bytes`,
  who,nonce,encoded,image.length,Date.now(),who,nonce,image.length)
 if(!saved){
  const prior=await db.first('SELECT id FROM messages WHERE author=? AND nonce=?',who,nonce)
  if(!prior)refuse(409,'图片空间满了，请先删除一些旧照片')
  const same=await db.first('SELECT 1 AS ok FROM photos WHERE author=? AND nonce=? AND jpeg=? AND bytes>0',who,nonce,encoded)
  if(!same)refuse(409,'图片已变更，请重新选择')
 }
}
export async function getPhoto(db,id,headers){
 if(!Number.isSafeInteger(id)||id<1)invalid()
 const result=await db.first('SELECT p.jpeg FROM messages m JOIN photos p ON m.author=p.author AND m.nonce=p.nonce WHERE m.id=? AND p.bytes>0',id)
 if(!result)refuse(404,'图片已删除或不存在')
 return new Response(Buffer.from(result.jpeg,'base64'),{headers:{...headers,'Content-Type':'image/jpeg','Content-Disposition':'inline'}})
}
export async function deletePhoto(db,who,id){
 if(!Number.isSafeInteger(id)||id<1)invalid()
 const ok=await db.first("UPDATE photos SET jpeg='',bytes=0,removed=? WHERE author=? AND nonce=(SELECT nonce FROM messages WHERE id=? AND author=?) AND bytes>0 RETURNING removed",Date.now(),who,id,who)
 if(!ok)refuse(403,'只能删除自己发送的图片')
}
export async function present(db,messages){
 const gone=await db.all('SELECT m.id FROM photos p JOIN messages m ON p.author=m.author AND p.nonce=m.nonce WHERE p.removed IS NOT NULL ORDER BY p.removed DESC LIMIT 10')
 const ids=messages.filter(m=>m.text==='').map(m=>m.id)
 if(ids.length){
  const live=await db.all('SELECT m.id FROM messages m JOIN photos p ON p.author=m.author AND p.nonce=m.nonce WHERE p.bytes>0 AND m.id IN ('+ids.map(()=>'?').join(',')+')',...ids)
  const valid=new Set(live.map(m=>m.id))
  for(const m of messages)if(m.text===''){
   m.image=valid.has(m.id)
   if(!m.image)m.text='图片已删除'
  }
 }
 return gone.map(m=>m.id)
}
