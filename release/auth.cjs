'use strict'
const crypto=require('node:crypto')
const scrypt=require('node:util').promisify(crypto.scrypt)
const {bad}=require('./passenger.cjs')
const digest=x=>crypto.createHash('sha256').update(x).digest('hex')
const rand=()=>crypto.randomBytes(32).toString('hex')
const fields=['owner','manager','analyst','support','operator']
function username(value){
  if(typeof value!=='string'||!/^[a-zA-Z0-9_.@+-]{3,100}$/.test(value))bad('Use a valid sign-in ID')
  return value.toLowerCase()
}
async function credentials(pass,salt=rand()){
  if(typeof pass!=='string'||pass.length<12||pass.length>128)bad('Password must contain 12–128 characters')
  return {salt,hash:(await scrypt(pass,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024})).toString('hex')}
}
async function bootstrap(s,env){
  if(s.all('user').some(x=>x.role==='owner'))return
  s.save('user',{id:username(env.ADMIN_ID),role:'owner',org:'',active:true,...await credentials(env.ADMIN_PASSWORD)})
}
function enabled(s,u){return u?.active&&(!u.org||s.get('org',u.org)?.active)}
async function login(s,body){
  const id=username(body.username),u=s.get('user',id)
  const cred=await credentials(body.password,u?.salt)
  if(!enabled(s,u)||!crypto.timingSafeEqual(Buffer.from(cred.hash,'hex'),Buffer.from(u.hash,'hex'))||
     s.get('user',id)?.hash!==cred.hash||!enabled(s,s.get('user',id))){
    s.audit('guest','login-denied','');bad('Invalid credentials',401)
  }
  const key=rand()
  s.sql('INSERT INTO sessions VALUES(?,?,?)').run(digest(key),id,Date.now()+3600000)
  s.audit(id,'login','',u.org)
  return key
}
function current(s,key){
  if(!key||!/^[a-f0-9]{64}$/.test(key))return null
  const row=s.sql('SELECT account FROM sessions WHERE token=? AND until>?').get(digest(key),Date.now())
  const u=row&&s.get('user',row.account)
  if(enabled(s,u))return {id:u.id,role:u.role,org:u.org}
  return null
}
function revoke(s,id){s.sql('DELETE FROM sessions WHERE account=?').run(id)}
async function password(s,u,b){
  const old=s.get('user',u.id)
  if(!enabled(s,old))bad('Sign in required',401)
  const previous=await credentials(b.currentPassword,old.salt)
  if(!crypto.timingSafeEqual(Buffer.from(previous.hash,'hex'),Buffer.from(old.hash,'hex')))bad('Current password invalid',403)
  if(b.newPassword===b.currentPassword)bad('Choose a new password')
  const next=await credentials(b.newPassword)
  s.atomic(()=>{
    const latest=s.get('user',u.id)
    if(!enabled(s,latest)||latest.hash!==old.hash||latest.role!==u.role||latest.org!==u.org)bad('Account changed. Sign in again',401)
    s.save('user',{...latest,...next})
    revoke(s,u.id)
    s.audit(u.id,'password changed',u.id,u.org)
  })
}
module.exports={password,fields,username,credentials,bootstrap,login,current,revoke}
