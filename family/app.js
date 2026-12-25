const $ = id => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const sheet = $('sheet'), panel = $('panel'), chat = $('chat'), input = $('text'), main = $('main')
const synth = window.speechSynthesis
let autoRead = false, playing, current, recording, timer, session = false
let failed, closeTimer, pollTimer, generation=0, first=0, last=0, synced=false, syncing=false, paging=false, pending=false

function element(tag, cls = '', text = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns,'svg')
  const use = document.createElementNS(ns,'use')
  svg.setAttribute('aria-hidden','true')
  use.setAttribute('href','/media/icons.svg#'+name)
  svg.append(use)
  return svg
}
document.querySelectorAll('[data-icon]').forEach(i => i.replaceWith(icon(i.dataset.icon)))
function button(label, fn, symbol, cls='') {
  const b = element('button',cls,label)
  b.type = 'button'
  if (symbol) b.prepend(icon(symbol))
  b.onclick = fn
  return b
}
function notice(message='', duration=3400) {
  clearTimeout(timer)
  $('notice').hidden = !message
  $('notice').textContent = message
  if (message && duration) timer = setTimeout(()=>notice(),duration)
}
function change(fn) {
  if (reduced.matches || !document.startViewTransition) { fn(); return Promise.resolve() }
  return document.startViewTransition(fn).updateCallbackDone
}
function open(title,...elements) {
  clearTimeout(closeTimer)
  sheet.classList.remove('leaving')
  $('heading').textContent = title
  panel.replaceChildren(...elements)
  if (!sheet.open) sheet.showModal()
  sheet.scrollTop=0
  $('close').focus({preventScroll:true})
}
function close() {
  if (!sheet.open) return
  sheet.classList.add('leaving')
  closeTimer = setTimeout(()=>{
    sheet.close()
    sheet.classList.remove('leaving')
    panel.replaceChildren()
  },reduced.matches?0:165)
}
$('close').onclick=close
sheet.oncancel=e=>{e.preventDefault();close()}
sheet.onclick=e=>{
  if (e.target!==sheet) return
  const r=sheet.getBoundingClientRect()
  if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) close()
}
function setRead(on) {
  autoRead=on
  $('sound').setAttribute('aria-pressed',String(on))
  $('sound').setAttribute('aria-label',on?'关闭自动朗读':'开启自动朗读')
  $('sound').replaceChildren(icon(on?'Volume2':'VolumeX'))
  if (!on) stopReading()
}
function stopReading(){
  if (!playing) return
  const {btn}=playing
  playing=null
  if (btn) {
    btn.classList.remove('reading')
    btn.replaceChildren(icon('Volume2'),'朗读')
  }
  synth?.cancel()
}
function read(text,btn) {
  const same=btn && playing?.btn===btn
  stopReading()
  if (same) return
  const voices=synth?.getVoices().filter(v=>v.localService && /^(zh|cmn)/i.test(v.lang)) || []
  if (!voices.length) {
    setRead(false)
    notice('没找到本机中文语音。可以在系统设置里下载中文朗读声音。',5400)
    return
  }
  const utt=new SpeechSynthesisUtterance(text)
  utt.voice=voices.find(v=>/CN|Hans/i.test(v.lang))||voices[0]
  utt.lang=utt.voice.lang
  utt.rate=.94
  playing={btn,utt}
  if (btn) {btn.classList.add('reading');btn.replaceChildren(icon('Square'),'停止')}
  utt.onend=()=>{if (playing?.utt===utt) stopReading()}
  utt.onerror=()=>{if (playing?.utt===utt) {setRead(false);notice('朗读没有成功，可以检查设备的语音设置。')}}
  synth.speak(utt)
}
synth?.getVoices()
$('sound').onclick=()=>{
  setRead(!autoRead)
  if (!autoRead) return notice('已关闭自动朗读')
  const last=Array.from(chat.querySelectorAll('.row:not(.me) .bubble')).pop()
  read(last?.textContent || '已开启自动朗读',last?.nextElementSibling)
  if (autoRead) notice('已开启自动朗读，使用本机声音')
}

function stopMic(){
  const rec=recording
  recording=null
  rec?.abort()
  $('mic').classList.remove('listening')
  $('mic').setAttribute('aria-label','语音输入')
  $('mic').replaceChildren(icon('Mic'))
  updateInput()
}
async function listen() {
  if (recording) {recording.stop();return}
  stopReading()
  const Recognition=window.SpeechRecognition || window.webkitSpeechRecognition
  function explain() {
    if(!session || sheet.open) return
    open('用语音输入',element('p','','这里没有可用的离线普通话识别。点下面的按钮，再点手机键盘上的麦克风，说完核对一下再发送。'),
      element('p','','键盘听写由手机系统处理。'),button('打开键盘',()=>{sheet.close();input.focus()},'Keyboard','primary'))
  }
  if (!Recognition || !('processLocally' in Recognition.prototype) || !Recognition.available) return explain()
  try {
    const ok=await Recognition.available({langs:['zh-CN'],processLocally:true})
    if (ok!=='available') return explain()
    if (!session || current || sheet.open || recording || input.value.trim()) return
    const rec=new Recognition()
    recording=rec
    rec.lang='zh-CN'
    rec.processLocally=true
    rec.interimResults=true
    rec.onresult=e=>{
      if (recording!==rec) return
      input.value=Array.from(e.results,r=>r[0].transcript).join('').slice(0,600)
      updateInput()
    }
    rec.onend=()=>{if(recording===rec){stopMic();notice(input.value?'核对一下，再点发送':'没有听清，再试一次吧')}}
    rec.onerror=()=>{if(recording===rec){stopMic();notice('没有听清或麦克风未授权，可以直接打字。')}}
    rec.start()
    $('mic').classList.add('listening')
    $('mic').setAttribute('aria-label','结束语音输入')
    $('mic').replaceChildren(icon('Square'))
    updateInput()
    notice('正在听，说完点一下停止',0)
  } catch {stopMic();explain()}
}
$('mic').onclick=listen

const names = {dad:'爸爸',mom:'妈妈',ai:'择好'}
const requests=new Set()
const bottom=()=>main.scrollHeight-main.scrollTop-main.clientHeight<68
function scrollDown(smooth=false){
  main.scrollTo({top:main.scrollHeight,behavior:smooth&&!reduced.matches?'smooth':'instant'})
  updateLatest()
}
function updateLatest(){
  $('latest').hidden=bottom() || !first
  if($('latest').hidden) $('latest').lastElementChild.textContent='回到最新'
}
$('latest').onclick=()=>scrollDown(true)
main.onscroll=()=>{
  updateLatest()
  if (main.scrollTop<=12 && main.scrollHeight>main.clientHeight+80 && !$('older').hidden) loadHistory()
}
function resize(){
  const v=window.visualViewport, follow=bottom()
  if(v && v.scale===1){
    document.documentElement.style.setProperty('--vh',v.height+'px')
    document.documentElement.style.setProperty('--top',v.offsetTop+'px')
    if (follow && session) scrollDown()
    else updateLatest()
  }
}
window.visualViewport?.addEventListener('resize',resize)
window.visualViewport?.addEventListener('scroll',resize)
resize()

async function api(path,data){
  const controller=new AbortController()
  requests.add(controller)
  const timeout=setTimeout(()=>controller.abort(),path==='chat'?62000:13000)
  try{
    const response=await fetch('/api/'+path,{method:data?'POST':'GET',credentials:'same-origin',
      mode:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,
      headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined})
    const result=await response.json().catch(()=>null)
    if(controller.signal.aborted) throw new Error()
    if(!response.ok){
      if(response.status===401 && session) lock('配对已失效，请使用新配对码重新进入。')
      throw Object.assign(new Error(result?.error || '暂时无法完成，请稍后重试'),{status:response.status})
    }
    if(!result) throw new Error()
    return result
  }catch(e){
    if(e.status) throw e
    throw new Error('暂时没连上，请检查网络再试')
  }finally{clearTimeout(timeout);requests.delete(controller)}
}

function avatar(author){
  const el=element('div','avatar '+author,names[author][0])
  el.setAttribute('aria-hidden','true')
  if(author==='ai'){
    const img=element('img')
    img.src='/api/avatar'
    img.alt=''
    img.onerror=()=>img.remove()
    el.append(img)
  }
  return el
}
function timestamp(at){
  const d=new Date(at),today=new Date()
  const time=d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
  if(d.toDateString()===today.toDateString()) return time
  return d.toLocaleDateString('zh-CN',{year:d.getFullYear()===today.getFullYear()?undefined:'numeric',month:'numeric',day:'numeric'})+' '+time
}
function message({id,text,author,at},animate){
  const own=author===session, row=element('article','row'+(own?' me':'')+(animate?' new':''))
  row.dataset.id=id
  const content=element('div'), byline=element('div','byline',names[author]+(own?'（我）':''))
  if(author==='ai') byline.append(element('span','tag','AI 分身'))
  const time=element('time','',timestamp(at))
  time.dateTime=new Date(at).toISOString()
  byline.append(time)
  content.append(byline,element('p','bubble',text))
  if(!own){
    const reader=button('朗读',()=>read(text,reader),'Volume2','reader')
    content.append(reader)
  }
  row.append(avatar(author),content)
  return row
}

async function loadHistory(){
  if(paging || !first || $('older').hidden || !session) return
  const token=generation, control=$('older')
  paging=true
  control.disabled=true
  control.textContent='正在加载…'
  try{
    const {messages,hasMore}=await api('messages?before='+first)
    if(token!==generation) return
    const list=messages.filter(m=>m.id<first)
    const anchor=chat.firstElementChild, before=anchor.getBoundingClientRect().top
    if(list.length){
      chat.prepend(...list.map(m=>message(m,false)))
      first=list[0].id
    }
    control.hidden=!hasMore||!list.length
    main.scrollTop+=anchor.getBoundingClientRect().top-before
  }catch(e){if(session) notice(e.message)}
  finally{
    if(token===generation){
      paging=false
      control.disabled=false
      control.textContent='查看更多消息'
    }
  }
}
let refreshAgain=false
async function refresh(){
  if(!session || document.hidden) return
  if(syncing){refreshAgain=true;return}
  const token=generation
  syncing=true
  clearTimeout(pollTimer)
  let delay=3200
  try{
    const data=await api('messages'+(last?'?after='+last:''))
    if(token!==generation) return
    const follow=!synced||bottom(), items=data.messages.filter(m=>m.id>last)
    const batch=items.map(m=>message(m,synced))
    $('network').hidden=true
    $('loading').hidden=true
    if(!last) $('older').hidden=!data.hasMore
    if(items.length){
      if(!first) first=items[0].id
      last=items.at(-1).id
      chat.append(...batch)
      if(!follow) $('latest').lastElementChild.textContent='有新消息'
      if(synced && autoRead && !document.hidden){
        const i=items.map(m=>m.author!==session).lastIndexOf(true)
        if(i!==-1) read(items[i].text,batch[i].querySelector('.reader'))
      }
      if(synced && data.hasMore && items.length>=40) delay=0
    }
    pending=!!data.pending
    $('pending').hidden=!pending
    $('history').hidden=!first
    $('empty').hidden=!!first
    if(!first && !$('portrait').hasChildNodes()) $('portrait').append(avatar('ai'))
    synced=true
    updateInput()
    if(follow) scrollDown()
    else updateLatest()
  }catch{
    if(token===generation){$('network').hidden=false;delay=4800}
  }finally{
    if(token===generation){
      syncing=false
      pollTimer=setTimeout(refresh,refreshAgain?0:(current||pending)?Math.min(delay,1400):delay)
      refreshAgain=false
    }
  }
}
function updateInput(){
  const follow=bottom(), content=!!input.value.trim()
  input.style.height='auto'
  input.style.height=input.scrollHeight+'px'
  input.readOnly=!!recording
  $('mic').hidden=!!current || (content && !recording)
  $('mic').disabled=!synced
  $('send').hidden=!current && (!content || !!recording)
  $('send').disabled=!!current || !synced || !content
  $('send').textContent=current?'发送中':'发送'
  if(session && follow) scrollDown()
}
$('idea').onclick=()=>{input.value=$('idea').textContent;updateInput();input.focus()}
input.oninput=()=>{
  updateInput()
  if(input.value.length>=600) notice('一条消息最多 600 个字，请分开发送')
}
input.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault()
    send()
  }
}
function nonce(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}
function clearFailure(){failed=null;$('failure').hidden=true;$('reason').textContent=''}
async function send(retry){
  if(!session || !synced || current || recording) return
  const task=retry || {text:input.value.trim(),nonce:nonce()}
  if(!task.text) return
  if(!retry && failed){
    notice('请先重试上一条，或点关闭后发送新消息')
    return
  }
  current=task
  stopReading()
  clearFailure()
  if(!retry) input.value=''
  updateInput()
  scrollDown()
  notice('正在发送…',1300)
  const tick=setTimeout(refresh,300)
  try{
    await api('chat',task)
  }catch(e){
    if(current!==task) return
    failed=task
    $('reason').textContent=e.message.replace(/[。！]$/,'')+'。重试「'+task.text.slice(0,20)+(task.text.length>20?'…':'')+'」'
    $('failure').hidden=false
  }finally{
    clearTimeout(tick)
    if(current===task){
      current=null
      notice()
      updateInput()
      refresh()
    }
  }
}
$('composer').onsubmit=e=>{e.preventDefault();send()}
$('retry').onclick=()=>send(failed)
$('dismiss').onclick=()=>{
  clearFailure()
  updateInput()
}

function alertBox(){
  const error=element('p','error')
  error.setAttribute('role','alert')
  return error
}
function confirmForget(m){
  const error=alertBox()
  const remove=button('忘掉这条记忆',async()=>{
    remove.disabled=true
    try{
      await api('forget',{id:m.id})
      if(remove.isConnected && session) memories('已忘掉这条记忆')
    }catch(e){remove.disabled=false;error.textContent=e.message}
  },'Trash2','primary danger')
  open('确认忘掉？',element('p','',m.text),element('p','','全家都会失去这条记忆，原来的聊天消息仍会保留。'),error,remove,button('取消',()=>memories(),null,'cancel'))
}
async function memories(status=''){
  const field=element('textarea'),label=element('label','','想让择好记住什么？'),error=alertBox()
  label.htmlFor=field.id='memoText'
  field.maxLength=120
  field.rows=2
  field.placeholder='例如，家里吃菜少放盐'
  field.setAttribute('aria-describedby','memoHint')
  const hint=element('p','','每条最多 120 个字，也可在群里发“记住…”来添加。家人都能看，只能删除自己加的记忆。')
  hint.id='memoHint'
  const list=element('div','','正在读取…')
  const save=button('记住',async()=>{
    if(!field.value.trim()){error.textContent='请先写下要记住的事';field.focus();return}
    save.disabled=true
    field.readOnly=true
    try{
      await api('memories',{text:field.value.trim()})
      if(save.isConnected && session) memories('已记住')
    }catch(e){error.textContent=e.message;save.disabled=false;field.readOnly=false}
  },'Check','primary')
  const feedback=element('p','',status)
  feedback.setAttribute('role','status')
  open('家庭记忆',feedback,label,field,hint,error,save,list)
  try{
    const result=await api('memories')
    if(!list.isConnected || !session) return
    list.replaceChildren(...result.memories.map(m=>{
      const item=element('article','memo'),top=element('div','',names[m.author]+' · '+timestamp(m.at))
      if(m.author===session) top.append(button('忘掉',()=>confirmForget(m),'Trash2','danger'))
      item.append(top,element('p','',m.text))
      return item
    }))
    if(!list.hasChildNodes()) list.append(element('p','','还没有添加记忆'))
  }catch(e){list.replaceChildren(element('p','error',e.message),button('重新读取',()=>memories(),'RotateCcw','cancel'))}
}
function settings(){
  if(recording){stopMic();notice()}
  const size=button('大字模式',()=>{
    const follow=bottom()
    const on=document.body.classList.toggle('large')
    try{localStorage.setItem('large',String(on))}catch{}
    setSize()
    updateInput()
    if(follow) scrollDown()
  },'Type','option')
  const value=element('span')
  size.append(value)
  function setSize(){
    const on=document.body.classList.contains('large')
    value.textContent=on?'已开启':'已关闭'
    size.setAttribute('aria-pressed',String(on))
  }
  setSize()
  open('聊天设置',size,button('家庭记忆',()=>memories(),'NotebookPen','option'),
    element('p','','当前身份是'+names[session]+'。服务器保存消息和记忆，仅家庭群共享。要找择好本人，请直接联系他。'),
    element('p','','DeepSeek 只接收本条消息、近期话题类别和家人主动添加的相关记忆，不接收历史原文。朗读使用本机声音。'),
    button('退出本设备',confirmLogout,'LogOut','cancel danger'))
}
$('more').onclick=settings
function confirmLogout(){
  const error=alertBox()
  const logout=button('退出本设备',async()=>{
    logout.disabled=true
    try{await api('logout',{});lock()}
    catch(e){error.textContent='未确认退出。'+e.message;logout.disabled=false}
  },'LogOut','primary danger')
  open('退出本设备？',element('p','','退出后，草稿会清空。下次需要新的配对码才能进入。群聊记录和家庭记忆会保留。'),error,logout,button('取消',settings,null,'cancel'))
}
function lock(msg=''){
  session=false
  generation++
  requests.forEach(controller=>controller.abort())
  clearTimeout(pollTimer)
  clearTimeout(closeTimer)
  syncing=paging=synced=pending=refreshAgain=false
  first=last=0
  current=null
  setRead(false)
  stopMic()
  sheet.close()
  panel.replaceChildren()
  chat.replaceChildren()
  $('portrait').replaceChildren()
  clearFailure()
  $('history').hidden=$('empty').hidden=$('network').hidden=$('pending').hidden=$('latest').hidden=true
  $('older').disabled=false
  $('older').textContent='查看更多消息'
  $('loading').hidden=false
  $('room').hidden=true
  document.body.classList.remove('talking')
  input.value=$('phone').value=$('code').value=''
  notice()
  $('gate').hidden=false
  $('checking').hidden=$('recheck').hidden=true
  $('loginError').textContent=msg
  $('login').hidden=false
  $('enter').disabled=false
  $('enter').textContent='进入家庭群'
}
function enter({me}){
  if(!['dad','mom'].includes(me)) throw new Error('配对信息无效，请重新进入')
  session=me
  $('phone').value=$('code').value=''
  $('gate').hidden=true
  $('room').hidden=false
  document.body.classList.add('talking')
  try{document.body.classList.toggle('large',localStorage.getItem('large')==='true')}catch{}
  $('roomTitle').focus({preventScroll:true})
  updateInput()
  refresh()
}
async function check(){
  const token=generation
  $('recheck').hidden=$('login').hidden=true
  $('checking').hidden=false
  $('checking').textContent='正在检查本机配对…'
  try{
    const result=await api('session')
    if(token===generation) enter(result)
  }catch(e){
    if(token!==generation) return
    if(e.status===401) return lock()
    $('checking').textContent=e.message
    $('recheck').hidden=false
  }
}
$('recheck').onclick=check
$('login').onsubmit=async e=>{
  e.preventDefault()
  const submit=$('enter'), token=generation, error=$('loginError')
  if(submit.disabled) return
  const phone=$('phone').value,code=$('code').value
  if(!/^\d{11}$/.test(phone)){error.textContent='请输入 11 位数字手机号';$('phone').focus();return}
  if(!/^\d{12}$/.test(code)){error.textContent='请输入 12 位数字配对码';$('code').focus();return}
  submit.disabled=true
  submit.textContent='正在配对…'
  error.textContent=''
  try{
    const result=await api('login',{phone,code})
    if(token===generation) await change(()=>{if(token===generation) enter(result)})
  }catch(e){
    if(token===generation){
      error.textContent=e.message
      $('code').value=''
      submit.disabled=false
      submit.textContent='进入家庭群'
    }
  }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){stopReading();if(recording){stopMic();notice()}clearTimeout(pollTimer)}
  else refresh()
})
window.addEventListener('online',refresh)
window.addEventListener('pagehide',()=>lock())
window.addEventListener('pageshow',e=>{if(e.persisted) check()})
check()
