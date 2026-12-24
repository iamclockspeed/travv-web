'use strict'
const {decoder,receiver,km,privateIPv4}=require('./tracker.cjs')
function inspect(imei,countAck,maxGap=15,now=Date.now) {
  const report={imeiSuffix:imei.slice(-4),countAck,accepted:0,unregistered:0,errors:0,
    stale:0,repeats:0,samples:0,speedSamples:0,axesSamples:0,powerSamples:0,ignitionSamples:0,
    intervals:[],arrivalIntervals:[],maxAgeMs:0}
  let prev,received
  return {report,countAck,maxConnections:8,known:id=>id===imei,
    identified(){report.accepted++},
    reject(authenticated,why){if(authenticated)report.errors++;else report.unregistered++},
    accept(id,f) {
      const t=now()
      if(id!==imei) throw Error('other-device')
      if(Math.abs(t-f.ts)>60000){report.stale++;return}
      if(prev) {
        const dt=(f.ts-prev.ts)/1000
        if(dt<=0){report.repeats++;return}
        if(km(prev,f)>0.1+dt*0.075) throw Error('jump')
        report.intervals.push(dt)
        report.arrivalIntervals.push((t-received)/1000)
      }
      report.maxAgeMs=Math.max(report.maxAgeMs,Math.abs(t-f.ts))
      if(f.speedKmh!==null) report.speedSamples++
      if(f.axes.every(Number.isFinite)) report.axesSamples++
      if(f.ignition!==null) report.ignitionSamples++
      if(f.externalMv!==null) report.powerSamples++
      report.samples++;prev=f;received=t
    },
    result() {
      const passed=report.accepted>0 && report.samples>=5 && !report.errors && !report.repeats &&
        report.speedSamples===report.samples && report.intervals.every(n=>n<=maxGap)
      return {...report,passed,liveCadence:passed && report.maxAgeMs<=maxGap*1000 &&
        report.arrivalIntervals.every(n=>n<=maxGap) && report.arrivalIntervals.reduce((a,b)=>a+b,0)>=10}
    }}
}
function frame(ts) {
  return {state:{reported:{ts,latlng:'21.4669,83.9712',sat:10,sp:0,239:1,66:13000,17:0,18:2,19:986}}}
}
function bench() {
  const id='000000000000123', ascii=s=>Array.from(s,c=>c.charCodeAt(0))
  const hello=[0,15,...ascii(id)]
  const check=(value,label)=>{if(!value)throw Error(label)}
  let cases=0
  for(const countAck of [true,false]){
    const t=Date.now()-20000
    let now=t
    const session=inspect(id,countAck,15,()=>now),sent=[]
    const input=decoder({...session,write:a=>sent.push(a.join(','))})
    for(const byte of hello)input([byte])
    for(let i=0;i<5;i++){
      const f=frame(now);f.note='quoted " } ] \\'
      for(const byte of ascii(JSON.stringify(f)))input([byte])
      now+=5000
    }
    check(session.result().liveCadence,'live cadence')
    check(sent[0]==='1' && sent.length===(countAck?6:1) && (!countAck||sent[5]==='0,0,0,1'),'ACK')
    cases+=2
    const again=inspect(id,countAck,15,()=>now),replies=[]
    const read=decoder({...again,write:a=>replies.push(a.join(','))})
    const points=Array.from({length:5},(_,i)=>frame(t+i*5000))
    read([...hello,...ascii(JSON.stringify(points.slice(0,4))+JSON.stringify(points[4]))])
    check(again.result().passed && !again.result().liveCadence,'buffered batch')
    check(countAck?replies[1]==='0,0,0,4':replies.length===1,'batch reply')
    read(ascii(JSON.stringify(points[4])))
    check(!again.result().passed && again.report.repeats===1,'duplicate')
    cases+=3
  }
  for(const invalid of [[0,14], [0,15,...ascii('100000000000123')], [...hello,...ascii('{"bad":0}')],
    [...hello,...ascii(JSON.stringify(frame(Date.now()+90000)))],[...hello,...ascii('[]')]]){
    let rejected=false
    try {decoder({...inspect(id,false),write:()=>{}})(invalid)}catch{rejected=true}
    check(rejected,'invalid data');cases++
  }
  return {source:'simulated-byte-stream',passed:true,cases}
}
function field(env) {
  const fs=require('node:fs'), id=env.TEST_IMEI, host=env.TEST_HOST||'127.0.0.1'
  const port=Number(env.TEST_PORT||15028),seconds=Number(env.TEST_SECONDS||180)
  const gap=Number(env.MAX_INTERVAL_SECONDS||15)
  if(!privateIPv4(host)||!/^\d{15}$/.test(id||'')||!Number.isInteger(port)||port<1||port>65535||
     !(seconds>=10&&seconds<=3600&&gap>=1&&gap<=60)||!['true','false'].includes(env.JSON_COUNT_ACK||'false'))
    throw Error('Check private test host, port, IMEI, ACK and timings')
  if(env.TEST_REPORT && fs.existsSync(env.TEST_REPORT)) throw Error('Choose a new report name')
  const session=inspect(id,env.JSON_COUNT_ACK==='true',gap)
  const since=new Date().toISOString()
  let timer,finishing=false
  const tcp=receiver({...session,identified(){session.identified();console.log('IMEI accepted')},
    accept(key,f){
      session.accept(key,f)
      console.log('Fresh fixes',session.report.samples)
      if(!finishing&&session.report.samples>=5){finishing=true;clearTimeout(timer);timer=setTimeout(done,300)}
    }})
  function done() {
    tcp.disconnect();tcp.close()
    const data={source:'incoming-tcp',since,until:new Date().toISOString(),...session.result()}
    const json=JSON.stringify(data,null,2)
    if(env.TEST_REPORT)fs.writeFileSync(env.TEST_REPORT,json+'\n',{flag:'wx',mode:0o600})
    console.log(json)
    if(!data.passed || !data.liveCadence)process.exitCode=1
  }
  tcp.listen(port,host,()=>{console.log('Receiver ready',host,port);timer=setTimeout(done,seconds*1000)})
}
module.exports={inspect,frame,bench}
if(require.main===module) {
  if(process.argv.includes('--self-test'))console.log(bench())
  else field(process.env)
}
