'use strict'
const page=$('#page')
let selected,stream,poll,user,version=0
const saved=()=>JSON.parse(localStorage.getItem('savedBuses')||'[]')
const distance=b=>b.distanceToUserKm==null?'':` · ${money(b.distanceToUserKm)} km away`
const tag=s=>`<span class="tag ${html(s)}">${html(s||'offline')}</span>`
const query=()=>user?'?'+new URLSearchParams(user):''
function card(b){
  return `<a class="card bus" href="#bus/${b.busId}"><i>▦</i><div><strong>${html(b.busName)}</strong><small>${html(b.registrationNumber)} · ${b.ac?'AC':'Non-AC'} ${html(b.seating)}${distance(b)}</small></div>${tag(b.status)}<b>›</b></a>`
}
const cards=rows=>rows.map(card).join('')||'<article>No matching buses. Try a different route or a larger radius.</article>'
const routes=rows=>`<div class="routes">${rows.map(r=>`<a class="card" href="#route/${r.routeId}"><small>${r.stopCount} stops · ${money(r.distanceKm)} km</small><strong>${html(r.origin)} <span>→</span> ${html(r.destination)}</strong></a>`).join('')}</div>`
const back='<a class="back" href="#home">← All routes</a>'
const search=q=>`<form id="search"><input aria-label="Search buses and routes" placeholder="Bus name, registration or route" required minlength="2" maxlength="100" value="${html(q)}"><button>Search</button></form>`
function locate(){
  if(!navigator.geolocation)return Promise.reject(Error('Location is unavailable. Use HTTPS or localhost.'))
  return new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(pos=>{
    user={lat:+pos.coords.latitude.toFixed(5),lng:+pos.coords.longitude.toFixed(5)}
    resolve()
  },()=>reject(Error('Location unavailable. Check your browser permission.')),{timeout:12000,maximumAge:30000}))
}
async function render(){
  const token=++version
  clearInterval(poll);stream?.close();stream=null;closeMap()
  const [view,id]=location.hash.slice(1).split('/')
  const active=()=>token===version
  page.innerHTML='<p>Loading service…</p>'
  window.scrollTo(0,0)
  try{
    if(view==='search'){
      const q=decodeURIComponent(id||'')
      const data=await api('/v1/search?'+new URLSearchParams({q,...user}))
      if(active())page.innerHTML=back+search(q)+routes(data.routes)+'<h2>Buses</h2>'+cards(data.buses)
    } else if(view==='route'&&/^[\w-]+$/.test(id)){
      const data=await api('/v1/routes/'+id+'/buses'+query())
      if(!active())return
      page.innerHTML=back+`<h1>${html(data.route.routeName)}</h1><p>${data.route.stopCount} stops · ${data.date} · India time</p>`+data.buses.map(b=>card(b)+`<div class="times">${b.departures.map(d=>`<a href="#bus/${b.busId}/${d.journeyId}/${d.date}">${time(d.start)}</a>`).join('')}</div>`).join('')
    } else if(view==='saved'){
      const data=await Promise.all(saved().map(k=>api('/v1/buses/'+k+'/snapshot'+query()).catch(()=>null)))
      if(active())page.innerHTML=back+'<h1>Saved buses</h1>'+cards(data.filter(Boolean).map(x=>({...x.bus,...x.live})))
    } else if(view==='bus'&&/^[\w-]+$/.test(id)){
      const endpoint='/v1/buses/'+id
      let data=await api(endpoint+'/snapshot'+query())
      const [, ,jid,date]=location.hash.slice(1).split('/')
      const chosen=jid?await api(endpoint+'/journey?'+new URLSearchParams({journeyId:jid,date})):null
      if(chosen&&chosen.routeId!==data.route?.id)data.route=await api('/v1/routes/'+chosen.routeId)
      if(!active())return
      const b=data.bus
      page.innerHTML=back+`<section class="split"><div><small>${html(b.registrationNumber)} · ${b.ac?'AC':'Non-AC'} ${html(b.seating)}</small><h1>${html(b.busName)}</h1></div><div class="row"><button class="sub" id="save">${saved().includes(id)?'Saved ✓':'Save bus'}</button><button class="sub" id="share">Share</button></div></section>
      <div id="warnings"></div><div class="columns"><div><article><div id="live"></div><button class="sub" id="locate">Distance from me</button></article><div id="map"></div><small id="tiles"></small></div><article><div id="timeline"></div></article></div>`
      $('#save').onclick=()=>{
        const a=saved(),has=a.includes(id)
        localStorage.setItem('savedBuses',JSON.stringify(has?a.filter(k=>k!==id):[id,...a].slice(0,30)))
        $('#save').textContent=has?'Save bus':'Saved ✓'
      }
      $('#share').onclick=async()=>{if(navigator.share)await navigator.share({title:b.busName,url:location.href});else{await navigator.clipboard.writeText(location.href);toast('Link copied')}}
      $('#locate').onclick=async()=>{await locate();if(active())render()}
      const map=mapAt('#map',data.route?.path||[])
      let marker
      function update(){
        if(!active())return
        const f=data.live,j=chosen&&data.journey.journeyId!==chosen.journeyId?chosen:data.journey
        $('#live').innerHTML=`<div class="split">${tag(f.status)}<strong>${f.speedKmh??'—'} km/h${distance(f)}</strong></div><p>Last fix ${stamp(f.lastUpdated)} IST${f.status==='offline'?' · Last known position':''}</p>`
        marker?.remove();marker=dot(map,f.location)
        $('#warnings').innerHTML=data.safety.events.filter(e=>e.status!=='resolved').map(e=>`<p class="warn">${e.type==='potential_crash'?'Possible impact · unconfirmed':html(e.type.replaceAll('_',' '))} · ${time(e.start)}</p>`).join('')
        $('#timeline').innerHTML=`<small>${chosen?'Selected departure':'Service'} · ${html(j.status.replaceAll('_',' '))}</small><h2>${html(data.route?.routeName||'No schedule')}</h2>${chosen?`<a href="#bus/${id}">Show current journey</a>`:''}<p>${j.remainingKm??'—'} km remaining · ${j.delayMinutes==null?'Waiting for a fix':j.delayMinutes>0?j.delayMinutes+' min late':j.delayMinutes<0?-j.delayMinutes+' min early':'On time'}</p><small>Arrival times · IST</small>`+
          j.stationTimings.map(s=>`<div class="stop ${s.status}"><b>${html(s.name)}<small>${s.distanceKm} km · ${html(s.status)}</small></b><div>${time(s.actualArrival||s.estimatedArrival)}<small>${s.actualArrival?'Observed':'Estimate'} · plan ${time(s.scheduledArrival)}</small></div></div>`).join('')
      }
      update()
      function connect(){
        if(!active())return
        const ws=stream=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/v1/ws')
        ws.onopen=()=>ws.send(JSON.stringify({type:'subscribe',busId:id,...user}))
        ws.onmessage=e=>{
          const m=JSON.parse(e.data)
          if(!active()||!['live','journey','safety'].includes(m.type))return
          if(!chosen&&m.type==='journey'&&m.data.routeId&&m.data.routeId!==data.route?.id){render();return}
          data[m.type]=m.data;update()
        }
        ws.onclose=()=>{if(active())setTimeout(connect,7000)}
      }
      connect()
      poll=setInterval(async()=>{
        try{
          const next=await api(endpoint+'/snapshot'+query())
          if(active()){data={...next,route:chosen?data.route:next.route};update()}
        }catch(e){if(active()&&e.status===404)render();else if(active()){data.live.status='offline';update()}}
      },20000)
    } else {
      page.innerHTML=`<section class="hero"><div><small>TRAVV &nbsp; / &nbsp; BUS TRACKING</small><h1>Where is your bus?</h1><p>See its next stop and when it’s due.</p>${search('')}</div>
        <svg viewBox="0 0 360 220" aria-hidden="true"><circle cx="185" cy="108" r="98" fill="#ffca78"/><path d="M5 168 94 97 153 146 256 60 356 163Z" fill="#ae96fa"/><path d="M8 188H345" stroke="#bba8f6" stroke-width="4"/><rect x="51" y="70" width="250" height="104" rx="21" fill="#fffcf1"/><path d="M55 147H299V164H55Z" fill="#ff8053"/><g fill="#322257"><rect x="65" y="83" width="42" height="47" rx="7"/><rect x="115" y="83" width="42" height="47" rx="7"/><rect x="165" y="83" width="42" height="47" rx="7"/><rect x="217" y="83" width="73" height="47" rx="7"/><circle cx="99" cy="169" r="20"/><circle cx="255" cy="169" r="20"/></g><g fill="#d4bfff"><circle cx="99" cy="169" r="8"/><circle cx="255" cy="169" r="8"/></g><path d="M180 64Q136 18 180 11Q224 18 180 64Z" fill="#6a36e5"/><circle cx="180" cy="29" r="8" fill="white"/></svg></section>
        <div class="split"><h2>Near you</h2><div class="row"><select id="radius" aria-label="Search radius"><option>5</option><option selected>10</option><option>25</option><option>50</option></select> km <button id="near">Use my location</button></div></div><div id="nearby"><p>Use your location to see straight-line distance to active buses.</p></div><h2>Explore routes</h2><div id="routes">Loading routes…</div>`
      $('#near').onclick=async()=>{
        await locate();if(!active())return
        const data=await api('/v1/buses/nearby?'+new URLSearchParams({...user,radiusKm:$('#radius').value}))
        if(active())$('#nearby').innerHTML=cards(data.buses)
      }
      const data=await api('/v1/routes')
      if(active())$('#routes').innerHTML=data.routes.length?routes(data.routes):'<article>No routes published yet.</article>'
    }
  }catch(e){if(active())page.innerHTML=back+`<article>${html(e.message)} <a href="#home">Try another bus</a></article>`}
}
window.addEventListener('submit',e=>{if(e.target.id==='search'){e.preventDefault();location.hash='search/'+encodeURIComponent(e.target.querySelector('input').value.trim())}})
window.addEventListener('hashchange',render)
api('/config').then(c=>{config=c;if(c.demo)$('#demo').textContent='Demo';render()})
