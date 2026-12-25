// Shared by the family page and its same-origin AudioWorklet. The processor
// only copies microphone samples, never routes the microphone to the speakers.
;(() => {
  if(typeof AudioWorkletProcessor!=='undefined' && typeof registerProcessor==='function'){
    class FamilyInput extends AudioWorkletProcessor {
      constructor(){
        super()
        this.frame=new Float32Array(Math.round(sampleRate*.02))
        this.offset=0
      }
      process(inputs){
        const channel=inputs[0]?.[0]
        if(channel){
          let i=0
          while(i<channel.length){
            const n=Math.min(this.frame.length-this.offset,channel.length-i)
            this.frame.set(channel.subarray(i,i+n),this.offset)
            this.offset+=n
            i+=n
            if(this.offset===this.frame.length){
              this.port.postMessage(this.frame)
              this.offset=0
            }
          }
        }
        return true
      }
    }
    registerProcessor('family-input',FamilyInput)
    return
  }

  const scriptURL=document.currentScript?.src
  const Context=window.AudioContext||window.webkitAudioContext
  const targetRate=16000
  const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')
  const error=(message,status=0)=>Object.assign(new Error(message),{status})
  const cancelled=()=>new DOMException('已取消','AbortError')
  let current

  // The input is low-pass filtered before converting to 16 kHz mono PCM.
  // Keep audio in memory only, with no URLs, persistent caches or local storage.
  function wave(frames,rate,maxSeconds){
    const size=frames.reduce((n,f)=>n+f.length,0)
    const count=Math.min(targetRate*maxSeconds,Math.floor(size*targetRate/rate))
    if(count<targetRate*.25)throw error('说话时间太短，请再试一次')
    const samples=new Float32Array(size)
    let offset=0
    for(const f of frames){samples.set(f,offset);offset+=f.length}
    const bytes=new Uint8Array(44+count*2)
    const view=new DataView(bytes.buffer)
    const label=(i,v)=>bytes.set(new TextEncoder().encode(v),i)
    label(0,'RIFF');view.setUint32(4,bytes.length-8,true);label(8,'WAVEfmt ')
    view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true)
    view.setUint32(24,targetRate,true);view.setUint32(28,targetRate*2,true)
    view.setUint16(32,2,true);view.setUint16(34,16,true)
    label(36,'data');view.setUint32(40,count*2,true)
    for(let i=0;i<count;i++){
      const x=i*rate/targetRate,k=Math.floor(x)
      const v=samples[k]+(x-k)*((samples[k+1]??samples[k])-samples[k])
      view.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,v))*32767),true)
    }
    let base=''
    for(let i=0;i<bytes.length;i+=16384)base+=String.fromCharCode(...bytes.subarray(i,i+16384))
    return btoa(base)
  }

  function session(kind,events={}){
    if(current)throw error('请先结束正在进行的语音')
    if(document.hidden)throw error('回到家庭群再使用语音')
    if(!Context)throw error('此浏览器暂不支持语音，请用手机浏览器打开')
    let ctx
    try{ctx=new Context()}catch{throw error('无法启动声音，请关闭其他音频后重试')}
    return current={kind,events,ctx,rate:ctx.sampleRate,ctrl:new AbortController(),muted:false,frames:[]}
  }
  function active(s){
    return current===s&&!s.ctrl.signal.aborted
  }
  function releaseMic(s){
    clearTimeout(s.limit)
    clearTimeout(s.noInput)
    s.receiving=false
    for(const track of s.stream?.getTracks()||[]){
      track.onended=null
      track.stop()
    }
    s.stream=null
    if(s.processor?.port){
      s.processor.port.onmessage=null
      s.processor.port.close()
    }else if(s.processor)s.processor.onaudioprocess=null
    for(const node of [s.source,s.filter,s.processor])node?.disconnect()
    s.source=s.filter=s.processor=null
  }
  function close(s){
    if(!active(s))return
    current=null
    s.ctrl.abort()
    clearTimeout(s.interrupted)
    releaseMic(s)
    if(s.speaker){
      s.speaker.onended=null
      try{s.speaker.stop()}catch{}
      s.speaker.disconnect()
    }
    s.ctx.onstatechange=null
    if(s.ctx.state!=='closed')s.ctx.close().catch(()=>{})
    s.frames=[]
  }
  function fail(s,e){
    if(!active(s))return
    close(s)
    s.events.onError?.(e)
  }
  // All outstanding waits, including permission prompts and audio decoding,
  // are detached on hangup. Late permission grants stop their tracks below.
  function wait(s,operation,ms,message){
    return new Promise((resolve,reject)=>{
      const signal=s.ctrl.signal
      const done=(fn,value)=>{
        clearTimeout(timer)
        signal.removeEventListener('abort',abort)
        fn(value)
      }
      const abort=()=>done(reject,cancelled())
      const timer=setTimeout(()=>message?done(reject,error(message,504)):done(resolve),ms)
      signal.addEventListener('abort',abort,{once:true})
      if(signal.aborted)abort()
      operation?.then(v=>done(resolve,v),e=>done(reject,e))
    })
  }
  function emit(s,state){
    if(!active(s))return
    s.state=state
    s.events.onState?.(state)
  }
  function inputError(e){
    if(e?.name==='NotAllowedError'||e?.name==='SecurityError')return error('请允许浏览器使用麦克风后再试')
    if(e?.name==='NotFoundError')return error('没有找到麦克风')
    return e?.status!=null?e:error('麦克风暂时不可用，请检查权限或稍后再试')
  }
  async function microphone(s){
    if(!navigator.mediaDevices?.getUserMedia)throw error('此浏览器不支持录音，请用手机浏览器打开')
    const mic=navigator.mediaDevices.getUserMedia({video:false,audio:{
      channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true
    }}).then(stream=>{
      if(!active(s)){
        stream.getTracks().forEach(t=>t.stop())
        throw cancelled()
      }
      s.stream=stream
    })
    // Unlock output in the original user gesture, including on mobile Safari.
    await wait(s,Promise.all([mic,s.ctx.resume()]),25000,'请确认麦克风权限后再试')
    if(!active(s))throw cancelled()
    const ctx=s.ctx
    s.source=ctx.createMediaStreamSource(s.stream)
    s.filter=ctx.createBiquadFilter()
    s.filter.type='lowpass'
    s.filter.frequency.value=Math.min(7300,s.rate*.45)
    s.filter.Q.value=.7
    s.source.connect(s.filter)
    if(ctx.audioWorklet && window.AudioWorkletNode && scriptURL){
      try{
        await wait(s,ctx.audioWorklet.addModule(scriptURL),5000,'录音加载超时')
        if(!active(s))throw cancelled()
        s.processor=new AudioWorkletNode(ctx,'family-input',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]})
        s.processor.port.onmessage=e=>chunk(s,e.data)
        s.processor.onprocessorerror=()=>fail(s,error('录音中断，请再试一次'))
      }catch(e){if(!active(s))throw e}
    }
    if(!s.processor){
      // Older WeChat WebViews and Safari do not expose AudioWorklet.
      s.processor=ctx.createScriptProcessor(1024,1,1)
      s.processor.onaudioprocess=e=>chunk(s,e.inputBuffer.getChannelData(0).slice())
    }
    s.filter.connect(s.processor)
    s.processor.connect(ctx.destination)
    s.stream.getAudioTracks().forEach(t=>{t.onended=()=>fail(s,error('麦克风连接中断，请重新打开'))})
    ctx.onstatechange=()=>{
      clearTimeout(s.interrupted)
      if(active(s)&&ctx.state!=='running')s.interrupted=setTimeout(()=>fail(s,error('语音已中断，请重新打开')),4500)
    }
  }

  function gate(s,enabled){
    s.receiving=enabled
    for(const track of s.stream?.getAudioTracks()||[])track.enabled=enabled
    clearTimeout(s.noInput)
    if(enabled){
      s.frames=[]
      s.samples=s.voiced=s.quiet=s.onset=s.peak=s.levelWait=0
      s.started=false
      s.noInput=setTimeout(()=>fail(s,error('没有收到麦克风声音，请检查设备')),5000)
    }else s.events.onLevel?.(0)
  }
  function listen(s){
    if(!active(s))return
    gate(s,!s.muted)
    emit(s,s.muted?'muted':'listening')
  }
  function mute(value){
    const s=current
    if(s?.kind!=='call')return false
    s.muted=!!value
    if(s.state==='listening'||s.state==='muted'){
      s.frames=[]
      listen(s)
    }
    return s.muted
  }
  function chunk(s,data){
    if(!active(s)||!s.receiving||!data.length)return
    clearTimeout(s.noInput)
    let sum=0
    for(const x of data)sum+=x*x
    const rms=Math.sqrt(sum/data.length)
    s.peak=Math.max(s.peak,rms)
    s.levelWait-=data.length
    if(s.levelWait<=0){
      s.levelWait=s.rate*.07
      s.events.onLevel?.(Math.min(1,Math.sqrt(6*rms)))
    }
    if(!s.receiving)return
    s.frames.push(data)
    s.samples+=data.length
    if(s.kind==='message'){
      if(s.samples>=s.rate*25)limit(s)
      return
    }
    // Retain a short look-back so soft initials aren't lost. Speech must
    // persist for several frames; the quieter release threshold keeps tails.
    const dt=data.length/s.rate
    const threshold=Math.max(.007,(s.floor??.002)*3.2)
    if(!s.started){
      if(rms>threshold)s.onset+=dt
      else{
        s.onset=Math.max(0,s.onset-2*dt)
        s.floor=Math.min(.05,(s.floor??.002)*.95+rms*.05)
      }
      while(s.samples-s.frames[0].length>s.rate*.33)s.samples-=s.frames.shift().length
      if(s.onset<.075)return
      s.started=true
      s.voiced=s.onset
    }else if(rms>threshold*.64){
      s.voiced+=dt
      s.quiet=0
    }else s.quiet+=dt
    if(s.quiet<.76&&s.samples<s.rate*18)return
    if(s.voiced<.14){listen(s);return}
    gate(s,false)
    while(s.quiet>.20&&s.frames.length>1)s.quiet-=s.frames.pop().length/s.rate
    const frames=s.frames
    s.frames=[]
    turn(s,frames).catch(e=>fail(s,e))
  }
  function limit(s){
    if(!active(s)||!s.receiving)return
    releaseMic(s)
    if(s.events.onLimit)s.events.onLimit()
    else fail(s,error('录音已到 25 秒'))
  }
  async function begin(kind,events){
    stop()
    const s=session(kind,events)
    if(kind==='call'){
      s.callId=token()
      emit(s,'connecting')
    }
    try{
      await microphone(s)
      if(!active(s))return
      if(kind==='call'){
        gate(s,false)
        // A successful API response confirms that the family service is online.
        // Do not start listening until the greeting has finished playing.
        if(events.greet){
          const hello=await wait(s,request(s,'call-start',{}),12000,'没有接通，请稍后再试')
          if(!active(s))return
          if(hello?.audio){
            await speak(s,{...hello,heard:''})
          }
        }
        listen(s)
      }
      else{
        gate(s,true)
        s.limit=setTimeout(()=>limit(s),25000)
      }
    }catch(e){
      if(!active(s))return
      close(s)
      throw inputError(e)
    }
  }
  async function finish(){
    const s=current
    if(s?.kind!=='message')throw error('没有正在录制的语音')
    try{
      releaseMic(s)
      if(!(s.peak>.001))throw error('没有听清，请再说一次')
      return wave(s.frames,s.rate,25)
    }finally{close(s)}
  }
  function cancel(){
    if(current?.kind==='message')close(current)
  }
  async function request(s,path,data){
    const options={method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',mode:'same-origin',
      redirect:'error',signal:s.ctrl.signal}
    if(data){
      options.body=JSON.stringify(data)
      options.headers={'Content-Type':'application/json'}
    }
    try{
      const res=await fetch('./api/'+path,options)
      if(!res.ok){
        const reply=await res.json().catch(()=>null)
        throw error(typeof reply?.error==='string'?reply.error.slice(0,110):'暂时连不上，请稍后再试',res.status)
      }
      return data?await res.json():await res.arrayBuffer()
    }catch(e){
      if(e.status||!active(s))throw e
      throw error('没有连上家庭群，请检查网络')
    }
  }
  async function output(s,bytes,onStart){
    if(!active(s))return
    let audio
    try{audio=await wait(s,s.ctx.decodeAudioData(bytes),8000,'声音加载超时')}
    catch{throw error('语音加载失败，请重试')}
    if(!active(s))return
    const source=s.speaker=s.ctx.createBufferSource()
    source.buffer=audio
    source.connect(s.ctx.destination)
    try{
      await wait(s,new Promise(resolve=>{
        source.onended=resolve
        source.start()
        onStart?.(audio.duration)
      }),audio.duration*1000+5000,'播放中断，请重试')
    }finally{
      source.onended=null
      source.disconnect()
      s.speaker=null
    }
  }
  async function play(id,onStart){
    if(!Number.isSafeInteger(id)||id<1)throw error('语音不可用')
    stop()
    const s=session('play')
    try{
      await wait(s,s.ctx.resume(),5500,'请重新点击播放')
      if(!active(s))return
      const bytes=await wait(s,request(s,'audio/'+id),25000,'语音加载超时')
      await output(s,bytes,onStart)
    }catch(e){if(active(s))throw e}
    finally{close(s)}
  }
  function stop(){
    if(current?.kind==='play')close(current)
  }
  async function turn(s,frames){
    if(!active(s))return
    emit(s,'thinking')
    let reply
    try{
      const data={callId:s.callId,nonce:token(),wav:wave(frames,s.rate,18)}
      reply=await wait(s,request(s,'call',data),58000,'通话等得太久了，请稍后再试')
    }catch(e){
      if(!active(s))return
      if(e.status!==422)throw e
      emit(s,'missed')
      await wait(s,null,800)
      return listen(s)
    }
    if(!active(s))return
    if(typeof reply?.text!=='string'||typeof reply?.heard!=='string')throw error('没有收到完整回复')
    await speak(s,reply)
    listen(s)
  }
  async function speak(s,reply){
    s.events.onTurn?.({heard:reply.heard,text:reply.text,audio:!!reply.audio})
    if(reply.audio){
      emit(s,'speaking')
      try{
        const data=Uint8Array.from(atob(reply.audio),x=>x.charCodeAt(0))
        await output(s,data.buffer)
      }catch{throw error('语音播放失败，请看文字或重新通话')}
      // Ignore speaker tails before enabling the microphone again.
      await wait(s,null,320)
    }else{
      emit(s,'text')
      await wait(s,null,1200)
    }
  }
  function hangup(reason='hangup'){
    const s=current
    if(s?.kind!=='call')return
    close(s)
    s.events.onEnd?.(reason)
  }
  function hide(){
    const s=current
    if(s?.kind==='message')fail(s,error('录音已取消'))
    else if(s?.kind==='call')hangup('hidden')
    else stop()
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hide()})
  addEventListener('pagehide',hide)
  window.familyLive={start:events=>begin('message',events),finish,cancel,play,stop,
    call:events=>begin('call',events),mute,hangup}
})()
