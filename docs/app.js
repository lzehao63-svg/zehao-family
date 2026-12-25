import { demoReply, topicFor } from './replies.mjs'

const $ = id => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const sheet = $('sheet'), panel = $('panel'), chat = $('chat'), input = $('text'), main = $('main')
const synth = window.speechSynthesis
let autoRead = false, playing, current, recording, timer
let topic = '', turn = 0, closeTimer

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
  row.setAttribute('aria-label',kind==='me'?'我':'择好 AI 分身')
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
    bubble.setAttribute('aria-label','正在回复')
    bubble.append(element('b'),element('b'),element('b'))
  }
  body.append(bubble)
  if(kind==='reply')body.append(controls)
  row.append(body)
  chat.append(row)
  return row
}
async function send(text) {
  if (current || recording || !text.trim()) return
  const task = {}
  current = task
  stopReading()
  notice()
  input.value=''
  updateInput()
  if (chat.hidden) await change(()=>{if(current===task) showChat(true)})
  if (current!==task) return
  render('me',text)
  const wait=render('wait','')
  scrollDown(false)
  task.timer=setTimeout(()=>{
    if(current!==task) return
    current=null
    wait.remove()
    const reply=demoReply(text,topic,turn)
    topic=topicFor(text,topic)
    turn++
    const row=render('reply',reply)
    updateInput()
    scrollDown()
    if(autoRead) read(reply,row.querySelector('button'))
  },520)
}
function cancel() {
  clearTimeout(current?.timer)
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
  return change(()=>{chat.replaceChildren();showChat(false)})
}
function confirmReset(){
  open('清空这次聊天？',element('p','','聊天内容和还没发送的文字都会清空，清空后无法恢复。'),
    button('清空聊天',()=>{close();reset()},'Trash2','danger primary'),button('取消',close,null,'cancel'))
}
function settings(){
  if(recording){stopMic();notice()}
  const state=element('span')
  const size=button('大字模式',()=>{
    document.body.classList.toggle('large')
    updateSize()
    updateInput()
  },'Type','option')
  function updateSize(){
    const large=document.body.classList.contains('large')
    size.setAttribute('aria-pressed',String(large))
    state.textContent=large?'已开启':'已关闭'
  }
  size.append(state)
  updateSize()
  const children=[size]
  if(!chat.hidden || input.value) children.push(button('清空聊天',confirmReset,'Trash2','option danger'))
  children.push(element('p','','这是公开演示，和家庭群不互通。消息只在本页显示，刷新就会清空。'))
  open('聊天设置',...children)
}
$('more').onclick=settings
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
  showChat(false)
})
updateInput()
