// Run with node tests/game.cjs. Exercise the real simulation without browser dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root,'index.html'),'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
const noop = () => {};
const canvas = new Proxy({}, {get:()=>()=>canvas});
const elements = new Map();
function element(){
  return {
    style:{setProperty:noop}, classList:{add:noop,remove:noop,toggle:noop},
    addEventListener:noop, setAttribute:noop, getContext:()=>canvas,
    children:[], options:[{}, {}, {}],
    append(child){this.children.push(child)},
    replaceChildren(...children){this.children=children},
    click(){this.onclick()}
  };
}
const document={
  body:element(),addEventListener:noop,createElement:element,
  getElementById(id){
    assert(html.includes('id="'+id+'"'),id);
    if(!elements.has(id))elements.set(id,element());
    return elements.get(id);
  }
};
for(const [key,value] of Object.entries({mode:'campaign',gun:'basic',craft:'icon'}))
  document.getElementById(key).value=value;

const checks = `
  assert.equal(sectors.length,StarAudio.tracks.length);
  for (const [key] of modules) assertAsset('modules/'+key+'.jpg');
  for(const name of ['soundbank','arsenal','score','boss','veil','forge'])assertAsset(name+'.mp3');
  browseShip(1);
  assert(startBtn.disabled);
  browseShip(-1);
  assert(!startBtn.disabled);
  for(const n of [5,10]){
    restartGame();
    wave=n;enterSector();boss.x=W-200;invincibleTimer=999;
    update(1/120);
    assert.equal(boss.pattern,n===5?'broadside':'vortex');
    draw();
    for(let i=0;i<200;i++)update(1/120);
    assert.equal(enemyBullets.length,n===5?9:28);
    boss.hp=0;
    for(let i=0;i<85;i++)update(1/120);
    assert(travelling && blast && !enemyBullets.length);
  }
  resetGame();
  for(let i=0;i<dailyGoal();i++)awardKill({score:1});
  assert.equal(historyLog.days,1);
  resetGame();
  for(let i=0;i<dailyGoal();i++)awardKill({score:1});
  assert.equal(historyLog.days,1);
  for(let n=1;n<=4;n++){
    resetGame();
    running=true;
    wave=n;
    enterSector();
    invincibleTimer=999;
    let arrivals=0;
    const spawn=spawnEnemy;
    spawnEnemy=(...args)=>{arrivals++;spawn(...args)};
    for(let f=0;f<60*(35+5*n)-1;f++)update(1/60);
    assert(!travelling && finalRush);
    assert(skies.size<=2 && skies.has(nextSky()));
    const prepared=skies.get(nextSky());
    assert(arrivals>=worldDuration(),'Opening worlds need a steady enemy stream');
    update(1/30);
    assert(travelling);
    assert.equal(destination.sky,prepared);
    spawnEnemy=spawn;
  }
  for(const stage of sectors)assertAsset('fast/'+stage.art+'.webp');
  assertAsset('fast/dawn.webp');
  assertAsset('fast/modules.webp');
  for(const key of Object.keys(fleet))assertAsset('fast/'+key+'.webp');
  for(const rate of [30,60,120,144]){
    restartGame();
    attacks.length=0;spawnTimer=20;
    keys.add(' ');player.weaponLevel=3;
    last=0;
    let shots=0;
    for(let f=1;f<=rate*2;f++){
      loop(1000*f/rate);
      shots+=bullets.length/3;
      bullets.length=0;
    }
    assert.equal(shots,20,'refresh rate '+rate);
  }
  switchGun();
  assert.equal(player.weapon,'spread');
  assert.equal(player.weaponLevel,3);
  setPaused(true);
  const oldTime=gameTime;
  loop(last+50);
  assert.equal(gameTime,oldTime);
  setPaused(false);
  restartGame();
  wave=5;enterSector();
  boss.x=W-200;player.x=boss.x+20;player.y=boss.y+20;
  update(1/120);
  assert.equal(hp,2);
  assert(player.x+player.w<boss.x);
  for(const mode of ['campaign','endless']){
    $('mode').value=mode;
    restartGame();
    for(let n=1;n<=10;n++){
      assert.equal(wave,n);
      invincibleTimer=999;
      keys.add(' ');
      player.weapon=WEAPONS[n%4];
      if(boss)boss.hp=0;
      for(let f=0;f<7200 && !choosing && running;f++){
        update(1/120);
        if(f%60===0)draw();
      }
      if(n===10 && mode==='campaign'){
        assert(won && gameOver && !running);
      }else{
        assert(choosing && running);
        assert.equal($('options').children.length,3);
        $('options').children[0].click();
        assert(!choosing);
      }
    }
    if(mode==='endless') assert.equal(wave,11);
  }
  assert.equal($('craft').options[2].disabled,false);
  $('craft').value='bulwark';restartGame();
  assert.equal(hp,5);
  assert.equal(player.weaponLevel,1);
  assert.equal(kills,0);
  assert.equal(Object.keys(upgrades).length,0);
`;
for(const [innerWidth,innerHeight] of [[1280,800],[740,360]]) {
  document.getElementById("craft").value="icon";
  document.getElementById("mode").value="campaign";
  vm.runInNewContext(fs.readFileSync(path.join(root,'audio.js'),'utf8')+'\n'+script+checks,{
    document,assert,requestAnimationFrame:noop,performance:{now:()=>0},
    window:{innerWidth,innerHeight,matchMedia:()=>({matches:false}),addEventListener:noop},
    navigator:{},Image:class {},Path2D:class {},
    assertAsset:file=>assert(fs.existsSync(path.join(root,'assets',file)),file)
  });
  console.log('Passed',innerWidth,innerHeight);
}
