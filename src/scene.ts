import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/* ------------------------------------------------------------------
   The object: a glazed black sphere, fractured into Voronoi shards
   whose break faces are gold (kintsugi). Inside it, a glowing core.
   ------------------------------------------------------------------ */

export type Params = {
  x: number; // object centre, in units of viewport half-width (-1..1)
  y: number; // in units of viewport half-height
  scale: number; // fraction of viewport height the sphere's diameter takes
  explode: number; // 0 = whole, 1 = exploded view
  seam: number; // base glow of the gold seams, 0..1
  spin: number; // auto rotation speed
  core: number; // brightness of the core
  heat: number; // 0..1, shifts light towards seal-red (the "breaks" chapter)
};

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const R_IN = 0.9;
const SHARDS = 64;

type Shard = {
  mesh: THREE.Mesh;
  home: THREE.Vector3; // centroid on the sphere
  dir: THREE.Vector3;
  far: number; // how far it travels in the exploded view
  axis: THREE.Vector3;
  turn: number;
  phase: number;
  pop: number; // current hover pop, eased
};

function buildShards(rand: () => number) {
  const ico = new THREE.IcosahedronGeometry(1, 30);
  const p = ico.attributes.position.array as Float32Array;
  const faceN = p.length / 9;

  // seeds: golden spiral, jittered
  const seeds: THREE.Vector3[] = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < SHARDS; i++) {
    const y = 1 - (i / (SHARDS - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const th = ga * i;
    const v = new THREE.Vector3(Math.cos(th) * r, y, Math.sin(th) * r);
    v.x += (rand() - 0.5) * 0.35; v.y += (rand() - 0.5) * 0.35; v.z += (rand() - 0.5) * 0.35;
    seeds.push(v.normalize());
  }

  const key = (i: number) => `${Math.round(p[i] * 1e4)},${Math.round(p[i + 1] * 1e4)},${Math.round(p[i + 2] * 1e4)}`;
  const owner = new Int32Array(faceN);
  const c = new THREE.Vector3();
  for (let f = 0; f < faceN; f++) {
    const o = f * 9;
    c.set((p[o] + p[o + 3] + p[o + 6]) / 3, (p[o + 1] + p[o + 4] + p[o + 7]) / 3, (p[o + 2] + p[o + 5] + p[o + 8]) / 3);
    // warp the lookup point so cracks wander instead of running straight
    const wx = c.x + 0.07 * Math.sin(c.y * 9.1 + c.z * 4.3) + 0.035 * Math.sin(c.z * 23.0);
    const wy = c.y + 0.07 * Math.sin(c.z * 8.3 + c.x * 5.7) + 0.035 * Math.sin(c.x * 21.0);
    const wz = c.z + 0.07 * Math.sin(c.x * 7.7 + c.y * 6.1) + 0.035 * Math.sin(c.y * 19.0);
    let best = 0, bd = Infinity;
    for (let s = 0; s < SHARDS; s++) {
      const d = (wx - seeds[s].x) ** 2 + (wy - seeds[s].y) ** 2 + (wz - seeds[s].z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    owner[f] = best;
  }

  // edge -> faces
  const edges = new Map<string, number[]>();
  const ekey = (a: string, b: string) => (a < b ? a + '|' + b : b + '|' + a);
  const vkeys: string[] = [];
  for (let f = 0; f < faceN; f++) {
    const ks = [key(f * 9), key(f * 9 + 3), key(f * 9 + 6)];
    vkeys.push(...ks);
    for (let e = 0; e < 3; e++) {
      const k = ekey(ks[(e + 1) % 3], ks[(e + 2) % 3]); // edge opposite vertex e
      const arr = edges.get(k);
      if (arr) arr.push(f); else edges.set(k, [f]);
    }
  }
  const boundary = (f: number, e: number) => {
    const k = ekey(vkeys[f * 3 + ((e + 1) % 3)], vkeys[f * 3 + ((e + 2) % 3)]);
    const fs = edges.get(k)!;
    return fs.some((g) => owner[g] !== owner[f]);
  };

  const byShard: number[][] = Array.from({ length: SHARDS }, () => []);
  for (let f = 0; f < faceN; f++) byShard[owner[f]].push(f);

  const geos: { geo: THREE.BufferGeometry; centre: THREE.Vector3 }[] = [];
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();

  for (const faces of byShard) {
    if (!faces.length) continue;
    const pos: number[] = [], nor: number[] = [], sph: number[] = [], bar: number[] = [], edg: number[] = [];
    const centre = new THREE.Vector3();
    for (const f of faces) {
      const o = f * 9;
      centre.x += p[o] + p[o + 3] + p[o + 6];
      centre.y += p[o + 1] + p[o + 4] + p[o + 7];
      centre.z += p[o + 2] + p[o + 5] + p[o + 8];
    }
    centre.divideScalar(faces.length * 3);
    const cx = centre.x, cy = centre.y, cz = centre.z;

    const push = (v: THREE.Vector3, nn: THREE.Vector3, s: THREE.Vector3, b: number[], ed: number[]) => {
      pos.push(v.x - cx, v.y - cy, v.z - cz);
      nor.push(nn.x, nn.y, nn.z);
      sph.push(s.x, s.y, s.z);
      bar.push(b[0], b[1], b[2]);
      edg.push(ed[0], ed[1], ed[2]);
    };
    const groups: { start: number; count: number; mat: number }[] = [];

    // outer glaze
    let start = 0;
    for (const f of faces) {
      const o = f * 9;
      A.fromArray(p, o); B.fromArray(p, o + 3); C.fromArray(p, o + 6);
      const fl = [boundary(f, 0) ? 1 : 0, boundary(f, 1) ? 1 : 0, boundary(f, 2) ? 1 : 0];
      push(A, A, A, [1, 0, 0], fl);
      push(B, B, B, [0, 1, 0], fl);
      push(C, C, C, [0, 0, 1], fl);
    }
    groups.push({ start, count: faces.length * 3, mat: 0 });

    // break faces (gold walls)
    start = pos.length / 3;
    let wallV = 0;
    for (const f of faces) {
      const o = f * 9;
      const vs = [new THREE.Vector3().fromArray(p, o), new THREE.Vector3().fromArray(p, o + 3), new THREE.Vector3().fromArray(p, o + 6)];
      for (let e = 0; e < 3; e++) {
        if (!boundary(f, e)) continue;
        const a = vs[(e + 1) % 3], b = vs[(e + 2) % 3];
        const ai = a.clone().multiplyScalar(R_IN), bi = b.clone().multiplyScalar(R_IN);
        e1.subVectors(b, a); e2.subVectors(ai, a); n.crossVectors(e1, e2).normalize();
        // make it face away from the shard centre
        const mid = a.clone().add(b).multiplyScalar(0.5);
        if (n.dot(mid.clone().sub(centre)) < 0) n.negate();
        // shade walls with a smooth normal (away from the shard centre, along the surface) so the zigzag reads as one fracture face
        const radial = mid.clone().normalize();
        const out = mid.clone().sub(centre);
        out.addScaledVector(radial, -out.dot(radial)).normalize();
        const flatN = n.clone();
        n.copy(out).multiplyScalar(0.75).addScaledVector(flatN, 0.25).normalize();
        const z = [0, 0, 0];
        const tri = (x: THREE.Vector3, y: THREE.Vector3, w: THREE.Vector3) => {
          e1.subVectors(y, x); e2.subVectors(w, x);
          const fn = new THREE.Vector3().crossVectors(e1, e2);
          if (fn.dot(flatN) < 0) { push(x, n, x, z, z); push(w, n, w, z, z); push(y, n, y, z, z); }
          else { push(x, n, x, z, z); push(y, n, y, z, z); push(w, n, w, z, z); }
          wallV += 3;
        };
        tri(a, b, bi); tri(a, bi, ai);
      }
    }
    groups.push({ start, count: wallV, mat: 1 });

    // inner surface
    start = pos.length / 3;
    for (const f of faces) {
      const o = f * 9;
      A.fromArray(p, o).multiplyScalar(R_IN); B.fromArray(p, o + 3).multiplyScalar(R_IN); C.fromArray(p, o + 6).multiplyScalar(R_IN);
      const z = [0, 0, 0];
      const na = A.clone().negate().normalize(), nb = B.clone().negate().normalize(), nc = C.clone().negate().normalize();
      push(A, na, A, z, z); push(C, nc, C, z, z); push(B, nb, B, z, z);
    }
    groups.push({ start, count: faces.length * 3, mat: 2 });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('aSph', new THREE.Float32BufferAttribute(sph, 3));
    geo.setAttribute('aBary', new THREE.Float32BufferAttribute(bar, 3));
    geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edg, 3));
    for (const g of groups) geo.addGroup(g.start, g.count, g.mat);
    geo.computeBoundingSphere();
    geos.push({ geo, centre });
  }
  ico.dispose();
  return { geos, seeds };
}

export function createScene(canvas: HTMLCanvasElement, opts: { reduced: boolean; lowPower: boolean }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !opts.lowPower, alpha: false, powerPreference: 'high-performance' });
  const dpr = Math.min(window.devicePixelRatio || 1, opts.lowPower ? 1.5 : 1.75);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 1); // the output pass lifts this to the page's #070708 once grain sits on top

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x000000, 9, 17);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 60);
  camera.position.set(0, 0, 10);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.22;

  const key = new THREE.DirectionalLight(0xdfe6ff, 0.9); key.position.set(-4, 5, 6); scene.add(key);
  const rim = new THREE.DirectionalLight(0xffc27a, 1.6); rim.position.set(5, -1, -4); scene.add(rim);
  const heart = new THREE.PointLight(0xffb85c, 0, 6, 1.6); scene.add(heart);

  const uni = {
    uHit: { value: new THREE.Vector3(0, 0, 1) },
    uHitAmt: { value: 0 },
    uSeam: { value: 0 },
    uTime: { value: 0 },
    uHeat: { value: 0 },
    uFlash: { value: 0 },
  };

  const glaze = new THREE.MeshPhysicalMaterial({
    color: 0x060607, roughness: 0.34, metalness: 0.0, clearcoat: 0.8, clearcoatRoughness: 0.18,
  });
  glaze.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aSph; attribute vec3 aBary; attribute vec3 aEdge;
        varying vec3 vSph; varying vec3 vBary; varying vec3 vEdge;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSph = aSph; vBary = aBary; vEdge = aEdge;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uHit; uniform float uHitAmt; uniform float uSeam; uniform float uTime; uniform float uHeat; uniform float uFlash;
        varying vec3 vSph; varying vec3 vBary; varying vec3 vEdge;
        uniform vec3 uSeeds[${SHARDS}];
        // the same warped Voronoi as the geometry, evaluated per pixel so the gold line is smooth
        vec2 seamDist(){
          vec3 c = normalize(vSph);
          vec3 w = vec3(
            c.x + 0.07 * sin(c.y * 9.1 + c.z * 4.3) + 0.035 * sin(c.z * 23.0),
            c.y + 0.07 * sin(c.z * 8.3 + c.x * 5.7) + 0.035 * sin(c.x * 21.0),
            c.z + 0.07 * sin(c.x * 7.7 + c.y * 6.1) + 0.035 * sin(c.y * 19.0));
          float d1 = 1e9, d2 = 1e9; vec3 s1 = vec3(0.0), s2 = vec3(0.0);
          for (int i = 0; i < ${SHARDS}; i++) {
            vec3 s = uSeeds[i];
            vec3 q = w - s;
            float d = dot(q, q);
            if (d < d1) { d2 = d1; s2 = s1; d1 = d; s1 = s; }
            else if (d < d2) { d2 = d; s2 = s; }
          }
          float edge = (d2 - d1) / (2.0 * length(s2 - s1));
          return vec2(edge, d1);
        }
        float seamMask(out float halo){
          float d = seamDist().x;
          float fw = fwidth(d) * 1.1;
          halo = 1.0 - smoothstep(0.0, 0.09, d);
          return 1.0 - smoothstep(0.0032, 0.0032 + fw, d);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float halo;
        float sm = seamMask(halo);
        float near = smoothstep(0.62, 0.0, distance(normalize(vSph), uHit)) * uHitAmt;
        float travel = pow(0.5 + 0.5 * sin(dot(vSph, vec3(2.3, 3.1, 1.7)) * 2.0 - uTime * 1.3), 10.0) * 0.55;
        float lit = clamp(uSeam + near * 1.4 + travel * (0.25 + uSeam) + uFlash, 0.0, 2.2);
        vec3 gold = mix(vec3(1.0, 0.72, 0.32), vec3(1.0, 0.33, 0.22), uHeat);
        diffuseColor.rgb = mix(diffuseColor.rgb, gold * 0.6, sm * 0.9);
        totalEmissiveRadiance += gold * (sm * lit * 2.4 + halo * near * 0.35 + halo * uFlash * 0.25);`);
  };

  const goldWall = new THREE.MeshStandardMaterial({ color: 0xd8ae62, metalness: 1, roughness: 0.4, emissive: 0x2a1a05, emissiveIntensity: 1 });
  const inner = new THREE.MeshStandardMaterial({ color: 0x1a140c, metalness: 0.6, roughness: 0.45, emissive: 0x000000 });

  const group = new THREE.Group();
  scene.add(group);
  const rand = rng(20021);
  const built = buildShards(rand);
  const seedArr = built.seeds.map((v) => v.clone());
  (uni as Record<string, { value: unknown }>).uSeeds = { value: seedArr };
  const shards: Shard[] = built.geos.map(({ geo, centre }) => {
    const mesh = new THREE.Mesh(geo, [glaze, goldWall, inner]);
    mesh.position.copy(centre);
    group.add(mesh);
    return {
      mesh,
      home: centre.clone(),
      dir: centre.clone().normalize(),
      far: 0.55 + rand() * 1.15,
      axis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
      turn: (rand() - 0.5) * 2.4,
      phase: rand() * Math.PI * 2,
      pop: 0,
    };
  });

  // the core: a slow nebula of points
  const CORE_N = opts.lowPower ? 2200 : 4200;
  const cp = new Float32Array(CORE_N * 3), cs = new Float32Array(CORE_N);
  for (let i = 0; i < CORE_N; i++) {
    const u = rand(), v = rand(), r = Math.pow(rand(), 0.55) * 0.72;
    const th = u * Math.PI * 2, ph = Math.acos(2 * v - 1);
    cp[i * 3] = r * Math.sin(ph) * Math.cos(th);
    cp[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
    cp[i * 3 + 2] = r * Math.cos(ph);
    cs[i] = rand();
  }
  const coreGeo = new THREE.BufferGeometry();
  coreGeo.setAttribute('position', new THREE.BufferAttribute(cp, 3));
  coreGeo.setAttribute('aSeed', new THREE.BufferAttribute(cs, 1));
  const coreMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: uni.uTime, uAmt: { value: 0 }, uPx: { value: dpr }, uHeat: uni.uHeat },
    vertexShader: `
      attribute float aSeed; uniform float uTime; uniform float uPx; varying float vA;
      void main(){
        vec3 p = position;
        float t = uTime * (0.15 + aSeed * 0.25);
        float c = cos(t + aSeed * 6.28), s = sin(t + aSeed * 6.28);
        p.xz = mat2(c, -s, s, c) * p.xz;
        p += 0.04 * vec3(sin(uTime + aSeed * 40.0), cos(uTime * 0.8 + aSeed * 31.0), sin(uTime * 0.6 + aSeed * 17.0));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (1.0 + aSeed * 2.6) * uPx * (8.0 / -mv.z);
        vA = 0.35 + 0.65 * aSeed;
      }`,
    fragmentShader: `
      uniform float uAmt; uniform float uHeat; varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d) * vA * uAmt;
        vec3 col = mix(vec3(1.0, 0.82, 0.5), vec3(1.0, 0.45, 0.3), uHeat);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const core = new THREE.Points(coreGeo, coreMat);
  group.add(core);

  // post
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.22, 0.88);
  if (!location.search.includes('nobloom')) composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // state
  const cur: Params = { x: 0.3, y: 0.05, scale: 0.62, explode: 2.6, seam: 0, spin: 0.08, core: 0, heat: 0 };
  let target: Params = { ...cur };
  let W = 1, H = 1;
  let introT = -1; // seconds since intro started, -1 = not started
  const pointer = { x: 0, y: 0, on: false, nx: 0, ny: 0 };
  let hitAmt = 0, hitting = false;
  let flash = 0, burst = 0;
  const drag = { on: false, lx: 0, vx: 0, vy: 0 };
  let rotY = 0.6, rotX = 0.18;
  let running = true;
  let time = 0;
  const hitLocal = new THREE.Vector3(0, 0, 1);
  const lastHit = { lat: 0, lon: 0 };

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    renderer.setSize(W, H, false);
    composer.setSize(W, H);
    bloom.resolution.set(W / 2, H / 2);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
  }
  resize();

  // world-space size helpers
  const viewH = () => 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const sphereW = new THREE.Sphere();
  const hitW = new THREE.Vector3();

  function updateHit() {
    if (!pointer.on) { hitting = false; return; }
    ndc.set(pointer.nx, pointer.ny);
    ray.setFromCamera(ndc, camera);
    sphereW.center.copy(group.position);
    sphereW.radius = group.scale.x * (1 + cur.explode * 0.35);
    hitting = !!ray.ray.intersectSphere(sphereW, hitW);
    if (hitting) {
      const l = group.worldToLocal(hitW.clone()).normalize();
      hitLocal.lerp(l, 0.35).normalize();
      lastHit.lat = Math.asin(l.y) * 57.2958;
      lastHit.lon = Math.atan2(l.x, l.z) * 57.2958;
    }
  }

  const tmpQ = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();
  const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));

  function step(dt: number) {
    time += dt;
    uni.uTime.value = time;

    // intro: shards fly in and lock, seams flash
    let introExplode = 0;
    if (introT >= 0) {
      introT += dt;
      const t = Math.min(introT / 2.2, 1);
      const e = 1 - Math.pow(1 - t, 4);
      introExplode = (1 - e) * 2.6;
      if (introT > 1.55 && introT < 1.6 + dt) flash = 1.6;
    } else {
      introExplode = 2.6;
    }

    const k = 3.2;
    for (const key of Object.keys(target) as (keyof Params)[]) cur[key] = damp(cur[key], target[key], key === 'explode' ? 2.6 : k, dt);
    burst = damp(burst, 0, 3.5, dt);
    flash = damp(flash, 0, 2.4, dt);
    const explode = Math.max(cur.explode, introExplode) + burst;

    // place the object
    const vh = viewH(), vw = vh * camera.aspect;
    const s = (cur.scale * vh) / 2;
    group.scale.setScalar(s);
    group.position.set(cur.x * vw * 0.5, cur.y * vh * 0.5, 0);

    // rotation: auto spin + drag inertia + pointer parallax
    if (!opts.reduced) {
      rotY += (cur.spin + drag.vx) * dt;
      rotX += drag.vy * dt;
      drag.vx = damp(drag.vx, 0, drag.on ? 0 : 1.8, dt);
      drag.vy = damp(drag.vy, 0, drag.on ? 0 : 1.8, dt);
      rotX = damp(rotX, 0.18, 0.6, dt);
    }
    const px = opts.reduced ? 0 : pointer.nx * 0.12, py = opts.reduced ? 0 : pointer.ny * 0.08;
    group.rotation.set(rotX - py, rotY + px, 0);

    updateHit();
    hitAmt = damp(hitAmt, hitting ? 1 : 0, hitting ? 6 : 2, dt);
    uni.uHit.value.copy(hitLocal);
    uni.uHitAmt.value = hitAmt;
    uni.uSeam.value = cur.seam;
    uni.uHeat.value = cur.heat;
    uni.uFlash.value = flash;

    for (const sh of shards) {
      const near = Math.max(0, 1 - sh.dir.distanceTo(hitLocal) / 0.55) * hitAmt;
      sh.pop = damp(sh.pop, near, 7, dt);
      const drift = Math.sin(time * 0.7 + sh.phase) * 0.03 * Math.min(explode, 1);
      const d = explode * sh.far + sh.pop * 0.028 + drift;
      tmpV.copy(sh.dir).multiplyScalar(d);
      sh.mesh.position.copy(sh.home).add(tmpV);
      tmpQ.setFromAxisAngle(sh.axis, sh.turn * Math.min(explode, 1.6) + Math.sin(time * 0.4 + sh.phase) * 0.05 * Math.min(explode, 1));
      sh.mesh.quaternion.copy(tmpQ);
    }

    const coreAmt = Math.max(cur.core, Math.min(explode, 1) * 0.9);
    coreMat.uniforms.uAmt.value = coreAmt;
    core.scale.setScalar(1 + Math.min(explode, 1.2) * 0.25);
    heart.position.copy(group.position);
    heart.intensity = coreAmt * 7 * s;
    heart.distance = s * 4;
    heart.color.setRGB(1, 0.72 - cur.heat * 0.3, 0.36 - cur.heat * 0.12);
    rim.color.setRGB(1, 0.76 - cur.heat * 0.35, 0.48 - cur.heat * 0.2);
    bloom.strength = 0.42 + cur.seam * 0.12 + flash * 0.3;
  }

  // projection helper for callouts
  const proj = new THREE.Vector3();
  function project(i: number) {
    const sh = shards[i % shards.length];
    sh.mesh.getWorldPosition(proj);
    const depth = proj.clone().sub(camera.position).length();
    proj.project(camera);
    return { x: (proj.x * 0.5 + 0.5) * W, y: (-proj.y * 0.5 + 0.5) * H, depth };
  }
  function centreOnScreen() {
    proj.copy(group.position).project(camera);
    return { x: (proj.x * 0.5 + 0.5) * W, y: (-proj.y * 0.5 + 0.5) * H, r: (cur.scale * H) / 2 };
  }
  // choose shards spread around the silhouette, facing the camera at rest
  function pickAnchors(count: number) {
    const out: number[] = [];
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + 0.35;
      const want = new THREE.Vector2(Math.cos(a), Math.sin(a));
      let best = -1, bs = -Infinity;
      shards.forEach((sh, i) => {
        if (out.includes(i)) return;
        const wd = sh.dir.clone().applyQuaternion(group.quaternion);
        const v = new THREE.Vector2(wd.x, wd.y);
        const len = v.length();
        if (len < 0.25) return;
        const sc = v.normalize().dot(want) * 2 + wd.z * 0.8 + len * 0.4;
        if (sc > bs) { bs = sc; best = i; }
      });
      out.push(best);
    }
    return out;
  }

  let last = performance.now();
  let onFrame: ((t: number) => void) | null = null;
  function loop(now: number) {
    if (!running) return;
    const dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    step(dt);
    onFrame?.(dt);
    composer.render();
    requestAnimationFrame(loop);
  }

  return {
    resize,
    start() { last = performance.now(); requestAnimationFrame(loop); },
    renderOnce() { step(1 / 60); composer.render(); },
    pause() { running = false; },
    resume() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(loop); } },
    intro() { introT = 0; },
    skipIntro() { introT = 10; cur.explode = target.explode; },
    setTarget(p: Params) { target = p; },
    setNow(p: Params) { target = p; Object.assign(cur, p); },
    pointerMove(cx: number, cy: number) {
      pointer.on = true; pointer.x = cx; pointer.y = cy;
      const nx = (cx / W) * 2 - 1, ny = -(cy / H) * 2 + 1;
      if (drag.on) { drag.vx = (nx - pointer.nx) * 60; drag.vy = -(ny - pointer.ny) * 40; }
      pointer.nx = nx; pointer.ny = ny;
    },
    pointerLeave() { pointer.on = false; },
    pointerDown() { if (hitting) { drag.on = true; return true; } return false; },
    pointerUp() { drag.on = false; },
    tap() { if (hitting) { burst = 0.22; flash = Math.max(flash, 1.1); } },
    isHitting: () => hitting,
    hitCoord: () => lastHit,
    project, centreOnScreen, pickAnchors,
    onFrame(fn: (dt: number) => void) { onFrame = fn; },
    currentExplode: () => cur.explode,
  };
}

export type SceneApi = ReturnType<typeof createScene>;
