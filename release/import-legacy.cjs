'use strict'
// Offline, opt-in migration of fleet configuration. Reads JSON only and creates a new database.
const fs=require('node:fs'),path=require('node:path')
const {open}=require('./storage.cjs')
const {bootstrap}=require('./auth.cjs')
const {change}=require('./operations.cjs')
function id(x){
  const key=x?.$oid??x
  if(typeof key!=='string'||!/^[a-f0-9]{24}$/i.test(key))throw Error('Expected MongoDB ID')
  return key
}
function pointsOf(r){
  const raw=typeof r.pathData==='string'?JSON.parse(r.pathData):r.pathData
  const points=Array.isArray(raw)?raw:raw.path
  return points.map(p=>({lat:p.coordinates?.latitude,lng:p.coordinates?.longitude,name:p.station?p.name:''}))
}
async function migrate(dir,out,env){
  if(!dir||!out||!out.endsWith('.sqlite')||['','-wal','-shm'].some(s=>fs.existsSync(out+s)))throw Error('Provide source directory and a fresh .sqlite output path')
  const s=open(':memory:')
  const ids=new Map()
  const result={org:0,device:0,route:0,bus:0,document:0,otherVehicles:0}
  try{
    await bootstrap(s,env)
    const owner=s.all('user')[0]
    function mapped(kind,ref){
      const value=ids.get(kind+id(ref))
      if(!value)throw Error('Missing '+kind+' reference')
      return value
    }
    async function add(kind,old,values){
      const key=kind+id(old._id)
      if(ids.has(key))throw Error('Repeated ID')
      const row=await change(s,owner,kind,values)
      ids.set(key,row.id);result[kind]++
      return row.id
    }
    for(const kind of ['operators','devices','vehicleroutes','vehicles']){
      const rows=JSON.parse(fs.readFileSync(path.join(dir,kind+'.json'),'utf8'))
      if(!Array.isArray(rows))throw Error(kind+' must be a JSON array')
      for(const [index,r] of rows.entries()){
        try{
          if(kind==='operators')await add('org',r,{name:r.profileName||r.fullLegalName,active:false})
          if(kind==='devices')await add('device',r,{name:r.deviceId,model:r.model,imei:r.imei,active:false})
          if(kind==='vehicleroutes')await add('route',r,{routeName:r.routeName,points:pointsOf(r)})
          if(kind==='vehicles'){
            if(r.type&&r.type!=='Bus'){result.otherVehicles++;continue}
            const bus=await add('bus',r,{org:mapped('org',r.operator),device:mapped('device',r.device),registration:r.registrationNumber,
              name:r.registrationNumber,routes:(r.routes||[]).map(x=>mapped('route',x)),speedLimit:70,corridorM:150,published:false})
            for(const doc of r.documents||[]){
              const raw=doc.expiryDate?.$date??doc.expiryDate
              if(!doc.number||!raw||!doc.type)continue
              await change(s,owner,'document',{bus,number:doc.number,name:doc.type,expiry:new Date(raw).toISOString().slice(0,10)})
              result.document++
            }
          }
        }catch{throw Error('Check fields, duplicates and references in '+kind+'.json row '+(index+1))}
      }
    }
    await snapshotFromMemory(s,out)
    return result
  }finally{s.db.close()}
}
async function snapshotFromMemory(s,out){
  const {backup}=require('node:sqlite')
  fs.mkdirSync(path.dirname(out),{recursive:true,mode:0o700})
  fs.closeSync(fs.openSync(out,'wx',0o600))
  await backup(s.db,out)
  require('./backup.cjs').check(out)
}
module.exports={migrate}
if(require.main===module)migrate(process.argv[2],process.argv[3],process.env).then(console.log).catch(e=>{
  console.error(e instanceof SyntaxError?'Invalid legacy JSON':e.message);process.exitCode=1
})
