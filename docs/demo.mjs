// An isolated, in-memory example with fictional roles. No cookies and no network API.
import {demoReply,guard,shortAnswer,topicFor,memoryText,writesMemory} from './replies.mjs'
const messages=[],memories=[],images=new Map(),removedImages=[]
const now=Date.now(),me='dad'
let count=0,prev='',turn=0
function say(author,text,image,at=Date.now()){
 const id=messages.length+1
 messages.push({id,author,at,text,image:!!image})
 if(image)images.set(id,image)
 return id
}
function remember(text,author=me){
 if(!text||text.length>120)throw Error('请写 1 到 120 个字')
 if(memories.some(m=>m.text===text&&m.author===author))return
 if(memories.length>=200)throw Error('演示记忆已满')
 memories.unshift({id:++count,author,text,at:Date.now()})
}
remember('爸爸喜欢韭菜鸡蛋馅的饺子')
say('mom','你爸今天非得自己包饺子',null,now-170000)
say('mom','','media/dinner.webp',now-160000)
say('ai','这都是我爸包的啊',null,now-128000)
say('dad','咋的 不信啊',null,now-93000)
say('ai','信 你这包的比我强多了',null,now-81000)
say('mom','记得按时吃饭啊',null,now-43000)
say('ai','知道',null,now-30000)
async function api(path,data){
 const url=new URL(path,'https://example.invalid/')
 const name=url.pathname.slice(1)
 if(name==='session')return {me}
 if(name==='messages'){
  const after=Number(url.searchParams.get('after')||0)
  const before=Number(url.searchParams.get('before')||Infinity)
  const batch=messages.filter(m=>m.id>after&&m.id<before)
  return {messages:after?batch.slice(0,40):batch.slice(-40),hasMore:batch.length>40,removedImages,pending:false}
 }
 if(name==='chat'){
  const t=data.text.trim()
  let answer=guard(t,me)
  if(!answer&&writesMemory(t)){remember(memoryText(t));answer='知道'}
  if(!answer){
    const person=/我妈|你妈|妈妈/.test(t)?'mom':/我爸|你爸|爸爸|我喜欢/.test(t)?'dad':null
    const hits=memories.filter(m=>{
      const owner=/^妈妈/.test(m.text)?'mom':/^爸爸/.test(m.text)?'dad':m.author
      if(person&&person!==owner)return false
      const common=t.replace(/你|我|家|谁|爸|妈|了|啥|喜欢|喜欢吃|还|的|是|吗|啊|知道|记得|什么|哪|个/g,'')
      return Array.from(common).some(c=>m.text.includes(c))||/记得什么|记了什么|记住了什么/.test(t)
    })
    answer=shortAnswer(t,me,hits)||demoReply(t,prev,turn++)
  }
  prev=topicFor(t,prev)
  say(me,t)
  await new Promise(resolve=>setTimeout(resolve,480))
  say('ai',answer)
 }else if(name==='image')say(me,'',data.image)
 else if(name==='remove-image'){
  const m=messages.find(m=>m.id===data.id&&m.author===me&&m.image)
  if(!m)throw Error('只能删除自己发的图片')
  m.image=false;m.text='图片已删除';images.delete(m.id);removedImages.push(m.id)
 }else if(name==='memories'){
  if(!data)return {memories}
  remember(data.text)
 }else if(name==='forget'){
  const i=memories.findIndex(m=>m.id===data.id&&m.author===me)
  if(i<0)throw Error('只能移除自己添加的记忆')
  memories.splice(i,1)
 }
 return {ok:true}
}
export const publicRoom={api,avatar:'media/icon.png',image:id=>images.get(id)}
