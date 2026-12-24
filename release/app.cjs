'use strict'
const http=require('node:http'),fs=require('node:fs'),path=require('node:path')
const {once}=require('node:events')
const {WebSocketServer}=require('ws')
const {open}=require('./storage.cjs')
const {receiver,privateIPv4}=require('./tracker.cjs')
const {bootstrap,login,current,revoke}=require('./auth.cjs')
const {passenger,location,bad}=require('./passenger.cjs')
const {view,change,report,playback,csv}=require('./operations.cjs')
const assets={
  '/':'public/index.html','/staff':'public/staff.html','/style.css':'public/style.css',
  '/app.js':'public/app.js','/staff.js':'public/staff.js','/ui.js':'public/ui.js',
  '/leaflet.js':'node_modules/leaflet/dist/leaflet.js','/leaflet.css':'node_modules/leaflet/dist/leaflet.css'
}
const types={'.css':'text/css','.html':'text/html','.js':'application/javascript'}
function send(res,data,status=200,type='application/json'){
  res.writeHead(status,{'Content-Type':type+'; charset=utf-8'})
  res.end(type==='application/json'?JSON.stringify(data):data)
}
async function body(req){
  if(!req.headers['content-type']?.startsWith('application/json')||req.headers['x-travv']!=='1')bad('Expected JSON and X-Travv: 1',415)
  let size=0, chunks=[]
  for await(const chunk of req){size+=chunk.length;if(size>2000000)bad('Body too large',413);chunks.push(chunk)}
  try{const o=JSON.parse(Buffer.concat(chunks).toString());if(o&&typeof o==='object'&&!Array.isArray(o))return o}catch{}
  bad('Invalid request')
}
function quota(){
  const counts=new Map()
  return (key,max)=>{
    const now=Date.now(),old=counts.get(key)
    if(!old||now>=old.end){
      if(counts.size>30000){for(const [k,v] of counts)if(v.end<=now)counts.delete(k);if(counts.size>30000)return false}
      counts.set(key,{end:now+60000,n:1});return true
    }
    return ++old.n<=max
  }
}
async function start(env=process.env,demo=false){
  const host=demo?'127.0.0.1':env.HTTP_HOST||'127.0.0.1'
  const trackerHost=demo?'127.0.0.1':env.TRACKER_HOST||'127.0.0.1'
  if(!privateIPv4(trackerHost)&&!(env.CONTAINER==='1'&&trackerHost==='0.0.0.0'))throw Error('Private tracker interface required')
  if(!privateIPv4(host)&&!(env.CONTAINER==='1'&&host==='0.0.0.0'))throw Error('Private HTTP interface required')
  const dbfile=demo?':memory:':path.resolve(env.DB_FILE||'data/travv.sqlite')
  if(!demo)fs.mkdirSync(path.dirname(dbfile),{recursive:true,mode:0o700})
  if(!demo&&!['true','false'].includes(env.JSON_COUNT_ACK||'false'))throw Error('Set JSON_COUNT_ACK to true or false')
  const s=open(dbfile)
  await bootstrap(s,demo?{ADMIN_ID:'owner',ADMIN_PASSWORD:'Travv-local-only'}:env)
  if(demo)await require('./demo.cjs').seed(s,'Travv-local-only')
  s.clean()
  const limit=quota(), streams=new Map(), wss=new WebSocketServer({noServer:true,maxPayload:4096,perMessageDeflate:false})
  const addr=req=>env.TRUST_CADDY==='1'&&req.headers['x-real-ip']||req.socket.remoteAddress
  function notify(){
    for(const [res,key] of streams) {
      if(!current(s,key)||res.writableLength>65536)res.end()
      else res.write('data: refresh\n\n')
    }
  }
  function push(ws,force=false){
    if(!ws.bus||ws.readyState!==1)return
    const b=s.buses.get(ws.bus)
    if(!b?.visible){ws.close(1008,'Service unavailable');return}
    if(ws.bufferedAmount>500000){ws.close(1013);return}
    const stamp=s.latest(b)?.ts
    if(!force && stamp===ws.stamp && Date.now()-ws.sent<15000)return
    const snapshot=s.snapshot(b,ws.user)
    for(const type of ['live','journey','safety'])ws.send(JSON.stringify({type,busId:ws.bus,data:snapshot[type]}))
    ws.stamp=stamp;ws.sent=Date.now()
  }
  wss.on('connection',(ws,req)=>{
    ws.alive=true
    ws.on('error',()=>ws.terminate())
    ws.on('pong',()=>{ws.alive=true})
    ws.on('message',data=>{
      if(!limit('sub'+addr(req),240))return ws.close(1008)
      try{
        const request=JSON.parse(data.toString())
        if(request.type==='unsubscribe'){ws.bus=null;ws.user=null;return}
        if(request.type!=='subscribe'||!s.buses.get(request.busId)?.visible)throw Error()
        ws.user=location(request);ws.bus=request.busId;push(ws,true)
      }catch{ws.send(JSON.stringify({type:'error',message:'Invalid subscription'}))}
    })
  })
  const tcp=receiver({
    known:id=>s.byDevice.has(id),countAck:env.JSON_COUNT_ACK==='true',
    accept(id,f){
      const before=s.sql('SELECT max(rowid) AS n FROM incidents').get().n
      if(!s.ingest(id,f))return
      const bus=s.byDevice.get(id)?.bus
      if(bus)for(const ws of wss.clients)if(ws.bus===bus.id)push(ws)
      if(before!==s.sql('SELECT max(rowid) AS n FROM incidents').get().n)notify()
    },
    reject(_,cause){console.warn('Tracker message rejected:',cause)}
  })
  async function handle(req,res){
    const url=new URL(req.url,'http://localhost'),p=url.pathname,q=Object.fromEntries(url.searchParams)
    const ip=addr(req),get=req.method==='GET',post=req.method==='POST'
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin')
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    if(!get&&!post)bad('Method not allowed',405)
    if(get&&p==='/health')return send(res,{ready:s.sql('SELECT 1 AS ok').get().ok===1,demo})
    if(!limit('api'+ip,600))bad('Rate limit',429)
    if(get&&p.startsWith('/v1/'))return send(res,passenger(s,p,q))
    if(get&&Object.hasOwn(assets,p)){
      const file=assets[p]
      return send(res,fs.readFileSync(path.join(__dirname,file)),200,types[path.extname(file)])
    }
    if(get&&p==='/config')return send(res,{demo,tiles:env.TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',attribution:env.TILE_ATTRIBUTION||'© OpenStreetMap contributors'})
    if(!p.startsWith('/ops/'))bad('Not found',404)
    const key=req.headers.cookie?.match(/(?:^|;\s*)travv=([a-f0-9]{64})(?:;|$)/)?.[1]
    const cookie=(token,age)=>res.setHeader('Set-Cookie','travv='+token+'; Path=/ops; HttpOnly; SameSite=Strict; Max-Age='+age+(env.COOKIE_SECURE==='1'?'; Secure':''))
    if(post&&p==='/ops/login'){
      if(!limit('login'+ip,15))bad('Try later',429)
      const token=await login(s,await body(req));cookie(token,3600)
      return send(res,{user:current(s,token)})
    }
    const u=current(s,key)
    if(!u)bad('Sign in required',401)
    if(get&&p.startsWith('/ops/document/')){
      const id=p.slice('/ops/document/'.length),doc=s.get('document',id)
      if(!doc||!['owner','operator'].includes(u.role)||u.org&&doc.org!==u.org)bad('File unavailable',404)
      const file=s.sql('SELECT * FROM attachments WHERE id=? AND org=?').get(id,doc.org)
      if(!file)bad('File unavailable',404)
      s.audit(u.id,'download',id,doc.org)
      const ext={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg'}[file.mime]
      res.writeHead(200,{'Content-Type':file.mime,'Content-Disposition':'attachment; filename="travv-'+id+'.'+ext+'"','Content-Security-Policy':"default-src 'none'; sandbox"})
      res.end(file.bytes);return
    }
    if(get&&p==='/ops/view')return send(res,view(s,u))
    if(get&&p==='/ops/stream'){
      if(streams.size>=500)bad('Stream limit',429)
      res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'})
      res.write(': connected\n\n')
      streams.set(res,key)
      res.on('close',()=>streams.delete(res))
      return
    }
    if(get&&p==='/ops/playback')return send(res,playback(s,u,q))
    if(get&&p==='/ops/report'){
      const rows=report(s,u,q)
      if(q.format!=='csv')return send(res,rows)
      res.setHeader('Content-Disposition','attachment; filename="travv.csv"')
      return send(res,csv(rows),200,'text/csv')
    }
    if(post){
      const payload=await body(req)
      if(!current(s,key))bad('Session expired',401)
      if(p==='/ops/password'){
        if(!limit('password'+ip,10))bad('Try later',429)
        await require('./auth.cjs').password(s,u,payload)
        cookie('',0);notify();return send(res,{ok:true})
      }
      if(p==='/ops/logout'){revoke(s,u.id);cookie('',0);return send(res,{ok:true})}
      const result=await change(s,u,p.slice(5),payload)
      notify()
      for(const ws of wss.clients)push(ws,true)
      return send(res,result)
    }
    bad('Not found',404)
  }
  const server=http.createServer((req,res)=>{
    handle(req,res).catch(e=>{
      const code=Number.isInteger(e.code)&&e.code>=400&&e.code<600?e.code:500
      if(code===500)console.error('Request error',e.name,e.code||'unknown')
      if(!res.headersSent)send(res,{message:code===500?'Request failed':e.message},code)
      else res.destroy()
    })
  })
  server.requestTimeout=20000
  server.on('upgrade',(req,socket,head)=>{
    if(req.url!=='/v1/ws'||wss.clients.size>=1000||!limit('ws'+addr(req),100))return socket.destroy()
    wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req))
  })
  tcp.listen(Number(env.TRACKER_PORT??(demo?15027:5027)),trackerHost);await once(tcp,'listening')
  server.listen(Number(env.PORT??4000),host);await once(server,'listening')
  const stop=demo?require('./demo.cjs').simulate(s,tcp.address().port):()=>{}
  const timers=[setInterval(()=>s.clean(),3600000),setInterval(()=>{
    notify()
    for(const ws of wss.clients){
      if(!ws.alive){ws.terminate();continue}
      ws.alive=false;ws.ping();push(ws)
    }
  },30000)]
  async function close(){
    timers.forEach(clearInterval);stop()
    for(const ws of wss.clients)ws.terminate()
    for(const res of streams.keys())res.end()
    wss.close();tcp.disconnect()
    const closed=Promise.all([server,tcp].map(x=>new Promise(resolve=>x.close(resolve))))
    server.closeAllConnections();await closed
    s.db.close()
  }
  return {server,tcp,s,close}
}
module.exports={start}
if(require.main===module)start(process.env,process.argv.includes('--demo')).then(({server,tcp,close})=>{
  console.log('HTTP',server.address().port,'Tracker TCP',tcp.address().port)
  let stopping=false
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{if(!stopping){stopping=true;close()}})
}).catch(err=>{console.error('Startup failed',err.message);process.exit(1)})
