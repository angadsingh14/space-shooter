// All voices share one clock and a single reusable noise buffer.
class StarAudio {
  constructor(ctx) {
    this.ctx = ctx;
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

  bus(output, volume) {
    const node = this.ctx.createGain();
    node.gain.value = volume;
    node.connect(output);
    return node;
  }

  mix(muted, musicOff, paused) {
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(muted || paused ? 0 : .85, now, .012);
    this.music.gain.setTargetAtTime(musicOff ? 0 : .55, now, .03);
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

  effect(name, pan=0, notes=[]) {
    if (this.silent) return;
    const now = this.ctx.currentTime;
    const gap = {hit:.052, explode:.075, enemyShoot:.09, shoot:.05, powerup:.08}[name];
    if (gap && now-this.last.get(name)<gap) return;
    this.last.set(name,now);
    const v = (type,a,b,len,vol,delay=0,attack=.004,position=pan) =>
      this.voice(this.fx,now+delay,type,a,b,len,vol,position,attack);
    const pitch = .96+Math.random()*.08;
    switch(name) {
      case 'shoot':
        v('triangle',920*pitch,155,.115,.095);
        v('sine',260,87,.09,.105);
        v('noise',3800,1000,.045,.075);
        break;
      case 'scatter':
        for (const side of [-1,1]) v('noise',4100,380,.21,.18,.008*(side+1),.003,side*.48);
        v('triangle',390*pitch,75,.18,.18);
        break;
      case 'laser':
        v('sine',480,1960,.085,.12);
        v('triangle',1430,410,.26,.095,.04);
        v('sine',1440,418,.24,.05,.054);
        break;
      case 'missile':
        v('sine',210,54,.18,.22);
        v('noise',260,3200,.47,.22,.015,.06);
        v('triangle',130,510,.38,.075,.02,.055);
        break;
      case 'enemyShoot':
        v('triangle',430*pitch,185,.16,.075);
        v('sine',640,240,.12,.04,.018);
        break;
      case 'hit':
        v('noise',2900,480,.074,.125);
        v('triangle',750*pitch,160,.06,.075);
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

  sector(index) {
    this.index = index;
    this.step = 0;
    this.next = this.ctx.currentTime+.12;
  }

  // Schedule eighth notes slightly ahead of rendering. Skip missed time on resume.
  tick() {
    if (this.silent || this.musicOff || this.index == null) return;
    const now = this.ctx.currentTime;
    if (this.next<now) this.next=now+.01;
    const track = StarAudio.tracks[this.index];
    const beat = 30/track.bpm;
    while (this.next < now+.12) {
      const t = this.next;
      const i = this.step%8;
      const bar = Math.floor(this.step/8);
      const root = track.root*2**(track.bass[bar%4]/12);
      const note = track.melody[(i+(bar%2)*8)];
      if (i===0 || i===4 || (this.index===4 && i%2===0))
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
      this.next+=beat;
      this.step++;
    }
  }

  static tracks = [
    {bpm:106, root:73.42, bass:[0,-4,3,-2], rhythm:[0,3,4,6], melody:[0,null,7,12,null,10,7,null,3,null,7,null,5,3,null,7]},
    {bpm:118, root:82.41, bass:[0,3,-2,-5], rhythm:[0,2,5], melody:[12,19,null,15,14,null,10,null,7,null,14,15,null,12,null,7]},
    {bpm:124, root:55, bass:[0,0,3,-2], rhythm:[0,1,3,5,6], melody:[0,null,0,null,7,6,null,3,0,null,12,null,10,null,7,6]},
    {bpm:132, root:65.41, bass:[0,-2,-5,3], rhythm:[0,3,5,7], melody:[null,7,10,null,12,null,15,14,null,10,7,5,null,7,null,3]},
    {bpm:148, root:61.74, bass:[0,1,0,-2], rhythm:[0,1,2,4,5,6], melody:[0,12,0,12,1,null,7,6,0,12,3,12,1,0,null,6]}
  ];
}
