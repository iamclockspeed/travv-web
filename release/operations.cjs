'use strict'
const {randomUUID:uuid}=require('node:crypto')
const {bad}=require('./passenger.cjs')
const {midnight,ist,route,timetable,DAY}=require('./transit.cjs')
const {validPoint}=require('./tracker.cjs')
const {fields,username,credentials,revoke}=require('./auth.cjs')
const access={
  owner:['org','user','device','route','bus','schedule','incident','case','document','crew','log','audit','report','playback'],
  manager:['route','dispatch','schedule','incident','deviceHealth','report','playback'],
  analyst:['report','playback'],
  support:['case'],
  operator:['schedule','crew','log','case','document','report','playback']
}
const allowed=(u,k)=>access[u.role].includes(k)
function requireAccess(u,k){if(!allowed(u,k))bad('Permission denied',403)}
function text(x,n=100,optional=false){
  if(optional&&(x==null||x===''))return ''
  if(typeof x!=='string'||x.length>n||(!optional&&!x.trim()))bad('Check required fields and text lengths')
  return x.trim()
}
function choice(x,values){if(!values.includes(x))bad('Invalid selection');return x}
function number(x,min=0,max=1e8){if(!Number.isFinite(x)||x<min||x>max)bad('Check numeric fields');return Math.round(x*100)/100}
function date(x,opt=false){
  if(opt&&!x)return ''
  try{midnight(x)}catch{bad('Use dates in YYYY-MM-DD format')}
  return x
}
function lookup(s,u,kind,id){
  const row=typeof id==='string'&&s.get(kind,id)
  if(!row||(u.org&&row.org!==u.org))bad('Record unavailable',404)
  return row
}
function validate(fn){try{return fn()}catch(e){bad(e.message)}}
function dispatch(s,old,b){
  const fence=b.fence?{lat:b.fence.lat,lng:b.fence.lng,radiusM:number(b.fence.radiusM,20,500000)}:null
  if(fence&&!validPoint(fence))bad('Invalid geofence')
  const published=b.published===true
  if(published&&(!s.get('org',old.org)?.active||!s.get('device',old.device)?.active||!old.routes.length||!old.runs.length))
    bad('Assign an active operator, tracker, route and timetable first')
  return {...old,published,speedLimit:number(b.speedLimit,5,160),corridorM:number(b.corridorM,20,5000),fence}
}
async function change(s,u,k,b){
  requireAccess(u,k)
  if(!b||Array.isArray(b)||typeof b!=='object')bad('Send a JSON object')
  const id=b.id?text(b.id):uuid(),own=(kind,key)=>lookup(s,u,kind,key)
  const old=b.id&&!['user','incident','schedule','dispatch'].includes(k)?own(k,id):null
  const key=k==='user'?username(b.username):id
  const cred=k==='user'&&b.password?await credentials(b.password):null
  if(k==='user' && s.get('user',u.id)?.role!=='owner')bad('Access denied',403)
  const item=s.atomic(()=>{
    let row,kind=k
    const active=b.active!==false
    if(k==='org'){
      row={id,name:text(b.name),active}
      if(!active){
        for(const user of s.all('user',id))revoke(s,user.id)
        for(const bus of s.all('bus',id))s.save('bus',{...bus,published:false})
      }
    } else if(k==='user'){
      const user=s.get('user',key)
      if(user?.role==='owner'||(!b.id&&user)||b.id&&(!user||key!==b.id))bad('Use a unique sign-in ID',409)
      if(!user&&!cred)bad('Choose an initial password')
      const role=choice(b.role,fields.slice(1))
      const org=role==='operator'?own('org',b.org).id:''
      row={...user,id:key,role,active,org,...cred}
      revoke(s,key)
    } else if(k==='device'){
      const imei=b.imei||old?.imei
      if(typeof imei!=='string'||!/^\d{15}$/.test(imei)||s.all('device').some(x=>x.id!==id&&x.imei===imei))bad('Enter a unique 15-digit IMEI')
      if(old&&old.imei!==imei)bad('Register replacement hardware as a new device')
      row={id,imei,model:text(b.model),name:text(b.name),active}
      if(!active)for(const bus of s.all('bus').filter(x=>x.device===id))s.save('bus',{...bus,published:false})
    } else if(k==='route'){
      if(s.all('bus').some(bus=>bus.routes.includes(id)&&bus.published))bad('Unpublish affected buses before editing a route',409)
      row=validate(()=>route(id,text(b.routeName),b.points))
      for(const bus of s.all('bus').filter(bus=>bus.routes.includes(id))){
        validate(()=>timetable(bus.runs,bus.routes.map(key=>key===id?row:s.get('route',key))))
        s.save('bus',{...bus,epoch:uuid()})
      }
    } else if(k==='bus'){
      const org=own('org',b.org).id,device=own('device',b.device).id
      const registration=text(b.registration,32).toUpperCase()
      if(s.all('bus').some(x=>x.id!==id&&(x.device===device||x.registration===registration)))bad('Registration or tracker already assigned')
      if(!Array.isArray(b.routes)||b.routes.length>100)bad('Select bus routes')
      const routes=Array.from(new Set(b.routes.map(x=>own('route',x).id)))
      const changed=!old||old.org!==org||old.device!==device
      const epoch=changed?uuid():old.epoch
      const runs=changed?[]:old.runs.filter(x=>routes.includes(x.routeId))
      row=dispatch(s,{id,org,device,registration,epoch,name:text(b.name),ac:!!b.ac,seating:text(b.seating||'Seater'),routes,runs},b)
    } else if(k==='dispatch'){
      kind='bus';row=dispatch(s,own('bus',id),b)
    } else if(k==='schedule'){
      kind='bus'
      const bus=own('bus',id)
      const runs=validate(()=>timetable(b.runs,bus.routes.map(x=>s.get('route',x))))
      if(bus.published&&!runs.length)bad('Unpublish before removing all departures')
      row={...bus,runs}
    } else if(k==='crew'){
      const bus=own('bus',b.bus)
      const role=choice(b.role,['Driver','Conductor'])
      row={id,bus:bus.id,org:bus.org,name:text(b.name),phone:text(b.phone,24),role,active,
        licence:text(b.licence,60,role!=='Driver'),expiry:date(b.expiry,true)}
    } else if(k==='log'){
      const bus=own('bus',b.bus),fuel=b.type==='Fuel'
      row={id,bus:bus.id,org:bus.org,type:choice(b.type,['Fuel','Maintenance']),date:date(b.date),
        description:text(b.description,300),cost:number(b.cost),litres:fuel?number(b.litres,0.01):0,
        odometer:number(b.odometer),status:fuel?'Completed':choice(b.status,['Planned','Completed']),due:fuel?'':date(b.due,true)}
    } else if(k==='document'){
      const bus=own('bus',b.bus)
      row={id,bus:bus.id,org:bus.org,name:text(b.name),number:text(b.number,80),expiry:date(b.expiry),verified:!u.org&&b.verified===true}
    } else if(k==='case'){
      if(u.org){
        if(old)bad('Please create a new request')
        row={id,org:u.org,type:choice(b.type,['Support','Feedback']),message:text(b.message,2000),state:'Open',reply:'',created:Date.now()}
      }else{
        if(!old)bad('Select an existing case')
        row={...old,state:choice(b.state,['Open','In review','Resolved']),reply:text(b.reply,2000)}
      }
      row.updated=Date.now()
    } else if(k==='incident'){
      const state=choice(b.state,['under_review','resolved'])
      const result=s.sql("UPDATE incidents SET state=?,ended=? WHERE id=? AND state!='resolved'").run(state,state==='resolved'?Date.now():null,id)
      if(!result.changes)bad('Incident unavailable',404)
      s.audit(u.id,k+' '+state,id)
      return {id}
    } else bad('Unsupported operation')
    if(kind==='document'){
      const exists=s.sql('SELECT org FROM attachments WHERE id=?').get(row.id)
      if(exists&&exists.org!==row.org)bad('Create a new document for another operator')
      if(b.attachment){
        const value=text(b.attachment,1850000)
        if(!/^[a-zA-Z0-9+/=]+$/.test(value))bad('Invalid attachment')
        const bytes=Buffer.from(value,'base64')
        const mime=bytes.subarray(0,5).toString()==='%PDF-'?'application/pdf':
          bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':
          bytes.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':null
        if(!mime||bytes.length>1310720)bad('Upload a PDF, JPG or PNG up to 1.25 MiB')
        s.sql('INSERT OR REPLACE INTO attachments VALUES(?,?,?,?)').run(row.id,row.org,mime,bytes)
      }
      row.attached=Boolean(b.attachment||exists)
    }
    s.save(kind,row)
    s.audit(u.id,k+' saved',key,row.org)
    return {id:key}
  })
  if(['bus','org','device','route','schedule','dispatch'].includes(k))s.refresh()
  return item
}
function view(s,u){
  const has=k=>allowed(u,k), data={user:u,access:access[u.role],notices:[]}
  const staffFleet=has('report')
  if(staffFleet){
    data.buses=s.all('bus',u.org).map(b=>({...b,live:require('./transit.cjs').live(b,s.latest(b),null)}))
    const ids=new Set(data.buses.flatMap(b=>b.routes))
    data.routes=s.all('route').filter(r=>!u.org||ids.has(r.id))
    const incidents=s.sql("SELECT * FROM incidents WHERE (?='' OR org=?) ORDER BY (state='resolved'), ts DESC LIMIT 300").all(u.org,u.org)
    data.incidents=incidents.map(({body,...event})=>({...event,...JSON.parse(body)}))
    for(const e of incidents)if(e.state!=='resolved')data.notices.push({id:e.id,title:e.type.replaceAll('_',' '),bus:e.bus,when:e.ts,type:'Safety'})
  }
  if(has('org'))data.orgs=s.all('org')
  if(has('user'))data.users=s.all('user').map(({id,active,role,org})=>({id,active,role,org}))
  if(has('device')||has('deviceHealth'))data.devices=s.health()
  if(has('audit'))data.audit=s.sql('SELECT * FROM audit ORDER BY rowid DESC LIMIT 250').all()
  const limit=ist(Date.now()+30*DAY)
  for(const k of ['crew','log','case','document'])if(has(k)){
    const entries=s.all(k,u.org)
    data[k]=entries
    for(const e of entries){
      const due=e.expiry||(e.status==='Planned'&&e.due)
      if(due&&due<=limit&&e.active!==false)data.notices.push({id:e.id,type:'Due',title:e.name||e.description,bus:e.bus,when:due})
      if(k==='case'&&(u.org?e.reply:e.state!=='Resolved'))data.notices.push({id:e.id,type:e.type,title:u.org?e.reply:e.message,when:e.updated})
    }
  }
  return data
}
function playback(s,u,q){
  requireAccess(u,'playback')
  const bus=lookup(s,u,'bus',q.bus), d=midnight(date(q.date))
  s.audit(u.id,'playback',bus.id,bus.org)
  return s.sql('SELECT body FROM fixes WHERE epoch=? AND ts>=? AND ts<? ORDER BY ts LIMIT 86400').all(bus.epoch,d,d+DAY).map(({body})=>{
    const {lat,lng,ts,speedKmh,ignition}=JSON.parse(body)
    return {lat,lng,ts,speedKmh,ignition}
  })
}
function report(s,u,q){
  requireAccess(u,'report')
  const a=midnight(date(q.from)),z=midnight(date(q.to))+DAY
  if(z<=a||z-a>92*DAY)bad('Select 1 to 92 days')
  const logs=s.all('log',u.org).filter(l=>l.date>=q.from&&l.date<=q.to&&l.status==='Completed')
  s.audit(u.id,'report',q.from+' '+q.to,u.org)
  return s.all('bus',u.org).filter(b=>!q.bus||b.id===q.bus).map(b=>{
    const journeys=s.sql('SELECT body FROM journeys WHERE bus=? AND org=? AND start>=? AND start<?').all(b.id,b.org,a,z).map(r=>JSON.parse(r.body))
    const events=s.sql('SELECT type FROM incidents WHERE bus=? AND org=? AND ts>=? AND ts<?').all(b.id,b.org,a,z)
    const items=logs.filter(l=>l.bus===b.id&&l.org===b.org)
    const sum=(rows,fn)=>+rows.reduce((n,x)=>n+fn(x),0).toFixed(2)
    return {registration:b.registration,runs:journeys.length,completed:journeys.filter(x=>x.complete).length,late:journeys.filter(x=>x.delayMinutes>5).length,
      km:sum(journeys,x=>x.distanceKm),events:events.length,overspeed:events.filter(x=>x.type==='overspeed').length,
      litres:sum(items,x=>x.litres),fuelINR:sum(items,x=>x.type==='Fuel'?x.cost:0),maintenanceINR:sum(items,x=>x.type==='Maintenance'?x.cost:0)}
  })
}
function csv(rows){
  const cell=v=>'"'+(/^\s*[=+@-]/.test(String(v))?"'":'')+String(v).replaceAll('"','""')+'"'
  return [Object.keys(rows[0]||{}),...rows.map(Object.values)].map(row=>row.map(cell).join(',')).join('\r\n')
}
module.exports={access,change,view,report,playback,csv}
