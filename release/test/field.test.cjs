const {test}=require('node:test')
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const {setTimeout:sleep}=require('node:timers/promises')
const net=require('node:net'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {frame}=require('../field.cjs')
test('standalone field command with a timed synthetic sender and a private report',{timeout:30000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'travv-field-'))
  const report=path.join(dir,'test.json')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const temp=net.createServer()
  temp.listen(0,'127.0.0.1');await once(temp,'listening')
  const port=temp.address().port
  await new Promise(resolve=>temp.close(resolve))
  const imei='000000000001234'
  const test=spawn(process.execPath,[require.resolve('../field.cjs')],{env:{
    TEST_IMEI:imei,TEST_HOST:'127.0.0.1',TEST_PORT:String(port),TEST_SECONDS:'24',
    TEST_REPORT:report,JSON_COUNT_ACK:'true'
  }})
  t.after(()=>{if(test.exitCode===null)test.kill()})
  const exit=once(test,'close')
  const output=createInterface({input:test.stdout})
  assert.match((await once(output,'line'))[0],/Receiver ready/)
  const socket=net.createConnection(port,'127.0.0.1')
  t.after(()=>socket.destroy())
  await once(socket,'connect')
  socket.write(Buffer.concat([Buffer.from([0,15]),Buffer.from(imei)]))
  assert.equal((await once(socket,'data'))[0][0],1)
  for(let i=0;i<5;i++){
    if(i)await sleep(2700)
    socket.write(JSON.stringify(frame(Date.now())))
    let response=Buffer.alloc(0)
    while(response.length<4)response=Buffer.concat([response,(await once(socket,'data'))[0]])
    assert.equal(response.readUInt32BE(),1)
  }
  assert.equal((await exit)[0],0)
  const text=fs.readFileSync(report,'utf8')
  assert.ok(!text.includes(imei)&&!text.includes('21.4669'))
  const parsed=JSON.parse(text)
  assert.equal(parsed.samples,5);assert.ok(parsed.passed&&parsed.liveCadence)
})
