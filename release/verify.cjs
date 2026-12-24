'use strict'
const assert=require('node:assert/strict')
const {once}=require('node:events')
const net=require('node:net')
const {setTimeout:sleep}=require('node:timers/promises')
const {frame}=require('./field.cjs')
const env=process.env
const local=env.SITE==='http://:8080'
const test=process.argv.includes('--simulate')
const guest=local?'http://127.0.0.1:18083':'https://'+env.SITE
const admin=local?'http://127.0.0.1:18081':'https://'+env.ADMIN_SITE
const operator=local?'http://127.0.0.1:18082':'https://'+env.OPERATOR_SITE
async function check(url,status=200,options={}){
  const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)})
  assert.equal(r.status,status,url+' returned '+r.status)
  return r
}
async function verify(){
  if(!local){
    assert.match(env.SITE||'',/^[a-z0-9.-]+$/)
    assert.equal(env.ADMIN_SITE,'admin.'+env.SITE)
    assert.equal(env.OPERATOR_SITE,'operator.'+env.SITE)
  }
  if(test)assert.ok(local&&env.TRACKER_IP==='127.0.0.1'&&env.TRACKER_PORT==='15027','Only simulate on a loopback rehearsal')
  for(let n=0;n<20;n++){
    try{await check(guest+'/health');break}catch{await sleep(500)}
  }
  const health=await (await check(guest+'/health')).json()
  assert.ok(health.ready&&!health.demo)
  for(const site of [guest,admin,operator]){
    assert.match(await (await check(site+'/')).text(),/<html/i)
    assert.match((await check(site+(site===guest?'/app.js':'/staff.js'))).headers.get('content-type'),/javascript/)
  }
  await check(guest+'/ops/view',404)
  await check(guest+'/staff',404)
  await check(admin+'/ops/view',401)
  await check(operator+'/ops/view',401)
  await check(guest+'/v1/search?q=Travv')
  const ws=new WebSocket(guest.replace(/^http/,'ws')+'/v1/ws')
  try{await once(ws,'open',{signal:AbortSignal.timeout(8000)})}finally{ws.close()}
  console.log('PASS health, static sites, scope, search, WebSocket')
  let cookie=''
  const post=(kind,b)=>check(admin+'/ops/'+kind,200,{method:'POST',headers:{cookie,'X-Travv':'1','Content-Type':'application/json'},body:JSON.stringify(b)})
  const r=await post('login',{username:env.ADMIN_ID,password:env.ADMIN_PASSWORD})
  cookie=r.headers.get('set-cookie').split(';')[0]
  const view=async()=>(await check(admin+'/ops/view',200,{headers:{cookie}})).json()
  try{
    const d=await view()
    assert.equal(d.user.role,'owner')
    console.log('PASS owner sign-in and staff API')
    if(!test)return
    const imei='000000000009876'
    if(!d.devices.some(d=>d.name==='Rehearsal 9876'))await post('device',{name:'Rehearsal 9876',imei,model:'FMB920 simulated'})
    const socket=net.createConnection(15027,'127.0.0.1')
    socket.setTimeout(8000,()=>socket.destroy(Error('Tracker timeout')))
    try{
      await once(socket,'connect')
      socket.write(Buffer.concat([Buffer.from([0,15]),Buffer.from(imei)]))
      assert.equal((await once(socket,'data'))[0][0],1)
      const ts=Date.now()
      const records=Array.from({length:5},(_,i)=>frame(ts-4000+i*1000))
      socket.write(JSON.stringify(records))
      if(env.JSON_COUNT_ACK==='true'){
        let reply=Buffer.alloc(0)
        while(reply.length<4)reply=Buffer.concat([reply,(await once(socket,'data'))[0]])
        assert.equal(reply.readUInt32BE(),5)
      }
      let found
      for(let i=0;i<30;i++){
        await sleep(120)
        found=(await view()).devices.find(d=>d.name==='Rehearsal 9876'&&d.ts===ts)
        if(found)break
      }
      assert.ok(found?.axes&&found.voltageMv===13000&&found.status==='idle')
      console.log('PASS tracker handshake, JSON, voltage, axes and staff inventory')
    }finally{socket.destroy()}
  }finally{await post('logout',{})}
}
verify().catch(err=>{console.error('Verification failed',err.message);process.exit(1)})
