/**
 * IGOR BLACK — The Pacific Wall (中美联会 · 太平洋壁垒) Shared Engine
 * Reads content/alignment.yaml, content/en.md, and content/zh.md directly in the browser.
 * - Strictly aligns EN & ZH paragraphs 1:1 per YAML line ranges
 * - Converts inline [transcription: definition] / [中文释义] annotations into clean 2-row hover tooltips
 * - Crossfades mirrored LEFT (US) & RIGHT (CN) documentary scene plates via IntersectionObserver
 * - Crossfades real Freesound ambient field recordings smoothly between scenes
 */
window.initPacificWall = async function initPacificWall(opts = {}) {
  // Prevent premature browser scroll restoration before async Markdown+YAML renders
  if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }
  const SCROLL_KEY = `pw-scroll:${window.location.pathname}`;
  let activeSceneEl = null;
  let saveScrollTimer = null;

  function saveScrollPosition() {
    try {
      const targetY = window.innerHeight * 0.25;
      let anchorRow = null;
      let anchorOffset = 0;
      let bestDist = Infinity;
      // Scan ONLY rows in the active scene (~15 nodes instead of all 523!)
      const rows = activeSceneEl
        ? activeSceneEl.querySelectorAll('[data-row]')
        : document.querySelectorAll('[data-row]');
      for (let i = 0; i < rows.length; i++) {
        const el = rows[i];
        const top = el.getBoundingClientRect().top;
        const d = Math.abs(top - targetY);
        if (d < bestDist) {
          bestDist = d;
          anchorRow = el.dataset.row;
          anchorOffset = top;
        }
      }
      sessionStorage.setItem(SCROLL_KEY, JSON.stringify({
        y: window.scrollY,
        row: anchorRow,
        offset: anchorOffset,
      }));
    } catch (_) {}
  }

  function scheduleSaveScroll() {
    if (saveScrollTimer) clearTimeout(saveScrollTimer);
    saveScrollTimer = setTimeout(() => {
      saveScrollTimer = null;
      saveScrollPosition();
    }, 380);
  }

  function restoreScrollPosition() {
    if (window.location.hash) return false;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || 'null');
      if (!saved || typeof saved.y !== 'number' || saved.y < 10) return false;
      if (saved.row) {
        const el = document.querySelector(`[data-row="${saved.row}"]`);
        if (el) {
          const targetTop = el.getBoundingClientRect().top + window.scrollY - (saved.offset || 0);
          window.scrollTo({ top: Math.max(0, targetTop), behavior: 'instant' });
          return true;
        }
      }
      window.scrollTo({ top: saved.y, behavior: 'instant' });
      return true;
    } catch (_) {
      return false;
    }
  }
  const versionId = opts.version || 'v1';
  const showSceneHeaders = opts.showSceneHeaders !== false;
  const showRowNumbers = Boolean(opts.showRowNumbers);
  const showPlateInterludes = Boolean(opts.showPlateInterludes);
  const unitedHeadings = Boolean(opts.unitedHeadings);
  const hideInlineDatelines = opts.hideInlineDatelines !== false;
  const dockSceneHeaders = Boolean(opts.dockSceneHeaders);
  const onSceneChange = opts.onSceneChange || (() => {});

  /* ---- 1. Lightweight YAML parser for content/alignment.yaml ---- */
  function parseAlignmentYaml(text) {
    const meta = {};
    const scenes = [];
    let current = null;
    let inScenes = false;

    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.replace(/\s+#.*$/, '');
      if (!line.trim() || line.trim().startsWith('#')) continue;

      if (/^scenes:\s*$/.test(line)) {
        inScenes = true;
        continue;
      }

      if (!inScenes) {
        const m = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
        if (m) meta[m[1]] = parseYamlVal(m[2]);
        continue;
      }

      const itemStart = line.match(/^\s*-\s+([a-zA-Z0-9_]+):\s*(.*)$/);
      if (itemStart) {
        current = {};
        current[itemStart[1]] = parseYamlVal(itemStart[2]);
        scenes.push(current);
        continue;
      }

      const prop = line.match(/^\s+([a-zA-Z0-9_]+):\s*(.*)$/);
      if (prop && current) {
        current[prop[1]] = parseYamlVal(prop[2]);
      }
    }
    return { meta, scenes };
  }

  function parseYamlVal(v) {
    const s = v.trim();
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^\[.*\]$/.test(s)) {
      return s.slice(1, -1).split(',').map((x) => {
        const t = x.trim();
        return /^-?\d+$/.test(t) ? parseInt(t, 10) : t.replace(/^["']|["']$/g, '');
      });
    }
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    return s.replace(/^["']|["']$/g, '');
  }

  /* ---- 2. Inline Markdown + Clean Hover Tooltip Renderer ---- */
  function escHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const glossStore = [];

  function makeGlossHtml(termHtml, bracketInner, lang) {
    const raw = bracketInner.trim();
    let tr = '';
    let def = '';

    if (raw.includes(':')) {
      const idx = raw.indexOf(':');
      tr = raw.slice(0, idx).trim();
      def = raw.slice(idx + 1).trim();
    } else if (lang === 'zh' && raw.includes('，')) {
      const idx = raw.indexOf('，');
      tr = raw.slice(0, idx).trim();
      def = raw.slice(idx + 1).trim();
    } else if (lang === 'zh') {
      // Single Chinese gloss for an English term: show original Latin/code transcription on top & Chinese meaning below
      const plainTerm = termHtml.replace(/<[^>]+>/g, '').trim();
      tr = plainTerm;
      def = raw;
    } else {
      // Pure pinyin transcription in EN text (e.g. 杭州 [Hángzhōu] or 林 [Lín])
      tr = raw;
      def = '';
    }

    if (lang === 'en' && def) {
      def = def.replace(/\s--\s/g, ' — ');
    }

    // Store in memory and reference by numeric ID (eliminates ~1,700 duplicate hidden tooltip DOM nodes!)
    const plainTerm = termHtml.replace(/<[^>]+>/g, '').trim();
    const id = glossStore.length;
    glossStore.push({ tr, def });
    return `<span class="gloss-term" tabindex="0" role="button" data-gloss-term="${plainTerm}" data-gloss-id="${id}" title="Click to hear pronunciation">${termHtml}</span>`;
  }

  function renderInline(md, lang) {
    // 1. Escape HTML safely first
    let s = escHtml(md);

    // 2. Replace bold+gloss, code+gloss, or CJK/word+gloss patterns BEFORE stripping markdown markers
    // Pattern A: **term** [annotation]
    s = s.replace(/\*\*([^*]+)\*\*\s*\[([^\]]+)\]/g, (_, inner, ann) => {
      const termHtml = `<strong>${inner.replace(/`([^`]+)`/g, '<code>$1</code>')}</strong>`;
      return makeGlossHtml(termHtml, ann, lang);
    });

    // Pattern B: `code term` [annotation]
    s = s.replace(/`([^`]+)`\s*\[([^\]]+)\]/g, (_, inner, ann) => {
      return makeGlossHtml(`<span class="foreign-inline">${inner}</span>`, ann, lang);
    });

    // Pattern C: CJK characters (optionally with ’s / 's) followed by [annotation]
    s = s.replace(/([\u3400-\u9fff]+(?:[’']s)?)\s*\[([^\]]+)\]/g, (_, term, ann) => {
      return makeGlossHtml(`<span class="foreign-inline">${term}</span>`, ann, lang);
    });

    // 3. Remaining standard inline markdown: bold, italic, inline code
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');

    // Clean typographic em-dash in English prose
    if (lang === 'en') {
      s = s.replace(/\s--\s/g, ' — ');
    }
    return s;
  }

  function renderCodeGlosses(code, lang) {
    let s = escHtml(code);
    // Pattern B: `term` [annotation] (same line only — never cross newline into [SYS] / [零开] log tags!)
    s = s.replace(/`([^`\n]+)`[ \t]*\[([^\]\n]+)\]/g, (_, inner, ann) => {
      return makeGlossHtml(`<span class="foreign-inline">${inner}</span>`, ann, lang);
    });
    // Pattern C: CJK characters (optionally with ’s / 's) followed by [annotation] (same line only)
    s = s.replace(/([\u3400-\u9fff]+(?:[’']s)?)[ \t]*\[([^\]\n]+)\]/g, (_, term, ann) => {
      return makeGlossHtml(`<span class="foreign-inline">${term}</span>`, ann, lang);
    });
    return s;
  }

  /* ---- 3. Resilient Scene-Marker Splitting & 1:1 Block Alignment ---- */
  function splitMarkdownByScenes(mdText) {
    const map = {};
    const parts = mdText.split(/^<!--\s*scene:\s*([a-zA-Z0-9_-]+)\s*-->\s*$/m);
    for (let i = 1; i < parts.length; i += 2) {
      map[parts[i].trim()] = parts[i + 1].split(/\r?\n/);
    }
    return map;
  }

  function extractBlocks(lines) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const raw = (lines[i] ?? '').trimEnd();
      const tr = raw.trim();
      if (!tr || tr === '---') { i++; continue; }
      if (tr.startsWith('```')) {
        const buf = [];
        i++;
        while (i < lines.length && !(lines[i] || '').trim().startsWith('```')) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        out.push({ type: 'code', text: buf.join('\n') });
        continue;
      }
      if (tr.startsWith('## ')) {
        out.push({ type: 'chapter', text: tr.slice(3).trim() });
        i++; continue;
      }
      // Recognize standalone bold dateline headers across all years (2029..2043 / UTC / -- / —)
      if (
        tr.startsWith('**') &&
        tr.endsWith('**') &&
        !tr.startsWith('**`') &&
        (tr.includes('--') || tr.includes('—') || tr.includes('UTC') || /\b20[2-4]\d\b/.test(tr))
      ) {
        out.push({ type: 'dateline', text: tr.replace(/^\*\*|\*\*$/g, '').trim() });
        i++; continue;
      }
      if (tr.startsWith('`[') || tr.startsWith('`Round') || tr.startsWith('`503')) {
        out.push({ type: 'terminal', text: raw });
        i++; continue;
      }
      out.push({ type: 'para', text: raw });
      i++;
    }
    return out;
  }

  function buildAlignedBlocks(enSlice, zhSlice) {
    const eb = extractBlocks(enSlice);
    const zb = extractBlocks(zhSlice);
    const len = Math.max(eb.length, zb.length);
    const blocks = [];
    for (let i = 0; i < len; i++) {
      const e = eb[i] || { type: zb[i]?.type || 'para', text: '' };
      const z = zb[i] || { type: e.type, text: '' };
      blocks.push({ type: e.type, en: e.text, zh: z.text });
    }
    return blocks;
  }

  /* ---- 4. Dual-Deck Freesound Ambient Crossfade Audio Engine (OFF by default, persisted in sessionStorage) ---- */
  function createAmbiancePlayer() {
    const AMB_KEY = 'pw-ambiance';
    let audioCtx = null;
    let enabled = false;
    try { enabled = sessionStorage.getItem(AMB_KEY) === 'on'; } catch (_) {}
    let currentUrl = null;
    let currentTrack = null; // { el, src, gain, pan }
    let panValue = 0;
    let unlockWired = false;
    const cache = new Map();

    function ensureCtx() {
      if (audioCtx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }

    function wireFirstGestureUnlock() {
      if (unlockWired) return;
      unlockWired = true;
      const unlock = () => {
        if (!enabled) return;
        ensureCtx();
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        if (currentTrack && currentTrack.el.paused) {
          currentTrack.el.play().catch(() => {});
        } else if (currentUrl && !currentTrack) {
          switchTo(currentUrl);
        }
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        window.removeEventListener('wheel', unlock, true);
      };
      window.addEventListener('pointerdown', unlock, true);
      window.addEventListener('keydown', unlock, true);
      window.addEventListener('wheel', unlock, true);
    }

    function getTrack(url) {
      if (cache.has(url)) return cache.get(url);
      const el = new Audio(url);
      el.loop = true;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      let gain = null;
      let pan = null;
      if (audioCtx) {
        const src = audioCtx.createMediaElementSource(el);
        gain = audioCtx.createGain();
        gain.gain.value = 0.0001;
        if (audioCtx.createStereoPanner) {
          pan = audioCtx.createStereoPanner();
          pan.pan.value = panValue;
          src.connect(pan);
          pan.connect(gain);
        } else {
          src.connect(gain);
        }
        gain.connect(audioCtx.destination);
      }
      const track = { el, gain, pan, url };
      cache.set(url, track);
      return track;
    }

    function fadeOut(track) {
      if (!track) return;
      if (audioCtx && track.gain) {
        const now = audioCtx.currentTime;
        track.gain.gain.cancelScheduledValues(now);
        track.gain.gain.setTargetAtTime(0.0001, now, 0.45);
        setTimeout(() => {
          if (currentTrack !== track) track.el.pause();
        }, 1600);
      } else {
        track.el.pause();
      }
    }

    function switchTo(url) {
      currentUrl = url;
      if (!enabled || !url) return;
      ensureCtx();
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      if (currentTrack && currentTrack.url === url) {
        if (currentTrack.el.paused) {
          currentTrack.el.play().catch(() => wireFirstGestureUnlock());
        }
        return;
      }
      const prev = currentTrack;
      const next = getTrack(url);
      currentTrack = next;
      if (prev) fadeOut(prev);

      const p = next.el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => wireFirstGestureUnlock());
      }
      if (audioCtx && next.gain) {
        const now = audioCtx.currentTime;
        next.gain.gain.cancelScheduledValues(now);
        next.gain.gain.setTargetAtTime(0.42, now, 0.55);
      } else {
        next.el.volume = 0.35;
      }
    }

    function toggle() {
      ensureCtx();
      enabled = !enabled;
      try { sessionStorage.setItem(AMB_KEY, enabled ? 'on' : 'off'); } catch (_) {}
      if (enabled) {
        if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
        if (currentUrl) switchTo(currentUrl);
      } else if (currentTrack) {
        fadeOut(currentTrack);
        currentTrack = null;
      }
      return enabled;
    }

    function setPan(val) {
      panValue = Math.max(-0.55, Math.min(0.55, val));
      if (currentTrack && currentTrack.pan && audioCtx) {
        currentTrack.pan.pan.setTargetAtTime(panValue, audioCtx.currentTime, 0.15);
      }
    }

    if (enabled) wireFirstGestureUnlock();
    return { switchTo, toggle, setPan, isEnabled: () => enabled };
  }

  /* ---- 5. Dual-Buffer Split + Unified Single-Plate Background Crossfader ---- */
  function createBackdropController() {
    const stage = document.querySelector('.bg-stage');
    const leftSlots = [document.getElementById('bgLeftA'), document.getElementById('bgLeftB')];
    const rightSlots = [document.getElementById('bgRightA'), document.getElementById('bgRightB')];

    // Auto-inject full-width dual buffer inside .bg-stage so identical-location scenes span cleanly across both columns!
    let fullSlots = [null, null];
    if (stage) {
      const wrap = document.createElement('div');
      wrap.className = 'bg-full-wrap';
      wrap.innerHTML = '<div class="bg-layer" id="bgFullA"></div><div class="bg-layer" id="bgFullB"></div>';
      stage.appendChild(wrap);
      fullSlots = [wrap.querySelector('#bgFullA'), wrap.querySelector('#bgFullB')];
    }

    let lIdx = 0, rIdx = 0, fIdx = 0;
    let curLeft = '', curRight = '', curFull = '';

    function swap(slots, idxRef, url) {
      if (!slots[0] || !slots[1]) return idxRef;
      const nextIdx = 1 - idxRef;
      const nextEl = slots[nextIdx];
      const prevEl = slots[idxRef];
      nextEl.style.backgroundImage = `url("${url}")`;
      nextEl.classList.add('active');
      prevEl.classList.remove('active');
      return nextIdx;
    }

    return {
      setScene(scene) {
        const isSingle = Boolean(scene.left_img && scene.left_img === scene.right_img);
        if (stage) stage.classList.toggle('is-single', isSingle);

        if (isSingle) {
          if (scene.left_img !== curFull) {
            curFull = scene.left_img;
            fIdx = swap(fullSlots, fIdx, curFull);
          }
        } else {
          if (scene.left_img && scene.left_img !== curLeft) {
            curLeft = scene.left_img;
            lIdx = swap(leftSlots, lIdx, curLeft);
          }
          if (scene.right_img && scene.right_img !== curRight) {
            curRight = scene.right_img;
            rIdx = swap(rightSlots, rIdx, curRight);
          }
        }
      }
    };
  }

  /* ---- 6. Fetch Sources, Align, Render DOM, Wire Observers ---- */
  const [yamlText, enText, zhText, glossManifest] = await Promise.all([
    fetch('content/alignment.yaml').then((r) => r.text()),
    fetch('content/en.md').then((r) => r.text()),
    fetch('content/zh.md').then((r) => r.text()),
    fetch('audio/gloss/manifest.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);

  // Dedicated sample-accurate Web Audio pronunciation player (zero HTMLAudio start/end clipping!)
  let glossCtx = null;
  let activeGlossSrc = null;
  let activeGlossEl = null;
  const glossBufCache = new Map();

  async function playGlossTerm(el) {
    const key = el.dataset.glossTerm;
    if (!key) return;
    if (activeGlossSrc) {
      try { activeGlossSrc.stop(); } catch (_) {}
      activeGlossSrc = null;
    }
    if (activeGlossEl) {
      activeGlossEl.classList.remove('speaking');
      activeGlossEl = null;
    }
    const url = glossManifest[key];
    if (!url) {
      if ('speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(key);
        u.lang = /[\u3400-\u9fff]/.test(key) ? 'zh-CN' : 'en-US';
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
      }
      return;
    }

    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      const a = new Audio(url);
      a.play().catch(() => {});
      return;
    }
    if (!glossCtx) glossCtx = new AC();
    if (glossCtx.state === 'suspended') await glossCtx.resume();

    el.classList.add('speaking');
    activeGlossEl = el;
    const clear = () => {
      el.classList.remove('speaking');
      if (activeGlossEl === el) activeGlossEl = null;
    };

    try {
      let buf = glossBufCache.get(url);
      if (!buf) {
        const arr = await fetch(url).then((r) => r.arrayBuffer());
        buf = await glossCtx.decodeAudioData(arr);
        glossBufCache.set(url, buf);
      }
      const src = glossCtx.createBufferSource();
      src.buffer = buf;
      const gain = glossCtx.createGain();
      gain.gain.value = 0.96;
      src.connect(gain);
      gain.connect(glossCtx.destination);
      activeGlossSrc = src;
      src.onended = () => {
        if (activeGlossSrc === src) activeGlossSrc = null;
        clear();
      };
      // Tiny 35ms schedule cushion ensures macOS CoreAudio is fully awake before sample 0
      src.start(glossCtx.currentTime + 0.035);
    } catch (_) {
      clear();
    }
  }

  const { meta, scenes } = parseAlignmentYaml(yamlText);
  const enByScene = splitMarkdownByScenes(enText);
  const zhByScene = splitMarkdownByScenes(zhText);
  const enLines = enText.split(/\r?\n/);
  const zhLines = zhText.split(/\r?\n/);

  const container = document.getElementById('manuscriptRoot');
  const backdrop = createBackdropController();
  const ambiance = createAmbiancePlayer();
  let rowCounter = 0;

  // Preload images lazily on demand (first 2 scenes immediately, then next scene as reader scrolls)
  const preloadedImgs = new Set();
  function preloadSceneImages(sc) {
    if (!sc) return;
    [sc.left_img, sc.right_img].forEach((u) => {
      if (u && !preloadedImgs.has(u)) {
        preloadedImgs.add(u);
        const im = new Image();
        im.decoding = 'async';
        im.src = u;
      }
    });
  }
  scenes.slice(0, 2).forEach(preloadSceneImages);

  const frag = document.createDocumentFragment();
  scenes.forEach((sc, sIdx) => {
    const enSlice = enByScene[sc.id] || (sc.en_lines ? enLines.slice(sc.en_lines[0] - 1, sc.en_lines[1]) : []);
    const zhSlice = zhByScene[sc.id] || (sc.zh_lines ? zhLines.slice(sc.zh_lines[0] - 1, sc.zh_lines[1]) : []);
    const blocks = buildAlignedBlocks(enSlice, zhSlice);

    const sec = document.createElement('section');
    sec.className = 'pw-scene';
    sec.id = sc.id;
    sec.dataset.sceneIndex = String(sIdx);

    if (showPlateInterludes) {
      const plate = document.createElement('div');
      const isSingle = sc.left_img === sc.right_img;
      plate.className = 'pw-plate-interlude' + (isSingle ? ' is-single' : '');
      plate.innerHTML = isSingle
        ? `<div class="plate-half" style="grid-column:1 / -1;border-right:none;background-image:url('${sc.left_img}')"></div>`
        : `<div class="plate-half" style="background-image:url('${sc.left_img}')"></div><div class="plate-half" style="background-image:url('${sc.right_img}')"></div>`;
      sec.appendChild(plate);
    }

    // Separate leading chapter heading (if any) so the big architectural scene banner sits cleanly beneath it
    let leadChapter = null;
    const bodyBlocks = [];
    blocks.forEach((b) => {
      if (!leadChapter && b.type === 'chapter' && bodyBlocks.length === 0) {
        leadChapter = b;
      } else if (hideInlineDatelines && b.type === 'dateline') {
        // Suppress redundant inline bold datelines — the monumental .pw-scene-banner IS the scene header!
        return;
      } else {
        bodyBlocks.push(b);
      }
    });

    if (leadChapter) {
      rowCounter++;
      const chRow = document.createElement('div');
      chRow.dataset.row = String(rowCounter).padStart(3, '0');
      if (unitedHeadings) {
        const chNum = String(sc.chapter || 1).padStart(2, '0');
        const cleanEn = leadChapter.en.replace(/^Chapter\s+\d+\s*:\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim();
        const cleanZh = leadChapter.zh.replace(/^第[一二三四五六七八九十\d]+章[：:]\s*/, '').replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim();
        chRow.className = 'pw-united-chapter';
        chRow.innerHTML = `
          <span class="uc-en">${renderInline(cleanEn, 'en')}</span>
          <span class="uc-core" aria-label="Chapter ${chNum}">${chNum}</span>
          <span class="uc-zh">${renderInline(cleanZh, 'zh')}</span>
        `;
      } else {
        chRow.className = 'pw-row pw-chapter';
        chRow.innerHTML = `
          <div class="pw-cell pw-en"><h2 class="pw-chapter-title">${renderInline(leadChapter.en, 'en')}</h2></div>
          <div class="pw-cell pw-zh"><h2 class="pw-chapter-title">${renderInline(leadChapter.zh, 'zh')}</h2></div>
        `;
      }
      sec.appendChild(chRow);
    }

    if (showSceneHeaders) {
      const hdr = document.createElement('div');
      hdr.className = 'pw-scene-banner';
      hdr.dataset.sceneIndex = String(sIdx);
      const utcParts = String(sc.utc || '').split('·');
      let utcHtml;
      if (utcParts.length === 2) {
        const timePart = utcParts[0].trim();
        const datePart = utcParts[1].trim();
        const tSub = timePart.split('/');
        const timeHtml = tSub.length === 2
          ? `<span class="stamp-time has-pair"><span class="stamp-l">${escHtml(tSub[0].trim())}</span><span class="stamp-dot">·</span><span class="stamp-r">${escHtml(tSub[1].trim())}</span></span>`
          : `<span class="stamp-time">${escHtml(timePart)}</span>`;
        utcHtml = `${timeHtml}<span class="stamp-date">${escHtml(datePart)}</span>`;
      } else {
        utcHtml = escHtml(sc.utc || '');
      }
      hdr.innerHTML = `
        <div class="sb-inner">
          <span class="sb-left">${escHtml(sc.left_loc)}</span>
          <span class="sb-mid">${utcHtml}</span>
          <span class="sb-right">${escHtml(sc.right_loc)}</span>
        </div>
      `;
      sec.appendChild(hdr);
    }

    if (sc.show_flag) {
      const flagWrap = document.createElement('div');
      flagWrap.className = 'pw-flag-emblem';
      flagWrap.innerHTML = `
        <img src="pacific_standard_flag.svg" alt="The Pacific Standard (太平洋旗)" />
        <span class="flag-caption">
          <span class="fc-en">${renderInline('`The Pacific Standard` [太平洋旗 · 中美联会官方旗帜]', 'zh')}</span>
          <span class="fc-zh">${renderInline("太平洋旗 [Tàipíngyáng Qí: The Pacific Standard — JointCon's official banner]", 'en')}</span>
        </span>
      `;
      sec.appendChild(flagWrap);
    }

    bodyBlocks.forEach((b) => {
      // Avoid duplicating the UTC banner when the scene header already renders left_loc | utc | right_loc
      if (b.type === 'dateline' && showSceneHeaders) return;
      rowCounter++;
      const row = document.createElement('div');
      row.className = `pw-row pw-${b.type}`;
      row.dataset.row = String(rowCounter).padStart(3, '0');

      const numCol = showRowNumbers
        ? `<div class="pw-spine"><span>${String(rowCounter).padStart(3, '0')}</span></div>`
        : '';

      if (b.type === 'code') {
        const enTrim = b.en.trim();
        const isCommit = enTrim.startsWith('commit ');
        const isReadme = enTrim.startsWith('The document inside /treaty');
        const isHwKey = enTrim.startsWith('> HWKEY_');
        const isForensic = enTrim.startsWith('JOINT TELEMETRY FORENSIC ABSTRACT');
        const isSiberia = enTrim.startsWith('ZERO-KELVIN // NODE_SIBERIA_01');
        const isBio = enTrim.startsWith('BIO-TELEMETRY');
        if (isCommit || isReadme || isHwKey || isForensic || isSiberia || isBio) {
          const tag = isCommit
            ? 'JointConArchive · 初始提交'
            : isReadme
              ? 'README.md · 档案说明'
              : isHwKey
                ? 'P2P RELAY · 点对点中继'
                : isForensic
                  ? 'FORENSIC ABSTRACT · 联合取证摘要'
                  : isSiberia
                    ? 'NODE_SIBERIA_01 · 西伯利亚节点'
                    : 'JOINT DIRECTORATE · 联合科研与约束总署';
          row.className = 'pw-shared-code-wrap';
          row.innerHTML = `
            <div class="pw-shared-code pw-meridian-box${isBio ? ' is-unlocked' : ''}" data-active-lang="en">
              <div class="pw-shared-code-head">
                <span>${tag}</span>
                <button type="button" class="pw-mb-lang" aria-label="Switch box language">
                  <span class="mbl-en">EN</span><span class="mbl-sep">·</span><span class="mbl-zh">中文</span>
                </button>
              </div>
              <div class="pw-mb-body">
                <pre class="mb-en">${escHtml(b.en)}</pre>
                <pre class="mb-zh">${escHtml(b.zh)}</pre>
              </div>
            </div>
          `;
        } else {
          const isNoStream = /No\.\s+No\.\s+No\./.test(b.en) && /不。不。不。/.test(b.zh);
          if (isNoStream) {
            row.innerHTML = `
              <div class="pw-cell pw-en"><pre class="pw-code pw-no-stream" data-lang="en">${renderCodeGlosses(b.en, 'en')}</pre></div>
              ${numCol}
              <div class="pw-cell pw-zh"><pre class="pw-code pw-no-stream" data-lang="zh">${renderCodeGlosses(b.zh, 'zh')}</pre></div>
            `;
          } else {
            row.innerHTML = `
              <div class="pw-cell pw-en"><pre class="pw-code">${renderCodeGlosses(b.en, 'en')}</pre></div>
              ${numCol}
              <div class="pw-cell pw-zh"><pre class="pw-code">${renderCodeGlosses(b.zh, 'zh')}</pre></div>
            `;
          }
        }
      } else if (b.type === 'chapter' && unitedHeadings) {
        // Strip redundant "Chapter N:" / "第N章：" and parenthetical translations so EN & ZH meet symmetrically as pure equals!
        const chNum = String(sc.chapter || 1).padStart(2, '0');
        const cleanEn = b.en.replace(/^Chapter\s+\d+\s*:\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim();
        const cleanZh = b.zh.replace(/^第[一二三四五六七八九十\d]+章[：:]\s*/, '').replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim();
        row.className = 'pw-united-chapter';
        row.innerHTML = `
          <span class="uc-en">${renderInline(cleanEn, 'en')}</span>
          <span class="uc-core" aria-label="Chapter ${chNum}">${chNum}</span>
          <span class="uc-zh">${renderInline(cleanZh, 'zh')}</span>
        `;
      } else if (b.type === 'chapter') {
        row.innerHTML = `
          <div class="pw-cell pw-en"><h2 class="pw-chapter-title">${renderInline(b.en, 'en')}</h2></div>
          ${numCol}
          <div class="pw-cell pw-zh"><h2 class="pw-chapter-title">${renderInline(b.zh, 'zh')}</h2></div>
        `;
      } else if (b.type === 'dateline' && unitedHeadings) {
        // Unite dateline symmetrically around the central UTC stamp on the 180th Meridian
        const stripLeadTime = (t) => t
          .replace(/^.*?(?:--|—)\s*/, '')
          .trim();
        const dlEn = stripLeadTime(b.en);
        const dlZh = stripLeadTime(b.zh);
        row.className = 'pw-united-dateline';
        const udParts = String(sc.utc || '').split('·');
        const udHtml = udParts.length === 2
          ? `<span class="stamp-l">${escHtml(udParts[0].trim())}</span><span class="stamp-dot">·</span><span class="stamp-r">${escHtml(udParts[1].trim())}</span>`
          : escHtml(sc.utc || '');
        row.innerHTML = `
          <span class="ud-en">${renderInline(dlEn, 'en')}</span>
          <span class="ud-core">${udHtml}</span>
          <span class="ud-zh">${renderInline(dlZh, 'zh')}</span>
        `;
      } else if (b.type === 'dateline') {
        row.innerHTML = `
          <div class="pw-cell pw-en"><div class="pw-dateline">${renderInline(b.en, 'en')}</div></div>
          ${numCol}
          <div class="pw-cell pw-zh"><div class="pw-dateline">${renderInline(b.zh, 'zh')}</div></div>
        `;
      } else if (b.type === 'terminal') {
        row.innerHTML = `
          <div class="pw-cell pw-en"><div class="pw-terminal">${renderInline(b.en, 'en')}</div></div>
          ${numCol}
          <div class="pw-cell pw-zh"><div class="pw-terminal">${renderInline(b.zh, 'zh')}</div></div>
        `;
      } else {
        row.innerHTML = `
          <div class="pw-cell pw-en"><p>${renderInline(b.en, 'en')}</p></div>
          ${numCol}
          <div class="pw-cell pw-zh"><p>${renderInline(b.zh, 'zh')}</p></div>
        `;
      }
      sec.appendChild(row);
    });

    frag.appendChild(sec);
  });
  container.appendChild(frag);

  // Single shared fixed-position tooltip portal (#pwGlossPop) — replaces 423 nested tooltip subtrees!
  let glossPop = document.getElementById('pwGlossPop');
  if (!glossPop) {
    glossPop = document.createElement('div');
    glossPop.id = 'pwGlossPop';
    glossPop.setAttribute('role', 'tooltip');
    glossPop.innerHTML = '<span class="gloss-tr"></span><span class="gloss-def"></span>';
    document.body.appendChild(glossPop);
  }
  const glossPopTr = glossPop.querySelector('.gloss-tr');
  const glossPopDef = glossPop.querySelector('.gloss-def');
  let activePopTerm = null;
  let closePopTimer = null;

  function cancelClosePop() {
    if (closePopTimer) {
      clearTimeout(closePopTimer);
      closePopTimer = null;
    }
  }

  function closeGlossPop() {
    cancelClosePop();
    activePopTerm = null;
    glossPop.classList.remove('open');
  }

  function scheduleClosePop(delay = 160) {
    cancelClosePop();
    closePopTimer = setTimeout(() => {
      closePopTimer = null;
      activePopTerm = null;
      glossPop.classList.remove('open');
    }, delay);
  }

  function pickTermRect(term, evt) {
    const rects = Array.from(term.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    if (rects.length <= 1) return rects[0] || term.getBoundingClientRect();
    if (!evt || typeof evt.clientX !== 'number') return rects[0];
    const x = evt.clientX;
    const y = evt.clientY;
    let best = rects[0];
    let bestDist = Infinity;
    for (const r of rects) {
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  }

  function showGlossPop(term, evt) {
    const entry = glossStore[Number(term.dataset.glossId)];
    if (!entry) return;
    cancelClosePop();
    if (activePopTerm !== term) {
      glossPopTr.innerHTML = entry.tr;
      if (entry.def) {
        glossPopDef.innerHTML = entry.def;
        glossPopDef.style.display = 'block';
      } else {
        glossPopDef.textContent = '';
        glossPopDef.style.display = 'none';
      }
      activePopTerm = term;
    }

    const tr = pickTermRect(term, evt);
    const popW = glossPop.offsetWidth || 240;
    const popH = glossPop.offsetHeight || 64;
    const margin = 14;
    const centerX = tr.left + tr.width / 2;
    const left = Math.max(margin, Math.min(window.innerWidth - popW - margin, centerX - popW / 2));
    const arrowX = Math.max(12, Math.min(popW - 12, centerX - left));
    const flipBelow = tr.top - popH - 12 < 58;
    const top = flipBelow ? tr.bottom + 10 : tr.top - popH - 10;

    glossPop.style.left = `${Math.round(left)}px`;
    glossPop.style.top = `${Math.round(top)}px`;
    glossPop.style.setProperty('--arrow-x', `${Math.round(arrowX)}px`);
    glossPop.classList.toggle('flip-below', flipBelow);
    glossPop.classList.add('open');
  }

  container.addEventListener('pointerover', (e) => {
    const term = e.target.closest('.gloss-term');
    if (term) showGlossPop(term, e);
  });
  container.addEventListener('pointerout', (e) => {
    if (!activePopTerm) return;
    const rel = e.relatedTarget;
    if (rel && (activePopTerm.contains(rel) || glossPop.contains(rel))) return;
    scheduleClosePop(170);
  });
  glossPop.addEventListener('pointerenter', cancelClosePop);
  glossPop.addEventListener('pointerleave', (e) => {
    const rel = e.relatedTarget;
    if (rel && activePopTerm && activePopTerm.contains(rel)) return;
    scheduleClosePop(140);
  });

  // Meridian mouse-side crossfade for unified bilingual boxes (left half = EN, right half = 中文, plus latched click toggle)
  const meridianBoxes = Array.from(container.querySelectorAll('.pw-meridian-box'));
  if (meridianBoxes.length) {
    let curMeridianLang = document.body.classList.contains('mob-zh') ? 'zh' : 'en';
    let latchTarget = null;        // Target side that must be visited before auto-switching resumes
    let latchNeedsOpposite = false; // If click happened while already on target side, require visiting opposite side first
    const setMeridianLang = (lang) => {
      if (lang === curMeridianLang) return;
      curMeridianLang = lang;
      meridianBoxes.forEach((box) => { box.dataset.activeLang = lang; });
    };
    meridianBoxes.forEach((box) => {
      box.dataset.activeLang = curMeridianLang;
      const btn = box.querySelector('.pw-mb-lang');
      if (btn) {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = curMeridianLang === 'en' ? 'zh' : 'en';
          const clickSide = e.clientX < window.innerWidth / 2 ? 'en' : 'zh';
          latchTarget = next;
          latchNeedsOpposite = (clickSide === next);
          setMeridianLang(next);
        });
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || window.innerWidth <= 680) return;
      const mid = window.innerWidth / 2;
      let side = null;
      if (e.clientX < mid - 12) side = 'en';
      else if (e.clientX > mid + 12) side = 'zh';
      if (!side) return;
      if (latchTarget) {
        if (latchNeedsOpposite) {
          if (side !== latchTarget) latchNeedsOpposite = false;
        } else if (side === latchTarget) {
          latchTarget = null;
        }
        return;
      }
      setMeridianLang(side);
    }, { passive: true });
    // On mobile (<= 680px), strictly follow body.mob-zh (the user's active mobile language)
    const syncMobMeridian = () => {
      if (window.innerWidth <= 680) {
        latchTarget = null;
        latchNeedsOpposite = false;
        setMeridianLang(document.body.classList.contains('mob-zh') ? 'zh' : 'en');
      }
    };
    const mobLangBtn = document.getElementById('langToggleBtn');
    if (mobLangBtn) {
      mobLangBtn.addEventListener('click', () => requestAnimationFrame(syncMobMeridian));
    }
    window.addEventListener('resize', syncMobMeridian, { passive: true });
    syncMobMeridian();
  }

  // Infinite bottomless Zero-Kelvin "No." / "不。" scroll container (chunked divs + rAF for 120fps)
  const noStreams = container.querySelectorAll('.pw-no-stream');
  if (noStreams.length) {
    const chunkEn = Array(40).fill('No. '.repeat(12).trim()).join('\n');
    const chunkZh = Array(40).fill('不。'.repeat(12)).join('\n');

    let initialized = false;
    const initNoStreams = () => {
      if (initialized) return;
      let maxH = 0;
      noStreams.forEach((el) => {
        el.style.height = 'auto';
        const h = el.scrollHeight;
        if (h > maxH) maxH = h;
      });
      if (maxH <= 0) return;
      initialized = true;
      const capH = Math.min(maxH + 6, Math.floor(window.innerHeight * 0.84));
      noStreams.forEach((el) => {
        el.style.height = `${capH}px`;
        const chunkText = el.dataset.lang === 'zh' ? chunkZh : chunkEn;
        const appendChunk = () => {
          const div = document.createElement('div');
          div.className = 'pw-no-chunk';
          div.textContent = chunkText;
          el.appendChild(div);
        };
        appendChunk();
        appendChunk();
        let pending = false;
        el.addEventListener('scroll', () => {
          if (pending) return;
          pending = true;
          requestAnimationFrame(() => {
            pending = false;
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 400) {
              appendChunk();
            }
          });
        }, { passive: true });

        // Toggle native scrollability only when the entire box sits cleanly in view (preserves 120fps trackpad inertia)
        const syncScrollable = () => {
          const r = el.getBoundingClientRect();
          const fullyInView = r.top >= 46 && r.bottom <= window.innerHeight + 2;
          el.classList.toggle('is-scrollable', fullyInView || el.scrollTop > 0);
        };
        window.addEventListener('scroll', syncScrollable, { passive: true });
        window.addEventListener('resize', syncScrollable, { passive: true });
        syncScrollable();
      });
    };

    const noObs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        initNoStreams();
        if (initialized) noObs.disconnect();
      }
    }, { rootMargin: '500px 0px' });
    noStreams.forEach((el) => noObs.observe(el));
    requestAnimationFrame(initNoStreams);
  }
  container.addEventListener('focusin', (e) => {
    const term = e.target.closest('.gloss-term');
    if (term) showGlossPop(term);
  });
  container.addEventListener('focusout', (e) => {
    const rel = e.relatedTarget;
    if (rel && glossPop.contains(rel)) return;
    scheduleClosePop(140);
  });

  // Delegate click & keyboard activation for all highlighted bilingual gloss terms
  container.addEventListener('click', (e) => {
    if (window.getSelection && window.getSelection().toString().length > 0) return;
    const term = e.target.closest('.gloss-term');
    if (term) {
      e.stopPropagation();
      playGlossTerm(term);
    }
  });
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const term = e.target.closest('.gloss-term');
      if (term) {
        e.preventDefault();
        playGlossTerm(term);
      }
    }
  });

  /* ---- 7. Auto-Build Mirrored Chapter Selector from alignment.yaml ---- */
  const chapterStrip = document.querySelector('.chapter-strip');
  if (chapterStrip && chapterStrip.dataset.autoChapters === 'true') {
    const seenCh = new Map();
    scenes.forEach((sc) => {
      if (!seenCh.has(sc.chapter)) {
        const cleanEn = (sc.chapter_en || '').replace(/^Chapter\s+\d+\s*:\s*/i, '').trim();
        const cleanZh = (sc.chapter_zh || '').replace(/^第[一二三四五六七八九十\d]+章[：:]\s*/, '').trim();
        seenCh.set(sc.chapter, { num: sc.chapter, en: cleanEn, zh: cleanZh });
      }
    });
    chapterStrip.innerHTML = Array.from(seenCh.values()).map((c, idx) =>
      `<button data-jump-chapter="${c.num}" class="${idx === 0 ? 'active' : ''}">` +
      `<span class="ch-en">${escHtml(c.en)}</span>` +
      `<span class="ch-num">${String(c.num).padStart(2, '0')}</span>` +
      `<span class="ch-zh">${escHtml(c.zh)}</span></button>`
    ).join('');
  }

  /* ---- 8. Batched Scroll-Driven Scene Sync + Header Shrink & Dock (Zero Layout Thrashing!) ---- */
  let activeScene = null;
  let dockedScene = null;
  let topBarDockedState = false;
  const topBar = document.querySelector('.top-bar');
  const hudLeft = document.getElementById('hudLeftLoc');
  const hudRight = document.getElementById('hudRightLoc');
  const hudUtc = document.getElementById('hudUtc');
  const hudAudioLabel = document.getElementById('hudAudioLabel');
  const hudChapter = document.getElementById('hudChapter');

  // Cache static DOM queries once after mount
  const sceneEls = Array.from(container.querySelectorAll('.pw-scene'));
  const jumpBtns = Array.from(document.querySelectorAll('[data-jump-chapter]'));
  const banners = Array.from(container.querySelectorAll('.pw-scene-banner')).map((el) => ({
    el,
    inner: el.firstElementChild,
    sceneIndex: Number(el.dataset.sceneIndex),
    state: 'below', // 'above' | 'morph' | 'below'
  }));

  function setHudText(sc) {
    if (!sc) return;
    if (hudLeft) hudLeft.textContent = sc.left_loc;
    if (hudRight) hudRight.textContent = sc.right_loc;
    if (hudUtc) {
      const parts = String(sc.utc || '').split('·');
      if (parts.length === 2) {
        const timePart = parts[0].trim();
        const datePart = parts[1].trim();
        const tSub = timePart.split('/');
        const timeHtml = tSub.length === 2
          ? `<span class="stamp-time has-pair"><span class="stamp-l">${escHtml(tSub[0].trim())}</span><span class="stamp-dot">·</span><span class="stamp-r">${escHtml(tSub[1].trim())}</span></span>`
          : `<span class="stamp-time">${escHtml(timePart)}</span>`;
        hudUtc.innerHTML = `${timeHtml}<span class="stamp-date">${escHtml(datePart)}</span>`;
      } else {
        hudUtc.textContent = sc.utc || '';
      }
    }
    if (hudAudioLabel) hudAudioLabel.textContent = sc.audio_label;
    if (hudChapter) hudChapter.textContent = `${sc.chapter_en} · ${sc.chapter_zh}`;
  }

  function activateScene(sc, idx) {
    if (!sc || activeScene === sc) return;
    activeScene = sc;
    const sIdx = typeof idx === 'number' ? idx : scenes.indexOf(sc);
    activeSceneEl = sceneEls[sIdx] || null;
    backdrop.setScene(sc);
    ambiance.switchTo(sc.audio);
    if (!dockSceneHeaders) setHudText(sc);

    // Preload adjacent scenes gently in the background
    if (sIdx >= 0) {
      preloadSceneImages(scenes[sIdx + 1]);
      preloadSceneImages(scenes[sIdx - 1]);
    }

    // Highlight active chapter jump buttons (cached array, zero querySelectorAll)
    for (let i = 0; i < jumpBtns.length; i++) {
      const btn = jumpBtns[i];
      btn.classList.toggle('active', Number(btn.dataset.jumpChapter) === sc.chapter);
    }
    onSceneChange(sc);
  }

  function syncViewportFrame() {
    const vh = window.innerHeight;
    const targetY = vh * 0.35;

    // PHASE 1: READS ONLY (zero style writes interleaved with getBoundingClientRect!)
    let matchedSceneIdx = -1;
    let fallbackIdx = -1;
    let fallbackDist = Infinity;
    for (let i = 0; i < sceneEls.length; i++) {
      const r = sceneEls[i].getBoundingClientRect();
      if (r.top <= targetY && r.bottom >= targetY) {
        matchedSceneIdx = i;
        break;
      }
      if (r.bottom > 60 && r.top < vh * 0.78) {
        const d = Math.abs(r.top - targetY);
        if (d < fallbackDist) {
          fallbackDist = d;
          fallbackIdx = i;
        }
      }
    }

    const dockY = 48;
    const morphSpan = 210;
    let latestDocked = null;
    const bannerOps = [];

    if (dockSceneHeaders && banners.length > 0) {
      for (let i = 0; i < banners.length; i++) {
        const b = banners[i];
        if (!b.inner) continue;
        const r = b.el.getBoundingClientRect();
        const midY = r.top + r.height * 0.5;
        if (midY <= dockY) {
          latestDocked = scenes[b.sceneIndex];
          if (b.state !== 'above') bannerOps.push({ b, next: 'above' });
        } else if (midY < dockY + morphSpan) {
          const raw = 1 - (midY - dockY) / morphSpan;
          const p = Math.max(0, Math.min(1, raw));
          bannerOps.push({ b, next: 'morph', p });
        } else if (b.state !== 'below') {
          bannerOps.push({ b, next: 'below' });
        }
      }
    }

    // PHASE 2: WRITES ONLY (only touch banners whose state or morph progress actually changed!)
    const nextIdx = matchedSceneIdx >= 0 ? matchedSceneIdx : fallbackIdx;
    if (nextIdx >= 0) activateScene(scenes[nextIdx], nextIdx);

    for (let i = 0; i < bannerOps.length; i++) {
      const op = bannerOps[i];
      const { b, next } = op;
      if (next === 'above') {
        b.inner.style.transform = 'scale(0.58)';
        b.inner.style.opacity = '0';
        b.state = 'above';
      } else if (next === 'below') {
        b.inner.style.transform = '';
        b.inner.style.opacity = '';
        b.state = 'below';
      } else {
        const p = op.p;
        const ease = p * p * (3 - 2 * p);
        const scale = 1 - ease * 0.42;
        const liftY = -ease * 10;
        const opacity = p > 0.76 ? Math.max(0, 1 - (p - 0.76) / 0.24) : 1;
        b.inner.style.transform = `translate3d(0,${liftY.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;
        b.inner.style.opacity = opacity.toFixed(3);
        b.state = 'morph';
      }
    }

    if (dockSceneHeaders && topBar) {
      if (latestDocked) {
        if (dockedScene !== latestDocked) {
          dockedScene = latestDocked;
          setHudText(latestDocked);
          topBar.classList.remove('hud-pulse');
          requestAnimationFrame(() => topBar.classList.add('hud-pulse'));
        }
        if (!topBarDockedState) {
          topBarDockedState = true;
          topBar.classList.add('has-docked');
        }
      } else if (topBarDockedState) {
        dockedScene = null;
        topBarDockedState = false;
        topBar.classList.remove('has-docked');
      }
    }
  }

  // Restore scroll position after async Markdown+YAML DOM mount, then sync scene backdrop, docking & audio
  const restored = restoreScrollPosition();
  if (restored) {
    syncViewportFrame();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        restoreScrollPosition();
        syncViewportFrame();
      });
    }
  } else {
    activateScene(scenes[0], 0);
    syncViewportFrame();
  }

  // Single unified rAF-throttled scroll listener + debounced scroll-anchor persistence
  let scrollTick = false;
  window.addEventListener('scroll', () => {
    if (activePopTerm) {
      const sel = window.getSelection ? window.getSelection() : null;
      if (!sel || !sel.toString() || !glossPop.contains(sel.anchorNode)) {
        closeGlossPop();
      }
    }
    scheduleSaveScroll();
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(() => {
      scrollTick = false;
      syncViewportFrame();
    });
  }, { passive: true });
  window.addEventListener('pagehide', saveScrollPosition);
  window.addEventListener('beforeunload', saveScrollPosition);

  /* ---- 8. Wire Audio Toggle (ON by default), Chapter Jumpers, and Version Switcher ---- */
  const audioBtn = document.getElementById('pwAudioBtn');
  if (audioBtn) {
    const syncBtn = (on) => {
      audioBtn.classList.toggle('on', on);
      audioBtn.textContent = on ? 'AMBIANCE ON' : 'AMBIANCE';
    };
    syncBtn(ambiance.isEnabled());
    audioBtn.addEventListener('click', () => {
      syncBtn(ambiance.toggle());
    });
  }

  // Chapter navigation jumps to first scene of that chapter
  document.querySelectorAll('[data-jump-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = Number(btn.dataset.jumpChapter);
      const target = scenes.find((s) => s.chapter === ch);
      if (target) {
        document.getElementById(target.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // Inject compact 7-version switcher bar if placeholder exists
  const swEl = document.getElementById('versionSwitcher');
  if (swEl) {
    const versions = [
      ['v1', '01 Seam'],
      ['v2', '02 Shutter'],
      ['v3', '03 SCIF'],
      ['v4', '04 Aperture'],
      ['v5', '05 Lens'],
      ['v6', '06 Lightwell'],
      ['v7', '07 Signal'],
    ];
    swEl.innerHTML = `<a href="index.html" class="sw-all" title="Compare all 7 designs">ALL 7</a>` +
      versions.map(([id, lbl]) =>
        `<a href="${id}.html" class="${id === versionId ? 'active' : ''}">${lbl}</a>`
      ).join('');
  }

  return { meta, scenes, ambiance, activateScene };
};
