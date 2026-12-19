'use strict';

/* ==========================================================================
   GateCraft Lite - digital logic simulator
   Pure vanilla JS. SVG rendering, Pointer Events, double-buffered tick engine.
   ========================================================================== */
(() => {
  /* ---------- Constants ---------- */
  const C = 40;                       // grid cell size in px
  const COLS = 28, ROWS = 18;         // fixed board: 28 x 18 cells
  const W = COLS * C, H = ROWS * C;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const STORAGE_KEY = 'gatecraft.circuit.v1';
  const HISTORY_LIMIT = 80;
  const TRACE_LEN = 64;               // ticks kept for the timing diagram
  const CLOCK_PERIODS = [1, 2, 4, 8]; // ticks per half-cycle

  const TYPES = {
    TOGGLE: { name: 'Toggle', long: 'Toggle Input', ins: 0, hasOut: true,  w: 2, h: 2, tex: 'cobble',     prefix: 'IN',  swatch: '#8a8c90' },
    LED:    { name: 'LED',    long: 'LED Output',   ins: 1, hasOut: false, w: 2, h: 2, tex: 'lamp',       prefix: 'LED', swatch: '#ffd23f' },
    NOT:    { name: 'NOT',    long: 'NOT gate',     ins: 1, hasOut: true,  w: 3, h: 2, tex: 'netherrack', prefix: '',    swatch: '#8c2f2f' },
    AND:    { name: 'AND',    long: 'AND gate',     ins: 2, hasOut: true,  w: 3, h: 2, tex: 'grass',      prefix: '',    swatch: '#5fae38' },
    OR:     { name: 'OR',     long: 'OR gate',      ins: 2, hasOut: true,  w: 3, h: 2, tex: 'oak',        prefix: '',    swatch: '#b98e52' },
    XOR:    { name: 'XOR',    long: 'XOR gate',     ins: 2, hasOut: true,  w: 3, h: 2, tex: 'lapis',      prefix: '',    swatch: '#2f58c9' },
    NAND:   { name: 'NAND',   long: 'NAND gate',    ins: 2, hasOut: true,  w: 3, h: 2, tex: 'dirt',       prefix: '',    swatch: '#7b5232' },
    NOR:    { name: 'NOR',    long: 'NOR gate',     ins: 2, hasOut: true,  w: 3, h: 2, tex: 'obsidian',   prefix: '',    swatch: '#3a2563' },
    CLOCK:  { name: 'Clock',  long: 'Clock Pulse',  ins: 0, hasOut: true,  w: 2, h: 2, tex: 'copper',     prefix: 'CK',  swatch: '#c8743a' }
  };
  const PALETTE_ORDER = ['TOGGLE', 'LED', 'NOT', 'AND', 'OR', 'XOR', 'NAND', 'NOR', 'CLOCK'];
  const PROBES = new Set(['TOGGLE', 'CLOCK', 'LED']);

  const MATERIALS = {
    cobble:     { base: '#8a8c90', shades: ['#74767a', '#9a9ca1', '#65676b'] },
    copper:     { base: '#c8743a', shades: ['#b4632d', '#dd8a4c', '#9c5326'] },
    lamp:       { base: '#6b4a2b', shades: ['#5b3d22', '#7c5832', '#4a321a'] },
    netherrack: { base: '#8c2f2f', shades: ['#762626', '#a13a3a', '#5d1c1c'] },
    grass:      { base: '#5fae38', shades: ['#4f982f', '#72c248', '#418527'] },
    oak:        { base: '#b98e52', shades: ['#a57b43', '#cba062', '#8f6a38'] },
    lapis:      { base: '#2f58c9', shades: ['#2649ac', '#4170e0', '#1f3d8c'] },
    dirt:       { base: '#7b5232', shades: ['#6a4428', '#8d6140', '#563620'] },
    obsidian:   { base: '#2d1b4e', shades: ['#231540', '#3a2563', '#190d33'] }
  };

  /* ---------- Simulation state (the directed graph) ---------- */
  const gates = new Map();   // gateId -> gate
  const wires = new Map();   // INPUT pin id -> wire   (an input pin holds at most one wire)
  const histories = new Map(); // gateId -> recent values for the timing diagram
  let idCounter = 1;
  let tick = 0;
  let running = true;
  let speed = 5;
  let timer = null;

  /* ---------- UI state ---------- */
  let selectedId = null;
  let pending = null;        // wire being drawn: { pinId, kind, gateId, idx }
  let armedTool = null;      // block type waiting to be placed
  let drag = null;
  const mouse = { x: 0, y: 0, inside: false };
  const gateRefs = new Map(); // gateId -> { el, inPins[], outPin, ... }
  const wireRefs = new Map(); // wire key -> <g>
  let histStack = [];
  let histIdx = -1;
  let toastTimer = null;

  /* ---------- DOM ---------- */
  const $ = (s) => document.querySelector(s);
  const svgEl = $('#board');
  const hintEl = $('#hint');
  const toastEl = $('#toast');
  const emptyEl = $('#empty');
  const playBtn = $('#playBtn');
  const stepBtn = $('#stepBtn');
  const undoBtn = $('#undoBtn');
  const redoBtn = $('#redoBtn');
  const deleteBtn = $('#deleteBtn');
  const selectBtn = $('#selectBtn');
  const speedInput = $('#speed');
  const speedLabel = $('#speedLabel');
  const fileInput = $('#fileInput');
  const scope = $('#scope');

  function mk(tag, attrs, parent) {
    const el = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ==========================================================================
     Board setup: defs (textures, grid), layers, ghost overlays
     ========================================================================== */
  svgEl.setAttribute('width', W);
  svgEl.setAttribute('height', H);
  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);

  const defs = mk('defs', null, svgEl);

  function rng(seed) {
    return () => {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildTextures() {
    let n = 3;
    for (const [name, m] of Object.entries(MATERIALS)) {
      const pat = mk('pattern', { id: 'tex-' + name, width: 40, height: 40, patternUnits: 'userSpaceOnUse' }, defs);
      mk('rect', { width: 40, height: 40, fill: m.base }, pat);
      const r = rng(++n * 977);
      for (let cy = 0; cy < 5; cy++) {
        for (let cx = 0; cx < 5; cx++) {
          if (r() < 0.5) continue;
          mk('rect', { x: cx * 8, y: cy * 8, width: 8, height: 8, fill: m.shades[Math.floor(r() * m.shades.length)] }, pat);
        }
      }
    }
    const grid = mk('pattern', { id: 'grid', width: 160, height: 160, patternUnits: 'userSpaceOnUse' }, defs);
    mk('rect', { width: 160, height: 160, fill: '#0d0d12' }, grid);
    for (let i = 0; i < 4; i++) {
      const col = i === 0 ? '#2c2c3d' : '#1a1a25';
      mk('rect', { x: i * C, y: 0, width: 2, height: 160, fill: col }, grid);
      mk('rect', { x: 0, y: i * C, width: 160, height: 2, fill: col }, grid);
    }
  }
  buildTextures();

  mk('rect', { class: 'board-bg', width: W, height: H, fill: 'url(#grid)' }, svgEl);
  const layerWires = mk('g', { id: 'layer-wires' }, svgEl);
  const layerGates = mk('g', { id: 'layer-gates' }, svgEl);
  const layerOverlay = mk('g', { id: 'layer-overlay' }, svgEl);
  const ghostBlock = mk('rect', { class: 'ghost-block', visibility: 'hidden' }, layerOverlay);
  const ghostWire = mk('path', { class: 'ghost-wire', visibility: 'hidden' }, layerOverlay);

  /* ==========================================================================
     Graph helpers
     ========================================================================== */
  function wireIdInUse(id) {
    for (const w of wires.values()) if (w.id === id) return true;
    return false;
  }

  // Unique id generator. Skips any id that already exists, so imported ids never clash.
  function uid(prefix) {
    let id;
    do { id = prefix + (idCounter++); } while (gates.has(id) || wireIdInUse(id));
    return id;
  }

  function makeGate(id, type, x, y, opts = {}) {
    const def = TYPES[type];
    const gate = {
      id, type, x, y,
      out: 0,
      on: !!opts.on,
      period: CLOCK_PERIODS.includes(opts.period) ? opts.period : 2,
      label: opts.label ? String(opts.label).slice(0, 8) : '',
      inputPinIds: Array.from({ length: def.ins }, (_, i) => `${id}:in${i}`),
      outputPinId: def.hasOut ? `${id}:out` : null
    };
    return gate;
  }

  function nextLabel(type) {
    const prefix = TYPES[type].prefix;
    if (!prefix) return '';
    let max = 0;
    for (const g of gates.values()) {
      const m = new RegExp('^' + prefix + '(\\d+)$').exec(g.label);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return prefix + (max + 1);
  }

  function pinPos(g, kind, idx) {
    const d = TYPES[g.type];
    if (kind === 'out') return { x: (g.x + d.w) * C, y: g.y * C + (d.h * C) / 2 };
    return { x: g.x * C, y: g.y * C + ((idx + 0.5) / d.ins) * d.h * C };
  }

  // Blocks need one empty column between them so pins and wires stay reachable.
  function collides(type, x, y, ignoreId) {
    const d = TYPES[type];
    for (const o of gates.values()) {
      if (o.id === ignoreId) continue;
      const od = TYPES[o.type];
      if (x < o.x + od.w + 1 && o.x < x + d.w + 1 && y < o.y + od.h && o.y < y + d.h) return true;
    }
    return false;
  }

  function addGate(type, x, y) {
    const d = TYPES[type];
    x = clamp(x, 0, COLS - d.w);
    y = clamp(y, 0, ROWS - d.h);
    if (collides(type, x, y, null)) {
      toast('That spot is taken. Leave one empty column between blocks.', 'bad');
      return null;
    }
    const g = makeGate(uid('g'), type, x, y, { label: nextLabel(type) });
    gates.set(g.id, g);
    renderAll();
    commit();
    return g;
  }

  // Removing a gate removes every wire touching it, plus its trace, selection and half-drawn wire.
  function deleteGate(id) {
    const g = gates.get(id);
    if (!g) return;
    let removed = 0;
    for (const [key, w] of [...wires]) {
      if (w.fromGate === id || w.toGate === id) { wires.delete(key); removed++; }
    }
    gates.delete(id);
    histories.delete(id);
    if (selectedId === id) selectedId = null;
    if (pending && pending.gateId === id) pending = null;
    renderAll();
    commit();
    updateHint();
    toast(`Deleted ${TYPES[g.type].long}${removed ? ' and ' + removed + (removed === 1 ? ' wire' : ' wires') : ''}.`);
  }

  function deleteWire(key) {
    if (!wires.has(key)) return;
    wires.delete(key);
    renderAll();
    commit();
  }

  function connect(fromGateId, toGateId, idx) {
    const from = gates.get(fromGateId);
    const to = gates.get(toGateId);
    if (!from || !to || !TYPES[from.type].hasOut || !(idx >= 0 && idx < TYPES[to.type].ins)) return false;
    const key = to.inputPinIds[idx];
    const replaced = wires.has(key);
    wires.set(key, { id: uid('w'), fromGate: fromGateId, toGate: toGateId, toIndex: idx, value: 0 });
    renderAll();
    commit();
    if (replaced) toast('Replaced the wire that was on that input.');
    return true;
  }

  /* ==========================================================================
     Tick engine - double buffered, no recursion
     ========================================================================== */
  function evaluateGate(gate, inputs, nextTick) {
    const a = inputs[0], b = inputs[1];
    switch (gate.type) {
      case 'AND':    return a & b;
      case 'OR':     return a | b;
      case 'XOR':    return a ^ b;
      case 'NAND':   return (a & b) ^ 1;
      case 'NOR':    return (a | b) ^ 1;
      case 'NOT':    return a ^ 1;
      case 'LED':    return a;
      case 'TOGGLE': return gate.on ? 1 : 0;
      case 'CLOCK':  return Math.floor(nextTick / gate.period) % 2;
      default:       return 0;
    }
  }

  function propagateFromGate(gateId, outputVal, wireMap) {
    for (const w of wireMap.values()) {
      if (w.fromGate === gateId) w.value = outputVal;
    }
  }

  function stepSimulation() {
    const nextTick = tick + 1;
    const nextStates = new Map();

    // Phase 1: every gate READS the wire values left by the previous tick.
    // Nothing is written to a wire during this loop.
    for (const gate of gates.values()) {
      const inputs = gate.inputPinIds.map((pinId) => wires.get(pinId)?.value ?? 0);
      nextStates.set(gate.id, evaluateGate(gate, inputs, nextTick));
    }

    // Phase 2: only now do the new outputs WRITE onto the wires.
    for (const [gateId, outputVal] of nextStates) {
      gates.get(gateId).out = outputVal;
      propagateFromGate(gateId, outputVal, wires);
    }

    tick = nextTick;
    recordHistory();
    paintSignals();
    updateTickChip();
    drawTiming();
  }

  function recordHistory() {
    for (const g of gates.values()) {
      if (!PROBES.has(g.type)) continue;
      const v = g.type === 'LED' ? (wires.get(g.inputPinIds[0])?.value ?? 0) : g.out;
      let h = histories.get(g.id);
      if (!h) { h = []; histories.set(g.id, h); }
      h.push(v);
      if (h.length > TRACE_LEN) h.shift();
    }
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(stepSimulation, 1000 / speed);
  }
  function stopTimer() {
    if (timer) { clearInterval(timer); timer = null; }
  }
  function setRunning(r) {
    running = r;
    if (r) startTimer(); else stopTimer();
    updateControls();
  }

  /* ==========================================================================
     Rendering
     ========================================================================== */
  function numSeed(id) {
    const m = /(\d+)$/.exec(id);
    if (m) return parseInt(m[1], 10);
    let s = 0;
    for (let i = 0; i < id.length; i++) s += id.charCodeAt(i);
    return s;
  }

  // Blocky, right-angle wires like redstone. Each source gets its own lane so parallel wires don't merge.
  function routePath(x1, y1, x2, y2, seed, down) {
    const lane = seed % 6;
    if (x2 - x1 >= 60) {
      const xm = Math.min(x1 + 20 + lane * 14, x2 - 20);
      return `M${x1} ${y1}H${xm}V${y2}H${x2}`;
    }
    const o = 24 + lane * 8;
    let ym = (y1 + y2) / 2 + (down ? 0 : 12);
    if (Math.abs(y1 - y2) < 8) ym = y1 + 56;
    return `M${x1} ${y1}H${x1 + o}V${ym}H${x2 - o}V${y2}H${x2}`;
  }

  function wireD(w) {
    const a = gates.get(w.fromGate), b = gates.get(w.toGate);
    const p1 = pinPos(a, 'out', 0);
    const p2 = pinPos(b, 'in', w.toIndex);
    return routePath(p1.x, p1.y, p2.x, p2.y, numSeed(w.fromGate), p2.y > p1.y);
  }

  function buildWire(key, w) {
    const g = mk('g', { class: 'wire lo', 'data-key': key }, layerWires);
    mk('title', null, g).textContent = 'Click to remove this wire';
    mk('path', { class: 'w-hit' }, g);
    mk('path', { class: 'w-edge' }, g);
    mk('path', { class: 'w-core' }, g);
    wireRefs.set(key, g);
    setWirePath(key, w);
  }

  function setWirePath(key, w) {
    const g = wireRefs.get(key);
    if (!g) return;
    const d = wireD(w);
    g.querySelectorAll('path').forEach((p) => p.setAttribute('d', d));
  }

  function updateWirePaths() {
    for (const [key, w] of wires) setWirePath(key, w);
  }

  function addPin(ref, g, kind, idx, x, y) {
    const pinId = kind === 'in' ? g.inputPinIds[idx] : g.outputPinId;
    const p = mk('g', {
      class: 'pin lo', 'data-pin': pinId, 'data-kind': kind, 'data-gate': g.id, 'data-idx': idx,
      transform: `translate(${x} ${y})`
    }, ref.el);
    mk('circle', { class: 'pin-hit', r: 15 }, p);
    mk('rect', { class: 'pin-box', x: -7, y: -7, width: 14, height: 14 }, p);
    mk('title', null, p).textContent = kind === 'in' ? 'Input pin: click to connect a wire' : 'Output pin: click to start a wire';
    return p;
  }

  function buildGate(g) {
    const def = TYPES[g.type];
    const gw = def.w * C, gh = def.h * C;
    const el = mk('g', { class: 'gate ' + g.type.toLowerCase(), 'data-id': g.id, transform: `translate(${g.x * C} ${g.y * C})` }, layerGates);
    const ref = { el, inPins: [], outPin: null };

    mk('rect', { class: 'gate-shadow', x: 6, y: 6, width: gw, height: gh }, el);
    mk('rect', { class: 'gate-body', width: gw, height: gh, fill: `url(#tex-${def.tex})` }, el);
    mk('rect', { class: 'bevel-hi', width: gw, height: 5 }, el);
    mk('rect', { class: 'bevel-hi', width: 5, height: gh }, el);
    mk('rect', { class: 'bevel-lo', y: gh - 5, width: gw, height: 5 }, el);
    mk('rect', { class: 'bevel-lo', x: gw - 5, width: 5, height: gh }, el);

    if (g.type === 'LED') {
      ref.lamp = mk('rect', { class: 'lamp', x: 14, y: 14, width: gw - 28, height: gh - 28 }, el);
    } else if (g.type === 'TOGGLE') {
      mk('rect', { class: 'lever-base', x: 26, y: 50, width: 28, height: 12 }, el);
      ref.stick = mk('g', { transform: 'rotate(-35 40 54)' }, el);
      mk('rect', { class: 'lever-stick', x: 37, y: 18, width: 6, height: 36 }, ref.stick);
      mk('rect', { class: 'lever-tip', x: 33, y: 10, width: 14, height: 11 }, ref.stick);
    } else if (g.type === 'CLOCK') {
      ref.clkText = mk('text', { class: 'clk-text', x: 40, y: 46, 'text-anchor': 'middle' }, el);
      mk('rect', { class: 'clk-dot', x: 33, y: 54, width: 14, height: 14 }, el);
    } else {
      mk('text', { class: 'gate-name', x: gw / 2, y: gh / 2 + 7, 'text-anchor': 'middle' }, el).textContent = def.name;
    }
    if (g.label) {
      mk('text', { class: 'gate-label', x: 8, y: 20 }, el).textContent = g.label;
    }
    mk('rect', { class: 'gate-outline', width: gw, height: gh }, el);

    for (let i = 0; i < def.ins; i++) {
      const p = pinPos(g, 'in', i);
      ref.inPins.push(addPin(ref, g, 'in', i, p.x - g.x * C, p.y - g.y * C));
    }
    if (def.hasOut) {
      const p = pinPos(g, 'out', 0);
      ref.outPin = addPin(ref, g, 'out', 0, p.x - g.x * C, p.y - g.y * C);
    }
    gateRefs.set(g.id, ref);
  }

  function renderAll() {
    layerWires.replaceChildren();
    layerGates.replaceChildren();
    gateRefs.clear();
    wireRefs.clear();
    for (const [key, w] of wires) buildWire(key, w);
    for (const g of gates.values()) buildGate(g);
    if (selectedId && gateRefs.has(selectedId)) gateRefs.get(selectedId).el.classList.add('selected');
    applyPendingStyles();
    paintSignals();
    updateChrome();
    drawTiming();
  }

  function setSig(el, v) {
    el.classList.toggle('hi', !!v);
    el.classList.toggle('lo', !v);
  }

  // Cheap per-tick repaint: only classes and a few attributes change.
  function paintSignals() {
    for (const [key, w] of wires) {
      const el = wireRefs.get(key);
      if (el) setSig(el, w.value);
    }
    for (const g of gates.values()) {
      const ref = gateRefs.get(g.id);
      if (!ref) continue;
      const ins = g.inputPinIds.map((id) => wires.get(id)?.value ?? 0);
      ref.inPins.forEach((p, i) => setSig(p, ins[i]));
      if (ref.outPin) setSig(ref.outPin, g.out);
      if (g.type === 'LED') ref.el.classList.toggle('lit', !!ins[0]);
      else if (g.type === 'TOGGLE') {
        ref.el.classList.toggle('on', g.on);
        ref.stick.setAttribute('transform', `rotate(${g.on ? 35 : -35} 40 54)`);
      } else if (g.type === 'CLOCK') {
        ref.el.classList.toggle('lit', !!g.out);
        ref.clkText.textContent = g.period + 't';
      }
    }
  }

  function applyPendingStyles() {
    svgEl.classList.toggle('wiring-out', !!pending && pending.kind === 'out');
    svgEl.classList.toggle('wiring-in', !!pending && pending.kind === 'in');
    svgEl.classList.toggle('armed', !!armedTool);
    svgEl.querySelectorAll('.pin.armed').forEach((p) => p.classList.remove('armed'));
    if (pending) {
      const p = svgEl.querySelector(`.pin[data-pin="${pending.pinId}"]`);
      if (p) p.classList.add('armed');
    }
    updatePendingPath();
    updateGhost();
  }

  function updatePendingPath() {
    if (!pending || !mouse.inside) { ghostWire.setAttribute('visibility', 'hidden'); return; }
    const g = gates.get(pending.gateId);
    if (!g) { ghostWire.setAttribute('visibility', 'hidden'); return; }
    let d;
    if (pending.kind === 'out') {
      const p = pinPos(g, 'out', 0);
      d = routePath(p.x, p.y, mouse.x, mouse.y, 0, mouse.y > p.y);
    } else {
      const p = pinPos(g, 'in', pending.idx);
      d = routePath(mouse.x, mouse.y, p.x, p.y, 0, p.y > mouse.y);
    }
    ghostWire.setAttribute('d', d);
    ghostWire.setAttribute('visibility', 'visible');
  }

  function placementCell(type) {
    const d = TYPES[type];
    return {
      x: clamp(Math.round(mouse.x / C - d.w / 2), 0, COLS - d.w),
      y: clamp(Math.round(mouse.y / C - d.h / 2), 0, ROWS - d.h)
    };
  }

  function updateGhost() {
    if (!armedTool || !mouse.inside) { ghostBlock.setAttribute('visibility', 'hidden'); return; }
    const d = TYPES[armedTool];
    const c = placementCell(armedTool);
    ghostBlock.setAttribute('x', c.x * C);
    ghostBlock.setAttribute('y', c.y * C);
    ghostBlock.setAttribute('width', d.w * C);
    ghostBlock.setAttribute('height', d.h * C);
    ghostBlock.setAttribute('class', 'ghost-block' + (collides(armedTool, c.x, c.y, null) ? ' bad' : ''));
    ghostBlock.setAttribute('visibility', 'visible');
  }

  /* ==========================================================================
     Chrome: chips, hint, toast, controls
     ========================================================================== */
  function updateTickChip() { $('#chipTick').textContent = tick; }

  function updateChrome() {
    $('#chipBlocks').textContent = gates.size;
    $('#chipWires').textContent = wires.size;
    updateTickChip();
    emptyEl.hidden = gates.size > 0;
    deleteBtn.disabled = !selectedId;
    document.querySelectorAll('.blk').forEach((b) => b.classList.toggle('active', b.dataset.type === armedTool));
    selectBtn.classList.toggle('is-active', !armedTool);
  }

  function updateControls() {
    playBtn.textContent = running ? 'Pause' : 'Play';
    playBtn.classList.toggle('go', !running);
    playBtn.classList.toggle('stop', running);
    const chip = $('#chipMode');
    chip.textContent = running ? 'Running' : 'Paused';
    chip.classList.toggle('paused', !running);
  }

  function updateHistButtons() {
    undoBtn.disabled = histIdx <= 0;
    redoBtn.disabled = histIdx >= histStack.length - 1;
  }

  function updateHint() {
    let t;
    if (pending) {
      t = pending.kind === 'out'
        ? 'Wire started. Click an input pin to finish it. Esc cancels.'
        : 'Wire started from an input. Click an output pin to finish it. Esc cancels.';
    } else if (armedTool) {
      t = `Placing ${TYPES[armedTool].long}. Click the grid to place it. Esc stops placing.`;
    } else if (selectedId && gates.has(selectedId)) {
      const g = gates.get(selectedId);
      t = `${TYPES[g.type].long}${g.label ? ' ' + g.label : ''} selected. Drag to move it. Delete removes it and its wires.`;
    } else {
      t = 'Pick a block, then click the grid. Click an output pin, then an input pin, to wire. Click a wire to remove it.';
    }
    hintEl.textContent = t;
  }

  function toast(msg, kind) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (kind === 'bad' ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }

  /* ==========================================================================
     Timing diagram (canvas)
     ========================================================================== */
  function drawTiming() {
    const dpr = window.devicePixelRatio || 1;
    const cw = scope.clientWidth, ch = scope.clientHeight;
    if (!cw || !ch) return;
    if (scope.width !== Math.round(cw * dpr) || scope.height !== Math.round(ch * dpr)) {
      scope.width = Math.round(cw * dpr);
      scope.height = Math.round(ch * dpr);
    }
    const ctx = scope.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d0d12';
    ctx.fillRect(0, 0, cw, ch);
    ctx.textBaseline = 'middle';
    ctx.font = '18px VT323, monospace';

    const probes = [...gates.values()].filter((g) => PROBES.has(g.type)).slice(0, 8);
    if (!probes.length) {
      ctx.fillStyle = '#a9a8b8';
      ctx.fillText('Add Toggle, Clock or LED blocks to see their signals here.', 12, ch / 2);
      return;
    }
    const rowH = Math.min(34, (ch - 8) / probes.length);
    const x0 = 70, x1 = cw - 10, step = (x1 - x0) / TRACE_LEN;

    probes.forEach((g, i) => {
      const top = 4 + i * rowH;
      const hiY = top + 5, loY = top + rowH - 7;
      ctx.fillStyle = '#f3efe2';
      ctx.fillText(g.label || g.id, 8, top + rowH / 2);
      ctx.fillStyle = '#1f1f2b';
      ctx.fillRect(x0, top + rowH - 2, x1 - x0, 2);

      const h = histories.get(g.id) || [];
      if (!h.length) return;
      const off = TRACE_LEN - h.length;
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'miter';
      ctx.beginPath();
      let prevY = null;
      h.forEach((v, k) => {
        const x = x0 + (off + k) * step;
        const y = v ? hiY : loY;
        if (prevY === null) ctx.moveTo(x, y);
        else if (y !== prevY) { ctx.lineTo(x, prevY); ctx.lineTo(x, y); }
        ctx.lineTo(x + step, y);
        prevY = y;
      });
      ctx.stroke();
    });
  }

  /* ==========================================================================
     Interaction (Pointer Events)
     ========================================================================== */
  function toBoard(e) {
    const r = svgEl.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function armTool(type) {
    armedTool = type && type !== armedTool ? type : null;
    if (armedTool) { cancelPending(false); }
    applyPendingStyles();
    updateChrome();
    updateHint();
  }

  function cancelPending(refresh = true) {
    if (!pending) return;
    pending = null;
    if (refresh) { applyPendingStyles(); updateHint(); }
  }

  function selectGate(id) {
    if (selectedId && gateRefs.has(selectedId)) gateRefs.get(selectedId).el.classList.remove('selected');
    selectedId = id && gates.has(id) ? id : null;
    if (selectedId) {
      const ref = gateRefs.get(selectedId);
      ref.el.classList.add('selected');
      layerGates.appendChild(ref.el); // bring to front
    }
    updateChrome();
    updateHint();
  }

  function handlePin(pinEl) {
    const p = {
      pinId: pinEl.dataset.pin,
      kind: pinEl.dataset.kind,
      gateId: pinEl.dataset.gate,
      idx: parseInt(pinEl.dataset.idx, 10)
    };
    armedTool = null;
    if (!pending) {
      pending = p;
    } else if (pending.pinId === p.pinId) {
      pending = null;
    } else if (pending.kind === p.kind) {
      pending = p; // switch the start of the wire
    } else {
      const out = pending.kind === 'out' ? pending : p;
      const inn = pending.kind === 'in' ? pending : p;
      pending = null;
      applyPendingStyles();
      connect(out.gateId, inn.gateId, inn.idx);
      updateHint();
      return;
    }
    applyPendingStyles();
    updateChrome();
    updateHint();
  }

  function onBoardPointerDown(e) {
    if (e.button !== 0) return;
    const t = e.target;
    const pinEl = t.closest('.pin');
    const wireEl = t.closest('.wire');
    const gateEl = t.closest('.gate');
    mouse.inside = true;
    const p = toBoard(e);
    mouse.x = p.x; mouse.y = p.y;

    if (pinEl) { e.preventDefault(); handlePin(pinEl); return; }
    if (wireEl) {
      e.preventDefault();
      if (pending) { cancelPending(); return; }
      deleteWire(wireEl.dataset.key);
      return;
    }
    if (gateEl) {
      e.preventDefault();
      if (pending) cancelPending();
      startGateDrag(e, gateEl);
      return;
    }
    // Empty board
    e.preventDefault();
    if (pending) { cancelPending(); return; }
    if (armedTool) {
      const c = placementCell(armedTool);
      addGate(armedTool, c.x, c.y);
      updateGhost();
      return;
    }
    selectGate(null);
  }

  function startGateDrag(e, el) {
    const id = el.dataset.id;
    const g = gates.get(id);
    if (!g) return;
    selectGate(id);
    const p = toBoard(e);
    drag = {
      id, startX: p.x, startY: p.y,
      origX: g.x, origY: g.y,
      offX: p.x - g.x * C, offY: p.y - g.y * C,
      moved: false
    };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragEnd);
    window.addEventListener('pointercancel', onDragEnd);
  }

  function onDragMove(e) {
    if (!drag) return;
    const p = toBoard(e);
    if (!drag.moved && Math.hypot(p.x - drag.startX, p.y - drag.startY) < 4) return;
    drag.moved = true;
    const g = gates.get(drag.id);
    const d = TYPES[g.type];
    const nx = clamp(Math.round((p.x - drag.offX) / C), 0, COLS - d.w);
    const ny = clamp(Math.round((p.y - drag.offY) / C), 0, ROWS - d.h);
    if (nx !== g.x || ny !== g.y) {
      g.x = nx; g.y = ny;
      const ref = gateRefs.get(g.id);
      ref.el.setAttribute('transform', `translate(${nx * C} ${ny * C})`);
      updateWirePaths();
    }
    gateRefs.get(g.id).el.classList.toggle('invalid', collides(g.type, g.x, g.y, g.id));
  }

  function onDragEnd() {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
    window.removeEventListener('pointercancel', onDragEnd);
    const d = drag;
    drag = null;
    if (!d) return;
    const g = gates.get(d.id);
    if (!g) return;
    const ref = gateRefs.get(g.id);
    if (d.moved) {
      ref.el.classList.remove('invalid');
      if (collides(g.type, g.x, g.y, g.id)) {
        g.x = d.origX; g.y = d.origY;
        ref.el.setAttribute('transform', `translate(${g.x * C} ${g.y * C})`);
        updateWirePaths();
        toast('Blocks cannot overlap. Moved it back.', 'bad');
      } else if (g.x !== d.origX || g.y !== d.origY) {
        commit();
      }
      return;
    }
    // A click without a drag operates the block.
    if (g.type === 'TOGGLE') {
      g.on = !g.on;
      save();
      paintSignals();
    } else if (g.type === 'CLOCK') {
      g.period = CLOCK_PERIODS[(CLOCK_PERIODS.indexOf(g.period) + 1) % CLOCK_PERIODS.length];
      save();
      paintSignals();
      toast(`Clock flips every ${g.period} tick${g.period > 1 ? 's' : ''}.`);
    }
  }

  svgEl.addEventListener('pointerdown', onBoardPointerDown);
  svgEl.addEventListener('pointermove', (e) => {
    const p = toBoard(e);
    mouse.x = p.x; mouse.y = p.y; mouse.inside = true;
    if (pending) updatePendingPath();
    if (armedTool) updateGhost();
  });
  svgEl.addEventListener('pointerleave', () => {
    mouse.inside = false;
    ghostWire.setAttribute('visibility', 'hidden');
    ghostBlock.setAttribute('visibility', 'hidden');
  });
  svgEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const gateEl = e.target.closest('.gate');
    const wireEl = e.target.closest('.wire');
    if (gateEl) deleteGate(gateEl.dataset.id);
    else if (wireEl) deleteWire(wireEl.dataset.key);
    else { cancelPending(); armTool(null); }
  });
  svgEl.addEventListener('dragstart', (e) => e.preventDefault());

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type !== 'range'))) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'Escape') { cancelPending(false); armedTool = null; selectGate(null); applyPendingStyles(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) { e.preventDefault(); deleteGate(selectedId); return; }
    if (e.key === ' ' && !(t && (t.tagName === 'BUTTON' || t.tagName === 'INPUT'))) { e.preventDefault(); setRunning(!running); return; }
    if (e.key === '.' && !mod) { setRunning(false); stepSimulation(); }
  });

  /* ==========================================================================
     Persistence: serialize / parse / history / localStorage / files
     ========================================================================== */
  function serialize() {
    return {
      app: 'GateCraft',
      version: 1,
      nextId: idCounter,
      gates: [...gates.values()].map((g) => {
        const o = { id: g.id, type: g.type, x: g.x, y: g.y };
        if (g.type === 'TOGGLE') o.on = g.on;
        if (g.type === 'CLOCK') o.period = g.period;
        if (g.label) o.label = g.label;
        return o;
      }),
      wires: [...wires.values()].map((w) => ({ id: w.id, from: w.fromGate, to: w.toGate, pin: w.toIndex }))
    };
  }

  const numOf = (id) => { const m = /(\d+)$/.exec(String(id)); return m ? parseInt(m[1], 10) : 0; };
  const validId = (id) => typeof id === 'string' && /^[\w-]{1,24}$/.test(id);

  // Validates untrusted JSON and returns clean data. Throws before touching any state.
  function parseCircuit(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.gates) || !Array.isArray(data.wires)) {
      throw new Error('This file is not a GateCraft circuit.');
    }
    const seen = new Set();
    const outGates = [];
    for (const raw of data.gates) {
      if (!raw || !TYPES[raw.type]) throw new Error(`Unknown block type "${raw && raw.type}".`);
      if (!validId(raw.id) || seen.has(raw.id)) throw new Error('A block has a missing or duplicate id.');
      seen.add(raw.id);
      const d = TYPES[raw.type];
      outGates.push({
        id: raw.id, type: raw.type,
        x: clamp(Math.round(Number(raw.x) || 0), 0, COLS - d.w),
        y: clamp(Math.round(Number(raw.y) || 0), 0, ROWS - d.h),
        on: !!raw.on, period: raw.period, label: raw.label
      });
    }
    const byId = new Map(outGates.map((g) => [g.id, g]));
    const usedPins = new Set();
    const usedWireIds = new Set();
    const outWires = [];
    let skipped = 0;
    for (const rw of data.wires) {
      const from = byId.get(rw && rw.from), to = byId.get(rw && rw.to);
      const pin = Number(rw && rw.pin);
      if (!from || !to || !TYPES[from.type].hasOut || !Number.isInteger(pin) || pin < 0 || pin >= TYPES[to.type].ins) { skipped++; continue; }
      const key = `${to.id}:in${pin}`;
      if (usedPins.has(key)) { skipped++; continue; }
      usedPins.add(key);
      let id = validId(rw.id) && !usedWireIds.has(rw.id) && !byId.has(rw.id) ? rw.id : null;
      if (id) usedWireIds.add(id);
      outWires.push({ id, from: from.id, to: to.id, pin });
    }
    // Next free id = highest number found anywhere in the file + 1.
    let maxNum = Number.isFinite(data.nextId) ? Math.floor(data.nextId) - 1 : 0;
    for (const g of outGates) maxNum = Math.max(maxNum, numOf(g.id));
    for (const w of outWires) if (w.id) maxNum = Math.max(maxNum, numOf(w.id));
    return { gates: outGates, wires: outWires, nextId: maxNum + 1, skipped };
  }

  function replaceState(parsed, opts) {
    const keepOn = opts.preserveOn ? new Map([...gates].map(([id, g]) => [id, g.on])) : null;
    gates.clear(); wires.clear(); histories.clear();
    for (const pg of parsed.gates) {
      const g = makeGate(pg.id, pg.type, pg.x, pg.y, pg);
      if (keepOn && g.type === 'TOGGLE' && keepOn.has(g.id)) g.on = keepOn.get(g.id);
      gates.set(g.id, g);
    }
    idCounter = Math.max(parsed.nextId, opts.keepCounter ? idCounter : 1);
    for (const pw of parsed.wires) {
      const to = gates.get(pw.to);
      wires.set(to.inputPinIds[pw.pin], { id: pw.id || uid('w'), fromGate: pw.from, toGate: pw.to, toIndex: pw.pin, value: 0 });
    }
    selectedId = null;
    pending = null;
    if (!opts.keepTick) tick = 0;
    renderAll();
    updateHint();
  }

  function applyData(data, opts = {}) {
    const parsed = parseCircuit(data);
    replaceState(parsed, opts);
    return parsed;
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize()));
      const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      $('#saveStamp').textContent = `Autosaved at ${t}.`;
    } catch (err) {
      $('#saveStamp').textContent = 'Autosave is unavailable in this browser.';
    }
  }

  // commit = a structural change: push an undo snapshot, then autosave.
  function commit() {
    const s = JSON.stringify(serialize());
    if (s !== histStack[histIdx]) {
      histStack.length = histIdx + 1;
      histStack.push(s);
      if (histStack.length > HISTORY_LIMIT) histStack.shift();
      histIdx = histStack.length - 1;
    }
    save();
    updateHistButtons();
  }

  function restoreSnapshot() {
    applyData(JSON.parse(histStack[histIdx]), { preserveOn: true, keepTick: true, keepCounter: true });
    save();
    updateHistButtons();
  }
  function undo() { if (histIdx > 0) { histIdx--; restoreSnapshot(); } }
  function redo() { if (histIdx < histStack.length - 1) { histIdx++; restoreSnapshot(); } }

  function exportJSON() {
    const blob = new Blob([JSON.stringify(serialize(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gatecraft-circuit.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Exported gatecraft-circuit.json');
  }

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      const parsed = applyData(JSON.parse(text));
      commit();
      toast(`Imported ${f.name}: ${gates.size} blocks, ${wires.size} wires` + (parsed.skipped ? ` (${parsed.skipped} invalid wires skipped)` : '') + '.');
    } catch (err) {
      toast('Import failed: ' + err.message, 'bad');
    }
  });

  function clearBoard() {
    if (!gates.size) return;
    applyData({ gates: [], wires: [], nextId: 1 }, { keepCounter: true });
    commit();
    toast('Board cleared. Undo brings it back.');
  }

  /* ==========================================================================
     Presets
     ========================================================================== */
  const PRESETS = {
    adder: {
      msg: 'Half adder loaded. Click A and B: SUM is A XOR B, CARRY is A AND B.',
      data: {
        nextId: 20,
        gates: [
          { id: 'g1', type: 'TOGGLE', x: 2, y: 3, on: true, label: 'A' },
          { id: 'g2', type: 'TOGGLE', x: 2, y: 10, on: false, label: 'B' },
          { id: 'g3', type: 'XOR', x: 10, y: 3 },
          { id: 'g4', type: 'AND', x: 10, y: 10 },
          { id: 'g5', type: 'LED', x: 18, y: 3, label: 'SUM' },
          { id: 'g6', type: 'LED', x: 18, y: 10, label: 'CARRY' }
        ],
        wires: [
          { id: 'w1', from: 'g1', to: 'g3', pin: 0 },
          { id: 'w2', from: 'g2', to: 'g3', pin: 1 },
          { id: 'w3', from: 'g1', to: 'g4', pin: 0 },
          { id: 'w4', from: 'g2', to: 'g4', pin: 1 },
          { id: 'w5', from: 'g3', to: 'g5', pin: 0 },
          { id: 'w6', from: 'g4', to: 'g6', pin: 0 }
        ]
      }
    },
    latch: {
      msg: 'SR latch loaded. S is on, so Q is set. Turn S off and Q holds. Turn R on to reset.',
      data: {
        nextId: 20,
        gates: [
          { id: 'g1', type: 'TOGGLE', x: 2, y: 3, on: false, label: 'R' },
          { id: 'g2', type: 'TOGGLE', x: 2, y: 12, on: true, label: 'S' },
          { id: 'g3', type: 'NOR', x: 10, y: 3 },
          { id: 'g4', type: 'NOR', x: 10, y: 11 },
          { id: 'g5', type: 'LED', x: 19, y: 3, label: 'Q' },
          { id: 'g6', type: 'LED', x: 19, y: 11, label: 'QN' }
        ],
        wires: [
          { id: 'w1', from: 'g1', to: 'g3', pin: 0 },
          { id: 'w2', from: 'g4', to: 'g3', pin: 1 },
          { id: 'w3', from: 'g2', to: 'g4', pin: 0 },
          { id: 'w4', from: 'g3', to: 'g4', pin: 1 },
          { id: 'w5', from: 'g3', to: 'g5', pin: 0 },
          { id: 'w6', from: 'g4', to: 'g6', pin: 0 }
        ]
      }
    },
    osc: {
      msg: 'Oscillator loaded. A NOT gate wired to itself flips every tick. Click the clock to change its speed.',
      data: {
        nextId: 20,
        gates: [
          { id: 'g1', type: 'NOT', x: 6, y: 4 },
          { id: 'g2', type: 'LED', x: 14, y: 4, label: 'OSC' },
          { id: 'g3', type: 'CLOCK', x: 6, y: 11, period: 2, label: 'CK1' },
          { id: 'g4', type: 'LED', x: 14, y: 11, label: 'CLK' }
        ],
        wires: [
          { id: 'w1', from: 'g1', to: 'g1', pin: 0 },
          { id: 'w2', from: 'g1', to: 'g2', pin: 0 },
          { id: 'w3', from: 'g3', to: 'g4', pin: 0 }
        ]
      }
    }
  };

  function loadPreset(key) {
    const p = PRESETS[key];
    if (!p) return;
    applyData(JSON.parse(JSON.stringify(p.data)));
    commit();
    toast(p.msg);
  }

  /* ==========================================================================
     UI wiring
     ========================================================================== */
  function buildPalette() {
    const host = $('#palette');
    for (const type of PALETTE_ORDER) {
      const d = TYPES[type];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'blk';
      b.dataset.type = type;
      b.title = `${d.long}: click, then click the grid to place`;
      b.innerHTML = `<span class="sw" style="--c:${d.swatch}"></span><span>${d.name}</span>`;
      b.addEventListener('click', () => armTool(type));
      host.appendChild(b);
    }
  }

  selectBtn.addEventListener('click', () => { armedTool = null; cancelPending(false); applyPendingStyles(); updateChrome(); updateHint(); });
  deleteBtn.addEventListener('click', () => { if (selectedId) deleteGate(selectedId); });
  playBtn.addEventListener('click', () => setRunning(!running));
  stepBtn.addEventListener('click', () => { setRunning(false); stepSimulation(); });
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  $('#exportBtn').addEventListener('click', exportJSON);
  $('#importBtn').addEventListener('click', () => fileInput.click());
  $('#clearBtn').addEventListener('click', clearBoard);
  document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => loadPreset(b.dataset.preset)));
  speedInput.addEventListener('input', () => {
    speed = parseInt(speedInput.value, 10);
    speedLabel.textContent = `${speed} tick${speed === 1 ? '' : 's'}/s`;
    if (running) startTimer();
  });
  window.addEventListener('resize', drawTiming);

  /* ==========================================================================
     Boot
     ========================================================================== */
  function boot() {
    buildPalette();
    let loaded = false;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) { applyData(JSON.parse(raw)); loaded = true; }
    } catch (err) {
      loaded = false;
    }
    if (!loaded) applyData(JSON.parse(JSON.stringify(PRESETS.latch.data)));
    histStack = []; histIdx = -1;
    commit();
    updateControls();
    updateHint();
    updateChrome();
    setRunning(true);
    drawTiming();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawTiming);
  }
  boot();
})();
