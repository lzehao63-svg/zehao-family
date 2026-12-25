import {mkdirSync,copyFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const out=root+'cloud/dist/'
mkdirSync(out+'media',{recursive:true})
for(const file of ['index.html','style.css','voice.js','live.js','app.js'])copyFileSync(root+'family/'+file,out+file)
for(const file of ['icons.svg','home.webp','icon.png','LUCIDE-LICENSE.txt'])copyFileSync(root+'docs/media/'+file,out+'media/'+file)
