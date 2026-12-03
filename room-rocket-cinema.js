(() => {
  'use strict';

  // Fictional festival firework. No audio, network requests, controls or room state.
  // Call play(1|2|3) and await its visual completion before dequeuing.
  const TAU = 2 * Math.PI;
  const clamp = (n, max = 1) => Math.min(max, Math.max(0, n));
  const mix = (a, b, amt) => a + (b - a) * amt;
  const ramp = (lo, hi, a) => clamp((a - lo) / (hi - lo));
  const smooth = (n) => { n = clamp(n); return n * n * (3 - 2 * n); };
  const rgb = (c, a) => 'rgba(' + c + ',' + clamp(a).toFixed(3) + ')';
  const white = '255,252,235';
  const levels = {
    1: { key: 'bronze', ascent: 1.52, duration: 4.5, main:'255,175,70', light:'255,243,174', accent:'255,100,90',
      bursts:[{dt:0,x:0,y:0,n:86,s:.88,shape:'petal'}, {dt:.16,x:0,y:0,n:34,s:.45,shape:'comet',color:'light'}] },
    2: { key: 'silver', ascent: 1.7, duration: 5.05, main:'101,205,255', light:'195,255,254', accent:'201,116,255',
      bursts:[{dt:0,x:0,y:0,n:74,s:1,shape:'ring'}, {dt:.12,x:0,y:0,n:62,s:.83,shape:'star',color:'accent'},
        {dt:.46,x:-.048,y:.035,n:32,s:.5,shape:'comet',color:'light'}] },
    3: { key: 'gold', ascent: 1.82, duration: 5.85, main:'255,192,78', light:'255,242,173', accent:'232,111,255',
      bursts:[{dt:0,x:0,y:0,n:94,s:1.17,shape:'willow'},
        {dt:.24,x:0,y:0,n:66,s:.91,shape:'ring',color:'accent'},
        {dt:.47,x:-.25,y:.10,n:45,s:.58,shape:'petal',color:'main'}, {dt:.66,x:.25,y:.045,n:49,s:.66,shape:'petal',color:'main'},
        {dt:.96,x:0,y:-.17,n:38,s:.55,shape:'star',color:'light'}] },
  };

  function random(seed) {
    return () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
  }

  function numberTier(tier) {
    if (tier === 3 || tier === '3' || tier === 'gold' || tier === 'altin') return 3;
    if (tier === 2 || tier === '2' || tier === 'silver' || tier === 'gumus') return 2;
    return 1;
  }

  const STARS = (() => {
    const rnd = random(327160);
    return Array.from({length:114}, () => [rnd(), rnd(), rnd(), rnd(), rnd()]);
  })();

  function haze(ctx, x, y, r, color, amount, mid = .27) {
    if (r <= 0 || amount < .004) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgb(color, amount));
    g.addColorStop(.29, rgb(color, amount * mid));
    g.addColorStop(1, rgb(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x-r, y-r, r*2, r*2);
  }

  function point(ctx, x, y, r, color, amount) {
    if (r <= 0 || amount < .018) return;
    ctx.fillStyle = rgb(color, amount);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  function glint(ctx, x, y, r, color, amount) {
    if (r <= 0 || amount < .04) return;
    ctx.fillStyle = rgb(color, amount);
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * .12, y - r * .13);
    ctx.lineTo(x + r * .64, y);
    ctx.lineTo(x + r * .13, y + r * .14);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r * .13, y + r * .14);
    ctx.lineTo(x - r * .64, y);
    ctx.lineTo(x - r * .12, y - r * .13);
    ctx.closePath();
    ctx.fill();
  }

  function build(level) {
    const rnd = random(190340 + level.duration * 1000);
    return level.bursts.map((b, bi) => ({
      ...b, sparks: Array.from({ length:b.n }, (_, i) => {
        const theta = i / b.n * TAU + bi * .825 + (rnd() - .5) * (b.shape === 'ring' ? .052 : .097);
        const petal = .83 + .18 * Math.cos(theta * 5 - .4);
        const star = Math.pow(.5 + .5 * Math.cos(theta * 5 + .7), 1.15);
        const radial = b.shape === 'ring' ? .94 + rnd() * .12 :
          b.shape === 'star' ? .57 + .55 * star + rnd() * .1 :
          b.shape === 'petal' ? (.5 + rnd() * .54) * petal :
          b.shape === 'willow' ? .76 + rnd() * .58 : .32 + rnd() * .8;
        const color = b.color ? level[b.color] : rnd() > .7 ? level.accent : rnd() > .57 ? level.light : level.main;
        const speed = radial * b.s;
        return {
          vX: Math.cos(theta) * speed, vY: Math.sin(theta) * speed,
          damp: 1.4 + rnd() * .74, gravity: b.shape === 'willow' ? .11 + rnd() * .072 : .064 + rnd() * .078,
          phase:rnd() * TAU, life:(b.shape === 'willow' ? 2.55 : 1.7) + rnd() * .88, color,
          size:.65 + rnd() * 1.32, dash:rnd() > .76,
        };
      }),
    }));
  }

  function trajectory(w, h, t) {
    t = clamp(t);
    // Accelerate out of the room, then ease just before apogee.
    const flight = Math.pow(t, 1.29) * (1.09 - .09 * t);
    const arc = Math.sin(t * Math.PI * .91);
    return {
      x: w * (.453 + .047 * flight - .064 * arc),
      y: h * (1.165 - .797 * flight),
    };
  }

  function sky(ctx, w, h, unit, t, opacity, level, burstFrame = false) {
    const field = ctx.createLinearGradient(0, 0, 0, h);
    field.addColorStop(0, rgb('4,7,22', opacity * .92));
    field.addColorStop(.47, rgb('9,9,27', opacity * .82));
    field.addColorStop(1, rgb('13,10,25', opacity * .58));
    ctx.fillStyle = field;
    ctx.fillRect(0, 0, w, h);
    haze(ctx, w * .5, h * .375, unit * .79, level.accent, opacity * .25, .58);
    haze(ctx, w * .55, h * .86, unit * .65, level.main, opacity * .14, .56);
    for (const [xr, yr, phase, peak, scl] of STARS) {
      // Dim fixed stars beyond the central firework; subtle glimmers are not flashes.
      const a = (.24 + .21 * Math.sin(1.8 * t + phase * TAU)) * peak * opacity;
      point(ctx, xr * w, yr * h, .3 + scl * (burstFrame ? .7 : .94), '215,225,255', a);
    }
  }

  function trail(ctx, w, h, unit, p, f, level) {
    for (let n = 40; n >= 0; n--) {
      const decay = n / 40;
      const history = f - decay * .51;
      if (history <= 0) continue;
      const loc = trajectory(w, h, history);
      const sw = Math.sin(history * 25 + decay * 4) * unit * decay * .057;
      const r = unit * (.028 + decay * .034);
      haze(ctx, loc.x + sw, loc.y, r, level.main, (.11 - decay * .096) * p);
    }
    ctx.lineCap = 'round';
    for (const [width, color, strength] of [[10,level.main,.16],[4,level.light,.27],[1.2,white,.70]]) {
      for (let n = 20; n > 0; n--) {
        const d = (n - 1) / 20, aj = f - d * .23, bj = f - n * .23 / 20;
        if (bj < 0) continue;
        const a = trajectory(w,h,aj), b = trajectory(w,h,bj);
        ctx.lineWidth = Math.max(.22, width * unit / 440 * (1-d*.85));
        ctx.strokeStyle = rgb(color, p * strength * Math.pow(1-d,.73));
        ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y);ctx.stroke();
      }
    }
    for (let i = 0; i < 66; i++) {
      const age = ((f * 2.2 + i * .12974) % 1) * .67;
      const past = f - age;
      if (past < 0) continue;
      const loc = trajectory(w,h,past), drift = Math.sin(i * 72.7) * age * unit * .27;
      const brightness = p * (.55 + .4 * Math.sin(i * 82.2)) * Math.pow(1-age/.67,1.5);
      const x = loc.x + drift;
      const y = loc.y + (Math.cos(i * 17.1) * age * .18 + age * age * .18) * unit;
      point(ctx,x,y,unit * (.0012 + (i % 7) * .00041),i % 4 ? level.main : white,brightness);
      if (i % 13 === 0) glint(ctx,x,y,unit * .011,level.light,brightness * .50);
    }
  }

  function fireworkBody(ctx, x, y, unit, bend, f, level) {
    const scale = clamp(unit / 378,1.93);
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(bend);
    ctx.scale(scale,scale);
    haze(ctx,0,20,44,level.main,.63);
    haze(ctx,0,7,28,level.light,.24);
    // Exhaust and copper-paper end cap of the decorative firework.
    const flame = ctx.createLinearGradient(0,12,0,49);
    flame.addColorStop(0, '#fff7c3');
    flame.addColorStop(.42, rgb(level.light,.95));
    flame.addColorStop(.72, rgb(level.main,.64));
    flame.addColorStop(1, rgb(level.main,0));
    ctx.fillStyle = flame;
    ctx.beginPath();
    ctx.moveTo(-5,10);ctx.quadraticCurveTo(-8,19,-2,33);ctx.quadraticCurveTo(-4,37,0,48+6*Math.sin(f*111));
    ctx.quadraticCurveTo(7,30,5,17);ctx.lineTo(4,10);ctx.closePath();ctx.fill();
    const shell = ctx.createLinearGradient(-8,0,10,0);
    shell.addColorStop(0,rgb(level.accent,.96)); shell.addColorStop(.30,rgb(level.light,.97));
    shell.addColorStop(.54,'#ffefc1');shell.addColorStop(.8,rgb(level.main,.99));shell.addColorStop(1,'#3c2451');
    ctx.fillStyle=shell;
    ctx.beginPath();ctx.moveTo(0,-22);ctx.bezierCurveTo(-4,-18,-8,-11,-8,-4);
    ctx.lineTo(-7,10);ctx.quadraticCurveTo(0,14,7,10);ctx.lineTo(8,-4);
    ctx.bezierCurveTo(8,-11,4,-18,0,-22);ctx.fill();
    ctx.fillStyle='#28162d';
    ctx.beginPath();ctx.moveTo(-7,-6);ctx.quadraticCurveTo(0,-9,8,-6);
    ctx.lineTo(8,-3);ctx.quadraticCurveTo(0,-5,-7,-3);ctx.fill();
    ctx.fillStyle='#724f53';ctx.fillRect(-6,8,12,3);
    glint(ctx,-3,-13,5,white,.65);
    ctx.restore();
  }

  function sparkAt(p, life, scale) {
    const f = (1 - Math.exp(-p.damp * life)) / p.damp;
    return [p.vX * f * scale,(p.vY * f + p.gravity * life * life) * scale];
  }

  function explosion(ctx, level, bursts, origin, unit, elapsed, staticFrame) {
    for (const b of bursts) {
      const age = elapsed - b.dt;
      if (age < 0 || age > 3) continue;
      const x = origin.x + b.x * unit, y = origin.y + b.y * unit;
      const color = b.color ? level[b.color] : level.main;
      haze(ctx,x,y,unit*(.16 + Math.min(age,.76)*.24),color,.33 * Math.exp(-age*1.7));
      haze(ctx,x,y,unit*(.053 + Math.min(age,.55)*.11),level.light,.58 * Math.exp(-age*5.2));
      // Pressure-glow rings remain localized and translucent.
      if (age < .7) {
        const q = age / .7;
        ctx.strokeStyle = rgb(color,.26 * (1 - q) * (1 - q));
        ctx.lineWidth = Math.max(.55,unit * .003 * (1-q));
        ctx.beginPath();
        ctx.arc(x,y,unit * (.024 + q * .28 * b.s),0,TAU);ctx.stroke();
      }
      for (const p of b.sparks) {
        if (age > p.life) continue;
        const frac = age / p.life, phase = age * 23 + p.phase;
        const glow = (1 - Math.pow(frac,2.2)) * (.69 + .30 * Math.sin(phase));
        const [dx,dy] = sparkAt(p,age,unit*.74);
        const px = x + dx, py = y + dy;
        const radius = p.size * mix(.82,1.13,unit / 500) * (1 - frac * .48);
        const lag = b.shape === 'willow' ? .39 : .26;
        if (age > .023) {
          // Curved, fading five-point streak: persisting light from realistic spark physics.
          for (let k=4;k>=1;k--) {
            const a = Math.max(0,age - (k-1)*lag/4), l = Math.max(0,age - k*lag/4);
            if (a <= l) continue;
            const [ax,ay]=sparkAt(p,a,unit*.74);const [lx,ly]=sparkAt(p,l,unit*.74);
            ctx.strokeStyle=rgb(p.color,glow*(.38-k*.063));
            ctx.lineWidth=radius*(2.17-k*.35);
            ctx.beginPath();ctx.moveTo(x+lx,y+ly);ctx.lineTo(x+ax,y+ay);ctx.stroke();
          }
        }
        point(ctx,px,py,radius*(p.dash ? 3.05 : 2.3),p.color,glow*(p.dash ? .20 : .058));
        if (p.dash) {
          if (!staticFrame && frac>.27 && Math.sin(phase*1.2)>.85) glint(ctx,px,py,radius*3.2,white,glow*.46);
        }
        point(ctx,px,py,radius,p.color,glow*.91);
        point(ctx,px,py,radius*.43,white,glow*.75);
      }
    }
  }

  function render(ctx,w,h,t,level,bursts,reduced) {
    const unit = Math.min(w,h);
    const faded = 1 - smooth(ramp(level.duration - 1.15,level.duration,t));
    const dim = reduced ? .63 : smooth(ramp(0,.56,t)) * faded * .67;
    const origin = trajectory(w,h,1);
    ctx.clearRect(0,0,w,h);
    sky(ctx,w,h,unit,t,dim,level,reduced || t >= level.ascent);
    if (!reduced && t < level.ascent) {
      const f = t / level.ascent, p = 1 - ramp(.974,1,f);
      const pos = trajectory(w,h,f);
      const ahead = trajectory(w,h,f + .014);
      const bend = Math.atan2(ahead.x - pos.x, pos.y - ahead.y);
      trail(ctx,w,h,unit,p,f,level);
      fireworkBody(ctx,pos.x,pos.y,unit,bend,f,level);
    } else {
      ctx.save();
      ctx.globalAlpha = reduced ? 1 : faded;
      explosion(ctx,level,bursts,origin,unit,reduced ? 1.03 : t - level.ascent,reduced);
      ctx.restore();
    }
  }

  let active = null;
  function cancel() { if (active) active.finish(); }

  function play(tier = 1) {
    cancel();
    if (!document.body || document.hidden) return Promise.resolve();
    const level = levels[numberTier(tier)];
    const canvas = document.createElement('canvas');
    if (typeof canvas.getContext !== 'function') return Promise.resolve();
    const ctx = canvas.getContext('2d',{alpha:true});
    if (!ctx) return Promise.resolve();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    canvas.className = 'partygo-room-rocket-cinema';
    canvas.dataset.rocketTier = level.key;
    canvas.setAttribute('aria-hidden','true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:8000;display:block;';
    document.body.append(canvas);
    const bursts = build(level);
    return new Promise((resolve) => {
      let frame = 0, expiry = 0, firstFrame = null, finished = false;
      function finish() {
        if (finished) return;
        finished = true;
        if (active?.finish === finish) active = null;
        window.cancelAnimationFrame(frame);
        window.clearTimeout(expiry);
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('pagehide', finish);
        window.removeEventListener('resize', onStaticResize);
        canvas.remove();
        resolve();
      }
      function onHide() { if (document.hidden) finish(); }
      function paint(elapsed) {
        const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
        if (!w || !h) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2200000 / (w*h)));
        const px = Math.max(1,Math.round(w * dpr)), py = Math.max(1,Math.round(h * dpr));
        if (canvas.width !== px || canvas.height !== py) { canvas.width = px; canvas.height = py; }
        ctx.setTransform(px/w,0,0,py/h,0,0);
        render(ctx,w,h,elapsed,level,bursts,reduced);
      }
      function onStaticResize() { if (!finished) paint(0); }
      function step(now) {
        if (firstFrame === null) firstFrame = now;
        const elapsed = (now - firstFrame) / 1000;
        if (!canvas.isConnected || elapsed >= level.duration) { finish(); return; }
        paint(elapsed);
        frame = window.requestAnimationFrame(step);
      }
      active = { finish };
      expiry = window.setTimeout(finish,reduced ? 1300 : (level.duration+1)*1000);
      document.addEventListener('visibilitychange',onHide);
      window.addEventListener('pagehide',finish);
      if (reduced) {
        window.addEventListener('resize',onStaticResize);
        onStaticResize();
      } else {
        frame = window.requestAnimationFrame(step);
      }
    });
  }

  window.partygoRocketCinema = { play, cancel };
})();
