import {storeReply} from './notes.mjs'
import {bodyLimit} from './media.mjs'
import {createServer} from 'node:http'
import {readFileSync,mkdirSync,chmodSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname,resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomInt} from 'node:crypto'
import {api,headers,pair} from './group.mjs'

const root=fileURLToPath(new URL('./',import.meta.url))
export function database(file) {
 if(!file || (file!==':memory:' && (resolve(file)+'/').startsWith(root)))throw Error('数据库须放在独立的私有目录中')
 if(file!==':memory:')mkdirSync(dirname(file),{recursive:true,mode:0o700})
 const raw=new DatabaseSync(file)
 if(file!==':memory:')chmodSync(file,0o600)
 raw.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; PRAGMA secure_delete=ON;')
 raw.exec(readFileSync(new URL('schema.sql',import.meta.url),'utf8'))
 raw.exec("CREATE TABLE IF NOT EXISTS voice_notes(message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE); CREATE INDEX IF NOT EXISTS recent_ai ON messages(id DESC) WHERE author='ai';")
 return {
  storeReply:(q,params,kind)=>storeReply(raw,q,params,kind),
  first:(q,...args)=>raw.prepare(q).get(...args),
  all:(q,...args)=>raw.prepare(q).all(...args),
  run:(q,...args)=>raw.prepare(q).run(...args),
  close:()=>raw.close()
 }
}
export async function issue(db,secret,who,phone) {
 const pin=String(randomInt(0,1e12)).padStart(12,'0')
 await pair(db,secret,who,phone,pin,Date.now()+86400000)
 return pin
}
const assets={'/':'family/index.html','/index.html':'family/index.html','/voice.js':'family/voice.js','/app.js':'family/app.js','/style.css':'family/style.css',
 '/media/icons.svg':'docs/media/icons.svg','/media/home.webp':'docs/media/home.webp','/favicon.ico':'docs/media/icon.png'}
const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',svg:'image/svg+xml',webp:'image/webp',png:'image/png'}
export function makeServer(env,db,provider=fetch,voice){
 const site=new URL(env.SITE_ORIGIN)
 const avatar=readFileSync(new URL('./docs/media/icon.png',import.meta.url))
 const handler=api({db,env,provider,voice,avatar:()=>avatar})
 return createServer({requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  const fail=status=>{if(!res.headersSent)res.writeHead(status,headers);res.end()}
  try{
   if(req.headers.host!==site.host || !/^\/(?![\/\\])/.test(req.url))return fail(403)
   const url=new URL(req.url,site)
   if(url.origin!==site.origin)return fail(403)
   if(Object.hasOwn(assets,url.pathname) && ['GET','HEAD'].includes(req.method)){
    const file=assets[url.pathname]
    const bytes=readFileSync(new URL(file,import.meta.url))
    res.writeHead(200,{...headers,'Content-Type':mime[file.split('.').pop()],'Content-Length':bytes.length})
    res.end(req.method==='HEAD'?undefined:bytes)
    return
   }
   if(!url.pathname.startsWith('/api/'))return fail(404)
   const cap=bodyLimit(url.pathname)
   let size=0
   const chunks=[]
   for await(const chunk of req){size+=chunk.length;if(size>cap)return fail(413);chunks.push(chunk)}
   const result=await handler(new Request(url,{method:req.method,headers:req.headers,
    body:req.method==='POST'?Buffer.concat(chunks):undefined}))
   res.writeHead(result.status,Object.fromEntries(result.headers))
   res.end(Buffer.from(await result.arrayBuffer()))
  }catch{fail(500)}
 })
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 process.umask(0o077)
 const port=Number(process.env.PORT||8787)
 const env={...process.env,SITE_ORIGIN:process.env.SITE_ORIGIN||'http://127.0.0.1:'+port}
 const db=database(env.FAMILY_DB)
 if(process.argv[2]==='pair'){
  if(!process.stdin.isTTY||!process.stdout.isTTY||!env.FAMILY_SECRET||env.FAMILY_SECRET.length<32)throw Error('请在服务端终端配置')
  const {createInterface}=await import('node:readline/promises')
  const cli=createInterface({input:process.stdin,output:process.stdout})
  try{
   const who=await cli.question('重置哪个成员？输入 dad 或 mom，其他输入取消 ')
   if(who==='dad'||who==='mom'){
    const phone=(await cli.question('家人手机号 ')).trim()
    console.log('新配对码，有效期 24 小时',await issue(db,env.FAMILY_SECRET,who,phone))
   }
  }finally{cli.close();db.close()}
 }else {
  makeServer(env,db).listen(port,'127.0.0.1',()=>console.log('家庭群服务已启动'))
 }
}
