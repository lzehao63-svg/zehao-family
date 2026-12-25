import {Buffer} from 'node:buffer'

export const isPortrait=person=>['ai','mom','dad'].includes(person)
const label=person=>new TextEncoder().encode('family/avatar/v1/'+person)
async function key(secret,person){
 if(!isPortrait(person)||typeof secret!=='string'||secret.length<32)throw Error('avatar configuration')
 const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),'HKDF',false,['deriveKey'])
 return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:label('family'),info:label(person)},material,
   {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
export function checkJpeg(img){
 if(!img||img.length<64||img.length>131072||img[0]!==255||img[1]!==216||
     img.at(-2)!==255||img.at(-1)!==217||img.includes('Exif\0')||img.includes('http://ns.adobe.com/'))throw Error('avatar format')
 return img
}
// Only the offline provisioning script calls sealPortrait. There is no web upload route.
export async function sealPortrait(secret,person,jpeg){
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:label(person)},await key(secret,person),checkJpeg(jpeg))
 return Buffer.concat([iv,new Uint8Array(body)]).toString('base64')
}
export async function openPortrait(secret,person,sealed){
 const raw=Buffer.from(sealed,'base64')
 const jpeg=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.subarray(0,12),additionalData:label(person)},
   await key(secret,person),raw.subarray(12))
 return checkJpeg(Buffer.from(jpeg))
}
