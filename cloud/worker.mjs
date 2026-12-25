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
const files=new Set(['/','/app.js','/voice.js','/live.js','/style.css','/media/icons.svg','/media/home.webp','/media/LUCIDE-LICENSE.txt'])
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
   if(!files.has(url.pathname)||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404,headers})
   const response=await env.ASSETS.fetch(req)
   const h=new Headers(response.headers)
   Object.entries(headers).forEach(([k,v])=>h.set(k,v))
   return new Response(response.body,{status:response.status,headers:h})
  }catch{return new Response('家用服务未就绪',{status:503,headers})}
 }
}
