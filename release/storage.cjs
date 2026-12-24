'use strict'
const {DatabaseSync}=require('node:sqlite')
const {randomUUID:uuid}=require('node:crypto')
const {km,status}=require('./tracker.cjs')
const {DAY,ist,midnight,iso,select,plans,project,advance,evaluate,summary,live}=require('./transit.cjs')
function open(path) {
  const db=new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;')
  db.exec([
    'CREATE TABLE IF NOT EXISTS objects(kind TEXT, id TEXT, org TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(kind,id))',
    'CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY, org TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL)',
    'CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, account TEXT NOT NULL, until INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS fixes(epoch TEXT, ts INTEGER, body TEXT NOT NULL, PRIMARY KEY(epoch,ts))',
    'CREATE INDEX IF NOT EXISTS expiry ON fixes(ts)',
    'CREATE TABLE IF NOT EXISTS incidents(id TEXT PRIMARY KEY, org TEXT, bus TEXT, epoch TEXT, ts INTEGER, type TEXT, state TEXT, ended INTEGER, body TEXT)',
    'CREATE INDEX IF NOT EXISTS incidentBus ON incidents(epoch,ts)',
    'CREATE TABLE IF NOT EXISTS journeys(id TEXT PRIMARY KEY, org TEXT, bus TEXT, epoch TEXT, start INTEGER, body TEXT)',
    'CREATE INDEX IF NOT EXISTS journeyStart ON journeys(start)',
    'CREATE TABLE IF NOT EXISTS audit(ts INTEGER, actor TEXT, action TEXT, target TEXT, org TEXT)',
    'CREATE INDEX IF NOT EXISTS auditTime ON audit(ts)'
  ].join(';'))
  const cache=new Map()
  function sql(q){
    if(!cache.has(q))cache.set(q,db.prepare(q))
    return cache.get(q)
  }
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE')
    try{const result=fn();db.exec('COMMIT');return result}
    catch(err){db.exec('ROLLBACK');throw err}
  }
  function save(kind,obj){
    sql('INSERT OR REPLACE INTO objects VALUES(?,?,?,?)').run(kind,obj.id,obj.org||'',JSON.stringify(obj))
    return obj
  }
  function get(kind,id){
    const row=sql('SELECT body FROM objects WHERE kind=? AND id=?').get(kind,id)
    return row?JSON.parse(row.body):null
  }
  function all(kind,org=''){
    return sql("SELECT body FROM objects WHERE kind=? AND (?='' OR org=?) ORDER BY rowid DESC").all(kind,org,org).map(r=>JSON.parse(r.body))
  }
  function audit(actor,action,target,org=''){
    sql('INSERT INTO audit VALUES(?,?,?,?,?)').run(Date.now(),actor,action,target,org)
  }
  function clean(){
    const now=Date.now()
    sql('DELETE FROM fixes WHERE ts<?').run(now-7*DAY)
    sql('DELETE FROM sessions WHERE until<=?').run(now)
  }
  const byDevice=new Map(), routes=new Map(), buses=new Map()
  function refresh(){
    byDevice.clear();routes.clear();buses.clear()
    const orgs=new Set(all('org').filter(o=>o.active).map(o=>o.id))
    for(const r of all('route'))routes.set(r.id,r)
    for(const d of all('device'))if(d.active)byDevice.set(d.imei,d)
    for(const b of all('bus')){
      b.visible=b.published&&orgs.has(b.org)&&b.routes.length>0
      b.lines=b.routes.map(id=>routes.get(id)).filter(Boolean)
      buses.set(b.id,b)
      const device=get('device',b.device)
      if(device&&byDevice.has(device.imei))byDevice.get(device.imei).bus=b
    }
  }
  refresh()
  const latest=b=>get('last',b.epoch)?.fix||null
  function ingest(imei,f){
    const device=byDevice.get(imei)
    if(!device)throw Error('Unknown device')
    const b=device.bus, epoch=b?.epoch||'device-'+device.id
    const prev=get('last',epoch)?.fix
    if(f.ts<Date.now()-7*DAY||f.ts<=prev?.ts)return false
    if(prev){
      const delta=(f.ts-prev.ts)/1000, dist=km(f,prev)
      if(delta<120&&dist>0.1+0.075*delta)return false
      if(f.speedKmh===null&&delta>=1&&delta<60)f.speedKmh=Math.round(dist*3600/delta)
    }
    atomic(()=>{
      if(b){
        const p=select(b,b.lines,f.ts),active=p&&p.start<=f.ts
        const near=active?project(f,p.route):b.lines.map(r=>project(f,r)).sort((a,b)=>a.offsetM-b.offsetM)[0]
        if(active){
          const row=sql('SELECT body FROM journeys WHERE id=?').get(p.id)
          const state=advance(p,row?JSON.parse(row.body):null,f,near,b.corridorM)
          sql('INSERT OR REPLACE INTO journeys VALUES(?,?,?,?,?,?)').run(p.id,b.org,b.id,epoch,p.start,JSON.stringify(state))
        }
        const {since,conditions}=evaluate(b,prev,f,near?.offsetM??null)
        f.since=since
        const incidents=sql("SELECT * FROM incidents WHERE epoch=? AND state!='resolved'").all(epoch)
        for(const event of incidents){
          if(event.type!=='potential_crash'&&event.state==='active'&&!conditions[event.type])
            sql("UPDATE incidents SET state='resolved',ended=? WHERE id=?").run(f.ts,event.id)
        }
        for(const [type,on] of Object.entries(conditions)){
          if(!on||incidents.some(e=>e.type===type))continue
          const body={lat:f.lat,lng:f.lng,speedKmh:f.speedKmh,offsetM:near?.offsetM??null,journeyId:active?p.id:null}
          sql('INSERT INTO incidents VALUES(?,?,?,?,?,?,?,?,?)').run(uuid(),b.org,b.id,epoch,f.ts,type,'active',null,JSON.stringify(body))
        }
        sql('INSERT INTO fixes VALUES(?,?,?)').run(epoch,f.ts,JSON.stringify(f))
      }
      save('last',{id:epoch,fix:f})
    })
    return true
  }
  function health(){
    return all('device').map(d=>{
      const device=byDevice.get(d.imei)
      const f=device?get('last',device.bus?.epoch||'device-'+d.id)?.fix:null
      return {id:d.id,name:d.name,model:d.model,active:d.active,lastFour:d.imei.slice(-4),busId:device?.bus?.id,
        status:status(f),ts:f?.ts,speedKmh:f?.speedKmh,ignition:f?.ignition,voltageMv:f?.externalMv,axes:f?.axes.every(Number.isFinite)||false}
    })
  }
  function events(b,date){
    const start=midnight(date)
    const rows=sql("SELECT * FROM incidents WHERE epoch=? AND ts<? AND (ts>=? OR ended IS NULL OR ended>=?) AND type IN ('potential_crash','geofence_violation','route_deviation') ORDER BY ts DESC LIMIT 100").all(b.epoch,start+DAY,start,start)
    return {busId:b.id,date,events:rows.map(e=>({eventId:e.id,type:e.type,status:e.state,start:iso(e.ts),end:iso(e.ended),...JSON.parse(e.body)}))}
  }
  function journey(b,p,now){
    const row=p?sql('SELECT body FROM journeys WHERE id=? AND epoch=?').get(p.id,b.epoch):null
    return summary(b,p,row?JSON.parse(row.body):null,now)
  }
  function info(b){
    return {busId:b.id,busName:b.name,registrationNumber:b.registration,ac:b.ac,seating:b.seating,
      routes:b.lines.map(({id,routeName,origin,destination})=>({routeId:id,routeName,origin,destination}))}
  }
  function snapshot(b,user,now=Date.now()){
    const p=select(b,b.lines,now)
    return {bus:info(b),live:live(b,latest(b),user,now),journey:journey(b,p,now),route:p?.route||b.lines[0]||null,safety:events(b,ist(now))}
  }
  return {db,sql,atomic,get,save,all,audit,clean,byDevice,buses,routes,refresh,latest,ingest,health,events,journey,info,snapshot}
}
module.exports={open}
