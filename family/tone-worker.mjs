// Only public, checksummed software is eligible for HTTP caching. Credentials
// stay on this origin. The three references are already synthesized phrases.
import * as ort from './tone-v1/ort.wasm.min.mjs'
import {createConverter} from './openvoice.mjs'
ort.env.wasm.numThreads=self.crossOriginIsolated?Math.min(4,navigator.hardwareConcurrency||1):1
ort.env.wasm.proxy=false
ort.env.wasm.wasmPaths=new URL('./tone-v1/',import.meta.url).href
function unpack(value,header=false){
 if(typeof value!=='string'||value.length>900000)throw Error('format')
 const raw=atob(value),b=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)b[i]=raw.charCodeAt(i)
 const rate=header?new DataView(b.buffer).getUint32(24,true):24000
 if(header&&(raw.slice(0,4)!=='RIFF'||raw.slice(36,40)!=='data'||rate!==24000))throw Error('wav')
 return {rate,samples:Float32Array.from(new Int16Array(b.buffer,header?44:0),v=>v/32768)}
}
async function load(){
 const asset=async file=>{
   const r=await fetch('./tone-v1/'+file,{mode:'same-origin',redirect:'error',credentials:'omit'})
   if(!r.ok)throw Error()
   return new Uint8Array(await r.arrayBuffer())
 }
 const [encoder,a,b]=await Promise.all(['ref.bin','vc1.bin','vc2.bin'].map(asset))
 const converter=new Uint8Array(a.length+b.length)
 converter.set(a);converter.set(b,a.length)
 const res=await fetch('./api/tone-reference',{mode:'same-origin',cache:'no-store',redirect:'error',credentials:'same-origin'})
 if(!res.ok)throw Error('reference')
 const {clips}=await res.json()
 return await createConverter({ort,encoder,converter,reference:clips.map(x=>unpack(x,true))})
}
// Waveform-similarity overlap-add. Keep the requested faster cadence without
// shifting pitch. Align each overlap to the most similar nearby waveform.
function stretch(samples,rate){
 const hop=Math.round(rate*.028),over=Math.round(rate*.012),range=Math.round(rate*.006)
 const y=new Float32Array(Math.floor(samples.length/1.08))
 y.set(samples.subarray(0,Math.min(hop+over,y.length)))
 for(let dst=hop;dst<y.length;dst+=hop){
  const center=Math.round(dst*1.08)
  const n=Math.min(over,y.length-dst)
  let pos=center,best=-Infinity
  for(let k=Math.max(0,center-range);k<=Math.min(samples.length-n,center+range);k+=2){
   let xx=1e-8,xy=0
   for(let j=0;j<n;j+=3){const v=samples[k+j];xx+=v*v;xy+=v*y[dst+j]}
   const score=xy/Math.sqrt(xx)-Math.abs(k-center)*.000015
   if(score>best){best=score;pos=k}
  }
  for(let i=0;i<n;i++)y[dst+i]+=(samples[pos+i]-y[dst+i])*(.5-.5*Math.cos(Math.PI*i/n))
  const length=Math.min(hop+over,y.length-dst,samples.length-pos)
  if(length>n)y.set(samples.subarray(pos+n,pos+length),dst+n)
 }
 for(let i=0;i<Math.min(130,y.length);i++)y[y.length-1-i]*=i/130
 return y
}
// Trim only sustained quiet runs. Keep leading and trailing context around
// consonants so a short breath never clips a syllable.
function shorten(samples,rate){
 const frame=Math.round(rate*.01),out=new Float32Array(samples.length)
 let start=-1,written=0,copy=0
 for(let f=0;f<=samples.length;f+=frame){
  let sum=0
  for(let i=f;i<Math.min(f+frame,samples.length);i++)sum+=samples[i]*samples[i]
  const end=f+frame>=samples.length
  if(sum<frame*.000024&&!end){
   if(start<0)start=f
   continue
  }
  if(start<0)continue
  const right=end?samples.length:f
  const head=start===0?0:end?12:10,tail=end?0:start===0?12:10
  if(right-start>(head+tail+6)*frame){
    const keep=start+head*frame
    out.set(samples.subarray(copy,keep),written)
    written+=keep-copy
    copy=right-tail*frame
  }
  start=-1
 }
 out.set(samples.subarray(copy),written)
 const n=written+samples.length-copy
 return n>rate*.18?out.subarray(0,n):samples
}
function wav({samples,rate}){
 const x=stretch(shorten(samples,rate),rate)
 const b=new Uint8Array(44+x.length*2),v=new DataView(b.buffer)
 const tag=(pos,label)=>b.set(new TextEncoder().encode(label),pos)
 tag(0,'RIFF');v.setUint32(4,b.length-8,true);tag(8,'WAVEfmt ')
 v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true)
 v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true)
 tag(36,'data');v.setUint32(40,b.length-44,true)
 for(let i=0;i<x.length;i++)v.setInt16(44+i*2,Math.round(x[i]*32767),true)
 return b.buffer
}
const model=load()
model.then(()=>self.postMessage({ready:true}),()=>self.postMessage({failed:true}))
self.onmessage=async({data:{id,base}})=>{
 try{
  const out=wav(await (await model).convert(unpack(base)))
  self.postMessage({id,out},[out])
 }catch{self.postMessage({id})}
}
