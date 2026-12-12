/**
 * IGOR BLACK — Rock-Steady Semantic Neural-Synth Graph
 * - ZERO wibbling! Nodes sit architecturally still unless explicitly grabbed & dragged.
 * - Real dynamic proximity rewiring when you drag a node to a new position.
 * - Spatial & topological composition:
 *     * Node (x, y) coordinates immediately modulate stereo pan, register/octave, filter brightness, chord gravity, tempo, and hall space.
 *     * Shorter cables travel faster for tighter rhythmic interplay; longer cables drift slowly.
 *     * Dragging a node away disconnects it cleanly from the ensemble; clustering nodes intensifies polyphonic counterpoint.
 * - Exact packet-arrival synchronization: when a visual message lands on a node,
 *   `onMessageArrive(from, to, payload)` fires at that exact millisecond to play its instrument.
 */
window.createDynamicNeuralNet = function createDynamicNeuralNet(svgEl, opts = {}) {
  const NS = 'http://www.w3.org/2000/svg';
  const viewW = opts.width || 1280;
  const viewH = opts.height || 720;
  const maxDist = opts.maxDist || 315;
  const onMessageArrive = opts.onMessageArrive || (() => {});
  const onNodeClick = opts.onNodeClick || (() => {});
  const onNodeMove = opts.onNodeMove || (() => {});

  const edgeLayer = document.createElementNS(NS, 'g');
  const pulseLayer = document.createElementNS(NS, 'g');
  const nodeLayer = document.createElementNS(NS, 'g');
  svgEl.appendChild(edgeLayer);
  svgEl.appendChild(pulseLayer);
  svgEl.appendChild(nodeLayer);

  const nodes = (opts.nodes || []).map((n, i) => ({
    id: i,
    role: n.role || 'node',
    x: n.x,
    y: n.y,
    fixedLabel: n.fixedLabel || n.prefix || 'NODE',
    kind: n.kind || 'hollow', // hollow | solid
    w: n.w || 88,
    flash: 0,
    degree: 0,
    layer: n.layer ?? Math.floor((n.x / viewW) * 4),
    _tx: null,
    _iso: null,
    _hot: null,
    _ring: '',
    _lbl: '',
  }));

  const pulses = [];
  let energy = opts.energy ?? 1.0;
  let tempoScale = 1.0; // modulated by PULSE node height
  let meanSpread = 0.5;
  let dragged = null;

  function metricsFor(n) {
    return {
      xNorm: Math.max(0, Math.min(1, (n.x - 48) / (viewW - 168))),
      yNorm: Math.max(0, Math.min(1, (n.y - 60) / (viewH - 108))),
      degree: n.degree,
      meanSpread,
    };
  }

  function makeNodeDom(n) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'nn-node');
    g.style.cursor = 'grab';

    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('class', 'nn-tag-bg');
    bg.setAttribute('x', '13');
    bg.setAttribute('y', '-10');
    bg.setAttribute('width', n.w);
    bg.setAttribute('height', '20');

    const txt = document.createElementNS(NS, 'text');
    txt.setAttribute('class', 'nn-tag-txt');
    txt.setAttribute('x', '19');
    txt.setAttribute('y', '3.8');
    txt.textContent = n.fixedLabel;

    const sq = document.createElementNS(NS, 'rect');
    sq.setAttribute('class', 'nn-sq ' + n.kind);
    sq.setAttribute('x', '-7.5');
    sq.setAttribute('y', '-7.5');
    sq.setAttribute('width', '15');
    sq.setAttribute('height', '15');
    sq.setAttribute('stroke', '#111110');

    const ring = document.createElementNS(NS, 'rect');
    ring.setAttribute('x', '-11.5');
    ring.setAttribute('y', '-11.5');
    ring.setAttribute('width', '23');
    ring.setAttribute('height', '23');
    ring.setAttribute('fill', 'none');
    ring.setAttribute('stroke', '#111110');
    ring.setAttribute('stroke-width', '1');
    ring.setAttribute('opacity', '0');

    const hit = document.createElementNS(NS, 'circle');
    hit.setAttribute('r', '24');
    hit.setAttribute('fill', 'transparent');

    g.appendChild(bg);
    g.appendChild(txt);
    g.appendChild(ring);
    g.appendChild(sq);
    g.appendChild(hit);
    nodeLayer.appendChild(g);

    n.el = g;
    n.bgEl = bg;
    n.txtEl = txt;
    n.sqEl = sq;
    n.ringEl = ring;

    let moved = false;
    let startX = 0, startY = 0;
    g.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      dragged = n;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      g.style.cursor = 'grabbing';
      g.setPointerCapture(e.pointerId);
    });
    g.addEventListener('pointermove', (e) => {
      if (dragged === n) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 4) moved = true;
        if (!moved) return;
        const p = toSvg(e);
        n.x = Math.max(48, Math.min(viewW - 120, p.x));
        n.y = Math.max(60, Math.min(viewH - 48, p.y));
        computeEdges();
        const m = metricsFor(n);
        if (n.role === 'pulse') {
          const lift = 1 - m.yNorm;
          tempoScale = 0.62 + lift * 1.18; // ~0.62x slow meditative -> ~1.80x brisk groove
        }
        onNodeMove(n, m, true);
      }
    });
    const endDrag = () => {
      if (dragged === n) {
        dragged = null;
        g.style.cursor = 'grab';
        if (!moved) {
          n.flash = 1.0;
          const payload = onNodeClick(n);
          sendFromNode(n, payload || n.role.toUpperCase(), 0);
        } else {
          // Settle pulse after moving a node so you immediately hear its new position in the mix!
          n.flash = 0.9;
          const payload = onNodeClick(n);
          sendFromNode(n, payload || '', 0);
        }
      }
    };
    g.addEventListener('pointerup', endDrag);
    g.addEventListener('pointercancel', endDrag);
  }

  nodes.forEach(makeNodeDom);

  function toSvg(e) {
    const pt = svgEl.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svgEl.getScreenCTM();
    return ctm ? pt.matrixTransform(ctm.inverse()) : { x: viewW * 0.5, y: viewH * 0.5 };
  }

  let activeEdges = [];
  const linePool = [];
  function getLine(idx) {
    while (linePool.length <= idx) {
      const l = document.createElementNS(NS, 'line');
      l.setAttribute('pointer-events', 'none');
      edgeLayer.appendChild(l);
      linePool.push(l);
    }
    return linePool[idx];
  }

  function computeEdges() {
    const next = [];
    nodes.forEach((n) => { n.degree = 0; });
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const candidates = [];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < maxDist) candidates.push({ b, d });
      }
      candidates.sort((u, v) => u.d - v.d);
      for (let k = 0; k < Math.min(3, candidates.length); k++) {
        const b = candidates[k].b;
        next.push({ a, b, d: candidates[k].d, max: maxDist });
        a.degree++;
        b.degree++;
      }
    }
    activeEdges = next;
    if (activeEdges.length > 0) {
      const sum = activeEdges.reduce((acc, e) => acc + e.d / e.max, 0);
      meanSpread = sum / activeEdges.length;
    } else {
      meanSpread = 0.85;
    }
  }
  computeEdges();
  // Sync initial node coordinates to synth
  nodes.forEach((n) => onNodeMove(n, metricsFor(n), false));

  function spawnMessage(from, to, payload = '', depth = 0) {
    if (pulses.length > 38) return;
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('pointer-events', 'none');

    const dot = document.createElementNS(NS, 'rect');
    dot.setAttribute('x', '-2.5');
    dot.setAttribute('y', '-2.5');
    dot.setAttribute('width', '5');
    dot.setAttribute('height', '5');
    dot.setAttribute('fill', '#111110');
    g.appendChild(dot);

    if (payload && depth === 0) {
      const lbl = document.createElementNS(NS, 'text');
      lbl.setAttribute('x', '7');
      lbl.setAttribute('y', '-5');
      lbl.setAttribute('font-family', 'IBM Plex Mono, monospace');
      lbl.setAttribute('font-size', '9');
      lbl.setAttribute('fill', '#111110');
      lbl.setAttribute('opacity', '0.78');
      lbl.textContent = payload;
      g.appendChild(lbl);
    }

    // Cable distance directly shapes rhythmic timing: short cables = crisp rapid arrival, long cables = drifting echo
    const dist = Math.max(60, Math.hypot(from.x - to.x, from.y - to.y));
    const distFactor = Math.max(0.55, Math.min(1.85, 220 / dist));

    pulseLayer.appendChild(g);
    pulses.push({
      from,
      to,
      t: 0,
      speed: (0.014 + Math.random() * 0.005) * distFactor * Math.max(0.65, Math.min(1.6, energy * tempoScale)),
      payload,
      depth,
      el: g
    });
  }

  function sendFromNode(src, payload = '', depth = 0) {
    src.flash = 1.0;
    const neighbors = activeEdges
      .filter((e) => e.a === src || e.b === src)
      .map((e) => (e.a === src ? e.b : e.a));
    if (neighbors.length === 0) return;

    const shuffled = neighbors.slice().sort(() => Math.random() - 0.5);
    // Tightly clustered nodes (degree >= 3) fan out slightly richer counterpoint
    const count = depth === 0 ? Math.min(src.degree >= 4 ? 3 : 2, shuffled.length) : 1;
    for (let i = 0; i < count; i++) {
      spawnMessage(src, shuffled[i], payload, depth);
    }
  }

  let lastBeat = 0;
  let beatCount = 0;
  const pulseNode = nodes.find((n) => n.role === 'pulse') || nodes[0];
  const harmNode = nodes.find((n) => n.role === 'harmony');

  function step(t) {
    if (document.hidden) {
      requestAnimationFrame(step);
      return;
    }

    // 1. Render rock-steady nodes with strict dirty-checking (ZERO redundant idle SVG writes!)
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      n.flash = n.flash > 0.015 ? n.flash * 0.92 : 0;

      const tx = `translate(${n.x.toFixed(1)}, ${n.y.toFixed(1)})`;
      if (n._tx !== tx) {
        n._tx = tx;
        n.el.setAttribute('transform', tx);
      }

      const isHot = n.flash > 0.35;
      const isIsolated = n.degree === 0;
      if (n._iso !== isIsolated) {
        n._iso = isIsolated;
        n.el.setAttribute('opacity', isIsolated ? '0.48' : '1');
      }
      if (n._hot !== isHot) {
        n._hot = isHot;
        n.bgEl.setAttribute('fill', isHot ? '#111110' : 'rgba(239, 236, 230, 0.88)');
        n.txtEl.setAttribute('fill', isHot ? '#efece6' : '#111110');
        n.sqEl.setAttribute('fill', isHot || n.kind === 'solid' ? '#111110' : '#efece6');
      }
      if (n._lbl !== n.fixedLabel) {
        n._lbl = n.fixedLabel;
        n.txtEl.textContent = n.fixedLabel;
      }
      const ringOp = n.flash > 0 ? (n.flash * 0.85).toFixed(2) : '0';
      if (n._ring !== ringOp) {
        n._ring = ringOp;
        n.ringEl.setAttribute('opacity', ringOp);
      }
    }

    // 2. Render steady crisp 1px monochrome edges (dirty-checked per line!)
    const totalLines = Math.max(linePool.length, activeEdges.length);
    for (let i = 0; i < totalLines; i++) {
      if (i < activeEdges.length) {
        const e = activeEdges[i];
        const l = getLine(i);
        const prox = Math.max(0.12, 1 - e.d / e.max);
        const hot = Math.max(e.a.flash, e.b.flash);
        const x1 = e.a.x.toFixed(1), y1 = e.a.y.toFixed(1);
        const x2 = e.b.x.toFixed(1), y2 = e.b.y.toFixed(1);
        const stroke = `rgba(17, 17, 16, ${(0.18 + prox * 0.34 + hot * 0.42).toFixed(2)})`;
        const sw = hot > 0.3 ? '1.35' : '0.95';
        if (l._x1 !== x1) { l._x1 = x1; l.setAttribute('x1', x1); }
        if (l._y1 !== y1) { l._y1 = y1; l.setAttribute('y1', y1); }
        if (l._x2 !== x2) { l._x2 = x2; l.setAttribute('x2', x2); }
        if (l._y2 !== y2) { l._y2 = y2; l.setAttribute('y2', y2); }
        if (l._stroke !== stroke) { l._stroke = stroke; l.setAttribute('stroke', stroke); }
        if (l._sw !== sw) { l._sw = sw; l.setAttribute('stroke-width', sw); }
        if (l._vis !== true) { l._vis = true; l.style.display = ''; }
      } else {
        const l = linePool[i];
        if (l._vis !== false) { l._vis = false; l.style.display = 'none'; }
      }
    }

    // 3. Musical pulse clock scaled by both shutter energy AND PULSE node vertical position
    const beatMs = Math.max(580, Math.min(2100, 1460 / Math.max(0.55, Math.min(2.1, energy * tempoScale))));
    if (t - lastBeat > beatMs && activeEdges.length > 0) {
      lastBeat = t;
      beatCount++;
      // Only auto-trigger harmony/pulse if connected into the active network!
      if (beatCount % 4 === 0 && harmNode && harmNode.degree > 0) {
        const chordPayload = onMessageArrive(pulseNode, harmNode, 'CHORD');
        sendFromNode(harmNode, chordPayload || 'CHORD', 0);
      } else if (pulseNode && pulseNode.degree > 0) {
        const pPayload = onMessageArrive(pulseNode, pulseNode, beatCount % 2 === 0 ? 'BEAT' : 'OFF');
        sendFromNode(pulseNode, pPayload || '', 0);
      } else if (harmNode && harmNode.degree > 0) {
        // If user intentionally isolated PULSE, let HARM keep a slow beatless ambient drift alive!
        if (beatCount % 3 === 0) {
          const chordPayload = onMessageArrive(harmNode, harmNode, 'CHORD');
          sendFromNode(harmNode, chordPayload || 'CHORD', 0);
        }
      }
    }

    // 4. Advance message packets & fire exact synchronized instrument callback on arrival
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.t += p.speed;
      if (p.t >= 1) {
        p.el.remove();
        pulses.splice(i, 1);
        p.to.flash = 1.0;
        const replyPayload = onMessageArrive(p.from, p.to, p.payload);
        // Tighter clusters (smaller meanSpread) encourage richer 1-hop counterpoint!
        const hopChance = 0.34 + (1 - meanSpread) * 0.42;
        if (p.depth < 1 && Math.random() < hopChance) {
          sendFromNode(p.to, replyPayload || '', p.depth + 1);
        }
        continue;
      }
      const x = p.from.x + (p.to.x - p.from.x) * p.t;
      const y = p.from.y + (p.to.y - p.from.y) * p.t;
      p.el.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)})`);
      p.el.setAttribute('opacity', Math.min(1, Math.sin(p.t * Math.PI) * 1.4).toFixed(2));
    }

    requestAnimationFrame(step);
  }
  requestAnimationFrame(step);

  return {
    setEnergy(val) { energy = Math.max(0.4, Math.min(1.8, val)); },
    setNodeLabel(idx, label, width) {
      const n = nodes[idx];
      if (!n) return;
      n.fixedLabel = label;
      if (width && n.w !== width) { n.w = width; n.bgEl.setAttribute('width', String(width)); }
    },
    fireRole(role, payload = '') {
      const n = nodes.find((x) => x.role === role);
      if (n) sendFromNode(n, payload, 0);
    }
  };
};
