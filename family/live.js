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
    s.reply?.abort()
    s.echo=null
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
  function wait(s,operation,ms,message,signal=s.ctrl.signal){
    return new Promise((resolve,reject)=>{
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
      channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:s.kind!=='call'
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
  // Every reply owns a separate signal. A parent may start speaking while a
  // request is in flight, the voice is rendering, or the speaker is active.
  // Cancel only that reply, retaining the microphone and the new sentence.
  async function responding(s,run){
    if(!active(s))return
    const ctrl=s.reply=new AbortController()
    gate(s,!s.muted)
    try{await run(ctrl.signal)}
    catch(e){
      if(ctrl.signal.aborted)return
      ctrl.abort()
      throw e
    }finally{
      if(s.reply===ctrl){
        s.reply=null
        if(active(s)&&!ctrl.signal.aborted)emit(s,s.muted?'muted':'listening')
      }
    }
  }
  function interrupt(s){
    const ctrl=s.reply
    if(!ctrl)return
    s.reply=null
    ctrl.abort()
    if(s.speaker){
      try{s.speaker.stop()}catch{}
      if(s.echo)s.echo.end=s.ctx.currentTime
    }
    emit(s,'listening')
  }
  // Native echoCancellation is the first line of defence. If the speaker
  // leaks through, also compare the current mic samples with actual playout
  // at nearby lags. No recording or fingerprint ever leaves this session.
  function suppressEcho(s,data){
    const ref=s.echo,{pcm,at,end}=ref
    const now=s.ctx.currentTime
    const step=Math.max(1,Math.round(s.rate/4000))
    const n=Math.min(80,Math.floor(data.length/step))
    if(n<24)return
    const from=Math.max(0,Math.floor((now-at-.45)*s.rate)-data.length)
    const to=Math.min(pcm.length,Math.ceil((Math.min(end,now+.03)-at)*s.rate))-data.length
    const jump=Math.max(1,Math.floor(s.rate/9000))
    let level=0,best=0,index=-1,ratio=0
    for(let j=0;j<n*step;j+=step)level+=data[j]*data[j]
    const cursor=ref.next
    if(cursor!=null)ref.next+=data.length
    if(level<n*.003*.003||to<from)return
    function match(k){
      let power=0,cross=0
      for(let j=0;j<n*step;j+=step){
        const y=pcm[k+j]
        power+=y*y
        cross+=y*data[j]
      }
      const score=power>1e-7?cross*cross/(level*power):0
      if(score>best){best=score;index=k;ratio=level/power}
    }
    // Track the delay across neighbouring frames. Only subtract a partial
    // overlap after acquiring a strong echo lock on a previous frame. This
    // prevents a coincidental match from cancelling a new speaker.
    const tracking=cursor>=from&&cursor<=to
    if(tracking){
      for(let k=Math.max(from,cursor-3);k<=Math.min(to,cursor+3);k++)match(k)
      if(best>.67&&(ratio<ref.ratio*2.2||best>.92&&ratio<1.55)){
        ref.next=index+data.length
        ref.ratio=.9*ref.ratio+.1*ratio
        data.fill(0)
        return
      }
    }
    // Reacquire the delay if packets were dropped, or if a periodic vowel
    // originally matched a neighbouring pitch period.
    const aligned=tracking&&best>=.035?index:-1
    for(let k=from;k<=to;k+=jump)match(k)
    if(best>.54){
      const centre=index
      for(let k=Math.max(from,centre-jump);k<=Math.min(to,centre+jump);k++)match(k)
      if(best>.79&&ratio<1.55){
        ref.next=index+data.length
        ref.ratio=ratio
        data.fill(0)
        return
      }
    }
    if(aligned<0)return
    let power=0,cross=0
    for(let j=0;j<data.length;j++){
      const y=pcm[aligned+j]
      power+=y*y
      cross+=y*data[j]
    }
    const gain=cross/power
    if(gain*gain<ref.ratio*2.2){
      for(let j=0;j<data.length;j++)data[j]-=gain*pcm[aligned+j]
    }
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
    s.frames=[]
    if(s.reply)gate(s,!s.muted)
    else if(s.state!=='connecting')listen(s)
    return s.muted
  }
  function chunk(s,data){
    if(!active(s)||!s.receiving||!data.length)return
    clearTimeout(s.noInput)
    if(s.echo&&s.ctx.currentTime>s.echo.end+.45)s.echo=null
    if(s.echo)suppressEcho(s,data)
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
      // During playout insist on sustained speech rather than a tap or a
      // cough. The look-back below preserves the first consonant on barge-in.
      const minLevel=s.echo?Math.max(.016,threshold*1.3):s.reply?Math.max(.009,threshold):threshold
      if(rms>minLevel)s.onset+=dt
      else{
        s.onset=Math.max(0,s.onset-2*dt)
        if(!s.echo)s.floor=Math.min(.05,(s.floor??.002)*.95+rms*.05)
      }
      const lookBack=s.echo ? .46 : .33
      while(s.samples-s.frames[0].length>s.rate*lookBack)s.samples-=s.frames.shift().length
      if(s.onset<(s.echo ? .16 : s.reply ? .14 : .075))return
      s.started=true
      s.voiced=s.onset
      interrupt(s)
    }else if(rms>threshold*.64){
      s.voiced+=dt
      s.quiet=0
    }else s.quiet+=dt
    if(s.quiet<.76&&s.samples<s.rate*18)return
    if(s.voiced<.14){listen(s);return}
    while(s.quiet>.20&&s.frames.length>1)s.quiet-=s.frames.pop().length/s.rate
    const frames=s.frames
    s.frames=[]
    responding(s,signal=>turn(s,frames,signal)).catch(e=>fail(s,e))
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
        // Keep warm-up optional: the private prerecorded greeting and basic
        // call continue even on phones without the local conversion engine.
        try{Promise.resolve(window.familyTone?.warm?.()).catch(()=>{})}catch{}
        if(events?.greet){
          const hello=await wait(s,request(s,'call-start',{}),12000,'没有接通，请稍后再试')
          if(!active(s))return
          if(hello?.audio||hello?.base){
            return await responding(s,signal=>speak(s,{...hello,heard:''},signal))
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
  async function request(s,path,data,signal=s.ctrl.signal){
    const options={method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',mode:'same-origin',
      redirect:'error',signal}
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
      return data||res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()==='application/json'
        ?await res.json():await res.arrayBuffer()
    }catch(e){
      if(e.status||signal.aborted||!active(s))throw e
      throw error('没有连上家庭群，请检查网络')
    }
  }
  async function render(s,reply,signal){
    if(!reply?.base||signal.aborted||!window.familyTone?.render)return null
    // base is an intermediate source voice. It must never be played, even
    // if the phone runs out of memory or conversion finishes after timeout.
    const ctrl=new AbortController()
    const cancel=()=>ctrl.abort()
    signal.addEventListener('abort',cancel,{once:true})
    try{
      const result=await wait(s,Promise.resolve(window.familyTone.render(reply,{signal:ctrl.signal})),12000,'语音处理超时',signal)
      if(result instanceof ArrayBuffer&&result.byteLength>44)return result
      return null
    }catch{
      cancel()
      if(signal.aborted)throw cancelled()
      return null
    }finally{signal.removeEventListener('abort',cancel)}
  }
  async function output(s,bytes,onStart,signal=s.ctrl.signal){
    if(!active(s)||signal.aborted)return
    let audio
    try{audio=await wait(s,s.ctx.decodeAudioData(bytes),8000,'声音加载超时',signal)}
    catch{throw error('语音加载失败，请重试',422)}
    if(!active(s)||signal.aborted)return
    const source=s.speaker=s.ctx.createBufferSource()
    source.buffer=audio
    source.connect(s.ctx.destination)
    try{
      await wait(s,new Promise(resolve=>{
        source.onended=resolve
        if(s.kind==='call'){
          const at=s.ctx.currentTime
          s.echo={pcm:audio.getChannelData(0).slice(),at,end:at+audio.duration}
        }
        source.start()
        onStart?.(audio.duration)
      }),audio.duration*1000+5000,'播放中断，请重试',signal)
    }finally{
      source.onended=null
      source.disconnect()
      if(s.speaker===source)s.speaker=null
    }
  }
  async function play(id,onStart){
    if(!Number.isSafeInteger(id)||id<1)throw error('语音不可用')
    stop()
    const s=session('play')
    try{
      await wait(s,s.ctx.resume(),5500,'请重新点击播放')
      if(!active(s))return
      const result=await wait(s,request(s,'audio/'+id),25000,'语音加载超时')
      if(!active(s))return
      const bytes=result instanceof ArrayBuffer?result:await render(s,result,s.ctrl.signal)
      if(!bytes)throw error('语音加载失败，请看文字')
      await output(s,bytes,onStart)
    }catch(e){if(active(s))throw e}
    finally{close(s)}
  }
  function stop(){
    if(current?.kind==='play')close(current)
  }
  async function turn(s,frames,signal){
    if(!active(s)||signal.aborted)return
    emit(s,'thinking')
    let reply
    try{
      const data={callId:s.callId,nonce:token(),wav:wave(frames,s.rate,18)}
      reply=await wait(s,request(s,'call',data,signal),58000,'通话等得太久了，请稍后再试',signal)
    }catch(e){
      if(!active(s)||signal.aborted)return
      if(e.status!==422)throw e
      emit(s,'missed')
      return wait(s,null,800,null,signal)
    }
    if(!active(s)||signal.aborted)return
    if(typeof reply?.text!=='string'||typeof reply?.heard!=='string')throw error('没有收到完整回复')
    await speak(s,reply,signal)
  }
  async function speak(s,reply,signal){
    if(signal.aborted||!active(s))return
    s.events.onTurn?.({heard:reply.heard,text:reply.text,audio:!!(reply.audio||reply.base)})
    const dynamic=await render(s,reply,signal)
    if(signal.aborted||!active(s))return
    if(dynamic||reply.audio){
      emit(s,'speaking')
      try{
        let played=false
        if(dynamic){
          try{
            await output(s,dynamic,null,signal)
            played=true
          }catch(e){if(e.status!==422||!reply.audio)throw e}
        }
        if(!played&&!signal.aborted){
          const data=Uint8Array.from(atob(reply.audio),x=>x.charCodeAt(0))
          await output(s,data.buffer,null,signal)
        }
      }catch{throw error('语音播放失败，请看文字或重新通话')}
    }else{
      emit(s,'text')
      await wait(s,null,1200,null,signal)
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
