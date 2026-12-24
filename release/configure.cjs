'use strict'
const fs=require('node:fs'),path=require('node:path')
const {randomBytes}=require('node:crypto')
const {privateIPv4}=require('./tracker.cjs')
const [domain='',ip='127.0.0.1']=process.argv.slice(2)
if(domain&&!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(domain))throw Error('Pass the passenger DNS name only')
if(!privateIPv4(ip))throw Error('Specify a private tracker address')
const conf={
  ADMIN_ID:'travv-owner',ADMIN_PASSWORD:randomBytes(32).toString('hex'),
  SITE:domain||'http://:8080',ADMIN_SITE:domain?'admin.'+domain:'http://:8081',
  OPERATOR_SITE:domain?'operator.'+domain:'http://:8082',
  HTTP_BIND:domain?'0.0.0.0:80:80':'127.0.0.1:18083:8080',
  HTTPS_BIND:domain?'0.0.0.0:443:443':'127.0.0.1:18081:8081',
  OPERATOR_BIND:'127.0.0.1:18082:8082',TRACKER_IP:ip,
  TRACKER_PORT:domain?5027:15027,JSON_COUNT_ACK:false,COOKIE_SECURE:domain?1:0,
  TILE_URL:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',TILE_ATTRIBUTION:'© OpenStreetMap contributors'
}
fs.writeFileSync(path.join(__dirname,'.env'),Object.entries(conf).map(row=>row.join('=')).join('\n')+'\n',{flag:'wx',mode:0o600})
console.log('Created release/.env. Store the generated owner password privately.')
console.log(domain?'HTTPS names configured. Verify DNS and the private tracker network.':'Local rehearsal on loopback.')
