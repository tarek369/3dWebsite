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
  uWipe: { value: 0 }, uWidth: { value: 1 }, uAccent: { value: new T.Color(ACCENT) }, uDirect: { value: 1 }, uTime: { value: 0 }, uCloud: { value: 0 }, uCloudMap: { value: cloudMap() },
  uSky: { value: new T.Color() }, uHaze: { value: new T.Color() }, uGlow: { value: new T.Color() },
};
const HEAD = `
varying vec3 vP; uniform sampler2D uAO; uniform float uReveal,uSnow,uNight,uWipe,uWidth,uDirect,uTime,uCloud; uniform sampler2D uCloudMap; uniform vec3 uSun,uLens,uAccent,uSky,uHaze,uGlow; uniform vec4 uBox; uniform vec2 uBoxH;
float sweep(){ return dot(vP.xz, vec2(.82,-.57)) + 40.*sin(vP.z*.013) - uReveal; }
bool inLens(){ return uLens.z>0. && distance(vP.xz,uLens.xy)<uLens.z; }
// Shade of drifting clouds, 0 to 1.
float cloud(){ return texture2D(uCloudMap,(vP.xz+vec2(uTime*15.,uTime*6.))/2400.).r; }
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
  edges: 'if(sweep()>0.||inLens())discard;', points: 'if(sweep()<60.)discard;', water: 'if(inLens())discard;', block: 'if(gl_FragCoord.x<uWipe*uWidth)discard;', below: 'if(!inLens())discard;', none: '',
};
/** Buildings: a shade of their own, muted tiles on pitched roofs, and rows of windows by day and night. */
const FACADE = `
  float far=distance(vP,cameraPosition); diffuseColor.rgb*=mix(vec3(.86,.9,.97),vec3(1.1,1.06,1.),vTone);
  float tiles=smoothstep(.3,.45,wn.y)*(1.-smoothstep(.93,.97,wn.y)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.5,.24,.19)*mix(.8,1.25,vTone),tiles*.55*(1.-uSnow));
  float pane=0.,litPane=0.,close=1.-smoothstep(45.,130.,far); vec3 glass=vec3(.42,.5,.6);
  if(abs(wn.y)<.3&&vP.y>1.5){ vec2 g=vec2(dot(vP.xz,normalize(vec2(-wn.z,wn.x)+1e-5))/3.4,vP.y/3.3),id=floor(g),c=fract(g);
    float r=fract(sin(dot(id+floor(vP.xz/40.),vec2(12.99,78.23)))*43758.5);
    pane=step(.28,c.x)*step(c.x,.72)*step(.3,c.y)*step(c.y,.78);
    if(close>0.){ // Seen from the street: window frames and sills, shop windows on the ground floor, and panes that mirror the sky.
      vec2 w=fwidth(g)*.7; float shop=step(vP.y,3.3)*step(.35,fract(sin(dot(floor(vP.xz/60.),vec2(41.3,17.9)))*917.));
      vec2 lo=mix(vec2(.28,.3),vec2(.07,.14),shop),hi=mix(vec2(.72,.78),vec2(.93,.86),shop),e=smoothstep(lo-w,lo+w,c)*(1.-smoothstep(hi-w,hi+w,c)); float inside=e.x*e.y;
      float bar=(1.-smoothstep(.012,.012+w.x,abs(c.x-.5)))*(1.-shop*.4)+(1.-smoothstep(.012,.012+w.y,abs(c.y-.6)))*(1.-shop); float sill=smoothstep(lo.x-.05,lo.x-.04,c.x)*(1.-smoothstep(hi.x+.04,hi.x+.05,c.x))*step(lo.y-.05,c.y)*step(c.y,lo.y);
      diffuseColor.rgb*=1.-close*(.16*sill+.1*step(3.25,vP.y)*step(vP.y,3.55)); pane=mix(pane,inside*(1.-min(1.,bar)*.75),close);
      vec3 look=normalize(vP-cameraPosition),m=reflect(look,wn); glass=mix(glass,mix(vec3(.2,.3,.38),uSky*1.1+uHaze*.35,.25+.75*pow(1.-abs(dot(look,wn)),2.)*step(0.,m.y)+.12*r),close); }
    float soft=smoothstep(350.,1100.,far);
    litPane=mix(pane*step(.68,fract(r+floor(uTime*.03+r*9.)*.37)),.05,soft)*uNight*.85; pane=mix(pane,.21,smoothstep(280.,800.,far)); }
  diffuseColor.rgb*=mix(vec3(1.),glass,pane*(1.-uNight*.5));`;
/** A small repeating picture of soft clouds, so their shade costs one lookup a pixel. */
function cloudMap() {
  const n = 64, d = new Uint8Array(n * n * 4), w = 2 * Math.PI / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = Math.sin(3 * w * x + 1.4 * Math.sin(2 * w * y)) * Math.sin(3 * w * y + 1.6 * Math.sin(2 * w * x)) + .3 * Math.sin(w * (9 * x + 5 * y)) * Math.sin(w * (8 * y - 4 * x)), k = Math.min(1, Math.max(0, (v - .12) / .63)); d.fill(255 * k * k * (3 - 2 * k), (y * n + x) * 4, (y * n + x) * 4 + 4); }
  const t = new T.DataTexture(d, n, n); t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = t.minFilter = T.LinearFilter; t.needsUpdate = true; return t;
}
/** Building outlines: fine lines that thin out with distance, and a bright band that passes through the city like a survey scan. */
const EDGES = `
  float far=distance(vP,cameraPosition), across=mod(dot(vP.xz,vec2(.62,.78))-uTime*150.,2600.), band=exp(-across/150.)*step(1.,uTime);
  diffuseColor.a*=mix(1.,.2,smoothstep(220.,1300.,far))*mix(1.,.62,uNight); diffuseColor.a=max(diffuseColor.a,band*.95*(1.-smoothstep(1500.,2600.,far)));
  outgoingLight=mix(mix(outgoingLight,vec3(.2,.52,.68),uNight),mix(vec3(0.,.42,.56),vec3(.35,.95,1.),uNight),band);`;
/** Grass: broad, soft patches of lighter and darker green. */
const LAWN = 'diffuseColor.rgb*=1.+.09*sin(vP.x*.071+2.*sin(vP.z*.043))*sin(vP.z*.083+1.7*sin(vP.x*.037))+vec3(.05,.03,-.03)*sin(vP.x*.19+vP.z*.15);';
/** Leaves: a fine mottle that only shows close up. */
const LEAVES = 'float nr=1.-smoothstep(25.,90.,distance(vP,cameraPosition)); if(nr>0.&&vP.y>2.2){ vec3 k=vP*3.1; vec3 i=floor(k),u=fract(k); u=u*u*(3.-2.*u); float a=0.; for(int n=0;n<8;n++){ vec3 o=vec3(n&1,(n>>1)&1,n>>2),w=mix(1.-u,u,o); a+=w.x*w.y*w.z*fract(sin(dot(i+o,vec3(12.99,78.23,37.7)))*4375.5); } diffuseColor.rgb*=1.+nr*.5*(a-.5); }';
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
varying vec3 vP;${cut === 'solid' ? 'attribute float tone; varying float vTone; varying vec3 vN;' : ''}`).replace('#include <begin_vertex>', `#include <begin_vertex>${cut === 'solid' ? '\nvTone=tone; vN=normal;' : ''}
#ifdef USE_INSTANCING
vP=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
#else
vP=(modelMatrix*vec4(position,1.)).xyz;
#endif`);
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\n' + HEAD + (cut === 'solid' ? 'varying float vTone; varying vec3 vN;' : '')).replace('void main() {', 'void main() {' + CUT[cut]);
    if (lit) f = f
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wn=normalize(${cut === 'solid' ? 'vN' : 'cross(dFdx(vP),dFdy(vP))'}); if(dot(wn,cameraPosition-vP)<0.)wn=-wn; ${cut === 'solid' ? FACADE : cut === 'lawn' ? LAWN : cut === 'trees' ? LEAVES : ''}
        float up=smoothstep(.45,.8,wn.y); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.93,.96,1.),up*uSnow*.92);`)
      .replace('#include <aomap_fragment>', `
        vec2 q=(vP.xz+wn.xz*4.)/2048.+.5; float ao=texture2D(uAO,vec2(q.x,1.-q.y)).r; ao=mix(1.,ao,step(abs(q.x-.5),.49)*step(abs(q.y-.5),.49));
        ao=mix(max(ao,mix(.5,.25,uNight)),1.,up>.5&&vP.y>1.7?1.:smoothstep(0.,32.,vP.y));
        reflectedLight.indirectDiffuse*=ao;
        if(uCloud>0.){ float cl=uCloud*cloud(); reflectedLight.directDiffuse*=1.-.62*cl; reflectedLight.indirectDiffuse*=1.-.12*uDirect*cl; }
        float bs=blockShadow(wn); vec3 lost=reflectedLight.directDiffuse*bs; reflectedLight.directDiffuse-=lost;
        reflectedLight.indirectDiffuse+=uAccent*dot(lost,vec3(.45))*uDirect;`)
      .replace('#include <emissivemap_fragment>', cut === 'tram' ? 'if(vP.y>1.7&&vP.y<3.1&&abs(wn.y)<.3){ diffuseColor.rgb*=.22; totalEmissiveRadiance+=vec3(1.,.8,.55)*uNight*.75; }' : cut === 'solid' ? 'totalEmissiveRadiance+=vec3(1.,.74,.45)*litPane;' : '');
    if (cut === 'edges') f = f.replace('#include <opaque_fragment>', EDGES + '\n#include <opaque_fragment>');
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
    const clump = (x, y, z, r, detail = 0) => { const g = new T.IcosahedronGeometry(r, detail); return g.rotateX(x * 3 + 1).rotateY(z * 4 + y).scale(1, .9, 1).translate(x, y, z); };
    const broad = leaves(small ? [clump(-.3, -.12, .16, .82), clump(.36, .2, -.18, .78)] : [clump(-.42, -.16, .2, .74), clump(.44, -.06, .16, .7), clump(-.02, .02, -.46, .7), clump(.02, .5, .04, .72)], -.9, 1.15);
    const cone = (y, r, h) => new T.ConeGeometry(r, h, 7, 1, true).toNonIndexed().rotateY(y * 2).translate(0, y, 0), needles = leaves([cone(-.35, .82, 1.3), cone(.3, .64, 1.2), cone(.95, .42, 1.1)], -1, 1.5);
    const trunk = new T.CylinderGeometry(.2, .32, 3.6, 5, 1, true).toNonIndexed();
    const make = (geo, ids, colour, place) => {
      const o = new T.InstancedMesh(geo, patch(lambert(0xffffff, { vertexColors: !!geo.attributes.color }), 'trees', true), ids.length); o.castShadow = o.receiveShadow = true; o.frustumCulled = false;
      ids.forEach((id, n) => { const [x, y] = list[id], s = 2.7 + kind(id) * 2; dummy.position.set(x, 0, -y); dummy.scale.set(1, 1, 1); dummy.rotation.y = kind(id) * 6; place(s); dummy.updateMatrix(); o.setMatrixAt(n, dummy.matrix); o.setColorAt(n, colour(id)); }); return o;
    };
    const all = list.map((_, i) => i), c = new T.Color(), pick = (set) => (i) => { const t = shade(i) * (set.length - 1), k = Math.floor(t); return c.copy(set[k]).lerp(set[Math.min(set.length - 1, k + 1)], t - k); }, set = (...a) => a.map((h) => new T.Color(h));
    const greens = set('#3f8a4e', '#62a548', '#93ba4f', '#4b9560');
    crowns.add(make(broad, all.filter((i) => !fir(i)), pick(greens), (s) => { dummy.position.y = 2.7 + s * .95; dummy.scale.set(s * 1.05, s * 1.12, s * 1.05); }));
    crowns.add(make(needles, all.filter(fir), pick(set('#35735a', '#437f5f', '#4d8864')), (s) => { dummy.position.y = 1.6 + s * 1.3; dummy.scale.set(s, s * 1.45, s); }));
    // Rounder crowns for the trees along the ride, drawn only from street level.
    const round = leaves([clump(-.42, -.16, .2, .76, 2), clump(.44, -.06, .16, .72, 2), clump(-.02, .02, -.46, .72, 2), clump(.02, .5, .04, .74, 2), clump(.3, .3, -.3, .5, 2), clump(-.35, .32, -.1, .48, 2)], -.9, 1.15), by = all.filter((i) => !fir(i) && city.ride.some(([x, y], k) => k % 4 === 0 && Math.hypot(x - list[i][0], y - list[i][1]) < 45));
    crowns.near = make(round, by, pick(greens), (s) => { dummy.position.y = 2.9 + s * .95; dummy.scale.set(s * 1.07, s * 1.13, s * 1.07); }); crowns.near.visible = false; scene.add(crowns.near);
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
  const g = buildCity(city.buildings, small ? 28 : 14, small ? 4 : 1.6); await rest();
  const homesMesh = mesh(g.tri, patch(lambert(0xf6f4f0, { side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), 'solid', true), true); homesMesh.geometry.setAttribute('tone', new T.Float32BufferAttribute(g.tone, 1));
  // The sky follows the camera: haze at the horizon, a deeper colour above, and a glow around the sun.
  const sky = new T.Mesh(new T.SphereGeometry(8000, 32, 24), new T.ShaderMaterial({ uniforms: U, side: T.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
    fragmentShader: HEAD + `void main(){ vec3 d=normalize(vP); float up=max(d.y,0.), near=max(dot(normalize(vec3(d.x,0.,d.z)+1e-5),normalize(vec3(uSun.x,0.,uSun.z))),0.);
      vec3 c=mix(uHaze,uSky,1.-exp(-up*5.5)); c+=uGlow*(pow(near,5.)*exp(-up*9.)*smoothstep(0.,.05,up)*.55+pow(max(dot(d,uSun),0.),700.)*2.)*uDirect;
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }` })); sky.frustumCulled = false; sky.renderOrder = -1; scene.add(sky);
  await rest(); const ground = []; flat([[[-8000, -8000], [8000, -8000], [8000, 8000], [-8000, 8000]]], 0, ground); mesh(ground, patch(lambert(0x4f8ba9), 'ground', true));
  const layer = (color, list, y, fn, offset, cut = 'ground') => { const t = []; list.forEach((p) => fn(p, y, t)); return mesh(t, patch(lambert(color, { polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset }), cut, true)); };
  const lawn = layer(0x7cc04c, city.green, .1, (p, y, t) => flat(p, y, t), -1, 'lawn');
  layer(0x8dbccf, [...city.plaza.map((p) => ({ flat: p })), ...city.road.filter((r) => r.w >= 7)], .15, (r, y, t) => r.flat ? flat(r.flat, y, t) : ribbon(r.p, r.w + 6, y, t), -1.5);
  layer(0x2d5a70, city.road, .2, (r, y, t) => ribbon(r.p, r.w, y, t), -2);
  layer(0xf2f5f8, city.crossing, .24, zebra, -2.6);
  const waterMesh = layer(0x244058, city.water, .3, (p, y, t) => flat(p, y, t), -3);
  waterMesh.material = patch(lambert(0x0b4a68, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 'water');
  await rest(); const crowns = plant(city.tree), lamps = light(city.lamp);

  await rest(); const lines = new T.LineSegments(geometry(g.line, false), patch(new T.LineBasicMaterial({ color: 0x8fb9da, transparent: true, opacity: .5 }), 'lines'));
  const points = new T.Points(geometry(g.pts, false), patch(new T.PointsMaterial({ color: 0xbfe0f5, size: 1.5, sizeAttenuation: false, transparent: true, opacity: .75 }), 'points'));
  const edges = new T.LineSegments(geometry(g.edge, false), patch(new T.LineBasicMaterial({ color: 0x0e4a5a, transparent: true, opacity: .8, depthWrite: false }), 'edges')); edges.renderOrder = 1;
  lines.frustumCulled = points.frustumCulled = edges.frustumCulled = false; scene.add(lines, points, edges);
  // Gulls circling over the harbour and the Old Town, drawn larger than life. Each has its own circle, height and wing beat.
  const flock = (() => {
    const n = small ? 14 : 30, bird = geometry([0, 0, -.35, 0, 0, .45, 1.5, 0, .1, 0, 0, .45, 0, 0, -.35, -1.5, 0, .1, -.12, 0, .4, .12, 0, .4, 0, .05, -.75]), o = new T.InstancedMesh(bird, new T.ShaderMaterial({ uniforms: U, side: T.DoubleSide,
      vertexShader: `attribute vec4 way; uniform float uTime; varying float up; void main(){ float t=way.w+uTime*(9./way.z), beat=sin(uTime*7.+way.w*20.)*smoothstep(-.3,.5,sin(uTime*.6+way.w*7.));
        vec3 p=position*4.2; p.y+=abs(position.x)*(1.1+beat*1.9); up=.75+.25*beat*sign(position.x); float a=-t; p.xz=mat2(cos(a),sin(a),-sin(a),cos(a))*p.xz;
        p+=vec3(way.x+cos(t)*way.z,95.+20.*sin(way.w*5.)+7.*sin(uTime*.35+way.w*9.),way.y+sin(t)*way.z); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: 'varying float up; uniform float uNight; void main(){ gl_FragColor=vec4(mix(vec3(.96,.97,.98)*up,vec3(.16,.24,.33),uNight),1.);\n#include <colorspace_fragment>\n}' }), n), way = new Float32Array(n * 4);
    const homes = [[-150, -120], [330, -330], [-60, 330]]; for (let i = 0; i < n; i++) { const r = (k) => i * k % 97 / 97, h = homes[i % 3]; way.set([h[0] + r(7919) * 70, h[1] + r(5303) * 70, 55 + r(3571) * 85, r(6151) * 6.28], i * 4); o.setMatrixAt(i, new T.Matrix4()); }
    bird.setAttribute('way', new T.InstancedBufferAttribute(way, 4)); o.frustumCulled = false; o.visible = false; scene.add(o); return o;
  })();

  // Details that only show from street level: kerbs, lane markings, lamp posts, tram wires, a cycle track, and the handlebar in front of the rider.
  const street = new T.Group(); street.visible = false; scene.add(street);
  const paint = (color, offset, build, y) => { const t = []; build(t, y); const o = new T.Mesh(geometry(t), patch(lambert(color, { polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset }), 'ground', true)); o.receiveShadow = true; o.frustumCulled = false; street.add(o); return o; };
  const near = (p) => p.some(([x, y]) => x > -260 && x < 820 && y > -340 && y < 480), wide = city.road.filter((r) => r.w >= 7 && near(r.p)), loop = [...city.ride, city.ride[0]];
  const dashes = (p, on, off, w, y, t) => { let d = 0; for (let i = 0; i < p.length - 1; i++) { const [a, b] = [p[i], p[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, f = (s) => [a[0] + (b[0] - a[0]) * s / l, a[1] + (b[1] - a[1]) * s / l]; let s = -(d % (on + off)); for (; s < l; s += on + off) { const u = Math.max(0, s), v = Math.min(l, s + on); if (v > u) ribbon([f(u), f(v)], w, y, t); } d += l; } };
  paint(0xd5e4ea, -1.8, (t, y) => wide.forEach((r) => ribbon(r.p, r.w + .5, y, t)), .17);
  paint(0xe9f1f4, -2.4, (t, y) => wide.forEach((r) => dashes(r.p, 3, 5, .16, y, t)), .215);
  paint(0x2f8290, -2.8, (t, y) => ribbon(loop, 2.6, y, t), .23); paint(0xf4f8fa, -3.4, (t, y) => { dashes(loop, 1.6, 2.6, .1, y, t); for (const k of [-1.3, 1.3]) ribbon(loop.map((p, i) => { const a = loop[Math.max(0, i - 1)], b = loop[Math.min(loop.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [p[0] - (b[1] - a[1]) / l * k, p[1] + (b[0] - a[0]) / l * k]; }), .1, y, t); }, .25);
  const rails = city.tram.filter(near); paint(0x9fb4bf, -3.2, (t, y) => { for (const p of rails) for (const k of [-.55, .55]) ribbon(p.map((q, i) => { const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [q[0] - (b[1] - a[1]) / l * k, q[1] + (b[0] - a[0]) / l * k]; }), .09, y, t); }, .235);
  { const w = []; for (const p of rails) for (let i = 0; i < p.length - 1; i++) w.push(p[i][0], 5.6, -p[i][1], p[i + 1][0], 5.6, -p[i + 1][1]); const o = new T.LineSegments(geometry(w, false), new T.LineBasicMaterial({ color: 0x2b4552, transparent: true, opacity: .7 })); o.frustumCulled = false; street.add(o); }
  { const pole = new T.CylinderGeometry(.06, .1, 7, 6, 1, true).translate(0, 3.5, 0).toNonIndexed(), head = new T.BoxGeometry(.9, .12, .26).translate(.35, 7, 0).toNonIndexed(), at = [...pole.attributes.position.array, ...head.attributes.position.array], list = city.lamp.filter((p) => near([p])), spots = list.filter(([x, y]) => city.ride.every((p) => Math.hypot(p[0] - x, p[1] - y) > 1.7));
    const o = new T.InstancedMesh(geometry(at), patch(lambert(0x37525f, { side: T.DoubleSide }), 'cars', true), spots.length), m = new T.Matrix4(); spots.forEach(([x, y], i) => o.setMatrixAt(i, m.makeRotationY(i * 2.4).setPosition(x, 0, -y))); o.frustumCulled = false; street.add(o); }
  const beam = new T.Mesh(new T.PlaneGeometry(9, 26).rotateX(-Math.PI / 2).translate(0, 0, -13), new T.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8, vertexShader: 'varying vec2 q; void main(){ q=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec2 q; uniform float uNight; void main(){ float f=-q.y, w=1.+f*.14; gl_FragColor=vec4(vec3(1.,.93,.8)*exp(-q.x*q.x/w)*smoothstep(1.5,6.,f)*smoothstep(26.,9.,f)*.42*uNight,1.); }' })); beam.position.y = .4; street.add(beam);
  const bike = new T.Group(); {
    const metal = new T.MeshStandardMaterial({ color: 0xdfe8ec, roughness: .45, metalness: .1, fog: false }), black = new T.MeshStandardMaterial({ color: 0x16262e, roughness: .8, fog: false }), add = (g, m) => bike.add(new T.Mesh(g, m)), v = (x, y, z) => new T.Vector3(x, y, z);
    add(new T.TubeGeometry(new T.CatmullRomCurve3([v(-.33, -.02, .1), v(-.2, .01, .01), v(0, .015, -.03), v(.2, .01, .01), v(.33, -.02, .1)]), 28, .0125, 8), metal);
    for (const k of [-1, 1]) { add(new T.TubeGeometry(new T.CatmullRomCurve3([v(k * .235, .006, .025), v(k * .29, -.008, .066), v(k * .345, -.026, .115)]), 8, .0185, 10), black); add(new T.TubeGeometry(new T.CatmullRomCurve3([v(k * .2, -.012, -.01), v(k * .27, -.022, -.012), v(k * .33, -.034, .03)]), 8, .005, 6), metal); }
    add(new T.CylinderGeometry(.017, .02, .1, 12).translate(0, -.04, -.02), black); add(new T.TubeGeometry(new T.CatmullRomCurve3([v(0, -.02, -.02), v(0, -.3, -.12), v(0, -.62, -.2)]), 6, .02, 8), metal);
    add(new T.SphereGeometry(.024, 14, 8, 0, 7, 0, 1.6).translate(.11, .02, -.012), metal); add(new T.TorusGeometry(.33, .02, 8, 40).rotateY(Math.PI / 2).translate(0, -.72, -.32), black);
    bike.scale.setScalar(3); street.add(bike);
  }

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
  let low = false, traffic = null, cars, glow, crowd, closed, moveCars = () => {};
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
      t.length = parts.length = 0; build(); const shapeOf = geometry(t); shapeOf.setAttribute('color', new T.Float32BufferAttribute(parts, 3)); const o = new T.InstancedMesh(shapeOf, patch(lambert(0xffffff, { side: T.DoubleSide, vertexColors: true }), fill, true), n); o.instanceMatrix.setUsage(T.DynamicDrawUsage); o.receiveShadow = true; o.frustumCulled = false;
      const c = colours.map((v) => new T.Color(v)); for (let i = 0; i < n; i++) o.setColorAt(i, c[i % c.length]); scene.add(o); return o;
    };
    const ball = (x, y, z, r) => { const p = new T.IcosahedronGeometry(r, 1).translate(x, y, z).attributes.position.array; for (const v of p) t.push(v); }, skin = [.86, .66, .54], dark = [.16, .2, .27];
    const person = () => {
      part(dark, () => { hull(-.02, .24, .06, .86, .1, -.12, .1, .13); hull(-.3, -.06, .06, .86, .1, -.12, .1, .13); });
      part([1, 1, 1], () => { hull(-.13, .13, .82, 1.45, .2, -.11, .11, .25); hull(-.05, .22, .85, 1.42, .33, -.06, .08, .28); }); part(skin, () => ball(.02, 1.64, 0, .135)); part([.3, .22, .17], () => ball(-.03, 1.69, 0, .13));
    };
    const cyclist = () => {
      part([.12, .15, .19], () => { for (const x of [-.55, .55]) for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6, b = a + Math.PI / 6, c = (k, r, z) => [x + Math.cos(k) * r, .36 + Math.sin(k) * r, z]; quad(c(a, .36, .02), c(b, .36, .02), c(b, .3, .02), c(a, .3, .02)); quad(c(a, .36, -.02), c(b, .36, -.02), c(b, .36, .02), c(a, .36, .02)); } });
      part([1, 1, 1], () => { hull(-.5, .45, .55, .62, .02, -.2, .42, .02); hull(-.22, .42, .86, .92, .02); hull(-.24, -.18, .5, .98, .02); hull(.4, .5, .4, 1.08, .02, .36, .42, .02); }); part(dark, () => { hull(-.3, .1, .85, 1, .15, -.3, .05, .14); hull(.02, .16, .42, .95, .16, -.1, .1, .15); hull(.4, .46, 1.04, 1.09, .27); });
      part([.95, .95, .95], () => hull(-.26, .04, .95, 1.5, .2, -.02, .2, .24)); part(skin, () => { ball(.16, 1.68, 0, .13); hull(.1, .44, 1.08, 1.16, .24, .06, .2, .24); }); part([.9, .93, .96], () => ball(.13, 1.74, 0, .135));
    };
    const life = sim.life; crowd = life && {
      walk: shape(life.max.walk, 'cars', person, ['#f1f5f9', '#d2574c', '#3f74b0', '#e3b04b', '#4d6078', '#3d9a86', '#b9c8d8']),
      bike: shape(life.max.bike, 'cars', cyclist, ['#7fe0c0', '#f4f7fa', '#3f74b0', '#d2574c']),
      tram: shape(life.maxTrams * 3, 'tram', () => { part([1, 1, 1], () => hull(-4.8, 4.8, .3, 3.5, 1.35, -4.8, 4.8, 1.2)); part([.2, .55, .62], () => hull(-4.82, 4.82, .5, 1.25, 1.36)); }, ['#f4f7fa']),
    };
    for (const m of [cars, glow]) { m.frustumCulled = false; scene.add(m); } cars.receiveShadow = true;
    const q = {}, m = cars.instanceMatrix.array;
    const put = (a, o, x, y, dx, dy, z, up = .1) => { a[o] = dx * z; a[o + 1] = 0; a[o + 2] = -dy * z; a[o + 4] = 0; a[o + 5] = z; a[o + 6] = 0; a[o + 8] = dy * z; a[o + 9] = 0; a[o + 10] = dx * z; a[o + 12] = x; a[o + 13] = up; a[o + 14] = -y; a[o + 15] = 1; };
    // Nobody rides through the visitor: whoever comes too close to the bike is left out for that moment.
    const room = (x, y, r = 2.2) => { if (!low) return 1; const d = Math.hypot(x - cam.position.x, y + cam.position.z); return Math.max(.001, smooth(r * .6, r, d)); };
    const moveCrowd = () => {
      for (const [k, scale] of [['walk', 1.35], ['bike', 1.35]]) { const a = crowd[k].instanceMatrix.array, list = life.who[k], n = Math.min(list.length, life.max[k]); for (let i = 0; i < n; i++) { const p = list[i]; along(p.path, p.s, q); put(a, i * 16, q.x + q.dy * p.side * p.dir, q.y - q.dx * p.side * p.dir, q.dx * p.dir, q.dy * p.dir, (low ? Math.min(1, scale) : scale) * Math.max(.01, p.size) * room(q.x + q.dy * p.side * p.dir, q.y - q.dx * p.side * p.dir)); } crowd[k].count = n; crowd[k].instanceMatrix.needsUpdate = true; }
      let n = 0; const a = crowd.tram.instanceMatrix.array; for (const t of life.trams) for (const p of t.at) if (p.on && n < life.maxTrams * 3) put(a, n++ * 16, p.x, p.y, p.dx, p.dy, Math.max(.01, t.size), .2); crowd.tram.count = n; crowd.tram.instanceMatrix.needsUpdate = true;
    };
    moveCars = () => {
      if (crowd) moveCrowd();
      const n = Math.min(N, sim.cars.length);
      for (let i = 0, o = 0; i < n; i++, o += 16) {
        const c = sim.cars[i]; along(c.path, c.s, q); const z = (low ? 1 : 1.25) * Math.max(.01, c.size) * room(q.x, q.y, 5); c.yaw ??= Math.atan2(q.dy, q.dx); // turn the body smoothly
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
    sun.position.set(v[0] * 2500, v[1] * 2500, v[2] * 2500).add(sun.target.position);
    sun.color.copy(col('#fff3e2').lerp(col('#ffb070'), warm)); sun.intensity = up * mix(3.7, 5, warm) * (1 - veil);
    hemi.color.copy(col('#3d5f8c').lerp(col('#c3def0'), day)); hemi.groundColor.copy(col('#0c1826').lerp(col('#7d9aa0'), day)); shade = hemi.intensity = mix(1.5, mix(1.55, 2.35, warm), day) * (1 + veil * .35);
    const dull = weather !== 'clear', air = smooth(-7, 7, alt), haze = col('#12304c').lerp(col(dull ? '#8fb2b9' : '#8fc9d2').lerp(col('#86b9c3'), dull ? 0 : warm), air);
    U.uSky.value.copy(col('#050d18').lerp(col(dull ? '#5b8791' : '#2f8a9e').lerp(col('#2d7f93'), warm), air)); U.uHaze.value.copy(haze); scene.fog.color.copy(haze); U.uGlow.value.copy(col('#fff0d4').lerp(col('#ff9c63'), warm));
    // Leaves come out in spring and fall in October; the grass fades with them.
    const leaf = smooth(105, 140, day365) * (1 - smooth(278, 310, day365)); crowns.children[0].material.color.copy(col('#dcd3b4').lerp(col('#ffffff'), leaf)); crowns.near.material.color.copy(crowns.children[0].material.color); lawn.material.color.copy(col('#92b077').lerp(col('#79b957'), leaf));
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
  /** On the ride the sun's shadows are drawn for the streets around the rider only, which makes them much sharper. */
  let focus = null; const wideSun = { left: -950, right: 950, top: 950, bottom: -950 };
  const lookAt = (x, z, r) => {
    if (focus && focus.r === r && Math.hypot(focus.x - x, focus.z - z) < (r < 900 ? r * .3 : 1)) return; const from = sun.position.clone().sub(sun.target.position); focus = { x, z, r };
    sun.target.position.set(x, 0, z); sun.target.updateMatrixWorld(); sun.position.copy(from).add(sun.target.position); Object.assign(sun.shadow.camera, r < 900 ? { left: -r, right: r, top: r, bottom: -r } : wideSun); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.normalBias = r < 900 ? .3 : 2; renderer.shadowMap.needsUpdate = true;
  };
  let shade = 1, lean = null, steer = 0, ratio = 1;
  api.resize = (dpr = ratio) => { ratio = dpr; const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); cam.aspect = w / h; U.uWidth.value = w * dpr; api.dirty = true; };
  /** shift moves the picture away from the text panel: x and y are fractions of the viewport. */
  api.setCamera = ({ eye, at, fov = 30, shift = [0, 0] }) => {
    cam.position.set(...eye); cam.lookAt(...at); low = eye[1] < 14; street.visible = eye[1] < 60; bike.visible = eye[1] < 3; if (low) lookAt(eye[0] + (at[0] - eye[0]) * 2, eye[2] + (at[2] - eye[2]) * 2, 230); else lookAt(80, -20, 950);
    if (bike.visible) { const f = new T.Vector3(); cam.getWorldDirection(f); const yaw = Math.atan2(-f.x, -f.z), turn = lean === null ? 0 : Math.atan2(Math.sin(yaw - lean), Math.cos(yaw - lean)); lean = yaw; steer += (Math.max(-.3, Math.min(.3, turn * 18)) - steer) * .06; bike.position.copy(cam.position).addScaledVector(f, 2.3); bike.position.y = cam.position.y - (cam.aspect < 1 ? .46 : .6); bike.rotation.y = yaw + steer; beam.position.x = eye[0]; beam.position.z = eye[2]; beam.rotation.y = yaw; } beam.visible = bike.visible && U.uNight.value > 0; crowns.near.visible = low; hemi.intensity = shade * (low ? mix(1.7, 2.1, U.uNight.value) : 1); cam.near = eye[1] > 100 ? 40 : 1; /* a far near-plane keeps thin ground layers from flickering */ const a = cam.aspect, w = canvas.clientWidth, h = canvas.clientHeight;
    cam.fov = a < 1.25 ? Math.min(74, 2 * Math.atan(Math.tan(fov * Math.PI / 360) * Math.min(2.2, 1.25 / a)) * 180 / Math.PI) : fov;
    cam.setViewOffset(w, h, -shift[0] * w, -shift[1] * h, w, h); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); api.dirty = true;
  };
  /** Move the traffic on by dt seconds. */
  api.drive = (dt) => { U.uTime.value += dt; U.uCloud.value += (clouds - U.uCloud.value) * Math.min(1, dt * 1.5); flock.visible = U.uSnow.value === 0 && U.uReveal.value > 1600; if (traffic) { traffic.advance(dt); moveCars(); } };
  /** Cloud shadows come and go softly while the city moves. When it stands still they change at once. */
  let clouds = 0; api.setClouds = (on, still) => { clouds = on ? 1 : 0; if (still) U.uCloud.value = clouds; api.dirty = true; };
  api.render = (dt = 0) => {
    lamps.visible = U.uNight.value > 0; sky.position.copy(cam.position); if (traffic) { glow.visible = U.uNight.value > 0; }
    if (api.snowing && dt) { const p = flakes.geometry.attributes.position; for (let i = 1; i < fl.length; i += 3) { fl[i] -= dt * 26; fl[i - 1] += dt * 5; if (fl[i] < -210) { fl[i] += 420; fl[i - 1] -= 80; } } p.needsUpdate = true; }
    const d = new T.Vector3(); cam.getWorldDirection(d); flakes.position.copy(cam.position).addScaledVector(d, 330); renderer.render(scene, cam); api.dirty = false;
  };
  api.compile = () => renderer.compileAsync ? renderer.compileAsync(scene, cam) : Promise.resolve();
  api.resize(1);
  return api;
}
export { blockRing };
