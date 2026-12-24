'use strict'
const {km,validPoint,status}=require('./tracker.cjs')
const DAY=86400000, MIN=60000, ist=t=>new Date(t+19800000).toISOString().slice(0,10)
function midnight(s){
  const t=Date.parse(s+'T00:00:00+05:30')
  if(!Number.isFinite(t)||ist(t)!==s)throw Error('Expected a valid YYYY-MM-DD date')
  return t
}
const round=x=>Math.round(x*1000)/1000
const iso=x=>Number.isFinite(x)?new Date(x).toISOString():null
function check(ok,message){if(!ok)throw Error(message)}
function route(id,name,points){
  check(Array.isArray(points)&&points.length>=2&&points.length<=10000,'Use two to 10,000 points')
  let d=0
  const path=points.map((p,i)=>{
    check(validPoint(p),'Check coordinates')
    if(i)d+=km(p,points[i-1])
    return {lat:p.lat,lng:p.lng,distanceKm:round(d),name:typeof p.name==='string'?p.name.trim().slice(0,100):''}
  })
  const stations=path.flatMap((p,i)=>p.name?[{...p,stationId:id+'-'+i}]:[])
  check(path[0].name && path.at(-1).name && d>0.01,'Name both terminals and check distance')
  return {id,routeId:id,routeName:name,origin:path[0].name,destination:path.at(-1).name,distanceKm:round(d),path,stations}
}
function project(f,r){
  let best={offsetM:Infinity}
  const x=Math.cos(f.lat*Math.PI/180)
  for(let i=1;i<r.path.length;i++){
    const a=r.path[i-1], b=r.path[i]
    const dx=(b.lng-a.lng)*x,dy=b.lat-a.lat
    const t=Math.max(0,Math.min(1,((f.lng-a.lng)*x*dx+(f.lat-a.lat)*dy)/(dx*dx+dy*dy||1)))
    const m=km(f,{lat:a.lat+dy*t,lng:a.lng+(b.lng-a.lng)*t})*1000
    if(m<best.offsetM)best={offsetM:Math.round(m),distanceKm:round(a.distanceKm+(b.distanceKm-a.distanceKm)*t)}
  }
  return best
}
function timetable(runs,routes){
  check(Array.isArray(runs)&&runs.length<=96,'Invalid timetable')
  const result=runs.map(x=>{
    const r=routes.find(r=>r.id===x.routeId)
    check(r&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)&&Number.isInteger(x.minutes)&&x.minutes>=1&&x.minutes<1440,'Check route, HH:MM and duration')
    const offsets=x.offsets?.length?x.offsets:null
    if(offsets)check(Array.isArray(offsets)&&offsets.length===r.stations.length&&offsets[0]===0&&offsets.at(-1)===x.minutes&&offsets.every((m,i)=>Number.isFinite(m)&&(!i||m>=offsets[i-1])),'Offsets must run from 0 to the duration in stop order')
    return {routeId:r.id,time:x.time,minutes:x.minutes,offsets}
  }).sort((a,b)=>a.time.localeCompare(b.time))
  const minute=x=>Number(x.time.slice(0,2))*60+Number(x.time.slice(3))
  result.forEach((x,i)=>check(minute(x)+x.minutes<=(result[i+1]?minute(result[i+1]):minute(result[0])+1440),'Overlapping departures'))
  return result
}
function plans(bus,routes,date){
  const startOfDay=midnight(date)
  return bus.runs.flatMap(run=>{
    const r=routes.find(x=>x.id===run.routeId)
    if(!r)return []
    const start=startOfDay+(+run.time.slice(0,2)*60+ +run.time.slice(3))*MIN
    return [{id:[bus.id,bus.epoch,date,run.routeId,run.time.replace(':','')].join('_'),date,route:r,run,start,end:start+run.minutes*MIN}]
  })
}
function select(bus,routes,now){
  const all=[-1,0,1].flatMap(i=>plans(bus,routes,ist(now+i*DAY)))
  return all.find(p=>p.start<=now&&p.end>now)||all.find(p=>p.start>now)
}
function advance(p,old,f,projection,corridor){
  const state=old||{distanceKm:0,observations:{},delayMinutes:null}
  if(f.ts<p.start||f.ts>=p.end||projection.offsetM>Math.min(corridor,150)||state.complete)return state
  state.distanceKm=Math.max(state.distanceKm,projection.distanceKm)
  state.lastSeen=f.ts
  const r=p.route
  for(const [i,s] of r.stations.entries()){
    const record=state.observations[i]||{}
    if(Math.abs(projection.distanceKm-s.distanceKm)<0.15&&km(f,s)*1000<=90){
      if(f.speedKmh!==null&&f.speedKmh<4&&!record.arrived)record.arrived=f.ts
      if(i===r.stations.length-1&&record.arrived)state.complete=true
    } else if(record.arrived&&!record.departed&&projection.distanceKm>s.distanceKm+0.09)record.departed=f.ts
    if(record.arrived)state.observations[i]=record
  }
  let expected=p.run.minutes*state.distanceKm/r.distanceKm
  if(p.run.offsets){
    const i=r.stations.findIndex(stop=>stop.distanceKm>=state.distanceKm)
    if(i===0)expected=0
    else if(i>0){
      const a=r.stations[i-1].distanceKm, b=r.stations[i].distanceKm
      const fraction=(state.distanceKm-a)/(b-a||1)
      expected=p.run.offsets[i-1]+fraction*(p.run.offsets[i]-p.run.offsets[i-1])
    }
  }
  state.delayMinutes=Math.round((f.ts-p.start)/MIN-expected)
  return state
}
function summary(bus,p,state,now){
  if(!p)return {busId:bus.id,journeyId:null,status:'unscheduled',stationTimings:[]}
  const {run,route:r}=p
  const distance=state?.distanceKm||0
  const stationTimings=r.stations.map((s,i)=>{
    const o=state?.observations[i]
    const offset=run.offsets?.[i]??run.minutes*s.distanceKm/r.distanceKm
    const scheduled=p.start+Math.round(offset*MIN)
    return {...s,scheduledArrival:iso(scheduled),estimatedArrival:iso(o?.arrived??scheduled+(state?.delayMinutes||0)*MIN),
      actualArrival:iso(o?.arrived),actualDeparture:iso(o?.departed),status:o?.departed?'departed':o?.arrived?'arrived':distance>s.distanceKm+0.1?'passed':'upcoming'}
  })
  return {journeyId:p.id,busId:bus.id,routeId:r.id,date:p.date,start:iso(p.start),end:iso(p.end),
    status:state?.complete?'completed':now>=p.end?'ended':state?.lastSeen?'in_progress':now>=p.start?'awaiting_fix':'scheduled',
    distanceFromOriginKm:distance,remainingKm:round(Math.max(0,r.distanceKm-distance)),delayMinutes:state?.delayMinutes??null,
    lastObservation:iso(state?.lastSeen),stationTimings}
}
function evaluate(bus,prev,f,offsetM){
  const dt=prev?(f.ts-prev.ts)/1000:Infinity
  const v=f.speedKmh
  const continuous=dt>0&&dt<=20
  const since=continuous?{...prev.since}:{}
  const conditions={}
  function hold(type,condition,seconds){
    if(condition)since[type]??=f.ts
    else delete since[type]
    conditions[type]=Boolean(condition&&f.ts-since[type]>=seconds*1000)
  }
  hold('overspeed',v!==null&&v>bus.speedLimit,5)
  hold('route_deviation',offsetM!==null&&offsetM>bus.corridorM,15)
  hold('geofence_violation',bus.fence&&km(bus.fence,f)*1000>bus.fence.radiusM,10)
  hold('excessive_idle',v!==null&&v<4&&f.ignition==='on',300)
  hold('low_battery',f.battery!==null&&f.battery<=15,30)
  const brake=continuous&&dt<=5&&v!==null&&prev.speedKmh!==null&&(prev.speedKmh-v)/(3.6*dt)>=3.5
  const impact=f.axes.every(Number.isFinite)&&Math.hypot(...f.axes)>=3000
  conditions.harsh_braking=brake
  conditions.potential_crash=Boolean(brake&&impact&&prev.speedKmh>=30&&v<=5)
  return {since,conditions}
}
function live(bus,f,user,now=Date.now()){
  return {busId:bus.id,status:status(f,now),lastUpdated:iso(f?.ts),location:f?{lat:f.lat,lng:f.lng}:null,
    speedKmh:f?.speedKmh??null,ignition:f?.ignition??null,distanceToUserKm:f&&user?round(km(f,user)):null}
}
module.exports={DAY,MIN,ist,midnight,iso,route,project,timetable,plans,select,advance,summary,evaluate,live}
