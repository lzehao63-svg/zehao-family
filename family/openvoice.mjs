// OpenVoice V2 ONNX adapter. Target references are synthetic family clips.
// No network, filesystem, persistent speaker cache, microphone, or global state.
// Model and interface: https://huggingface.co/moonbox-dev/OpenVoiceV2-ONNX
const SR=22050, N=1024, HOP=256, FREQ=N/2+1, PAD=(N-HOP)/2
const hann=new Float32Array(N),rev=new Uint16Array(N)
const cos=new Float64Array(N/2),sin=new Float64Array(N/2)
for(let i=0;i<N;i++){
  const a=2*Math.PI*i/N
  hann[i]=.5-.5*Math.cos(a)
  if(i<N/2){cos[i]=Math.cos(a);sin[i]=-Math.sin(a)}
  rev[i]=(rev[i>>1]>>1)|((i&1)<<(Math.log2(N)-1))
}
function invalid(){throw new Error('语音格式暂不支持')}
function resample({samples:x,rate}){
  if(!(x instanceof Float32Array)||!Number.isInteger(rate)||rate<8000||rate>96000||
    x.length<rate*.10||x.length>rate*30)invalid()
  let peak=0
  for(let i=0;i<x.length;i++)peak=Math.max(peak,Math.abs(x[i]))
  if(!Number.isFinite(peak)||peak<.001||peak>4)invalid()
  if(rate===SR)return x
  // Polyphase windowed sinc. Low-pass before downsampling to avoid aliases.
  const radius=20,taps=radius*2,phases=256,cutoff=Math.min(1,SR/rate)*.95
  const bank=new Float32Array(phases*taps)
  for(let p=0;p<phases;p++){
    let total=0
    for(let i=0;i<taps;i++){
      const d=i+1-radius-p/phases,w=Math.PI*d/radius,u=Math.PI*d*cutoff
      const v=(u===0?1:Math.sin(u)/u)*(.42+.5*Math.cos(w)+.08*Math.cos(2*w))
      bank[p*taps+i]=v
      total+=v
    }
    for(let i=0;i<taps;i++)bank[p*taps+i]/=total
  }
  const out=new Float32Array(Math.round(x.length*SR/rate))
  for(let i=0;i<out.length;i++){
    const pos=i*rate/SR,index=Math.floor(pos),p=Math.floor((pos-index)*phases)*taps
    let sum=0
    for(let k=0,j=index+1-radius;k<taps;k++,j++)if(j>=0&&j<x.length)sum+=bank[p+k]*x[j]
    out[i]=sum
  }
  return out
}

// Reflect-pad the signal, use a periodic Hann window and the exact FFT layout
// expected by the reference encoder (time first) and converter (frequency first).
function spectrum(signal){
  const frames=Math.floor(signal.length/HOP)
  const spec=new Float32Array(FREQ*frames),transposed=new Float32Array(FREQ*frames)
  const re=new Float64Array(N),im=new Float64Array(N)
  for(let t=0;t<frames;t++){
    im.fill(0)
    for(let i=0;i<N;i++){
      const k=t*HOP+i-PAD
      const j=k<0?-k:k>=signal.length?2*signal.length-2-k:k
      re[rev[i]]=signal[j]*hann[i]
    }
    for(let len=2;len<=N;len*=2){
      const half=len>>1,stride=N/len
      for(let start=0;start<N;start+=len){
        for(let i=start,p=0;i<start+half;i++,p+=stride){
          const j=i+half,real=re[j]*cos[p]-im[j]*sin[p],imag=re[j]*sin[p]+im[j]*cos[p]
          re[j]=re[i]-real
          im[j]=im[i]-imag
          re[i]+=real
          im[i]+=imag
        }
      }
    }
    for(let f=0;f<FREQ;f++){
      spec[f*frames+t]=transposed[t*FREQ+f]=Math.sqrt(re[f]*re[f]+im[f]*im[f]+1e-6)
    }
  }
  return {spec,transposed,frames}
}

// Reproducible Gaussian posterior noise. The graph applies its own tau=0.3.
function gaussian(length){
  const z=new Float32Array(length)
  let seed=113
  const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)+.5)/4294967296
  for(let i=0;i<length;i+=2){
    const r=Math.sqrt(-2*Math.log(rand())),angle=2*Math.PI*rand()
    z[i]=r*Math.cos(angle)
    z[i+1]=r*Math.sin(angle)
  }
  return z
}
function level(x){
  let peak=0,power=0
  for(let i=0;i<x.length;i++){peak=Math.max(peak,Math.abs(x[i]));power+=x[i]*x[i]}
  const rms=Math.sqrt(power/x.length)
  if(!Number.isFinite(peak)||peak<.002||rms<.0002)throw new Error('语音没有生成成功')
  const gain=Math.min(5,.955/peak,.105/rms)
  const fade=Math.min(Math.round(SR*.007),x.length>>1)
  for(let i=0;i<x.length;i++)x[i]*=gain*Math.min(1,i/fade,(x.length-1-i)/fade)
  return {samples:x,rate:SR}
}
function bytes(value){
  if(value instanceof Uint8Array)return value
  if(value instanceof ArrayBuffer)return new Uint8Array(value)
  invalid()
}

export async function createConverter({ort,encoder,converter,reference}){
  const refs=Array.isArray(reference)?reference:[reference]
  if(!refs.length||refs.length>8)invalid()
  const options={executionProviders:['wasm'],graphOptimizationLevel:'all'}
  const tensor=(values,dims)=>new ort.Tensor('float32',values,dims)
  const create=buf=>ort.InferenceSession.create(bytes(buf),options)
  let emb,vc,target,closed=false
  const run=async(session,feeds)=>{
    const out=await session.run(feeds)
    const t=out[session.outputNames[0]]
    try{return new Float32Array(t.data)}finally{t.dispose?.()}
  }
  const embed=({transposed,frames})=>run(emb,{spec:tensor(transposed,[1,frames,FREQ])})
  async function dispose(){
    if(closed)return
    closed=true
    target?.fill(0)
    await Promise.all([emb?.release(),vc?.release()])
    emb=vc=target=null
  }
  try{
    emb=await create(encoder)
    target=new Float32Array(256)
    for(const ref of refs){
      const vector=await embed(spectrum(resample(ref)))
      if(vector.length!==256)invalid()
      for(let i=0;i<256;i++)target[i]+=vector[i]/refs.length
    }
    vc=await create(converter)
  }catch(e){await dispose();throw e}

  async function convert(audio){
    if(closed)throw new Error('语音已关闭')
    const {spec,frames,transposed}=spectrum(resample(audio))
    const source=await embed({transposed,frames})
    const src_se=tensor(source,[1,256,1]),tgt_se=tensor(target,[1,256,1])
    const out=new Float32Array(frames*HOP),noise=gaussian(frames*192)
    // Keep peak memory bounded even for a long answer. Shared context on both
    // sides of each boundary avoids using padded edges as the audible join.
    const block=224,overlap=28
    function slice(values,bins,start,count){
      if(count===frames)return values
      const data=new Float32Array(bins*count)
      for(let f=0;f<bins;f++)data.set(values.subarray(f*frames+start,f*frames+start+count),f*count)
      return data
    }
    for(let pos=0;pos<frames;pos+=block){
      if(closed)throw new Error('语音已关闭')
      const start=Math.max(0,pos-overlap),stop=Math.min(frames,pos+block+overlap),n=stop-start
      const y=await run(vc,{
        spec:tensor(slice(spec,FREQ,start,n),[1,FREQ,n]),
        noise:tensor(slice(noise,192,start,n),[1,192,n]),
        src_se,tgt_se
      })
      if(y.length!==n*HOP)invalid()
      const from=(pos-start)*HOP
      out.set(y.subarray(from,from+block*HOP),pos*HOP)
    }
    return level(out)
  }
  return {convert,dispose}
}
