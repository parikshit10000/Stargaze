#!/usr/bin/env python3
"""OPTIONAL, EXPERIMENTAL: put a Read-aloud button inside Claude Code's chat
input, beside the mic — and capture right-click selections for "Read aloud".

This EDITS TWO FILES of the installed Claude Code VS Code extension. Originals
are backed up beside each file (*.cra-orig) and `--revert` restores them
exactly. Every Claude Code update replaces both files and removes the button;
the companion extension re-applies this automatically when its
`claudeReadAloud.composerButton` setting is on.

    patch-composer-button.py            apply
    patch-composer-button.py --status   check
    patch-composer-button.py --revert   restore originals

Why two edits (a webview is sandboxed):
  1. webview/index.js  — appended script inserts the button next to the mic and
     posts right-click selections to the companion extension's local server.
     Appended, never spliced: an upstream reshuffle can stop it matching, but
     it cannot corrupt 4.8MB of minified code.
  2. extension.js      — the Content-Security-Policy gains one directive,
     `connect-src http://127.0.0.1:48777`. Without it the button renders but
     every click is refused: the CSP is `default-src 'none'` with no
     connect-src at all. This is a real (if small) widening of that sandbox —
     one local port — and is the entire reason this ships opt-in.

The mic is found at runtime by aria-label ("Voice dictation"), messages by
data-testid="assistant-message" — never by CSS-module class names, which are
hashes that change every rebuild.
"""
import argparse
import os
import pathlib
import re
import shutil
import sys

PORT = 48777
SERVER = f"http://127.0.0.1:{PORT}"
MARKER = "/* claude-read-aloud composer v5 */"
# Any version of our own injection. The version in MARKER is what tells an
# upgrade that the button in the file is the OLD one and has to go: appending a
# second would leave two buttons, each with its own idea of what is playing.
MARKER_ANY = "/* claude-read-aloud composer"
FOREIGN = "/* claude-tts-button"        # a different local patch of the same files
BACKUP_SUFFIX = ".cra-orig"

CSP_FIND = "h=`worker-src ${e.cspSource}`"
CSP_REPLACE = "h=`worker-src ${e.cspSource}; connect-src " + SERVER + "`"

INJECTION = MARKER + r"""
(function () {
  var SERVER = '__SERVER__';
  var SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
    ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  var CONE = '<path d="M11 5 6 9H2v6h4l5 4V5z"/>';
  // Shapes, not colours, carry the state: it must read without colour vision.
  var ICONS = {
    idle: SVG + '>' + CONE + '<path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/></svg>',
    loading: SVG + ' class="cra-spin"><circle cx="12" cy="12" r="9" stroke-opacity=".25"/>' +
      '<path d="M21 12a9 9 0 0 0-9-9"/></svg>',
    playing: SVG + '><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/>' +
      '<rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
    paused: SVG + '><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>',
    back: SVG + '><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>' +
      '<text x="12.3" y="15.6" font-size="7.5" font-weight="700" font-family="sans-serif"' +
      ' text-anchor="middle" fill="currentColor" stroke="none">10</text></svg>',
    // A speaker with a stop square where the sound waves were. Not a bare
    // square: Claude's own Stop button can sit right beside this one.
    stop: SVG + '>' + CONE + '<rect x="15.5" y="8.5" width="7" height="7" rx="1.2" fill="currentColor"/></svg>'
  };
  var NAMES = {
    composer: 'Read aloud',
    msg: 'Read this reply aloud',
    draft: 'Read my draft aloud'
  };
  var CSS_TEXT =
    '.cra-btn{cursor:pointer}' +
    '.cra-plain{background:transparent;border:0;padding:0;margin-right:6px;width:32px;height:32px;' +
      'flex:none;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;' +
      'color:var(--app-secondary-foreground,var(--vscode-foreground))}' +
    '.cra-plain:hover{color:var(--app-primary-foreground,var(--vscode-foreground));' +
      'background:var(--app-secondary-background,var(--vscode-toolbar-hoverBackground,rgba(128,128,128,.2)))}' +
    '.cra-plain.cra-draft{width:auto;padding:0 8px;gap:5px;font:inherit;font-size:12px;white-space:nowrap}' +
    '.cra-btn:focus-visible{outline:2px solid var(--vscode-focusBorder,#4c9aff);outline-offset:-2px}' +
    '.cra-btn[data-state="loading"],.cra-btn[data-state="playing"],.cra-btn[data-state="paused"],' +
      '.cra-ctl{opacity:1 !important;color:var(--app-primary-foreground,var(--vscode-foreground))}' +
    '.cra-btn[data-state="playing"],.cra-btn[data-state="paused"]' +
      '{background:var(--vscode-toolbar-activeBackground,rgba(128,128,128,.3))}' +
    '.cra-spin{animation:cra-rot .9s linear infinite;transform-origin:50% 50%}' +
    '@keyframes cra-rot{to{transform:rotate(360deg)}}' +
    '@media (prefers-reduced-motion:reduce){.cra-spin{animation-duration:3s}}' +
    // Follow-along: the word being spoken, and more faintly its sentence.
    '::highlight(cra-sentence){background-color:rgba(255,213,74,.22)}' +
    '::highlight(cra-word){background-color:#ffd54a;color:#141414}';

  function addStyles() {
    // A constructed sheet is script-made CSS, which a webview's style policy
    // does not gate; the <style> tag is the fallback where that is missing.
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS_TEXT);
      document.adoptedStyleSheets = Array.prototype.concat.call(document.adoptedStyleSheets || [], [sheet]);
      return;
    } catch (e) {}
    try {
      var s = document.createElement('style');
      var n = document.querySelector('style[nonce],script[nonce]');
      if (n && n.nonce) s.nonce = n.nonce;
      s.textContent = CSS_TEXT;
      document.head.appendChild(s);
    } catch (e) {}
  }

  function findMics() {
    // Claude Code has more than one composer (the main chat box and the
    // floating "Ask Claude to edit" editor box): decorate every mic.
    return document.querySelectorAll(
      'button[aria-label*="Voice dictation" i],' +
      'button[aria-label*="dictation" i],' +
      'button[aria-label*="Microphone" i],' +
      'button[aria-label*="record" i]');
  }

  function selectedText() {
    try {
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed) return '';
      return String(sel).trim();
    } catch (e) { return ''; }
  }

  var FURNITURE = '[data-reply-stamp],[data-answer-actions],[class*="assistantActions"]';

  // The words of one reply, without its furniture: the time stamp and the row
  // of action buttons live inside the same element and are not part of it.
  function textOf(node) {
    var t = (node.innerText || '').trim();
    var extra = node.querySelectorAll(FURNITURE);
    for (var i = 0; i < extra.length; i++) {
      var x = (extra[i].innerText || '').trim();
      if (!x) continue;
      if (t.slice(-x.length) === x) t = t.slice(0, -x.length).trim();
      else if (t.slice(0, x.length) === x) t = t.slice(x.length).trim();
    }
    return t;
  }

  // The last reply in ONE pane: the newest message that is actually on screen
  // and has words in it. A reply still streaming is empty, and a pane scrolled
  // out of view is not what anyone means by "read this".
  function replyNodeIn(root) {
    var nodes = root.querySelectorAll('[data-testid="assistant-message"]');
    for (var i = nodes.length - 1; i >= 0; i--) {
      if (!nodes[i].getClientRects().length) continue;
      if (textOf(nodes[i])) return nodes[i];
    }
    return null;
  }

  // ...and the pane is THIS button's own: walk out from the button until an
  // ancestor holds a reply. One window holds more than one conversation, and a
  // document-wide query reads whichever message sits last in the DOM.
  function lastReplyNode(btn) {
    for (var n = btn.parentElement; n && n !== document.body; n = n.parentElement) {
      var found = replyNodeIn(n);
      if (found) return found;
    }
    return replyNodeIn(document.body);
  }

  // The box the next message is typed in, for the composer this button is in.
  function draftBox(btn) {
    var form = btn.closest('form');
    return (form || document).querySelector(
      '[role="textbox"][aria-label="Message input"],[contenteditable][role="textbox"]');
  }

  function draftText(btn) {
    var box = draftBox(btn);
    return box ? (box.innerText || '').trim() : '';
  }

  function ask(route, body) {
    var opts = { mode: 'cors' };
    if (body !== undefined) { opts.method = 'POST'; opts.body = body; }
    return fetch(SERVER + route, opts);
  }

  function status() {
    return ask('/status').then(function (r) { return r.json(); }).then(function (j) {
      j.state = !j.playing ? 'idle'
        : (j.phase === 'playing' || j.phase === 'paused') ? j.phase : 'loading';
      return j;
    });
  }

  // ------------------------------------------------------------ follow-along
  //
  // The reader says which word it is on (word timings per chunk of audio, and
  // the clock time the chunk began). This finds those words on the page and
  // marks them with the CSS highlight API, which paints over text WITHOUT
  // touching the page's elements. Wrapping words in spans would fight React.

  var hl = null;
  var canMark = false;
  try { canMark = !!(window.CSS && CSS.highlights && window.Highlight); } catch (e) {}
  var userScrolledAt = 0;
  var scrolledAt = 0;

  function norm(word) {
    return String(word).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  }

  // Every word under root, in reading order, with where it sits in the page.
  function tokensOf(root, range) {
    var out = [];
    if (!root) return out;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      var pe = node.parentElement;
      if (!pe || pe.closest(FURNITURE + ',button,style,script')) continue;
      if (!pe.getClientRects().length) continue;           // folded away: never spoken
      if (range && !range.intersectsNode(node)) continue;
      var text = node.nodeValue, re = /\S+/g, m;
      while ((m = re.exec(text))) {
        var s = m.index, e = s + m[0].length;
        if (range && node === range.startContainer && e <= range.startOffset) continue;
        if (range && node === range.endContainer && s >= range.endOffset) continue;
        var n = norm(m[0]);
        if (!n) continue;
        out.push({ node: node, s: s, e: e, norm: n, end: /[.!?]["')\]]*$/.test(m[0]) });
      }
    }
    return out;
  }

  function follow(root, range, cold) {
    clearMarks();
    hl = { root: root, range: range || null, cold: !!cold, tokens: tokensOf(root, range),
           ptr: 0, chunk: -1, aligned: {}, words: null, loadingChunk: -1,
           state: 'loading', t0: 0, pos: 0, shown: -1, rebuiltAt: 0 };
  }

  // First page word at or after `from` that is spoken word `n`. A match more
  // than a couple of words ahead must be followed by the next spoken word too:
  // "the" turns up everywhere, and one false jump loses the place for good.
  function locate(n, next, from, span) {
    var toks = hl.tokens, lim = Math.min(toks.length, from + span);
    for (var k = from; k < lim; k++) {
      if (toks[k].norm !== n) continue;
      if (k - from <= 2 || !next || (toks[k + 1] && toks[k + 1].norm === next)) return k;
    }
    return -1;
  }

  // Lost, or joining a reading part-way: look as far as it takes, but trust
  // only two spoken words found side by side.
  function relocate(n, next, from) {
    var toks = hl.tokens;
    if (!next) return -1;
    for (var k = from; k < toks.length - 1; k++) {
      if (toks[k].norm === n && toks[k + 1].norm === next) return k;
    }
    return -1;
  }

  function align(words) {
    var out = [], misses = 0;
    for (var i = 0; i < words.length; i++) {
      var n = norm(words[i][0]), k = -1;
      if (n) {
        var next = i + 1 < words.length ? norm(words[i + 1][0]) : '';
        k = (hl.cold || misses >= 3) ? relocate(n, next, hl.ptr) : locate(n, next, hl.ptr, 25);
        if (k >= 0) { hl.ptr = k + 1; misses = 0; hl.cold = false; } else misses++;
      }
      out.push({ s: words[i][1], e: words[i][2], k: k });
    }
    return out;
  }

  function loadChunk(chunk) {
    if (!hl || hl.loadingChunk === chunk) return;
    if (hl.aligned[chunk]) { hl.chunk = chunk; hl.words = hl.aligned[chunk]; hl.shown = -1; return; }
    var mine = hl;
    hl.loadingChunk = chunk;
    hl.words = null;                         // the old chunk's times mean nothing now
    ask('/words?chunk=' + chunk).then(function (r) { return r.json(); }).then(function (j) {
      if (hl !== mine) return;
      mine.loadingChunk = -1;
      mine.aligned[chunk] = align(j.words || []);
      mine.chunk = chunk;
      mine.words = mine.aligned[chunk];
      mine.shown = -1;
    }).catch(function () { if (hl === mine) mine.loadingChunk = -1; });
  }

  function clearMarks() {
    if (!canMark) return;
    try { CSS.highlights.delete('cra-word'); CSS.highlights.delete('cra-sentence'); } catch (e) {}
  }

  function rangeOver(a, b) {
    var r = document.createRange();
    r.setStart(a.node, Math.min(a.s, a.node.nodeValue.length));
    r.setEnd(b.node, Math.min(b.e, b.node.nodeValue.length));
    return r;
  }

  function mark(k) {
    if (!canMark || !hl) return;
    var toks = hl.tokens, tok = toks[k];
    if (!tok) return;
    if (!tok.node.isConnected) {
      // React rebuilt the text. The words are the same words in the same
      // order, so the same positions in a fresh list still point at them.
      if (Date.now() - hl.rebuiltAt < 800) return;
      hl.rebuiltAt = Date.now();
      if (hl.root && !hl.root.isConnected) return;
      hl.tokens = tokensOf(hl.root, hl.range && hl.range.startContainer.isConnected ? hl.range : null);
      toks = hl.tokens; tok = toks[k];
      if (!tok) return;
    }
    try {
      var a = k, b = k;
      while (a > 0 && !toks[a - 1].end && k - a < 45) a--;
      while (b < toks.length - 1 && !toks[b].end && b - k < 45) b++;
      var sentence = new Highlight(rangeOver(toks[a], toks[b]));
      var word = new Highlight(rangeOver(tok, tok));
      sentence.priority = 1; word.priority = 2;
      CSS.highlights.set('cra-sentence', sentence);
      CSS.highlights.set('cra-word', word);
      keepInView(tok);
    } catch (e) {}
  }

  // Scroll with the voice, unless the reader has just scrolled somewhere
  // themselves: then the page is theirs for a few seconds.
  function keepInView(tok) {
    var now = Date.now();
    if (now - userScrolledAt < 5000 || now - scrolledAt < 1200) return;
    var el = tok.node.parentElement;
    if (!el || el.closest('[role="textbox"]')) return;
    var box = el.getBoundingClientRect();
    if (!box || (!box.height && !box.width)) return;
    if (box.top < 48 || box.bottom > window.innerHeight - 170) {
      scrolledAt = now;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function tickMarks() {
    if (!hl || !hl.words || hl.state === 'loading') return;
    var t = hl.state === 'paused' ? hl.pos : Date.now() / 1000 - hl.t0;
    var words = hl.words, k = -1;
    for (var i = 0; i < words.length; i++) {
      if (words[i].s > t) break;
      if (words[i].k >= 0) k = words[i].k;       // an unmatched word keeps the last mark
    }
    if (k >= 0 && k !== hl.shown) { hl.shown = k; mark(k); }
  }

  // ------------------------------------------------------------------ state

  // One reading at a time, so one button at a time shows it: the one that was
  // pressed. Every other button stays a plain "read aloud".
  var active = null;
  var timer = null;
  var markTimer = null;
  var startedAt = 0;
  var toggledAt = 0;
  var spoken = '';
  var ctl = { back: null, stop: null };

  function paint(b, state) {
    if (b.dataset.state === state && b.firstChild) return;
    b.dataset.state = state;
    b.innerHTML = ICONS[state] + (b.craKind === 'draft' ? '<span>Draft</span>' : '');
    // The name stays put and aria-pressed carries the state: a name that
    // changed as well would announce the state twice. The tooltip is for the
    // eye and may change.
    b.setAttribute('aria-label', NAMES[b.craKind]);
    b.setAttribute('aria-pressed', state === 'idle' ? 'false' : 'true');
    if (state === 'loading') b.setAttribute('aria-busy', 'true');
    else b.removeAttribute('aria-busy');
    b.title = state === 'playing' ? 'Pause reading'
      : state === 'paused' ? 'Resume reading'
      : state === 'loading' ? 'Getting the voice ready (click to cancel)'
      : NAMES[b.craKind];
  }

  // There is one voice, so the button beside Send is a second handle on
  // whatever is reading: it shows the same picture and pauses the same reading.
  function paintAll(state) {
    if (active) paint(active, state);
    var mates = document.querySelectorAll('.cra-composer');
    for (var i = 0; i < mates.length; i++) if (mates[i] !== active) paint(mates[i], state);
  }

  function isReading() {
    return !!active && !!active.dataset.state && active.dataset.state !== 'idle';
  }

  // Does a press on `b` mean "pause or resume what is reading"? Yes for the
  // button that started it, for the one beside Send, and for the own button
  // of the reply being read. While it plays these all show Pause, so they
  // pause, whatever is highlighted. Once paused they show Play: then a fresh
  // highlight is a request for THAT text, and anything else resumes.
  function owns(b) {
    if (!isReading()) return false;
    if (active.dataset.state === 'paused' && b.craKind !== 'draft') {
      var fresh = selectedText();
      var sel = fresh && fresh !== spoken ? window.getSelection() : null;
      if (sel && (b.craKind === 'composer' ||
                  (b.craMsg && sel.anchorNode && b.craMsg.contains(sel.anchorNode)))) return false;
    }
    if (b === active || b.craKind === 'composer') return true;
    return b.craKind === 'msg' && !!hl && !!hl.root && !!b.craMsg &&
      (b.craMsg === hl.root || b.craMsg.contains(hl.root));
  }

  // Back and Stop sit beside whichever button is reading, and only then.
  function syncControls() {
    var want = active && active.isConnected;
    var state = want ? active.dataset.state : 'idle';
    if (!want || state === 'idle') {
      if (ctl.back) ctl.back.remove();
      if (ctl.stop) ctl.stop.remove();
      ctl.back = ctl.stop = null;
      return;
    }
    if (!ctl.stop || !ctl.stop.isConnected || active.nextElementSibling !== ctl.back) {
      if (ctl.back) ctl.back.remove();
      if (ctl.stop) ctl.stop.remove();
      var base = active.className.replace(/\bcra-(composer|msg|draft)\b/g, '').trim() + ' cra-ctl';
      ctl.back = plain(base, ICONS.back, 'Go back 10 seconds', function () {
        ask('/back').catch(function () {});
      });
      ctl.stop = plain(base, ICONS.stop, 'Stop reading', stopReading);
      active.after(ctl.back, ctl.stop);
    }
    ctl.back.style.display = (state === 'playing' || state === 'paused') ? '' : 'none';
  }

  function settle() {
    paintAll('idle');
    active = null;
    spoken = '';
    if (timer) { clearInterval(timer); timer = null; }
    if (markTimer) { clearInterval(markTimer); markTimer = null; }
    hl = null;
    clearMarks();
    syncControls();
  }

  // React rebuilds these buttons constantly, including mid-reading. Find the
  // one that now stands where the pressed one stood.
  function heir(old) {
    if (old.craKind === 'msg' && old.craMsg && old.craMsg.isConnected) {
      return old.craMsg.querySelector('.cra-msg');
    }
    return document.querySelector(old.craKind === 'draft' ? '.cra-draft' : '.cra-composer');
  }

  // While a reading runs the buttons follow the reader, not a timer of their
  // own: the two would part company, and the next click would do the wrong
  // one of the things it can do.
  function watch() {
    if (!markTimer) markTimer = setInterval(tickMarks, 50);
    if (timer) return;
    timer = setInterval(function () {
      status().then(function (j) {
        // Until its replacement exists, keep hold of the old button: letting
        // go here is how a rebuilt button would forget it was reading.
        if (active && !active.isConnected) active = heir(active) || active;
        if (j.state === 'idle') {
          // The server answers "idle" for an instant before a reading it was
          // just asked for has started. That is not the end of the reading.
          if (Date.now() - startedAt < 1500) return;
          settle();
          return;
        }
        // A click on pause shows at once; do not let an answer that was already
        // on its way put the old picture back for a blink.
        var settled = Date.now() - toggledAt > 600;
        if (active && settled) paintAll(j.state);
        syncControls();
        if (hl && settled) {
          hl.state = j.state;
          if (typeof j.t0 === 'number') hl.t0 = j.t0;
          if (typeof j.pos === 'number') hl.pos = j.pos;
          if (typeof j.chunk === 'number' && j.chunk !== hl.chunk && j.state !== 'loading') loadChunk(j.chunk);
        }
      }).catch(settle);
    }, 300);
  }

  function unreachable(b) {
    settle();
    paint(b, 'idle');
    b.title = 'Read-aloud is not listening. Is the claude-read-aloud-button ' +
      'extension installed, with its composerButton setting on?';
  }

  function speak(b, text, root, range) {
    if (active && active !== b) paint(active, 'idle');
    active = b;
    spoken = text;
    startedAt = Date.now();
    paintAll('loading');                     // seconds of silence follow: show them
    syncControls();
    follow(root, range, false);
    ask('/speak', text).then(watch).catch(function () { unreachable(b); });
  }

  function stopReading() {
    settle();
    ask('/stop').catch(function () {});
  }

  function click(b) {
    if (owns(b)) {
      // A button on the reading is its pause button. While the voice is
      // still being fetched there is nothing to pause, so it cancels.
      var state = active.dataset.state;
      if (state === 'loading') { stopReading(); return; }
      toggledAt = Date.now();
      paintAll(state === 'playing' ? 'paused' : 'playing');
      if (hl) {
        var nowS = Date.now() / 1000;
        if (state === 'playing') hl.pos = nowS - hl.t0;      // freeze the mark here
        else hl.t0 = nowS - hl.pos;                          // and carry on from it
        hl.state = active.dataset.state;
      }
      ask('/toggle').catch(function () {});
      return;
    }

    if (b.craKind === 'msg') {
      // A reply's own button reads that reply, whatever else is playing. A
      // highlight inside the reply narrows it to the highlighted part.
      var part = selectedText();
      var sel = part && window.getSelection();
      if (part && sel.anchorNode && b.craMsg.contains(sel.anchorNode)) {
        speak(b, part, b.craMsg, sel.getRangeAt(0).cloneRange());
      } else {
        var whole = textOf(b.craMsg);
        if (whole) speak(b, whole, b.craMsg, null);
      }
      return;
    }

    if (b.craKind === 'draft') {
      var draft = draftText(b);
      if (draft) speak(b, draft, draftBox(b), null);
      return;
    }

    var highlighted = selectedText();
    if (highlighted) {
      // A highlight always wins, and always interrupts: someone who highlights
      // a paragraph and presses play is asking for THAT, now.
      var r = window.getSelection().getRangeAt(0).cloneRange();
      var top = r.commonAncestorContainer;
      speak(b, highlighted, top.nodeType === 1 ? top : top.parentElement, r);
      return;
    }
    var reply = lastReplyNode(b);
    if (!reply) {
      // Nothing here to read. Never fall back to "the newest transcript on
      // this machine": on a busy one that is another project's session.
      b.title = 'Nothing to read in this conversation yet.';
      return;
    }
    speak(b, textOf(reply), reply, null);
  }

  // A reading this page did not start (a hotkey, the status bar, auto-read):
  // show it on the composer button and follow along in the newest reply.
  function adopt(b, j) {
    if (active || !b || !b.isConnected) return;
    active = b;
    startedAt = 0;
    paintAll(j.state);
    follow(lastReplyNode(b), null, true);
    watch();
  }

  // Right-click: stash the selection so the extension's context-menu item
  // ("Read aloud") can ask its server to speak it. Fire-and-forget.
  document.addEventListener('contextmenu', function () {
    var s = selectedText();
    if (s) ask('/selection', s).catch(function () {});
  }, true);
  document.addEventListener('wheel', function () { userScrolledAt = Date.now(); }, { capture: true, passive: true });
  document.addEventListener('touchmove', function () { userScrolledAt = Date.now(); }, { capture: true, passive: true });

  // ---------------------------------------------------------------- buttons

  function guard(b, onClick) {
    // The composer focuses its textbox on mousedown; swallow it so clicking
    // a button neither steals the caret NOR collapses the selection.
    b.addEventListener('mousedown', function (e) {
      e.preventDefault();
      e.stopPropagation();
    });
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  function plain(className, icon, name, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.innerHTML = icon;
    b.title = name;
    b.setAttribute('aria-label', name);
    return guard(b, onClick);
  }

  function make(kind, className) {
    var b = document.createElement('button');
    b.type = 'button';
    b.craKind = kind;
    b.className = className;
    paint(b, 'idle');
    return guard(b, function () { click(b); });
  }

  function ensureComposer(anchor, beside) {
    if (!anchor || !anchor.parentElement) return;
    var wrap = anchor.parentElement;
    var b = wrap.querySelector('.cra-composer');
    if (!b) {
      // The mic wrapper is absolutely positioned with no layout of its own, so
      // a second child stacks ABOVE the mic instead of sitting beside it.
      if (!beside && getComputedStyle(wrap).display !== 'flex') {
        wrap.style.display = 'flex';
        wrap.style.alignItems = 'center';
      }
      // Beside the mic, wear the mic's own classes so the theme dresses both.
      // Beside Send, do not: Send is a filled, coloured button.
      b = make('composer', (beside ? 'cra-plain' : anchor.className) + ' cra-btn cra-composer');
      wrap.insertBefore(b, anchor);
    }
    // "Read my draft" exists only while there is a draft to read.
    var d = wrap.querySelector('.cra-draft');
    var has = draftText(b).length > 1;
    if (!d && has) {
      d = make('draft', 'cra-plain cra-btn cra-draft');
      wrap.insertBefore(d, b);
    }
    if (d) d.style.display = (has || d === active) ? '' : 'none';
  }

  // One speaker per reply, in the reply's own row of actions beside Copy, so
  // any earlier reply can be read, not only the latest.
  function ensureReply(row) {
    if (row.querySelector('.cra-msg')) return;
    var msg = row.closest('[data-testid="assistant-message"]');
    if (!msg) return;
    // Wear the Copy button's classes: same size, same hover, and the same
    // rule for when the row shows (always on the newest reply, on hover above).
    var model = row.querySelector('button[class*="copyResponseButton"]');
    var b = make('msg', (model ? model.className : 'cra-plain') + ' cra-btn cra-msg');
    b.craMsg = msg;
    row.appendChild(b);
    if (active && active.craKind === 'msg' && active.craMsg === msg && !active.isConnected) {
      paint(b, active.dataset.state || 'playing');
      active = b;
      syncControls();
    }
  }

  function ensure() {
    var mics = findMics();
    if (mics.length) {
      mics.forEach(function (m) { ensureComposer(m, false); });
    } else {
      // No mic: Claude Code hides it unless voice dictation is available (it
      // needs a claude.ai sign-in). Sit beside the composer's Send instead.
      document.querySelectorAll('form button[type="submit"][class*="sendButton"]')
        .forEach(function (s) { ensureComposer(s, true); });
    }
    document.querySelectorAll('[data-testid="assistant-message"] [class*="assistantActions"]')
      .forEach(ensureReply);
  }

  // React re-renders constantly, and a streaming reply mutates the page many
  // times a second: look again after changes, but at most five times a second.
  var queued = false;
  function soon() {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; ensure(); }, 200);
  }

  function start() {
    addStyles();
    try { new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true }); } catch (e) {}
    document.addEventListener('input', soon, true);
    ensure();
    setInterval(function () {
      ensure();
      // Notice a reading that began somewhere else.
      if (!active && !document.hidden) {
        status().then(function (j) {
          if (j.state !== 'idle') adopt(document.querySelector('.cra-composer'), j);
        }).catch(function () {});
      }
    }, 2000);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
""".replace("__SERVER__", SERVER)


def find_extension() -> pathlib.Path:
    override = os.environ.get("CLAUDE_CODE_EXT_DIR")
    if override:
        p = pathlib.Path(override)
        if (p / "webview" / "index.js").exists():
            return p
        sys.exit(f"CLAUDE_CODE_EXT_DIR does not look like the extension: {p}")
    home = pathlib.Path.home()
    candidates: list[pathlib.Path] = []
    for base in (home / ".cursor" / "extensions",
                 home / ".vscode" / "extensions",
                 home / ".vscode-insiders" / "extensions",
                 home / ".vscode-server" / "extensions"):
        candidates += sorted(base.glob("anthropic.claude-code-*"))
    candidates = [c for c in candidates if (c / "webview" / "index.js").exists()]
    if not candidates:
        sys.exit("No Claude Code VS Code extension found. Is it installed?")
    return candidates[-1]          # highest version wins


def backup(p: pathlib.Path) -> None:
    b = p.with_suffix(p.suffix + BACKUP_SUFFIX)
    if not b.exists():
        shutil.copy2(p, b)


def status(ext: pathlib.Path) -> int:
    wv = (ext / "webview/index.js").read_text(encoding="utf-8", errors="replace")
    ej = (ext / "extension.js").read_text(encoding="utf-8", errors="replace")
    print(f"extension : {ext}")
    injected = ("yes" if MARKER in wv
                else "an older version — re-apply" if MARKER_ANY in wv else "NO")
    print(f"  button injected : {injected}")
    print(f"  csp widened     : {'yes' if SERVER in ej else 'NO'}")
    if FOREIGN in wv or FOREIGN in ej:
        print("  WARNING: a different patch of these files is present "
              "(claude-tts-button). Revert it with its own tool before applying this one.")
        return 2
    return 0 if (MARKER in wv and SERVER in ej) else 1


def apply(ext: pathlib.Path) -> None:
    wv_path, ej_path = ext / "webview/index.js", ext / "extension.js"
    wv = wv_path.read_text(encoding="utf-8", errors="replace")
    ej = ej_path.read_text(encoding="utf-8", errors="replace")

    if FOREIGN in wv or FOREIGN in ej:
        sys.exit("A different patch of these files is present (claude-tts-button). "
                 "Revert it with its own tool first — two injections would fight.")

    if SERVER in ej:
        print("  csp     : already widened")
    elif CSP_FIND in ej:
        backup(ej_path)
        ej_path.write_text(ej.replace(CSP_FIND, CSP_REPLACE, 1), encoding="utf-8")
        print("  csp     : widened (connect-src added)")
    else:
        # Fall back to any worker-src template if the variable was renamed.
        m = re.search(r"`worker-src \$\{[A-Za-z_$][\w$]*\.cspSource\}`", ej)
        if not m:
            sys.exit("  csp     : anchor not found — Claude Code's CSP layout changed. "
                     "Not applying half a patch; please file an issue.")
        backup(ej_path)
        new = m.group(0)[:-1] + "; connect-src " + SERVER + "`"
        ej_path.write_text(ej.replace(m.group(0), new, 1), encoding="utf-8")
        print(f"  csp     : widened via fallback anchor")

    if MARKER in wv:
        print("  webview : already injected")
    else:
        b = wv_path.with_suffix(wv_path.suffix + BACKUP_SUFFIX)
        if MARKER_ANY in wv:
            # Start from the pristine file rather than cutting the old block
            # out of 5MB of minified code by hand.
            if not b.exists():
                sys.exit("  webview : an older button is injected but its backup is "
                         "gone — reinstall Claude Code, then run this again.")
            wv = b.read_text(encoding="utf-8", errors="replace")
            print("  webview : older button removed")
        backup(wv_path)
        wv_path.write_text(wv.rstrip() + "\n;" + INJECTION, encoding="utf-8")
        print("  webview : button injected")


def revert(ext: pathlib.Path) -> None:
    for rel in ("webview/index.js", "extension.js"):
        p = ext / rel
        b = p.with_suffix(p.suffix + BACKUP_SUFFIX)
        if b.exists():
            shutil.copy2(b, p)
            print(f"  restored {rel}")
        else:
            print(f"  no backup for {rel} (nothing to revert)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--revert", action="store_true")
    ap.add_argument("--status", action="store_true")
    args = ap.parse_args()

    ext = find_extension()
    if args.status:
        sys.exit(status(ext))
    if args.revert:
        print(f"reverting {ext.name}")
        revert(ext)
        print("Done. Reload VS Code.")
    else:
        print(f"patching {ext.name}")
        apply(ext)
        print("\nDone. Reload VS Code: Ctrl+Shift+P → Developer: Reload Window")


if __name__ == "__main__":
    main()
