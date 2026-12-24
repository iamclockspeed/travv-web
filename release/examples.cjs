// Generate synthetic response examples from an isolated in-memory demo.
const {start}=require('./app.cjs')
const {setTimeout:sleep}=require('node:timers/promises')
const {once}=require('node:events')
const fs=require('node:fs')
async function collect(file){
  const demo=await start({PORT:0,TRACKER_PORT:0},true)
  try{
    const base='http://127.0.0.1:'+demo.server.address().port
    for(let i=0;i<50&&!demo.s.health().every(d=>d.ts);i++)await sleep(80)
    const out={source:'synthetic demo',capturedAt:new Date().toISOString(),rest:{},ws:[]}
    for(const path of ['/v1/search?q=Hirakud','/v1/routes','/v1/routes/line-0-0','/v1/buses/nearby?lat=21.4669&lng=83.9712&radiusKm=50',
      '/v1/buses/demo-0','/v1/buses/demo-0/live?lat=21.4669&lng=83.9712','/v1/buses/demo-0/journey','/v1/buses/demo-0/safety-events','/v1/buses/demo-0/snapshot']){
      const r=await fetch(base+path)
      if(!r.ok)throw Error('Example request failed')
      out.rest[path]=await r.json()
    }
    const ws=new WebSocket(base.replace('http','ws')+'/v1/ws')
    try{
      ws.addEventListener('message',e=>out.ws.push(JSON.parse(e.data)))
      await once(ws,'open',{signal:AbortSignal.timeout(6000)})
      ws.send(JSON.stringify({type:'subscribe',busId:'demo-0'}))
      for(let i=0;i<60&&out.ws.length<3;i++)await sleep(50)
      if(out.ws.length<3)throw Error('WebSocket example incomplete')
    }finally{ws.close()}
    const json=JSON.stringify(out,null,2)
    if(/imei|password|cookie|token|operator@example|deviceId/i.test(json))throw Error('Unexpected staff data')
    fs.writeFileSync(file,json+'\n',{flag:'wx'})
  }finally{await demo.close()}
}
collect(process.argv[2]||'examples.json').catch(e=>{console.error(e.message);process.exit(1)})
