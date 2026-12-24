const {test}=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {open}=require('../storage.cjs')
const {change,view,playback,report,csv}=require('../operations.cjs')
const {login,bootstrap,current}=require('../auth.cjs')
const {ist}=require('../transit.cjs')
const {frame}=require('../field.cjs')
const {normalize}=require('../tracker.cjs')
test('owner, dispatcher, support and operator isolation',async t=>{
  const s=open(':memory:')
  t.after(()=>s.db.close())
  await bootstrap(s,{ADMIN_ID:'owner',ADMIN_PASSWORD:randomUUID()})
  const owner={id:'owner',org:'',role:'owner'}
  const admin=(key,b)=>change(s,owner,key,b)
  const org=(await admin('org',{name:'One'})).id
  const second=(await admin('org',{name:'Two'})).id
  const password=randomUUID()
  await admin('user',{username:'one',role:'operator',org,password})
  const token=await login(s,{username:'one',password})
  const user=current(s,token),other={id:'two',role:'operator',org:second}
  const device=(await admin('device',{imei:'000000000001234',name:'Test',model:'FMB920'})).id
  const line=(await admin('route',{routeName:'East',points:[{lat:21,lng:83,name:'A'},{lat:22,lng:83,name:'B'}]})).id
  const form={org,device,name:'Test',registration:'=test',speedLimit:50,corridorM:150,routes:[line]}
  const bus=(await admin('bus',form)).id
  await change(s,user,'schedule',{id:bus,runs:[{routeId:line,time:'09:30',minutes:30}],published:true})
  assert.equal(s.get('bus',bus).published,false)
  await admin('bus',{...form,id:bus,published:true})
  const q={date:ist(Date.now()),bus}
  await assert.rejects(change(s,other,'schedule',{id:bus,runs:[]}))
  await assert.rejects(change(s,user,'bus',form))
  await assert.rejects(admin('route',{id:line,routeName:'Edited',points:[]}))
  await change(s,user,'crew',{bus,role:'Driver',name:'Example',phone:'000',licence:'ABC',expiry:q.date})
  await change(s,user,'log',{...q,type:'Fuel',litres:5,cost:600,odometer:50,description:'Pump'})
  const ticket=await change(s,user,'case',{type:'Support',message:'Need help',org:second})
  assert.equal(view(s,other).case.length,0)
  await change(s,{id:'support',org:'',role:'support'},'case',{id:ticket.id,state:'Resolved',reply:'Done'})
  assert.equal(view(s,user).case[0].reply,'Done')
  assert.ok(view(s,user).notices.length>=2)
  assert.equal(view(s,user).devices,undefined)
  assert.equal(view(s,{role:'support',org:''}).buses,undefined)
  const rows=report(s,user,{from:q.date,to:q.date})
  assert.equal(rows[0].fuelINR,600)
  assert.ok(csv(rows).includes("'=TEST"))
  s.ingest('000000000001234',normalize(frame(Date.now())))
  assert.equal(playback(s,user,q).length,1)
  assert.throws(()=>playback(s,other,q))
  await admin('bus',{...form,id:bus,org:second})
  assert.deepEqual(playback(s,other,q),[])
  assert.throws(()=>playback(s,user,q))
  await admin('user',{id:'one',username:'one',org,role:'operator',active:false})
  assert.equal(current(s,token),null)
  assert.ok(view(s,owner).audit.length)
})
