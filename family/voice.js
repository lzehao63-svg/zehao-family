// Local family server only. Nothing leaves the device until the user ends a recording.
;(() => {
  let active, player
  const sampleRate=16000
  const request=(path,signal,body)=>fetch('./api/'+path,{
    credentials:'same-origin',cache:'no-store',mode:'same-origin',redirect:'error',signal,
    method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},
    body:body?JSON.stringify(body):undefined
  }).then(r=>{if(!r.ok)throw Object.assign(Error('无法完成语音请求'),{status:r.status});return r})
  function pcmWav(samples) {
    const bytes=new Uint8Array(44+2*samples.length), v=new DataView(bytes.buffer)
    const label=(i,s)=>bytes.set(new TextEncoder().encode(s),i)
    label(0,'RIFF');v.setUint32(4,bytes.length-8,true);label(8,'WAVEfmt ')
    v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true)
    v.setUint32(24,sampleRate,true);v.setUint32(28,2*sampleRate,true)
    v.setUint16(32,2,true);v.setUint16(34,16,true);label(36,'data')
    v.setUint32(40,bytes.length-44,true)
    for(let i=0;i<samples.length;i++)v.setInt16(44+i*2,Math.round(32767*Math.max(-1,Math.min(1,samples[i]))),true)
    let raw=''
    for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
    return btoa(raw)
  }
  function release(rec) {
    if(!rec)return
    clearTimeout(rec.timer)
    if(rec.writer?.state==='recording')rec.writer.stop()
    rec.stream?.getTracks().forEach(t=>t.stop())
  }
  function cancel(){
    active?.controller.abort()
    release(active)
    active=null
  }
  async function start(){
    cancel()
    const rec=active={controller:new AbortController(),chunks:[]}
    try{
      rec.stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}})
      if(active!==rec)throw Error()
      rec.writer=new MediaRecorder(rec.stream)
      rec.writer.ondataavailable=e=>{if(e.data.size)rec.chunks.push(e.data)}
      rec.writer.start()
      rec.timer=setTimeout(()=>{if(rec===active){window.dispatchEvent(new Event('voice-limit'));release(rec)}},28000)
    }catch(e){release(rec);if(rec===active)cancel();throw e}
  }
  async function finish(){
    const rec=active
    if(!rec?.writer)throw Error()
    try{
      await new Promise((resolve,reject)=>{
        rec.writer.onstop=resolve
        rec.writer.onerror=reject
        if(rec.writer.state==='inactive')resolve()
        else release(rec)
      })
      const wav=new Blob(rec.chunks,{type:rec.writer.mimeType})
      const render=new OfflineAudioContext(1,1,sampleRate)
      const buffer=await render.decodeAudioData(await wav.arrayBuffer())
      if(buffer.length<4000 || active!==rec)throw Error()
      const data=pcmWav(buffer.getChannelData(0).subarray(0,sampleRate*29))
      rec.timer=setTimeout(()=>rec.controller.abort(),35000)
      const res=await request('transcribe',rec.controller.signal,{wav:data})
      return (await res.json()).text
    }finally{release(rec);if(active===rec)active=null}
  }
  function stop(){
    const p=player
    if(!p)return
    player=null
    clearTimeout(p.timer)
    p.controller.abort()
    if(p.source){
      p.source.onended=null
      p.source.stop()
      p.source.disconnect()
    }
    p.context.close().catch(()=>{})
    p.done?.()
  }
  async function play(id,onStart){
    stop()
    // Unlock output within the tap gesture, before waiting for the server.
    const Context=window.AudioContext || window.webkitAudioContext
    const p=player={controller:new AbortController(),context:new Context()}
    p.timer=setTimeout(()=>p.controller.abort(),99000)
    try{
      await p.context.resume()
      if(player!==p)return
      const response=await request('speak',p.controller.signal,{id})
      const data=await response.arrayBuffer()
      if(player!==p)return
      const buffer=await p.context.decodeAudioData(data)
      if(player!==p)return
      clearTimeout(p.timer)
      const source=p.context.createBufferSource()
      source.buffer=buffer
      source.connect(p.context.destination)
      await new Promise(resolve=>{
        p.done=source.onended=resolve
        source.start()
        p.source=source
        onStart?.(buffer.duration)
      })
    }finally{if(player===p)stop()}
  }
  async function status(){
    const r=await request('voice-status')
    const info=await r.json()
    info.asr=!!(info.asr && window.MediaRecorder && window.OfflineAudioContext && navigator.mediaDevices?.getUserMedia)
    return info
  }
  window.familyVoice={status,start,finish,cancel,play,stop}
  addEventListener('pagehide',()=>{cancel();stop()})
})()
