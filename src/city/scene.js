import * as T from 'three';
import { decode, buildCity, flat, ribbon, zebra, blockRing } from './geo.js';
import { sunVector } from './sun.js';
import { along } from './traffic.js';

const NIGHT = '#071320', ACCENT = '#ff6b2c';
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Shared uniforms: every surface in the model reads the same scenario. */
const U = {
  uAO: { value: null }, uReveal: { value: 0 }, uSnow: { value: 0 }, uNight: { value: 0 }, uSun: { value: new T.Vector3(0, 1, 0) },
  uLens: { value: new T.Vector3(0, 0, 0) }, uBox: { value: new T.Vector4(0, 0, 1, 1) }, uBoxH: { value: new T.Vector2(0, 0) },
  uWipe: { value: 0 }, uWidth: { value: 1 }, uAccent: { value: new T.Color(ACCENT) }, uDirect: { value: 1 }, uTime: { value: 0 },
  uSky: { value: new T.Color() }, uHaze: { value: new T.Color() }, uGlow: { value: new T.Color() },
};
const HEAD = `
varying vec3 vP; uniform sampler2D uAO; uniform float uReveal,uSnow,uNight,uWipe,uWidth,uDirect,uTime; uniform vec3 uSun,uLens,uAccent,uSky,uHaze,uGlow; uniform vec4 uBox; uniform vec2 uBoxH;
float sweep(){ return dot(vP.xz, vec2(.82,-.57)) + 40.*sin(vP.z*.013) - uReveal; }
bool inLens(){ return uLens.z>0. && distance(vP.xz,uLens.xy)<uLens.z; }
// Exact shadow of the proposed block: one ray against one rotated box.
float blockShadow(vec3 n){
  if(uBoxH.x<=0. || gl_FragCoord.x<uWipe*uWidth) return 0.;
  float c=cos(uBoxH.y), s=sin(uBoxH.y); vec3 o=vP+n*.4; o.xz-=uBox.xy;
  vec3 p=vec3(c*o.x-s*o.z, o.y, s*o.x+c*o.z), d=vec3(c*uSun.x-s*uSun.z, uSun.y, s*uSun.x+c*uSun.z);
  vec3 h=vec3(uBox.z*.5, uBoxH.x*.5, uBox.w*.5); p.y-=h.y;
  vec3 i=1./(d+vec3(1e-6)), a=(-h-p)*i, b=(h-p)*i, lo=min(a,b), hi=max(a,b);
  float t0=max(max(lo.x,lo.y),lo.z), t1=min(min(hi.x,hi.y),hi.z);
  return (t1>max(t0,.3)) ? 1. : 0.;
}`;
const CUT = {
  solid: 'if(sweep()>0.||inLens())discard;', trees: 'if(sweep()>0.||inLens())discard;', cars: 'if(sweep()>0.||inLens())discard;', tram: 'if(sweep()>0.||inLens())discard;', ground: 'if(inLens())discard;', lawn: 'if(inLens())discard;', lines: 'float sw=sweep(); if(sw>420.||(sw<-60.&&!inLens()))discard;',
  points: 'if(sweep()<60.)discard;', water: 'if(inLens())discard;', block: 'if(gl_FragCoord.x<uWipe*uWidth)discard;', below: 'if(!inLens())discard;', none: '',
};
/** Buildings: a shade of their own, muted tiles on pitched roofs, and rows of windows by day and night. */
const FACADE = `
  float far=distance(vP,cameraPosition); diffuseColor.rgb*=mix(vec3(.86,.9,.97),vec3(1.08,1.04,.98),vTone);
  float tiles=smoothstep(.3,.45,wn.y)*(1.-smoothstep(.93,.97,wn.y)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.42,.25,.23)*mix(.8,1.2,vTone),tiles*.4*(1.-uSnow));
  float pane=0.,litPane=0.;
  if(abs(wn.y)<.3&&vP.y>1.5){ vec2 g=vec2(dot(vP.xz,normalize(vec2(-wn.z,wn.x)+1e-5))/3.4,vP.y/3.3),id=floor(g),c=fract(g);
    float r=fract(sin(dot(id+floor(vP.xz/40.),vec2(12.99,78.23)))*43758.5);
    pane=step(.28,c.x)*step(c.x,.72)*step(.3,c.y)*step(c.y,.78); float soft=smoothstep(350.,1100.,far);
    litPane=mix(pane*step(.68,r),.05,soft)*uNight*.85; pane=mix(pane,.21,smoothstep(280.,800.,far)); }
  diffuseColor.rgb*=mix(vec3(1.),vec3(.42,.5,.6),pane*(1.-uNight*.5));`;
/** Grass: broad, soft patches of lighter and darker green. */
const LAWN = 'diffuseColor.rgb*=1.+.09*sin(vP.x*.071+2.*sin(vP.z*.043))*sin(vP.z*.083+1.7*sin(vP.x*.037))+vec3(.05,.03,-.03)*sin(vP.x*.19+vP.z*.15);';
/** Water: ripples, the sky mirrored at a low angle, and the sun's path. */
const WATER = `
  float d=distance(vP,cameraPosition), calmer=1.-smoothstep(200.,1000.,d); vec2 w=vP.xz;
  vec2 r=vec2(sin(w.x*.21+w.y*.13+uTime*.9)+sin(w.x*.47-w.y*.31-uTime*1.3)*.6, sin(w.y*.24-w.x*.11+uTime*.8)+sin(w.y*.53+w.x*.37+uTime*1.1)*.6);
  vec3 wn=normalize(vec3(r.x*.03*calmer,1.,r.y*.03*calmer)), eye=normalize(cameraPosition-vP), back=reflect(-eye,wn);
  float f=.05+.5*pow(1.-max(dot(eye,wn),0.),3.); outgoingLight=mix(outgoingLight*.8,mix(uHaze,uSky,clamp(back.y*1.6,0.,1.)),f);
  outgoingLight+=uGlow*(pow(max(dot(back,uSun),0.),90.)*1.4+pow(max(dot(back,uSun),0.),12.)*.18)*uDirect;`;
function patch(m, cut, lit = false) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
varying vec3 vP;${cut === 'solid' ? 'attribute float tone; varying float vTone;' : ''}`).replace('#include <begin_vertex>', `#include <begin_vertex>${cut === 'solid' ? '\nvTone=tone;' : ''}
#ifdef USE_INSTANCING
vP=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
#else
vP=(modelMatrix*vec4(position,1.)).xyz;
#endif`);
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\n' + HEAD + (cut === 'solid' ? 'varying float vTone;' : '')).replace('void main() {', 'void main() {' + CUT[cut]);
    if (lit) f = f
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wn=normalize(cross(dFdx(vP),dFdy(vP))); if(dot(wn,cameraPosition-vP)<0.)wn=-wn; ${cut === 'solid' ? FACADE : cut === 'lawn' ? LAWN : ''}
        float up=smoothstep(.45,.8,wn.y); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.93,.96,1.),up*uSnow*.92);`)
      .replace('#include <aomap_fragment>', `
        vec2 q=(vP.xz+wn.xz*4.)/2048.+.5; float ao=texture2D(uAO,vec2(q.x,1.-q.y)).r; ao=mix(1.,ao,step(abs(q.x-.5),.49)*step(abs(q.y-.5),.49));
        ao=mix(max(ao,mix(.5,.25,uNight)),1.,up>.5&&vP.y>1.7?1.:smoothstep(0.,32.,vP.y));
        reflectedLight.indirectDiffuse*=ao;
        float bs=blockShadow(wn); vec3 lost=reflectedLight.directDiffuse*bs; reflectedLight.directDiffuse-=lost;
        reflectedLight.indirectDiffuse+=uAccent*dot(lost,vec3(.45))*uDirect;`)
      .replace('#include <emissivemap_fragment>', cut === 'tram' ? 'if(vP.y>1.7&&vP.y<3.1&&abs(wn.y)<.3){ diffuseColor.rgb*=.22; totalEmissiveRadiance+=vec3(1.,.8,.55)*uNight*.75; }' : cut === 'solid' ? 'totalEmissiveRadiance+=vec3(1.,.74,.45)*litPane;' : '');
    if (cut === 'water') f = f.replace('#include <opaque_fragment>', WATER + '\n#include <opaque_fragment>');
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => cut + lit;
  return m;
}
const geometry = (a, normals = true) => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(a, 3)); if (normals) g.computeVertexNormals(); return g; };

export async function createCity(canvas, { base = '/', small = false, onLost } = {}) {
  const load = (n) => fetch(`${base}city/${n}.json`).then((r) => { if (!r.ok) throw new Error('city data ' + r.status); return r.json(); });
  const [map, homes, ao] = await Promise.all([load('tallinn'), load('buildings'),
    new T.TextureLoader().loadAsync(base + 'city/ao.webp'),
  ]);
  // Short pauses between the heavy steps keep the page responsive on phones.
  const rest = () => new Promise((r) => setTimeout(r));
  const city = decode(map, homes); await rest();
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12; renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onLost?.(); });
  ao.flipY = true; ao.colorSpace = T.NoColorSpace; U.uAO.value = ao;

  const scene = new T.Scene(); scene.fog = new T.Fog(NIGHT, 900, 3200);
  const cam = new T.PerspectiveCamera(30, 1, 2, 9000);
  const lambert = (color, extra) => new T.MeshLambertMaterial({ color, ...extra });
  const mesh = (tri, m, cast = false) => { const o = new T.Mesh(geometry(tri), m); o.castShadow = cast; o.receiveShadow = true; o.frustumCulled = false; scene.add(o); return o; };
  /** Mapped trees: broad crowns built from a few rounded clumps, and some firs. Kind, size and shade are made up. */
  const plant = (list) => {
    const kind = (i) => i * 7919 % 97 / 97, shade = (i) => i * 104729 % 89 / 89, fir = (i) => i * 6151 % 100 < 22, crowns = new T.Group(), dummy = new T.Object3D();
    // Light from the middle of the crown outwards makes the clumps read as one soft mass; the underside is darker.
    const leaves = (parts, y0, y1) => {
      const pos = [], nor = [], col = [], v = new T.Vector3(), mid = (y0 + y1) / 2;
      for (const g of parts) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); pos.push(v.x, v.y, v.z); const k = .68 + .46 * smooth(y0, y1, v.y); col.push(k * .96, k, k * .92); v.y -= mid - .25; v.normalize(); nor.push(v.x, v.y, v.z); } }
      const g = new T.BufferGeometry(); for (const [n, a] of [['position', pos], ['normal', nor], ['color', col]]) g.setAttribute(n, new T.Float32BufferAttribute(a, 3)); return g;
    };
    const clump = (x, y, z, r) => { const g = new T.IcosahedronGeometry(r, 0); return g.rotateX(x * 3 + 1).rotateY(z * 4 + y).scale(1, .9, 1).translate(x, y, z); };
    const broad = leaves(small ? [clump(-.3, -.12, .16, .82), clump(.36, .2, -.18, .78)] : [clump(-.42, -.16, .2, .74), clump(.44, -.06, .16, .7), clump(-.02, .02, -.46, .7), clump(.02, .5, .04, .72)], -.9, 1.15);
    const cone = (y, r, h) => new T.ConeGeometry(r, h, 7, 1, true).toNonIndexed().rotateY(y * 2).translate(0, y, 0), needles = leaves([cone(-.35, .82, 1.3), cone(.3, .64, 1.2), cone(.95, .42, 1.1)], -1, 1.5);
    const trunk = new T.CylinderGeometry(.2, .32, 3.6, 5, 1, true).toNonIndexed();
    const make = (geo, ids, colour, place) => {
      const o = new T.InstancedMesh(geo, patch(lambert(0xffffff, { vertexColors: !!geo.attributes.color }), 'trees', true), ids.length); o.castShadow = o.receiveShadow = true; o.frustumCulled = false;
      ids.forEach((id, n) => { const [x, y] = list[id], s = 2.7 + kind(id) * 2; dummy.position.set(x, 0, -y); dummy.scale.set(1, 1, 1); dummy.rotation.y = kind(id) * 6; place(s); dummy.updateMatrix(); o.setMatrixAt(n, dummy.matrix); o.setColorAt(n, colour(id)); }); return o;
    };
    const all = list.map((_, i) => i), c = new T.Color(), pick = (set) => (i) => { const t = shade(i) * (set.length - 1), k = Math.floor(t); return c.copy(set[k]).lerp(set[Math.min(set.length - 1, k + 1)], t - k); }, set = (...a) => a.map((h) => new T.Color(h));
    crowns.add(make(broad, all.filter((i) => !fir(i)), pick(set('#55915a', '#6fa65a', '#90b565', '#5f9c66')), (s) => { dummy.position.y = 2.7 + s * .95; dummy.scale.set(s * 1.05, s * 1.12, s * 1.05); }));
    crowns.add(make(needles, all.filter(fir), pick(set('#35735a', '#437f5f', '#4d8864')), (s) => { dummy.position.y = 1.6 + s * 1.3; dummy.scale.set(s, s * 1.45, s); }));
    scene.add(crowns, make(trunk, all, () => c.set('#7a6350'), () => { dummy.position.y = 1.8; })); return crowns;
  };
  /** Mapped street lamps: a pool of light on the ground after dark. */
  const light = (list) => {
    const o = new T.InstancedMesh(new T.PlaneGeometry(34, 34).rotateX(-Math.PI / 2), new T.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
      vertexShader: 'varying vec3 vP; varying vec2 q; void main(){ q=position.xz/17.; vP=(instanceMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }',
      fragmentShader: HEAD + `varying vec2 q; void main(){ ${CUT.cars} float r=dot(q,q); if(r>1.)discard; gl_FragColor=vec4(vec3(1.,.66,.34)*(exp(-r*6.)*.15+exp(-r*300.)*.9)*(1.-r)*uNight*mix(1.,.4,smoothstep(700.,2400.,distance(vP,cameraPosition))),1.);
        #include <colorspace_fragment>
      }` }), list.length), m = new T.Matrix4();
    list.forEach(([x, y], i) => o.setMatrixAt(i, m.makeTranslation(x, .5, -y))); o.frustumCulled = false; o.renderOrder = 2; scene.add(o); return o;
  };
  const g = buildCity(city.buildings, small ? 28 : 14); await rest();
  const homesMesh = mesh(g.tri, patch(lambert(0xf6f4f0, { side: T.DoubleSide }), 'solid', true), true); homesMesh.geometry.setAttribute('tone', new T.Float32BufferAttribute(g.tone, 1));
  // The sky follows the camera: haze at the horizon, a deeper colour above, and a glow around the sun.
  const sky = new T.Mesh(new T.SphereGeometry(8000, 32, 24), new T.ShaderMaterial({ uniforms: U, side: T.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
    fragmentShader: HEAD + `void main(){ vec3 d=normalize(vP); float up=max(d.y,0.), near=max(dot(normalize(vec3(d.x,0.,d.z)+1e-5),normalize(vec3(uSun.x,0.,uSun.z))),0.);
      vec3 c=mix(uHaze,uSky,1.-exp(-up*5.5)); c+=uGlow*(pow(near,5.)*exp(-up*9.)*smoothstep(0.,.05,up)*.55+pow(max(dot(d,uSun),0.),700.)*2.)*uDirect;
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }` })); sky.frustumCulled = false; sky.renderOrder = -1; scene.add(sky);
  await rest(); const ground = []; flat([[[-8000, -8000], [8000, -8000], [8000, 8000], [-8000, 8000]]], 0, ground); mesh(ground, patch(lambert(0x679cb4), 'ground', true));
  const layer = (color, list, y, fn, offset, cut = 'ground') => { const t = []; list.forEach((p) => fn(p, y, t)); return mesh(t, patch(lambert(color, { polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset }), cut, true)); };
  const lawn = layer(0x86c158, city.green, .1, (p, y, t) => flat(p, y, t), -1, 'lawn');
  layer(0x98bfcf, [...city.plaza.map((p) => ({ flat: p })), ...city.road.filter((r) => r.w >= 7)], .15, (r, y, t) => r.flat ? flat(r.flat, y, t) : ribbon(r.p, r.w + 6, y, t), -1.5);
  layer(0x3f6b80, city.road, .2, (r, y, t) => ribbon(r.p, r.w, y, t), -2);
  layer(0xf2f5f8, city.crossing, .24, zebra, -2.6);
  const waterMesh = layer(0x244058, city.water, .3, (p, y, t) => flat(p, y, t), -3);
  waterMesh.material = patch(lambert(0x0f4f68, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 'water');
  await rest(); const crowns = plant(city.tree), lamps = light(city.lamp);

  await rest(); const lines = new T.LineSegments(geometry(g.line, false), patch(new T.LineBasicMaterial({ color: 0x8fb9da, transparent: true, opacity: .5 }), 'lines'));
  const points = new T.Points(geometry(g.pts, false), patch(new T.PointsMaterial({ color: 0xbfe0f5, size: 1.5, sizeAttenuation: false, transparent: true, opacity: .75 }), 'points'));
  lines.frustumCulled = points.frustumCulled = false; scene.add(lines, points);

  // Below the street. Network routes are generated along real streets, for illustration only.
  const NET = { water: [0x3fb4f5, 4, -4, .8], heat: [0xff9c6b, -4, -5, 1.2], sewer: [0x8796a6, 0, -8.5, 1.7], power: [0xf4dc62, 8, -2, .5], data: [0xb39bff, -8, -2, .45] };
  const below = new T.Group(), nets = {}; scene.add(below);
  const tube = (list, color, off, y, r) => {
    const t = [];
    for (const p of list) for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1) continue;
      const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l, at = (q, k) => { const w = k * Math.PI / 3; return [q[0] + nx * (off + Math.cos(w) * r), y + Math.sin(w) * r, -(q[1] + ny * (off + Math.cos(w) * r))]; };
      for (let k = 0; k < 6; k++) t.push(...at(a, k), ...at(b, k), ...at(b, k + 1), ...at(a, k), ...at(b, k + 1), ...at(a, k + 1));
    }
    const o = new T.Mesh(geometry(t), patch(lambert(color, { emissive: color, emissiveIntensity: .3, side: T.DoubleSide }), 'below')); o.frustumCulled = false; below.add(o); return o;
  };
  const streets = city.road.filter((r) => r.w >= 7).map((r) => r.p);
  for (const [k, [c, off, y, r]] of Object.entries(NET)) { nets[k] = tube(streets, c, off, y, r); await rest(); }
  nets.tram = tube(city.tram, 0xffffff, 0, .7, .55); nets.cycle = tube(city.cycle, 0x7fe0c0, 0, .7, .45);
  const pit = new T.Mesh(new T.CircleGeometry(1, 64).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0x0b1b2b, fog: false })); pit.position.y = -11; below.add(pit);
  const wall = new T.Mesh(new T.CylinderGeometry(1, 1, 11, 72, 1, true).translate(0, -5.5, 0), new T.MeshBasicMaterial({ color: 0x16293d, side: T.BackSide, fog: false })); below.add(wall);
  const rim = new T.Mesh(new T.RingGeometry(1, 1.012, 96).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0xeef4fa, fog: false })); rim.position.y = .9; below.add(rim); below.visible = false;

  // The proposal, and the window it is tested against.
  const block = new T.Mesh(new T.BoxGeometry(1, 1, 1).translate(0, .5, 0), patch(lambert(0xff7a3f, { emissive: ACCENT, emissiveIntensity: .16 }), 'block')); block.receiveShadow = true; block.visible = false;
  block.add(new T.LineSegments(new T.EdgesGeometry(block.geometry), patch(new T.LineBasicMaterial({ color: 0xffd9c6 }), 'block'))); scene.add(block);
  const pin = new T.Mesh(new T.SphereGeometry(2.2, 16, 12), new T.MeshBasicMaterial({ color: 0xffffff, fog: false, depthTest: false })); pin.renderOrder = 5; pin.visible = false; scene.add(pin);

  // Falling snow: a fixed cloud of points around the camera target.
  const N = small ? 900 : 2200, fl = new Float32Array(N * 3); for (let i = 0; i < N * 3; i++) fl[i] = (Math.random() - .5) * (i % 3 === 1 ? 420 : 1100);
  const flakes = new T.Points(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(fl, 3)), new T.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: .75, fog: false })); flakes.frustumCulled = false; flakes.visible = false; scene.add(flakes);

  const sun = new T.DirectionalLight(0xffffff, 3); sun.castShadow = true; const sz = Math.min(4096, renderer.capabilities.maxTextureSize); sun.shadow.mapSize.set(sz, sz);
  Object.assign(sun.shadow.camera, { left: -950, right: 950, top: 950, bottom: -950, near: 100, far: 5000 }); sun.shadow.bias = -.0004; sun.shadow.radius = 1.6; sun.shadow.normalBias = 2; sun.target.position.set(80, 0, -20);
  const hemi = new T.HemisphereLight(0x9cc0e6, 0x2a3a4c, 2); scene.add(sun, sun.target, hemi);

  // Traffic: one instanced car body, and one instanced patch of light per car that shares the same positions.
  let traffic = null, cars, glow, crowd, closed, moveCars = () => {};
  const addTraffic = (sim) => {
    const N = sim.max, t = [], quad = (...p) => { for (const i of [0, 1, 2, 0, 2, 3]) t.push(...p[i]); };
    const hull = (x0, x1, y0, y1, w, x2 = x0, x3 = x1, w2 = w) => { // a box that may taper towards the roof
      const a = [[x0, y0, -w], [x1, y0, -w], [x1, y0, w], [x0, y0, w]], b = [[x2, y1, -w2], [x3, y1, -w2], [x3, y1, w2], [x2, y1, w2]];
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(a[i], b[i], b[j], a[j]); } quad(b[3], b[2], b[1], b[0]);
    };
    // Car: painted body with sloping ends, dark glass under a painted roof, wheels, and a dark patch below that grounds it.
    const parts = [], part = (k, build) => { const n = t.length; build(); for (let i = n; i < t.length; i += 3) parts.push(...k); };
    part([.1, .13, .16], () => { quad([-2.85, .04, 1.22], [2.85, .04, 1.22], [2.85, .04, -1.22], [-2.85, .04, -1.22]); for (const x of [-1.75, 1.75]) hull(x - .46, x + .46, .06, .78, 1.24, x - .3, x + .3); });
    part([1, 1, 1], () => { hull(-2.75, 2.8, .36, .78, 1.12, -2.85, 2.9, 1.2); hull(-2.85, 2.9, .78, 1.2, 1.2, -2.7, 2.45, 1.04); });
    part([.13, .19, .25], () => hull(-2.35, 1.35, 1.2, 1.78, 1.02, -1.7, .45, .84));
    part([1.06, 1.06, 1.06], () => hull(-1.75, .5, 1.78, 1.88, .86, -1.6, .35, .76));
    const body = geometry(t); body.setAttribute('color', new T.Float32BufferAttribute(parts, 3));
    cars = new T.InstancedMesh(body, patch(new T.MeshPhongMaterial({ side: T.DoubleSide, vertexColors: true, specular: 0x6f7a84, shininess: 70 }), 'cars', true), N); cars.instanceMatrix.setUsage(T.DynamicDrawUsage);
    const paint = ['#f4f6f8', '#d3dae0', '#2f6db3', '#f4f6f8', '#3b4652', '#c23b3b', '#93a0ac', '#1f8078', '#e6c552'].map((c) => new T.Color(c)); for (let i = 0; i < N; i++) cars.setColorAt(i, paint[i * 7919 % 97 % paint.length]);
    const g = new T.PlaneGeometry(50, 8).rotateX(-Math.PI / 2), speed = new T.InstancedBufferAttribute(new Float32Array(N), 1).setUsage(T.DynamicDrawUsage); g.setAttribute('speed', speed);
    glow = new T.InstancedMesh(g, new T.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
      vertexShader: 'attribute float speed; varying vec3 vP; varying vec2 q; varying float v; void main(){ q=position.xz; v=speed; vec3 p=position; p.y=.6; vP=(modelMatrix*instanceMatrix*vec4(p,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }',
      fragmentShader: HEAD.replace('varying vec3 vP;', 'varying vec3 vP; varying vec2 q; varying float v;') + `
        void main(){ ${CUT.cars}
          float f=q.x-2.6, r=-q.x-2.6, w=q.y*q.y;
          vec3 head=vec3(1.,.9,.72)*step(0.,f)*(exp(-w/(.5+f*.35))*exp(-f/8.)*.9+exp(-w*.7-f*f*.8)*2.2);
          vec3 tail=vec3(1.,.1,.06)*step(0.,r)*(exp(-w*.9)*exp(-r/(1.+v*9.))*1.1+exp(-w*.6-r*r*.8)*2.4);
          float edge=smoothstep(25.,17.,abs(q.x))*smoothstep(4.,2.5,abs(q.y));
          gl_FragColor=vec4((head+tail)*edge*uNight*mix(1.,.35,smoothstep(700.,2200.,distance(vP,cameraPosition))),1.);
          #include <colorspace_fragment>
        }` }), N);
    glow.instanceMatrix = cars.instanceMatrix; glow.renderOrder = 3;
    // People, cyclists and tram cars: one instanced shape each.
    const shape = (n, fill, build, colours) => {
      t.length = 0; build(); const o = new T.InstancedMesh(geometry(t), patch(lambert(0xffffff, { side: T.DoubleSide }), fill, true), n); o.instanceMatrix.setUsage(T.DynamicDrawUsage); o.receiveShadow = true; o.frustumCulled = false;
      const c = colours.map((v) => new T.Color(v)); for (let i = 0; i < n; i++) o.setColorAt(i, c[i % c.length]); scene.add(o); return o;
    };
    const life = sim.life; crowd = life && {
      walk: shape(life.max.walk, 'cars', () => { hull(-.3, .3, 0, 1.5, .4, -.2, .2, .3); hull(-.22, .22, 1.55, 2, .2); }, ['#f1f5f9', '#b9c8d8', '#7e93ab', '#d9c9b4', '#4d6078']),
      bike: shape(life.max.bike, 'cars', () => { hull(-1.1, 1.1, .1, .9, .12); hull(-.35, .35, .9, 2.1, .4, 0, .4, .25); }, ['#7fe0c0', '#e6f7f1', '#5fb99c']),
      tram: shape(life.maxTrams * 3, 'tram', () => { hull(-4.8, 4.8, .3, 3.5, 1.35, -4.8, 4.8, 1.2); }, ['#f4f7fa']),
    };
    for (const m of [cars, glow]) { m.frustumCulled = false; scene.add(m); } cars.receiveShadow = true;
    const q = {}, m = cars.instanceMatrix.array;
    const put = (a, o, x, y, dx, dy, z, up = .1) => { a[o] = dx * z; a[o + 1] = 0; a[o + 2] = -dy * z; a[o + 4] = 0; a[o + 5] = z; a[o + 6] = 0; a[o + 8] = dy * z; a[o + 9] = 0; a[o + 10] = dx * z; a[o + 12] = x; a[o + 13] = up; a[o + 14] = -y; a[o + 15] = 1; };
    const moveCrowd = () => {
      for (const [k, scale] of [['walk', 1.35], ['bike', 1.35]]) { const a = crowd[k].instanceMatrix.array, list = life.who[k], n = Math.min(list.length, life.max[k]); for (let i = 0; i < n; i++) { const p = list[i]; along(p.path, p.s, q); put(a, i * 16, q.x + q.dy * p.side * p.dir, q.y - q.dx * p.side * p.dir, q.dx * p.dir, q.dy * p.dir, scale * Math.max(.01, p.size)); } crowd[k].count = n; crowd[k].instanceMatrix.needsUpdate = true; }
      let n = 0; const a = crowd.tram.instanceMatrix.array; for (const t of life.trams) for (const p of t.at) if (p.on && n < life.maxTrams * 3) put(a, n++ * 16, p.x, p.y, p.dx, p.dy, Math.max(.01, t.size), .2); crowd.tram.count = n; crowd.tram.instanceMatrix.needsUpdate = true;
    };
    moveCars = () => {
      if (crowd) moveCrowd();
      const n = Math.min(N, sim.cars.length);
      for (let i = 0, o = 0; i < n; i++, o += 16) {
        const c = sim.cars[i], z = 1.25 * Math.max(.01, c.size); along(c.path, c.s, q); c.yaw ??= Math.atan2(q.dy, q.dx); // turn the body smoothly
        let d = Math.atan2(q.dy, q.dx) - c.yaw; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; c.yaw += d * .25; const x = Math.cos(c.yaw) * z, y = Math.sin(c.yaw) * z;
        m[o] = x; m[o + 1] = 0; m[o + 2] = -y; m[o + 4] = 0; m[o + 5] = z; m[o + 6] = 0; m[o + 8] = y; m[o + 9] = 0; m[o + 10] = x; m[o + 12] = q.x; m[o + 13] = .25; m[o + 14] = -q.y; m[o + 15] = 1; speed.array[i] = c.v / 14;
      }
      cars.count = glow.count = n; cars.instanceMatrix.needsUpdate = speed.needsUpdate = true;
    };
    traffic = sim; api.traffic = sim; api.showTraffic = (on) => { cars.count = glow.count = on ? Math.min(N, sim.cars.length) : 0; if (crowd) for (const k in crowd) crowd[k].visible = on; }; moveCars();
  };

  /** Paint the streets closed by the proposed building. */
  const showClosed = (edges) => {
    if (closed) { scene.remove(closed); closed.geometry.dispose(); closed = null; } if (!edges.length) return;
    const t = []; for (const e of edges) ribbon(e.pts, e.count * 3.1 + 1.5, .35, t); closed = new T.Mesh(geometry(t), closedPaint); closed.frustumCulled = false; closed.renderOrder = 2; scene.add(closed);
  };
  const closedPaint = patch(new T.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: .55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }), 'block');

  const api = { addTraffic, showClosed, city, cam, canvas, renderer, dirty: true, snowing: false, U };
  const col = (h) => new T.Color(h);
  api.setLight = ({ alt, az }, weather, day365 = 170) => {
    const day = smooth(-6, 14, alt), up = smooth(-.8, 2.5, alt), warm = 1 - smooth(3, 28, alt), veil = { clear: 0, overcast: .92, snow: .85, fog: .8 }[weather] ?? 0;
    const v = sunVector({ alt: Math.max(alt, 1.2), az });
    sun.position.set(80 + v[0] * 2500, v[1] * 2500, -20 + v[2] * 2500);
    sun.color.copy(col('#fff3e2').lerp(col('#ffb070'), warm)); sun.intensity = up * mix(3.1, 4.3, warm) * (1 - veil);
    hemi.color.copy(col('#3d5f8c').lerp(col('#d3e6ea'), day)); hemi.groundColor.copy(col('#0c1826').lerp(col('#7d9aa0'), day)); hemi.intensity = mix(1.5, mix(1.9, 2.9, warm), day) * (1 + veil * .35);
    const dull = weather !== 'clear', air = smooth(-7, 7, alt), haze = col('#12304c').lerp(col(dull ? '#8fb2b9' : '#8fc9d2').lerp(col('#86b9c3'), dull ? 0 : warm), air);
    U.uSky.value.copy(col('#050d18').lerp(col(dull ? '#5b8791' : '#2f8a9e').lerp(col('#2d7f93'), warm), air)); U.uHaze.value.copy(haze); scene.fog.color.copy(haze); U.uGlow.value.copy(col('#fff0d4').lerp(col('#ff9c63'), warm));
    // Leaves come out in spring and fall in October; the grass fades with them.
    const leaf = smooth(105, 140, day365) * (1 - smooth(278, 310, day365)); crowns.children[0].material.color.copy(col('#dcd3b4').lerp(col('#ffffff'), leaf)); lawn.material.color.copy(col('#92b077').lerp(col('#86b968'), leaf));
    [scene.fog.near, scene.fog.far] = weather === 'fog' ? [250, 1150] : weather === 'snow' ? [450, 1900] : [1100, 3600];
    U.uSun.value.set(...v); U.uDirect.value = up * (1 - veil); U.uNight.value = 1 - smooth(-3, 4, alt); U.uSnow.value = weather === 'snow' ? 1 : 0;
    flakes.visible = api.snowing = weather === 'snow'; renderer.shadowMap.needsUpdate = true; api.dirty = true;
  };
  api.setReveal = (v) => { U.uReveal.value = mix(-1500, 1700, v); points.visible = v < 1; lines.visible = v < 1 || U.uLens.value.z > 0; api.dirty = true; };
  api.setLens = (l) => { const on = !!l; below.visible = on; U.uLens.value.set(l?.x ?? 0, -(l?.y ?? 0), on ? l.r : 0); if (on) for (const m of [pit, wall, rim]) { m.position.x = l.x; m.position.z = -l.y; m.scale.set(l.r, 1, l.r); } lines.visible = on || U.uReveal.value < 1690; api.dirty = true; };
  api.setLayer = (k, on) => { nets[k].visible = on; api.dirty = true; };
  api.setBlock = (b, wipe = 0) => { block.visible = !!b; U.uBoxH.value.set(b ? b.h : 0, b ? b.r * Math.PI / 180 : 0); if (b) { U.uBox.value.set(b.x, -b.y, b.w, b.d); block.position.set(b.x, 0, -b.y); block.scale.set(b.w, b.h, b.d); block.rotation.y = b.r * Math.PI / 180; } U.uWipe.value = wipe; api.dirty = true; };
  api.setPin = (p) => { pin.visible = !!p; if (p) pin.position.set(p[0], p[2], -p[1]); api.dirty = true; };
  api.pick = (cx, cy) => { const r = canvas.getBoundingClientRect(), ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2((cx - r.left) / r.width * 2 - 1, 1 - (cy - r.top) / r.height * 2), cam); const p = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), new T.Vector3()); return p && p.distanceTo(cam.position) < 4000 ? { x: p.x, y: -p.z } : null; };
  api.onBlock = (cx, cy) => { const r = canvas.getBoundingClientRect(), ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2((cx - r.left) / r.width * 2 - 1, 1 - (cy - r.top) / r.height * 2), cam); return block.visible && ray.intersectObject(block, false).length > 0; };
  api.project = ([x, y, z]) => { const v = new T.Vector3(x, z, -y).project(cam); return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight, on: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 }; };
  let ratio = 1;
  api.resize = (dpr = ratio) => { ratio = dpr; const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); cam.aspect = w / h; U.uWidth.value = w * dpr; api.dirty = true; };
  /** shift moves the picture away from the text panel: x and y are fractions of the viewport. */
  api.setCamera = ({ eye, at, fov = 30, shift = [0, 0] }) => {
    cam.position.set(...eye); cam.lookAt(...at); cam.near = eye[1] > 100 ? 40 : 1; /* a far near-plane keeps thin ground layers from flickering */ const a = cam.aspect, w = canvas.clientWidth, h = canvas.clientHeight;
    cam.fov = a < 1.25 ? Math.min(74, 2 * Math.atan(Math.tan(fov * Math.PI / 360) * Math.min(2.2, 1.25 / a)) * 180 / Math.PI) : fov;
    cam.setViewOffset(w, h, -shift[0] * w, -shift[1] * h, w, h); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); api.dirty = true;
  };
  /** Move the traffic on by dt seconds. */
  api.drive = (dt) => { if (traffic) { traffic.advance(dt); moveCars(); } };
  api.render = (dt = 0) => {
    lamps.visible = U.uNight.value > 0; sky.position.copy(cam.position); if (traffic) { glow.visible = U.uNight.value > 0; U.uTime.value = traffic.time ?? 0; }
    if (api.snowing && dt) { const p = flakes.geometry.attributes.position; for (let i = 1; i < fl.length; i += 3) { fl[i] -= dt * 26; fl[i - 1] += dt * 5; if (fl[i] < -210) { fl[i] += 420; fl[i - 1] -= 80; } } p.needsUpdate = true; }
    const d = new T.Vector3(); cam.getWorldDirection(d); flakes.position.copy(cam.position).addScaledVector(d, 330); renderer.render(scene, cam); api.dirty = false;
  };
  api.compile = () => renderer.compileAsync ? renderer.compileAsync(scene, cam) : Promise.resolve();
  api.resize(1);
  return api;
}
export { blockRing };
