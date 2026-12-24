'use strict'
const $=q=>document.querySelector(q)
const html=s=>String(s??'').replace(/[<>"'&]/g,c=>'&#'+c.charCodeAt(0)+';')
const istDate=(ts=Date.now())=>new Date(ts+19800000).toISOString().slice(0,10)
const time=t=>t?new Date(t).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}):'—'
const stamp=t=>t?new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'—'
const money=n=>Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2})
let config={},activeMap,toastTimer
function toast(text){
  $('#message').textContent=text;clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>$('#message').textContent='',5500)
}
async function api(path,body){
  const res=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json','X-Travv':'1'},body:JSON.stringify(body)}:{})
  const value=await res.json()
  if(!res.ok)throw Object.assign(Error(value.message||'Request failed'),{status:res.status})
  return value
}
function closeMap(){
  if(activeMap){activeMap.stop();activeMap.remove();activeMap=null}
}
function mapAt(selector,points,interactive=false){
  closeMap()
  if(!$(selector)||!window.L)return
  const map=activeMap=L.map($(selector),{zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false})
  map.setView([21.4669,83.9712],12)
  const tiles=L.tileLayer(config.tiles,{maxZoom:19,attribution:html(config.attribution)})
  tiles.on('tileerror',()=>{const note=$('#tiles');if(note)note.textContent='Map tiles unavailable. GPS coordinates are still shown.'}).addTo(map)
  const path=points.map(p=>[p.lat,p.lng])
  if(path.length){
    const line=L.polyline(path,{weight:5,color:'#5935bd'}).addTo(map)
    map.fitBounds(line.getBounds(),{padding:[28,28],maxZoom:16,animate:false})
    if(!interactive)points.filter(p=>p.name).forEach(p=>L.circleMarker(p,{radius:6,color:'#462391',fillColor:'white',fillOpacity:1}).bindTooltip(html(p.name)).addTo(map))
  }
  return map
}
function dot(map,p){
  if(map&&p)return L.circleMarker([p.lat,p.lng],{color:'white',weight:3,fillColor:'#e14629',radius:10,fillOpacity:1}).addTo(map)
}
window.addEventListener('unhandledrejection',e=>toast(e.reason?.message||'Network unavailable'))
