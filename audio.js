// All voices share one clock and a single reusable noise buffer.
class StarAudio {
  constructor(ctx) {
    this.ctx = ctx;
    this.ready = this.loadBank();
    this.decode('arsenal').then(buffer=>{this.arsenal=buffer;});
    this.last = new Map();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 8;
    limiter.attack.value = .003;
    limiter.release.value = .16;
    limiter.connect(ctx.destination);
    this.master = this.bus(limiter, .85);
    this.fx = this.bus(this.master, 1);
    this.music = this.bus(this.master, .55);
    this.delay = ctx.createDelay();
    this.delay.delayTime.value = .235;
    this.delay.connect(this.bus(this.music, .23));
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i=0; i<data.length; i++) data[i] = Math.random()*2-1;
  }

  async decode(name) {
    try {
      const response=await fetch('assets/'+name+'.mp3');
      if(response.ok)return await this.ctx.decodeAudioData(await response.arrayBuffer());
    } catch { /* Keep the procedural fallback on slow or offline connections. */ }
  }

  async loadBank() {
    // Keep the procedural score and effects available offline or during loading.
    try {
      const response=await fetch('assets/soundbank.mp3');
      if (!response.ok) return;
      const bank=await this.ctx.decodeAudioData(await response.arrayBuffer());
      if(bank.duration>=33.95)this.bank=bank;
    } catch { /* file:// and unsupported codecs use synthesis */ }
  }

  // Each bank slot has a fixed two-second offset. Fade out before its boundary.
  sample(bus,slot,start,level,rate=1,pan=0,length=1.9,buffer=this.bank) {
    const ctx=this.ctx, src=ctx.createBufferSource();
    src.buffer=buffer;
    src.playbackRate.value=rate;
    const env=this.bus(bus,level);
    const stop=start+Math.min(length,(buffer===this.bank?1.95:length)/rate);
    env.gain.setValueAtTime(level,stop-Math.min(.045,length*.25));
    env.gain.linearRampToValueAtTime(0,stop);
    if(pan && ctx.createStereoPanner){
      const stereo=ctx.createStereoPanner();
      stereo.pan.value=Math.max(-.8,Math.min(.8,pan));
      src.connect(stereo);stereo.connect(env);
    } else src.connect(env);
    src.start(start,slot*2);
    src.stop(stop);
  }

  static cues={
    shoot:[0,.16,.25],scatter:[1,.21,.33],laser:[2,.128,.4],missile:[3,.25,.56],
    enemyShoot:[4,.09,.25],hit:[5,.13,.16],explode:[6,.36,.84],bomb:[7,.55,1.9],
    dock:[14,.22,1.8],equip:[15,.18,1.3],focus:[16,.064,.26]
  };

  bus(output, volume) {
    const node = this.ctx.createGain();
    node.gain.value = volume;
    node.connect(output);
    return node;
  }

  mix(muted, musicOff, paused) {
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(muted || paused ? 0 : .85, now, .012);
    this.music.gain.setTargetAtTime(musicOff ? 0 : (this.musicLevel ?? .55), now, .03);
    this.silent = muted || paused;
    this.musicOff = musicOff;
  }

  // For noise voices the frequency sweep controls the filter cutoff.
  voice(bus, time, type, from, to, duration, peak, pan=0, attack=.004, echo=false) {
    const ctx = this.ctx;
    const env = this.bus(bus, 0);
    let source, pitch, output;
    if (type === 'noise') {
      source = ctx.createBufferSource();
      source.buffer = this.noise;
      output = ctx.createBiquadFilter();
      output.type = 'bandpass';
      output.Q.value = .8;
      pitch = output.frequency;
      source.connect(output);
    } else {
      source = output = ctx.createOscillator();
      source.type = type;
      pitch = source.frequency;
    }
    pitch.setValueAtTime(from,time);
    pitch.exponentialRampToValueAtTime(to,time+duration);
    if (pan && ctx.createStereoPanner) {
      const stereo = ctx.createStereoPanner();
      stereo.pan.value = Math.max(-.8,Math.min(.8,pan));
      output.connect(stereo);
      output = stereo;
    }
    output.connect(env);
    if (echo) env.connect(this.delay);
    env.gain.setValueAtTime(0,time);
    env.gain.linearRampToValueAtTime(peak,time+attack);
    env.gain.exponentialRampToValueAtTime(.0001,time+duration);
    if (type === 'noise') source.start(time,Math.random()*.35);
    else source.start(time);
    source.stop(time+duration+.005);
  }

  // A fast-decaying FM transient leaves a round, quieter tone behind it.
  // Keep modulation independent of the music bus and its delay.
  plasma(time, from, to, ratio, depth, duration, level, pan) {
    const ctx = this.ctx;
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const amount = this.bus(carrier.frequency, 0);
    mod.connect(amount);
    const env = this.bus(this.fx, 0);
    if (ctx.createStereoPanner && pan) {
      const stereo = ctx.createStereoPanner();
      stereo.pan.value = pan;
      carrier.connect(stereo);
      stereo.connect(env);
    } else {
      carrier.connect(env);
    }
    const end = time + duration;
    carrier.frequency.setValueAtTime(from,time);
    carrier.frequency.exponentialRampToValueAtTime(to,end);
    mod.frequency.setValueAtTime(from*ratio,time);
    mod.frequency.exponentialRampToValueAtTime(to*ratio,end);
    amount.gain.setValueAtTime(from*depth,time);
    amount.gain.exponentialRampToValueAtTime(1,time+duration*.57);
    env.gain.setValueAtTime(0,time);
    env.gain.linearRampToValueAtTime(level,time+.004);
    env.gain.exponentialRampToValueAtTime(.0001,end);
    for (const osc of [carrier,mod]) {
      osc.start(time);
      osc.stop(end+.005);
    }
  }

  effect(name, pan=0, notes=[]) {
    if (this.silent) return;
    const now = this.ctx.currentTime;
    const gap = {focus:.1,hit:.065, explode:.075, enemyShoot:.09, shoot:.05, powerup:.08}[name];
    if (gap && now-this.last.get(name)<gap) return;
    // Let the first shot cut through, then settle back under the score.
    const elapsed = now - (this.last.get(name) ?? -Infinity);
    const firing = ['shoot','scatter','laser','missile'].includes(name);
    const accent = firing && elapsed < .32 ? .68 : 1;
    this.last.set(name,now);
    const v = (type,a,b,len,vol,delay=0,attack=.004,position=pan) =>
      this.voice(this.fx,now+delay,type,a,b,len,vol*accent,position,attack);
    const pitch = .96+Math.random()*.08;
    const beam = (from,to,ratio,depth,len,vol,delay=0,side=pan) =>
      this.plasma(now+delay,from*pitch,to,ratio,depth,len,vol*accent,side);
    const cue=StarAudio.arsenal[name];
    if(this.arsenal && cue){
      const [slot,level,length]=cue;
      this.sample(this.fx,slot,now,level*accent,pitch,pan,length,this.arsenal);
      if(firing)v('sine',155*pitch,55,.096,.063);
      return;
    }
    if(this.bank && StarAudio.cues[name]){
      const [slot,level,length]=StarAudio.cues[name];
      this.sample(this.fx,slot,now,level*accent,slot>=14?1:pitch,pan,length);
      return;
    }
    switch(name) {
      case 'warning':
        v('sine',584,584,.11,.058);
        v('sine',784,784,.125,.063,.115);
        break;
      case 'shoot':
        // Plasma bolt: hollow discharge, then a short resonant reflection.
        v('sine',191*pitch,72,.102,.098,0,.002);
        beam(430,116,1.53,1.28,.139,.065);
        beam(286,130,1.51,.46,.09,.022,.033,.24);
        break;
      case 'scatter':
        // A central thump splits into two diverging ion trails.
        v('sine',162*pitch,56,.155,.13);
        v('noise',1310,330,.102,.096);
        beam(344,112,2.22,2.1,.177,.064,0,-.58);
        beam(382,174,1.73,1.7,.196,.055,.009,.58);
        break;
      case 'laser':
        // Detuned beams converge on a shared pitch.
        beam(485,319,2.01,.82,.238,.055,0,-.32);
        beam(498,319,1.99,.78,.234,.047,.003,.32);
        v('sine',234,159,.172,.049,.009,.012);
        v('noise',1420,540,.105,.042);
        break;
      case 'missile':
        // Launch, engine ignition, then a receding drive tone.
        v('sine',156*pitch,45,.195,.143);
        v('noise',840,265,.16,.146,0,.003);
        beam(136,355,2.71,2.4,.35,.061,.024);
        v('noise',390,1420,.32,.082,.018,.046);
        break;
      case 'enemyShoot':
        beam(303,188,2.48,1.65,.147,.041);
        v('noise',1040,520,.08,.042);
        break;
      case 'hit':
        v('noise',2100*pitch,660,.063,.092,0,.002);
        v('noise',570,235,.078,.113);
        break;
      case 'explode':
      case 'bomb':
      case 'victory': {
        const big = name!=='explode';
        v('sine',175*pitch,37,big?1.15:.38,big?.39:.23);
        v('noise',3400,80,big?1.65:.52,big?.46:.27);
        v('noise',680,85,big?1.9:.43,.27,.035,.025);
        if (big) {
          v('triangle',95,40,.84,.16,.16);
          v('noise',1550,128,.75,.22,.22,.03,-.55);
          v('noise',1700,145,.8,.2,.31,.03,.55);
        }
        if (name==='victory') [294,440,587,880].forEach((f,i)=>v('sine',f,f,.65,.1,.3+i*.11,.025));
        break;
      }
      case 'shield':
        [790,1185,1580].forEach((f,i)=>v('sine',f,f*.72,.34,.08,i*.018));
        break;
      case 'damage':
        v('noise',1400,105,.34,.32);
        v('triangle',320,62,.42,.21);
        v('sine',184,92,.26,.15,.11);
        break;
      case 'powerup':
      case 'arrival':
      case 'defeat': {
        const phrase = name==='arrival' ? notes : name==='powerup' ? [660,988,1320] : [330,294,247,165];
        const step = name==='defeat'?.19:name==='arrival'?.115:.062;
        phrase.forEach((f,i)=>{
          v('sine',f,f,.5,.108,i*step,.012);
          v('triangle',f*2,f*2,.24,.027,i*step);
        });
        break;
      }
      case 'warp':
        v('noise',150,2900,2.55,.21,0,1.23);
        v('sine',65,392,1.6,.095,0,.92,-.45);
        v('sine',392,65,1.28,.1,1.22,.08,.45);
        break;
      case 'boss':
        for (const delay of [0,.52]) {
          v('sawtooth',110,55,.64,.07,delay,.07);
          v('triangle',165,82,.72,.16,delay,.07);
        }
        break;
    }
  }

  stopScore() {
    this.request=null;
    if(!this.track)return;
    const {source,bus}=this.track, now=this.ctx.currentTime;
    bus.gain.setTargetAtTime(0,now,.14);
    source.stop(now+.8);
    this.track=null;
  }

  async startScore() {
    const request=this.request={};
    const name=['score','veil','forge','veil','boss','score','forge','veil','forge','boss'][this.index];
    const buffer=await this.decode(name);
    if(!buffer || this.request!==request)return;
    const source=this.ctx.createBufferSource(), bus=this.bus(this.music,0);
    source.buffer=buffer;
    source.loop=true;
    source.connect(bus);
    source.start();
    this.track={source,bus};
    bus.gain.setTargetAtTime(.54,this.ctx.currentTime,.25);
  }

  sector(index) {
    this.stopScore();
    this.index = index;
    this.step = 0;
    this.next = this.ctx.currentTime+.12;
  }

  // Schedule eighth notes slightly ahead of rendering. Skip missed time on resume.
  tick(intensity=0) {
    if (this.silent || this.musicOff || this.index == null) return;
    if(!this.request)this.startScore();
    if(this.track)return;
    const now = this.ctx.currentTime;
    if (this.next<now) this.next=now+.01;
    const track = StarAudio.tracks[this.index];
    const beat = 30/track.bpm;
    while (this.next < now+.12) {
      const t = this.next;
      const i = this.step%8;
      const bar = Math.floor(this.step/8);
      const root = track.root*2**(track.bass[bar%4]/12);
      const note = track.melody[i+(bar%2)*8];
      if(this.bank){
        const play=(slot,level,rate=1,pan=0,span=.5,offset=0)=>
          this.sample(this.music,slot,t+offset,level,rate,pan,span);
        const peak=intensity>.76, boss=this.index%5===4;
        if(i===0){
          // Use a minor third and fifth above the moving bass.
          for(const [ratio,pan] of [[1,-.34],[1.189,.32],[1.498,.07]])
            play(12,.065,root*ratio/55,pan,beat*8);
        }
        if(i===0||i===4||((boss||peak)&&i%2===0))play(8,.28);
        if(i===2||i===6)play(9,.17,1,.08);
        if(i%2)play(10,.072,1.03,i%4===1?-.35:.35,.2);
        if(peak || (bar%4===3 && i>=6))play(10,.042,1.22,-.25,.13,beat*.5);
        if(track.rhythm.includes(i))play(11,.19,root/110,0,beat*1.85);
        if(note!==null){
          const f=track.root*4*2**(note/12);
          play(13,.092,f/440,i%3*.27-.27,beat*3);
          if(intensity>.43 && i%2===0)play(13,.035,f/220,.4,beat*2,beat*.75);
        }
      } else {
        if(bar%8>=4 && i%4===0){
          this.voice(this.music,t,'sine',root*3,root*3,beat*4,.049,.4,.1,true);
        }
        if (i===0 || i===4 || (this.index%5===4 && i%2===0))
          this.voice(this.music,t,'sine',135,41,.26,.19);
        if (i===2 || i===6) this.voice(this.music,t,'noise',2100,540,.16,.083);
        if (i%2) this.voice(this.music,t,'noise',7100,4900,.066,.056,.2);
        if (track.rhythm.includes(i))
          this.voice(this.music,t,'triangle',root,root,beat*1.7,.12);
        if (note!==null) {
          const f=track.root*4*2**(note/12);
          this.voice(this.music,t,'sine',f,f,beat*2.4,.084,i%3*.32-.32,.018,true);
          this.voice(this.music,t,'triangle',f*2,f*2,beat,.023,0,.008);
        }
      }
      this.next+=beat;
      this.step++;
    }
  }

  static tracks = [
    {bpm:106, root:73.42, bass:[0,-4,3,-2], rhythm:[0,3,4,6], melody:[0,null,7,12,null,10,7,null,3,null,7,null,5,3,null,7]},
    {bpm:118, root:82.41, bass:[0,3,-2,-5], rhythm:[0,2,5], melody:[12,19,null,15,14,null,10,null,7,null,14,15,null,12,null,7]},
    {bpm:124, root:55, bass:[0,0,3,-2], rhythm:[0,1,3,5,6], melody:[0,null,0,null,7,6,null,3,0,null,12,null,10,null,7,6]},
    {bpm:132, root:65.41, bass:[0,-2,-5,3], rhythm:[0,3,5,7], melody:[null,7,10,null,12,null,15,14,null,10,7,5,null,7,null,3]},
    {bpm:148, root:61.74, bass:[0,1,0,-2], rhythm:[0,1,2,4,5,6], melody:[0,12,0,12,1,null,7,6,0,12,3,12,1,0,null,6]},
    {bpm:112,root:87.31,bass:[0,-5,-2,3],rhythm:[0,3,6],melody:[12,7,null,15,19,null,17,15,12,null,10,7,null,14,15,19]},
    {bpm:128,root:65.41,bass:[0,0,-2,1],rhythm:[0,2,3,6],melody:[0,3,null,7,6,3,1,null,12,7,3,null,0,7,6,null]},
    {bpm:114,root:69.3,bass:[0,-5,-2,1],rhythm:[0,3,5],melody:[null,7,null,12,13,null,7,null,15,null,10,null,7,6,null,1]},
    {bpm:139,root:58.27,bass:[0,3,1,-2],rhythm:[0,1,3,4,6],melody:[0,7,0,12,1,8,1,13,3,10,3,15,1,null,6,7]},
    {bpm:156,root:73.42,bass:[0,-1,3,-5],rhythm:[0,1,2,3,4,6],melody:[12,0,7,0,13,1,8,1,15,3,10,3,7,6,1,0]}
  ];
}

StarAudio.arsenal={
  shoot:[0,.27,.29],scatter:[1,.39,.54],laser:[2,.34,.46],missile:[3,.45,.82],
  collapse:[4,.72,3.95],warp:[6,.48,2.55]
};
