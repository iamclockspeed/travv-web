'use strict'
const fs=require('node:fs'),path=require('node:path')
const {DatabaseSync,backup}=require('node:sqlite')
function check(file){
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Integrity check failed')
    if(!db.prepare("SELECT 1 FROM objects WHERE kind='user' AND json_extract(body,'$.role')='owner'").get())throw Error('Missing owner')
    if(db.prepare('SELECT 1 FROM sessions LIMIT 1').get())throw Error('Backup contains active sessions')
  }finally{db.close()}
}
async function snapshot(file,dest){
  fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700})
  fs.closeSync(fs.openSync(dest,'wx',0o600))
  const db=new DatabaseSync(file,{readOnly:true})
  try{await backup(db,dest)}finally{db.close()}
  const copy=new DatabaseSync(dest)
  try{copy.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM sessions; VACUUM;')}finally{copy.close()}
  check(dest)
}
async function main(){
  const [, ,op,file]=process.argv
  const dbfile=process.env.DB_FILE||'data/travv.sqlite'
  if(op==='save'&&file)await snapshot(dbfile,file)
  else if(op==='verify'&&file)check(file)
  else if(op==='restore'&&file){
    check(file)
    if([dbfile,dbfile+'-shm',dbfile+'-wal'].some(x=>fs.existsSync(x)))throw Error('Restore only to a fresh, unused database path')
    fs.mkdirSync(path.dirname(dbfile),{recursive:true,mode:0o700})
    fs.copyFileSync(file,dbfile,fs.constants.COPYFILE_EXCL)
    fs.chmodSync(dbfile,0o600);check(dbfile)
  }else throw Error('Use save, verify or restore and a file path')
  console.log('Verified database snapshot')
}
module.exports={snapshot,check}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
