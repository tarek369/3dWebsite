// Browser checks against a running preview (npm run build && npm run preview). Needs playwright.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url), { chromium } = require('playwright'), axe = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const base = process.env.BASE || 'http://localhost:4321', paths = ['/', '/et/', '/services/', '/et/services/urban-infrastructure-digital-twins/', '/work/', '/work/city-navigation-twin/', '/et/work/luxmod-villa/', '/contact/'];
let bad = 0; const say = (ok, m) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', m); };
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await Promise.all([375, 768, 1024, 1440].map(async (width) => {
  const p = await b.newPage({ viewport: { width, height: width < 800 ? 812 : 900 } }), errs = [];
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text())); p.on('pageerror', (e) => errs.push(e.message));
  for (const path of paths) {
    await p.goto(base + path + '?3d=1'); if (path === '/' || path === '/et/') await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.evaluate(axe); const v = await p.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }).then((r) => r.violations.map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target).join(' | ')}`)));
    say(over <= 0 && !v.length && !errs.length, `${width} ${path} overflow ${over}, axe ${v.length ? v.join('; ') : 0}, console ${errs.splice(0).join('; ') || 0}`);
  }
}));
// Text must stay readable on the see-through layers. The checker cannot see the 3D picture, so a plain colour stands in for the hardest case behind the glass:
// a sunlit wall by day, a lit street at night. On phones the three model scenes stand on the plain page colour, at any hour.
for (const [width, height, hour, behind, scope] of [[1440, 900, 13, '#e4e6e4', '.home'], [1440, 900, 18, '#5a6470', '.home'], [375, 760, 18, '', '[data-scene=time],[data-scene=ride],[data-scene=below],[data-scene=decide]']]) {
  const p = await b.newPage({ viewport: { width, height }, reducedMotion: 'reduce' }); await p.goto(base + `/?t=${hour}`); await p.click('#mode'); await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 });
  await p.evaluate(axe); const v = await p.evaluate(([behind, scope]) => { if (behind) document.documentElement.style.background = behind; return axe.run({ include: scope.split(',') }, { runOnly: ['color-contrast'] }).then((r) => r.violations.flatMap((x) => x.nodes.map((n) => `${n.target} ${n.any[0]?.data?.contrastRatio}`))); }, [behind, scope]);
  say(await p.evaluate(() => document.documentElement.classList.contains('night')) === (hour === 18) && !v.length, `${width} at ${hour}:00: text contrast on the layers ${v.length ? v.slice(0, 8).join('; ') : 'ok'}`); await p.close();
}
// The text card and the control bar fit on the screen together and leave most of the city free.
for (const [width, height, path] of [[1024, 768, '/'], [1280, 720, '/et/'], [1440, 900, '/'], [1440, 900, '/et/']]) {
  const p = await b.newPage({ viewport: { width, height }, reducedMotion: 'reduce' }); await p.goto(base + path); await p.click('#mode'); await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 });
  for (const scene of ['time', 'ride', 'below', 'decide']) {
    const r = await p.evaluate((n) => { const s = document.querySelector(`.scene[data-scene=${n}]`); scrollTo({ top: s.offsetTop + 100, behavior: 'instant' }); const [a, b] = ['.card', '.dock'].map((q) => s.querySelector(q).getBoundingClientRect()); return { ok: a.top >= 60 && a.bottom < b.top && b.bottom <= innerHeight, share: Math.round((a.width * a.height + b.width * b.height) / innerWidth / innerHeight * 100) }; }, scene);
    say(r.ok && r.share <= 38, `${width}x${height} ${path} ${scene}: card and bar fit and cover ${r.share}%`);
  } await p.close();
}
{ // Keyboard: every focusable element is reachable, and the controls respond.
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); await p.goto(base + '/?3d=1'); await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 });
  await p.focus('#hand'); const a = await p.getAttribute('#hand', 'aria-valuenow'); await p.keyboard.press('ArrowRight'); say(a !== await p.getAttribute('#hand', 'aria-valuenow'), 'dial moves with arrow keys');
  await p.focus('#b-h'); const t = await p.textContent('[data-out=after]'); for (let i = 0; i < 20; i++) await p.keyboard.press('ArrowLeft'); say(t !== await p.textContent('[data-out=after]'), `lower building changes the result (${t} to ${await p.textContent('[data-out=after]')})`);
  say(/2026|\d+ m/.test(await p.textContent('#scenario')) && (await p.getAttribute('#scenario a', 'href')).includes('b='), 'the chosen scenario is offered as an attachment with a link');
  await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, document.querySelector('#decide').offsetTop + 150); }); await p.waitForTimeout(2500);
  const at = () => p.inputValue('#b-x'), x0 = await at(), y0 = await p.evaluate(() => scrollY); await p.mouse.move(900, 500); await p.mouse.down(); await p.mouse.move(1000, 450, { steps: 4 }); await p.mouse.up(); say(x0 !== await at(), `dragging moves the block (${x0} to ${await at()})`);
  { // Picking the block up by its side must not make it jump, and its label stays with it.
    await p.waitForTimeout(1200); const c = await p.evaluate(() => { const b = window.__city.st.block; return window.__city.api.project([b.x, b.y, b.h * .7]); }), u = await at();
    await p.mouse.move(c.x, c.y); await p.mouse.down(); await p.mouse.up(); say(u === await at() && await p.isVisible('.tag.yours'), `picking up the block leaves it in place (${u} to ${await at()}), label shown`);
  }
  await p.mouse.wheel(0, 300); await p.waitForTimeout(600); say(await p.evaluate(() => scrollY) > y0, 'the wheel scrolls the page while over the model');
  await p.focus('.skip'); const seen = new Set(); let last; for (let i = 0; i < 120; i++) { last = await p.evaluate(() => { const e = document.activeElement; if (!e.dataset.n) e.dataset.n = String(Math.random()); return e.dataset.n; }); if (seen.has(last)) break; seen.add(last); await p.keyboard.press('Tab'); }
  const total = await p.evaluate(() => [...document.querySelectorAll('a[href],button,input,textarea,[tabindex="0"]')].filter((e) => e.tabIndex >= 0 && e.checkVisibility()).length); say(seen.size >= total - 4, `Tab reaches ${seen.size} stops of ${total} focusable elements (radio groups count once)`);
  await p.close();
}
{ // On a phone the model stays visible, and in the right scene, while its controls are used.
  const p = await b.newPage({ viewport: { width: 375, height: 760 } }); await p.goto(base + '/?3d=1'); await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 });
  await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
  for (const [sel, scene] of [['#hand', 'time'], ['#day', 'time'], ['[name=weather]', 'time'], ['#ride-hour', 'ride'], ['[data-lens=y]', 'below'], ['#wiper', 'decide'], ['#b-h', 'decide'], ['#b-r', 'decide'], ['#reset', 'decide']]) {
    await p.evaluate((s) => { const d = document.querySelector(s).closest('details'); if (d) d.open = true; }, sel); await p.focus(sel); await p.waitForTimeout(1500);
    const r = await p.evaluate((s) => { const q = document.querySelector(s).getBoundingClientRect(); return { at: document.body.dataset.at, top: Math.round(q.top), bottom: Math.round(q.bottom), z: getComputedStyle(document.querySelector('#city')).zIndex }; }, sel);
    say(r.at === scene && r.z === '3' && r.top >= 334 && r.bottom <= 760, `phone: ${sel} sits below the visible model (scene ${r.at}, ${r.top} to ${r.bottom})`);
  }
  await p.close();
}
{ // The opening moves the sun from morning to the chosen hour, and stops as soon as the visitor takes over.
  const p = await b.newPage({ viewport: { width: 500, height: 400 } }), hour = () => p.evaluate(() => window.__city.st.hour); await p.goto(base + '/?3d=1'); await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 });
  const h0 = await hour(); await p.waitForTimeout(1500); const h1 = await hour(); say(h1 > h0, `the sun rises during the opening (${h0.toFixed(2)} to ${h1.toFixed(2)})`);
  await p.focus('#hero-hour'); await p.keyboard.press('Home'); await p.waitForTimeout(800); say(await hour() === 0, 'the opening gives way to the visitor'); await p.close();
}
{ // Traffic moves, can be paused, stops when hidden behind the page, and stays still with reduced motion.
  const p = await b.newPage({ viewport: { width: 500, height: 600 } }); await p.goto(base + '/?3d=1&t=17'); await p.waitForFunction(() => window.__city.api?.traffic, null, { timeout: 60000 });
  const clock = () => p.evaluate(() => window.__city.api.traffic.time), runs = async () => { const t = await clock(); await p.waitForTimeout(2500); return await clock() > t; };
  say(await runs(), 'traffic moves'); await p.click('.mode [data-traffic]'); await p.waitForTimeout(600); say(!await runs(), 'pausing stops the traffic'); await p.click('.mode [data-traffic]');
  await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, document.querySelector('#services').offsetTop + 100); }); await p.waitForTimeout(3000); say(!await runs(), 'traffic stops while the model is covered'); await p.close();
  const r = await b.newPage({ viewport: { width: 1000, height: 600 } }); await r.goto(base + '/?3d=1&b=50,-144,34,24,60,0#decide'); await r.waitForFunction(() => window.__city.api?.traffic, null, { timeout: 60000 });
  await r.waitForFunction(() => document.querySelector('[data-out=streets]').textContent, null, { timeout: 15000 }); say(await r.evaluate(() => window.__city.api.traffic.net.edges.some((e) => e.closed)), 'a building on a street closes it and says so'); await r.close();
  const q = await b.newPage({ viewport: { width: 500, height: 600 }, reducedMotion: 'reduce' }); await q.goto(base + '/'); await q.click('#mode'); await q.waitForFunction(() => window.__city.api?.traffic, null, { timeout: 60000 }); await q.waitForTimeout(800);
  const t = await q.evaluate(() => window.__city.api.traffic.time); await q.waitForTimeout(1500); say(t === await q.evaluate(() => window.__city.api.traffic.time) && await q.isVisible('.mode [data-traffic]'), 'reduced motion: cars stand still until asked'); await q.close();
}
{ // The bike ride rolls on at eye level, stops with the pause button, and stands still with reduced motion.
  const eye = (p) => p.evaluate(() => window.__city.api.cam.position.toArray()), far = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const p = await b.newPage({ viewport: { width: 500, height: 600 }, reducedMotion }); await p.goto(base + '/?3d=1'); if (reducedMotion === 'reduce') await p.click('#mode'); await p.waitForFunction(() => window.__city.api?.traffic, null, { timeout: 60000 });
    await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, document.querySelector('[data-scene=ride]').offsetTop + (matchMedia('(prefers-reduced-motion: reduce)').matches ? 100 : 300)); }); await p.waitForFunction(() => window.__city.api.cam.position.y < 2, null, { timeout: 30000 }); await p.waitForTimeout(2500);
    const a = await eye(p); await p.waitForTimeout(2000); const m = far(a, await eye(p));
    if (reducedMotion === 'reduce') say(m === 0, 'reduced motion: the ride stands still'); else { say(m > 1, `the ride moves (${m.toFixed(1)} m)`); await p.click('[data-scene=ride] [data-traffic]'); await p.waitForTimeout(6000); const c = await eye(p); await p.waitForTimeout(1500); say(far(c, await eye(p)) < .05, 'pausing stops the ride'); }
    await p.close();
  }
}
{ // The credits are the last line of the page and never float. Nothing loads from YouTube before a visitor presses play.
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } }), outside = []; p.on('request', (r) => { if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
  await p.route('https://www.youtube-nocookie.com/**', (r) => r.fulfill({ body: '<title>video</title>', contentType: 'text/html' }));
  await p.goto(base + '/'); say(await p.evaluate(() => { const c = document.querySelector('.credits'), r = c.getBoundingClientRect(); return getComputedStyle(c).position === 'static' && /Maa- ja Ruumiamet.*OpenStreetMap.*ODbL.*Overture/.test(c.textContent) && ['geoportaal.maaruum.ee', 'openstreetmap.org/copyright', 'opendatacommons.org', '/city/tallinn.json'].every((u) => c.innerHTML.includes(u)) && !document.querySelector('a[href*="/data/"]') && document.body.scrollHeight - r.bottom - scrollY < 40 && r.top > innerHeight; }), 'credits close the page and do not float');
  await p.goto(base + '/work/'); await p.evaluate(async () => { for (const i of document.images) { i.loading = 'eager'; await i.decode(); } }); say(await p.evaluate(() => document.querySelectorAll('.cards img').length === 6), 'every project shows its image');
  for (const path of ['/', '/et/services/']) { await p.goto(base + path); const c = await p.evaluate(async () => { const a = [...document.querySelectorAll('.cards.services a')]; for (const i of document.querySelectorAll('.cards.services img')) { i.loading = 'eager'; await i.decode(); } const size = (q) => new Set(a.map((e) => { const r = (q ? e.querySelector(q) : e).getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; })).size; return [a.length, size('img'), new Set(a.map((e) => getComputedStyle(e.querySelector('h2,h3')).fontSize)).size, new Set(a.map((e) => e.querySelector('img').src)).size]; }); say(c.join() === '6,1,1,6', `${path} shows six services alike, each with its own picture (${c})`); }
  await p.goto(base + '/work/city-navigation-twin/'); const before = outside.length; await p.click('[data-video]'); await p.waitForSelector('iframe.video'); say(!before && outside.every((u) => u.startsWith('https://www.youtube-nocookie.com/embed/')) && outside.length > 0, 'videos load only after play is pressed'); await p.close();
}
{ // The form reports success only on a confirmed reply.
  const p = await b.newPage(); let reply = { status: 503, body: '{"ok":false}' }, sent; await p.route('**/api/contact', (r) => { sent = r.request().postDataJSON(); r.fulfill({ contentType: 'application/json', ...reply }); });
  await p.goto(base + '/contact/'); await p.click('#enquiry button[type=submit]'); say(await p.evaluate(() => document.activeElement.id === 'f-name') && !sent, 'empty form is stopped, focus moves to the first problem');
  await p.fill('#f-name', 'Test'); await p.fill('#f-email', 'test@example.com'); await p.fill('#f-message', 'Hello'); await p.click('#enquiry button[type=submit]'); await p.waitForSelector('.status.bad'); say(true, 'failed delivery shows an error');
  say(typeof sent.elapsed === 'number' && sent.company_url === '', 'request carries the spam-check fields');
  reply = { status: 200, body: '{"ok":true}' }; await p.click('#enquiry button[type=submit]'); await p.waitForSelector('.status.good'); say(true, 'confirmed delivery shows success'); await p.close();
}
{ // The About us link in the footer lands on that section, also after the 3D model has made the page longer.
  for (const [from, to] of [['/work/', '/?3d=1#about'], ['/et/services/', '/et/?3d=1#about']]) {
    const p = await b.newPage({ viewport: { width: 1000, height: 700 } }); await p.goto(base + from); say(await p.getAttribute('footer a[href$="#about"]', 'href') === to.replace('?3d=1', ''), `${from}: footer links to About us`);
    await p.goto(base + to); await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 }); await p.waitForTimeout(1500);
    const top = await p.evaluate(() => document.querySelector('#about').getBoundingClientRect().top); say(Math.abs(top - 128) < 3, `${to}: About us is in view (${Math.round(top)} px)`); await p.close();
  }
}
{ // Without WebGL the page stays complete.
  const p = await b.newPage(); await p.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a); }; });
  await p.goto(base + '/'); await p.waitForFunction(() => document.querySelector('#mode-text').textContent.length > 0); say(await p.isVisible('.hero .still img') && await p.isVisible('.compare') && !(await p.isVisible('#dial')), 'no WebGL: stills and text shown, model controls hidden'); await p.close();
}
await b.close(); console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
