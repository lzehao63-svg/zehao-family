import {api,headers} from '../group.mjs'
function store(binding){
 const statement=(sql,args)=>args.length?binding.prepare(sql).bind(...args):binding.prepare(sql)
 return {
  batch:steps=>binding.batch(steps.map(({sql,params})=>statement(sql,params))),
  first:(sql,...p)=>statement(sql,p).first(),
  all:async (sql,...p)=>(await statement(sql,p).all()).results,
  run:(sql,...p)=>statement(sql,p).run()
 }
}
const files=new Set(['/','/app.js','/voice.js','/live.js','/tone.js','/tone-worker.mjs','/openvoice.mjs','/style.css','/media/icons.svg','/media/home.webp','/media/LUCIDE-LICENSE.txt'])
const publicEngine=/^\/tone-v1\/(?:ref\.bin|vc[12]\.bin|ort\.wasm\.min\.mjs|ort-wasm-simd-threaded\.(?:mjs|wasm)|(?:openvoice|notices|ort)\.txt)$/
export default {
 async fetch(req,env){
  try{
   const url=new URL(req.url)
   if(!env.SITE_ORIGIN||url.origin!==env.SITE_ORIGIN)return new Response(null,{status:403,headers})
   if(url.pathname.startsWith('/api/')){
    const handler=api({db:store(env.DB),env,avatar:async()=>{
     const icon=await env.ASSETS.fetch(new URL('/media/icon.png',url))
     if(!icon.ok)throw Error('icon unavailable')
     return icon.arrayBuffer()
    }})
    return await handler(req)
   }
   if(url.pathname==='/favicon.ico'&&req.method==='GET')return new Response(null,{status:204,headers})
   const asset=env.FAMILY_TONE==='1'&&publicEngine.test(url.pathname)
   if((!files.has(url.pathname)&&!asset)||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404,headers})
   const response=await env.ASSETS.fetch(req)
   const h=new Headers(response.headers)
   Object.entries(headers).forEach(([k,v])=>h.set(k,v))
   h.set('Cross-Origin-Opener-Policy','same-origin')
   h.set('Cross-Origin-Embedder-Policy','require-corp')
   if(url.pathname.endsWith('.mjs'))h.set('Content-Type','text/javascript; charset=utf-8')
   if(url.pathname.endsWith('.wasm'))h.set('Content-Type','application/wasm')
   if(url.pathname.endsWith('.mjs'))h.set('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; frame-ancestors 'none'")
   if(asset&&response.ok)h.set('Cache-Control','public, max-age=2592000, immutable')
   return new Response(response.body,{status:response.status,headers:h})
  }catch{return new Response('家用服务未就绪',{status:503,headers})}
 }
}
