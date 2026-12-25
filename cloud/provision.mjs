// Local operator only. Emits a lookup proof, never the phone number, password or pairing code to D1.
import {spawnSync} from 'node:child_process'
import {randomInt} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {proof} from '../group.mjs'
import {fileURLToPath} from 'node:url'
const [who,target]=process.argv.slice(2)
if(!['dad','mom'].includes(who)||!['--remote','--local'].includes(target))throw Error('必须指定 dad / mom 以及 --remote / --local')
if(target==='--remote'&&!process.stdout.isTTY)throw Error('请在本机终端操作')
const [secret,phone]=readFileSync(0,'utf8').trim().split(/\r?\n/)
if(!secret||!/^[a-zA-Z0-9_-]{32,128}$/.test(secret)||!/^1[3-9]\d{9}$/.test(phone||''))throw Error('配置格式不对')
const code=String(randomInt(0,1e12)).padStart(12,'0')
const digest=proof(secret,phone,code)
const sql="INSERT INTO members(who,challenge,until_ms) VALUES('"+who+"','"+digest+"',"+(Date.now()+86400000)+") ON CONFLICT(who) DO UPDATE SET challenge=excluded.challenge,until_ms=excluded.until_ms,session=NULL,expires=NULL"
const command=process.env.WRANGLER_BIN||'wrangler'
const result=spawnSync(command,['d1','execute','DB','--config','cloud/wrangler.json',target,'--yes','--command',sql],{cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:['ignore','ignore','ignore'],timeout:60000})
if(result.status!==0)throw Error('未确认写入，请核对 Wrangler 登录、配置、绑定和表结构')
console.log((who==='dad'?'爸爸':'妈妈')+'的单次配对码，有效期 24 小时',code)
