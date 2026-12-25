const $ = id => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const sheet = $('sheet'), panel = $('panel'), chat = $('chat'), input = $('text'), main = $('main')
const synth = window.speechSynthesis
let playing, current, recording, timer, session = false
let failed, closeTimer, pollTimer, generation=0, first=0, last=0, synced=false, syncing=false, paging=false, pending=false

const readOnly=()=>session==='viewer'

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
  use.setAttribute('href','media/icons.svg#'+name)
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
  sheet.classList.remove('leaving','viewer');delete sheet.dataset.image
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
    sheet.classList.remove('leaving','viewer');delete sheet.dataset.image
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
const demo=window.ZEHAO_DEMO
if(demo)$('demo').hidden=false
let speech={}, speakingMode=false, working=false, dictating=false, cloudVoice=false
const voice=demo?null:window.familyVoice
const live=demo?null:window.familyLive
const tools=live?createCloudTools(live):null
function stopReading(){
  const previous=playing
  if(!previous)return
  playing=null
  if(previous.utt){
    previous.btn.classList.remove('reading')
    synth.cancel()
  }else{
    previous.player.stop()
    previous.reset()
  }
}
function readSystem(btn){
  if(recording || !session || document.hidden)return
  stopReading()
  const voices=synth?.getVoices().filter(v=>v.localService && /^(zh|cmn)/i.test(v.lang)) || []
  if(!voices.length || !window.SpeechSynthesisUtterance){
    notice('没有可用的本机中文声音，请先在系统设置里下载。',4600)
    return
  }
  const utt=new SpeechSynthesisUtterance(btn.textContent)
  utt.voice=voices.find(v=>/CN|Hans/i.test(v.lang))||voices[0]
  utt.lang=utt.voice.lang
  playing={btn,utt}
  btn.classList.add('reading')
  utt.onend=()=>{if(playing?.utt===utt)stopReading()}
  utt.onerror=()=>{
    if(playing?.utt===utt){stopReading();notice('请检查设备的语音设置')}
  }
  try{synth.speak(utt)}catch{utt.onerror()}
}
synth?.getVoices()
function mode(on,asText=false){
  speakingMode=on
  dictating=on&&asText
  const useHold=cloudVoice&&on&&!asText
  if(cloudVoice)tools.mode(on,asText)
  else if(on && speech.asr && voice)notice('录音会发到家用 Mac 转文字，核对后手动发送。每次最多 28 秒。',0)
  else if(!on && !recording && $('notice').textContent.startsWith('录音会发到'))notice()
  $('mic').title=on?'切换到键盘':cloudVoice?'切换到语音消息':'切换到语音输入'
  $('mic').setAttribute('aria-label',$('mic').title)
  $('mic').replaceChildren(icon(on?'Keyboard':'AudioLines'))
  input.hidden=on
  $('record').hidden=!on||useHold
  $('record').textContent='点一下 说话'
  updateInput()
}
function stopMic(){
  const rec=recording
  recording=null
  if(rec===live && live)tools.cancel()
  else if(rec===voice && voice)voice.cancel()
  else rec?.abort()
  working=false
  mode(false)
  notice()
}
function recognized(text){
  recording=null
  working=false
  input.value=(input.value+text).slice(0,600)
  mode(false)
  notice(text?'核对一下，再点发送':'没有听清，再试一次吧')
}
function voiceHint(){
  mode(false)
  if(!session || sheet.open)return
  open('用语音输入',element('p','','当前没有可用的语音识别服务。可以用手机键盘上的麦克风，说完核对一下再发送。键盘听写由手机系统处理。'),
    button('打开键盘',()=>{sheet.close();input.focus()},'Keyboard','primary'))
}
async function listen(){
  if(working || current || !session || readOnly())return
  if(recording){
    if(recording!==voice)return recording.stop()
    working=true
    $('record').textContent='正在转成文字…'
    try{
      const text=await voice.finish()
      if(recording===voice)recognized(text)
    }catch{if(recording===voice){stopMic();notice('识别失败，请检查麦克风或使用键盘输入')}}
    return
  }
  stopReading()
  try{
    if(speech.asr && voice){
      working=true
      recording=voice
      $('record').textContent='正在打开麦克风…'
      updateInput()
      await voice.start()
      if(recording!==voice)return voice.cancel()
      working=false
    }else{
      const Recognition=window.SpeechRecognition || window.webkitSpeechRecognition
      if(!Recognition?.available || !('processLocally' in Recognition.prototype))return voiceHint()
      if(await Recognition.available({langs:['zh-CN'],processLocally:true})!=='available')return voiceHint()
      if(!session||readOnly()||!speakingMode||sheet.open||recording)return
      const rec=recording=new Recognition()
      rec.lang='zh-CN'
      rec.processLocally=true
      rec.interimResults=true
      let text=''
      rec.onresult=e=>{text=Array.from(e.results,r=>r[0].transcript).join('')}
      rec.onend=()=>{if(recording===rec)recognized(text)}
      rec.onerror=()=>{if(recording===rec){stopMic();notice('没有听清或麦克风未授权，可以直接打字。')}}
      rec.start()
    }
    $('record').textContent='正在听，点一下结束'
    updateInput()
  }catch{stopMic();voiceHint()}
}
$('mic').onclick=()=>{
  if(readOnly())return
  if(recording||speakingMode){stopMic();input.focus();return}
  tray(false)
  mode(true)
}
$('record').onclick=listen
window.addEventListener('voice-limit',()=>{if(voice && recording===voice && !working)listen()})

// Display names belong to the viewer. Stored author IDs and message text stay unchanged.
const avatarInitial = {dad:'爸',mom:'妈',ai:'儿'}
const relativeName = {dad:'老公',mom:'老婆',ai:'儿子'}
const viewerName = {dad:'爸爸',mom:'妈妈',ai:'儿子'}
function displayName(author){
  if(readOnly())return viewerName[author]
  return author===session?'我':relativeName[author]
}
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
  if(demo)return demo.api(path,data)
  const controller=new AbortController()
  requests.add(controller)
  const timeout=setTimeout(()=>controller.abort(),(path==='chat'||path==='image'||path==='voice-message')?62000:13000)
  try{
    const response=await fetch('./api/'+path,{method:data?'POST':'GET',credentials:'same-origin',
      mode:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,
      headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined})
    const result=await response.json().catch(()=>null)
    if(controller.signal.aborted) throw new Error()
    if(!response.ok){
      if(response.status===401 && session) lock('登录已过期，请重新输入手机号。')
      throw Object.assign(new Error(result?.error || '暂时无法完成，请稍后重试'),{status:response.status})
    }
    if(!result) throw new Error()
    return result
  }catch(e){
    if(e.status) throw e
    throw new Error('暂时没连上，请检查网络再试')
  }finally{clearTimeout(timeout);requests.delete(controller)}
}

function viewer(src,title,controls=[]){
  const img=element('img','fullImage')
  img.alt=title
  img.onerror=()=>{img.replaceWith(element('p','','图片暂时无法查看'))}
  img.src=src
  img.onclick=close
  open(title,img,...controls)
  sheet.classList.add('viewer')
}
// Only the signed-in family page can request these images. Reuse one
// transient object URL per person for the room, history, settings and calls.
let showPortraits=false
const portraitUrls=new Map()
function clearPortraits(){
  showPortraits=false
  for(const entry of portraitUrls.values())if(entry.url)URL.revokeObjectURL(entry.url)
  portraitUrls.clear()
}
function familyImage(img,author){
  if(!showPortraits){
    if(author==='ai')img.src='./api/avatar'
    return
  }
  let entry=portraitUrls.get(author)
  if(!entry){
    const controller=new AbortController(),token=generation
    const timeout=setTimeout(()=>controller.abort(),15000)
    requests.add(controller)
    entry={}
    portraitUrls.set(author,entry)
    entry.ready=fetch('./api/avatar?who='+author,{credentials:'same-origin',cache:'no-store',mode:'same-origin',redirect:'error',signal:controller.signal})
      .then(async response=>{
        if(response.status===401&&token===generation&&session)lock('登录已过期，请重新输入手机号。')
        if(!response.ok||response.headers.get('Content-Type')!=='image/jpeg')throw Error()
        const data=await response.blob()
        if(controller.signal.aborted||!session||generation!==token||portraitUrls.get(author)!==entry)throw Error()
        entry.url=URL.createObjectURL(data)
        return entry.url
      }).catch(()=>{if(portraitUrls.get(author)===entry)portraitUrls.delete(author)})
      .finally(()=>{clearTimeout(timeout);requests.delete(controller)})
  }
  const show=url=>{if(url&&portraitUrls.get(author)===entry)img.src=url;else img.remove()}
  if(entry.url)show(entry.url)
  else entry.ready.then(show)
}
function avatar(author){
  const photo=showPortraits||author==='ai'
  const el=element(photo?'button':'div','avatar '+author,avatarInitial[author])
  if(photo){
    const img=element('img')
    img.alt=''
    img.onerror=()=>img.remove()
    img.onload=()=>img.classList.add('ready')
    if(demo)img.src=demo.avatar
    else familyImage(img,author)
    const title=displayName(author)
    el.type='button'
    el.setAttribute('aria-label','查看'+title+'头像')
    el.onclick=()=>{if(img.src&&img.naturalWidth)viewer(img.src,title);else notice('头像加载中，请稍后再试')}
    el.append(img)
  }else el.setAttribute('aria-hidden','true')
  return el
}
function timestamp(at){
  const d=new Date(at),today=new Date()
  const time=d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
  if(d.toDateString()===today.toDateString()) return time
  return d.toLocaleDateString('zh-CN',{year:d.getFullYear()===today.getFullYear()?undefined:'numeric',month:'numeric',day:'numeric'})+' '+time
}
function markTimes(){
  let prev=0
  for(const row of chat.children){
    const at=Number(row.dataset.at)
    row.firstChild.hidden=!!prev && at-prev<300000
    prev=at
  }
}
function actionFor(btn){
  if(recording)return
  const actions=[]
  if(navigator.clipboard)actions.push(button('复制',async()=>{
    try{await navigator.clipboard.writeText(btn.textContent);notice('已复制')}
    catch{notice('复制失败，请检查浏览器权限')}
    close()
  },'Copy','choice'))
  const reading=playing?.btn===btn
  actions.push(button(reading?'停止系统朗读':'用系统声音朗读',()=>{
    close()
    if(reading){if(playing?.btn===btn)stopReading()}
    else readSystem(btn)
  },reading?'Square':'Volume2','choice'))
  open('消息',...actions)
}
function removed(id){
  const row=chat.querySelector('[data-id="'+Number(id)+'"] .photo')
  if(!row)return
  row.replaceWith(element('p','deleted','图片已删除'))
  if(sheet.open && sheet.dataset.image===String(id)){close();notice('图片已删除')}
}
function viewPhoto(src,id,own){
  const actions=[]
  if(own && !readOnly()){
    const remove=button('删除图片',()=>{
      const error=alertBox(), confirm=button('确认删除',async()=>{
        confirm.disabled=true
        try{await api('remove-image',{id});removed(id);if(confirm.isConnected)close()}
        catch(e){confirm.disabled=false;error.textContent=e.message}
      },null,'primary danger')
      open('删除图片？',element('p','','删除后家人也看不到了。'),error,confirm,button('取消',()=>viewPhoto(src,id,own),null,'cancel'))
      sheet.dataset.image=id
    },'Trash2','remove')
    actions.push(remove)
  }
  viewer(src,'查看图片',actions)
  sheet.dataset.image=id
}
function textBubble(id,text,author){
  const bubble=element('button','bubble',text)
  bubble.dataset.id=id
  if(author==='ai')bubble.dataset.ai='yes'
  bubble.title='复制或用系统声音朗读'
  bubble.setAttribute('aria-haspopup','dialog')
  let hold
  function menu(){
    clearTimeout(hold)
    if(bubble.isConnected && !sheet.open && !document.hidden)actionFor(bubble)
  }
  bubble.onclick=menu
  bubble.oncontextmenu=e=>{e.preventDefault();menu()}
  bubble.onpointerdown=e=>{
    if(e.pointerType==='mouse' || !e.isPrimary)return
    hold=setTimeout(menu,500)
    bubble.onpointermove=move=>{
      if(Math.hypot(move.clientX-e.clientX,move.clientY-e.clientY)>9)clearTimeout(hold)
    }
  }
  bubble.onpointerup=bubble.onpointercancel=bubble.onpointerleave=()=>clearTimeout(hold)
  return bubble
}
// This controller is only bundled with the private family page. A server
// capability, not microphone access, decides whether to show its controls.
function createCloudTools(audio){
  const hold=$('hold'),overlay=$('holding'),hint=$('holdHint')
  const screen=$('callScreen'),status=$('callStatus'),prompt=$('callPrompt')
  const start=$('callStart'),mute=$('callMute'),hang=$('callEnd')
  let capture,connection,closeTask,explained=false
  const clock=sec=>String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')
  const active=()=>cloudVoice&&session&&!readOnly()&&!document.hidden
  const setIcon=(control,name,label)=>{
    const span=control.firstElementChild
    span.replaceChildren(icon(name))
    control.replaceChildren(span,label)
  }
  const privacy=()=>button('语音和隐私',()=>{
    open('语音和隐私',
      element('p','','发到群里的语音会保存，三个人都能听。语音输入先转成文字，点发送才进群。'),
      element('p','','语音通话接通儿子的 AI 分身。通话不发到群里，也不保存通话录音。'),
      element('p','','语音先由 Cloudflare 转文字，识别失败时由 DeepSeek 转写。文字可交给 DeepSeek 生成回复。爸妈的声音只用来聊天，不用来合成声音。'),
      ...(window.familyTone?.enabled?[element('p','','新回复由 DeepSeek 读出，手机再用合成短句调整音色。首次约下载 48 MB，省流量模式下请看文字。')]:[]),
      button('返回设置',settings,null,'cancel'))
  },'LockKeyhole','option')
  function mode(on,asText){
    hold.hidden=!on||asText
    if(on&&asText)notice('最多 28 秒，核对后再发送。Cloudflare 转文字，识别失败时由 DeepSeek 转写。',5200)
    else if(on&&!explained)notice('语音发到群里，三个人都能听。Cloudflare 转文字，识别失败时由 DeepSeek 转写。AI 会回复，不会模仿爸妈的声音。',8200)
    else if($('notice').textContent.startsWith('语音发到群里')||$('notice').textContent.startsWith('最多 28 秒'))notice()
  }
  function update(){
    hold.disabled=!!current||!synced
    $('call').disabled=!!current||!!recording||!synced
  }
  function cancel(){
    if(!capture)return
    const h=capture
    capture=null
    clearInterval(h.timer)
    if(recording===audio)recording=null
    audio.cancel()
    overlay.hidden=true
    overlay.classList.remove('discard')
    overlay.style.removeProperty('--level')
    hold.classList.remove('listening')
    hold.textContent='按住 说话'
    if(h.pointer!==null&&hold.hasPointerCapture?.(h.pointer))hold.releasePointerCapture(h.pointer)
    updateInput()
  }
  function discard(){
    cancel()
    notice('已取消录音',1400)
  }
  function describe(h){
    if(h!==capture)return
    overlay.classList.toggle('discard',!!h.discard)
    $('holdCancel').hidden=!h.tap
    hint.textContent=h.discard?'松开取消':!h.ready?'正在打开麦克风…':h.wav?'已录满 25 秒':h.tap?'说完后点发送':'松开发送，上滑取消'
    hold.textContent=h.discard?'松开取消':h.tap?'点一下 发送':'松开 发送'
  }
  function failedCapture(h,e){
    if(h!==capture)return
    cancel()
    if(active())notice(e?.message||'录音失败，请再试一次',5100)
  }
  async function finish(h,limit=false){
    if(h!==capture||h.finishing)return
    if(!active()||h.discard)return discard()
    if(!h.ready){
      cancel()
      notice('请允许使用麦克风后，再按住说话')
      return
    }
    h.finishing=true
    clearInterval(h.timer)
    try{
      const wav=h.wav||await audio.finish()
      if(capture!==h||!active())return
      if(limit&&h.tap){
        h.wav=wav
        h.finishing=false
        $('holdTime').textContent='00:25'
        describe(h)
        return
      }
      cancel()
      send({wav,nonce:nonce()})
    }catch(e){failedCapture(h,e)}
  }
  function begin(pointer=null){
    if(!active()||connection||screen.open||current||recording||!synced)return
    if(failed)return notice('请先处理底部的重试提示')
    stopReading()
    notice()
    const h=capture={pointer,pressed:performance.now(),tap:pointer===null}
    recording=audio
    overlay.hidden=false
    $('holdTime').textContent='00:00'
    hold.classList.add('listening')
    describe(h)
    updateInput()
    audio.start({
      onLevel:value=>{if(h===capture)overlay.style.setProperty('--level',value)},
      onLimit:()=>finish(h,true),
      onError:e=>failedCapture(h,e)
    }).then(()=>{
      if(h!==capture)return
      h.ready=true
      explained=true
      const since=performance.now()
      h.timer=setInterval(()=>{
        $('holdTime').textContent=clock(Math.min(25,Math.floor((performance.now()-since)/1000)))
      },250)
      describe(h)
    }).catch(e=>failedCapture(h,e))
  }
  hold.oncontextmenu=e=>e.preventDefault()
  hold.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||!active())return
    e.preventDefault()
    if(!capture)begin(e.pointerId)
    else if(capture.tap&&capture.pointer===null)capture.pointer=e.pointerId
    if(capture?.pointer===e.pointerId)hold.setPointerCapture(e.pointerId)
  }
  function moving(e){
    if(capture?.pointer!==e.pointerId)return
    const rect=hold.getBoundingClientRect()
    const leaving=e.clientY<rect.top-28||e.clientY>rect.bottom+48||e.clientX<rect.left-38||e.clientX>rect.right+38
    if(leaving!==!!capture.discard){capture.discard=leaving;describe(capture)}
  }
  hold.onpointermove=moving
  hold.onpointerup=e=>{
    if(capture?.pointer!==e.pointerId)return
    moving(e)
    const h=capture
    h.pointer=null
    if(h.discard)return discard()
    if(!h.tap&&performance.now()-h.pressed<300){
      h.tap=true
      describe(h)
    }else finish(h)
  }
  hold.onpointercancel=hold.onlostpointercapture=e=>{
    if(capture?.pointer===e.pointerId)discard()
  }
  hold.onclick=e=>{
    // Keyboard, switch control, screen reader or an older WebView.
    if(e.detail&&window.PointerEvent)return
    if(!capture)begin()
    else if(capture.tap)finish(capture)
  }
  $('holdCancel').onclick=discard
  window.addEventListener('keydown',e=>{if(capture&&e.key==='Escape')discard()})

  function view(state){
    const labels={
      ready:'',connecting:'正在接通…',listening:'请说话',thinking:'正在想…',speaking:'正在说话',
      muted:'麦克风已关闭',missed:'没听清，请再说一遍',text:'这句请看文字',error:'通话中断'
    }
    status.textContent=labels[state]||''
    screen.dataset.state=state
    if(state!=='listening')screen.style.removeProperty('--level')
  }
  function buttons(inCall,retry=false){
    mute.hidden=!inCall
    start.hidden=inCall
    setIcon(start,'Phone',retry?'重新连接':'开始通话')
    setIcon(hang,inCall?'PhoneOff':'X',inCall?'挂断':'取消')
    hang.classList.toggle('ending',inCall)
    mute.setAttribute('aria-pressed','false')
    setIcon(mute,'Mic','静音')
    mute.disabled=true
    $('callTime').hidden=!inCall
    $('callTime').textContent='00:00'
  }
  function end(immediate=false){
    const c=connection
    connection=null
    clearInterval(c?.timer)
    if(c)audio.hangup()
    if(!screen.open)return
    clearTimeout(closeTask)
    const closeScreen=()=>{
      screen.close()
      screen.classList.remove('leaving')
      $('callPortrait').replaceChildren()
      $('callHeard').textContent=$('callReply').textContent=prompt.textContent=''
      if(active())$('plus').focus({preventScroll:true})
    }
    if(immediate||document.hidden||reduced.matches||!session)closeScreen()
    else{
      screen.classList.add('leaving')
      closeTask=setTimeout(closeScreen,160)
    }
  }
  function retry(c,error){
    if(c!==connection)return
    if(error.status===401)return lock('登录已过期，请重新输入手机号。')
    connection=null
    clearInterval(c.timer)
    audio.hangup()
    buttons(false,true)
    view('error')
    prompt.textContent=error.message||'没有接通，请稍后再试'
    // Keep the last caption readable if audio decoding or playback failed.
    screen.querySelector('.callTranscript').scrollTop=0
    start.focus({preventScroll:true})
  }
  function showCall(){
    if(!active()||current||recording||screen.open||sheet.open||!synced)return
    tray(false)
    stopReading()
    const img=element('img')
    img.alt=''
    img.onerror=()=>img.remove()
    familyImage(img,'ai')
    $('callPortrait').replaceChildren('儿',img)
    view('ready')
    prompt.textContent='和儿子的 AI 分身通话，不留通话录音。由 Cloudflare 或 DeepSeek 转写。'+(window.familyTone?.enabled?'首次使用新语音约下载 48 MB。':'')
    buttons(false)
    screen.showModal()
    start.focus({preventScroll:true})
  }
  function connect(){
    if(!active()||connection||!screen.open||screen.classList.contains('leaving'))return
    const c=connection={}
    buttons(true)
    $('callHeard').textContent=$('callReply').textContent=prompt.textContent=''
    view('connecting')
    hang.focus({preventScroll:true})
    audio.call({
      greet:true,
      onState:state=>{
        if(connection!==c)return
        view(state)
        if(!c.timer&&state!=='connecting'){
          mute.disabled=false
          const since=performance.now()
          c.timer=setInterval(()=>$('callTime').textContent=clock(Math.floor((performance.now()-since)/1000)),500)
        }
      },
      onTurn:turn=>{
        if(connection!==c)return
        $('callHeard').textContent=turn.heard||''
        $('callReply').textContent=turn.text||''
        if(!turn.audio)prompt.textContent='这句请看文字'
        else prompt.textContent=''
        screen.querySelector('.callTranscript').scrollTop=0
      },
      onLevel:value=>{if(connection===c)screen.style.setProperty('--level',value)},
      onEnd:()=>{if(connection===c)end()},
      onError:e=>retry(c,e)
    }).catch(e=>retry(c,e))
  }
  $('call').onclick=showCall
  screen.oncancel=e=>{e.preventDefault();end()}
  start.onclick=connect
  hang.onclick=()=>end()
  mute.onclick=()=>{
    if(!connection||mute.disabled)return
    const muted=audio.mute(mute.getAttribute('aria-pressed')!=='true')
    mute.setAttribute('aria-pressed',String(muted))
    setIcon(mute,muted?'MicOff':'Mic',muted?'取消静音':'静音')
  }
  function configure(enabled){
    cancel()
    end(true)
    explained=false
    $('call').hidden=$('voiceCapture').hidden=!enabled||readOnly()
    hold.hidden=true
    $('mic').title=enabled?'切换到语音消息':'切换到语音输入'
    $('mic').setAttribute('aria-label',$('mic').title)
  }
  return {configure,mode,update,privacy,cancel,end}
}

function voiceBubble(content,id,text,author,player,duration){
  const controls=element('div','voiceControls')
  const play=button('',togglePlay,null,'bubble voiceClip')
  const toggle=button('看文字',()=>expand(transcript.hidden),null,'showText')
  const transcript=textBubble(id,text,author)
  const canRead=!!text&&text!=='语音消息'
  toggle.hidden=!canRead
  transcript.id='transcript-'+id
  transcript.classList.add('transcript')
  transcript.hidden=true
  toggle.setAttribute('aria-controls',transcript.id)
  toggle.setAttribute('aria-expanded','false')
  play.setAttribute('aria-live','polite')
  controls.append(play,toggle)
  content.append(controls,transcript)
  let seconds=Number.isFinite(duration)&&duration>0?Math.ceil(duration)+'秒':''
  const name=displayName(author)
  const loading=player===voice?'合成中':'加载中'
  function expand(show){
    const follow=bottom()
    if(!show && playing?.btn===transcript)stopReading()
    transcript.hidden=!show
    toggle.setAttribute('aria-expanded',String(show))
    toggle.textContent=show?'收起':'看文字'
    if(follow)scrollDown()
    else updateLatest()
  }
  function state(value){
    play.dataset.state=value
    const [symbol,label,description]={
      idle:['Volume2',seconds||'播放','播放'+name+'的语音 '+seconds],
      loading:['LoaderCircle',loading+' · 停止',loading+'，点击停止'],
      playing:['Square','停止 '+seconds,'停止播放'+name+'的语音'],
      error:['RotateCcw','播放失败，重试','播放失败，重试'+name+'的语音']
    }[value]
    play.replaceChildren(icon(symbol),label)
    play.setAttribute('aria-label',description)
  }
  async function togglePlay(){
    if(recording)return notice('请先结束语音输入')
    const same=playing?.btn===play
    stopReading()
    if(same || !session || document.hidden)return
    const current=playing={btn:play,player,reset:()=>state('idle')}
    state('loading')
    try{
      await player.play(id,duration=>{
        if(playing!==current)return
        seconds=Number.isFinite(duration)&&duration>0?Math.ceil(duration)+'秒':''
        state('playing')
      })
      if(playing===current)stopReading()
    }catch(e){
      if(playing!==current)return
      if(e.status===401)return lock('登录已过期，请重新输入手机号。')
      playing=null
      state('error')
      if(canRead)expand(true)
    }
  }
  state('idle')
}
function message({id,text,author,at,image,voice:isVoice,audio,seconds,retryNonce},animate){
  const own=author===session, row=element('article','row'+(own?' me':'')+(animate?' new':''))
  row.dataset.id=id
  row.dataset.at=at
  const content=element('div','content')
  const time=element('time','',timestamp(at))
  time.dateTime=new Date(at).toISOString()
  if(!own)content.append(element('div','byline',displayName(author)))
  if(image){
    const photo=element('button','photo'), img=element('img')
    img.alt=displayName(author)+'发的图片'
    img.decoding='async'
    img.loading='lazy'
    img.src=demo?demo.image(id):'./api/image/'+id
    img.onerror=()=>{photo.textContent='图片不可用'}
    img.onload=()=>{
      const follow=bottom()
      photo.style.aspectRatio=String(Math.max(.55,Math.min(2,img.naturalWidth/img.naturalHeight)))
      if(follow)scrollDown()
    }
    photo.setAttribute('aria-label','放大'+img.alt)
    photo.append(img)
    photo.onclick=()=>viewPhoto(img.src,id,own)
    content.append(photo)
  }else if(cloudVoice && audio===true)voiceBubble(content,id,text,author,live,seconds)
  else if(text==='图片已删除') content.append(element('p','deleted',text))
  else if(!readOnly() && !demo && voice && author==='ai' && isVoice===true)voiceBubble(content,id,text,author,voice)
  else content.append(textBubble(id,text,author))
  if(own && retryNonce && !readOnly()){
    const again=button('重试回复',async()=>{
      if(current||recording||!synced)return
      if(failed){notice('请先处理底部的重试提示');return}
      again.disabled=true
      try{
        if(await send({text,nonce:retryNonce},null,true))again.hidden=true
      }finally{again.disabled=false}
    },'RotateCcw','retryReply')
    again.setAttribute('aria-label','让分身重新回复这条消息')
    content.append(again)
  }
  row.setAttribute('aria-label',displayName(author))
  row.append(time,avatar(author),content)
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
      markTimes()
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
    $('chatOnly').hidden=!data.chatOnly
    if(!first && !readOnly()){
      $('empty').querySelector('h2').textContent=data.chatOnly?'还没有消息':'爸 妈'
      $('empty').querySelector('p').textContent=data.chatOnly?'发句话给家里人吧':'你俩干啥呢'
    }
    const follow=!synced||bottom(), items=data.messages.filter(m=>m.id>last)
    const batch=items.map(m=>message(m,synced))
    $('network').hidden=true
    $('loading').hidden=true
    if(!last) $('older').hidden=!data.hasMore
    if(items.length){
      if(!first) first=items[0].id
      last=items.at(-1).id
      chat.append(...batch)
      markTimes()
      if(!follow) $('latest').lastElementChild.textContent='有新消息'
      if(synced && data.hasMore && items.length>=40) delay=0
    }
    data.removedImages?.forEach(removed)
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
function tray(show){
  if(readOnly() && show)return
  const follow=bottom()
  $('tray').hidden=!show
  $('plus').setAttribute('aria-expanded',String(show))
  if(show){input.blur();mode(false)}
  if(follow)scrollDown()
}
$('plus').onclick=()=>tray($('tray').hidden)
$('talk').onclick=()=>{tray(false);mode(true,true)}
$('notes').onclick=()=>{tray(false);memories()}
$('photo').onclick=$('pick').onclick=()=>{if(!readOnly())$('library').click()}
$('take').onclick=()=>{if(!readOnly())$('camera').click()}
input.onfocus=main.onpointerdown=()=>{if(!$('tray').hidden)tray(false)}
async function prepare(file){
  if(!file||!session || readOnly() || recording || current)return
  tray(false)
  if(file.size>30*1024*1024 || !/^image\/(png|jpeg|webp|heic|heif|avif|gif|bmp)$/i.test(file.type))
    return notice('请选择 30 MB 以内的照片')
  const token=generation, source=new Image(), url=URL.createObjectURL(file)
  notice('正在处理照片…',0)
  try{
    source.src=url
    await source.decode()
    if(!source.naturalWidth||source.naturalHeight*source.naturalWidth>64000000)throw Error()
    const canvas=document.createElement('canvas')
    const ratio=Math.min(1,1600/Math.max(source.naturalWidth,source.naturalHeight))
    let jpeg
    for(const quality of [.88,.76,.65,.58]){
      const scale=ratio*(quality<.7?.73:1)
      canvas.width=Math.max(1,Math.round(source.naturalWidth*scale))
      canvas.height=Math.max(1,Math.round(source.naturalHeight*scale))
      const ctx=canvas.getContext('2d',{alpha:false})
      ctx.fillStyle='white'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(source,0,0,canvas.width,canvas.height)
      jpeg=canvas.toDataURL('image/jpeg',quality)
      if(jpeg.length<680000)break
    }
    if(!jpeg?.startsWith('data:image/jpeg;base64,')||jpeg.length>=680000)throw Error()
    if(token!==generation||!session)return
    notice()
    const preview=element('img','preview')
    preview.src=jpeg
    preview.alt='待发送的照片'
    const confirm=button('发送',()=>{
      if(current||failed||!synced){close();notice('请先处理上一条消息，再重新选择照片');return}
      close()
      send(null,jpeg)
    },null,'primary')
    open('发送图片',preview,element('p','',demo?'仅在本页模拟发送，不上传照片。':'压缩后保存在家庭群，家人都能看到。AI 看不到照片。'),confirm,button('取消',close,null,'cancel'))
  }catch{
    if(token===generation)notice('这张照片无法处理，请换张照片或截图再试')
  }finally{URL.revokeObjectURL(url)}
}
for(const id of ['library','camera']) $(id).onchange=e=>{
  const file=e.target.files[0]
  e.target.value=''
  prepare(file)
}
input.onpaste=e=>{
  const file=e.clipboardData?.files[0]
  if(file&&!current&&!recording){e.preventDefault();prepare(file)}
}
function fitText(){
  if(input.hidden)return
  input.style.height='auto'
  input.style.height=input.scrollHeight+'px'
}
let fieldWidth
if(window.ResizeObserver)new ResizeObserver(([entry])=>{
  const width=entry.contentRect.width
  if(width && width!==fieldWidth){fieldWidth=width;fitText()}
}).observe(input)
function updateInput(){
  if(readOnly())return
  const follow=bottom(), content=!!input.value.trim()
  $('mic').disabled=!synced || !!current
  $('send').hidden=speakingMode||!content
  $('send').disabled=!!current || !synced || !content
  $('send').textContent=current?'稍候':'发送'
  $('plus').hidden=!$('send').hidden
  $('photo').disabled=$('plus').disabled=!!current||!!recording||!synced
  $('record').classList.toggle('listening',!!recording)
  if(cloudVoice)tools.update()
  fitText()
  if(session && follow) scrollDown()
}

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
function showFailure(task,reason){
  failed=task
  const label=task.image?'图片':task.wav?'语音消息':task.text.slice(0,20)+(task.text.length>20?'…':'')
  $('reason').textContent=reason.replace(/[。！]$/,'')+'。「'+label+'」'
  $('failure').hidden=false
}
async function send(retry,image,inline=false){
  if(!session || readOnly() || !synced || current || recording) return
  const task=retry || (image?{image,nonce:nonce()}:{text:input.value.trim(),nonce:nonce()})
  if(!task.text&&!task.image&&!task.wav) return
  if(!retry && failed){
    notice('请先重试上一条，或点关闭后发送新消息')
    return
  }
  current=task
  stopReading()
  clearFailure()
  if(!retry&&!task.image) input.value=''
  if(speakingMode&&!task.wav)mode(false)
  tray(false)
  updateInput()
  scrollDown()
  if(inline)notice()
  if(task.image)notice('正在发送图片…',1400)
  if(task.wav)notice('正在发送语音…',0)
  const tick=setTimeout(refresh,300)
  let warning=''
  try{
    const result=await api(task.image?'image':task.wav?'voice-message':'chat',task)
    warning=result?.warning||''
    return true
  }catch(e){
    if(current!==task) return
    if(inline)notice(e.message,5200)
    else showFailure(task,e.message)
  }finally{
    clearTimeout(tick)
    if(current===task){
      current=null
      if(!inline)notice(warning,5100)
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
async function memories(status='',edit=null){
  if(readOnly())return
  const field=element('textarea'),label=element('label','','想让儿子记住什么？'),error=alertBox()
  label.htmlFor=field.id='memoText'
  field.maxLength=120
  field.rows=2
  field.placeholder='例如，家里吃菜少放盐'
  if(edit){field.value=edit.text;label.textContent='修改记忆'}
  field.setAttribute('aria-describedby','memoHint')
  const hint=element('p','','每条最多 120 个字。也可在群里发“记住…”。只能修改或忘掉自己加的记忆。')
  hint.id='memoHint'
  const list=element('div','','正在读取…')
  const save=button(edit?'保存修改':'记住',async()=>{
    if(!field.value.trim()){error.textContent='请先写下要记住的事';field.focus();return}
    save.disabled=true
    field.readOnly=true
    try{
      await api('memories',{text:field.value.trim(),...(edit?{id:edit.id,at:edit.at}:{})})
      if(save.isConnected && session) memories(edit?'已修改':'已记住')
    }catch(e){error.textContent=e.message;save.disabled=false;field.readOnly=false}
  },'Check','primary')
  const feedback=element('p','',status)
  feedback.setAttribute('role','status')
  if(edit){
    open('家庭记忆',label,field,hint,error,save,button('取消',()=>memories(),null,'cancel'))
    field.focus()
    return
  }
  open('家庭记忆',feedback,label,field,hint,error,save,list)
  try{
    const result=await api('memories')
    if(!list.isConnected || !session) return
    list.replaceChildren(...result.memories.map(m=>{
      const item=element('article','memo'),top=element('div','',displayName(m.author)+' · '+timestamp(m.at))
      if(m.author===session){
        const actions=element('span','memoActions')
        if(!demo)actions.append(button('修改',()=>memories('',m),null,'editMemo'))
        actions.append(button('忘掉',()=>confirmForget(m),'Trash2','danger'))
        top.append(actions)
      }
      item.append(top,element('p','',m.text))
      return item
    }))
    if(!list.hasChildNodes()) list.append(element('p','','还没有添加记忆'))
  }catch(e){list.replaceChildren(element('p','error',e.message),button('重新读取',()=>memories(),'RotateCcw','cancel'))}
}
function settings(){
  tray(false)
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
  const members=element('div','members')
  for(const who of ['dad','mom','ai']){
    const person=element('div')
    person.append(avatar(who),element('p','',displayName(who)))
    members.append(person)
  }
  const description=demo?'模拟对话使用预设回复。消息和照片只在本页显示，刷新后重置。'
    :readOnly()?'你可以查看爸妈的群消息、照片和分身回复，不能在这里发消息或修改记录。'
    :'群里“儿子”的消息由 AI 回复。择好也能看群消息和照片。生成回复时只用当条文字、近期话题类别和相关记忆，照片不发给 AI。重要安排请跟择好确认。'
  const options=readOnly()?[]:[button('家庭记忆',()=>memories(),'NotebookPen','option')]
  if(cloudVoice)options.push(tools.privacy())
  open('聊天设置',members,size,...options,
    element('p','',description),
    button(demo?'重置演示':'退出本设备',confirmLogout,'LogOut','cancel danger'))
}
$('more').onclick=settings
function confirmLogout(){
  const error=alertBox()
  const logout=button(demo?'重置演示':'退出本设备',async()=>{
    logout.disabled=true
    try{await api('logout',{});if(demo)location.reload();else lock()}
    catch(e){error.textContent='操作未完成。'+e.message;logout.disabled=false}
  },'LogOut','primary danger')
  open(demo?'重置演示？':'退出本设备？',element('p','',demo?'本页的消息和照片会清空。':readOnly()?'退出后，这台设备将停止查看群消息。爸妈的登录和聊天记录不受影响。':'退出后可用手机号在其他设备登录。草稿会清空，群聊记录和家庭记忆会保留。'),error,logout,button('取消',settings,null,'cancel'))
}
function lock(msg=''){
  session=false
  clearPortraits()
  generation++
  requests.forEach(controller=>controller.abort())
  clearTimeout(pollTimer)
  clearTimeout(closeTimer)
  syncing=paging=synced=pending=refreshAgain=false
  first=last=0
  current=null
  stopReading()
  speech={}
  stopMic()
  window.familyTone?.configure(false)
  tools?.configure(false)
  cloudVoice=false
  tray(false)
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
  input.value=$('phone').value=''
  notice()
  $('gate').hidden=false
  $('checking').hidden=$('recheck').hidden=true
  $('phone').readOnly=false
  $('phone').removeAttribute('aria-invalid')
  $('loginError').textContent=msg
  $('login').hidden=false
  $('enter').disabled=false
  $('enter').textContent='进入家庭群'
}
function enter({me,cloudVoice:enabled,dynamicVoice,memberAvatars}){
  if(!['dad','mom','viewer'].includes(me)) throw new Error('登录信息无效，请重新进入')
  stopReading()
  session=me
  showPortraits=memberAvatars===true
  cloudVoice=!!tools&&enabled===true
  window.familyTone?.configure(cloudVoice&&dynamicVoice===true)
  tools?.configure(cloudVoice)
  $('chatOnly').hidden=true
  const token=generation
  $('composer').hidden=readOnly()
  $('composer').inert=readOnly()
  $('tray').inert=readOnly()
  $('library').disabled=$('camera').disabled=readOnly()
  $('empty').querySelector('h2').textContent=readOnly()?'还没有消息':'爸 妈'
  $('empty').querySelector('p').textContent=readOnly()?'爸妈发消息后会显示在这里':'你俩干啥呢'
  if(!readOnly())voice?.status().then(result=>{
    if(token!==generation)return
    speech=result
    if(speakingMode && !recording)mode(true,dictating)
  }).catch(()=>{})
  $('phone').value=''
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
  $('checking').textContent='正在检查登录状态…'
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
$('phone').oninput=()=>{
  $('loginError').textContent=''
  $('phone').removeAttribute('aria-invalid')
}
$('login').onsubmit=async e=>{
  e.preventDefault()
  const field=$('phone'),submit=$('enter'),token=generation,error=$('loginError')
  if(submit.disabled)return
  const phone=field.value.normalize('NFKC').replace(/[\s()\-]/g,'').replace(/^(?:\+86|0086)/,'')
  if(!/^1[3-9]\d{9}$/.test(phone)){
    error.textContent='请输入正确的 11 位手机号'
    field.setAttribute('aria-invalid','true')
    field.focus()
    return
  }
  submit.disabled=field.readOnly=true
  submit.textContent='正在登录…'
  error.textContent=''
  try{
    const result=await api('login',{phone})
    if(token===generation)await change(()=>{if(token===generation)enter(result)})
  }catch(e){
    if(token===generation){
      error.textContent=e.message
      submit.disabled=field.readOnly=false
      submit.textContent='进入家庭群'
    }
  }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){tools?.end();stopReading();if(recording){stopMic();notice()}clearTimeout(pollTimer)}
  else refresh()
})
window.addEventListener('online',refresh)
window.addEventListener('pagehide',()=>lock())
window.addEventListener('pageshow',e=>{if(e.persisted) check()})
check()
