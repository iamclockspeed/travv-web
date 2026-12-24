'use strict'
// The same frame decoder drives the commissioning receiver and the fleet service.
function num(x) {
  if (typeof x !== 'number' && (typeof x !== 'string' || !x.trim())) return null
  return Number.isFinite(+x) ? +x : null
}
function validPoint({lat,lng}) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat)<=90 && Math.abs(lng)<=180
}
function km(a,b) {
  const r=Math.PI/180
  const h=Math.sin((a.lat-b.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((a.lng-b.lng)*r/2)**2
  return 12742*Math.asin(Math.sqrt(Math.min(1,h)))
}
function normalize(raw,now=Date.now()) {
  const r=raw?.state?.reported
  if (!r || typeof r.latlng!=='string') throw Error('missing-gps')
  const coords=r.latlng.split(',').map(num)
  const [lat,lng]=coords, ts=num(r.ts), sat=num(r.sat??r.satellites)
  const speedKmh=num(r.sp??r.speed??r[24]), ignition=num(r[239])
  if(coords.length!==2 || !validPoint({lat,lng}) || (!lat&&!lng) ||
     !Number.isSafeInteger(ts) || ts<1e12 || ts>now+30000 ||
     (sat!==null && sat<=0) || (speedKmh!==null && (speedKmh<0 || speedKmh>300))) throw Error('bad-fix')
  return {ts,lat,lng,sat,speedKmh,ignition:ignition===1?'on':ignition===0?'off':null,
    externalMv:num(r[66]),battery:num(r[113]),axes:[17,18,19].map(id=>num(r[id]))}
}
function decoder({known,accept,write,countAck=false,identified=()=>{}}) {
  let imei='', hello=0, depth=0, quote=false, escape=false, bytes=[]
  const utf8=new TextDecoder('utf-8',{fatal:true})
  return chunk=>{
    for(const c of chunk) {
      if(hello<17) {
        if(hello<2 ? c!==(hello?15:0) : c<48 || c>57) throw Error('bad-hello')
        if(hello>=2) imei+=String.fromCharCode(c)
        if(++hello===17) {
          if(!known(imei)) { write([0]); throw Error('unknown-device') }
          write([1]); identified(imei)
        }
        continue
      }
      if(!depth && [9,10,13,32].includes(c)) continue
      if(!depth && c!==123 && c!==91) throw Error('expected-json')
      if(bytes.length>=131072) throw Error('frame-too-long')
      bytes.push(c)
      if(quote) {
        if(escape) escape=false
        else if(c===92) escape=true
        else if(c===34) quote=false
        continue
      }
      if(c===34) quote=true
      else if(c===123 || c===91) {
        if(++depth>32) throw Error('too-deep')
      } else if((c===125 || c===93) && --depth===0) {
        const value=JSON.parse(utf8.decode(Uint8Array.from(bytes)))
        bytes=[]
        const items=Array.isArray(value)?value:[value]
        if(!items.length || items.length>256) throw Error('batch-size')
        const points=items.map(item=>normalize(item))
        for(const point of points) accept(imei,point)
        if(countAck) write([0,0,items.length>>8,items.length&255])
      }
    }
  }
}
function receiver(options) {
  const net=require('node:net'), sockets=new Set()
  const server=net.createServer(s=>{
    sockets.add(s)
    s.on('error',()=>s.destroy())
    s.once('close',()=>sockets.delete(s))
    s.setTimeout(15000,()=>s.destroy())
    let authenticated=false
    const read=decoder({...options,write:a=>s.write(Buffer.from(a)),identified:id=>{
      authenticated=true
      s.setTimeout(180000)
      options.identified?.(id)
    }})
    s.on('data',buf=>{
      try {read(buf)}
      catch(err) {
        s.removeAllListeners('data')
        options.reject?.(authenticated,err.message==='unknown-device'?'unregistered':'invalid')
        s.end()
        s.destroySoon()
      }
    })
  })
  server.maxConnections=options.maxConnections||1000
  server.disconnect=()=>{for(const s of sockets)s.destroy()}
  return server
}
function privateIPv4(ip) {
  return require('node:net').isIPv4(ip) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
}
function status(f,t=Date.now()) {
  return !f || t-f.ts>=60000?'offline':f.speedKmh>=4?'active':f.ignition==='on'?'idle':'parked'
}
module.exports={km,num,normalize,validPoint,decoder,receiver,privateIPv4,status}
