// Renders the still images used before the 3D loads, with reduced motion, and without WebGL.
// Usage: npm run build && npx astro preview &  then  node tools/stills.mjs   (needs playwright and python3 with pillow)
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const shots = {
  arrival: ['arrival', '2026-12-21', 13.5], dec: ['time', '2026-12-21', 13.5], mar: ['time', '2026-03-20', 13.5], jun: ['time', '2026-06-21', 13.5],
  below: ['below', '2026-12-21', 13.5], ride: ['ride', '2026-06-21', 15], decide: ['decide', '2026-12-26', 13.25], contact: ['contact', '2026-12-21', 16.1], dusk: ['dusk', '2026-12-21', 15.9],
};
const only = process.argv.slice(2); mkdirSync('public/stills', { recursive: true });
const run = async (small) => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const [w, h] = small ? [800, 1000] : [1600, 900], p = await b.newPage({ viewport: { width: w, height: h }, reducedMotion: 'reduce', deviceScaleFactor: 1.5 });
  await p.goto('http://localhost:4321/'); await p.click('#mode'); await p.waitForFunction(() => document.documentElement.classList.contains('live'), null, { timeout: 60000 });
  await p.waitForFunction(() => window.__city.api.traffic, null, { timeout: 20000 });
  for (const [name, [scene, d, t]] of Object.entries(shots)) {
    if (only.length && !only.includes(name)) continue;
    const url = await p.evaluate(({ scene, d, t, small }) => {
      const c = window.__city, a = c.api, [y, m, day] = d.split('-').map(Number); c.st.date = { y, m, d: day }; c.st.hour = t; c.light();
      a.setLens(scene === 'below' ? c.st.lens : null); a.setBlock(scene === 'decide' ? c.st.block : null); a.setPin(scene === 'decide' ? [385.4, 196.6, 10] : null);
      const q = scene === 'dusk' ? { eye: [330, 95, -40], at: [-80, 30, -250], fov: 40 } : scene === 'ride' ? { ...c.POSES.ride, ...c.ride(172) } : c.POSES[scene]; a.setCamera(small ? { ...q, shift: scene === 'arrival' ? [0, .16] : [0, 0] } : q); a.render(0); return a.canvas.toDataURL('image/png');
    }, { scene, d, t, small });
    const py = `import sys,io,base64\nfrom PIL import Image\ni=Image.open(io.BytesIO(base64.b64decode(sys.stdin.read()))).convert('RGB').resize((${w},${h}),Image.LANCZOS)\ni.save('public/stills/${name}${small ? '-s' : ''}.webp',quality=${small ? 58 : 68},method=6)\n${name === 'arrival' && !small ? "i.crop((0,30,1600,870)).resize((1200,630)).save('public/stills/og.jpg',quality=82)" : ''}`;
    execFileSync('python3', ['-c', py], { input: url.split(',')[1] });
  }
  await b.close();
};
await Promise.all([run(false), run(true)]);
