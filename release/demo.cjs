'use strict'
// Synthetic fixtures only. The launcher forces an in-memory database and loopback listeners.
const {route,ist,midnight}=require('./transit.cjs')
const {credentials}=require('./auth.cjs')
const net=require('node:net')
const lines=[
  ['Hirakud',[21.4669,83.9712,'Sambalpur'],[21.477,83.956,'Ainthapali'],[21.491,83.929,'Bareipali'],[21.511,83.888,'Hirakud']],
  ['Burla',[21.4669,83.9712,'Sambalpur'],[21.47,83.946,'Modipara'],[21.49,83.914,'Remed'],[21.496,83.893,'Burla']],
  ['Bargarh',[21.4669,83.9712,'Sambalpur'],[21.422,83.92,'Dhanupali'],[21.39,83.84,'Attabira'],[21.337,83.62,'Bargarh']]
]
const imei=i=>'00000000000123'+i
async function seed(s,password){
  s.save('org',{id:'demo',name:'Odisha Demo Transit',active:true})
  s.save('user',{id:'operator@example.test',org:'demo',role:'operator',active:true,...await credentials(password)})
  for(const [i,[to,...coords]] of lines.entries()){
    for(let dir=0;dir<2;dir++){
      const pts=coords.map(([lat,lng,name])=>({lat,lng,name}))
      if(dir)pts.reverse()
      const r=route('line-'+i+'-'+dir,pts[0].name+' → '+pts.at(-1).name,pts)
      s.save('route',r)
    }
  }
  for(let i=0;i<4;i++){
    const device='tracker'+i
    s.save('device',{id:device,name:'Simulator '+(i+1),model:'FMB920 simulation',imei:imei(i),active:true})
    const routes=[0,1].map(k=>'line-'+i%3+'-'+k)
    const runs=Array.from({length:48},(_,j)=>({routeId:routes[(j+i)%2],time:String(j>>1).padStart(2,'0')+(j%2?':30':':00'),minutes:30}))
    s.save('bus',{id:'demo-'+i,org:'demo',epoch:'sample'+i,device,registration:['OD15AX4560','OD17F3320','OD15B2217','OD15D3345'][i],
      name:['Mo Bus Hirakud','Burla Link','Ma Samleswari','Hirakud Express'][i],ac:i%2===0,seating:'Seater',
      speedLimit:65,corridorM:150,published:true,routes,runs})
  }
  s.refresh()
}
function simulate(s,port){
  const stop=[]
  for(let i=0;i<4;i++){
    const conn=net.createConnection(port,'127.0.0.1')
    let timer
    const send=()=>{
      const ts=Date.now(), part=(ts-midnight(ist(ts)))/1800000
      const r=s.routes.get('line-'+i%3+'-'+((Math.floor(part)+i)%2))
      const distance=(part%1)*r.distanceKm
      const index=r.path.findIndex(p=>p.distanceKm>=distance)
      const a=r.path[Math.max(0,index-1)],b=r.path[Math.max(1,index)]
      const n=(distance-a.distanceKm)/(b.distanceKm-a.distanceKm)
      const speed=i===2&&ts%240000<30000?75:Math.round(2*r.distanceKm)
      const latlng=[a.lat+(b.lat-a.lat)*n,a.lng+(b.lng-a.lng)*n].join(',')
      conn.write(JSON.stringify({state:{reported:{ts,latlng,sp:speed,sat:10,239:1,66:13120,17:2,18:4,19:992}}}))
    }
    conn.on('connect',()=>conn.write(Buffer.concat([Buffer.from([0,15]),Buffer.from(imei(i))])))
    conn.once('data',data=>{if(data[0]===1){send();timer=setInterval(send,5000)}})
    conn.on('error',()=>clearInterval(timer))
    conn.once('close',()=>clearInterval(timer))
    stop.push(()=>{clearInterval(timer);conn.destroy()})
  }
  return ()=>stop.forEach(fn=>fn())
}
module.exports={seed,simulate}
