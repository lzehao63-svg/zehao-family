import {mkdirSync,copyFileSync,readFileSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const out=root+'cloud/dist/'
mkdirSync(out+'media',{recursive:true})
for(const file of ['index.html','style.css','voice.js','live.js','app.js','tone.js','tone-worker.mjs','openvoice.mjs'])copyFileSync(root+'family/'+file,out+file)
for(const file of ['icons.svg','home.webp','icon.png','LUCIDE-LICENSE.txt'])copyFileSync(root+'docs/media/'+file,out+'media/'+file)
const dir=root+'cloud/tone-assets/'
if(existsSync(dir)){
 mkdirSync(out+'tone-v1/',{recursive:true})
 const assets=JSON.parse(readFileSync(root+'cloud/tone-assets.json'))
 for(const [file,hash] of Object.entries(assets)){
  if(!/^[a-z0-9.-]+$/.test(file)||createHash('sha256').update(readFileSync(dir+file)).digest('hex')!==hash)throw Error('音色程序校验失败')
  copyFileSync(dir+file,out+'tone-v1/'+file)
 }
}
