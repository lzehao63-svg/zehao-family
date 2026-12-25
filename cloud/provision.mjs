// Local operator only. D1 receives role IDs and HMAC lookups.
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {registrationStatements} from '../group.mjs'

const target=process.argv[2]
if(!['--remote','--local'].includes(target))throw Error('请选择 --remote 或 --local')
if(target==='--remote'&&!process.stdout.isTTY)throw Error('请在本机终端操作')
const [secret,dad,mom,viewer]=readFileSync(0,'utf8').trim().split(/\r?\n/)
if(!/^[a-zA-Z0-9_-]{32,128}$/.test(secret))throw Error('服务端配置格式不对')
const sql=registrationStatements(secret,{dad,mom,viewer}).map(({sql,params})=>{
 let i=0
 return sql.replace(/\?/g,()=>{
  const p=params[i++]
  if(p===1)return '1'
  if(!/^(?:dad|mom|[0-9a-f]{64})$/.test(p))throw Error('登记参数无效')
  return "'"+p+"'"
 })
}).join(';\n')+';'
const command=process.env.WRANGLER_BIN||'wrangler'
const result=spawnSync(command,['d1','execute','DB','--config','cloud/wrangler.json',target,'--yes','--command',sql],{
 cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:'ignore',timeout:60000
})
if(result.status!==0)throw Error('未确认写入，请核对 Wrangler 登录、配置、绑定和表结构')
console.log('已登记三位家人，使用同一个网址登录。')
