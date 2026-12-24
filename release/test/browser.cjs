// Browser test on an isolated, in-memory demo server. No live tracker or map network required.
const {chromium}=require('playwright-core')
const {start}=require('../app.cjs')
const assert=require('node:assert/strict')
async function run(){
  const app=await start({PORT:0,TRACKER_PORT:0},true)
  const url='http://127.0.0.1:'+app.server.address().port
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    for(const width of [390,1366]){
      const page=await browser.newPage({viewport:{width,height:850}})
      const errors=[]
      page.setDefaultTimeout(8000)
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('https://**',req=>req.abort())
      await page.goto(url)
      await page.fill('#search input','Hirakud')
      await page.click('#search button')
      await page.locator('a.bus').first().click()
      await page.waitForSelector('.stop')
      await page.click('#save')
      assert.equal(await page.textContent('#save'),'Saved ✓')
      assert.ok(await page.evaluate(()=>document.body.scrollWidth<=window.innerWidth+1))
      await page.goto(url+'/staff')
      for(const [username,panels] of [['owner',['org','user','device','route','bus','schedule','incident','case','report','playback','audit']],['operator@example.test',['schedule','crew','log','document','case','report','playback']]]){
        await page.fill('input[name=username]',username)
        await page.fill('input[name=password]','Travv-local-only')
        await page.click('#login button')
        await page.waitForSelector('aside')
        if(username!=='owner')assert.equal(await page.locator('aside a[href="#org"]').count(),0)
        for(const panel of panels){
          await page.click('aside a[href="#'+panel+'"]')
          await page.waitForSelector('aside a.current[href="#'+panel+'"]')
          if(panel==='route'){
            await page.selectOption('#line',{index:1})
            await page.waitForSelector('.pin')
          }
          if(panel==='report')await page.waitForSelector('a[download],a[href*="format=csv"]')
          if(panel==='playback')await page.waitForSelector('#slider')
          if(panel==='crew'){
            await page.click('#add')
            await page.fill('[name=name]','Example driver')
            await page.fill('[name=phone]','0000000')
            await page.fill('[name=licence]','TEST')
            await page.click('#save')
            await page.getByText('Example driver',{exact:true}).first().waitFor()
          }
        }
        await page.click('#out')
        await page.waitForSelector('#login')
      }
      assert.deepEqual(errors,[])
      console.log('Passenger, admin and operator pages passed at',width)
      await page.close()
    }
  }finally{await browser.close();await app.close()}
}
run().catch(err=>{console.error(err);process.exit(1)})
