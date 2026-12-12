import './style.css';
import type { Params, SceneApi } from './scene';

const html = document.documentElement;
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || Math.min(window.innerWidth, window.innerHeight) < 600;
if (reduced) html.classList.add('reduced');

/* ---------------- text splitting & reveals ---------------- */
function split(el: HTMLElement) {
  let i = 0;
  const walk = (node: Node, gold: boolean): Node[] => {
    if (node.nodeType === 3) {
      const out: Node[] = [];
      const parts = (node.textContent || '').split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { out.push(document.createTextNode(' ')); continue; }
        const w = document.createElement('span');
        w.className = gold ? 'wd g' : 'wd';
        const inner = document.createElement('span');
        inner.textContent = part;
        inner.style.setProperty('--i', String(i++));
        w.appendChild(inner);
        out.push(w);
      }
      return out;
    }
    if (node.nodeType === 1) {
      const isEm = (node as Element).tagName === 'EM';
      return Array.from(node.childNodes).flatMap((c) => walk(c, gold || isEm));
    }
    return [];
  };
  const label = el.textContent?.replace(/\s+/g, ' ').trim() || '';
  const nodes = Array.from(el.childNodes).flatMap((c) => walk(c, false));
  el.replaceChildren(...nodes);
  el.setAttribute('aria-label', label);
  el.querySelectorAll('.wd').forEach((w) => w.setAttribute('aria-hidden', 'true'));
}
document.querySelectorAll<HTMLElement>('[data-split]').forEach(split);

const revealGroups: [string, string][] = [
  ['.body, .thesis__note, .writes__more, .ctas, .foot', ''],
  ['.stats > div', 'stagger'],
  ['.rows .row', 'stagger'],
  ['.cards .card', 'stagger'],
  ['.papers li', 'stagger'],
  ['.tl li', 'stagger'],
];
for (const [sel, mode] of revealGroups) {
  document.querySelectorAll<HTMLElement>(sel).forEach((el, n) => {
    el.classList.add('rv');
    if (mode) el.style.setProperty('--d', String(n % 8));
  });
}

function countUp(el: HTMLElement) {
  const to = Number(el.dataset.count);
  if (reduced) { el.textContent = String(to); return; }
  const t0 = performance.now(), dur = 1600 + Math.min(to, 800);
  const tick = (now: number) => {
    const t = Math.min((now - t0) / dur, 1);
    const e = 1 - Math.pow(1 - t, 4);
    el.textContent = String(Math.round(to * e));
    if (t < 1) requestAnimationFrame(tick);
  };
  el.textContent = '0';
  requestAnimationFrame(tick);
}

const io = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target as HTMLElement;
      el.classList.add('in');
      el.querySelectorAll<HTMLElement>('[data-count]').forEach(countUp);
      io.unobserve(el);
    }
  },
  { threshold: 0.18, rootMargin: '0px 0px -8% 0px' }
);
document.querySelectorAll('[data-split], .rv').forEach((el) => io.observe(el));

/* ---------------- loader ---------------- */
const loader = document.querySelector<HTMLElement>('.loader')!;
const loaderN = loader.querySelector<HTMLElement>('.loader__n')!;
function crackPath() {
  const pts: [number, number][] = [];
  let y = 38 + Math.random() * 10;
  const steps = 11;
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * 100;
    pts.push([x, y]);
    y += (Math.random() - 0.42) * 9;
    y = Math.max(22, Math.min(78, y));
  }
  // jitter x of inner points so it is not a staircase
  for (let i = 1; i < steps; i++) pts[i][0] += (Math.random() - 0.5) * 5;
  return pts;
}
function setupLoader() {
  const pts = crackPath();
  const line = loader.querySelector('polyline')!;
  line.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
  const len = pts.reduce((s, p, i) => (i ? s + Math.hypot((p[0] - pts[i - 1][0]) * innerWidth / 100, (p[1] - pts[i - 1][1]) * innerHeight / 100) : 0), 0);
  (line as SVGElement).style.setProperty('--len', String(Math.ceil(len)));
  const poly = pts.map(([x, y]) => `${x}% ${y}%`);
  const rev = [...poly].reverse();
  loader.querySelector<HTMLElement>('.loader__half--a')!.style.clipPath = `polygon(0% 0%, 100% 0%, ${rev.join(', ')})`;
  loader.querySelector<HTMLElement>('.loader__half--b')!.style.clipPath = `polygon(0% 100%, 100% 100%, ${rev.join(', ')})`;
}

let shown = 0;
let readyFlag = false;
function runCounter() {
  const t0 = performance.now();
  const tick = (now: number) => {
    const t = (now - t0) / 1000;
    const goal = readyFlag ? 100 : Math.min(92, 100 * (1 - Math.exp(-t * 2.2)));
    shown += (goal - shown) * (readyFlag ? 0.25 : 0.2);
    if (readyFlag && 100 - shown < 0.6) shown = 100;
    loaderN.textContent = String(Math.floor(shown)).padStart(2, '0');
    if (shown < 100) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return new Promise<void>((res) => {
    const wait = () => (shown >= 100 ? res() : requestAnimationFrame(wait));
    wait();
  });
}

/* ---------------- scroll -> scene parameters ---------------- */
const sm = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: Params, b: Params, t: number): Params => {
  const o = {} as Params;
  for (const k of Object.keys(a) as (keyof Params)[]) o[k] = a[k] + (b[k] - a[k]) * t;
  return o;
};

function sceneFor(name: string, t: number): Params {
  const narrow = innerWidth / innerHeight < 0.85;
  const P = (p: Partial<Params>): Params => ({ x: 0, y: 0, scale: 0.6, explode: 0, seam: 0.1, spin: 0.08, core: 0, heat: 0, ...p });
  const side = narrow ? 0 : 0.56;
  switch (name) {
    case 'hero':
      return narrow ? P({ y: 0.36, scale: Math.min(0.46, 0.62 * (innerWidth / innerHeight)), seam: 0.08, spin: 0.12 })
                    : P({ x: 0.36, y: 0.2, scale: 0.62, seam: 0.08, spin: 0.12 });
    case 'teardown': {
      if (reduced) return P({ x: side || 0.6, scale: 0.4, explode: 0.2, seam: 0.4, core: 0.3 });
      const e = sm(0.0, 0.32, t);
      const sc = narrow ? Math.min(0.22, 0.34 * (innerWidth / innerHeight)) : 0.34;
      return P({ x: 0, y: narrow ? 0.02 + 0.42 * e : -0.04, scale: 0.42 + (sc - 0.42) * e, explode: e, seam: 0.15 + 0.35 * e, spin: 0.05 - 0.03 * e, core: e });
    }
    case 'thesis':
      return P({ x: side, scale: narrow ? 0.62 : 0.54, explode: 0.34, seam: 0.35, spin: 0.06, core: 0.4 });
    case 'breaks':
      return P({ x: side, scale: narrow ? 0.62 : 0.54, explode: 0.58, seam: 0.65, spin: 0.32, core: 0.6, heat: 1 });
    case 'builds':
      return P({ x: narrow ? 0 : 0.64, scale: 0.52, explode: 0.14, seam: 0.22, spin: 0.08 });
    case 'writes':
      return P({ x: narrow ? 0 : 0.5, y: 0.05, scale: 0.56, explode: 0.9, seam: 0.35, spin: 0.05, core: 0.7 });
    case 'research':
      return P({ x: narrow ? 0 : 0.64, scale: 0.5, explode: 0.1, seam: 0.2, spin: 0.07 });
    case 'path':
      return P({ x: narrow ? 0 : 0.66, scale: 0.5, explode: 0.42, seam: 0.3, spin: 0.06, core: 0.3 });
    case 'mend':
      return narrow ? P({ y: 0.6, scale: Math.min(0.3, 0.46 * (innerWidth / innerHeight)), explode: 0, seam: 0.75, spin: 0.1 })
                    : P({ x: 0.5, y: 0.04, scale: 0.66, explode: 0, seam: 0.75, spin: 0.1 });
  }
  return P({});
}

const scenes = Array.from(document.querySelectorAll<HTMLElement>('[data-scene]'));
function scrollState() {
  const mid = innerHeight * 0.5;
  let idx = 0, t = 0;
  for (let i = 0; i < scenes.length; i++) {
    const r = scenes[i].getBoundingClientRect();
    if (r.top <= mid) { idx = i; t = Math.min(Math.max((mid - r.top) / r.height, 0), 1); }
  }
  const name = scenes[idx].dataset.scene!;
  let p = sceneFor(name, t);
  const blendStart = name === 'teardown' ? 0.86 : 0.62;
  if (idx < scenes.length - 1 && t > blendStart) {
    const next = sceneFor(scenes[idx + 1].dataset.scene!, 0);
    p = mix(p, next, sm(blendStart, 1, t));
  }
  return { name, t, p };
}

/* ---------------- callouts for Fig. 1 ---------------- */
const svg = document.querySelector<SVGSVGElement>('.callouts')!;
const partEls = Array.from(document.querySelectorAll<HTMLElement>('[data-part]'));
partEls.forEach((el, i) => el.setAttribute('data-n', String(i + 1).padStart(2, '0')));
const NS = 'http://www.w3.org/2000/svg';
const lines = partEls.map(() => {
  const g = document.createElementNS(NS, 'g');
  const l1 = document.createElementNS(NS, 'line');
  const l2 = document.createElementNS(NS, 'line');
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('r', '3.5');
  g.append(l1, l2, c);
  g.style.opacity = '0';
  g.style.transition = 'opacity .5s';
  svg.appendChild(g);
  return { g, l1, l2, c };
});
let anchors: number[] = [];

let wasActive = false;
function drawCallouts(scene: SceneApi, name: string, t: number) {
  const active = name === 'teardown' && !reduced;
  if (active && !wasActive) anchors = scene.pickAnchors(partEls.length);
  wasActive = active;
  const ex = scene.currentExplode();
  const narrow = innerWidth < 760;
  const maxParts = narrow ? 6 : partEls.length;
  type Item = { k: number; P: { x: number; y: number }; el: HTMLElement; on: boolean; left: boolean; w: number; h: number; y: number };
  const items: Item[] = [];
  const C = scene.centreOnScreen();
  partEls.forEach((el, k) => {
    const on = active && ex > 0.5 && t > 0.1 + k * 0.03 && t < 0.9 && k < maxParts;
    el.classList.toggle('on', on);
    lines[k].g.style.opacity = on ? '1' : '0';
    if (!active || k >= maxParts) return;
    const P = scene.project(anchors[k]);
    items.push({ k, P, el, on, left: P.x < C.x, w: el.offsetWidth, h: el.offsetHeight, y: 0 });
  });
  if (!active) return;

  const pad = Math.max(20, Math.min(64, innerWidth * 0.04));
  if (!narrow) {
    // two columns either side of the object, like an exploded-view drawing
    const top = 150, bottom = innerHeight - 40;
    for (const side of [true, false]) {
      const col = items.filter((i) => i.left === side).sort((a, b) => a.P.y - b.P.y);
      let y = top;
      for (const it of col) { it.y = Math.max(y, it.P.y - it.h / 2); y = it.y + it.h + 18; }
      let lim = bottom;
      for (let i = col.length - 1; i >= 0; i--) { col[i].y = Math.min(col[i].y, lim - col[i].h); lim = col[i].y - 18; }
      const colW = Math.min(250, C.x - C.r * 1.35 - pad);
      for (const it of col) {
        it.el.classList.toggle('r', side);
        const x = side ? pad + Math.max(0, colW - it.w) : innerWidth - pad - Math.max(it.w, Math.min(250, colW));
        const lx = side ? pad + colW + 14 : innerWidth - pad - Math.min(250, colW) - 14;
        it.el.style.transform = `translate3d(${x.toFixed(1)}px, ${it.y.toFixed(1)}px, 0)`;
        const ly = it.y + 22;
        const ln = lines[it.k];
        const ex1 = side ? lx - 26 : lx + 26;
        ln.l1.setAttribute('x1', it.P.x.toFixed(1)); ln.l1.setAttribute('y1', it.P.y.toFixed(1));
        ln.l1.setAttribute('x2', ex1.toFixed(1)); ln.l1.setAttribute('y2', ly.toFixed(1));
        ln.l2.setAttribute('x1', ex1.toFixed(1)); ln.l2.setAttribute('y1', ly.toFixed(1));
        ln.l2.setAttribute('x2', lx.toFixed(1)); ln.l2.setAttribute('y2', ly.toFixed(1));
        ln.c.setAttribute('cx', it.P.x.toFixed(1)); ln.c.setAttribute('cy', it.P.y.toFixed(1));
      }
    }
  } else {
    // phones: the object sits high, the parts list below in two columns
    const colW = (innerWidth - pad * 2 - 16) / 2;
    const top = innerHeight * 0.6;
    for (const side of [true, false]) {
      const col = items.filter((i) => i.left === side).sort((a, b) => a.P.y - b.P.y);
      let y = top;
      for (const it of col) {
        it.el.classList.remove('r');
        it.el.style.maxWidth = `${colW}px`;
        const x = side ? pad : pad + colW + 16;
        it.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        const ln = lines[it.k];
        const lx = x + 4, ly = y - 4;
        ln.l1.setAttribute('x1', it.P.x.toFixed(1)); ln.l1.setAttribute('y1', it.P.y.toFixed(1));
        ln.l1.setAttribute('x2', lx.toFixed(1)); ln.l1.setAttribute('y2', (ly - 10).toFixed(1));
        ln.l2.setAttribute('x1', lx.toFixed(1)); ln.l2.setAttribute('y1', (ly - 10).toFixed(1));
        ln.l2.setAttribute('x2', lx.toFixed(1)); ln.l2.setAttribute('y2', ly.toFixed(1));
        ln.c.setAttribute('cx', it.P.x.toFixed(1)); ln.c.setAttribute('cy', it.P.y.toFixed(1));
        y += it.h + 16;
      }
    }
  }
}

/* ---------------- cursor ---------------- */
const cursor = document.querySelector<HTMLElement>('.cursor')!;
const cur = { x: innerWidth / 2, y: innerHeight / 2, tx: innerWidth / 2, ty: innerHeight / 2 };
let overLink = false;
document.addEventListener('pointerover', (e) => {
  overLink = !!(e.target as Element).closest?.('a, button');
  cursor.classList.toggle('is-link', overLink);
});
function moveCursor() {
  cur.x += (cur.tx - cur.x) * 0.22;
  cur.y += (cur.ty - cur.y) * 0.22;
  cursor.style.transform = `translate3d(${cur.x}px, ${cur.y}px, 0)`;
}

/* ---------------- boot ---------------- */
const coordEl = document.querySelector<HTMLElement>('[data-coord]');
const canvas = document.querySelector<HTMLCanvasElement>('.gl')!;

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

async function boot() {
  if (!reduced) setupLoader();
  const counter = reduced ? Promise.resolve() : runCounter();
  const minTime = new Promise((r) => setTimeout(r, reduced ? 0 : 900));

  let scene: SceneApi | null = null;
  if (hasWebGL()) {
    try {
      const mod = await import('./scene');
      scene = mod.createScene(canvas, { reduced, lowPower });
    } catch (err) {
      console.warn('WebGL scene unavailable', err);
    }
  }
  if (!scene) html.classList.add('no-webgl');
  await Promise.all([document.fonts?.ready, minTime]);

  if (scene) {
    anchors = scene.pickAnchors(partEls.length);
    const s0 = scrollState();
    scene.setNow({ ...s0.p, explode: Math.max(s0.p.explode, 0) });
    scene.renderOnce(); // compile shaders under the loader
  }
  readyFlag = true;
  await counter;

  // smooth scroll
  let lenis: { raf: (t: number) => void; on: (e: string, f: () => void) => void } | null = null;
  if (!reduced) {
    const { default: Lenis } = await import('lenis');
    lenis = new Lenis({ lerp: 0.09, smoothWheel: true, autoRaf: true }) as never;
  }

  if (scene) {
    const s = scene;
    s.onFrame(() => {
      const st = scrollState();
      s.setTarget(st.p);
      drawCallouts(s, st.name, st.t);
      if (finePointer) {
        moveCursor();
        cursor.classList.toggle('is-seam', !overLink && s.isHitting());
      }
      if (coordEl && s.isHitting()) {
        const h = s.hitCoord();
        coordEl.textContent = `lat ${h.lat >= 0 ? '+' : '−'}${Math.abs(h.lat).toFixed(3)} · lon ${h.lon >= 0 ? '+' : '−'}${Math.abs(h.lon).toFixed(3)}`;
      }
    });

    window.addEventListener('pointermove', (e) => {
      cur.tx = e.clientX; cur.ty = e.clientY;
      s.pointerMove(e.clientX, e.clientY);
    }, { passive: true });
    document.addEventListener('pointerleave', () => s.pointerLeave());
    window.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('a, button')) return;
      s.pointerMove(e.clientX, e.clientY);
      if (finePointer && s.pointerDown()) { e.preventDefault(); html.classList.add('dragging'); }
    });
    window.addEventListener('pointerup', () => { s.pointerUp(); html.classList.remove('dragging'); });
    window.addEventListener('click', (e) => {
      if ((e.target as Element).closest('a, button')) return;
      s.tap();
    });
    window.addEventListener('resize', () => { s.resize(); anchors = s.pickAnchors(partEls.length); });
    document.addEventListener('visibilitychange', () => (document.hidden ? s.pause() : s.resume()));

    if (reduced) {
      s.skipIntro();
      const again = () => { const st = scrollState(); s.setNow({ ...st.p, explode: Math.min(st.p.explode, 0.3), spin: 0 }); s.renderOnce(); };
      again();
      let q = 0;
      window.addEventListener('scroll', () => { cancelAnimationFrame(q); q = requestAnimationFrame(again); }, { passive: true });
      window.addEventListener('resize', again);
    } else {
      s.start();
    }
  } else if (finePointer) {
    window.addEventListener('pointermove', (e) => { cur.tx = e.clientX; cur.ty = e.clientY; }, { passive: true });
    const tick = () => { moveCursor(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }

  if (reduced) {
    loader.classList.add('is-done');
    html.classList.add('ready');
    return;
  }

  loader.classList.add('is-cracked');
  await new Promise((r) => setTimeout(r, 650));
  scene?.intro();
  loader.classList.add('is-open');
  html.classList.add('ready');
  setTimeout(() => loader.classList.add('is-done'), 1400);
  void lenis;
}

boot();
