/* claude-read-aloud: the sky.
 *
 * A quiet night sky behind the Claude Code chat, in dark themes only. It
 * says how full the chat is (more stars, then the Milky Way, then a warm and
 * a red tint) and whose turn it is (a soft floor light), and it marks a few
 * moments (a shooting star when a reply is done and the status strip is not on
 * screen, three meteors and an aurora when the whole task list is done). Each
 * moment waits 1.6 s after its event, so the strip's own cue plays first: one
 * cue at a time. See docs/DESIGN.md, "Part 4: the sky".
 *
 * Rules it keeps:
 * - Add, never replace. Two layers of our own, both `pointer-events: none`:
 *   the sky (`mix-blend-mode: screen`, it only lightens) and under it the deep
 *   (`difference` with a near-black colour: grey turns navy, text stays).
 *   It only READS the panel: positions, theme classes, the textbox's input
 *   events (passive listeners).
 * - Fail quiet and stock: any error removes the layer and stops everything.
 * - Still while it reads aloud: while one of the read-aloud buttons shows
 *   data-state="playing" (buttons.js keeps it), the picture is held.
 * - Behind the box: the sky fills the panel at one size, with a hole where the
 *   message box is. A box that grows covers more of it and moves nothing.
 * - Calm: the stars flow slowly to the left, clearly faster while Claude works; the sky
 *   comes to rest while Claude waits for him, he types, or a reply is read. Only
 *   `transform` and `opacity` animate (plus the stroke of a finished helper's
 *   constellation); nothing flashes.
 *
 * Meteor motion follows the idea of Magic UI's "Meteors" component
 * (MIT, https://magicui.design): rotate(215deg) translateX(-500px).
 */
(function () {
  'use strict';
  if (window.__craSky) return;              // one sky per page, even if injected twice
  window.__craSky = 1;

  var SERVER = '__SERVER__';
  var LAYER_ID = 'cra-sky';
  var SEED = 0xC1A0DE;
  var STAR_TOTAL = 320;
  var STALE_MS = 10000;                     // an event older than this is history, not a moment
  var MAX_HELPERS = 6;

  // ------------------------------------------------------------- plumbing

  var dead = false;
  var timers = {};                          // timeout id -> scope name
  var offs = [];                            // functions that remove our listeners
  var watchers = [];                        // observers to disconnect

  function run(fn) {
    if (dead) return;
    try { fn(); } catch (err) { die(err); }
  }

  function later(fn, ms, scope) {
    var id = setTimeout(function () { delete timers[id]; run(fn); }, ms);
    timers[id] = scope || 'core';
    return id;
  }

  function cancel(id) {
    if (id != null && timers[id]) { clearTimeout(id); delete timers[id]; }
    return null;
  }

  function cancelScope(scope) {
    for (var k in timers) {
      if (timers[k] === scope) { clearTimeout(Number(k)); delete timers[k]; }
    }
  }

  function listen(target, type, fn, opts) {
    if (!target || !target.addEventListener) return;
    var g = function (e) { run(function () { fn(e); }); };
    target.addEventListener(type, g, opts);
    offs.push(function () { target.removeEventListener(type, g, opts); });
  }

  // On any error: take the layer away, stop polling, leave the panel stock.
  function die(err) {
    if (dead) return;
    dead = true;
    for (var k in timers) clearTimeout(Number(k));
    timers = {};
    if (abortCtl) { try { abortCtl.abort(); } catch (e) {} abortCtl = null; }
    for (var i = 0; i < offs.length; i++) { try { offs[i](); } catch (e) {} }
    offs = [];
    for (var j = 0; j < watchers.length; j++) { try { watchers[j].disconnect(); } catch (e) {} }
    watchers = [];
    try { var el = document.getElementById(LAYER_ID); if (el) el.remove(); } catch (e) {}
    try { dropFades(); } catch (e) {}
    try { if (deep) deep.remove(); } catch (e) {}
    root = deep = null;
    parts = {};
    try { if (window.console && console.debug) console.debug('[claude-read-aloud] sky switched itself off:', err && err.message); } catch (e) {}
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function num(v, dflt) { return typeof v === 'number' && isFinite(v) ? v : dflt; }
  function toggle(el, cls, on) { if (el.classList.contains(cls) !== !!on) el.classList.toggle(cls, !!on); }
  function setStyle(el, prop, value) { if (el.style[prop] !== value) el.style[prop] = value; }
  function now() { return Date.now(); }

  // mulberry32: a tiny seeded random number generator (public domain).
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function hash(str) {
    var h = 2166136261;
    str = String(str);
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // ------------------------------------------------------------- the stars

  // 320 stars, made once from a fixed seed: the same sky every time. Three
  // sizes, like real magnitudes: many small, some medium, a few bright ones
  // with a soft halo. Colour temperature is subtle: white, blue-white, amber.
  var STARS = (function () {
    var r = mulberry32(SEED), out = [];
    for (var i = 0; i < STAR_TOTAL; i++) {
      var x = r(), y = r(), k = r(), b = r(), c = r();
      var size = k < 0.70 ? 0 : k < 0.94 ? 1 : 2;
      out.push({
        x: x, y: y, size: size,
        // A drifting dot sits between pixels and blurs, so none is under 1.6 px.
        d: size === 0 ? 1.6 + b * 0.3 : size === 1 ? 2.1 + b * 0.25 : 2.6 + b * 0.8,
        b: size === 0 ? 0.6 + b * 0.35 : size === 1 ? 0.9 + b * 0.1 : 1,
        c: c < 0.52 ? '#F1F4FF' : c < 0.82 ? '#BFD2FF' : c < 0.94 ? '#FFE9CF' : '#FFD0A6'
      });
    }
    return out;
  })();

  function starCount(pct) { return 14 + Math.round(pct * 2.6); }

  // Faint far stars between the counted ones. Their number follows the fill
  // and the panel's area, so a wide panel is not empty. Fixed order: a fuller
  // chat only adds.
  var FAR_TOTAL = 900;
  var FAR = (function () {
    var r = mulberry32(SEED + 2), out = [];
    for (var i = 0; i < FAR_TOTAL; i++) out.push({ x: r(), y: r(), k: Math.floor(r() * r() * 4) });
    return out;
  })();
  function farCount(n, w, h) {
    var fill = clamp((n - 14) / 260, 0, 1);
    return Math.min(FAR_TOTAL, Math.round(w * h / 2100 * (0.28 + 0.72 * fill)));
  }

  // The Milky Way: a soft band rising to the right, steeper in a tall panel.
  // Its dust stars lie along the same line.
  var BAND = { cx: 0.52, cy: 0.40 };
  function bandAngle(w, h) { return -clamp(Math.atan2(h, w) * 0.85, 0.36, 1.0); }
  function bandWidth(w, h) { return 0.10 * Math.sqrt(w * h); }
  var DUST = (function () {
    var r = mulberry32(SEED + 1), out = [];
    for (var i = 0; i < 620; i++) {
      // Box-Muller: most dust near the middle of the band, a little outside it.
      var u = Math.max(1e-6, r()), v = r();
      var g = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      out.push({ t: r() * 2 - 1, p: g, k: Math.floor(r() * r() * 4) });
    }
    return out;
  })();

  function dustCount(pct) { return pct < 65 ? 0 : Math.round(DUST.length * (0.25 + 0.75 * clamp((pct - 65) / 35, 0, 1))); }

  // Many tiny dots as four paths, one per brightness: small and cheap to draw.
  var TINY = [[1.2, 0.38], [1.2, 0.55], [1.3, 0.75], [1.43, 0.99]];
  function tinyPaths(buckets, color) {
    return buckets.map(function (b, k) {
      return b.length ? '<path d="' + b.join('') + '" fill="none" stroke="' + color + '" stroke-linecap="round" stroke-width="' +
        TINY[k][0] + '" stroke-opacity="' + TINY[k][1] + '"/>' : '';
    }).join('');
  }

  // Three pictures, `EDGE` px larger than the panel on every side: the far stars,
  // the near stars, and the band's dust, which stays with the band.
  var EDGE = 48;
  function svgHead(w, h) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">';
  }
  function svgUrl(out) {
    // Brackets too: encodeURIComponent leaves them, and the halos use url(#...).
    return 'url("data:image/svg+xml,' + encodeURIComponent(out.join('')).replace(/\(/g, '%28').replace(/\)/g, '%29') + '")';
  }
  function farSvg(n, w, h) {
    var far = [[], [], [], []], i;
    var out = [svgHead(w, h), '<g id="f">'];
    for (i = 0; i < farCount(n, w, h); i++) {
      var f = FAR[i];
      far[f.k].push('M' + (f.x * w).toFixed(1) + ' ' + (f.y * h).toFixed(1) + 'h0');
    }
    out.push(tinyPaths(far, '#CBD8FF'), '</g></svg>');
    return svgUrl(out);
  }

  function dustSvg(dust, w, h) {
    var fine = [[], [], [], []], out = [svgHead(w, h), '<g id="d">'];
    var a = bandAngle(w, h), ca = Math.cos(a), sa = Math.sin(a);
    var cx = BAND.cx * w, cy = BAND.cy * h, half = 0.62 * Math.sqrt(w * w + h * h), sig = bandWidth(w, h) * 0.8;
    for (var j = 0; j < dust && j < DUST.length; j++) {
      var d = DUST[j], t = d.t * half, p = d.p * sig;
      var x = cx + t * ca - p * sa, y = cy + t * sa + p * ca;
      if (x < 0 || y < 0 || x > w || y > h) continue;
      fine[d.k].push('M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'h0');
    }
    out.push(tinyPaths(fine, '#E3E4FF'), '</g></svg>');
    return svgUrl(out);
  }

  function starSvg(n, w, h) {
    var halos = [], i;
    var out = [svgHead(w, h), '<defs>',
      '<radialGradient id="hb"><stop offset="0" stop-color="#A9C4FF" stop-opacity=".42"/><stop offset=".3" stop-color="#8FB0FF" stop-opacity=".13"/><stop offset="1" stop-color="#7C9CFF" stop-opacity="0"/></radialGradient>',
      '<radialGradient id="hw"><stop offset="0" stop-color="#FFDDB8" stop-opacity=".40"/><stop offset=".3" stop-color="#FFC998" stop-opacity=".12"/><stop offset="1" stop-color="#FFB87C" stop-opacity="0"/></radialGradient>',
      '</defs><g id="s">'];
    for (i = 0; i < n && i < STAR_TOTAL; i++) {
      var s = STARS[i], sx = (s.x * w).toFixed(1), sy = (s.y * h).toFixed(1);
      out.push('<circle cx="', sx, '" cy="', sy, '" r="', (s.d / 2).toFixed(2),
        '" fill="', s.c, '" fill-opacity="', s.b.toFixed(2), '"/>');
      if (s.size === 2) {
        halos.push('<circle cx="', sx, '" cy="', sy, '" r="', (s.d * 4.2).toFixed(1), '" fill="url(#',
          s.c.slice(0, 3) === '#FF' ? 'hw' : 'hb', ')"/>');
      }
    }
    out.push('</g><g id="h">', halos.join(''), '</g></svg>');
    return svgUrl(out);
  }

  // ------------------------------------------------------------- the clouds

  // Smooth seeded noise, 0..1, five octaves: the shape of the nebula.
  var GRID = (function () {
    var r = mulberry32(SEED + 3), g = [];
    for (var i = 0; i < 4096; i++) g.push(r());
    return g;
  })();
  function noise(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    var a = (yi & 63) * 64, b = (yi + 1 & 63) * 64, c = xi & 63, d = xi + 1 & 63;
    var top = GRID[a + c] + (GRID[a + d] - GRID[a + c]) * u;
    var bot = GRID[b + c] + (GRID[b + d] - GRID[b + c]) * u;
    return top + (bot - top) * v;
  }
  function clouds(x, y) {
    var sum = 0, amp = 0.5;
    for (var o = 0; o < 5; o++) {
      sum += noise(x, y) * amp;
      var nx = x * 1.6 - y * 1.2 + 17.3;   // turn and double: no square edges from the grid
      y = x * 1.2 + y * 1.6 + 9.1; x = nx; amp *= 0.5;
    }
    return sum / 0.96875;
  }
  function ramp(v, lo, hi) { v = clamp((v - lo) / (hi - lo), 0, 1); return v * v * (3 - 2 * v); }

  // Paint the depth with its violet clouds, the blue clouds, and the Milky Way
  // once per panel size, on three tiny canvases (one dot per CELL px, `ROOM` px
  // larger than the panel on every side); the browser stretches them smooth. The
  // two cloud layers drift apart and together, so the nebula changes shape.
  // No filter and no repaint: after this they are plain still pictures.
  var CELL = 5, ROOM = 80;
  function paintClouds(w, h) {
    var cw = Math.max(2, Math.ceil((w + 2 * ROOM) / CELL)), ch = Math.max(2, Math.ceil((h + 2 * ROOM) / CELL));
    var neb = parts.nebula, blu = parts.blue, mil = parts.band;
    neb.width = blu.width = mil.width = cw; neb.height = blu.height = mil.height = ch;
    var nc = null, bc = null, mc = null;
    try { nc = neb.getContext('2d'); bc = blu.getContext('2d'); mc = mil.getContext('2d'); } catch (e) {}
    if (!nc || !bc || !mc) return;                // no canvas: the CSS depth and the stars still show
    var ni = nc.createImageData(cw, ch), bi = bc.createImageData(cw, ch), mi = mc.createImageData(cw, ch);
    var A = ni.data, L = bi.data, B = mi.data;
    var ang = bandAngle(w, h), ca = Math.cos(ang), sa = Math.sin(ang), bw = bandWidth(w, h);
    var dither = mulberry32(SEED + 4), k = 0;
    for (var j = 0; j < ch; j++) {
      for (var i = 0; i < cw; i++, k += 4) {
        var x = (i + 0.5) * CELL - ROOM, y = (j + 0.5) * CELL - ROOM, v = clamp(y / h, 0, 1);
        var wx = clouds(x / 260 + 3, y / 260), wy = clouds(x / 260, y / 260 + 40);
        var a = clouds(x / 330 + wx * 1.6, y / 330 + wy * 1.6);
        var b = clouds(x / 420 + wy * 1.4 + 21, y / 420 + wx * 1.4 + 33);
        var violet = ramp(a, 0.46, 0.80), blue = ramp(b, 0.42, 0.80), teal = ramp(1 - a, 0.52, 0.80) * blue;
        var q = dither() - 0.5;
        A[k] = 1 + 5 * v + 25 * violet + q;
        A[k + 1] = 3 + 7 * v + 8 * violet + q;
        A[k + 2] = 13 + 20 * v + 33 * violet + q;
        A[k + 3] = 255;
        // Light with its strength in the alpha: it lies over the violet, never hides it.
        var lg = 15 * blue + 13 * teal, lb = 34 * blue + 8 * teal;
        if (lb > 0.5) {
          L[k] = 255 * 3 * blue / lb; L[k + 1] = 255 * Math.min(1, lg / lb); L[k + 2] = 255;
          L[k + 3] = lb + q;
        }
        // The band: a wide glow, a bright core, and dark dust lanes cut in it.
        var dx = x - BAND.cx * w, dy = y - BAND.cy * h;
        var t = dx * ca + dy * sa, p = (-dx * sa + dy * ca) / bw + (wx - 0.5) * 1.3;
        var knots = clouds(t / 150 + 7, p * 1.5 + 5), lane = clouds(t / 190 + 50, p * 2.1 + 11);
        var core = Math.exp(-p * p * 1.1), wide = Math.exp(-p * p * 0.28);
        var cut = 1 - 0.80 * ramp(lane, 0.47, 0.66) * Math.exp(-(p - 0.15) * (p - 0.15) * 2.2);
        var m = 0.97 * cut * (wide * 0.22 + core * (0.14 + 0.58 * ramp(knots, 0.30, 0.78)));
        var heat = core * ramp(knots, 0.45, 0.75);
        B[k] = m * (172 + 70 * heat) + q;
        B[k + 1] = m * (176 + 32 * heat) + q;
        B[k + 2] = m * (250 - 12 * heat) + q;
        B[k + 3] = 255;
      }
    }
    nc.putImageData(ni, 0, 0);
    bc.putImageData(bi, 0, 0);
    mc.putImageData(mi, 0, 0);
  }

  // ------------------------------------------------------------- the look

  var GLOWS = {
    warm: '255,232,204',      // his turn: warm white
    think: '183,164,245',     // #B7A4F5
    work: '217,119,87',       // #D97757
    wait: '224,162,58'        // #E0A23A
  };

  function glowCss(name, k) {
    var c = GLOWS[name];
    k = k || 1;
    return '#cra-sky .cra-g-' + name + '{background:radial-gradient(closest-side,rgba(' + c + ',' + (0.34 * k).toFixed(2) +
      '),rgba(' + c + ',' + (0.13 * k).toFixed(2) + ') 48%,rgba(' + c + ',' + (0.04 * k).toFixed(2) + ') 74%,rgba(' + c + ',0))}' +
      '#cra-sky[data-glow="' + name + '"] .cra-g-' + name + '{opacity:1}';
  }

  var CSS_TEXT =
    // The deep: a plain gradient taken AWAY from what is under it (blend mode
    // "difference" with a very dark colour). The grey panel turns near-black
    // navy; light text loses about 6% and stays the same words. Screen alone
    // cannot do this: it only lightens.
    '#cra-deep{position:fixed;left:0;right:0;top:0;bottom:0;pointer-events:none;z-index:2147482999;' +
      'mix-blend-mode:difference;contain:strict;transition:opacity .4s ease;' +
      'background:linear-gradient(0deg,#0f0c02,#130f03)}' +
    '#cra-sky{position:fixed;left:0;right:0;top:0;bottom:0;pointer-events:none;z-index:2147483000;' +
      'mix-blend-mode:screen;contain:strict;overflow:hidden;transition:opacity .4s ease}' +
    '#cra-sky canvas{position:absolute;left:-' + ROOM + 'px;top:-' + ROOM + 'px;width:calc(100% + ' + 2 * ROOM + 'px);' +
      'height:calc(100% + ' + 2 * ROOM + 'px);will-change:transform}' +
    '#cra-sky .cra-front{overflow:hidden}' +       // the part above the message box: moments and the floor light
    '#cra-sky .cra-drift{will-change:transform}' +
    '#cra-sky *{pointer-events:none;box-sizing:border-box}' +
    '#cra-sky .cra-l{position:absolute;left:0;top:0;right:0;bottom:0}' +
    '#cra-sky .cra-mood{transition:opacity .4s ease}' +
    // Stars over the text column are dimmed to 55% so none reads as a dot or
    // an accent inside a word; the side gutters keep their full brightness.
    '#cra-sky .cra-stars,#cra-sky .cra-far{position:absolute;left:-' + EDGE + 'px;top:-' + EDGE + 'px;bottom:-' + EDGE + 'px;' +
      'width:calc(200% + ' + 4 * EDGE + 'px);background-repeat:repeat-x}' +   // the picture twice, side by side: it flows without end
    '#cra-sky .cra-dust{position:absolute;left:-' + EDGE + 'px;top:-' + EDGE + 'px;right:-' + EDGE + 'px;bottom:-' + EDGE + 'px;background-repeat:no-repeat}' +
    '#cra-sky .cra-starbox{' +
      '-webkit-mask-image:linear-gradient(90deg,#000 0,#000 5%,rgba(0,0,0,.55) 9%,rgba(0,0,0,.55) 91%,#000 95%,#000 100%);' +
      'mask-image:linear-gradient(90deg,#000 0,#000 5%,rgba(0,0,0,.55) 9%,rgba(0,0,0,.55) 91%,#000 95%,#000 100%)}' +
    // In a narrow panel the words fill the whole width: dim to 40% there.
    '@media (max-width:700px){#cra-sky .cra-starbox{' +
      '-webkit-mask-image:linear-gradient(90deg,#000 0,rgba(0,0,0,.4) 6%,rgba(0,0,0,.4) 94%,#000 100%);' +
      'mask-image:linear-gradient(90deg,#000 0,rgba(0,0,0,.4) 6%,rgba(0,0,0,.4) 94%,#000 100%)}}' +
    '#cra-sky .cra-in{animation:cra-in 1.2s ease-out 1 both}' +
    '#cra-sky .cra-out{animation:cra-out 1.2s ease-in 1 both}' +
    // A glint: one of the bright stars catches the light, with four fine rays.
    '#cra-sky .cra-glint{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;opacity:0;will-change:transform,opacity;background:' +
      'radial-gradient(circle,rgba(255,255,255,.95) 0,rgba(214,228,255,.40) 2px,rgba(150,184,255,.12) 7px,rgba(150,184,255,0) 15px),' +
      'radial-gradient(ellipse 22px .8px,rgba(236,243,255,.85),rgba(190,212,255,0)),' +
      'radial-gradient(ellipse .8px 22px,rgba(236,243,255,.85),rgba(190,212,255,0))}' +
    '@keyframes cra-in{from{opacity:0}to{opacity:1}}' +
    '@keyframes cra-out{from{opacity:1}to{opacity:0}}' +
    // The Milky Way's picture is painted by paintClouds; this only fades it.
    '#cra-sky .cra-milky{opacity:0;transition:opacity 1.2s ease}' +
    '#cra-sky .cra-warm{opacity:0;transition:opacity 1.2s ease;background:' +
      'radial-gradient(ellipse 120% 62% at 50% 104%,rgba(232,150,64,.20),rgba(232,150,64,.07) 52%,rgba(232,150,64,0) 78%)}' +
    '#cra-sky .cra-red{opacity:0;transition:opacity 1.2s ease;background:' +
      'radial-gradient(ellipse 130% 58% at 50% 106%,rgba(229,72,77,.22),rgba(229,72,77,.06) 55%,rgba(229,72,77,0) 80%),' +
      'radial-gradient(ellipse 140% 120% at 50% 40%,rgba(229,72,77,0) 62%,rgba(229,72,77,.07) 100%)}' +
    '#cra-sky .cra-cool{opacity:0;transition:opacity .4s ease;background:' +
      'linear-gradient(180deg,rgba(110,134,184,.24),rgba(110,134,184,.08) 60%,rgba(110,134,184,.13))}' +
    '#cra-sky .cra-errwash{opacity:0;background:' +
      'radial-gradient(ellipse 120% 90% at 50% 60%,rgba(229,72,77,.10),rgba(229,72,77,.03) 70%,rgba(229,72,77,0))}' +
    '#cra-sky .cra-errwash.cra-on{animation:cra-errw .6s ease-in-out 1 both}' +
    '#cra-sky .cra-flash.cra-err{animation:cra-dim .6s ease-in-out 1 both}' +
    '@keyframes cra-errw{0%{opacity:0}30%{opacity:1}70%{opacity:1}100%{opacity:0}}' +
    '@keyframes cra-dim{0%{opacity:1}30%{opacity:.6}70%{opacity:.6}100%{opacity:1}}' +
    // The floor light: a soft ellipse whose centre sits on the composer's top
    // edge (his turn) or on the status strip's top edge (Claude's turn). It
    // holds still: the strip already breathes, and one cue at a time is enough.
    '#cra-sky .cra-floor{position:absolute;left:4%;right:4%;bottom:-48px;height:96px;transform:translateY(0);' +
      'transition:transform .4s cubic-bezier(.25,.8,.3,1)}' +
    // On his turn the light's lower half is cut off at the composer's top
    // edge; fade it out just above that cut, so no hard line shows there.
    '#cra-sky[data-floor="his"] .cra-floor{' +
      '-webkit-mask-image:linear-gradient(0deg,transparent 50%,#000 64%);' +
      'mask-image:linear-gradient(0deg,transparent 50%,#000 64%)}' +
    '#cra-sky .cra-g{position:absolute;left:0;top:0;right:0;bottom:0;opacity:0;transition:opacity .4s ease}' +
    // Claude's turn: a thinner, fainter light (56 px, peak alpha .20) that lights
    // the strip's glass and not the reply line above it.
    '#cra-sky .cra-g-think,#cra-sky .cra-g-work{top:20px;bottom:auto;height:56px}' +
    glowCss('warm') + glowCss('think', 0.6) + glowCss('work', 0.6) + glowCss('wait', 1.35) +
    // Moments.
    '#cra-sky .cra-met{position:absolute;width:2px;height:2px;border-radius:50%;background:#fff;opacity:0;' +
      'box-shadow:0 0 0 1px rgba(255,255,255,.06),0 0 6px 1px rgba(255,255,255,.32);' +
      'transform:rotate(215deg);animation:cra-met 1.2s linear 1 both}' +
    '#cra-sky .cra-met::before{content:"";position:absolute;top:50%;left:1px;width:86px;height:1px;' +
      'transform:translateY(-50%);background:linear-gradient(90deg,rgba(255,255,255,.7),rgba(255,255,255,0))}' +
    '@keyframes cra-met{0%{transform:rotate(215deg) translateX(0);opacity:0}' +
      '8%{opacity:1}70%{opacity:1}100%{transform:rotate(215deg) translateX(-500px);opacity:0}}' +
    '#cra-sky .cra-met.cra-spark{width:1.5px;height:1.5px;box-shadow:0 0 4px 1px rgba(255,236,214,.22);' +
      'animation-name:cra-spark;animation-duration:.8s}' +
    '#cra-sky .cra-met.cra-spark::before{width:34px;background:linear-gradient(90deg,rgba(255,236,214,.5),rgba(255,236,214,0))}' +
    '@keyframes cra-spark{0%{transform:rotate(215deg) translateX(0);opacity:0}' +
      '15%{opacity:.6}65%{opacity:.6}100%{transform:rotate(215deg) translateX(-170px);opacity:0}}' +
    '#cra-sky .cra-met.cra-shower::before{width:70px}' +
    // A falling star: when every diagonal path crosses text, a short, nearly
    // straight drop down a side gutter (the left one leans right, the right
    // one left, so both stay off the words).
    '#cra-sky .cra-met.cra-fall{width:1.5px;height:1.5px;box-shadow:0 0 5px 1px rgba(255,255,255,.26);' +
      'animation-duration:.9s;animation-timing-function:ease-in}' +
    '#cra-sky .cra-met.cra-fall::before{width:40px;background:linear-gradient(90deg,rgba(255,255,255,.55),rgba(255,255,255,0))}' +
    '#cra-sky .cra-met.cra-fall-l{transform:rotate(265deg);animation-name:cra-fall-l}' +
    '#cra-sky .cra-met.cra-fall-r{transform:rotate(275deg);animation-name:cra-fall-r}' +
    '@keyframes cra-fall-l{0%{transform:rotate(265deg) translateX(0);opacity:0}' +
      '15%{opacity:.85}70%{opacity:.85}100%{transform:rotate(265deg) translateX(-140px);opacity:0}}' +
    '@keyframes cra-fall-r{0%{transform:rotate(275deg) translateX(0);opacity:0}' +
      '15%{opacity:.85}70%{opacity:.85}100%{transform:rotate(275deg) translateX(-140px);opacity:0}}' +
    // A star bloom: with no clear path at all, one star in a clear spot swells
    // once (0.6 -> 1.4 -> 1, 600 ms) and then stays a little brighter until
    // the next turn.
    '#cra-sky .cra-bloom{position:absolute;width:12px;height:12px;' +
      'background:radial-gradient(circle,rgba(255,255,255,.9) 0,rgba(255,255,255,.9) 1.1px,rgba(236,242,255,.22) 2px,rgba(236,242,255,0) 6px);' +
      'opacity:.8;transform:scale(1);animation:cra-bloom .6s ease-out 1 both}' +
    '@keyframes cra-bloom{0%{transform:scale(.6);opacity:0}50%{transform:scale(1.4);opacity:1}100%{transform:scale(1);opacity:.8}}' +
    '#cra-sky .cra-met.cra-shoot{box-shadow:0 0 0 1px rgba(255,255,255,.08),0 0 8px 2px rgba(255,255,255,.34)}' +
    '#cra-sky .cra-met.cra-shoot::before{width:120px}' +
    '#cra-sky .cra-aurora{position:absolute;left:-40%;width:180%;top:-8%;height:40%;opacity:0;filter:blur(12px);' +
      'background:' +
        'radial-gradient(ellipse 26% 48% at 28% 42%,rgba(76,183,130,.55),rgba(76,183,130,0) 70%),' +
        'radial-gradient(ellipse 24% 40% at 52% 36%,rgba(62,198,186,.45),rgba(62,198,186,0) 70%),' +
        'radial-gradient(ellipse 22% 44% at 74% 46%,rgba(120,220,168,.38),rgba(120,220,168,0) 70%),' +
        'linear-gradient(180deg,rgba(76,183,130,0) 20%,rgba(76,183,130,.10) 55%,rgba(76,183,130,0) 90%);' +
      'animation:cra-aurora 4s ease-in-out 1 both}' +
    '@keyframes cra-aurora{0%{opacity:0;transform:translateX(-10%) scaleY(.85)}' +
      '35%{opacity:.75}70%{opacity:.6}100%{opacity:0;transform:translateX(10%) scaleY(1.05)}}' +
    '#cra-sky .cra-streak{position:absolute;left:0;width:150px;height:1px;opacity:0;' +
      'background:linear-gradient(90deg,rgba(255,224,206,0),rgba(255,224,206,.42),rgba(255,224,206,0));' +
      'animation:cra-streak 2.8s ease-in-out 1 both}' +
    '@keyframes cra-streak{0%{transform:rotate(-7deg) translateX(-160px);opacity:0}' +
      '20%{opacity:1}80%{opacity:1}100%{transform:rotate(-7deg) translateX(var(--cra-w,600px));opacity:0}}' +
    // Helper constellations.
    '#cra-sky .cra-con{position:absolute;width:124px;height:76px;overflow:visible;opacity:.6;transition:opacity 1.2s ease}' +
    '#cra-sky .cra-con circle{fill:#E4EBFF}' +
    '#cra-sky .cra-con circle.cra-halo{fill:none;stroke:#E4EBFF;stroke-opacity:.08;stroke-width:2.2}' +
    '#cra-sky .cra-con path{fill:none;stroke:#D2E0FF;stroke-opacity:.22;stroke-width:.75;stroke-linecap:round;' +
      'stroke-linejoin:round;transition:stroke-dashoffset 1.8s ease-in-out}' +
    '#cra-sky .cra-con.cra-run{animation:cra-pulse 4s ease-in-out infinite}' +
    '@keyframes cra-pulse{0%,100%{opacity:.25}50%{opacity:.45}}' +
    // One cue at a time: while the strip itself moves (thinking, working) a
    // running helper's stars hold a steady glow; they breathe only when the
    // strip is still and the helper is the one thing left going.
    '#cra-sky[data-phase="thinking"] .cra-con.cra-run:not(.cra-hid):not(.cra-gone),' +
      '#cra-sky[data-phase="working"] .cra-con.cra-run:not(.cra-hid):not(.cra-gone){animation:none;opacity:.35}' +
    '#cra-sky .cra-con.cra-done{opacity:.5}' +
    '#cra-sky .cra-con.cra-done circle{fill:#D8F5E6}' +
    '#cra-sky .cra-con.cra-done circle.cra-halo{fill:none;stroke:#D8F5E6;stroke-opacity:.08}' +
    '#cra-sky .cra-con.cra-done path{stroke:#CDEFDD;stroke-opacity:.22}' +
    '#cra-sky .cra-con.cra-gone{opacity:0;animation:none}' +
    // Text scrolled under it: the constellation steps aside (hidden) until the spot is clear.
    '#cra-sky .cra-con.cra-hid{opacity:0;animation:none}' +
    // Hold still: while he types or speaks everything pauses; while Claude
    // waits on him everything pauses too (the amber floor light is steady).
    '#cra-sky.cra-touch *,#cra-sky.cra-touch *::before{animation-play-state:paused !important}' +
    '#cra-sky.cra-hold *,#cra-sky.cra-hold *::before{animation-play-state:paused !important}' +
    '#cra-sky.cra-wait .cra-flash>:not(.cra-front),' +
      '#cra-sky.cra-wait .cra-flash>:not(.cra-front) *,#cra-sky.cra-wait .cra-fx *,#cra-sky.cra-wait .cra-fx *::before' +
      '{animation-play-state:paused !important}' +
    '#cra-sky.cra-still *,#cra-sky.cra-still *::before{animation:none !important;transition:none !important}' +
    '@media (prefers-reduced-motion:reduce){#cra-sky *,#cra-sky *::before{animation:none !important;transition:none !important}}';

  // ------------------------------------------------------------- page facts

  function isDark() {
    var b = document.body;
    if (!b) return false;
    var c = b.classList;
    return c.contains('vscode-dark') && !c.contains('vscode-high-contrast') && !c.contains('vscode-high-contrast-light');
  }

  var motionQuery = null;
  try { motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null; } catch (e) {}

  function reducedMotion() {
    if (motionQuery && motionQuery.matches) return true;
    return !!document.body && document.body.classList.contains('vscode-reduce-motion');
  }

  function visible(el) {
    try { return !!el && el.getClientRects().length > 0; } catch (e) { return false; }
  }

  // The composer: the `form` that holds the message textbox. With more than
  // one on screen, the lowest visible one is the chat's own.
  function findComposer() {
    var forms = document.querySelectorAll('form');
    var best = null, bestTop = -Infinity;
    for (var i = 0; i < forms.length; i++) {
      var f = forms[i];
      if (!f.querySelector('[role="textbox"]')) continue;
      if (!visible(f)) continue;
      var top = f.getBoundingClientRect().top;
      if (top >= bestTop) { best = f; bestTop = top; }
    }
    return best;
  }

  function findStrip() {
    var all = document.querySelectorAll('img[alt^="Claude status:"]');
    for (var i = all.length - 1; i >= 0; i--) if (visible(all[i])) return all[i];
    return null;
  }

  // Dictation: the panel marks its composer while recording.
  function isListening() {
    return !!document.querySelector('fieldset[data-recording="true"],button[aria-label="Stop recording"]');
  }

  // Which session this panel shows. The status strip carries it in its picture
  // as id="cra-s-<sid>" (letters, digits, dashes, at most 40), so each panel
  // asks the server for its own session and its sky follows its own chat. The
  // picture is decoded only when its src changes. No strip (a new chat whose
  // strip is not up yet), or a strip with no id (an older mod): no session,
  // every session as before. Never an older sid: after a /clear it would
  // name the chat that is gone.
  var stripSrc = null, stripSid = '';
  function sidOf(session) {
    return typeof session === 'string' ? session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) : '';
  }
  function stripSession() {
    var s = findStrip();
    var src = s ? s.getAttribute('src') : null;
    if (!src) return '';
    if (src !== stripSrc) {
      stripSrc = src;
      stripSid = '';
      var comma = src.indexOf(',');
      var text = '';
      if (comma > 0) {
        try {
          text = /;base64$/i.test(src.slice(0, comma)) ? atob(src.slice(comma + 1)) : decodeURIComponent(src.slice(comma + 1));
        } catch (e) { text = ''; }
      }
      var m = text.match(/id="cra-s-([A-Za-z0-9-]{1,40})"/);
      if (m) stripSid = m[1];
    }
    return stripSid;
  }

  // ------------------------------------------------------------- state

  var root = null, deep = null, parts = {};
  var cfg = { enabled: true, animations: true, dim: 0 };
  var live = null;                       // the last LivePayload (or null)
  var lastId = 0, fails = 0;
  var pollTimer = null, inflight = false;
  var composer = null, resizeObs = null, bottomPx = 0;
  var starN = -1, starDust = -1, starW = 0, starH = 0, fadeTimer = null, resizeTimer = null;
  var touching = false, touchTimer = null;
  var held = false;                      // something is being read aloud
  var queue = [], pumpTimer = null;
  var cons = {}, gone = {}, slots = [];
  var flowOn = false, flowRng = null;

  function animOK() { return cfg.animations !== false && !reducedMotion(); }

  function div(cls, parent) {
    var d = document.createElement('div');
    d.className = cls;
    if (parent) parent.appendChild(d);
    return d;
  }

  function ensureLayer() {
    if (root && root.isConnected) return;
    if (root) hideLayer();
    var old = document.getElementById(LAYER_ID);
    if (old) old.remove();
    root = div('');
    root.id = LAYER_ID;
    root.setAttribute('aria-hidden', 'true');
    var style = document.createElement('style');
    // Carry the panel's nonce (as buttons.js does), so a nonce-only
    // style-src still lets the sky's styles in.
    var withNonce = document.querySelector('style[nonce],script[nonce]');
    var nonce = withNonce && (withNonce.nonce || withNonce.getAttribute('nonce'));
    if (nonce) { style.nonce = nonce; style.setAttribute('nonce', nonce); }
    style.textContent = CSS_TEXT;
    root.appendChild(style);
    parts.mood = div('cra-l cra-mood', root);
    parts.breath = div('cra-l cra-breath', parts.mood);
    parts.flash = div('cra-l cra-flash', parts.breath);
    parts.nebula = document.createElement('canvas');
    parts.flash.appendChild(parts.nebula);
    parts.blue = document.createElement('canvas');
    parts.flash.appendChild(parts.blue);
    parts.milky = div('cra-l cra-milky', parts.flash);
    parts.band = document.createElement('canvas');
    parts.milky.appendChild(parts.band);
    parts.starBox = div('cra-l cra-starbox', parts.flash);
    parts.farBox = div('cra-l cra-drift', parts.starBox);
    parts.dustBox = div('cra-l cra-drift', parts.starBox);
    parts.nearBox = div('cra-l cra-drift', parts.starBox);
    parts.glints = [];
    parts.warm = div('cra-l cra-warm', parts.flash);
    parts.red = div('cra-l cra-red', parts.flash);
    parts.cool = div('cra-l cra-cool', parts.flash);
    parts.cons = div('cra-l cra-cons', parts.flash);
    parts.front = div('cra-l cra-front', parts.flash);
    parts.fx = div('cra-l cra-fx', parts.front);
    parts.errwash = div('cra-l cra-errwash', parts.flash);
    parts.floor = div('cra-floor', parts.front);
    div('cra-g cra-g-warm', parts.floor);
    div('cra-g cra-g-think', parts.floor);
    div('cra-g cra-g-work', parts.floor);
    div('cra-g cra-g-wait', parts.floor);
    root.setAttribute('data-glow', 'warm');
    root.setAttribute('data-floor', 'his');
    deep = div('');
    deep.id = 'cra-deep';
    deep.setAttribute('aria-hidden', 'true');
    document.body.appendChild(deep);       // under the sky, over the panel
    document.body.appendChild(root);
    starN = -1; starDust = -1; starW = 0; starH = 0;
    layout();
  }

  // Take the layer away but keep watching (disabled, or a light theme).
  function hideLayer() {
    ['fx', 'flow', 'stars', 'cons', 'moments', 'touch', 'drift'].forEach(cancelScope);
    fadeTimer = resizeTimer = pumpTimer = touchTimer = null;
    queue = [];
    cons = {}; gone = {}; slots = [];
    bloomEl = null; bloomTurn = null;
    flowOn = false;
    driftTimer = null; pace = 0;
    touching = false;
    floorWhere = 'his';
    if (resizeObs) { try { resizeObs.disconnect(); } catch (e) {} watchers = watchers.filter(function (w) { return w !== resizeObs; }); }
    resizeObs = null; composer = null;
    if (root) root.remove();
    if (deep) deep.remove();
    root = deep = null;
    parts = {};
  }

  // ------------------------------------------------------------- layout

  // The whole panel: the sky's own size, whatever the message box does.
  function skySize() {
    var r = root ? root.getBoundingClientRect() : null;
    return { w: Math.round(r && r.width || window.innerWidth || 400), h: Math.round(r && r.height || window.innerHeight || 600) };
  }

  // The part above the message box, where the moments play.
  function layerSize() {
    var w = 0, h = 0;
    if (parts.front) { var r = parts.front.getBoundingClientRect(); w = r.width; h = r.height; }
    if (!w) w = window.innerWidth || 400;
    if (!h) h = Math.max(100, (window.innerHeight || 600) - bottomPx);
    return { w: Math.round(w), h: Math.round(h) };
  }

  // Cut the message box, and a card that asks him something, out of the sky,
  // round corners and all: they stand in front of it and keep their own colours.
  var CARD = 'div[class*="permissionRequestContainer_"]';
  var hole = '';
  function inFront() {
    var els = Array.prototype.slice.call(document.querySelectorAll(CARD));
    if (composer && composer.isConnected) {
      var box = composer.querySelector('fieldset'), r = box && box.getBoundingClientRect();
      els.unshift(r && r.width > 0 && r.height > 0 ? box : composer);
    }
    var boxes = [];
    els.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return;
      var b = { l: r.left, t: r.top, r: r.right, b: r.bottom, q: parseFloat(window.getComputedStyle(el).borderTopLeftRadius) || 0 };
      // Two that touch become one hole: overlapping holes would cancel out.
      for (var i = 0; i < boxes.length; i++) {
        var o = boxes[i];
        if (o.l >= b.r || o.r <= b.l || o.t >= b.b || o.b <= b.t) continue;
        b = { l: Math.min(o.l, b.l), t: Math.min(o.t, b.t), r: Math.max(o.r, b.r), b: Math.max(o.b, b.b), q: Math.min(o.q, b.q) };
        boxes.splice(i, 1);
        i = -1;                                // it grew: compare with all of them again
      }
      boxes.push(b);
    });
    return boxes;
  }
  function cutHole() {
    var boxes = inFront(), size = skySize(), path = 'none';
    var f = function (v) { return Math.round(v * 100) / 100; };
    if (boxes.length) {
      path = 'path(evenodd,"M0 0H' + size.w + 'V' + size.h + 'H0Z' + boxes.map(function (b) {
        var w = b.r - b.l, h = b.b - b.t, q = clamp(b.q, 0, Math.min(w, h) / 2);
        var arc = function (x, y) { return 'a' + f(q) + ' ' + f(q) + ' 0 0 1 ' + f(x) + ' ' + f(y); };
        return ' M' + f(b.l + q) + ' ' + f(b.t) + 'h' + f(w - 2 * q) + arc(q, q) + 'v' + f(h - 2 * q) + arc(-q, q) +
          'h' + f(2 * q - w) + arc(-q, -q) + 'v' + f(2 * q - h) + arc(q, -q) + 'Z';
      }).join('') + '")';
    }
    if (path === hole && root.style.clipPath) return;
    hole = path;
    root.style.clipPath = deep.style.clipPath = path;
  }

  function layout() {
    if (!root) return;
    var f = findComposer();
    if (f !== composer) {
      composer = f;
      if (resizeObs) resizeObs.disconnect();
      if (f && window.ResizeObserver) {
        if (!resizeObs) {
          resizeObs = new ResizeObserver(function () { run(layout); });
          watchers.push(resizeObs);
        }
        resizeObs.observe(f);
        if (f.querySelector('fieldset')) resizeObs.observe(f.querySelector('fieldset'));
      }
    }
    if (resizeObs) document.querySelectorAll(CARD).forEach(function (c) { resizeObs.observe(c); });
    var b = 0;
    if (composer && composer.isConnected) {
      var vh = window.innerHeight || document.documentElement.clientHeight || 0;
      b = Math.max(0, Math.round(vh - composer.getBoundingClientRect().top));
    }
    bottomPx = b;
    setStyle(parts.front, 'bottom', b + 'px');
    cutHole();
    placeFloor();
    var size = skySize();
    if (starN >= 0 && (Math.abs(size.w - starW) > 24 || Math.abs(size.h - starH) > 24) && !resizeTimer) {
      resizeTimer = later(function () { resizeTimer = null; drawStars(starN, starDust, false); }, 250, 'stars');
    }
  }

  // ------------------------------------------------------------- stars

  function drawStars(n, dust, fade) {
    var size = skySize();
    if (size.w !== starW || size.h !== starH) paintClouds(size.w, size.h);
    starW = size.w; starH = size.h;
    var was = starN, w = size.w + 2 * EDGE, h = size.h + 2 * EDGE;
    starN = n; starDust = dust;
    root.setAttribute('data-stars', String(n));
    // A fade still running finishes now, so at most two pictures ever exist per depth.
    if (fadeTimer) { fadeTimer = cancel(fadeTimer); settleStars(); }
    var moving = fade && animOK();
    var a = swapStars(parts.farBox, 'cra-far', farSvg(n, w, h), n - was, was < 0, moving);
    swapStars(parts.dustBox, 'cra-dust', dustSvg(dust, w, h), n - was, was < 0, moving);
    var b = swapStars(parts.nearBox, 'cra-stars', starSvg(n, w, h), n - was, was < 0, moving);
    if (a || b) fadeTimer = later(settleStars, 1300, 'stars');
    placeGlints(n, w, h);
    if (skyTime && animOK()) moveSky(skyTime);     // a new size, or a sky made again: go on from here
  }

  // One depth's picture for the next; true when it fades.
  function swapStars(box, cls, bg, more, first, moving) {
    var all = box.querySelectorAll('.' + cls), cur = all[all.length - 1];
    if (!cur || !moving || !more) {
      if (!cur) cur = div(cls, box);
      cur.style.backgroundImage = bg;
      if (first && moving) cur.classList.add('cra-in');
      return first && moving;
    }
    var next = div(cls);
    next.style.backgroundImage = bg;
    if (more > 0) {
      next.classList.add('cra-in');        // new stars fade in over the old ones
      box.insertBefore(next, cur.nextSibling);
    } else {
      box.insertBefore(next, cur);         // the old picture fades away above
      cur.classList.add('cra-out');
    }
    return true;
  }

  function settleStars() {
    fadeTimer = null;
    [[parts.farBox, '.cra-far'], [parts.dustBox, '.cra-dust'], [parts.nearBox, '.cra-stars']].forEach(function (d) {
      if (!d[0]) return;
      var all = d[0].querySelectorAll(d[1]), keep = null;
      for (var i = all.length - 1; i >= 0; i--) {
        if (!keep && !all[i].classList.contains('cra-out')) { keep = all[i]; continue; }
        all[i].remove();
      }
      if (keep) keep.classList.remove('cra-in');
    });
  }

  // ------------------------------------------------------------- the drift

  // One slow clock moves everything. Every depth follows the same path, the near
  // ones further: that is what makes the sky look deep. The pace says what is
  // going on: quicker while Claude works, at rest when it is his moment.
  var TICK_MS = 40, SLOW_TICK_MS = 80, GLINTS = 9;
  var FLOW = 7, FAR_FLOW = 3;                  // px a second at pace 1: near stars, far stars
  var laps = { near: 0, far: 0 };              // how much of the picture went by, 0..1: holds when the panel changes width
  var driftTimer = null, pace = 0, skyTime = 0, lastTick = 0;
  var lean = { x: 0, y: 0, toX: 0, toY: 0 };   // towards the pointer, -1..1

  function wantedPace() {
    var phase = live && live.phase;
    if (!root || !animOK() || document.hidden || held || touching || phase === 'waiting') return 0;
    // With the companion gone nobody knows what Claude does: no hurry.
    return (phase === 'working' || phase === 'thinking') && fails < 10 ? 3 : 1;
  }

  function wakeDrift() {
    if (!root) return;
    if (!animOK()) { driftTimer = cancel(driftTimer); pace = 0; return; }
    if (driftTimer || !wantedPace()) return;
    lastTick = now();
    driftTimer = later(tick, TICK_MS, 'drift');
  }

  function tick() {
    driftTimer = null;
    if (!root) return;
    var at = now(), dt = clamp(at - lastTick, 0, 200) / 1000, to = wantedPace();
    lastTick = at;
    pace += (to - pace) * Math.min(1, dt * 2.5);     // a second or so to pick up or to settle
    if (!to && pace < 0.04) { pace = 0; return; }    // at rest: no clock runs
    skyTime += dt * pace;
    laps.near = (laps.near + dt * pace * FLOW / lap()) % 1;
    laps.far = (laps.far + dt * pace * FAR_FLOW / lap()) % 1;
    lean.x += (lean.toX - lean.x) * Math.min(1, dt * 1.4) * Math.min(1, pace);
    lean.y += (lean.toY - lean.y) * Math.min(1, dt * 1.4) * Math.min(1, pace);
    moveSky(skyTime);
    driftTimer = later(tick, to === 1 && pace < 1.1 ? SLOW_TICK_MS : TICK_MS, 'drift');   // slow steps are small anyway
  }

  function shift(el, x, y, scale) {
    if (el) el.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0)' + (scale ? ' scale(' + scale.toFixed(4) + ')' : '');
  }

  // One picture of stars, in px: after that far the flow starts over, unseen.
  function lap() { return starW + 2 * EDGE; }
  function flowed() { return laps.near * lap(); }

  // Something that rides with the near stars, `x` px into their picture. When it
  // has left on the left it goes to the second copy, still out of sight.
  function ride(item, off) {
    var left = item.x - EDGE + (item.x < off ? lap() : 0);
    if (item.left !== left) { item.left = left; item.el.style.left = left.toFixed(1) + 'px'; }
  }

  function moveSky(t) {
    var off = flowed(), x = Math.sin(t / 12), y = Math.sin(t / 15);
    shift(parts.farBox, -laps.far * lap() - 2 * lean.x, -2 * lean.y);
    shift(parts.nearBox, -off - 7 * lean.x, -7 * lean.y);
    shift(parts.band, 40 * x - 3 * lean.x, 22 * y - 3 * lean.y);
    shift(parts.dustBox, 40 * x - 3 * lean.x, 22 * y - 3 * lean.y);
    shift(parts.nebula, 48 * Math.sin(t / 9) - 5 * lean.x, 30 * Math.sin(t / 11) - 5 * lean.y, 1.04 - 0.04 * Math.cos(t / 15));
    shift(parts.blue, -52 * Math.sin(t / 8) - 9 * lean.x, 36 * Math.sin(t / 10) - 9 * lean.y, 1.05 - 0.05 * Math.cos(t / 13));
    if (bloomEl) ride(bloomEl.star, off);
    for (var i = 0; i < parts.glints.length; i++) {
      var g = parts.glints[i];
      ride(g, off);
      var up = Math.max(0, Math.sin(t / g.slow + g.from));
      var o = Math.pow(up, 10);                      // dark most of the time, then a slow swell
      setStyle(g.el, 'opacity', o < 0.01 ? '0' : (0.9 * o).toFixed(2));
      if (o >= 0.01) g.el.style.transform = 'scale(' + (0.45 + 0.55 * o).toFixed(3) + ')';
    }
  }

  // The biggest stars of the picture take turns to glint. A star keeps its own
  // rhythm when the chat fills up.
  function placeGlints(n, w, h) {
    parts.glints.forEach(function (g) { g.el.remove(); });
    var shown = STARS.slice(0, Math.min(n, STAR_TOTAL)).sort(function (a, b) { return b.size - a.size; });
    parts.glints = shown.slice(0, GLINTS).map(function (s) {
      var el = div('cra-glint', parts.nearBox);
      el.style.top = (s.y * h - EDGE).toFixed(1) + 'px';
      var g = { el: el, x: s.x * w, slow: 3 + 2.5 * s.y, from: 40 * s.x };
      ride(g, flowed());
      return g;
    });
  }

  function onPointer(e) {
    lean.toX = clamp(2 * e.clientX / (window.innerWidth || 1) - 1, -1, 1);
    lean.toY = clamp(2 * e.clientY / (window.innerHeight || 1) - 1, -1, 1);
  }

  function tints(pct) {
    setStyle(parts.milky, 'opacity', pct >= 65 ? (0.10 + 0.18 * clamp((pct - 65) / 35, 0, 1)).toFixed(3) : '0');
    setStyle(parts.warm, 'opacity', pct >= 80 ? (0.35 + 0.65 * clamp((pct - 80) / 15, 0, 1)).toFixed(3) : '0');
    setStyle(parts.red, 'opacity', pct >= 95 ? (0.4 + 0.6 * clamp((pct - 95) / 5, 0, 1)).toFixed(3) : '0');
  }

  // ------------------------------------------------------------- floor light

  var floorWhere = 'his';
  var floorDy = 80;              // how far above the layer's bottom the floor light sits

  function placeFloor() {
    if (!root || !parts.floor || (held && starN >= 0)) return;
    var dy = 0;
    if (floorWhere === 'claude') {
      var vh = window.innerHeight || 0;
      var layerBottom = vh - bottomPx;
      var strip = findStrip();
      dy = 80;
      if (strip) {
        // Centre on the strip's top edge + 8 px: the light sits on the
        // strip's glass, not on the reply line just above it.
        var sr = strip.getBoundingClientRect();
        if (sr.height > 0) dy = Math.round(layerBottom - (sr.top + 8));
      }
      dy = clamp(dy, 40, Math.max(40, layerSize().h * 0.8));
    }
    floorDy = floorWhere === 'claude' ? dy : 80;
    setStyle(parts.floor, 'transform', 'translateY(' + (-dy) + 'px)');
    placeFloorX();
  }

  // Keep the floor light over the composer's column: centred on the message
  // box, at most 1.3x its width, never past the chat column (so never over a
  // docked side pane or the scrollbar). No composer: no floor light at all.
  function placeFloorX() {
    var box = null;
    try {
      if (composer && composer.isConnected) box = composer.getBoundingClientRect();
    } catch (e) { box = null; }
    if (!box || !(box.width > 0)) { setStyle(parts.floor, 'display', 'none'); return; }
    var lw = layerSize().w, lx = 0;
    try { lx = root.getBoundingClientRect().left || 0; } catch (e) {}
    // The chat column: the widest ancestor of the composer that is still
    // narrower than the layer (a parent holding a side pane is full width).
    var colL = 0, colR = lw;
    var a = composer.parentElement, best = 0;
    for (var i = 0; a && a !== document.documentElement && i < 12; i++, a = a.parentElement) {
      var r = null;
      try { r = a.getBoundingClientRect(); } catch (e) {}
      if (r && r.width > best && r.width < lw - 2 && r.width >= box.width) {
        best = r.width; colL = Math.max(0, r.left - lx); colR = Math.min(lw, r.right - lx);
      }
    }
    var cx = box.left - lx + box.width / 2;
    var half = Math.min(box.width * 0.65, cx - colL, colR - cx);
    if (!(half > 8)) { setStyle(parts.floor, 'display', 'none'); return; }
    setStyle(parts.floor, 'display', '');
    setStyle(parts.floor, 'left', Math.round(cx - half) + 'px');
    setStyle(parts.floor, 'width', Math.round(half * 2) + 'px');
    setStyle(parts.floor, 'right', 'auto');
  }

  function floor(phase) {
    var glow = 'warm', where = 'his';
    if (!touching) {
      if (phase === 'thinking') { glow = 'think'; where = 'claude'; }
      else if (phase === 'working') { glow = 'work'; where = 'claude'; }
      else if (phase === 'waiting') { glow = 'wait'; }
    }
    if (root.getAttribute('data-glow') !== glow) root.setAttribute('data-glow', glow);
    if (root.getAttribute('data-floor') !== where) root.setAttribute('data-floor', where);
    floorWhere = where;
    placeFloor();
  }

  // ------------------------------------------------------------- flow streaks

  function flow(on) {
    if (on === flowOn) return;
    flowOn = on;
    cancelScope('flow');
    if (!on) {
      var old = parts.fx ? parts.fx.querySelectorAll('.cra-streak') : [];
      for (var i = 0; i < old.length; i++) old[i].remove();
      return;
    }
    flowRng = mulberry32(SEED ^ 0xF10);
    later(streak, 3000, 'flow');            // the first soon after work starts, then every 20-30 s
  }

  function streak() {
    if (!flowOn || !root) return;
    var size = layerSize(), r = flowRng;
    var s = div('cra-streak', parts.fx);
    // In the band 40-160 px above the strip (where the floor light is), not across the messages.
    var base = size.h - floorDy;
    s.style.top = Math.max(0, Math.round(base - 40 - r() * 120)) + 'px';
    s.style.setProperty('--cra-w', (size.w + 40) + 'px');
    later(function () { s.remove(); }, 3000, 'flow');
    later(streak, 20000 + Math.round(r() * 10000), 'flow');
  }

  // ------------------------------------------------------------- moments

  // The strip's own cue (hop, confetti) comes first: a sky moment starts no
  // earlier than this long after its event.
  var CUE_GAP_MS = 1600;

  function moment(kind, id, delay) {
    if (['reply-done', 'task-done', 'tasks-done', 'error'].indexOf(kind) < 0) return;
    if (delay > 0) { later(function () { moment(kind, id, 0); }, delay, 'moments'); return; }
    if (!root || !animOK() || touching || held) return;
    if (live && live.phase === 'waiting') return;
    if (queue.length >= 4) queue.shift();
    queue.push({ kind: kind, id: id });
    if (!pumpTimer) pump();
  }

  // One moment at a time, spaced out: nothing flashes faster than 3 times a second.
  function pump() {
    pumpTimer = null;
    var m = queue.shift();
    if (!m || !root) return;
    var gap = play(m.kind, m.id);
    pumpTimer = later(pump, gap, 'moments');
  }

  // How far each kind of meteor travels (its keyframes' translateX).
  var TRAVEL = { 'cra-shoot': 500, 'cra-shower': 500, 'cra-spark': 170 };
  // rotate(a) translateX(-d) moves the head by d along (-cos a, -sin a).
  function heading(deg) { var a = deg * Math.PI / 180; return { dx: -Math.cos(a), dy: -Math.sin(a) }; }
  var DIAG = heading(215);
  // The gutter drop: 140 px, nearly straight down, leaning in from each edge.
  var FALL = { dist: 140, ms: 900, left: heading(265), right: heading(275) };

  // Would a meteor from (x, y), heading (dx, dy) for dist px, cross anything
  // to read? 8 points along its path; points outside the layer do not count
  // (nothing is drawn there).
  function pathFree(x, y, dir, dist, size) {
    for (var i = 0; i < 8; i++) {
      var t = i / 7, px = x + dir.dx * dist * t, py = y + dir.dy * dist * t;
      if (px < 0 || py < 0 || px > size.w || py > size.h) continue;
      if (!spotFree(px, py)) return false;
    }
    return true;
  }

  function putMeteor(cls, x, y, delay, dur) {
    var m = div('cra-met ' + cls, parts.fx);
    m.style.left = x + 'px';
    m.style.top = y + 'px';
    if (delay) m.style.animationDelay = delay + 'ms';
    if (dur) m.style.animationDuration = dur + 'ms';
    return m;
  }

  // A meteor on a clear path. First up to 6 seeded diagonal starts (the
  // classic look); in a chat full of text those all cross words, so then a
  // short falling star down a side gutter, scanning down for a clear run.
  // null when there is no clear path anywhere.
  function meteor(cls, r, size, delay, dur) {
    var dist = TRAVEL[cls] || 500;
    for (var tries = 0; tries < 6; tries++) {
      var x = Math.round(size.w * (-0.05 + r() * 0.75));
      var y = Math.round(size.h * (-0.04 + r() * 0.32));
      if (pathFree(x, y, DIAG, dist, size)) return putMeteor(cls, x, y, delay, dur);
    }
    return gutterStar(r, size, delay);
  }

  function gutterStar(r, size, delay) {
    var sides = r() < 0.5 ? ['left', 'right'] : ['right', 'left'];
    var drop = Math.ceil(FALL.dist * FALL.left.dy);
    var top = HEADER_PX + 4, bottom = size.h - drop - 4;
    if (bottom < top) return null;
    var steps = Math.floor((bottom - top) / 20) + 1;
    var first = Math.floor(r() * steps);         // start the scan at a seeded row, so it is not always the same spot
    for (var s = 0; s < 2; s++) {
      var side = sides[s], dir = FALL[side];
      var x = side === 'left' ? 6 : size.w - 8;
      for (var k = 0; k < steps; k++) {
        var y = top + ((first + k) % steps) * 20;
        if (!pathFree(x, y, dir, FALL.dist, size)) continue;
        return putMeteor('cra-fall cra-fall-' + side.charAt(0), x, y, delay, FALL.ms);
      }
    }
    return null;
  }

  // The last resort: one star brightens in place. A star of the sky itself
  // where its 12x12 spot is clear, else any clear 12x12 spot. One at a time;
  // it stays a little brighter until the next turn.
  var bloomEl = null, bloomTurn = null;
  function boxFree(x, y) {
    return spotFree(x, y) && spotFree(x - 6, y - 6) && spotFree(x + 6, y - 6) &&
      spotFree(x - 6, y + 6) && spotFree(x + 6, y + 6);
  }
  function bloom(r, size) {
    var at = null, n = Math.max(0, Math.min(starN, STAR_TOTAL)), all = skySize();
    var off = flowed(), W = lap(), leanX = -7 * lean.x, leanY = -7 * lean.y;   // where the flow has the near stars now
    var start = Math.floor(r() * Math.max(1, n));
    for (var i = 0; i < n && i < 60 && !at; i++) {
      var s = STARS[(start + i) % n], sx = Math.round((s.x * W - off + W) % W - EDGE + leanX), sy = Math.round(s.y * (all.h + 2 * EDGE) - EDGE + leanY);
      if (sx > 8 && sx < size.w - 8 && sy < size.h - 8 && boxFree(sx, sy)) at = { x: sx, y: sy };
    }
    if (!at) {
      var cols = Math.max(1, Math.floor((size.w - 16) / 24)), rows = Math.max(1, Math.floor((size.h - HEADER_PX - 16) / 24));
      var first = Math.floor(r() * cols * rows);
      for (var j = 0; j < cols * rows && !at; j++) {
        var c = (first + j) % (cols * rows);
        var gx = 8 + (c % cols) * 24 + 6, gy = HEADER_PX + 8 + Math.floor(c / cols) * 24 + 6;
        if (boxFree(gx, gy)) at = { x: gx, y: gy };
      }
    }
    if (!at) return null;
    if (bloomEl) bloomEl.remove();
    bloomEl = div('cra-bloom', parts.nearBox);           // it drifts on with the other stars
    bloomEl.star = { el: bloomEl, x: (at.x - 6 - leanX + EDGE + off) % W };
    ride(bloomEl.star, off);
    bloomEl.style.top = (at.y - 6 - leanY) + 'px';
    bloomTurn = live && live.turnStartedAt != null ? live.turnStartedAt : null;
    return bloomEl;
  }

  // A new turn: the bloomed star goes back to being an ordinary one.
  function settleBloom(turn) {
    if (bloomEl && turn !== bloomTurn) { bloomEl.remove(); bloomEl = null; }
  }

  // Is the status strip on screen? Then it already says "done" (it hops),
  // and the sky keeps quiet.
  function stripOnScreen() {
    var s = findStrip();
    if (!s) return false;
    var b = s.getBoundingClientRect();
    var vw = window.innerWidth || document.documentElement.clientWidth || 0;
    var vh = window.innerHeight || document.documentElement.clientHeight || 0;
    return b.width > 0 && b.height > 0 && b.bottom > 0 && b.right > 0 && b.top < vh && b.left < vw;
  }

  function play(kind, id) {
    var size = layerSize();
    var r = mulberry32(SEED ^ hash(kind + ':' + id));
    var made = [], m;
    if (kind === 'reply-done') {
      if (stripOnScreen()) return 0;
      m = meteor('cra-shoot', r, size, 0, 1200);
      if (!m) return bloom(r, size) ? 600 : 0;
      made.push(m);
      dropLater(made, 1500);
      return 900;
    }
    if (kind === 'task-done') {
      m = meteor('cra-spark', r, size, 0, 800);
      if (!m) return bloom(r, size) ? 600 : 0;
      made.push(m);
      dropLater(made, 1000);
      return 450;
    }
    if (kind === 'tasks-done') {
      for (var i = 0; i < 3; i++) {
        m = meteor('cra-shower', r, size, Math.round(i * 700 + r() * 200), 1100 + Math.round(r() * 500));
        if (m) made.push(m);
      }
      made.push(div('cra-aurora', parts.fx));
      dropLater(made, 4900);
      return 3200;
    }
    if (kind === 'error') {
      var f = parts.flash, w = parts.errwash;
      f.classList.remove('cra-err'); w.classList.remove('cra-on');
      void f.offsetWidth;                  // restart the one-off animation
      f.classList.add('cra-err'); w.classList.add('cra-on');
      later(function () { f.classList.remove('cra-err'); w.classList.remove('cra-on'); }, 700, 'fx');
      return 700;
    }
    return 0;
  }

  function dropLater(els, ms) {
    later(function () { for (var i = 0; i < els.length; i++) els[i].remove(); }, ms, 'fx');
  }

  function dropMoments() {
    queue = [];
    cancelScope('moments');
    cancelScope('fx');
    pumpTimer = null;
    if (parts.fx) {
      var kids = parts.fx.querySelectorAll('.cra-met,.cra-aurora');
      for (var i = 0; i < kids.length; i++) kids[i].remove();
    }
    if (parts.flash) parts.flash.classList.remove('cra-err');
    if (parts.errwash) parts.errwash.classList.remove('cra-on');
  }

  // ------------------------------------------------------------- constellations

  var SVGNS = 'http://www.w3.org/2000/svg';
  // Candidate places (% of the layer). A constellation takes the first one
  // where none of its stars would sit on text, the header or a control.
  var SLOTS = [[6, 5], [40, 2], [72, 7], [22, 17], [56, 19], [84, 15],
    [2, 30], [96, 32], [2, 48], [96, 50], [2, 66], [96, 68]];
  var HEADER_PX = 44;

  // Is there nothing to read at this point of the page? (Our own layer has
  // pointer-events:none, so elementsFromPoint looks straight through it.)
  function spotFree(x, y) {
    if (y < HEADER_PX) return false;
    if (typeof document.elementsFromPoint !== 'function') return true;
    var els = document.elementsFromPoint(x, y) || [];
    for (var i = 0; i < els.length && i < 8; i++) {
      var el = els[i];
      if (!el || el === document.body || el === document.documentElement) break;
      if (root && root.contains(el)) continue;
      if (/^(img|svg|button|input|textarea|select|code|pre|a|video|canvas)$/i.test(el.tagName || '')) return false;
      var kids = el.childNodes || [];
      for (var k = 0; k < kids.length; k++) if (kids[k].nodeType === 3 && /\S/.test(kids[k].nodeValue || '')) return false;
    }
    return true;
  }

  function slotXY(slot, size) {
    return { x: SLOTS[slot][0] / 100 * size.w - Math.round(SLOTS[slot][0] * 1.24), y: SLOTS[slot][1] / 100 * size.h };
  }

  function slotFree(id, slot, size) {
    var o = slotXY(slot, size), pts = shape(id).pts;
    if (o.x < 0 || o.x + 124 > size.w + 1 || o.y + 76 > size.h) return false;
    for (var i = 0; i < pts.length; i++) {
      if (!spotFree(o.x + pts[i][0], o.y + pts[i][1])) return false;
    }
    return true;
  }

  function freeSlot(id, size, keep) {
    for (var s = 0; s < SLOTS.length; s++) {
      if (slots[s] && slots[s] !== id) continue;
      if (s === keep) continue;
      if (slotFree(id, s, size)) return s;
    }
    return -1;
  }

  function placeCon(c, slot) {
    c.el.style.left = 'calc(' + SLOTS[slot][0] + '% - ' + Math.round(SLOTS[slot][0] * 1.24) + 'px)';
    c.el.style.top = SLOTS[slot][1] + '%';
  }

  function shape(id) {
    var r = mulberry32(SEED ^ hash('helper:' + id));
    var k = 4 + Math.floor(r() * 3), pts = [];
    var x = 8 + r() * 14, y = 14 + r() * 46;
    for (var i = 0; i < k; i++) {
      pts.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
      x = Math.min(116, x + 17 + r() * 12);
      y = clamp(y + (r() - 0.5) * 48, 7, 69);
    }
    var len = 0;
    for (var j = 1; j < pts.length; j++) len += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]);
    return { pts: pts, len: Math.ceil(len) + 1 };
  }

  function makeCon(id, slot) {
    var sh = shape(id);
    var svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', 'cra-con');
    svg.setAttribute('viewBox', '0 0 124 76');
    svg.setAttribute('data-helper', String(id));
    svg.style.left = 'calc(' + SLOTS[slot][0] + '% - ' + Math.round(SLOTS[slot][0] * 1.24) + 'px)';
    svg.style.top = SLOTS[slot][1] + '%';
    var path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', 'M' + sh.pts.map(function (p) { return p[0] + ' ' + p[1]; }).join(' L'));
    path.style.strokeDasharray = String(sh.len);
    path.style.strokeDashoffset = String(sh.len);
    svg.appendChild(path);
    for (var i = 0; i < sh.pts.length; i++) {
      var big = i === 0 || i === sh.pts.length - 1;
      var halo = document.createElementNS(SVGNS, 'circle');
      halo.setAttribute('class', 'cra-halo');
      halo.setAttribute('cx', sh.pts[i][0]); halo.setAttribute('cy', sh.pts[i][1]); halo.setAttribute('r', big ? '3.4' : '2.8');
      svg.appendChild(halo);
      var c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('cx', sh.pts[i][0]); c.setAttribute('cy', sh.pts[i][1]);
      c.setAttribute('r', big ? '1.1' : '0.9');
      svg.appendChild(c);
    }
    parts.cons.appendChild(svg);
    return { el: svg, path: path, slot: slot, status: '', turn: null };
  }

  function fadeCon(id) {
    var c = cons[id];
    if (!c) return;
    delete cons[id];
    gone[id] = true;
    slots[c.slot] = null;
    c.el.classList.remove('cra-run');
    c.el.classList.add('cra-gone');
    later(function () { c.el.remove(); }, 1300, 'cons');
  }

  function syncCons(list, turn) {
    var seen = {}, size = skySize();
    list = Array.isArray(list) ? list : [];
    for (var i = 0; i < list.length; i++) {
      var hp = list[i];
      if (!hp || hp.id == null) continue;
      var id = String(hp.id), st = hp.status;
      seen[id] = true;
      var c = cons[id];
      if (st === 'failed' || st === 'stopped') { if (c) fadeCon(id); else gone[id] = true; continue; }
      if (gone[id]) continue;
      if (!c) {
        if (st !== 'running' && st !== 'done') continue;
        if (Object.keys(cons).length >= MAX_HELPERS) continue;   // at most 6
        var slot = freeSlot(id, size, -1);
        if (slot < 0) continue;              // no clear spot now: try again at the next poll
        c = cons[id] = makeCon(id, slot);
        slots[slot] = id;
        c.turn = turn;
      } else if (!slotFree(id, c.slot, size)) {
        // Text scrolled under it: move to a clear spot, or step aside until there is one.
        var to = freeSlot(id, size, c.slot);
        if (to >= 0) { slots[c.slot] = null; slots[to] = id; c.slot = to; placeCon(c, to); toggle(c.el, 'cra-hid', false); }
        else toggle(c.el, 'cra-hid', true);
      } else {
        toggle(c.el, 'cra-hid', false);
      }
      if (st === 'done' && c.status === 'done' && c.turn !== turn) { fadeCon(id); continue; }   // a new turn began
      if (st !== c.status) {
        if (st === 'done') c.turn = turn;
        c.status = st;
        toggle(c.el, 'cra-run', st === 'running');
        toggle(c.el, 'cra-done', st === 'done');
        if (st === 'done') {
          var p = c.path;
          // Draw the lines in on the next tick so the stroke transition runs.
          later(function () { p.style.strokeDashoffset = '0'; }, 40, 'cons');
        }
      }
    }
    for (var k in cons) if (!seen[k]) fadeCon(k);
  }

  // ------------------------------------------------------------- the picture

  function render() {
    if (!root) return;
    var s = live || {};
    var phase = typeof s.phase === 'string' ? s.phase : 'idle';
    var pct = clamp(num(s.contextPct, 10), 0, 100);
    var moving = animOK();
    var show = String(1 - clamp(num(cfg.dim, 0), 0, 80) / 100);
    setStyle(root, 'opacity', show);
    setStyle(deep, 'opacity', show);
    toggle(root, 'cra-still', !moving);
    toggle(root, 'cra-touch', touching);
    toggle(root, 'cra-hold', held);
    wakeDrift();
    if (held && starN >= 0) return;        // being read to: the picture stays as it is
    toggle(root, 'cra-wait', phase === 'waiting' && !touching);
    if (root.getAttribute('data-phase') !== phase) root.setAttribute('data-phase', phase);
    var n = starCount(pct), dust = dustCount(pct);
    if (n !== starN || dust !== starDust) drawStars(n, dust, !held);
    tints(pct);
    // The cool "going badly" sky comes only with the crab's droop (art.ts draws
    // the droop in idle, thinking and working), so it is never colour alone.
    var bad = s.mood === 'bad' && (phase === 'idle' || phase === 'thinking' || phase === 'working');
    setStyle(parts.mood, 'opacity', bad ? '0.85' : '1');
    setStyle(parts.cool, 'opacity', bad ? '1' : '0');
    floor(phase);
    syncCons(s.helpers, s.turnStartedAt == null ? null : s.turnStartedAt);
    settleBloom(s.turnStartedAt == null ? null : s.turnStartedAt);
    flow(phase === 'working' && moving && !touching);
  }

  // ------------------------------------------------------------- touch

  function touch() {
    if (!root) return;
    touchTimer = cancel(touchTimer);
    touchTimer = later(untouch, 1500, 'touch');
    if (touching) return;
    touching = true;
    dropMoments();
    render();
  }

  function untouch() {
    touchTimer = null;
    if (isListening()) { touchTimer = later(untouch, 500, 'touch'); return; }
    touching = false;
    render();
  }

  function onType(e) {
    var t = e && e.target;
    if (!t || !t.closest || !t.closest('[role="textbox"]')) return;
    touch();
  }

  // ------------------------------------------------------------- reading aloud

  // The read-aloud buttons (buttons.js) already follow the reader; the one
  // beside Send also shows a reading started by a hotkey or auto-read.
  function checkHold() {
    var h = !!document.querySelector('.cra-composer[data-state="playing"],.cra-msg[data-state="playing"],.cra-draft[data-state="playing"]');
    if (h === held) return;
    held = h;
    if (h) { dropMoments(); flow(false); }
    render();
  }

  // ------------------------------------------------------------- polling

  function wanted() { return isDark() && !document.hidden; }

  function schedule(ms) {
    if (dead || pollTimer || inflight || !wanted()) return;
    if (ms == null) ms = (!cfg.enabled || fails >= 10) ? 5000 : 1000;
    pollTimer = later(poll, ms, 'poll');
  }

  // A poll that takes longer than this counts as a failure, so polling can
  // never hang on a request that does not come back.
  var FETCH_TIMEOUT_MS = 4000;
  var reqNo = 0, abortCtl = null, abortTimer = null;

  function poll() {
    pollTimer = null;
    if (!wanted()) return;
    if (isListening()) touch();
    checkHold();                             // a button React removed is no mutation of data-state
    if (root) layout();
    var asked = stripSession();
    inflight = true;
    var mine = ++reqNo;
    var ctl = null;
    try { ctl = typeof AbortController === 'function' ? new AbortController() : null; } catch (e) { ctl = null; }
    abortCtl = ctl;
    // Settle once: the reply, the failure, or the timeout, whichever is first.
    function settled() {
      if (dead || mine !== reqNo || !inflight) return false;
      inflight = false;
      abortTimer = cancel(abortTimer);
      abortCtl = null;
      return true;
    }
    function failed() {
      if (!settled()) return;
      fails++;                               // keep the last picture
      schedule();
    }
    abortTimer = later(function () {
      abortTimer = null;
      if (ctl) { try { ctl.abort(); } catch (e) {} }
      failed();
    }, FETCH_TIMEOUT_MS, 'poll');
    var p;
    try {
      var opts = { mode: 'cors', cache: 'no-store' };
      if (ctl) opts.signal = ctl.signal;
      p = fetch(SERVER + '/live?since=' + lastId + (asked ? '&session=' + encodeURIComponent(asked) : ''), opts);
    } catch (e) { p = Promise.reject(e); }
    Promise.resolve(p).then(function (r) {
      if (!r || r.ok === false) throw new Error('bad reply');
      return r.json();
    }).then(function (j) {
      if (!settled()) return;
      fails = 0;
      run(function () { onReply(j, asked); });
      schedule();
    }, failed);
  }

  // asked: the session this poll asked for ('' for every session). An older
  // server ignores the question and answers for every session, so its state
  // and events are checked here too: another session's never play.
  function onReply(j, asked) {
    if (!j || typeof j !== 'object') return;
    var c = j.config || {};
    cfg = { enabled: c.enabled !== false, animations: c.animations !== false, dim: num(c.dim, 0) };
    xfSeen = true;
    if (!cfg.animations) dropFades();
    var events = Array.isArray(j.events) ? j.events : [];
    var top = num(j.lastId, 0);
    if (top < lastId) lastId = 0;            // the server restarted: ids began again
    if (!cfg.enabled || !isDark()) {
      hideLayer();
      if (top > lastId) lastId = top;
      return;
    }
    ensureLayer();
    var st = j.state && typeof j.state === 'object' ? j.state : null;
    if (!asked || !st || sidOf(st.session) === asked) live = st;
    layout();
    render();
    var at = num(j.now, now());
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (!ev || typeof ev.id !== 'number' || ev.id <= lastId) continue;
      lastId = ev.id;
      var age = at - num(ev.at, 0);
      if (age > STALE_MS) continue;
      if (asked ? sidOf(ev.session) !== asked : (live && ev.session && live.session && ev.session !== live.session)) continue;
      moment(ev.kind, ev.id, Math.max(0, CUE_GAP_MS - age));   // after the strip's own cue
    }
    if (top > lastId) lastId = top;
  }

  // ------------------------------------------------------------- smooth changes

  // When the status strip or a helper card gets a new picture, the panel
  // swaps it at once and its height jumps (82 px -> 50 px). Here the old
  // picture stays on top for a moment and fades out: a copy of our own,
  // fixed over the old spot (no layout shift), pointer-events none, opacity
  // and transform only. The height eases from old to new. Only for a real
  // change (another state or another height), not for each clock tick. Never
  // with reduced motion or the Animations switch off. Other images: untouched.
  var XF_MS = 300;
  var XF_EASE = 'cubic-bezier(.25,.8,.3,1)';
  var xfSeen = false;                       // a reply came, so the Animations switch is known
  var xfLast = typeof WeakMap === 'function' ? new WeakMap() : null;   // img -> last height
  var xfUndo = [];                          // put an eased picture's own styles back

  function xfKind(alt) {
    if (typeof alt !== 'string') return '';
    if (alt.indexOf('Claude status:') === 0) return 'strip';
    if (alt.indexOf('Helper: ') === 0) return 'card';
    return '';
  }
  // What counts as "another state": the strip's title (Working, Needs you,
  // Done...); a card's words without numbers and without its "Now:" line.
  function xfKey(alt) {
    if (typeof alt !== 'string') return '';
    if (xfKind(alt) === 'strip') return alt.slice(14).replace(/^\s+/, '').split(/ · |[.,]/)[0];
    return alt.replace(/ Now: [\s\S]*$/, '').replace(/[0-9]/g, '');
  }

  function onPictures(list) {
    var seen = [];
    for (var i = 0; i < list.length; i++) {
      var img = list[i].target;
      if (!img || img.tagName !== 'IMG' || seen.indexOf(img) >= 0) continue;
      if (img.classList && img.classList.contains('cra-xf')) continue;
      seen.push(img);
      var oldSrc, oldAlt, hadSrc = false, hadAlt = false;
      for (var j = i; j < list.length; j++) {
        var m = list[j];
        if (m.target !== img) continue;
        if (m.attributeName === 'src' && !hadSrc) { hadSrc = true; oldSrc = m.oldValue; }
        if (m.attributeName === 'alt' && !hadAlt) { hadAlt = true; oldAlt = m.oldValue; }
      }
      if (hadSrc) crossfade(img, oldSrc, hadAlt ? oldAlt : img.getAttribute('alt'));
    }
  }

  function crossfade(img, oldSrc, oldAlt) {
    var alt = img.getAttribute('alt') || '';
    if (!xfKind(alt) && !xfKind(oldAlt)) return;
    var src = img.getAttribute('src');
    var r = img.getBoundingClientRect();
    var oldH = (xfLast && xfLast.get(img)) || r.height;
    if (xfLast && r.height > 0 && !xfLast.get(img)) xfLast.set(img, r.height);
    if (!oldSrc || !src || oldSrc === src || !(r.width > 0) || !(oldH > 0)) return;
    if (!xfSeen || !animOK() || document.hidden || held) return;
    var keyChanged = xfKey(alt) !== xfKey(oldAlt);
    if (keyChanged) ghost(oldSrc, r);
    // Hold the old height (and width, so the box keeps its shape) until the
    // new picture is ready, then ease to its own height.
    var s = img.style;
    var saved = { height: s.height, width: s.width, transition: s.transition, objectFit: s.objectFit, objectPosition: s.objectPosition };
    function restore() {
      var k = xfUndo.indexOf(restore);
      if (k >= 0) xfUndo.splice(k, 1);
      for (var p in saved) s[p] = saved[p];
    }
    xfUndo.push(restore);
    s.transition = 'none'; s.width = r.width + 'px'; s.height = oldH + 'px';
    s.objectFit = 'contain'; s.objectPosition = '50% 0';
    function go() {
      if (dead || img.getAttribute('src') !== src || xfUndo.indexOf(restore) < 0) return;
      s.height = saved.height;
      var nh = img.getBoundingClientRect().height;   // its own new height (no paint in between)
      if (xfLast && nh > 0) xfLast.set(img, nh);
      if (!img.isConnected || !(nh > 0) || Math.abs(nh - oldH) <= 2) { restore(); return; }
      s.objectFit = nh < oldH ? 'contain' : 'cover';
      s.height = oldH + 'px';
      void img.offsetHeight;
      s.transition = 'height ' + XF_MS + 'ms ' + XF_EASE;
      s.height = nh + 'px';
      later(restore, XF_MS + 40, 'xfade');
    }
    var safety = later(function () { if (xfUndo.indexOf(restore) >= 0) restore(); }, 2000, 'xfade');
    var p = null;
    try { p = typeof img.decode === 'function' ? img.decode() : null; } catch (e) { p = null; }
    if (p && p.then) p.then(function () { cancel(safety); run(go); }, function () { cancel(safety); run(restore); });
    else later(function () { cancel(safety); go(); }, 16, 'xfade');
  }

  function ghost(src, r) {
    var g = document.createElement('img');
    g.className = 'cra-xf';
    g.setAttribute('alt', '');
    g.setAttribute('aria-hidden', 'true');
    g.setAttribute('src', src);
    var s = g.style;
    s.position = 'fixed'; s.left = r.left + 'px'; s.top = r.top + 'px';
    s.width = r.width + 'px'; s.height = r.height + 'px'; s.margin = '0';
    s.pointerEvents = 'none'; s.zIndex = '2147483000'; s.opacity = '1';
    s.willChange = 'opacity,transform';
    s.transition = 'opacity ' + XF_MS + 'ms ' + XF_EASE + ',transform ' + XF_MS + 'ms ' + XF_EASE;
    document.body.appendChild(g);
    void g.offsetWidth;
    s.opacity = '0'; s.transform = 'translateY(-2px)';
    later(function () { g.remove(); }, XF_MS + 40, 'xfade');
  }

  function dropFades() {
    while (xfUndo.length) { try { xfUndo[xfUndo.length - 1](); } catch (e) { xfUndo.pop(); } }
    try { var gs = document.querySelectorAll('img.cra-xf'); for (var i = 0; i < gs.length; i++) gs[i].remove(); } catch (e) {}
  }

  // ------------------------------------------------------------- start

  function themeChanged() {
    if (isDark()) {
      schedule(0);
    } else {
      pollTimer = cancel(pollTimer);
      hideLayer();
    }
  }

  function start() {
    // The Sessions list page has no composer and no chat: no sky there.
    if (window.IS_SESSION_LIST_ONLY === true) return;
    if (dead || !document.body) return;
    listen(document, 'input', onType, { capture: true, passive: true });
    listen(document, 'keydown', onType, { capture: true, passive: true });
    listen(document, 'visibilitychange', function () { if (!document.hidden) schedule(0); });
    listen(window, 'resize', function () { if (root) layout(); });
    listen(window, 'mousemove', onPointer, { passive: true });
    if (motionQuery && motionQuery.addEventListener) {
      listen(motionQuery, 'change', function () { if (reducedMotion()) dropFades(); render(); });
    }
    if (window.MutationObserver) {
      var mo = new MutationObserver(function () { run(themeChanged); });
      mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      watchers.push(mo);
      // pictures: the strip's and the helper cards' src (and alt), nothing else
      var pics = new MutationObserver(function (list) { run(function () { onPictures(list); }); });
      pics.observe(document.body, { attributes: true, attributeOldValue: true, subtree: true, attributeFilter: ['src', 'alt'] });
      watchers.push(pics);
      var reads = new MutationObserver(function () { run(checkHold); });
      reads.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-state'] });
      watchers.push(reads);
    }
    themeChanged();
  }

  try {
    if (window.IS_SESSION_LIST_ONLY === true) return;
    if (document.body) start();
    else listen(document, 'DOMContentLoaded', start);
  } catch (err) { die(err); }
})();
