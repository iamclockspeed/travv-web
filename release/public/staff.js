'use strict'
const workspace=$('#workspace')
const labels={overview:'Overview',org:'Operators',user:'Staff access',device:'Trackers',deviceHealth:'Tracker health',route:'Route editor',bus:'Vehicles',dispatch:'Dispatch',schedule:'Timetable',incident:'Safety review',case:'Help desk',document:'Documents',crew:'Drivers & conductors',log:'Fuel & maintenance',report:'Reports',playback:'Playback',audit:'Audit trail',notices:'Notices',account:'My password'}
let data,panel,stream,timer,rev=0
const names=(items,key='name')=>items.map(x=>[x.id,x[key]])
const options=(a,v)=>a.map(opt=>{
  const [id,name]=Array.isArray(opt)?opt:[opt,opt]
  return `<option value="${html(id)}" ${String(id)===String(v)?'selected':''}>${html(name)}</option>`
}).join('')
const select=(name,list,value,id)=>`<label>${html(name)}<select id="${id}">${options(list,value)}</select></label>`
const table=(heads,rows)=>`<div class="scroll"><table><thead><tr>${heads.map(x=>`<th>${html(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${x??'—'}</td>`).join('')}</tr>`).join('')}</tbody></table>${rows.length?'':'<p>No records to display.</p>'}</div>`
const stats=rows=>`<div class="stats">${rows.map(([name,n])=>`<article><small>${html(name)}</small><strong>${html(n)}</strong></article>`).join('')}</div>`
const busName=id=>html(data.buses?.find(b=>b.id===id)?.registration||'—')
const fleet=()=>names(data.buses,'registration')
const observed=t=>typeof t==='number'?stamp(t):html(t)
function login(){
  rev++;stream?.close();data=null;closeMap();clearInterval(timer);$('#actions').innerHTML=''
  workspace.innerHTML=`<article class="login"><small>TRAVV &nbsp; / &nbsp; OPERATIONS</small><h1>Staff sign-in</h1><form id="login"><label>Username<input name="username" required autocomplete="username"></label><label>Password<input name="password" required type="password" autocomplete="current-password"></label><button>Sign in</button></form>${config.demo?'<p>Demo only · owner or operator@example.test<br> Password · Travv-local-only</p>':''}</article>`
  $('#login').onsubmit=async e=>{
    e.preventDefault()
    await api('/ops/login',Object.fromEntries(new FormData(e.target)))
    location.hash='overview';await openPanel()
  }
}
async function save(k,values){
  const btn=$('#save')
  if(btn)btn.disabled=true
  try{await api('/ops/'+k,values);toast('Changes saved');await openPanel()}
  catch(err){if(err.status===401)login();toast(err.message)}
  finally{if(btn)btn.disabled=false}
}
async function openPanel(){
  const version=++rev
  clearInterval(timer);closeMap()
  try{
    const next=await api('/ops/view')
    if(version!==rev)return
    data=next
    const tabs=['overview',...data.access,'notices','account']
    panel=tabs.includes(location.hash.slice(1))?location.hash.slice(1):'overview'
    $('#actions').innerHTML=`<a id="bell" href="#notices">Notices (${data.notices.length})</a><button class="sub" id="out">Sign out</button>`
    $('#out').onclick=async()=>{await api('/ops/logout',{});login()}
    workspace.innerHTML=`<div class="shell"><aside>${tabs.map(k=>`<a href="#${k}" class="${panel===k?'current':''}">${labels[k]}</a>`).join('')}</aside>
      <section class="body"><div class="split"><div><small>${html(data.user.id)} &nbsp; / &nbsp; ${html(data.user.role.toUpperCase())}${config.demo?' · DEMO':''}</small><h1>${labels[panel]}</h1></div><button class="sub" id="refresh">Refresh</button></div><div id="content"></div></section></div>`
    $('#refresh').onclick=openPanel
    if(!stream||stream.readyState===2){
      stream=new EventSource('/ops/stream')
      stream.onmessage=async()=>{
        if(['overview','notices','deviceHealth'].includes(panel))return openPanel()
        try{const d=await api('/ops/view');if($('#bell'))$('#bell').textContent='Notices ('+d.notices.length+')'}
        catch(err){if(err.status===401)login()}
      }
    }
    show()
  }catch(e){if(e.status===401)login();else toast(e.message)}
}
function show(){
  const content=$('#content'),d=data
  if(panel==='overview'||panel==='notices'){
    const a=d.buses||[]
    content.innerHTML=(panel==='overview'?stats(d.buses?[['Vehicles',a.length],['On the move',a.filter(x=>x.live.status==='active').length],['Offline',a.filter(x=>x.live.status==='offline').length],['Notices',d.notices.length]]:[['Requests',d.case.length],['Open',d.case.filter(c=>c.state!=='Resolved').length]]):'')+
    (panel==='overview'&&d.buses?`<article><h2>Fleet status</h2>${table(['Bus','Service','Status','km/h','Last fix · IST'],a.map(b=>[busName(b.id),html(b.name),`<span class="tag ${b.live.status}">${b.live.status}</span>`,b.live.speedKmh,stamp(b.live.lastUpdated)]))}</article>`:'')+
    `<article><h2>Safety, support and reminders</h2><p>Open incidents and records due within 30 days</p>${table(['Type','Vehicle','Details','Time or due date'],d.notices.map(n=>[html(n.type),busName(n.bus),html(n.title),observed(n.when)]))}</article>`
    return
  }
  if(panel==='audit'){content.innerHTML='<article>'+table(['Time · IST','Account','Action','Target'],d.audit.map(a=>[stamp(a.ts),html(a.actor),html(a.action),html(a.target)]))+'</article>';return}
  if(panel==='incident'){
    content.innerHTML='<article>'+table(['Time · IST','Vehicle','Incident','Status','Review'],d.incidents.map(e=>[stamp(e.ts),busName(e.bus),html(e.type.replaceAll('_',' ')),html(e.state),e.state==='resolved'?'':`<button data-id="${e.id}" data-state="under_review">Review</button> <button class="sub" data-id="${e.id}" data-state="resolved">Resolve</button>`]))+'</article>'
    content.querySelectorAll('[data-state]').forEach(b=>b.onclick=()=>save('incident',{id:b.dataset.id,state:b.dataset.state}));return
  }
  if(panel==='account'){
    content.innerHTML='<article><form id="password"><div class="fields"><label>Current password<input type="password" name="currentPassword" autocomplete="current-password" required></label><label>New password<input type="password" name="newPassword" autocomplete="new-password" minlength="12" maxlength="128" required></label></div><p>This signs you out on all devices. Store your new password privately.</p><button>Change password</button></form></article>'
    $('#password').onsubmit=async e=>{
      e.preventDefault()
      await api('/ops/password',Object.fromEntries(new FormData(e.target)))
      login();toast('Password updated. Sign in again.')
    }
    return
  }
  if(panel==='schedule')return timetable()
  if(panel==='route')return editor()
  if(panel==='report'||panel==='playback')return reports()
  return records()
}
function records(){
  const d=data, list=({org:d.orgs,user:d.users,device:d.devices,deviceHealth:d.devices,dispatch:d.buses,bus:d.buses})[panel]||d[panel]
  const operator=d.user.role==='operator'
  const fields={
    org:['name','active'],user:['username','role','org','password','active'],device:['name','model','imei','active'],
    deviceHealth:[],bus:['registration','name','org','device','routes','seating','ac','speedLimit','corridorM','radiusM','lat','lng','published'],
    dispatch:['speedLimit','corridorM','radiusM','lat','lng','published'],
    crew:['bus','name','role','phone','licence','expiry','active'],document:['bus','name','number','expiry',...operator?[]:['verified']],
    log:['bus','type','date','description','odometer','litres','cost','status','due'],case:operator?['type','message']:['state','reply']
  }[panel]
  const titles={org:'Operator',bus:'Vehicle',role:'Role',device:'Tracker',imei:'15-digit IMEI',ac:'Air conditioned',routes:'Assigned routes',radiusM:'Geofence radius (m, 0 disables)',lat:'Centre latitude',lng:'Centre longitude',speedLimit:'Speed limit (km/h)',corridorM:'Route tolerance (m)',published:'Publish to passengers',cost:'Amount (₹)',odometer:'Odometer (km)',litres:'Litres of fuel',due:'Service due',expiry:'Expiry date',username:'Sign-in ID'}
  const choices={org:[['','No operator'],...names(d.orgs||[])],device:names(d.devices||[]),bus:fleetSafe(),
    role:panel==='user'?['operator','manager','analyst','support']:['Driver','Conductor'],
    status:['Completed','Planned'],state:['Open','In review','Resolved'],type:panel==='case'?['Support','Feedback']:['Fuel','Maintenance']}
  function fleetSafe(){return d.buses?fleet():[]}
  const numbers=['odometer','cost','litres','speedLimit','corridorM','lat','lng','radiusM']
  const bools=['active','ac','verified','published']
  const editable=panel!=='deviceHealth'&&!(panel==='case'&&operator)
  const canCreate=!['deviceHealth','dispatch'].includes(panel)&&!(panel==='case'&&!operator)
  const overview=row=>{
    if(['device','deviceHealth'].includes(panel))return [html(row.name)+' · '+html(row.model)+' ••••'+row.lastFour,html(row.status)+' · '+stamp(row.ts),`${row.speedKmh??'—'} km/h · ${row.voltageMv??'—'} mV · axes ${row.axes?'yes':'no'}`]
    if(panel==='case')return [html(row.type)+' · '+html(row.state),html(row.message),html(row.reply)]
    if(panel==='document')return [html(row.name)+' · '+html(row.number),busName(row.bus),html(row.expiry)+(row.verified?' · Verified':'')+(row.attached?' · <a href="/ops/document/'+row.id+'">Download</a>':'')]
    if(panel==='user')return [html(row.id),html(row.role),row.active?'Enabled':'Disabled']
    return [html(row.registration||row.name||row.description),row.bus?busName(row.bus):html(row.name),html(row.expiry||row.status||(row.published?'Published':row.published===false?'Private':row.active?'Active':'Inactive'))]
  }
  $('#content').innerHTML=`<article><div class="row">${canCreate?'<button id="add">Add record</button>':''}</div>${table(['Record','Details','Status',''],list.map((row,i)=>[...overview(row),editable?`<button class="sub" data-i="${i}">Edit</button>`:'']))}</article><div id="editor"></div>`
  function edit(row={}){
    const defaults={active:true,model:'FMB920',seating:'Seater',speedLimit:70,corridorM:150,date:istDate(),radiusM:0}
    const values={...defaults,...row,...row.fence,username:row.id}
    const input=k=>{
      const title=html(titles[k]||k[0].toUpperCase()+k.slice(1)),v=values[k]
      if(k==='routes')return `<fieldset><legend>Assigned routes</legend>${d.routes.map(r=>`<label class="check"><input type="checkbox" name="routes" value="${r.id}" ${v?.includes(r.id)?'checked':''}> ${html(r.routeName)}</label>`).join('')}</fieldset>`
      if(bools.includes(k))return `<label class="check"><input type="checkbox" name="${k}" ${v?'checked':''}>${title}</label>`
      if(choices[k])return `<label>${title}<select name="${k}">${options(choices[k],v)}</select></label>`
      const type=numbers.includes(k)?'number':['expiry','due','date'].includes(k)?'date':k==='password'?'password':'text'
      return `<label>${title}<input type="${type}" name="${k}" value="${html(v)}" ${type==='number'?'step="any"':''} ${k==='username'&&row.id?'readonly':''} ${k==='password'?'autocomplete="new-password" placeholder="12+ characters"':''}></label>`
    }
    $('#editor').innerHTML=`<article><h2>${row.id?'Edit record':'New record'}</h2>${row.message?`<p>${html(row.message)}</p>`:''}
      ${panel==='bus'?'<p>Save an unpublished vehicle first, set its timetable, then publish. A device or operator change clears departures.</p>':''}
      ${panel==='user'?'<p>Assign an operator only for operator accounts. Leave the password blank to keep it when editing.</p>':''}
      <form id="form"><div class="fields">${fields.map(input).join('')}${panel==='document'?'<label>Private PDF, JPG or PNG · up to 1.25 MiB<input id="attachment" type="file" accept=".pdf,.jpg,.jpeg,.png"></label>':''}</div><button id="save">Save record</button></form></article>`
    $('#editor').scrollIntoView({behavior:'smooth'})
    $('#form').onsubmit=async e=>{
      e.preventDefault()
      const f=new FormData(e.target),b={id:row.id}
      for(const k of fields)b[k]=k==='routes'?f.getAll(k):bools.includes(k)?f.has(k):numbers.includes(k)?Number(f.get(k)):f.get(k)
      if(fields.includes('radiusM'))b.fence=b.radiusM?{radiusM:b.radiusM,lat:b.lat,lng:b.lng}:null
      const attachment=$('#attachment')?.files[0]
      const kind=panel
      if(attachment){
        if(attachment.size>1310720)return toast('Use a file up to 1.25 MiB')
        b.attachment=await new Promise((ok,fail)=>{
          const reader=new FileReader()
          reader.onload=()=>ok(reader.result.split(',')[1])
          reader.onerror=()=>fail(Error('Cannot read file'))
          reader.readAsDataURL(attachment)
        })
      }
      save(kind,b)
    }
  }
  if(canCreate)$('#add').onclick=()=>edit()
  document.querySelectorAll('[data-i]').forEach(b=>b.onclick=()=>edit(list[b.dataset.i]))
}


function timetable(){
  if(!data.buses.length){$('#content').innerHTML='<article>Add a vehicle first.</article>';return}
  $('#content').innerHTML=`<article>${select('Vehicle',fleet(),'','vehicle')}<p>Daily departures in India time. For custom stop timings enter cumulative minutes, starting at zero.</p><div id="runs"></div><div class="row"><button id="new" class="sub">Add departure</button><button id="save">Save timetable</button></div></article>`
  function update(){
    const bus=data.buses.find(b=>b.id===$('#vehicle').value)
    const routes=names(data.routes.filter(r=>bus.routes.includes(r.id)),'routeName')
    $('#runs').innerHTML=''
    const add=(run={})=>{
      const div=document.createElement('div')
      div.className='row departure'
      div.innerHTML=`<label>Route<select>${options(routes,run.routeId)}</select></label><label>Time<input type="time" value="${html(run.time||'08:00')}"></label><label>Minutes<input type="number" min="1" max="1439" value="${run.minutes||45}"></label><label>Stop offsets<input placeholder="Optional · 0,20,45" value="${html(run.offsets?.join(','))}"></label><button class="sub">Remove</button>`
      div.querySelector('button').onclick=()=>div.remove()
      $('#runs').append(div)
    }
    bus.runs.forEach(add)
    $('#new').onclick=()=>add()
    $('#save').onclick=()=>{
      const runs=[...document.querySelectorAll('.departure')].map(div=>{
        const [time,minutes,offsets]=div.querySelectorAll('input')
        return {time:time.value,routeId:div.querySelector('select').value,minutes:+minutes.value,offsets:offsets.value.trim()?offsets.value.split(',').map(Number):null}
      })
      save('schedule',{id:bus.id,runs})
    }
  }
  $('#vehicle').onchange=update;update()
}
function editor(){
  $('#content').innerHTML=`<article><div class="row">${select('Open route',[['','New route'],...names(data.routes,'routeName')],'','line')}<label>Route name<input id="name"></label><button id="save">Save route</button><button id="reverse" class="sub">Reverse as new</button></div>
    <p>Click to add points. Drag to adjust. Name stops and leave road bends unnamed. Unpublish affected buses before editing.</p>
    <div id="map"></div><small id="tiles"></small><div class="row"><label>Latitude<input type="number" step="any" id="lat"></label><label>Longitude<input type="number" step="any" id="lng"></label><button id="add">Add point</button></div><div id="points"></div></article>`
  let points=[]
  function draw(){
    const map=mapAt('#map',points,true)
    if(map){
      map.on('click',e=>{points.push({lat:e.latlng.lat,lng:e.latlng.lng,name:''});draw()})
      points.forEach((p,i)=>{
        const icon=L.divIcon({className:p.name?'pin':'pin bend',iconSize:[24,24],html:String(i+1)})
        const marker=L.marker([p.lat,p.lng],{draggable:true,icon}).addTo(map)
        marker.on('dragend',()=>{const pt=marker.getLatLng();p.lat=pt.lat;p.lng=pt.lng;draw()})
      })
    }
    $('#points').innerHTML=table(['#','Stop name','Coordinates','Order'],points.map((p,i)=>[i+1,`<input data-name="${i}" placeholder="Road bend" value="${html(p.name)}">`,p.lat.toFixed(6)+', '+p.lng.toFixed(6),`<button class="sub" data-up="${i}">↑</button> <button class="sub" data-remove="${i}">Remove</button>`]))
    document.querySelectorAll('[data-name]').forEach(inp=>inp.oninput=()=>{points[inp.dataset.name].name=inp.value})
    document.querySelectorAll('[data-up]').forEach(btn=>btn.onclick=()=>{const i=+btn.dataset.up;if(i){points.splice(i-1,0,...points.splice(i,1));draw()}})
    document.querySelectorAll('[data-remove]').forEach(btn=>btn.onclick=()=>{points.splice(+btn.dataset.remove,1);draw()})
  }
  $('#line').onchange=()=>{
    const r=data.routes.find(r=>r.id===$('#line').value)
    points=(r?.path||[]).map(({name,lat,lng})=>({name,lat,lng}));$('#name').value=r?.routeName||'';draw()
  }
  $('#reverse').onclick=()=>{$('#line').value='';$('#name').value+=' return';points.reverse();draw()}
  $('#add').onclick=()=>{
    const lat=$('#lat').valueAsNumber,lng=$('#lng').valueAsNumber
    if(!(Math.abs(lat)<=90&&Math.abs(lng)<=180))return toast('Enter valid coordinates')
    points.push({lat,lng,name:''});draw()
  }
  $('#save').onclick=()=>save('route',{id:$('#line').value||undefined,routeName:$('#name').value,points})
  draw()
}
function reports(){
  const isReport=panel==='report',token=rev
  const dates=isReport?`<label>From<input id="from" type="date" value="${istDate(Date.now()-6*86400000)}"></label>`:''
  $('#content').innerHTML=`<article><div class="row">${select('Vehicle',isReport?[['','All vehicles'],...fleet()]:fleet(),'','vehicle')}${dates}<label>${isReport?'Through':'Day'} · IST<input type="date" id="to" value="${istDate()}"></label><button id="go">Show</button></div></article><div id="result"></div>`
  $('#go').onclick=async()=>{
    clearInterval(timer)
    const args=new URLSearchParams({bus:$('#vehicle').value,date:$('#to').value,to:$('#to').value,from:$('#from')?.value||''})
    if(!isReport&&!$('#vehicle').value)return toast('Select a vehicle')
    const r=await api('/ops/'+panel+'?'+args)
    if(token!==rev)return
    const result=$('#result')
    if(isReport){
      const sum=k=>r.reduce((n,x)=>n+x[k],0)
      result.innerHTML=stats([['Route km',money(sum('km'))],['Recorded runs',sum('runs')],['Events',sum('events')],['Spend','₹'+money(sum('fuelINR')+sum('maintenanceINR'))]])+
        `<article><div class="split"><h2>Fleet performance</h2><a class="btn" href="/ops/report?${args}&format=csv">Download CSV</a></div>
        <p>Late runs have more than five minutes of observed delay. Spend includes completed records.</p>
        ${table(['Bus','Runs','Complete','Late','km','Events','Speed alerts','Litres','Fuel ₹','Service ₹'],r.map(x=>Object.values(x).map(html)))}</article>`
      return
    }
    closeMap()
    if(!r.length){result.innerHTML='<article>No recorded positions for this day.</article>';return}
    result.innerHTML=`<article><div id="map"></div><small id="tiles"></small><p>Lines connect observed fixes and may cross gaps in reception.</p><div class="row"><button id="play">Play</button><input id="slider" type="range" min="0" max="${r.length-1}" value="0" aria-label="Playback position">${select('Fixes per step',['1','5','25','100'],'1','step')}</div><p id="point"></p></article>`
    const map=mapAt('#map',r),slider=$('#slider')
    let marker
    const update=()=>{
      const p=r[slider.value]
      marker?.remove();marker=dot(map,p)
      $('#point').textContent=stamp(p.ts)+' IST · '+(p.speedKmh??'—')+' km/h · '+p.lat.toFixed(5)+', '+p.lng.toFixed(5)
    }
    slider.oninput=update;update()
    $('#play').onclick=()=>{
      if($('#play').textContent==='Pause'){clearInterval(timer);$('#play').textContent='Play';return}
      if(+slider.value===r.length-1)slider.value=0
      $('#play').textContent='Pause'
      timer=setInterval(()=>{slider.value=Math.min(r.length-1,+slider.value+ +$('#step').value);update();if(+slider.value===r.length-1)$('#play').click()},350)
    }
  }
  if(isReport||data.buses.length)$('#go').click()
}
window.addEventListener('hashchange',()=>{if(data)openPanel()})
api('/config').then(c=>{config=c;openPanel()})
