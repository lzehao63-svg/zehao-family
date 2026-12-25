// Run only on the operator's machine. Never print the private code to a log.
import {spawnSync} from 'node:child_process'
import {randomInt} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {proof} from '../group.mjs'
import {fileURLToPath} from 'node:url'
const target=process.argv[2]
if(!['--remote','--local'].includes(target)||!process.stdout.isTTY)throw Error('请在本机终端操作')
const secret=readFileSync(0,'utf8').trim()
if(!/^[a-zA-Z0-9_-]{32,128}$/.test(secret))throw Error('配置格式不对')
const code=String(randomInt(0,1e12)).padStart(12,'0')
const digest=proof(secret,'viewer',code)
const sql="INSERT INTO family_viewer(slot,challenge,until_ms) VALUES(1,'"+digest+"',"+(Date.now()+86400000)+") ON CONFLICT(slot) DO UPDATE SET challenge=excluded.challenge,until_ms=excluded.until_ms,session=NULL,expires=NULL"
const wrangler=process.env.WRANGLER_BIN||'wrangler'
const result=spawnSync(wrangler,['d1','execute','DB','--config','cloud/wrangler.json',target,'--yes','--command',sql],{cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:'ignore',timeout:60000})
if(result.status!==0)throw Error('未确认写入，请核对 D1 配置')
console.log('本人只读查看码，仅限自己使用，24 小时内有效',code)
