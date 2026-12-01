'use strict';

/* ------------------------------------------------------------------ *
 *  Model
 *  Coordinates in mm, origin = banjo pivot (= output / gearbox shaft),
 *  x to the right, y DOWN (same as SVG).
 * ------------------------------------------------------------------ */

const DEFAULTS = {
  gears: '21, 35, 50, 84, 100',
  custom: [],                               // [{ z, where: 'any'|'stud'|'driver'|'out' }]
  drivers: '21, 35',
  outputs: '84',
  module: 1.5,
  k: 4.8,                                   // mm per output-gear rev, gearbox pos 1
  box: '1, 1.5, 0.5, 0.25, 1.25, 0.75',     // gearbox factors pos 1..6
  dx: -86, dy: -143,                        // driver shaft relative to pivot (from drawing)
  dboss: 34.8,                              // driver shaft boss diameter
  bx: -68, by: 18,                          // banjo lock bolt (fixed on gearbox), from drawing
  rmin: 42, rmax: 146,                      // stud travel along the 120 mm slot
  hub: 12,                                  // shaft/nut clearance radius
  backlash: 0.15,
  pa: 20,                                   // pressure angle (deg)
};
const DEFAULT_SETUP = { driver: 35, a: 100, compound: true, b: 50, out: 84, pos: 1 };

const LS_KEY = 'lathe-gcalc-v2';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { /* ignore */ }
const cfg = { ...DEFAULTS, ...(saved.cfg || {}) };
const setup = { ...DEFAULT_SETUP, ...(saved.setup || {}) };
// Only store settings the user changed, so improved defaults still reach them.
const save = () => localStorage.setItem(LS_KEY, JSON.stringify({
  cfg: Object.fromEntries(Object.entries(cfg).filter(([k, v]) => v !== DEFAULTS[k])), setup }));

const nums = s => String(s).split(/[,\s;]+/).map(Number).filter(n => n > 0 && Number.isFinite(n));
const counts = list => list.reduce((m, z) => (m[z] = (m[z] || 0) + 1, m), {});
const uniq = list => [...new Set(list)].sort((a, b) => a - b);
/* Gear lists per shaft: owned gears plus any custom ("what if") gears. */
const customs = () => Array.isArray(cfg.custom) ? cfg.custom : [];
const customFor = (...w) => customs().filter(c => c.where === 'any' || w.includes(c.where)).map(c => c.z);
const owned = () => nums(cfg.gears);
const haveCounts = () => counts([...owned(), ...customs().map(c => c.z)]);
const studGears = () => uniq([...owned(), ...customFor('stud')]);
const driverGears = () => uniq([...nums(cfg.drivers).filter(z => owned().includes(z)), ...customFor('driver')]);
const outputGears = () => uniq([...nums(cfg.outputs), ...customFor('out')]);
const isCustom = z => !owned().includes(z) && customs().some(c => c.z === z);
const gz = z => isCustom(z) ? `${z}*` : `${z}`;
const gt = z => `${z}T` + (isCustom(z) ? '*' : '');
const usesCustom = t => [t.driver, t.a, t.compound ? t.b : t.a, t.out].some(isCustom);

const boxFactors = () => { const f = nums(cfg.box); while (f.length < 6) f.push(1); return f.slice(0, 6); };

const tipR = z => cfg.module * (z + 2) / 2;
const pitchR = z => cfg.module * z / 2;
const rootR = z => cfg.module * (z - 2.5) / 2;
const meshDist = (z1, z2) => cfg.module * (z1 + z2) / 2 + Number(cfg.backlash || 0);
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
/* Contact ratio of a gear pair at actual centre distance a (standard addendum = module). */
function contactRatio(z1, z2, a) {
  const m = +cfg.module, al = cfg.pa * Math.PI / 180;
  const r1 = m * z1 / 2, r2 = m * z2 / 2, rb1 = r1 * Math.cos(al), rb2 = r2 * Math.cos(al);
  const ra1 = tipR(z1), ra2 = tipR(z2);
  const aw = Math.acos(Math.min(1, (r1 + r2) * Math.cos(al) / a));
  return (Math.sqrt(ra1 * ra1 - rb1 * rb1) + Math.sqrt(ra2 * ra2 - rb2 * rb2) - a * Math.sin(aw)) / (Math.PI * m * Math.cos(al));
}
const undercutLimit = () => Math.round(2 / Math.sin(cfg.pa * Math.PI / 180) ** 2);
const fmtP = v => fmt(v, 3);
const knobs = pos => pos <= 3 ? { left: String(pos), right: 'S' } : { left: 'S', right: String(pos) };

const fmt = (v, d = 3) => Number.isFinite(v) ? (+v.toFixed(d)).toString() : '–';

function pitchOf(t, pos) {
  const B = t.compound ? t.b : t.a;
  return (t.driver / t.a) * (B / t.out) * cfg.k * boxFactors()[pos - 1];
}

/* Solve banjo position and run every fit check for a train. */
function solve(t) {
  const O = { x: 0, y: 0 };
  const D = { x: +cfg.dx, y: +cfg.dy };
  const B = t.compound ? t.b : t.a;
  const r = meshDist(B, t.out);            // stud ↔ pivot
  const d = meshDist(t.driver, t.a);       // stud ↔ driver
  const L = dist(O, D);
  const checks = [];
  let S, reach = true;

  if (L > r + d || L < Math.abs(r - d)) {
    reach = false;
    // Put the stud on the line toward the driver so something sensible is drawn.
    const u = { x: D.x / L, y: D.y / L };
    S = { x: u.x * r, y: u.y * r };
    checks.push({ ok: false, msg: L > r + d
      ? `Gears can't reach each other: ${fmt(L - r - d, 1)} mm short`
      : `Gears too big for the shaft spacing: ${fmt(Math.abs(r - d) - L, 1)} mm overlap` });
  } else {
    const a = (r * r - d * d + L * L) / (2 * L);
    const h = Math.sqrt(Math.max(0, r * r - a * a));
    const bx = D.x * a / L, by = D.y * a / L;
    const px = -D.y / L, py = D.x / L;
    // Two stud positions satisfy both meshes; use the one the lock bolt can hold.
    const cands = [-1, 1].map(sg => ({ x: bx + sg * h * px, y: by + sg * h * py }))
      .map(p => ({ p, lk: lockAngle(p) }));
    cands.sort((a, b) => b.lk.margin - a.lk.margin);
    S = cands[0].p;
  }

  // Meshing: contact ratio of each driven pair, undercut on small gears
  const pairs = [[t.driver, t.a, d, ['driver', 'a']], [B, t.out, r, [t.compound ? 'b' : 'a', 'out']]];
  if (reach) for (const [z1, z2, cd, ids] of pairs) {
    const eps = contactRatio(z1, z2, cd);
    const ok = eps >= 1.2;
    checks.push({ ok, kind: 'mesh', msg: ok
      ? `${z1}T ↔ ${z2}T mesh: contact ratio ${fmt(eps, 2)}`
      : `${z1}T ↔ ${z2}T mesh too loose: contact ratio ${fmt(eps, 2)} (needs ≥ 1.2)` });
  }
  const zmin = undercutLimit();
  const small = uniq([t.driver, t.a, B, t.out]).filter(z => z < zmin);
  checks.push({ ok: !small.length, kind: 'mesh', msg: small.length
    ? `${small.join('T, ')}T below ${zmin} teeth: undercut, rough meshing`
    : `No undercut (all gears ≥ ${zmin} teeth)` });

  const inSlot = r >= cfg.rmin && r <= cfg.rmax;
  checks.push({ ok: inSlot, msg: inSlot ? `Stud in slot (${fmt(r, 1)} mm from pivot)`
    : `Stud would sit ${fmt(r, 1)} mm from the pivot, outside the slot (${cfg.rmin}–${cfg.rmax} mm)` });

  const hub = +cfg.hub, boss = +cfg.dboss / 2;
  const clash = new Set();
  const need = (cond, msg, ...ids) => { checks.push({ ok: cond, msg }); if (!cond) ids.forEach(i => clash.add(i)); };
  if (reach) {
    const dDO = dist(D, O), dSO = dist(S, O), dSD = dist(S, D);
    if (!t.compound) {
      need(dDO >= tipR(t.driver) + tipR(t.out) + 0.5,
        (dDO >= tipR(t.driver) + tipR(t.out) + 0.5
          ? `${t.driver}T and ${t.out}T (same plane) clear each other by ${fmt(dDO - tipR(t.driver) - tipR(t.out), 1)} mm`
          : `${t.driver}T and ${t.out}T are in the same plane and touch (${fmt(dDO - tipR(t.driver) - tipR(t.out), 1)} mm)`), 'driver', 'out');
    } else {
      need(dSO - tipR(t.a) >= hub, `${t.a}T clears the gearbox shaft by ${fmt(dSO - tipR(t.a) - hub, 1)} mm`, 'a');
      need(dSD - tipR(t.b) >= boss, `${t.b}T clears the driver boss by ${fmt(dSD - tipR(t.b) - boss, 1)} mm`, 'b');
      need(dDO - tipR(t.driver) >= hub, `${t.driver}T clears the gearbox shaft by ${fmt(dDO - tipR(t.driver) - hub, 1)} mm`, 'driver');
      need(dDO - tipR(t.out) >= boss, `${t.out}T clears the driver boss by ${fmt(dDO - tipR(t.out) - boss, 1)} mm`, 'out');
    }
  }

  // Lock bolt: fixed on the gearbox, must sit inside the banjo's short slot.
  if (reach) {
    const lk = lockAngle(S);
    checks.push({ ok: lk.ok, msg: lk.ok
      ? `Lock bolt in short slot (${fmt(lk.margin, 1)}° of swing to spare)`
      : `Banjo can't be locked: bolt is ${fmt(-lk.margin, 1)}° past the end of the short slot` });
  }

  // Inventory
  const have = haveCounts();
  const used = counts([t.driver, t.a, ...(t.compound ? [t.b] : []), t.out]);
  const short = Object.entries(used).filter(([z, n]) => (have[z] || 0) < n).map(([z]) => z + 'T');
  if (short.length) checks.push({ ok: false, msg: `You don't have enough ${short.join(', ')} gears` });
  if (!reach) { clash.add('driver'); clash.add('a'); }
  if (!inSlot) { clash.add('a'); clash.add('b'); }

  const fits = checks.every(c => c.ok);
  const angle = Math.atan2(S.y, S.x) * 180 / Math.PI;
  return { O, D, S, r, d, reach, fits, checks, clash, angle };
}

/* All trains the inventory allows. */
function allTrains() {
  const have = haveCounts(), U = studGears();
  const ok = t => {
    const used = counts([t.driver, t.a, ...(t.compound ? [t.b] : []), t.out]);
    return Object.entries(used).every(([z, n]) => (have[z] || 0) >= n);
  };
  const out = [];
  for (const driver of driverGears()) for (const o of outputGears()) for (const a of U) {
    const s = { driver, a, compound: false, b: a, out: o };
    if (ok(s)) out.push(s);
    for (const b of U) {
      const c = { driver, a, compound: true, b, out: o };
      if (ok(c)) out.push(c);
    }
  }
  return out;
}
const trainLabel = t => t.compound
  ? `${gz(t.driver)} → ${gz(t.a)}/${gz(t.b)} → ${gz(t.out)}`
  : `${gz(t.driver)} → ${gz(t.a)} → ${gz(t.out)}`;

/* ------------------------------------------------------------------ *
 *  SVG drawing
 * ------------------------------------------------------------------ */
const NS = 'http://www.w3.org/2000/svg';
const svg = document.getElementById('view');
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

const gearPathCache = {};
function gearPath(z) {
  const key = z + '@' + cfg.module;
  if (gearPathCache[key]) return gearPathCache[key];
  const rt = tipR(z), rr = rootR(z), p = 2 * Math.PI / z;
  const pt = (r, a) => `${(r * Math.cos(a)).toFixed(3)} ${(r * Math.sin(a)).toFixed(3)}`;
  let d = '';
  for (let k = 0; k < z; k++) {
    const c = k * p;
    d += (k ? 'L' : 'M') + pt(rr, c - 0.5 * p)
      + 'L' + pt(rr, c - 0.27 * p)
      + 'L' + pt(rt, c - 0.13 * p)
      + 'L' + pt(rt, c + 0.13 * p)
      + 'L' + pt(rr, c + 0.27 * p);
  }
  d += 'Z';
  // bore with keyway (cut out via evenodd)
  const bore = Math.min(8, rr * 0.45);
  d += `M${bore} 0A${bore} ${bore} 0 1 0 ${-bore} 0A${bore} ${bore} 0 1 0 ${bore} 0Z`;
  return (gearPathCache[key] = d);
}

// Smooth closed path through points (Catmull-Rom → cubic Bézier)
function smooth(pts) {
  const n = pts.length;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(2)} ${c1[1].toFixed(2)} ${c2[0].toFixed(2)} ${c2[1].toFixed(2)} ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d + 'Z';
}
const capsule = (x1, y1, x2, y2, w) => {
  const a = Math.atan2(y2 - y1, x2 - x1), r = w / 2, nx = -Math.sin(a) * r, ny = Math.cos(a) * r;
  return `M${x1 + nx} ${y1 + ny}L${x2 + nx} ${y2 + ny}A${r} ${r} 0 0 0 ${x2 - nx} ${y2 - ny}L${x1 - nx} ${y1 - ny}A${r} ${r} 0 0 0 ${x1 + nx} ${y1 + ny}Z`;
};

// Short (lock) slot end-arc centres in banjo local coords, measured from the drawing
// where the bolt sits at one end of the slot.
const LOCK_SLOT = [[59.7, 37.2], [35.0, 61.9]];

/* Where the lock bolt falls in the short slot for a stud position S.
   The slot is roughly tangential, so treat it as an angular window seen from the pivot. */
function lockAngle(S) {
  const r = Math.hypot(S.x, S.y);
  const u = { x: S.x / r, y: S.y / r };
  const lat = { x: u.y, y: -u.x };
  const b = { x: +cfg.bx, y: +cfg.by };
  const phi = Math.atan2(b.x * lat.x + b.y * lat.y, b.x * u.x + b.y * u.y) * 180 / Math.PI;
  const [lo, hi] = LOCK_SLOT.map(([a, l]) => Math.atan2(l, a) * 180 / Math.PI).sort((x, y) => x - y);
  const margin = Math.min(phi - lo, hi - phi);
  return { ok: margin >= 0, margin, phi };
}

// Banjo outline in local coords: [along arm, lateral], traced from the drawing (pivot = 0,0)
const BANJO = [[-21, 0], [-5, 27], [15, 47], [21, 64], [34, 73], [43, 71], [71, 45], [72, 29], [84, 20],
  [120, 19.5], [154, 19.5], [171, 0], [154, -19.5], [60, -20], [-1.5, -20], [-15, -14]];

let scene = null;     // live drawing state for animation
let phase = 0;        // driver rotation (rad)

function draw() {
  const t = currentTrain();
  const g = solve(t);
  svg.textContent = '';
  const showDims = document.getElementById('dims').checked;

  // Gearbox / cover outline (from the drawing; pivot 55 mm from right edge, 100 mm from top)
  el('path', { class: 'body', d: 'M-140 -100H55V45H-43V145H-140Z' }, svg);
  el('rect', { class: 'body', x: -154, y: -115, width: 40, height: 15 }, svg);
  el('rect', { class: 'body', x: -56, y: -115, width: 40, height: 15 }, svg);
  // Headstock (from drawing) and driver shaft boss
  el('path', { class: 'body head', d: 'M-352 -300H19.4V-167.2L-13.3 -114.5H-153.4V-93.5H-170.1V-120H-352Z' }, svg);
  el('circle', { class: 'boss', cx: cfg.dx, cy: cfg.dy, r: cfg.dboss / 2 }, svg);

  // Banjo
  const u = { x: g.S.x / g.r, y: g.S.y / g.r };
  const lat = { x: u.y, y: -u.x };
  const W = ([al, la]) => [al * u.x + la * lat.x, al * u.y + la * lat.y];
  const banjo = el('g', {}, svg);
  el('path', { class: 'banjo', d: smooth(BANJO.map(W)) }, banjo);
  const s1 = W([42.2, 0]), s2 = W([146.5, 0]);
  el('path', { class: 'slot', d: capsule(...s1, ...s2, 15) }, banjo);
  el('path', { class: 'slot', d: capsule(...W(LOCK_SLOT[0]), ...W(LOCK_SLOT[1]), 10) }, banjo);

  // Gears: back plane first (driver + A), then front plane (B + output)
  const gears = [];
  const addGear = (id, z, c, plane) => {
    const grp = el('g', {}, svg);
    const cls = 'gear ' + plane + (g.clash.has(id) ? ' clash' : '') + (isCustom(z) ? ' custom' : '');
    const path = el('path', { class: cls, d: gearPath(z), 'fill-rule': 'evenodd' }, grp);
    el('circle', { class: 'pitchc', cx: 0, cy: 0, r: pitchR(z) }, grp);
    el('line', { class: 'mark', x1: rootR(z) * 0.55, y1: 0, x2: rootR(z) * 0.85, y2: 0 }, grp);
    const obj = { id, z, c, grp, phase: 0 };
    gears.push(obj);
    return obj;
  };
  // Per the thread plate: driver + A always in the back plane; B + output in front for
  // compound, while a simple train moves the output gear back into the driver's plane.
  const back = 'back';
  const gD = addGear('driver', t.driver, g.D, back);
  const gA = addGear('a', t.a, g.S, back);
  const gB = t.compound ? addGear('b', t.b, g.S, 'front') : gA;
  const gO = addGear('out', t.out, g.O, t.compound ? 'front' : 'back');

  // Shafts
  for (const c of [g.D, g.S, g.O]) el('circle', { class: 'shaft', cx: c.x, cy: c.y, r: 4 }, svg);
  // Lock bolt (hex nut), fixed on the gearbox
  const hex = [...Array(6)].map((_, i) => `${+cfg.bx + 6.5 * Math.cos(i * Math.PI / 3)},${+cfg.by + 6.5 * Math.sin(i * Math.PI / 3)}`).join(' ');
  el('polygon', { class: 'bolt' + (g.checks.some(c => !c.ok && c.msg.startsWith('Banjo can')) ? ' bad' : ''), points: hex }, svg);
  el('circle', { class: 'shaft', cx: cfg.bx, cy: cfg.by, r: 3 }, svg);

  // Labels
  const lab = (c, txt, dy = 0) => { const n = el('text', { class: 'lbl', x: c.x, y: c.y + dy }, svg); n.textContent = txt; };
  lab(g.D, `${gt(t.driver)}`, -9);
  lab(g.S, t.compound ? `${gz(t.a)}/${gt(t.b)}` : `${gt(t.a)}`, -9);
  lab(g.O, `${gt(t.out)}`, -9);

  // Dimensions
  if (showDims) {
    const dimLine = (p, q, text, off = 5) => {
      el('line', { class: g.reach ? 'dim' : 'warn-ln', x1: p.x, y1: p.y, x2: q.x, y2: q.y }, svg);
      const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, a = Math.atan2(q.y - p.y, q.x - p.x);
      let deg = a * 180 / Math.PI; if (deg > 90) deg -= 180; if (deg < -90) deg += 180;
      const n = el('text', { class: 'dim-t', x: mx - Math.sin(a) * off, y: my + Math.cos(a) * off,
        'text-anchor': 'middle', transform: `rotate(${deg} ${mx - Math.sin(a) * off} ${my + Math.cos(a) * off})` }, svg);
      n.textContent = text;
    };
    dimLine(g.D, g.S, `${fmt(g.d, 2)} mm`);
    dimLine(g.S, g.O, `${fmt(g.r, 2)} mm`);
  }

  // Fit viewBox to content
  const pts = [[-160, -120], [60, 150]];
  for (const o of gears) { const R = tipR(o.z); pts.push([o.c.x - R, o.c.y - R], [o.c.x + R, o.c.y + R]); }
  for (const p of BANJO.map(W)) pts.push(p);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), pad = 12;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  svg.setAttribute('viewBox', `${x0} ${y0} ${Math.max(...xs) + pad - x0} ${Math.max(...ys) + pad - y0}`);

  scene = { t, g, gD, gA, gB, gO };
  pose();
}

// Set every gear's rotation from the driver phase so teeth stay meshed.
function pose() {
  if (!scene) return;
  const { t, g, gD, gA, gB, gO } = scene;
  const follow = (phi1, z1, c1, z2, c2) => {
    const a = Math.atan2(c2.y - c1.y, c2.x - c1.x);
    return a + Math.PI + Math.PI / z2 - (z1 / z2) * (phi1 - a);
  };
  const pD = phase;
  const pA = follow(pD, t.driver, g.D, t.a, g.S);
  const pO = follow(pA, t.compound ? t.b : t.a, g.S, t.out, g.O);
  const set = (o, p, c) => o.grp.setAttribute('transform', `translate(${c.x} ${c.y}) rotate(${p * 180 / Math.PI})`);
  set(gD, pD, g.D); set(gA, pA, g.S); if (gB !== gA) set(gB, pA, g.S); set(gO, pO, g.O);
}

let last = performance.now();
function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (document.getElementById('animate').checked) { phase += dt * 0.6; pose(); }
  requestAnimationFrame(tick);
}

/* ------------------------------------------------------------------ *
 *  UI
 * ------------------------------------------------------------------ */
const $ = id => document.getElementById(id);
const currentTrain = () => ({ driver: +setup.driver, a: +setup.a, compound: !!setup.compound, b: +setup.b, out: +setup.out });

function fillSelect(sel, list, value) {
  sel.textContent = '';
  for (const z of list) { const o = document.createElement('option'); o.value = z; o.textContent = `${gt(z)}`; sel.appendChild(o); }
  if (!list.includes(+value) && list.length) value = list[0];
  sel.value = value;
  return +value;
}

function buildSetupControls() {
  const U = studGears();
  setup.driver = fillSelect($('s-driver'), driverGears(), setup.driver);
  setup.a = fillSelect($('s-a'), U, setup.a);
  setup.b = fillSelect($('s-b'), U, setup.b);
  setup.out = fillSelect($('s-out'), outputGears(), setup.out);
  renderCustomList();
  $('s-compound').checked = setup.compound;
  const seg = $('s-pos'); seg.textContent = '';
  for (let i = 1; i <= 6; i++) {
    const b = document.createElement('button');
    b.textContent = i; b.type = 'button';
    b.className = i === setup.pos ? 'on' : '';
    b.onclick = () => { setup.pos = i; update(); };
    seg.appendChild(b);
  }
}

function knobHTML(pos) {
  const k = knobs(pos);
  const b = v => `<b class="${v === 'S' ? 's' : ''}">${v}</b>`;
  return `Left knob ${b(k.left)} &nbsp; Right knob ${b(k.right)}`;
}
const knobText = pos => { const k = knobs(pos); return `L ${k.left} · R ${k.right}`; };

function assemblyRows(t) {
  // Plate convention: back = next to the machine, front = outside.
  return t.compound ? [
    ['Top (driver) shaft', gt(t.driver), ''],
    ['Banjo stud', gt(t.a), gt(t.b)],
    ['Gearbox shaft', 'spacer', gt(t.out)],
  ] : [
    ['Top (driver) shaft', gt(t.driver), ''],
    ['Banjo stud', gt(t.a) + ' (idler)', ''],
    ['Gearbox shaft', gt(t.out), 'spacer'],
  ];
}

/* Mark dropdown options that would make the current setup fail. */
function markOptions() {
  const t = currentTrain();
  for (const [id, key] of [['s-driver', 'driver'], ['s-a', 'a'], ['s-b', 'b'], ['s-out', 'out']]) {
    for (const o of $(id).options) {
      const alt = { ...t, [key]: +o.value };
      if (key === 'a' && !t.compound) alt.b = alt.a;
      o.textContent = `${gt(+o.value)}` + (isCustom(+o.value) ? ' (custom)' : '') + (solve(alt).fits ? '' : '  — won’t fit');
    }
  }
}

function nearestFitting(p) {
  let best = null;
  for (const t of allTrains()) {
    if (!solve(t).fits) continue;
    for (let pos = 1; pos <= 6; pos++) {
      const q = pitchOf(t, pos), e = Math.abs(q - p) / p;
      if (!best || e < best.e - 1e-12 || (Math.abs(e - best.e) < 1e-12 && !t.compound && best.t.compound)) best = { t, pos, q, e };
    }
  }
  return best;
}

const WHERE_LABEL = { any: 'any shaft', stud: 'banjo stud', driver: 'driver shaft', out: 'gearbox shaft' };

function renderCustomList() {
  const box = $('cg-list');
  box.innerHTML = customs().map((c, i) => `<span class="chip">${c.z}T <small>· ${WHERE_LABEL[c.where]} · Ø${fmt(2 * tipR(c.z), 1)}</small>` +
    `<button data-i="${i}" title="Remove ${c.z}T" aria-label="Remove ${c.z}T">×</button></span>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => {
    cfg.custom = customs().filter((_, i) => i !== +b.dataset.i);
    buildSetupControls(); update();
  });
}

/* Add a custom gear and put it straight into the matching slot so the result shows at once. */
function addCustomGear(z, where, select = true) {
  cfg.custom = [...customs(), { z, where }];
  if (select) {
    if (where === 'driver') setup.driver = z;
    else if (where === 'out') setup.out = z;
    else if (where === 'stud-b') { setup.compound = true; setup.b = z; }
    else setup.a = z;
  }
  if (where === 'stud-b') cfg.custom[cfg.custom.length - 1].where = 'stud';
  buildSetupControls(); update();
}

function onAddCustom() {
  const z = Math.round(parseFloat($('cg-z').value));
  const msg = $('cg-msg');
  if (!(z >= 10 && z <= 250)) { msg.textContent = 'Enter a tooth count between 10 and 250.'; msg.className = 'hint bad'; return; }
  msg.textContent = ''; msg.className = 'hint';
  $('cg-z').value = '';
  addCustomGear(z, $('cg-where').value);
}

/* With one extra gear, which tooth count gets closest to the target? */
function suggestGears(target) {
  const saved = cfg.custom, out = [];
  for (const where of ['stud', 'stud-b', 'driver', 'out']) {
    let best = null;
    for (let z = 15; z <= 127; z++) {
      // Only owned gears + this one candidate, so it really is one extra gear
      cfg.custom = [{ z, where: where === 'stud-b' ? 'stud' : where }];
      for (const t of allTrains()) {
        // The new gear must sit where we're proposing it
        const slot = { stud: t.a, 'stud-b': t.compound ? t.b : null, driver: t.driver, out: t.out }[where];
        if (slot !== z) continue;
        if (!solve(t).fits) continue;
        for (let pos = 1; pos <= 6; pos++) {
          const e = Math.abs(pitchOf(t, pos) - target) / target;
          if (!best || e < best.e - 1e-12 || (Math.abs(e - best.e) < 1e-12 && !t.compound && best.t.compound))
            best = { z, where, t, pos, e, p: pitchOf(t, pos) };
        }
      }
    }
    if (best) out.push(best);
  }
  cfg.custom = saved;
  return out.sort((a, b) => a.e - b.e);
}

function update() {
  save();
  $('row-b').classList.toggle('hidden', !setup.compound);
  [...$('s-pos').children].forEach((b, i) => b.classList.toggle('on', i + 1 === setup.pos));
  const t = currentTrain();
  const g = solve(t);
  const p = pitchOf(t, setup.pos);
  const fails = g.checks.filter(c => !c.ok);

  $('r-card').classList.toggle('bad', !g.fits);
  $('r-verdict').className = 'verdict ' + (g.fits ? 'ok' : 'bad');
  $('r-verdict').textContent = g.fits ? '✓ Fits and meshes on the machine'
    : `✗ Won’t work: ${fails[0].msg}` + (fails.length > 1 ? ` (+${fails.length - 1} more)` : '');
  $('r-pitch').textContent = fmtP(p);
  $('r-tpi').textContent = fmt(25.4 / p, 2);
  $('r-knobs').innerHTML = knobHTML(setup.pos);
  $('r-knobhint').textContent = '(' + knobText(setup.pos) + ')';
  $('r-status').innerHTML = g.checks.map(c => `<div class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'} ${c.msg}</div>`).join('');
  if (!g.fits) $('r-status').parentElement.open = true;

  const sug = $('r-suggest'); sug.textContent = '';
  if (!g.fits) {
    const n = nearestFitting(p);
    if (n) {
      const btn = document.createElement('button');
      btn.className = 'suggest';
      btn.innerHTML = `Closest setup that works: <b>${trainLabel(n.t)}</b>, ${knobText(n.pos)} → ${fmtP(n.q)} mm` +
        (n.e < 1e-9 ? ' (same pitch)' : ` (${n.q > p ? '+' : ''}${fmt((n.q - p) / p * 100, 1)}%)`);
      btn.onclick = () => loadTrain(n.t, n.pos);
      sug.appendChild(btn);
    }
  }

  $('r-asm').innerHTML = '<thead><tr><th>Shaft</th><th>Back</th><th>Front</th></tr></thead><tbody>' +
    assemblyRows(t).map(([k, b, f]) => `<tr><td>${k}</td><td class="${b && b !== 'spacer' ? 'g' : 'none'}">${b || '—'}</td>` +
      `<td class="${f && f !== 'spacer' ? 'g' : 'none'}">${f || '—'}</td></tr>`).join('') + '</tbody>';

  const ratio = (t.driver / t.a) * ((t.compound ? t.b : t.a) / t.out);
  const rows = [
    ['Train', trainLabel(t)],
    ['Gear ratio (driver → gearbox gear)', `${fmt(ratio, 5)}  (1 : ${fmt(1 / ratio, 4)})`],
    ['Gearbox factor', fmt(boxFactors()[setup.pos - 1], 4)],
    ['Stud distance from pivot', fmt(g.r, 2) + ' mm'],
    ['Driver ↔ stud centre distance', fmt(g.d, 2) + ' mm'],
    ['Banjo arm angle', g.reach ? fmt(g.angle, 1) + '°' : '–'],
  ];
  $('r-geom').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');

  markOptions();
  draw();
  renderFind();
  renderChart();
}

function loadTrain(t, pos) {
  Object.assign(setup, { driver: t.driver, a: t.a, compound: t.compound, b: t.b, out: t.out, pos });
  buildSetupControls();
  switchTab('setup');
  update();
}

function renderFind() {
  const v = parseFloat($('f-target').value);
  const tbl = $('f-results'), msg = $('f-msg');
  if (!(v > 0)) { tbl.innerHTML = ''; msg.textContent = 'Enter a target pitch.'; return; }
  const target = $('f-unit').value === 'tpi' ? 25.4 / v : v;
  const tol = Math.max(0, parseFloat($('f-tol').value) || 0) / 100;
  const fitOnly = $('f-fitonly').checked;
  // One row per distinct pitch: prefer setups that fit, then simple trains, then lower gearbox positions.
  const byPitch = new Map();
  for (const t of allTrains()) {
    const fits = solve(t).fits;
    if (fitOnly && !fits) continue;
    for (let pos = 1; pos <= 6; pos++) {
      const p = pitchOf(t, pos), key = p.toFixed(6);
      const r = { t, pos, p, err: (p - target) / target, fits };
      const cur = byPitch.get(key);
      const better = !cur || (r.fits && !cur.fits) || (r.fits === cur.fits && !r.t.compound && cur.t.compound);
      if (better) byPitch.set(key, r);
    }
  }
  const all = [...byPitch.values()].sort((a, b) => Math.abs(a.err) - Math.abs(b.err));
  let rows = all.filter(r => Math.abs(r.err) <= tol + 1e-12);
  if (rows.length) msg.textContent = `${rows.length} setup${rows.length > 1 ? 's' : ''} within ±${fmt(tol * 100, 2)}%. Click a row to load it.`;
  else { rows = all.slice(0, 5); msg.textContent = `Nothing within ±${fmt(tol * 100, 2)}% with your gears. Closest options — click to load:`; }
  tbl.innerHTML = rows.length ? `<thead><tr><th>Train</th><th>Knobs</th><th>Pitch</th><th>Error</th></tr></thead><tbody>` +
    rows.map((r, i) => `<tr data-i="${i}" class="${r.fits ? '' : 'nofit'}"><td>${trainLabel(r.t)}${r.fits ? '' : ' ✗'}</td><td>${knobText(r.pos)}</td>` +
      `<td>${fmtP(r.p)} mm</td>` +
      `<td class="${Math.abs(r.err) < 1e-9 ? 'err0' : ''}">${Math.abs(r.err) < 1e-9 ? 'exact' : (r.err > 0 ? '+' : '') + fmt(r.err * 100, 1) + '%'}</td></tr>`).join('') +
    `</tbody>` : '';
  tbl.querySelectorAll('tbody tr[data-i]').forEach(tr => tr.onclick = () => { const r = rows[+tr.dataset.i]; loadTrain(r.t, r.pos); });

  // Suggest one extra gear when nothing is exact
  const sg = $('f-suggest'); sg.textContent = '';
  const exact = all.some(r => r.fits && Math.abs(r.err) < 1e-9);
  if (!exact && !$('tab-find').classList.contains('hidden')) {
    const list = suggestGears(target).filter(x => x.e < Math.abs(all[0] ? all[0].err : 1) - 1e-9 || !all.length).slice(0, 3);
    if (list.length) {
      const h = document.createElement('p'); h.className = 'hint'; h.textContent = 'Or make one extra gear:'; sg.appendChild(h);
      for (const x of list) {
        const b = document.createElement('button'); b.className = 'suggest';
        const where = { stud: 'on the banjo stud', 'stud-b': 'as the second stud gear', driver: 'on the driver shaft', out: 'on the gearbox shaft' }[x.where];
        b.innerHTML = `Add a <b>${x.z}T</b> ${where} → ${fmtP(x.p)} mm ` + (x.e < 1e-9 ? '<b>(exact)</b>' : `(${x.p > target ? '+' : '−'}${fmt(x.e * 100, 2)}%)`) +
          `<br><small>${x.t.compound ? `${x.t.driver} → ${x.t.a}/${x.t.b} → ${x.t.out}` : `${x.t.driver} → ${x.t.a} → ${x.t.out}`}, ${knobText(x.pos)}</small>`;
        b.onclick = () => { addCustomGear(x.z, x.where, false); loadTrain(x.t, x.pos); };
        sg.appendChild(b);
      }
    }
  }
}

function renderChart() {
  const cur = trainLabel(currentTrain());
  const trains = allTrains().map(t => ({ t, g: solve(t), p1: pitchOf(t, 1) }))
    .sort((a, b) => (b.g.fits - a.g.fits) || a.p1 - b.p1);
  const head = `<tr><th>Train</th>${[1, 2, 3, 4, 5, 6].map(i => `<th>${knobText(i).replace(' · ', '<br>')}</th>`).join('')}</tr>`;
  const firstBad = trains.findIndex(r => !r.g.fits);
  const body = trains.map((r, i) => (i === firstBad ? `<tr class="sep"><td colspan="7">Won’t fit on this machine</td></tr>` : '') +
    `<tr data-i="${i}" class="${trainLabel(r.t) === cur ? 'cur' : ''} ${r.g.fits ? '' : 'nofit-row'}"><td>${trainLabel(r.t)}</td>` +
    [1, 2, 3, 4, 5, 6].map(pos => `<td class="${r.g.fits ? '' : 'nofit'}" data-pos="${pos}">${fmtP(pitchOf(r.t, pos))}</td>`).join('') + '</tr>').join('');
  $('c-table').innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
  $('c-table').querySelectorAll('tbody tr[data-i] td[data-pos]').forEach(td => td.onclick = () => {
    const r = trains[+td.parentElement.dataset.i]; loadTrain(r.t, +td.dataset.pos);
  });
}

function switchTab(name) {
  if (name === 'find') setTimeout(renderFind, 0);
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + name));
}

const MACHINE_FIELDS = { 'm-gears': 'gears', 'm-drivers': 'drivers', 'm-outputs': 'outputs', 'm-module': 'module',
  'm-pa': 'pa', 'm-k': 'k', 'm-box': 'box', 'm-dx': 'dx', 'm-dy': 'dy', 'm-dboss': 'dboss', 'm-bx': 'bx', 'm-by': 'by', 'm-rmin': 'rmin', 'm-rmax': 'rmax', 'm-hub': 'hub', 'm-backlash': 'backlash' };

function loadMachineFields() {
  for (const [id, key] of Object.entries(MACHINE_FIELDS)) $(id).value = cfg[key];
}

function init() {
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  loadMachineFields();
  for (const [id, key] of Object.entries(MACHINE_FIELDS)) {
    $(id).addEventListener('change', () => {
      const raw = $(id).value;
      cfg[key] = $(id).type === 'number' ? parseFloat(raw) : raw;
      buildSetupControls(); update();
    });
  }
  $('m-reset').onclick = () => { if (!confirm('Reset all machine settings to the defaults?')) return; Object.assign(cfg, DEFAULTS); loadMachineFields(); buildSetupControls(); update(); };

  $('s-driver').onchange = e => { setup.driver = +e.target.value; update(); };
  $('s-a').onchange = e => { setup.a = +e.target.value; update(); };
  $('s-b').onchange = e => { setup.b = +e.target.value; update(); };
  $('s-out').onchange = e => { setup.out = +e.target.value; update(); };
  $('s-compound').onchange = e => { setup.compound = e.target.checked; update(); };
  $('dims').onchange = draw;
  $('cg-add').onclick = onAddCustom;
  $('cg-z').addEventListener('keydown', e => { if (e.key === 'Enter') onAddCustom(); });
  $('cg-z').addEventListener('input', () => { const z = Math.round(parseFloat($('cg-z').value)); $('cg-msg').className = 'hint'; $('cg-msg').textContent = z >= 10 ? `${z}T: Ø ${fmt(2 * tipR(z), 1)} mm outside, Ø ${fmt(2 * pitchR(z), 1)} mm pitch` : ''; });
  for (const id of ['f-target', 'f-unit', 'f-fitonly', 'f-tol']) $(id).addEventListener('input', renderFind);

  buildSetupControls();
  update();
  requestAnimationFrame(tick);
}
init();
