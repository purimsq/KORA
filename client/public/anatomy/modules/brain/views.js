// @ts-check
// Brain Atlas: what only this atlas does. The rest is the shared atlas engine (../atlas-engine/atlas.js), which the
// page starts with `extend: views`. The engine hands this file what it may use (api) and calls the functions returned
// at the bottom at fixed points: when it makes a piece, works out what is drawn, is about to show or ask about a
// part, gets a voice phrase, and so on.
//
// Three things live here:
//  - The see-through brain: a zoom area (the page's `zooms`: one per region of the map, plus the deep structures
//    together) shows its own parts solid and the rest of the brain as a hollow outline.
//  - Home views: every structure has a view where it is in plain sight: its own region, from the side set in data.js
//    (the unit's `view`), with what covers it taken away (`hide`, `pull`). Showing a structure opens it.
//  - Taking pieces away and putting them back: what a view takes away (the pieces over a structure, the other half of
//    the brain) slides off and fades, and slides back when it is needed again.

export function views(api) {
  const { BONE, DATA, THREE, UNIT, VIEW_DIRS, ZOOMS, applyVisibility, bones, fitDistance, flyTo, inSide, inView, onScreen, renderZoom, scopeSphere, setView, state, studyPick, zoomDir, zoomed } = api;
  // (this changes while the atlas runs, so it is read and set through api each time: autoView)

  /* ---------------- the see-through brain ---------------- */
  // The brain's outer surface as a translucent shell (one smooth closed mesh, built from the whole model by
  // tools-src/brain-atlas/shell/). It is drawn round
  // every zoom area but the whole brain, so what the area leaves out still shows as an outline: where the cerebellum
  // is when only the brainstem is solid, and so on. It is never cut in half: with one side of a region shown, the
  // other side is part of the outline. The one exception is the Cortex with one half shown: that half is seen from the
  // midline, and the outline of the other half would lie over it, so there is none (splitCortex).
  let shellMesh = null;
  // The shell is only drawn over the parts of the brain that are not: in the Cortex view the cortex is solid, so the
  // shell shows just the brainstem and cerebellum; with only the left half of the cerebellum shown, its right half;
  // where a home view hides the gyri that cover a structure, those gyri. For that, every point of the shell knows
  // which piece lies under it: the nearest, if one is within NEAR (worked out once, when the model loads, through a
  // grid of the pieces' points). Where the shell bridges a gap and no piece is that near (in front of the brainstem,
  // between the temporal lobes), it belongs to no piece and is always drawn: as one sheet, not cut into scraps by
  // whichever piece happens to be nearest.
  const NEAR = 0.007;
  let shellPiece = null, shellPieces = [];   // per shell point: the number of the piece under it; -1 = none that near
  function mapShell() {
    const CELL = 0.0035, key = (x, y, z) => (Math.floor(x / CELL) + 512) + (Math.floor(y / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512) * 1048576;
    const grid = new Map(), v = new THREE.Vector3();
    shellPieces = [...bones.values()];
    shellPieces.forEach((r, n) => {
      const pos = r.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(r.mesh.matrixWorld);
        const k = key(v.x, v.y, v.z); let c = grid.get(k); if (!c) grid.set(k, c = []); c.push(v.x, v.y, v.z, n);
      }
    });
    const pos = shellMesh.geometry.attributes.position, reach = Math.ceil(NEAR / CELL);
    shellPiece = new Int16Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(shellMesh.matrixWorld);
      let found = -1, best = NEAR * NEAR;
      for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) for (let c = -reach; c <= reach; c++) {
        const g = grid.get(key(v.x + a * CELL, v.y + b * CELL, v.z + c * CELL)); if (!g) continue;
        for (let j = 0; j < g.length; j += 4) { const d = (g[j] - v.x) ** 2 + (g[j + 1] - v.y) ** 2 + (g[j + 2] - v.z) ** 2; if (d < best) { best = d; found = g[j + 3]; } }
      }
      shellPiece[i] = found;
    }
    shellMesh.geometry.setAttribute('aShow', new THREE.BufferAttribute(new Float32Array(pos.count).fill(1), 1));
  }
  const hollow = () => state.view !== 'all' && ZOOMS.some(z => z.key === state.view);   // (not the lobes reached by voice: they are the solid brain, zoomed in)
  const splitCortex = () => state.view === 'cortex' && state.viewSide !== 'both';
  // What a structure's home view takes away, from data.js: `hide`, what has to go for it to be clicked at all (the
  // midbrain round the red nucleus, the gyri over the insula), taken away for a question too; and `pull`, what covers
  // most of it from where it is seen (the gyri either side of a sulcus), taken away only to show it. Either names
  // structures, or a whole group of them (a lobe). They go on both sides, so what is taken away is the same on the left
  // and the right (both putamens for the globus pallidus); where a view keeps one half of the brain, only that half's.
  const unitsIn = (list) => (list || []).flatMap(k => UNIT[k] ? [k] : (DATA.groups[k] || {}).units || []);
  const hideOf = (unit) => unitsIn(UNIT[unit].hide);
  const takeOf = (unit) => [...new Set([...hideOf(unit), ...unitsIn(UNIT[unit].pull)])];
  const takenUnits = new Set();  // units taken away by the home view of the structure being shown...
  let takenSide = 'both';        // ...on this side
  const taken = new Set();       // ...and so these pieces
  const homeShow = new Set();    // units kept in view for the structure being shown or asked about, whatever the zoom area leaves out
  let autoSet = false;           // the current zoom area / side was set by a home view (not by the person): undone for the next question

  function setHomeSets(take, show, side = 'both') {
    const same = (a, b) => a.size === b.length && b.every(k => a.has(k));
    if (same(takenUnits, take) && takenSide === side && same(homeShow, show)) return false;
    takenUnits.clear(); take.forEach(k => takenUnits.add(k)); takenSide = side;
    taken.clear(); for (const r of bones.values()) if (takenUnits.has(r.data.unit) && inSide(r.data, side)) taken.add(r.id);
    homeShow.clear(); show.forEach(k => homeShow.add(k));
    applyVisibility(); renderZoom(); return true;
  }
  function clearHomeSets() { takenUnits.clear(); taken.clear(); homeShow.clear(); }

  // The least a question has to open for the structure to be clicked: nothing for what lies on the outside of the brain
  // (so a question never narrows the answer down: picking a region to look at is for the person to do, with the zoom
  // areas), the deep view for the structures under the cortex, the ventricles' own view for them. Cortex that other
  // cortex covers (the insula) stays on the whole brain, with the gyri over it taken away (its `hide`). A question
  // never moves anything: what it opens is there at once (see "taking pieces away" below).
  const INSIDE = { subcortical: 'deep', dience: 'deep', ventricles: 'ventricles' };
  const reachIn = (d) => INSIDE[d.region] || 'all';

  // Selecting a structure in Study (a click on it, or the first one when Study starts) never changes the view: which
  // parts are solid and which are outline changes only when a part of the map or a view button is chosen, or when an
  // arrow key or a search goes to a structure (showBones, below). The one exception is a structure that isn't drawn in
  // the current view at all (Study starting while another region is being looked at): it gets its own.
  function keepInView(ids) {
    const recs = [...ids].map(id => bones.get(id)).filter(Boolean);
    if (!recs.length) return;
    const units = [...new Set(recs.map(r => r.data.unit))];
    if (recs.some(r => r.mesh.visible)) { setHomeSets([...takenUnits], units, takenSide); return; }   // (what was kept in view for the last selection goes; nothing else moves)
    setView(recs[0].data.region, 'both', false);
    setHomeSets(hideOf(recs[0].data.unit), units);
    autoSet = true;
  }
  // A question: make sure the structure asked about can be clicked. If it can't be in the current view, go to the least
  // that makes it reachable, and hide what encloses it (the midbrain round the red nucleus). This counts as set by the
  // home view, so the next question undoes it.
  function openForQuestion(ids) {
    const recs = [...ids].map(id => BONE[id]).filter(Boolean);
    if (!recs.length) return;
    if (autoSet) still(resetAutoView);   // (the first question after Explore: what a structure's view took away comes back first)
    const d = recs[0], need = reachIn(d);
    let changed = false;
    still(() => {
      const drawn = recs.every(x => inView(x) || (state.view === need && inSide(x, state.viewSide)));
      if (!drawn || (need !== 'all' && state.view === 'all')) { setView(need, 'both', false); changed = true; }
      if (setHomeSets(hideOf(d.unit), [...new Set(recs.map(x => x.unit))])) changed = true;
    });
    if (changed) autoSet = true;
  }
  function resetAutoView() {
    autoSet = false;
    clearHomeSets();
    if (state.view !== 'all' || state.viewSide !== 'both') setView('all', 'both', false); else { applyVisibility(); renderZoom(); }
  }

  /* ---------------- home views ---------------- */
  /* Every structure has one, where it is in plain sight: its region alone inside the see-through brain, seen from one
     side ('lateral' is its own side), or its half of the brain seen from the midline ('medial'), with the parts that
     enclose or cover it taken away. These are the unit's `view`, `hide` and `pull` in data.js; a part of the cortex
     that has something taken away is shown on the whole brain, so the gap shows what lies under it. The test
     tests/atlas/brain-views.spec.ts measures how much of every structure its view leaves in sight. Showing a structure (a Study step, a practice reveal, a search) applies its home view once;
     nothing is hidden or shown while the camera then moves. The camera only moves when the view changes or the
     structure is off screen, so a view you turned by hand is kept between structures that share it. */
  const sideOf = (r) => r.data.side === 'L' ? 'left' : r.data.side === 'R' ? 'right' : null;
  const homeHalf = (u) => u.view === 'medial' ? 'right' : 'left';   // which one of a pair a structure's home view shows
  function homeView(members, focus) {
    const f = focus || members[0], u = UNIT[f.data.unit];
    // The camera stays on the brain's left between structures (the usual view and a side view of a pair are from there),
    // so it doesn't swing from one side to the other: a pair is shown on the left, and where a view keeps one half of the
    // brain (the medial view, seen from the midline) it keeps the right half, seen from the left. A side asked for wins:
    // the reveal after a wrong click is on the side clicked.
    const own = (focus && sideOf(focus)) || homeHalf(u), take = takeOf(f.data.unit);
    const zoom = take.length && f.data.region === 'cortex' ? 'all' : f.data.region;
    // (VIEW_DIRS.left puts the camera on the left)
    if (u.view === 'medial') return { zoom, side: own, dir: own === 'left' ? 'right' : 'left', take };
    // a direction of its own, where none of the standard ones shows the structure well: [x, y, z] toward the camera for
    // the left one of a pair (left, up, front), mirrored for the right one
    if (Array.isArray(u.view)) return { zoom, side: 'both', dir: [u.view[0] * (own === 'left' ? 1 : -1), u.view[1], u.view[2]], take };
    return { zoom, side: 'both', dir: u.view === 'lateral' ? own : u.view, take };
  }
  const dirOf = (dir) => Array.isArray(dir) ? new THREE.Vector3(...dir) : VIEW_DIRS[dir];
  let whole = 0;   // the radius of the whole brain, worked out once
  function wholeRadius() {
    if (!whole) { const box = new THREE.Box3(); for (const r of bones.values()) box.union(r.box); whole = box.getBoundingSphere(new THREE.Sphere()).radius; }
    return whole;
  }
  // How much to keep in frame round a sphere: in the see-through brain at least about half the brain, so its outline
  // still reads as a landmark
  const frameRadius = (r) => hollow() ? Math.max(r, wholeRadius() * 0.55) : Math.max(r, zoomed() ? 0.02 : 0);
  // Frame the zoom area (a zoom chip, Reset view, a new part of the map)
  function frameSection(dir) {
    api.autoView = '';
    const s = scopeSphere();
    flyTo(s.center, fitDistance(frameRadius(s.radius)), dir || zoomDir());
  }
  const CLOSE_UP = 4;   // a small structure is framed with this many times its own radius round it
  // Bring the structure(s) being shown into view in their home view.
  function showBones(members, focus) {
    const h = homeView(members, focus), f = focus || members[0];
    const from = dirOf(h.dir), lookSide = h.side !== 'both' ? h.side : Math.abs(from.x) > 2 * Math.hypot(from.y, from.z) ? (from.x > 0 ? 'left' : 'right') : 'both';
    // (what is taken away moves off from the structure: each piece away from the nearest of it, see "taking pieces away")
    aim.recs = members.filter(r => inSide(r.data, h.side)); if (!aim.recs.length) aim.recs = members; aim.toEye = from.clone().normalize();
    if (state.view !== h.zoom || state.viewSide !== h.side) setView(h.zoom, h.side, false);
    setHomeSets(h.take, [...new Set(members.map(r => r.data.unit))], h.side);
    autoSet = true;
    // a small structure off the cortex (the pineal gland, a commissure, a geniculate body) is put in the middle of the
    // frame; a part of the cortex is always shown on the whole hemisphere, so you see where on the brain it is
    const sph = scopeSphere(h.zoom, h.side), own = new THREE.Box3();
    for (const r of members) if (inSide(r.data, lookSide)) own.union(r.box);
    if (own.isEmpty()) for (const r of members) own.union(r.box);
    const ms = own.getBoundingSphere(new THREE.Sphere()), close = f.data.region !== 'cortex' && ms.radius < wholeRadius() * 0.25;
    const id = [h.zoom, h.side, h.dir, h.take.join(',')].join('|') + (close ? '|' + f.data.unit : '');
    if (id === api.autoView && onScreen(members, focus)) return;
    // ...and the smaller it is, the closer the camera goes, so that a structure a few millimetres across is more than a
    // speck: down to a third of the brain in frame, which still leaves enough of the outline to see where it is.
    const closeUp = Math.min(Math.max(ms.radius * CLOSE_UP, wholeRadius() * 0.33), frameRadius(0));
    flyTo(close ? ms.center : sph.center, fitDistance(close ? closeUp : frameRadius(sph.radius)), from);
    api.autoView = id;
  }

  /* ---------------- taking pieces away, and putting them back ---------------- */
  // What a view takes away doesn't vanish. The pieces over a structure (its `hide` and `pull`) slide out from the
  // centre of the brain (of the half shown, when a half is), nudged sideways away from the structure so a piece right
  // over it doesn't come at the camera, and fade on the way, all of them at once. The other half of the brain, where a view
  // keeps one half (the Side control, by hand or by a home view), slides straight out to its side. Whatever is
  // needed again slides back. Only the difference between two views moves: stepping between structures that share a
  // half or a piece taken away leaves it where it is. A change of zoom area is instant, as before, and so is all of
  // it with the system's reduced-motion setting on. Nothing moves for a question in Learn or Test (still(), in
  // openForQuestion and between()); the reveal of an answer does. A piece on its way out can't be clicked: as far as
  // the engine is concerned it has gone, and only frame() still draws it.
  // (the speed Pranay picked on the preview's slider, Nov 22: x1.25 of 1.35 s, 1 s and 0.8 s)
  const PULL = { dur: 1.08, travel: 0.07, side: 0.35 };   // seconds, metres, sideways share
  const SPLIT = { dur: 0.8, travel: 0.05 };   // (seen from the side, the near half moves toward the eye: it is faded out by 70% of the way)
  const BACK = { dur: 0.64 };
  const aim = { recs: [], toEye: null };   // the structure being shown, and which way the camera looks at it from
  const moving = new Map();                // piece → how it is moving
  let before = null;                       // per piece, what the last visibility pass decided
  let motionOff = 0;                       // > 0 while a question is set up
  const reduced = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  function still(fn) { motionOff++; try { fn(); } finally { motionOff--; } }
  const smooth = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  // A piece fading in or out is drawn as one see-through surface, not as every fold inside it: the folds behind its
  // front would show through it, darker where more of them stack up. So the depth of everything that is moving is laid
  // down first (fadeDepth: invisible, just before the pieces are drawn; set back a hair so the front surface itself
  // isn't caught by it), and then only the nearest surface of the moving pieces is drawn, fading. Pieces moving
  // together read as one shape: where one moving piece is in front of another, only the front one shows. While anything
  // moves, the see-through shell is drawn before them (not after, as usual), so it still shows through a fading piece
  // instead of being hidden behind that piece's depth.
  const fadeDepthMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  function fadeDepth(r, on) {
    if (on && !r.fadeDepth) { r.fadeDepth = new THREE.Mesh(r.mesh.geometry, fadeDepthMat); r.fadeDepth.renderOrder = -0.5; r.fadeDepth.raycast = () => {}; r.mesh.add(r.fadeDepth); }
    if (r.fadeDepth) r.fadeDepth.visible = on;
  }
  const centres = {};   // the middle of the whole model, and of each half
  function centreOf(side) {
    if (!centres[side]) { const b = new THREE.Box3(); for (const r of bones.values()) if (side === 'both' || r.data.side === (side === 'left' ? 'L' : 'R')) b.union(r.box); centres[side] = b.getCenter(new THREE.Vector3()); }
    return centres[side];
  }
  // which way a piece goes when it is taken off a structure
  function pullDir(r, pts, toEye) {
    const c = r.box.getCenter(new THREE.Vector3());
    let near = pts[0] || c; for (const p of pts) if (p.distanceToSquared(c) < near.distanceToSquared(c)) near = p;
    const away = c.clone().sub(near); if (toEye) away.addScaledVector(toEye, -away.dot(toEye));
    const out = c.clone().sub(centreOf(state.viewSide === 'both' ? 'both' : state.viewSide));
    const dir = out.lengthSq() > 1e-6 ? out.normalize() : new THREE.Vector3();
    if (away.lengthSq() > 1e-8) dir.addScaledVector(away.normalize(), PULL.side);
    if (dir.lengthSq() < 1e-6 && toEye) dir.copy(toEye);   // (a piece round the structure, at the very middle: toward the eye)
    return dir.normalize();
  }
  // points spread over the structure being shown (to tell which way is "away from it" for each piece)
  function aimPoints() {
    const pts = [], v = new THREE.Vector3();
    for (const r of aim.recs) { const pos = r.mesh.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 120));
      for (let i = 0; i < pos.count; i += step) pts.push(v.fromBufferAttribute(pos, i).applyMatrix4(r.w0).clone()); }
    return pts;
  }
  // A piece stops moving: back where it belongs, drawn as the engine says (it set the piece's look just before)
  function settle(r) {
    moving.delete(r); fadeDepth(r, false);
    if (!moving.size && shellMesh) shellMesh.renderOrder = 10;
    if (!r.mesh.matrixAutoUpdate) { r.mesh.matrixAutoUpdate = true; r.mesh.updateMatrix(); r.mesh.updateMatrixWorld(true); }
  }
  const awayNow = (m, now) => m.from + (m.to - m.from) * smooth(((now - m.t0) / 1000 - m.delay) / m.dur);
  function move(r, to, how, dir, dur, delay, now) {
    const m0 = moving.get(r), from = m0 ? awayNow(m0, now) : 1 - to;
    if (from === to) { settle(r); return; }
    moving.set(r, { from, to, how, dir: dir || (m0 && m0.dir) || r.awayDir || new THREE.Vector3(0, 0, 1), travel: how === 'split' ? SPLIT.travel : PULL.travel, t0: now, dur, delay,
      base: m0 ? m0.base : r.mat.opacity });
    if (!r.mat.transparent) { r.mat.transparent = true; r.mat.needsUpdate = true; }
  }
  // After the engine has worked out what is drawn: start whatever has to move.
  function noteChanges() {
    const now = performance.now(), animate = before && !motionOff && !reduced();
    const out = [], back = [];
    const next = new Map();
    for (const r of bones.values()) {
      const s = { drawn: r.mesh.visible, zone: inView(r.data, state.view, 'both'), side: inSide(r.data, state.viewSide), taken: taken.has(r.id) };
      next.set(r, s);
      const b = before && before.get(r);
      if (!b || b.drawn === s.drawn) continue;
      const kept = animate && b.zone && s.zone;   // (a piece the zoom area brings in or leaves out just appears or goes)
      if (!s.drawn) {
        if (kept && s.taken && !b.taken) out.push([r, 'pull']);
        else if (kept && !s.side && b.side) out.push([r, 'split']);
        else settle(r);   // (a piece caught moving by an instant change: back in place at once)
      } else {
        const m = moving.get(r);
        if (m && m.to === 1 && animate) back.push([r, m.how]);
        else if (kept && ((b.taken && !s.taken) || (!b.side && s.side))) back.push([r, !b.side && s.side ? 'split' : 'pull']);   // (back the way it went)
        else settle(r);   // (a piece caught moving by an instant change: back in place at once)
      }
    }
    before = next;
    const pulled = out.filter(([, how]) => how === 'pull').map(([r]) => r);
    if (pulled.length) {
      const pts = aimPoints();
      for (const r of pulled) { r.awayDir = pullDir(r, pts, aim.toEye); move(r, 1, 'pull', r.awayDir, PULL.dur, 0, now); }
    }
    for (const [r, how] of out) if (how === 'split') { r.awayDir = new THREE.Vector3(r.data.side === 'L' ? 1 : -1, 0, 0); move(r, 1, 'split', r.awayDir, SPLIT.dur, 0, now); }
    for (const [r, how] of back) move(r, 0, how, null, BACK.dur, 0, now);
  }
  // Every frame: draw what is moving where it is now. A piece that has got there is handed back to the engine.
  const tmpM = new THREE.Matrix4();
  function drawMoving(finishNow = false) {
    if (!moving.size) return;
    const now = performance.now(); let landed = false;
    for (const [r, m] of moving) {
      if (!finishNow && ((now - m.t0) / 1000 - m.delay) / m.dur < 1) continue;
      settle(r); landed = true;
    }
    if (landed) applyVisibility();   // (what is drawn, how, and whether it can be clicked, as the engine has it)
    for (const [r, m] of moving) {
      const away = awayNow(m, now), d = m.travel * away, op = m.base * (1 - (m.how === 'split' ? smooth(away / 0.7) : smooth((away - 0.35) / 0.65)));
      tmpM.makeTranslation(m.dir.x * d, m.dir.y * d, m.dir.z * d).multiply(r.w0);
      r.mesh.matrixAutoUpdate = false; r.mesh.matrix.copy(r.pinv).multiply(tmpM); r.mesh.matrixWorldNeedsUpdate = true;
      if (!r.mat.transparent) { r.mat.transparent = true; r.mat.needsUpdate = true; }
      r.mesh.visible = op > 0.01; r.mat.opacity = op; r.mat.depthWrite = op > 0.98; fadeDepth(r, true);
    }
    if (shellMesh) shellMesh.renderOrder = moving.size ? -0.75 : 10;
  }
  const isSulcus = (r) => UNIT[r.data.unit].kind === 'sulcus';

  /* ---------------- what the engine calls ---------------- */
  return {
    // a piece has been made: its box (for framing a close-up snugly), and where it sits (to move it from and back to)
    record(rec) {
      rec.mesh.updateMatrixWorld(true);
      rec.box = new THREE.Box3().setFromBufferAttribute(rec.mesh.geometry.attributes.position).applyMatrix4(rec.mesh.matrixWorld);
      rec.w0 = rec.mesh.matrixWorld.clone(); rec.pinv = rec.mesh.parent ? rec.mesh.parent.matrixWorld.clone().invert() : new THREE.Matrix4();
    },
    // the model has loaded: the shell
    model(root) {
      root.traverse((o) => { if (o.isMesh && o.name === 'shell') shellMesh = o; });
      if (!shellMesh) { console.warn('No shell mesh in the model'); return; }
      const m = new THREE.MeshStandardMaterial({ color: 0xd8cfc6, roughness: 0.55, metalness: 0, envMapIntensity: 0.6,
        transparent: true, opacity: 0.28, depthWrite: false, side: THREE.FrontSide });
      // more opaque where the surface turns away from the eye, so the outline reads and the middle stays clear
      // ...and nothing where the part of the brain under it is drawn solid (aShow, set in visibility below)
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('void main() {', 'attribute float aShow;\nvarying float vShow;\nvoid main() {\n\tvShow = aShow;');
        sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'varying float vShow;\nvoid main() {').replace('#include <color_fragment>',
          '#include <color_fragment>\n\tfloat shellF = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));\n\tdiffuseColor.a *= ( 0.45 + 1.4 * pow(shellF, 2.0) ) * smoothstep( 0.35, 0.65, vShow );');
      };
      m.customProgramCacheKey = () => 'brain-shell';
      shellMesh.material = m; shellMesh.renderOrder = 10; shellMesh.visible = false;
      mapShell();
    },
    // Is this piece drawn? Not if the home view of the structure being shown takes it away (the midbrain round the red
    // nucleus, the gyri over a sulcus); and the structure being shown or asked about is drawn whatever region the zoom
    // area leaves out. The Side control always holds: with the left side chosen, only the left one of a pair is drawn,
    // selected or not.
    piece: (r) => { const kept = r.glow || homeShow.has(r.data.unit); return { hidden: !kept && taken.has(r.id), shown: kept && inSide(r.data, state.viewSide) }; },
    // ...and the see-through shell, over everything that isn't
    // (and what moves: noteChanges)
    visibility() {
      noteChanges();
      if (!shellMesh) return;
      shellMesh.visible = hollow() && !splitCortex();
      if (!shellMesh.visible || !shellPiece) return;
      const drawn = shellPieces.map(r => r.mesh.visible), show = shellMesh.geometry.attributes.aShow;
      for (let i = 0; i < shellPiece.length; i++) show.array[i] = shellPiece[i] >= 0 && drawn[shellPiece[i]] ? 0 : 1;
      show.needsUpdate = true;
    },
    // every frame, before it is drawn: what is moving
    frame: () => drawMoving(),
    // the tests: finish moving at once
    flyNow: () => drawMoving(true),
    // What is being shown has changed. The structure being shown is always drawn, even when the zoom area leaves its
    // region out, so what is drawn has to be worked out again.
    glow(recs) {
      // Esc in Study: nothing is kept in view any more, and everything the structure's view took away comes back: the
      // pieces taken off it, and the other half of the brain where the view kept one. The zoom area stays (the next Esc
      // goes back out to the whole brain). A half chosen with the Side control by hand stays chosen.
      if (!recs.length && state.mode === 'study') {
        homeShow.clear(); takenUnits.clear(); taken.clear();
        if (autoSet && state.viewSide !== 'both') { setView(state.view, 'both', false); autoSet = true; }
      }
      return true;
    },
    // A click: the nearest part under the cursor, unless a sulcus is within 8 mm behind it (a sulcus is mostly covered
    // by the gyri either side), or a much smaller part lies within 2.5 mm
    pickFrom(hits) {
      const first = hits[0].object.userData.rec;
      if (first) for (const h of hits.slice(1)) {
        const depth = h.distance - hits[0].distance, r = h.object.userData.rec;
        if (depth > 0.008) break;
        if (!r || r === first) continue;
        const under = isSulcus(r) && !isSulcus(first);
        if (under || (depth < 0.0025 && r.radius < first.radius * 0.6)) return h.object;
      }
      return null;
    },
    // anything a home view hid or kept counts as zoomed in (Esc and "whole brain" undo it)
    zoomed: () => taken.size > 0 || homeShow.size > 0,
    zoomOut() { resetAutoView(); frameSection(); },
    // The person picked a zoom area or a side themselves: it is shown as it is. Nothing a home view hid or kept carries
    // over (a part that is selected stays in view while it is selected; after Esc it goes with the rest of its region).
    setView() { autoSet = false; clearHomeSets(); },
    ensureInView: keepInView,
    // between questions: a view opened to show the last answer goes away; one the person chose stays...
    between() { if (autoSet) still(resetAutoView); },
    // ...and a question on a structure that can't be clicked from outside opens the least that lets it be
    ask: openForQuestion,
    showBones,
    frameSection,
    // a search result: the structure, in its home view, labelled on the one of a pair that view shows
    searchPick(u, recs) { const half = homeHalf(UNIT[recs[0].data.unit]); studyPick(recs.find(r => sideOf(r) === half) || recs[0]); showBones(recs); },
    // voice: "whole brain" also undoes what a home view hid or kept
    voiceDo(cmd) { if (cmd.key === 'all' && zoomed()) resetAutoView(); return false; },
    // for the tests
    handles: { homeView, resetAutoView, taken, homeShow, moving },
  };
}
