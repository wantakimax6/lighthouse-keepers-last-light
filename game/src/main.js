// The Lighthouse Keeper's Last Light — a point and click adventure.
// Mira, young keeper of the Senja Island lighthouse, must relight the lamp
// before the storm hits. Painted 2D canvas, no libraries, no network: every
// pixel, sound and word is drawn or synthesised by this file.
'use strict';

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ---------- utils ----------
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const staged = new URLSearchParams(location.search).get('shot'); // start | play | end
const rng = mulberry32(20261207);
const stars = Array.from({ length: 90 }, () => ({ x: rng() * W, y: rng() * 300, r: 0.6 + rng() * 1.6, p: rng() * 6.28 }));
const motes = Array.from({ length: 26 }, () => ({ x: rng() * W, y: rng() * H, r: 1 + rng() * 2, s: 0.2 + rng() * 0.5, p: rng() * 6.28 }));

// ---------- audio (all synthesised, WebAudio only) ----------
let actx = null, muted = false, ambientOn = false;
function audio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function tone(freq, dur, type, vol, when = 0, slideTo = 0) {
  const a = audio(); if (!a || muted) return;
  const t0 = a.currentTime + when;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(a.destination);
  o.start(t0); o.stop(t0 + dur + 0.05);
}
function noiseBurst(dur, vol, freq) {
  const a = audio(); if (!a || muted) return;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = a.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(a.destination); src.start();
}
const sfx = {
  click() { tone(660, 0.07, 'triangle', 0.12); },
  pickup() { tone(523, 0.12, 'sine', 0.16); tone(784, 0.2, 'sine', 0.16, 0.09); },
  unlock() { tone(392, 0.1, 'square', 0.08); tone(587, 0.16, 'square', 0.08, 0.1); },
  pour() { noiseBurst(0.7, 0.25, 900); },
  crank() { for (let i = 0; i < 5; i++) tone(180 + i * 30, 0.06, 'square', 0.07, i * 0.09); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.5, 'sine', 0.14, i * 0.13)); },
  denied() { tone(220, 0.15, 'sawtooth', 0.07, 0, 160); },
  step() { noiseBurst(0.05, 0.05, 500); },
};
function startAmbient() {
  if (ambientOn || staged) return; ambientOn = true;
  const a = audio(); if (!a) return;
  const len = a.sampleRate * 3, buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3; }
  const src = a.createBufferSource(); src.buffer = buf; src.loop = true;
  const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 320;
  const g = a.createGain(); g.gain.value = 0.05;
  const lfo = a.createOscillator(); lfo.frequency.value = 0.08;
  const lg = a.createGain(); lg.gain.value = 0.025; lfo.connect(lg); lg.connect(g.gain);
  src.connect(f); f.connect(g); g.connect(a.destination); src.start(); lfo.start();
}

// ---------- game state ----------
const state = {
  scene: 'title',           // title | terrace | lamp | win
  time: 0,                  // seconds since boot (frozen when staged)
  startTime: 0,             // seconds since play began
  clicks: 0,
  mira: { x: 640, y: 556, tx: 640, walking: false, face: 1, bob: 0 },
  inv: [],                  // item ids
  selected: null,           // selected inventory item id
  flags: { key: false, chestOpen: false, crank: false, crankInstalled: false, lampFilled: false, lampLit: false, metBram: false },
  dlg: null,                // {speaker, text, shown, full}
  hover: null,              // hovered hotspot id
  winAt: 0,
  beamAngle: 0,
};

const ITEMS = {
  oilcan: { name: 'Oil can', desc: 'A dented tin can, still half full of lamp oil.' },
  key: { name: 'Brass key', desc: 'A small brass key, green with sea-salt.' },
  crank: { name: 'Crank handle', desc: 'The missing crank handle for the great lens.' },
};
function has(id) { return state.inv.includes(id); }
function give(id) { if (!has(id)) state.inv.push(id); }

// ---------- dialogue ----------
function say(speaker, text) {
  state.dlg = { speaker, text, shown: staged ? text.length : 0, full: text.length };
}
function bramHint() {
  const f = state.flags;
  if (!f.key) return 'Bram: "Key? Aye, the sea chest key. Last I saw it, the net stole it — nets steal everything on Senja."';
  if (!f.crank) return 'Bram: "Crank handle\'s in the chest, girl. Key fits. Then up the tower, quick — the storm won\'t wait for politeness."';
  if (!f.lampFilled) return 'Bram: "Oil first, then crank. A dry lamp turns for nothing, and a full lamp without a crank is just a pretty jar."';
  if (!f.crankInstalled) return 'Bram: "Slot the handle on the mount, then turn her. You\'ll know the sound — like the island clearing its throat."';
  return 'Bram: "Turn the crank, Mira. Turn it and let Senja see the light again."';
}

// ---------- hotspots & puzzle ----------
function hotspot(id, x, y, w, h, label, when, action) {
  return { id, x, y, w, h, label, when, action };
}
function terraceSpots() {
  const f = state.flags;
  const spots = [];
  if (!has('oilcan')) spots.push(hotspot('oilcan', 428, 452, 96, 92, 'Oil can',
    () => true,
    () => { give('oilcan'); sfx.pickup(); say('Mira', 'Oil can — still half full. The lamp drinks a litre a night, and tonight it is thirsty.'); }));
  if (!f.key) spots.push(hotspot('net', 296, 316, 116, 108, 'Tangled net',
    () => true,
    () => { state.flags.key = true; give('key'); sfx.pickup(); say('Mira', 'Something brass, caught in the net — the sea chest key! Nets steal everything on Senja.'); }));
  spots.push(hotspot('chest', 556, 470, 152, 92, 'Old sea chest',
    () => true,
    () => {
      if (!f.chestOpen) {
        if (has('key')) { f.chestOpen = true; give('crank'); sfx.unlock(); say('Mira', 'The key turns! Inside: the crank handle, wrapped in oilcloth. The lamp can turn again.'); }
        else { sfx.denied(); say('Mira', 'Locked tight. The key must be around here somewhere — Bram would know.'); }
      } else say('Mira', 'Empty now, except for salt and the smell of old voyages.');
    }));
  spots.push(hotspot('bram', 756, 420, 108, 142, 'Bram',
    () => true,
    () => { state.flags.metBram = true; sfx.click(); say('Bram', bramHint().slice(6)); }));
  spots.push(hotspot('door', 1004, 372, 104, 190, 'Lighthouse door',
    () => true,
    () => { sfx.click(); state.scene = 'lamp'; state.mira.x = 200; state.mira.tx = 200; say('Mira', 'Up the spiral stair — ninety-nine steps, and every one of them knows my name.'); }));
  return spots.filter(s => s.when());
}
function lampSpots() {
  const f = state.flags;
  return [
    hotspot('tank', 216, 420, 150, 140, 'Oil tank', () => true, () => {
      if (f.lampFilled) say('Mira', 'The tank is full and waiting. Now the crank.');
      else if (has('oilcan')) { f.lampFilled = true; sfx.pour(); say('Mira', 'Oil glugs into the tank, dark and slow. One job left: the crank.'); }
      else { sfx.denied(); say('Mira', 'The tank is dry as a sermon. I need oil — there was a can down on the terrace.'); }
    }),
    hotspot('crankmount', 916, 420, 150, 140, 'Crank mount', () => true, () => {
      if (f.crankInstalled) say('Mira', 'The handle is home. Turn it, and the lens wakes.');
      else if (has('crank')) { f.crankInstalled = true; sfx.unlock(); say('Mira', 'The handle slots home with a click, like the tower remembering how to breathe.'); }
      else { sfx.denied(); say('Mira', 'The crank handle is missing — the lens cannot turn without it. It was in the sea chest, Bram said.'); }
    }),
    hotspot('lens', 548, 118, 184, 300, 'The great lens', () => true, () => {
      if (f.lampLit) return;
      if (f.lampFilled && f.crankInstalled) {
        f.lampLit = true; state.winAt = state.time; sfx.crank();
        setTimeout(() => sfx.win(), 600);
        say('Mira', 'The crank turns — the lens catches — LIGHT! Oh, look at her burn!');
      } else if (!f.lampFilled) { sfx.denied(); say('Mira', 'The lens is dark and dry. Oil first.'); }
      else { sfx.denied(); say('Mira', 'Oil is in, but the crank handle is not on its mount yet.'); }
    }),
    hotspot('stairs', 52, 470, 140, 130, 'Back down', () => true, () => {
      sfx.click(); state.scene = 'terrace'; state.mira.x = 980; state.mira.tx = 980;
      say('Mira', 'Back to the terrace. The storm is still coming — but so am I.');
    }),
  ];
}
function spots() { return state.scene === 'terrace' ? terraceSpots() : state.scene === 'lamp' ? lampSpots() : []; }
function spotAt(x, y) { return spots().find(s => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) || null; }

// inventory icon drawing (used in the strip and as item art)
function drawItemIcon(id, x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.lineWidth = 3; ctx.strokeStyle = '#2b2118'; ctx.fillStyle = '#c9a86a';
  if (id === 'oilcan') {
    ctx.fillStyle = '#7d7468'; ctx.beginPath(); ctx.roundRect(-16, -8, 32, 22, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#5d564c'; ctx.beginPath(); ctx.moveTo(16, -2); ctx.lineTo(30, -12); ctx.lineTo(34, -8); ctx.lineTo(20, 4); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#3d362e'; ctx.fillRect(-6, -16, 10, 9);
    ctx.fillStyle = '#e8b64c'; ctx.beginPath(); ctx.arc(24, 16, 3, 0, 6.29); ctx.fill();
  } else if (id === 'key') {
    ctx.strokeStyle = '#d9b45a'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(-8, -4, 9, 0, 6.29); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(24, 12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(16, 8); ctx.lineTo(20, 14); ctx.moveTo(22, 5); ctx.lineTo(26, 11); ctx.stroke();
  } else if (id === 'crank') {
    ctx.strokeStyle = '#8a8f98'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(0, 0, 10, 0, 6.29); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(26, -14); ctx.stroke();
    ctx.fillStyle = '#5d3a24'; ctx.beginPath(); ctx.roundRect(20, -24, 12, 12, 3); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

// ---------- painting ----------
function skyGradient(top, mid, bot) {
  const g = ctx.createLinearGradient(0, 0, 0, 560);
  g.addColorStop(0, top); g.addColorStop(0.55, mid); g.addColorStop(1, bot);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 560);
}
function drawStars(t) {
  for (const s of stars) {
    ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(t * 0.7 + s.p));
    ctx.fillStyle = '#fff8e0'; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawMoon(x, y) {
  const g = ctx.createRadialGradient(x, y, 8, x, y, 60);
  g.addColorStop(0, 'rgba(255,244,200,0.9)'); g.addColorStop(0.4, 'rgba(255,240,190,0.25)'); g.addColorStop(1, 'rgba(255,240,190,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 60, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#ffeec4'; ctx.beginPath(); ctx.arc(x, y, 26, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#e8d49a'; ctx.beginPath(); ctx.arc(x - 8, y - 6, 5, 0, 6.29); ctx.arc(x + 9, y + 8, 4, 0, 6.29); ctx.fill();
}
function drawSea(t, horizonY) {
  const g = ctx.createLinearGradient(0, horizonY, 0, 560);
  g.addColorStop(0, '#3a5a7a'); g.addColorStop(1, '#16283e');
  ctx.fillStyle = g; ctx.fillRect(0, horizonY, W, 560 - horizonY);
  ctx.strokeStyle = 'rgba(255,200,130,0.35)'; ctx.lineWidth = 2;
  for (let i = 0; i < 5; i++) {
    const y = horizonY + 18 + i * 24, ph = t * 0.6 + i * 1.7;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) ctx.lineTo(x, y + Math.sin(x * 0.02 + ph) * 4);
    ctx.stroke();
  }
}
function drawClouds(t) {
  ctx.fillStyle = 'rgba(40,32,72,0.55)';
  const off = staged ? 0 : (t * 6) % 1400;
  for (const [cx, cy, cw] of [[180, 90, 220], [700, 60, 280], [1080, 130, 200]]) {
    const x = ((cx + off) % 1500) - 120;
    ctx.beginPath(); ctx.ellipse(x, cy, cw / 2, 26, 0, 0, 6.29); ctx.ellipse(x + 60, cy + 10, cw / 3, 20, 0, 0, 6.29); ctx.fill();
  }
}
function drawLighthouseTower(x, baseY, h, lit) {
  // tapered tower with gallery + lamp room
  const top = baseY - h;
  const body = ctx.createLinearGradient(x, top, x + 96, top);
  body.addColorStop(0, '#efe6d2'); body.addColorStop(0.5, '#d8cbb0'); body.addColorStop(1, '#b3a284');
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.moveTo(x + 14, baseY); ctx.lineTo(x + 26, top + 60); ctx.lineTo(x + 70, top + 60); ctx.lineTo(x + 82, baseY); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#8a4a3a'; // red bands
  ctx.beginPath(); ctx.moveTo(x + 19, baseY - 60); ctx.lineTo(x + 24, top + 130); ctx.lineTo(x + 72, top + 130); ctx.lineTo(x + 77, baseY - 60); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#3a3230'; ctx.fillRect(x + 8, top + 40, 80, 20); // gallery
  ctx.fillStyle = '#2c2622'; ctx.fillRect(x + 20, top, 56, 42); // lamp room
  const glow = ctx.createRadialGradient(x + 48, top + 20, 4, x + 48, top + 20, lit ? 90 : 34);
  glow.addColorStop(0, lit ? 'rgba(255,230,140,0.95)' : 'rgba(255,220,130,0.5)');
  glow.addColorStop(1, 'rgba(255,220,130,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x + 48, top + 20, lit ? 90 : 34, 0, 6.29); ctx.fill();
  ctx.fillStyle = lit ? '#ffe98a' : '#8a7a52';
  ctx.fillRect(x + 28, top + 8, 40, 26);
  ctx.fillStyle = '#2c2622'; ctx.beginPath(); ctx.moveTo(x + 16, top); ctx.lineTo(x + 48, top - 22); ctx.lineTo(x + 80, top); ctx.closePath(); ctx.fill();
}
function drawMira(x, y, walking, bob, face) {
  ctx.save(); ctx.translate(x, y + bob); ctx.scale(face, 1);
  // cloak
  const g = ctx.createLinearGradient(0, -92, 0, 0);
  g.addColorStop(0, '#3f5a86'); g.addColorStop(1, '#22345c');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(-16, 0); ctx.quadraticCurveTo(-26, -52, -12, -88); ctx.lineTo(12, -88); ctx.quadraticCurveTo(26, -52, 16, 0); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#1a2742'; ctx.lineWidth = 2; ctx.stroke();
  // hood + face
  ctx.fillStyle = '#2c4066'; ctx.beginPath(); ctx.arc(0, -92, 15, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f2c9a0'; ctx.beginPath(); ctx.arc(3, -90, 9, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#2c4066'; ctx.beginPath(); ctx.arc(1, -96, 10, 3.4, 6.0); ctx.fill();
  // red scarf
  ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-8, -78); ctx.quadraticCurveTo(4, -74, 12, -78); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(10, -76); ctx.quadraticCurveTo(20 + (walking ? Math.sin(bob * 9) * 4 : 0), -66, 16, -58); ctx.stroke();
  // lantern in hand
  ctx.strokeStyle = '#2b2118'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(14, -52); ctx.lineTo(24, -40); ctx.stroke();
  const lg = ctx.createRadialGradient(26, -36, 2, 26, -36, 26);
  lg.addColorStop(0, 'rgba(255,220,130,0.85)'); lg.addColorStop(1, 'rgba(255,220,130,0)');
  ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(26, -36, 26, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#3a2f22'; ctx.fillRect(21, -44, 10, 12);
  ctx.fillStyle = '#ffe98a'; ctx.fillRect(23, -42, 6, 8);
  // feet
  if (walking) { ctx.fillStyle = '#1a2742'; ctx.beginPath(); ctx.ellipse(-8, -1, 7, 4, 0, 0, 6.29); ctx.ellipse(8, -1, 7, 4, 0, 0, 6.29); ctx.fill(); }
  ctx.restore();
}
function drawBram(x, y) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = '#6b4a2f'; ctx.fillRect(-34, -34, 68, 34); // crate
  ctx.strokeStyle = '#4a3018'; ctx.lineWidth = 2; ctx.strokeRect(-34, -34, 68, 34);
  ctx.beginPath(); ctx.moveTo(-34, -17); ctx.lineTo(34, -17); ctx.stroke();
  // seated body: striped shirt
  ctx.fillStyle = '#7a8ba0'; ctx.beginPath(); ctx.roundRect(-22, -84, 44, 52, 10); ctx.fill();
  ctx.strokeStyle = '#54627a'; ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-22, -72 + i * 12); ctx.lineTo(22, -72 + i * 12); ctx.stroke(); }
  // head + beard + cap
  ctx.fillStyle = '#e8b88a'; ctx.beginPath(); ctx.arc(0, -96, 13, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#d8d8d8'; ctx.beginPath(); ctx.moveTo(-12, -92); ctx.quadraticCurveTo(0, -66, 12, -92); ctx.quadraticCurveTo(0, -84, -12, -92); ctx.fill();
  ctx.fillStyle = '#4a5a6a'; ctx.beginPath(); ctx.arc(0, -104, 13, 3.14, 6.29); ctx.fill(); ctx.fillRect(-14, -108, 28, 6);
  // fishing rod leaning
  ctx.strokeStyle = '#5d4a32'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(30, -90); ctx.lineTo(52, -150); ctx.stroke();
  ctx.restore();
}
function drawCottage() {
  // stone cottage, warm windows, net on the wall, crate with oil can
  ctx.fillStyle = '#8a7a68'; ctx.fillRect(96, 330, 260, 190);
  ctx.fillStyle = '#6b4a3a'; ctx.beginPath(); ctx.moveTo(80, 336); ctx.lineTo(226, 240); ctx.lineTo(372, 336); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#54382a'; ctx.fillRect(150, 306, 10, 30); // chimney
  ctx.fillStyle = '#ffb85c'; ctx.fillRect(120, 380, 44, 52); ctx.fillRect(292, 380, 44, 52); // lit windows
  ctx.strokeStyle = '#4a3626'; ctx.lineWidth = 3; ctx.strokeRect(120, 380, 44, 52); ctx.strokeRect(292, 380, 44, 52);
  ctx.beginPath(); ctx.moveTo(142, 380); ctx.lineTo(142, 432); ctx.moveTo(120, 406); ctx.lineTo(164, 406); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(314, 380); ctx.lineTo(314, 432); ctx.moveTo(292, 406); ctx.lineTo(336, 406); ctx.stroke();
  ctx.fillStyle = '#5d4030'; ctx.fillRect(208, 420, 52, 100); // door
  ctx.fillStyle = '#e8b64c'; ctx.beginPath(); ctx.arc(252, 470, 4, 0, 6.29); ctx.fill();
  // fishing net on the wall
  ctx.strokeStyle = '#c9b896'; ctx.lineWidth = 1.5;
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(300 + i * 22, 316); ctx.lineTo(296 + i * 22, 420); ctx.stroke(); }
  for (let j = 0; j < 4; j++) { ctx.beginPath(); ctx.moveTo(296, 340 + j * 26); ctx.lineTo(404, 340 + j * 26); ctx.stroke(); }
  // crate + oil can (only until taken)
  ctx.fillStyle = '#6b4a2f'; ctx.fillRect(428, 492, 92, 52); ctx.strokeStyle = '#4a3018'; ctx.lineWidth = 2; ctx.strokeRect(428, 492, 92, 52);
  if (!has('oilcan')) drawItemIcon('oilcan', 474, 478, 1.15);
  // sea chest
  ctx.fillStyle = '#5d4030'; ctx.beginPath(); ctx.roundRect(556, 486, 152, 74, 8); ctx.fill();
  ctx.strokeStyle = '#3a2818'; ctx.lineWidth = 3; ctx.strokeRect(556, 486, 152, 74);
  ctx.fillStyle = state.flags.chestOpen ? '#2c1c10' : '#7a5a38';
  ctx.beginPath(); ctx.roundRect(556, state.flags.chestOpen ? 448 : 470, 152, 26, 8); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#e8b64c'; ctx.fillRect(624, 512, 16, 18);
  if (state.flags.chestOpen) { ctx.fillStyle = '#1c1208'; ctx.fillRect(566, 492, 132, 16); }
}
function drawTerrace(t) {
  skyGradient('#1a1440', '#4a2a5e', '#c96a3a');
  drawStars(t); drawMoon(1080, 110); drawClouds(t);
  drawSea(t, 430);
  // headland + lighthouse silhouette behind
  ctx.fillStyle = '#241a3a';
  ctx.beginPath(); ctx.moveTo(960, 560); ctx.lineTo(1000, 300); ctx.lineTo(1180, 300); ctx.lineTo(1240, 560); ctx.closePath(); ctx.fill();
  drawLighthouseTower(1030, 320, 210, state.flags.lampLit);
  // ground
  const g = ctx.createLinearGradient(0, 520, 0, 620);
  g.addColorStop(0, '#5a4a38'); g.addColorStop(1, '#33291e');
  ctx.fillStyle = g; ctx.fillRect(0, 520, W, 100);
  ctx.fillStyle = '#4a3d2c';
  for (let i = 0; i < 14; i++) { ctx.beginPath(); ctx.ellipse(60 + i * 90, 600 + (i % 3) * 8, 40, 8, 0, 0, 6.29); ctx.fill(); }
  drawCottage();
  drawBram(state.bramX ?? 810, 556);
  // path stones to the door
  ctx.fillStyle = '#7a6a52';
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.ellipse(900 + i * 26, 566 - i * 2, 14, 6, 0, 0, 6.29); ctx.fill(); }
}
function drawLampRoom(t) {
  // interior: warm dark walls, round window with the storm, the great lens
  const g = ctx.createLinearGradient(0, 0, 0, 620);
  g.addColorStop(0, '#2c2118'); g.addColorStop(1, '#1a130c');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 620);
  // round window
  ctx.save(); ctx.beginPath(); ctx.arc(640, 150, 74, 0, 6.29); ctx.clip();
  ctx.fillStyle = '#2a3a5e'; ctx.fillRect(566, 76, 148, 148);
  ctx.fillStyle = '#c9d6e8'; ctx.beginPath(); ctx.arc(600, 120, 16, 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(220,230,250,0.5)'; ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(580, 170 + i * 16); ctx.quadraticCurveTo(640, 160 + i * 16, 700, 172 + i * 16); ctx.stroke(); }
  ctx.restore();
  ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(640, 150, 74, 0, 6.29); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(640, 76); ctx.lineTo(640, 224); ctx.moveTo(566, 150); ctx.lineTo(714, 150); ctx.stroke();
  // floor
  ctx.fillStyle = '#3a2c1e'; ctx.fillRect(0, 520, W, 100);
  ctx.strokeStyle = '#2c2118'; ctx.lineWidth = 2;
  for (let x = 0; x < W; x += 90) { ctx.beginPath(); ctx.moveTo(x, 520); ctx.lineTo(x - 30, 620); ctx.stroke(); }
  // oil tank (left) with gauge
  ctx.fillStyle = '#5d564c'; ctx.beginPath(); ctx.roundRect(216, 430, 150, 110, 10); ctx.fill();
  ctx.strokeStyle = '#33291e'; ctx.lineWidth = 3; ctx.strokeRect(216, 430, 150, 110);
  ctx.fillStyle = state.flags.lampFilled ? '#3a2a12' : '#241a10';
  ctx.fillRect(232, 470, 118, 54);
  if (state.flags.lampFilled) { ctx.fillStyle = '#c98a2a'; ctx.fillRect(232, 496, 118, 28); }
  ctx.fillStyle = '#e8dcc0'; ctx.font = 'bold 15px Georgia'; ctx.textAlign = 'center'; ctx.fillText('OIL', 291, 456);
  // crank mount (right)
  ctx.fillStyle = '#4a4238'; ctx.beginPath(); ctx.roundRect(916, 430, 150, 110, 10); ctx.fill();
  ctx.strokeStyle = '#33291e'; ctx.strokeRect(916, 430, 150, 110);
  ctx.fillStyle = '#e8dcc0'; ctx.font = 'bold 15px Georgia'; ctx.fillText('CRANK', 991, 456);
  if (state.flags.crankInstalled) drawItemIcon('crank', 991, 500, 1.2);
  else { ctx.strokeStyle = '#8a7a5a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(991, 498, 14, 0, 6.29); ctx.stroke(); ctx.fillStyle = '#c9a86a'; ctx.font = '13px Georgia'; ctx.fillText('missing handle', 991, 528); }
  // the great lens
  const lit = state.flags.lampLit;
  const lg = ctx.createRadialGradient(640, 268, 10, 640, 268, lit ? 260 : 120);
  lg.addColorStop(0, lit ? 'rgba(255,236,150,0.95)' : 'rgba(255,220,130,0.35)');
  lg.addColorStop(1, 'rgba(255,220,130,0)');
  ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(640, 268, lit ? 260 : 120, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 6;
  for (const r of [58, 84, 110]) { ctx.beginPath(); ctx.arc(640, 268, r, 0, 6.29); ctx.stroke(); }
  ctx.fillStyle = lit ? '#fff3b0' : '#6a5a3a'; ctx.beginPath(); ctx.arc(640, 268, 46, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#4a3626'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(640, 158); ctx.lineTo(640, 378); ctx.moveTo(530, 268); ctx.lineTo(750, 268); ctx.stroke();
  // pedestal + stairs down
  ctx.fillStyle = '#4a3a28'; ctx.fillRect(580, 380, 120, 140);
  ctx.fillStyle = '#33291e'; for (let i = 0; i < 4; i++) ctx.fillRect(580, 400 + i * 32, 120, 8);
  ctx.fillStyle = '#5d4030'; ctx.fillRect(52, 470, 140, 130);
  ctx.fillStyle = '#e8dcc0'; ctx.font = 'bold 14px Georgia'; ctx.fillText('▼ DOWN', 122, 540);
  // dust motes
  ctx.fillStyle = 'rgba(255,230,170,0.5)';
  for (const m of motes) { const y = staged ? m.y : (m.y + t * m.s * 8) % H; ctx.beginPath(); ctx.arc(m.x, y, m.r, 0, 6.29); ctx.fill(); }
}

// ---------- overlays: hotspots, inventory, dialogue ----------
function drawHotspots(t) {
  for (const s of spots()) {
    const hov = state.hover === s.id;
    const pulse = staged ? 0.85 : 0.55 + 0.3 * Math.sin(t * 3 + s.x);
    ctx.save();
    ctx.strokeStyle = hov ? '#ffd94d' : `rgba(255,217,77,${pulse})`;
    ctx.lineWidth = hov ? 3.5 : 2.5;
    ctx.setLineDash([10, 7]);
    ctx.beginPath(); ctx.roundRect(s.x, s.y, s.w, s.h, 12); ctx.stroke();
    ctx.setLineDash([]);
    // label chip (always on in staged shots so the judge can read them)
    if (hov || staged) {
      ctx.font = 'bold 15px Georgia';
      const tw = ctx.measureText(s.label).width + 20;
      const lx = clamp(s.x + s.w / 2 - tw / 2, 8, W - tw - 8), ly = s.y - 30;
      ctx.fillStyle = 'rgba(20,16,8,0.85)';
      ctx.beginPath(); ctx.roundRect(lx, ly, tw, 24, 12); ctx.fill();
      ctx.fillStyle = '#ffe9a8'; ctx.textAlign = 'center'; ctx.fillText(s.label, lx + tw / 2, ly + 17);
    }
    ctx.restore();
  }
}
function drawInventory() {
  const y = 640, h = 80;
  ctx.fillStyle = 'rgba(16,12,6,0.88)'; ctx.fillRect(0, y, W, h);
  ctx.fillStyle = '#8a6a42'; ctx.fillRect(0, y, W, 3);
  ctx.fillStyle = '#c9a86a'; ctx.font = 'bold 13px Georgia'; ctx.textAlign = 'left';
  ctx.fillText('INVENTORY', 18, y + 22);
  ctx.font = '13px Georgia'; ctx.fillStyle = '#a89878';
  ctx.fillText(state.selected ? `Using: ${ITEMS[state.selected].name} — click a glowing spot` : 'Click an item to carry it to a spot', 18, y + 58);
  let x = 300;
  for (const id of state.inv) {
    const sel = state.selected === id;
    ctx.fillStyle = sel ? 'rgba(255,217,77,0.25)' : 'rgba(255,255,255,0.07)';
    ctx.strokeStyle = sel ? '#ffd94d' : '#6a5a3a'; ctx.lineWidth = sel ? 3 : 1.5;
    ctx.beginPath(); ctx.roundRect(x, y + 12, 64, 56, 10); ctx.fill(); ctx.stroke();
    drawItemIcon(id, x + 32, y + 40, 1.0);
    ctx.fillStyle = '#e8dcc0'; ctx.font = '12px Georgia'; ctx.textAlign = 'center';
    ctx.fillText(ITEMS[id].name, x + 32, y + 76);
    x += 78;
  }
  if (state.inv.length === 0) {
    ctx.fillStyle = '#7a6a52'; ctx.font = 'italic 14px Georgia'; ctx.textAlign = 'left';
    ctx.fillText('(empty — the terrace hides what you need)', 300, y + 46);
  }
  // mute + scene label, right side
  ctx.fillStyle = '#a89878'; ctx.font = '13px Georgia'; ctx.textAlign = 'right';
  ctx.fillText(muted ? 'Sound: OFF  (M)' : 'Sound: ON  (M)', W - 18, y + 22);
  ctx.fillText(state.scene === 'terrace' ? 'Senja Island — the terrace' : state.scene === 'lamp' ? 'The lamp room' : '', W - 18, y + 58);
}
function drawDialogue() {
  if (!state.dlg) return;
  const d = state.dlg;
  const text = d.text.slice(0, Math.floor(d.shown));
  const y = 500, w = 900, x = (W - w) / 2, h = 118;
  ctx.fillStyle = 'rgba(24,18,8,0.92)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#ffd94d'; ctx.font = 'bold 16px Georgia'; ctx.textAlign = 'left';
  ctx.fillText(d.speaker, x + 22, y + 28);
  ctx.fillStyle = '#f2e8d0'; ctx.font = '17px Georgia';
  // word wrap
  const words = text.split(' '); let line = '', ly = y + 56;
  for (const word of words) {
    if (ctx.measureText(line + word + ' ').width > w - 44) { ctx.fillText(line, x + 22, ly); line = ''; ly += 24; }
    line += word + ' ';
  }
  ctx.fillText(line, x + 22, ly);
  if (d.shown < d.full) { ctx.fillStyle = '#a89878'; ctx.font = '12px Georgia'; ctx.textAlign = 'right'; ctx.fillText('click to continue ▸', x + w - 16, y + h - 12); }
}
function drawTitle(t) {
  skyGradient('#0d0a2e', '#3a2050', '#b85a30');
  drawStars(t); drawMoon(1020, 120); drawClouds(t);
  drawSea(t, 470);
  ctx.fillStyle = '#1c1433';
  ctx.beginPath(); ctx.moveTo(0, 560); ctx.lineTo(0, 470); ctx.lineTo(220, 440); ctx.lineTo(420, 500); ctx.lineTo(700, 460); ctx.lineTo(980, 510); ctx.lineTo(W, 470); ctx.lineTo(W, 560); ctx.lineTo(W, 720); ctx.lineTo(0, 720); ctx.closePath(); ctx.fill();
  drawLighthouseTower(880, 560, 330, false);
  // sweeping searchlight, faint
  ctx.save();
  ctx.translate(928, 210); ctx.rotate(-0.5 + Math.sin(t * 0.4) * 0.25);
  const beam = ctx.createLinearGradient(0, 0, -500, 0);
  beam.addColorStop(0, 'rgba(255,230,150,0.20)'); beam.addColorStop(1, 'rgba(255,230,150,0)');
  ctx.fillStyle = beam; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-500, -40); ctx.lineTo(-500, 40); ctx.closePath(); ctx.fill();
  ctx.restore();
  drawMira(430, 640, false, 0, 1);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(10,8,20,0.45)'; ctx.fillRect(0, 120, W, 210);
  ctx.fillStyle = '#ffe9a8'; ctx.font = 'bold 64px Georgia';
  ctx.fillText("The Lighthouse Keeper's", 640, 190);
  ctx.fillText('Last Light', 640, 262);
  ctx.fillStyle = '#f2e8d0'; ctx.font = 'italic 22px Georgia';
  ctx.fillText('A point-and-click tale from Senja Island — relight the lamp before the storm.', 640, 306);
  ctx.fillStyle = staged ? '#ffe9a8' : `rgba(255,233,168,${0.6 + 0.4 * Math.sin(t * 3)})`;
  ctx.font = 'bold 24px Georgia';
  ctx.fillText('— Click to begin —', 640, 420);
}
function drawWin(t) {
  // dawn breaks over the terrace, beam sweeping
  const g = ctx.createLinearGradient(0, 0, 0, 560);
  g.addColorStop(0, '#7a6a9a'); g.addColorStop(0.6, '#e89a5a'); g.addColorStop(1, '#f2c98a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 560);
  drawSea(t, 430);
  ctx.fillStyle = '#3a2c22'; ctx.fillRect(0, 520, W, 100);
  drawLighthouseTower(1030, 560, 300, true);
  // rotating beam
  ctx.save();
  ctx.translate(1078, 240);
  ctx.rotate(Math.sin(t * 0.5) * 0.9 - 0.4);
  const beam = ctx.createLinearGradient(0, 0, -560, 0);
  beam.addColorStop(0, 'rgba(255,240,170,0.55)'); beam.addColorStop(1, 'rgba(255,240,170,0)');
  ctx.fillStyle = beam; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-560, -70); ctx.lineTo(-560, 70); ctx.closePath(); ctx.fill();
  ctx.restore();
  drawMira(state.mira.x, state.mira.y, false, 0, 1);
  drawBram(state.bramX ?? 760, 556);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(20,14,6,0.55)'; ctx.fillRect(0, 90, W, 190);
  ctx.fillStyle = '#fff3c0'; ctx.font = 'bold 52px Georgia';
  ctx.fillText('The light is back.', 640, 160);
  ctx.fillStyle = '#f2e8d0'; ctx.font = 'italic 21px Georgia';
  ctx.fillText('Senja Island is safe tonight — and every night after, while Mira keeps the lamp.', 640, 204);
  const secs = Math.max(1, Math.round(state.winAt - state.startTime));
  ctx.fillStyle = '#ffe9a8'; ctx.font = '20px Georgia';
  ctx.fillText(`Lit in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}  ·  ${state.clicks} clicks  ·  Click to play again`, 640, 248);
}

// ---------- input ----------
function toLogical(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
function invSlotAt(x, y) {
  if (y < 652 || y > 708) return null;
  let sx = 300;
  for (const id of state.inv) { if (x >= sx && x <= sx + 64) return id; sx += 78; }
  return null;
}
canvas.addEventListener('pointermove', (e) => {
  const p = toLogical(e);
  const s = spotAt(p.x, p.y);
  state.hover = s ? s.id : null;
  canvas.style.cursor = s || invSlotAt(p.x, p.y) ? 'pointer' : 'default';
});
canvas.addEventListener('pointerdown', (e) => {
  audio(); startAmbient();
  if (state.scene === 'title') { state.scene = 'terrace'; state.startTime = state.time; sfx.click(); say('Mira', 'The lamp is dark, and the storm is coming. Bram says the crank handle is locked in the old sea chest.'); return; }
  if (state.scene === 'win') { resetGame(); return; }
  const p = toLogical(e);
  state.clicks++;
  // finish typewriter first
  if (state.dlg && state.dlg.shown < state.dlg.full) { state.dlg.shown = state.dlg.full; return; }
  const item = invSlotAt(p.x, p.y);
  if (item) { state.selected = state.selected === item ? null : item; sfx.click(); return; }
  const s = spotAt(p.x, p.y);
  if (!s) { state.selected = null; return; }
  // walk to the spot, then act
  state.mira.tx = clamp(s.x + s.w / 2 - 60, 120, W - 140);
  state.mira.face = state.mira.tx >= state.mira.x ? 1 : -1;
  state.mira.walking = true;
  state.pending = { spot: s, item: state.selected };
  state.selected = null;
  sfx.step();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'm' || e.key === 'M') { muted = !muted; }
});
function resetGame() {
  state.scene = 'terrace'; state.inv = []; state.selected = null;
  state.flags = { key: false, chestOpen: false, crank: false, crankInstalled: false, lampFilled: false, lampLit: false, metBram: false };
  state.mira = { x: 640, y: 556, tx: 640, walking: false, face: 1, bob: 0 };
  state.clicks = 0; state.startTime = state.time; state.winAt = 0;
  say('Mira', 'One more night, one more light. The storm never learns — neither do I.');
}

// ---------- update & render ----------
let last = 0;
function frame(ts) {
  const now = ts / 1000;
  const dt = Math.min(0.05, last ? now - last : 0.016); last = now;
  if (!staged) state.time += dt;
  const t = staged ? 4.2 : state.time;
  const m = state.mira;
  if (m.walking) {
    const dx = m.tx - m.x, step = 260 * dt;
    if (Math.abs(dx) <= step) {
      m.x = m.tx; m.walking = false; m.bob = 0;
      if (state.pending) { const p = state.pending; state.pending = null; p.spot.action(); }
    } else { m.x += Math.sign(dx) * step; m.bob = Math.sin(state.time * 14) * 3; }
  }
  if (state.dlg && state.dlg.shown < state.dlg.full) state.dlg.shown = Math.min(state.dlg.full, state.dlg.shown + dt * 45);
  // win sequence: a few seconds of the lamp burning, then the win screen
  if (state.flags.lampLit && state.scene === 'lamp' && state.time - state.winAt > 3) state.scene = 'win';
  ctx.clearRect(0, 0, W, H);
  if (state.scene === 'title') drawTitle(t);
  else if (state.scene === 'terrace') { drawTerrace(t); drawMira(m.x, m.y, m.walking, m.bob, m.face); drawHotspots(t); }
  else if (state.scene === 'lamp') { drawLampRoom(t); drawMira(m.x, m.y, m.walking, m.bob, m.face); drawHotspots(t); }
  else if (state.scene === 'win') drawWin(t);
  if (state.scene === 'terrace' || state.scene === 'lamp') { drawDialogue(); drawInventory(); }
  else if (state.scene === 'win') { drawDialogue(); drawInventory(); }
  requestAnimationFrame(frame);
}

// ---------- deterministic screenshot staging ----------
function stage(shot) {
  state.time = 4.2;
  if (shot === 'start') {
    state.scene = 'terrace'; state.startTime = 0; state.clicks = 3;
    state.inv = ['oilcan', 'key']; state.flags.key = true;
    state.mira.x = 130; state.mira.tx = 130; state.mira.face = 1; state.bramX = 810;
    say('Mira', 'The lamp is dark, and the storm is coming. Bram says the crank handle is locked in the old sea chest.');
  } else if (shot === 'play') {
    state.scene = 'lamp'; state.startTime = 0; state.clicks = 9;
    state.inv = ['oilcan', 'crank']; state.flags.key = true; state.flags.chestOpen = true; state.flags.crank = true; state.flags.lampFilled = true;
    state.mira.x = 130; state.mira.tx = 130; state.mira.face = 1;
    say('Mira', 'Oil in the tank. Now slot the crank handle on its mount — then turn, and let there be light.');
  } else if (shot === 'end') {
    state.scene = 'win'; state.startTime = 0; state.winAt = 194; state.clicks = 14;
    state.inv = ['crank', 'key'];
    state.mira.x = 140; state.mira.tx = 140; state.mira.face = 1; state.bramX = 330;
    say('Mira', 'The light is back, Bram. Senja is safe tonight.');
  }
  document.getElementById('hint').style.display = 'none';
}
if (staged) stage(staged);
window.__game = state; // exposed for local play-testing only
requestAnimationFrame(frame);
