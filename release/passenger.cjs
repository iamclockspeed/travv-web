'use strict'
const {ist,plans,midnight,live,DAY}=require('./transit.cjs')
const {validPoint}=require('./tracker.cjs')
function bad(message,code=400){throw Object.assign(Error(message),{code})}
function location(q){
  if(q.lat===undefined&&q.lng===undefined)return null
  const p={lat:Number(q.lat),lng:Number(q.lng)}
  if(!String(q.lat??'').trim()||!String(q.lng??'').trim()||!validPoint(p))bad('Provide latitude and longitude in decimal degrees')
  return p
}
function dateOf(q,now){
  const date=q.date||ist(now)
  let start
  try{start=midnight(date)}catch{bad('Expected YYYY-MM-DD')}
  if(Math.abs(start-midnight(ist(now)))>7*DAY)bad('Date out of range')
  return date
}
function passenger(s,path,q={},now=Date.now()){
  const visible=[...s.buses.values()].filter(b=>b.visible)
  const user=location(q), date=dateOf(q,now)
  const lines=[...new Set(visible.flatMap(b=>b.lines))]
  const brief=({id,routeName,origin,destination,distanceKm,stations})=>({routeId:id,routeName,origin,destination,distanceKm,stopCount:stations.length})
  const card=b=>({...s.info(b),...live(b,s.latest(b),user,now)})
  const notFound=()=>bad('Service unavailable',404)
  if(path==='/v1/routes')return {routes:lines.map(brief)}
  if(path==='/v1/search'){
    const term=String(q.q||'').trim().toLowerCase()
    if(term.length<2||term.length>100)bad('Search with 2 to 100 characters')
    const parts=term.split(/\s+to\s+|\s*→\s*/)
    function matches(r){
      const names=r.stations.map(s=>s.name.toLowerCase())
      if(parts.length===2){
        const index=names.findIndex(n=>n.includes(parts[0]))
        return index!==-1&&names.slice(index+1).some(n=>n.includes(parts[1]))
      }
      return r.routeName.toLowerCase().includes(term)||names.some(n=>n.includes(term))
    }
    return {routes:lines.filter(matches).map(brief).slice(0,80),buses:visible.filter(b=>b.name.toLowerCase().includes(term)||b.registration.toLowerCase().replace(/\s/g,'').includes(term.replace(/\s/g,''))||b.lines.some(matches)).slice(0,80).map(card)}
  }
  if(path==='/v1/buses/nearby'){
    const radius=Number(q.radiusKm??10)
    if(!user||!(radius>0&&radius<=100))bad('Supply location and a radius up to 100 km')
    return {buses:visible.map(card).filter(b=>b.status!=='offline'&&b.distanceToUserKm!==null&&b.distanceToUserKm<=radius).sort((a,b)=>a.distanceToUserKm-b.distanceToUserKm).slice(0,100)}
  }
  const route=path.match(/^\/v1\/routes\/([\w-]+)(\/buses)?$/)
  if(route){
    const r=lines.find(r=>r.id===route[1])||notFound()
    if(!route[2])return r
    const buses=visible.filter(b=>b.routes.includes(r.id)).map(b=>({...card(b),departures:plans(b,b.lines,date).filter(p=>p.route.id===r.id).map(p=>s.journey(b,p,now))}))
    return {date,route:brief(r),buses}
  }
  const match=path.match(/^\/v1\/buses\/([\w-]+)(?:\/(snapshot|live|safety-events|journey))?$/)
  const b=match&&s.buses.get(match[1])
  if(!b?.visible)notFound()
  switch(match[2]){
    case 'snapshot':return s.snapshot(b,user,now)
    case 'live':return live(b,s.latest(b),user,now)
    case 'safety-events':return s.events(b,date)
    case 'journey':{
      if(!q.journeyId)return s.snapshot(b,user,now).journey
      const p=plans(b,b.lines,date).find(x=>x.id===q.journeyId)||notFound()
      return s.journey(b,p,now)
    }
    default:return s.info(b)
  }
}
module.exports={passenger,bad,location}
