const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {randomUUID}=require('node:crypto')
const {open}=require('../storage.cjs')
const {migrate}=require('../import-legacy.cjs')
test('legacy import links fleet records but skips credentials and leaves all services private',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'travv-import-'))
  const out=path.join(dir,'new.sqlite')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  function write(k,b){fs.writeFileSync(path.join(dir,k+'.json'),JSON.stringify([b]))}
  const id=n=>({$oid:String(n).padStart(24,'0')})
  write('operators',{_id:id(1),profileName:'One',password:'NEVER_COPY'})
  write('devices',{_id:id(2),deviceId:'Tracker',imei:'000000000000999',model:'FMB920'})
  const pathData={path:[0,1].map(i=>({coordinates:{latitude:21+i,longitude:83},station:true,name:'Stop '+i}))}
  write('vehicleroutes',{_id:id(3),routeName:'Road',pathData})
  write('vehicles',{_id:id(4),operator:id(1),device:id(2),routes:[id(3)],registrationNumber:'TEST1'})
  const env={ADMIN_ID:'owner',ADMIN_PASSWORD:randomUUID()}
  assert.equal((await migrate(dir,out,env)).bus,1)
  await assert.rejects(migrate(dir,out,env))
  const s=open(out)
  try{
    assert.equal(s.all('org')[0].active,false)
    assert.equal(s.byDevice.size,0)
    const b=[...s.buses.values()][0]
    assert.equal(b.visible,false)
    assert.equal(b.lines[0].stations.length,2)
    assert.equal(s.all('user').length,1)
    assert.equal(s.sql("SELECT count(*) AS n FROM objects WHERE body LIKE '%NEVER_COPY%'").get().n,0)
  }finally{s.db.close()}
})
