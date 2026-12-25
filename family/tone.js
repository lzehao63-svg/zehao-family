// No speaker representation, message, or recording in localStorage or IndexedDB.
;(()=>{
 let enabled=false,worker,ready,pending,timeout,id=0
 function finish(out=null){
  const p=pending
  if(!p)return
  pending=null
  clearTimeout(p.timer)
  p.signal?.removeEventListener('abort',cancel)
  p.resolve(out)
 }
 function cancel(){
  // If only software is loading, an interrupted turn must not discard a
  // partially downloaded model. No speech is posted until the model is ready.
  if(ready)stop()
  else finish()
 }
 function dispatch(){
  if(!ready||!pending)return
  try{worker.postMessage({id:pending.id,base:pending.base})}catch{stop()}
 }
 function stop(){
  clearTimeout(timeout)
  worker?.terminate()
  worker=null
  ready=false
  finish()
 }
 function idle(){
  clearTimeout(timeout)
  timeout=setTimeout(stop,90000)
 }
 function warm(){
  if(!enabled||document.hidden||!window.Worker||!window.WebAssembly||navigator.connection?.saveData)return false
  idle()
  if(worker)return true
  try{
   const w=worker=new Worker('./tone-worker.mjs',{type:'module',name:'family-voice'})
   w.onmessage=({data})=>{
    if(w!==worker)return
    if(data.failed)return stop()
    if(data.ready){ready=true;idle();dispatch();return}
    if(data.id===pending?.id){
      finish(data.out instanceof ArrayBuffer?data.out:null)
      idle()
    }
   }
   w.onerror=()=>{if(worker===w)stop()}
   return true
  }catch{stop();return false}
 }
 function render(reply,{signal}={}){
  if(signal?.aborted||!reply?.base||pending||!warm())return Promise.resolve(null)
  return new Promise(resolve=>{
   const job=pending={id:++id,resolve,signal,base:reply.base}
   signal?.addEventListener('abort',cancel,{once:true})
   job.timer=setTimeout(cancel,11700)
   dispatch()
  })
 }
 window.familyTone={warm,render,configure:on=>{stop();enabled=!!on},get enabled(){return enabled}}
 addEventListener('pagehide',stop)
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
})()
