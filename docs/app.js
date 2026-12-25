import { demoReply, topicFor } from './replies.mjs'

const $ = id => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const family = document.documentElement.dataset.site === 'family'
const sheet = $('sheet'), panel = $('panel'), chat = $('chat'), input = $('text'), main = $('main')
const synth = window.speechSynthesis
let autoRead = false, playing, current, recording, timer, session = false, locked = false
let topic = '', turn = 0, failed, closeTimer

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
  use.setAttribute('href','./media/icons.svg#'+name)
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
function scrollDown(smooth=true) {
  main.scrollTo({top:main.scrollHeight,behavior:smooth && !reduced.matches?'smooth':'instant'})
}
main.onscroll = () => { $('latest').hidden = chat.hidden || main.scrollTop + main.clientHeight > main.scrollHeight - 120 }
$('latest').onclick = () => scrollDown()
function resize() {
  const v = window.visualViewport
  if (v && v.scale === 1) {
    document.documentElement.style.setProperty('--vh',v.height+'px')
    document.documentElement.style.setProperty('--top',v.offsetTop+'px')
    if (!chat.hidden && document.activeElement===input) scrollDown(false)
  }
}
window.visualViewport?.addEventListener('resize',resize)
window.visualViewport?.addEventListener('scroll',resize)
resize()
function open(title,...elements) {
  clearTimeout(closeTimer)
  sheet.classList.remove('leaving')
  $('heading').textContent = title
  panel.replaceChildren(...elements)
  if (!sheet.open) sheet.showModal()
  $('close').hidden = locked
  if (locked) panel.querySelector('input')?.focus({preventScroll:true})
  else $('close').focus({preventScroll:true})
}
function close() {
  if (locked || !sheet.open) return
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
  const last=chat.querySelector('.reply:last-child .bubble')
  read(last?.textContent || $('greeting').textContent,last?.nextElementSibling?.firstChild)
  if (autoRead) notice('已开启自动朗读，使用本机声音')
}

function updateInput() {
  const content=!!input.value.trim()
  input.style.height='auto'
  input.style.height=input.scrollHeight+'px'
  $('send').hidden=!!current || !content || !!recording
  $('stop').hidden=!current
  $('mic').hidden=!!current || (content && !recording)
  input.readOnly=!!recording
  if (input.value.length===600) notice('一条最多 600 个字，可以分开发')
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
    open('用语音输入',element('p','','这里没有可用的离线普通话识别。点下面的按钮，再点手机键盘上的麦克风，说完核对一下再发送。'),
      element('p','','键盘听写由手机系统处理。'),button('打开键盘',()=>{sheet.close();input.focus()},'Keyboard','primary'))
  }
  if (!Recognition || !('processLocally' in Recognition.prototype) || !Recognition.available) return explain()
  try {
    const ok=await Recognition.available({langs:['zh-CN'],processLocally:true})
    if (ok!=='available') return explain()
    if (current || sheet.open || recording || input.value.trim()) return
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
    rec.onend=()=>{if(recording===rec){stopMic();notice(input.value?'核对一下，再点箭头发送':'没有听清，再试一次吧')}}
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

function showChat(on) {
  $('intro').hidden=on
  $('chat').hidden=!on
  $('mini').hidden=!on
  document.body.classList.toggle('talking',on)
  $('latest').hidden=true
  main.scrollTop=0
}
function render(kind,text) {
  const row=element('article','row '+kind)
  row.setAttribute('aria-label',kind==='me'?'我':kind==='error'?'提示':'择好 AI 分身')
  if (kind!=='me') {
    const img=element('img')
    img.src='./media/icon.png'
    img.alt=''
    row.append(img)
  }
  const body=element('div'),bubble=element('p','bubble',text),controls=element('div','controls')
  if(kind==='reply') {
    const reader=button('朗读',()=>read(text,reader),'Volume2')
    controls.append(reader)
  }
  if(kind==='wait') {
    if (family) bubble.textContent='思考中'
    bubble.setAttribute('aria-label','正在回复')
    bubble.append(element('b'),element('b'),element('b'))
  }
  body.append(bubble)
  if(kind==='reply'||kind==='error')body.append(controls)
  row.append(body)
  chat.append(row)
  return row
}
async function api(path,data,signal) {
  if (!family) throw new Error('演示版无法联网聊天')
  const response=await fetch('./api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
    credentials:'same-origin',cache:'no-store',redirect:'error',body:JSON.stringify(data),signal})
  const result=await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error || '暂时没连上，请稍后再试'),{status:response.status})
  return result
}
async function send(text,retry=false) {
  if (current || recording || locked || !text.trim()) return
  if (family && !session) return login()
  if (failed) {failed.remove();failed=null}
  const task=new AbortController()
  current=task
  stopReading()
  notice()
  if(!retry) input.value=''
  updateInput()
  if (chat.hidden) await change(()=>showChat(true))
  if(current!==task) return
  if(!retry) render('me',text)
  const wait=render('wait','')
  scrollDown(false)
  const timeout=setTimeout(()=>task.abort('timeout'),52000)
  try {
    let reply
    if (family) reply=(await api('chat',{text,topic},task.signal)).reply
    else {
      await new Promise(resolve=>setTimeout(resolve,520))
      reply=demoReply(text,topic,turn)
    }
    if (current!==task) return
    if (!reply?.trim()) throw new Error('没收到完整回复，请重试')
    wait.remove()
    const row=render('reply',reply)
    if (/想你|想他|想儿子|挂念|想择好|转告|转达|带个话|打电话|不回消息|回家|回来/.test(text) || /问问他本人|给他发微信/.test(reply)) {
      row.querySelector('.controls').append(button('写给择好',()=>draft(text),'NotebookPen'))
    }
    topic=topicFor(text,topic)
    turn++
    if(autoRead)read(reply,row.querySelector('button'))
  } catch(err) {
    if(current!==task) return
    wait.remove()
    const error=task.signal.aborted?'回复超时，请稍后再试':err.status?err.message:'没连上家用服务，检查一下网络再试'
    failed=render('error',error)
    failed.querySelector('.controls').append(button('再试一次',()=>send(text,true),'RotateCcw'))
    if(err.status===401){session=false;login()}
  } finally {
    clearTimeout(timeout)
    if (current===task) {
      current=null
      updateInput()
      scrollDown()
    }
  }
}
function cancel() {
  current?.abort()
  current=null
  chat.querySelector('.wait')?.remove()
  updateInput()
}
$('stop').onclick=()=>{cancel();notice('已停止回复')}
$('composer').onsubmit=e=>{e.preventDefault();send(input.value.trim())}
input.oninput=updateInput
input.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229&&!current){
    e.preventDefault();send(input.value.trim())
  }
}
document.querySelectorAll('.ideas button').forEach(b=>b.onclick=()=>send(b.textContent))

function reset() {
  cancel()
  stopReading()
  stopMic()
  input.value=''
  notice()
  updateInput()
  topic=''
  turn=0
  failed=null
  return change(()=>{chat.replaceChildren();showChat(false)})
}
function confirmReset(){
  open('清空这次聊天？',element('p','','聊天内容和还没发送的文字都会清空，清空后无法恢复。'),
    button('清空聊天',()=>{close();reset()},'Trash2','danger primary'),button('取消',close,null,'cancel'))
}
function draft(text=''){
  const note=element('textarea')
  note.rows=4
  note.maxLength=600
  note.setAttribute('aria-label','写给择好的话，最多 600 个字')
  note.placeholder='把想跟择好说的话写在这里'
  note.value=/想你|想他|想儿子|挂念|想择好/.test(text)?'择好，有点想你了。你有空的时候给家里打个电话吧。':text
  const tip=element('p','','这里只帮你写，复制后要自己去微信粘贴、发送。关掉窗口就会清空草稿。')
  tip.setAttribute('role','status')
  const copy=button('复制到剪贴板',async()=>{
    if(!note.value.trim()){tip.textContent='先写点想说的话吧';note.focus();return}
    try {
      await navigator.clipboard.writeText(note.value.trim())
      tip.textContent='已复制。打开微信，找到择好，长按输入框粘贴后发送。'
    }catch{note.focus();note.select();tip.textContent='自动复制不了，选中文字后点复制，再去微信粘贴。'}
  },'Copy','primary')
  open('写给择好',note,tip,copy)
}
function settings(){
  if(recording){stopMic();notice()}
  const size=button('大字模式',()=>{document.body.classList.toggle('large');settings();updateInput()},'Type','option')
  size.append(element('span','',document.body.classList.contains('large')?'已开启':'已关闭'))
  const children=[size,button('写给择好',()=>draft(),'NotebookPen','option')]
  if(!chat.hidden || input.value) children.push(button('清空聊天',confirmReset,'Trash2','option danger'))
  const info=family?'择好的 AI 分身，无法转达消息。当前这条消息和话题类别会发给 DeepSeek，页面刷新后本页记录清空。':'这里是择好的 AI 分身演示。回复是预先写好的，择好本人收不到消息。刷新页面就会清空聊天。'
  children.push(element('p','',info),element('p','','插画头像和设备朗读都由系统生成。要找择好本人，请直接打电话或发微信。'))
  if (family) children.push(button('退出家用版',logout,'LogOut','cancel'))
  open('聊天设置',...children)
}
$('more').onclick=settings
function login() {
  locked=true
  const form=element('form'),code=element('input'),label=element('label','','家人口令')
  code.type='password'
  code.id='passcode'
  label.htmlFor=code.id
  code.autocomplete='current-password'
  code.required=true
  code.maxLength=128
  const error=element('div','warning')
  error.setAttribute('role','alert')
  const submit=element('button','primary','进入聊天')
  form.append(label,code,error,submit)
  form.onsubmit=async e=>{
    e.preventDefault()
    if(submit.disabled)return
    submit.disabled=true
    error.textContent=''
    try {
      await api('login',{code:code.value})
      session=true;locked=false;close()
    } catch(err) {error.textContent=err.status?err.message:'暂时无法连接家用服务'}
    finally {code.value='';submit.disabled=false}
  }
  open('择好 · 家用版',element('p','','这里由 AI 分身回复。发送时，本条文字和话题类别将交给 DeepSeek 处理。请勿输入密码、银行卡号或其他隐私。'),form)
}
async function logout() {
  session=false
  setRead(false)
  const ending=api('logout',{}).catch(()=>null)
  await reset()
  login()
  if(!await ending) panel.prepend(element('p','warning','网络异常，当前页面已锁定。请关闭页面后清除网站数据。'))
}
if (family) {
  $('status').textContent='家用版 · DeepSeek 思考模式 · AI 回复'
  login()
}
window.addEventListener('pagehide',()=>{
  clearTimeout(closeTimer)
  sheet.close()
  panel.replaceChildren()
  setRead(false)
  stopMic()
  cancel()
  notice()
  chat.replaceChildren()
  input.value=''
  updateInput()
  topic=''
  turn=0
  failed=null
  showChat(false)
})
window.addEventListener('pageshow',e=>{if(e.persisted && family){session=false;login()}})
updateInput()
