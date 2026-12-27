import { tallinnParts, tallinnInstant, sunAt, sunVector, dayInfo, dayOfYear, fromDayOfYear, clock } from './sun.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)], root = document.documentElement;
const S = JSON.parse($('#strings').dataset.s), canvas = $('#city');
const small = matchMedia('(max-width: 800px)'), calm = matchMedia('(prefers-reduced-motion: reduce)');

const DEFAULT = { x: 340, y: 50, w: 34, d: 24, h: 60, r: 10 };
const WINDOW = { p: [385.4, 196.6, 10], n: [-.09, -1] };
const now = tallinnParts(new Date()), today = { y: now.y, m: now.m, d: now.d };
const st = { date: today, hour: now.h, weather: 'clear', block: { ...DEFAULT }, lens: { x: 75, y: -150, r: 95 }, view: false, wipe: 0, touched: false, traffic: !calm.matches };
{ const i = dayInfo(today); if (sunAt(tallinnInstant(today, now.h)).alt < 3) st.hour = Math.round((i.noon + 1) * 4) / 4; }
const q = new URLSearchParams(location.search);
if (/^\d{4}-\d\d-\d\d$/.test(q.get('d') || '')) { const [y, m, d] = q.get('d').split('-').map(Number); if (m >= 1 && m <= 12 && d >= 1 && d <= 31) st.date = { y, m, d }; }
const num = (k, lo, hi) => { const v = parseFloat(q.get(k)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null; };
if (num('t', 0, 23.75) !== null) st.hour = num('t', 0, 23.75);
if (['clear', 'overcast', 'snow', 'fog'].includes(q.get('w'))) st.weather = q.get('w');
{ const b = (q.get('b') || '').split(',').map(Number), lim = [[-500, 700], [-550, 450], [12, 90], [12, 90], [8, 120], [-90, 90]]; if (b.length === 6 && b.every(Number.isFinite)) ['x', 'y', 'w', 'd', 'h', 'r'].forEach((k, i) => { st.block[k] = Math.min(lim[i][1], Math.max(lim[i][0], b[i])); }); }

/** Camera for each scene: eye and target in metres, x east, y up, z south. */
const POSES = {
  arrival: { eye: [620, 330, 980], at: [-60, 10, -20], fov: 30, shift: [.11, .12] },
  time: { eye: [330, 640, 830], at: [40, 0, -70], fov: 34, shift: [.1, -.05] },
  ride: { eye: [-30, 1.75, -200], at: [-28, 2.6, -175], fov: 58, shift: [.06, .1] },
  below: { eye: [170, 250, 470], at: [75, 0, 160], fov: 38, shift: [.08, -.06] },
  decide: { eye: [560, 330, 420], at: [330, 10, -110], fov: 36, shift: [.08, -.04] },
  contact: { eye: [560, 520, 1450], at: [0, 0, -60], fov: 32, shift: [-.13, .04] },
};
let intro = null, demand, touches, city, geo, live = false, cur, reveal = -1, scene = 'arrival', raf = 0, last = 0, beat = 0, slow = 0, frames = 0, dpr = 1, base = null, baseKey = '', idle30 = false, routeKey = 'null';
const sections = $$('[data-scene]');
const months = new Intl.DateTimeFormat(S.lang === 'et' ? 'et-EE' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const dateText = () => months.format(Date.UTC(st.date.y, st.date.m - 1, st.date.d));
const hm = (m) => { const v = [String(Math.floor(m / 60)), String(m % 60).padStart(2, '0')]; let i = 0; return S.hm.replace(/#+/g, () => v[i++]); };
const out = (k, v) => $$(`[data-out="${k}"]`).forEach((e) => { if (e.textContent !== v) e.textContent = v; });

function readouts() {
  const i = dayInfo(st.date), sun = sunAt(tallinnInstant(st.date, st.hour)), alt = `${sun.alt.toFixed(1).replace('-', '−').replace('.', S.lang === 'et' ? ',' : '.')}°`;
  out('date', dateText()); out('clock', clock(st.hour)); out('alt', alt); out('when', `${dateText()}, ${clock(st.hour)}`);
  out('len', hm(i.minutes)); out('rise', clock(i.rise)); out('set', clock(i.set));
  const pt = (h, r) => { const a = (h - 12) * 15 * Math.PI / 180; return [120 + Math.sin(a) * r, 120 - Math.cos(a) * r]; };
  const [a, b] = [pt(i.rise, 92), pt(i.set, 92)]; root.style.setProperty('--rise', i.rise / .2375 + '%'); root.style.setProperty('--set', i.set / .2375 + '%'); $('#dayarc').setAttribute('d', `M${a}A92 92 0 ${i.set - i.rise > 12 ? 1 : 0} 1 ${b}`);
  const h = $('#hand'); h.setAttribute('transform', `translate(${pt(st.hour, 92)})`); h.setAttribute('aria-valuenow', st.hour.toFixed(2)); h.setAttribute('aria-valuetext', `${clock(st.hour)}, ${S.height} ${alt}`);
  $$('[data-bind=hour]').forEach((e) => { e.value = st.hour; e.setAttribute('aria-valuetext', clock(st.hour)); }); $('#day').value = Math.min(364, dayOfYear(st.date)); $('#day').setAttribute('aria-valuetext', dateText());
  return sun;
}
function light() { const sun = readouts(); root.classList.toggle('night', sun.alt < 0); city?.setLight(sun, st.weather, dayOfYear(st.date)); busy(); wake(); }
/** Traffic volume follows the chosen hour and day. When traffic is paused, the cars are placed for that hour and stand still. */
function busy() {
  const t = city?.traffic; if (!t) return; const { y, m, d } = st.date, day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  t.setLevel(demand(st.hour, day === 0 || day === 6)); t.life.setLevel(st.hour, m, st.weather); if (!st.traffic) { for (let i = 0; i < 60; i++) t.step(.05); city.drive(.001); }
}
async function addTraffic() {
  try {
    const [m, l, data] = await Promise.all([import('./traffic.js'), import('./life.js'), fetch((root.dataset.base || '/') + 'city/traffic.json').then((r) => r.json())]);
    demand = m.demand; touches = l.touches; const weak = small.matches || (navigator.hardwareConcurrency || 8) <= 4, sim = new m.Traffic(data, { max: small.matches ? 240 : weak ? 420 : 700 });
    sim.life = new l.Life(data, sim, small.matches ? { people: 160, bikes: 24, trams: 6 } : { people: weak ? 320 : 600, bikes: weak ? 40 : 70, trams: 9 });
    city.traffic = sim; busy(); sim.populate(); sim.life.populate(); for (let i = 0; i < 100; i++) sim.step(.05); city.addTraffic(sim); pace(); reroute(); wake();
  } catch (e) { console.info('Traffic not started:', e.message); }
}
/** Traffic goes around the proposed building when it stands on a street. */
function reroute() {
  const t = city?.traffic; if (!t) return; const ring = scene === 'decide' ? geo.blockRing(st.block) : null, key = JSON.stringify(ring); if (key === routeKey) return; routeKey = key;
  const shut = t.setBlock(ring, touches); city.showClosed(shut); out('streets', shut.length ? S.reroute : ''); if (!st.traffic) { for (let i = 0; i < 40; i++) t.step(.05); city.drive(.001); }
}
/** Show whether traffic is moving on every control that starts or stops it. */
function pace() { const ready = !!city?.traffic; for (const b of $$('[data-traffic]')) { b.textContent = st.traffic ? S.pause : S.play; b.parentElement.hidden = !(ready && live); } }
const setTraffic = (on) => { st.traffic = on; if (on && scene !== 'decide') city?.setClouds(true); pace(); wake(); };
/** The model is hidden behind the services section, so nothing needs to move. */
const covered = () => { const r = $('#services').getBoundingClientRect(); return r.top <= 0 && r.bottom >= innerHeight; };
const solid = () => { const ring = geo.blockRing(st.block), xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]); return { h: st.block.h, base: 0, rings: [ring], box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; };
/** Minutes of direct sun at the watched window, in five-minute steps. */
function windowSun() {
  const key = JSON.stringify(st.date), { p, n } = WINDOW;
  if (key !== baseKey) {
    base = []; baseKey = key; const i = dayInfo(st.date);
    for (let h = i.rise; h < i.set; h += 1 / 12) { const v = sunVector(sunAt(tallinnInstant(st.date, h))); if (v[0] * n[0] - v[2] * n[1] > .02 && !geo.blocked(city.city.buildings, p, v)) base.push(v); }
  }
  const b = [solid()]; return [base.length * 5, base.filter((v) => !geo.blocked(b, p, v)).length * 5];
}
function proposal() {
  $$('[data-block]').forEach((e) => { e.value = st.block[e.dataset.block]; });
  if (city) {
    const on = scene === 'decide'; city.setBlock(on ? st.block : null, on ? st.wipe : 0); city.setPin(on && !st.view ? WINDOW.p : null);
    reroute(); const w = $('#wipe'); w.style.left = st.wipe * 100 + '%'; w.hidden = !(on && st.wipe > 0 && st.wipe < 1);
    out('size', `${st.block.h} m`); out('tall', `${st.block.h} m`); const [a, b] = windowSun(); out('before', hm(a)); out('after', hm(b)); out('verdict', !a ? S.none : a === b ? S.same : S.less.replace('777', a - b));
  }
  wake();
}
const link = () => { const d = st.date, b = st.block; const p = new URLSearchParams({ d: `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`, t: st.hour, w: st.weather, b: [b.x, b.y, b.w, b.d, b.h, b.r].map(Math.round).join(',') }); return `${location.origin}${location.pathname}?${p}#decide`; };
function scenario() {
  if (!st.touched) return; const e = $('#scenario'), b = st.block;
  const text = `${dateText()}, ${clock(st.hour)}, ${S.weather[st.weather].toLowerCase()}. ${S.block}: ${b.h} m, ${b.w} × ${b.d} m.`;
  e.textContent = text + ' '; const a = document.createElement('a'); a.href = link(); a.textContent = e.dataset.link; e.append(a); e.dataset.text = `${e.dataset.title}: ${text}\n${link()}`;
}
const touch = () => { st.touched = true; scenario(); };

// Scroll position picks the camera. The page scrolls natively; nothing intercepts it.
const ease = (t) => { t = Math.min(1, Math.max(0, (t - .22) / .56)); return t * t * (3 - 2 * t); };
function target() {
  // Each scene holds from "enter" to "leave", so a panel taller than the screen keeps its scene while its controls are in use.
  const vh = innerHeight, mid = scrollY + vh / 2, enter = sections.map((s) => s.offsetTop + Math.min(s.offsetHeight, vh * 1.3) / 2);
  const leave = sections.map((s, j) => Math.max(enter[j], s.offsetTop + s.offsetHeight - vh * .35));
  let i = enter.findIndex((y) => y > mid); if (i < 0) i = enter.length;
  const a = sections[Math.max(0, i - 1)], b = sections[Math.min(i, sections.length - 1)], t = i === 0 || i === enter.length ? 0 : ease((mid - leave[i - 1]) / (enter[i] - leave[i - 1]));
  const A = pose(a.dataset.scene), B = pose(b.dataset.scene), k = calm.matches ? Math.round(t) : t, m = (u, v) => u.map((x, j) => x + (v[j] - x) * k);
  const next = (t < .5 ? a : b).dataset.scene;
  if (next !== scene) { scene = next; st.view = false; $('#view').setAttribute('aria-pressed', 'false'); $('#view').textContent = S.view; onScene(); }
  // Down to the street and up again: the camera arrives above the street first and then sinks, so it never passes through a building.
  if (k > 0 && k < 1 && (a.dataset.scene === 'ride') !== (b.dataset.scene === 'ride')) { const down = b.dataset.scene === 'ride', u = down ? 1 - (1 - k) ** 3 : k ** 3, v = down ? k ** 1.6 : 1 - (1 - k) ** 1.6, w = (p, q) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * v, p[2] + (q[2] - p[2]) * u]; return { eye: w(A.eye, B.eye), at: m(A.at, B.at), fov: A.fov + (B.fov - A.fov) * k, shift: m(A.shift, B.shift) }; }
  return { eye: m(A.eye, B.eye), at: m(A.at, B.at), fov: A.fov + (B.fov - A.fov) * k, shift: m(A.shift, B.shift) };
}
/** The ride: it rolls on by itself at an easy pace, and scrolling through the scene moves the rider further along. */
const START = 60, PACE = 4.6; let ride, trip = 0, speed = 0;
const along = () => { const s = $('[data-scene=ride]'); return Math.min(1, Math.max(0, (scrollY - s.offsetTop) / Math.max(1, s.offsetHeight - innerHeight))) * 130; };
function pose(k) {
  let p = POSES[k];
  if (k === 'ride') p = { ...p, ...ride(START + trip + (calm.matches ? 0 : along())) };
  if (k === 'decide' && st.view) { const [x, y, z] = WINDOW.p; p = { eye: [x, z, -y], at: [st.block.x, Math.max(18, st.block.h * .42), -st.block.y], fov: 62, shift: p.shift }; }
  if (k === 'contact' && small.matches) p = { ...p, eye: [420, 420, 1050] };
  return small.matches ? { ...p, shift: k === 'arrival' ? [0, .16] : [0, -.24] } : p;
}
function onScene() { city.setClouds(scene !== 'decide' && st.traffic, !st.traffic); city.setLens(scene === 'below' ? st.lens : null); proposal(); document.body.dataset.at = scene; }

/** The view glides slowly from side to side over the city, except where the visitor points at the model. */
let glide = 0, room = 0;
function sway(c, dt) {
  glide += dt; const free = ['arrival', 'time', 'contact'].includes(scene) && !calm.matches; room += ((free ? 1 : 0) - room) * Math.min(1, dt * .8); if (room < .001) return c;
  const a = .075 * Math.sin(glide * .11) * room, s = Math.sin(a), k = Math.cos(a), [x, y, z] = c.eye, dx = x - c.at[0], dz = z - c.at[2];
  return { ...c, eye: [c.at[0] + dx * k - dz * s, y * (1 + .04 * Math.sin(glide * .083) * room), c.at[2] + dx * s + dz * k] };
}

function frame(t) {
  raf = 0; const driving = city.traffic && st.traffic && !covered(), pulse = t - beat; beat = t;
  // With nothing but traffic moving, phones draw every second frame to save battery.
  if (idle30 && small.matches && driving && t - last < 28) return wake();
  const gap = t - last, dt = Math.min(.1, gap / 1000); last = t; speed += ((scene === 'ride' && driving ? PACE : 0) - speed) * Math.min(1, dt * .9); if (speed < .02) speed = 0; trip += speed * dt; const goal = target();
  let moving = false;
  if (!cur || calm.matches) cur = goal; else {
    const k = 1 - Math.exp(-dt * 5); let d = 0;
    for (const key of ['eye', 'at', 'shift']) cur[key] = cur[key].map((v, i) => { const e = goal[key][i] - v; d += Math.abs(e) * (key === 'shift' ? 500 : 1); return v + e * k; });
    d += Math.abs(goal.fov - cur.fov) * 10; cur.fov += (goal.fov - cur.fov) * k; moving = d > .4;
  }
  city.setCamera(sway(cur, driving ? Math.min(.1, gap / 1000) : 0));
  if (reveal >= 0) { const v = reveal = Math.min(1, reveal + Math.min(dt, .05) / (scene === 'arrival' ? 4.4 : 1)); sunrise(v); city.setReveal(v < .5 ? 2 * v * v : 1 - 2 * (1 - v) ** 2); if (v === 1) reveal = -1; else moving = true; }
  const snowing = city.snowing && !calm.matches && scene !== 'below';
  if (driving) city.drive(gap / 1000);
  city.render(snowing ? dt : 0); tags(); idle30 = !moving && !snowing;
  // Lower the resolution and the number of cars if this device cannot keep up.
  if (pulse > 5 && pulse < 400) { frames++; slow += pulse; if (frames === 40) { const avg = slow / 40; frames = slow = 0; if (avg > (small.matches ? 30 : 20) && dpr > .7) { dpr = Math.max(.7, dpr * .8); city.resize(dpr); if (city.traffic) city.traffic.max = Math.max(80, Math.round(city.traffic.max * .75)); if (city.traffic) for (const k of ['walk', 'bike']) city.traffic.life.max[k] = Math.round(city.traffic.life.max[k] * .75); } } }
  if (moving || snowing || driving) wake(); else frames = slow = 0;
}
function wake() { if (live && !raf && !document.hidden) raf = requestAnimationFrame((t) => { if (t - last > 400) last = beat = t - 16; frame(t); }); }
/** While the city is drawn for the first time, the sun moves from morning to the chosen hour, and the slider moves with it. */
function sunrise(v) {
  if (!intro) return; if (scene !== 'arrival') v = 1; const e = 1 - (1 - v) ** 2;
  st.hour = v === 1 ? intro.to : Math.round((intro.from + (intro.to - intro.from) * e) * 20) / 20; if (v === 1) intro = null;
  if (st.hour !== sunrise.last) { sunrise.last = st.hour; light(); }
}
/** Labels that belong to a place in the model. They are placed beside it and hidden when they would cover text. */
function tags() {
  const text = [...$$('.intro > *, .strip, .card, .dock, .mode')].map((e) => e.getBoundingClientRect()).filter((r) => r.bottom > 0 && r.top < innerHeight && r.width), floor = document.querySelector('.top').offsetHeight, band = getComputedStyle(canvas).zIndex === '3' ? innerHeight * .44 : innerHeight, used = [];
  for (const e of $$('.tag')) {
    const k = e.dataset.tag, b = st.block, on = k === 'place' ? ['arrival', 'time'].includes(scene) && reveal < 0 : scene === 'decide' && !st.view;
    const p = on ? city.project(k === 'place' ? JSON.parse(e.dataset.at) : k === 'block' ? [b.x, b.y, b.h] : WINDOW.p) : { on: false }; e.hidden = !p.on; if (!p.on) continue;
    const w = e.offsetWidth, h = e.offsetHeight, y = p.y - h - 14, taken = band === innerHeight ? [...text, ...used] : used;
    // Centred on its point if there is room, otherwise to the right or left of it.
    const x = [.5, .08, .92].map((f) => p.x - w * f).find((x) => x > 8 && x + w < innerWidth - 8 && y > floor + 4 && y + h < band - 4 && !taken.some((r) => x < r.right + 8 && x + w > r.left - 8 && y < r.bottom + 4 && y + h > r.top - 4));
    if (x === undefined) { e.hidden = true; continue; } const box = { left: x, right: x + w, top: y, bottom: y + h };
    used.push(box); e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; e.style.setProperty('--x', `${(p.x - x).toFixed(1)}px`);
  }
}

/** The section a link points to, while the page is still scrolling there. */
let aim = null; const setAim = () => { aim = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null; };
setAim(); addEventListener('hashchange', setAim); for (const e of ['scrollend', 'wheel', 'touchmove', 'keydown', 'pointerdown']) addEventListener(e, () => { aim = null; }, { passive: true });
/** Switches the 3D page on or off. That changes the length of the page above, so the section being read, or linked to, keeps its place. */
function setLive(on) {
  const here = [...document.querySelectorAll('main section, #about')].filter((e) => e.getBoundingClientRect().top < innerHeight * .4).pop(), top = here?.getBoundingClientRect().top;
  live = on; root.classList.toggle('live', on);
  // Again in the next frame, because the browser may still add the last step of the smooth scroll that this interrupts.
  if (aim) { const to = aim, jump = () => to.scrollIntoView({ behavior: 'instant' }); jump(); requestAnimationFrame(jump); } else if (here && scrollY > 0) scrollBy({ top: here.getBoundingClientRect().top - top, behavior: 'instant' });
}
/** True when WebGL runs on the processor alone (no GPU): far too slow to animate, so the stills are the better page. */
function software(gl) { const i = gl.getExtension('WEBGL_debug_renderer_info'); return /swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(i ? i.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); }
async function start(asked) {
  const btn = $('#mode'); btn.disabled = true;
  try {
    const probe = document.createElement('canvas').getContext('webgl2'); if (!probe) throw new Error('no webgl2'); if (!asked && !q.has('3d') && software(probe)) { btn.disabled = false; return stop(S.slow); } probe.getExtension('WEBGL_lose_context')?.loseContext();
    if (!city) {
      const [m, g] = await Promise.all([import('./scene.js'), import('./geo.js')]); geo = g;
      city = await m.createCity(canvas, { base: root.dataset.base || '/', small: small.matches, onLost: () => stop(S.failed) });
      if (matchMedia('(hover: none)').matches && !small.matches) dpr = Math.min(devicePixelRatio, 1.5); else dpr = Math.min(devicePixelRatio, small.matches ? 1.5 : 2);
      ride = geo.rider(city.city.ride); city.resize(dpr); await city.compile();
    }
    setLive(true); $('#mode-text').textContent = ''; btn.textContent = S.stop; btn.hidden = false;
    if (calm.matches || scrollY > innerHeight * .6) city.setReveal(1); else { city.setReveal(0); reveal = 0; const from = dayInfo(st.date).rise + .3; if (!q.has('t') && !st.touched && st.hour > from + .5) { intro = { from, to: st.hour }; st.hour = from; } }
    if (!city.traffic) addTraffic(); else pace();
    cur = null; target(); onScene(); light(); if (location.hash === '#decide' && q.has('b')) touch();
  } catch (e) { console.info('3D model not started:', e.message); stop(S.failed); }
  btn.disabled = false;
}
function stop(msg) { if (intro) { st.hour = intro.to; intro = null; readouts(); } $$('.tag').forEach((e) => { e.hidden = true; }); cancelAnimationFrame(raf); raf = 0; setLive(false);$('#mode-text').textContent = msg; const b = $('#mode'); b.textContent = S.open; b.hidden = false; $('#wipe').hidden = true; pace(); }

$$('[data-traffic]').forEach((b) => b.addEventListener('click', () => setTraffic(!st.traffic)));
$('#ask').addEventListener('click', () => { if (live) { touch(); $('#attach').checked = true; } });
$('#mode').addEventListener('click', () => live ? stop('') : start(true));
addEventListener('scroll', wake, { passive: true }); document.addEventListener('visibilitychange', wake);
new ResizeObserver(() => { if (city) { city.resize(dpr); wake(); } }).observe(canvas);
$$('[data-bind=hour]').forEach((e) => e.addEventListener('input', () => { intro = null; st.hour = +e.value; light(); touch(); }));
$('#day').addEventListener('input', (e) => { st.date = fromDayOfYear(st.date.y, +e.target.value); light(); proposal(); touch(); });
$$('[data-date]').forEach((b) => b.addEventListener('click', () => { const [m, d] = b.dataset.date.split('-').map(Number); st.date = m ? { y: today.y, m, d } : today; const i = dayInfo(st.date); if (st.hour < i.rise + .5 || st.hour > i.set - .5) st.hour = Math.round((i.noon + 1) * 4) / 4; light(); proposal(); touch(); }));
$$('[name=weather]').forEach((r) => { r.checked = r.value === st.weather; r.addEventListener('change', () => { st.weather = r.value; light(); touch(); }); });
const hand = $('#hand'), dial = $('#dial');
hand.addEventListener('keydown', (e) => { const s = { ArrowRight: .25, ArrowUp: .25, ArrowLeft: -.25, ArrowDown: -.25, PageUp: 1, PageDown: -1 }[e.key]; if (s) st.hour = (st.hour + s + 24) % 24; else if (e.key === 'Home') st.hour = 0; else if (e.key === 'End') st.hour = 23.75; else return; e.preventDefault(); light(); touch(); });
const turn = (e) => { const r = dial.getBoundingClientRect(), a = Math.atan2(e.clientX - r.left - r.width / 2, r.top + r.height / 2 - e.clientY); st.hour = (Math.round((a * 12 / Math.PI + 12) * 4) / 4 + 24) % 24; light(); touch(); };
dial.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !hand.contains(e.target)) return; dial.setPointerCapture(e.pointerId); hand.focus({ preventScroll: true }); turn(e); dial.onpointermove = turn; });
for (const n of ['pointerup', 'pointercancel']) dial.addEventListener(n, () => { dial.onpointermove = null; });
$$('[data-layer]').forEach((c) => c.addEventListener('change', () => { city?.setLayer(c.dataset.layer, c.checked); wake(); }));
const lens = () => { $$('[data-lens]').forEach((e) => { e.value = st.lens[e.dataset.lens]; }); if (scene === 'below') city?.setLens(st.lens); wake(); }; lens();
$$('[data-lens]').forEach((e) => e.addEventListener('input', () => { st.lens[e.dataset.lens] = +e.value; lens(); }));
$$('[data-block]').forEach((e) => e.addEventListener('input', () => { st.block[e.dataset.block] = +e.value; if (e.dataset.block === 'w') st.block.d = Math.max(12, Math.round(e.value * .7)); proposal(); touch(); }));
$('#wiper').addEventListener('input', (e) => { st.wipe = e.target.value / 100; proposal(); });
$('#view').addEventListener('click', (e) => { st.view = !st.view; e.target.setAttribute('aria-pressed', String(st.view)); e.target.textContent = st.view ? S.city : S.view; proposal(); });
$('#reset').addEventListener('click', () => { st.block = { ...DEFAULT }; st.wipe = 0; $('#wiper').value = 0; proposal(); touch(); });
// Pointing at the model moves the lens or the building. Touch uses taps only, so swipes always scroll.
let drag = false, grip = [0, 0];
const point = (e) => { const p = city?.pick(e.clientX, e.clientY); if (!p) return; const c = (v, a, b) => Math.min(b, Math.max(a, Math.round(v))); if (scene === 'below') { st.lens.x = c(p.x, -400, 500); st.lens.y = c(p.y, -500, 400); lens(); } else if (scene === 'decide' && !st.view) { st.block.x = c(p.x + grip[0], -500, 700); st.block.y = c(p.y + grip[1], -550, 450); $('#drag').hidden = true; proposal(); touch(); } };
canvas.addEventListener('pointermove', (e) => { if (live && e.pointerType === 'mouse' && (scene === 'below' || drag)) point(e); });
canvas.addEventListener('pointerdown', (e) => { if (live && e.pointerType === 'mouse' && scene === 'decide') { drag = true; canvas.setPointerCapture(e.pointerId); const p = city.pick(e.clientX, e.clientY); grip = p && city.onBlock(e.clientX, e.clientY) ? [st.block.x - p.x, st.block.y - p.y] : [0, 0]; point(e); } });
canvas.addEventListener('pointerup', () => { drag = false; }); canvas.addEventListener('click', (e) => { if (live && e.pointerType !== 'mouse') { grip = [0, 0]; point(e); } });

readouts(); proposal();
const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200)), saver = navigator.connection?.saveData;
if (calm.matches || saver) { $('#mode-text').textContent = calm.matches ? S.still : ''; $('#mode').textContent = S.open; $('#mode').hidden = false; }
else if (document.readyState === 'complete') idle(() => start()); else addEventListener('load', () => idle(() => start()), { once: true });
window.__city = { get api() { return city; }, ride: (s) => ride(s), st, POSES, light, proposal, refresh: wake };
