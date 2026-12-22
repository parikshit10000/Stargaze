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
    draft: 'Read my draft aloud',
    plan: 'Read this plan aloud'
  };
  var CSS_TEXT =
    '.cra-btn{cursor:pointer}' +
    '.cra-plain{background:transparent;border:0;padding:0;margin-right:6px;width:32px;height:32px;' +
      'flex:none;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;' +
      'color:var(--app-secondary-foreground,var(--vscode-foreground))}' +
    '.cra-plain:hover{color:var(--app-primary-foreground,var(--vscode-foreground));' +
      'background:var(--app-secondary-background,var(--vscode-toolbar-hoverBackground,rgba(128,128,128,.2)))}' +
    '.cra-plain.cra-draft{width:auto;padding:0 8px;gap:5px;font:inherit;font-size:13px;white-space:nowrap}' +
    // The plan tab has no composer: the speaker sits in a small bar of its own.
    '.cra-planbar{position:fixed;right:16px;bottom:16px;z-index:101;display:flex;gap:2px;padding:4px;' +
      'border-radius:8px;background:var(--vscode-editorWidget-background,#252526);' +
      'border:1px solid var(--vscode-widget-border,rgba(128,128,128,.4))}' +
    '.cra-planbar .cra-plain{margin:0}' +
    '.cra-btn:focus-visible{outline:2px solid var(--vscode-focusBorder,#4c9aff);outline-offset:-2px}' +
    '.cra-btn[data-state="loading"],.cra-btn[data-state="playing"],.cra-btn[data-state="paused"],' +
      '.cra-ctl{opacity:1 !important;color:var(--app-primary-foreground,var(--vscode-foreground))}' +
    '.cra-btn[data-state="playing"],.cra-btn[data-state="paused"]' +
      '{background:var(--vscode-toolbar-activeBackground,rgba(128,128,128,.3))}' +
    '.cra-spin{animation:cra-rot .9s linear infinite;transform-origin:50% 50%}' +
    '@keyframes cra-rot{to{transform:rotate(360deg)}}' +
    '@media (prefers-reduced-motion:reduce){.cra-spin{animation:none}}' +
    // Follow-along: the word being spoken, and more faintly its sentence.
    '::highlight(cra-sentence){background-color:rgba(255,213,74,.22)}' +
    '::highlight(cra-word){background-color:#ffd54a;color:#141414}' +
    // Read from here: one button that follows the mouse from paragraph to paragraph.
    '.cra-here{position:fixed;z-index:60;width:28px;height:28px;margin:0;' +
      'background:var(--vscode-editorWidget-background,#252526);' +
      'border:1px solid var(--vscode-widget-border,rgba(128,128,128,.4))}' +
    // Reading options: a small sheet above the "Aa" button.
    '.cra-aa{width:auto;min-width:32px;padding:0 6px;font:inherit;font-size:14px;font-weight:600}' +
    // Always read aloud: a switch, so its place and its knob say on or off without colour.
    '.cra-always{width:auto;padding:0 6px;gap:5px}' +
    '.cra-always i{position:relative;width:26px;height:14px;border-radius:7px;box-sizing:border-box;' +
      'border:1.5px solid currentColor;transition:background-color .15s}' +
    '.cra-always i::after{content:"";position:absolute;top:1.5px;left:2px;width:8px;height:8px;border-radius:50%;' +
      'background:currentColor;transition:transform .15s}' +
    '.cra-always[aria-checked="true"] i{background:#ffd54a;border-color:#ffd54a}' +
    '.cra-always[aria-checked="true"] i::after{background:#141414;transform:translateX(11px)}' +
    '@media (prefers-reduced-motion:reduce){.cra-always i,.cra-always i::after{transition:none}}' +
    '.cra-sheet{position:fixed;z-index:102;padding:12px 14px;border-radius:10px;display:grid;gap:10px;' +
      'font-size:14px;color:var(--app-primary-foreground,var(--vscode-foreground));' +
      'background:var(--vscode-editorWidget-background,#252526);' +
      'border:1px solid var(--vscode-widget-border,rgba(128,128,128,.4));box-shadow:0 6px 24px rgba(0,0,0,.4)}' +
    '.cra-sheet{max-width:calc(100vw - 16px);box-sizing:border-box}' +
    '.cra-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}' +
    '.cra-row>span{width:76px}' +
    '.cra-opt{cursor:pointer;min-width:44px;height:30px;padding:0 10px;border-radius:6px;font:inherit;color:inherit;' +
      'background:transparent;border:1px solid var(--vscode-widget-border,rgba(128,128,128,.4))}' +
    '.cra-opt:disabled{opacity:.45;cursor:default}' +
    '.cra-opt[aria-pressed="true"]{border-color:#ffd54a;box-shadow:inset 0 0 0 1px #ffd54a;font-weight:700}' +
    // Focus: the paragraph being read stays bright, the rest of that reply steps back.
    '[data-cra-focus] :is(p,li,h1,h2,h3,h4,h5,h6,pre,table,blockquote)' +
      '{transition:opacity .3s}' +
    '[data-cra-focus="on"] :is(p,li,h1,h2,h3,h4,h5,h6,pre,table,blockquote)' +
      ':not([data-cra-now]):not(:has([data-cra-now])):not([data-cra-now] *):not(:is(li,blockquote) *){opacity:.5}' +
    // Easy read: bigger words, more room between lines, letters and words, shorter lines.
    'body[data-cra-easy] [data-testid="assistant-message"] :is(p,li,h1,h2,h3,h4,h5,h6),' +
    'body[data-cra-easy] #content :is(p,li,h1,h2,h3,h4,h5,h6)' +
      '{line-height:1.8;letter-spacing:.02em;word-spacing:.08em;max-width:66ch}' +
    'body[data-cra-easy] [data-testid="assistant-message"] :is(p,li):not(li *),' +
    'body[data-cra-easy] #content :is(p,li):not(li *){font-size:1.15em}' +
    '@media (prefers-reduced-motion:reduce){[data-cra-focus] *{transition:none!important}}';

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

  // The plan tab's rendered plan. Its page is told apart from the chat panel by
  // the Add Comment box it carries.
  function planRoot() {
    return document.getElementById('comment-btn') && document.getElementById('content');
  }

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

  function ask(route, body, type) {
    var opts = { mode: 'cors' };
    if (body !== undefined) { opts.method = 'POST'; opts.body = body; }
    if (type) opts.headers = { 'Content-Type': type };
    return fetch(SERVER + route, opts);
  }

  // Which chat this page shows: its id, from the panel's own state. '' in a new
  // chat with no message yet, or where the panel is built another way.
  var chatId = '', chatAt = 0;
  function chat() {
    if (Date.now() - chatAt < 1000) return chatId;
    chatAt = Date.now();
    var id = '';
    try {
      var el = document.querySelector('form') || document.querySelector('[role="textbox"]');
      var key = el && Object.keys(el).find(function (k) { return k.indexOf('__reactFiber$') === 0; });
      for (var f = key && el[key], n = 0; f && !id && n < 200; f = f.return, n++) {
        var s = f.memoizedProps && f.memoizedProps.session;
        var v = s && s.sessionId;
        if (v && typeof v === 'object') v = v.value;
        if (typeof v === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(v)) id = v;
      }
    } catch (e) { /* not that kind of page */ }
    if (id !== chatId) {
      chatId = id;
      if (id && early !== null && early.box === document.querySelector('form')) { var on = early.on; early = null; setOption('auto', on); }
      else if (id) { early = null; alwaysAt = 0; setTimeout(loadOptions, 0); }     // another chat, its own switch
    }
    return chatId;
  }
  var early = null;                          // switched before the chat had an id
  function forChat(route) { var c = chat(); return c ? route + '?chat=' + c : route; }

  function status() {
    return ask(forChat('/status')).then(function (r) { return r.json(); }).then(function (j) {
      j.state = !j.playing ? 'idle'
        : (j.phase === 'playing' || j.phase === 'paused') ? j.phase : 'loading';
      // Switched somewhere else: another tab, the status bar, the terminal.
      if (typeof j.auto === 'boolean' && early === null && j.auto !== options.auto && Date.now() - alwaysAt > 3000) applyOptions({ auto: j.auto });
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

  // --- which message is being read
  //
  // A reading this tab did not start (auto-read, the queue, another tab) may
  // not be in this chat at all. The reader says its opening words (`head`);
  // only a reply that holds them is marked. No match: mark nothing.

  // The words speech adds that the page does not show.
  function spokenWords(head) {
    var text = String(head).replace(/\(code omitted\)/g, ' ').replace(/A table with \d+ rows is on screen\./g, ' ').replace(/(^|\s)link(?=$|[\s.,;:!?)])/g, ' ');
    var out = text.split(/[\s_]+/).map(norm).filter(Boolean);
    if (String(head).length >= 300 && out.length < 12) out.pop();     // cut mid-word
    return out.slice(0, 12);
  }

  // One reply's words as they would be heard: file names split at "_", code
  // blocks left out, as speech leaves them out. A small table is read aloud, a
  // big one only named: `tables` says which way to look at them.
  function pageWords(node, tables) {
    var out = [];
    tokensOf(node).forEach(function (t) {
      if (t.node.parentElement.closest(tables ? 'pre' : 'pre,table')) return;
      t.node.nodeValue.slice(t.s, t.e).split('_').forEach(function (part) {
        var n = norm(part);
        if (n) out.push(n);
      });
    });
    return out;
  }

  // Are `want` in `have`, in order? Page words may be skipped (speech drops
  // file names), but not a whole page of them. Very short openings ("Done.")
  // turn up anywhere, so those must be exactly how the reply begins.
  function holds(have, want) {
    if (want.length < 4) return want.every(function (w, i) { return have[i] === w; });
    for (var start = have.indexOf(want[0]); start >= 0; start = have.indexOf(want[0], start + 1)) {
      var at = start, i = 1;
      for (; i < want.length; i++) {
        var next = have.indexOf(want[i], at + 1);
        if (next < 0 || next - at > 40) break;
        at = next;
      }
      if (i === want.length) return true;
    }
    return false;
  }

  function replyFor(head) {
    if (!head) return null;
    var nodes = Array.prototype.slice.call(document.querySelectorAll('[data-testid="assistant-message"]'));
    if (planRoot()) nodes.push(planRoot());
    // A queued reply from another chat is announced first: "From <chat>. ".
    var tries = [head, head.replace(/^From [^.]{1,40}\. /, '')];
    for (var t = 0; t < tries.length; t++) {
      var want = spokenWords(tries[t]);
      if (!want.length) continue;
      for (var i = nodes.length - 1; i >= 0; i--) {
        if (holds(pageWords(nodes[i], false), want)) return nodes[i];
        if (nodes[i].querySelector('table') && holds(pageWords(nodes[i], true), want)) return nodes[i];
      }
    }
    return null;
  }

  function retarget(head) {
    follow(replyFor(head), null, true);
    hl.head = head;
    hl.adopted = true;
    hl.matchedAt = Date.now();
    changed = false;
  }
  var changed = true;                        // has the page changed since the last search?

  // Keep the mark on the message being read. A reading this tab started knows
  // its own text; the first opening words seen are its own. If they change,
  // another reading has taken over (the queue, another tab): match again.
  function checkTarget(head) {
    var said = typeof head === 'string' && head ? head : null;
    if (!said) return;
    if (hl.head === undefined) { hl.head = said; return; }
    if (hl.head !== said) { retarget(said); return; }
    // Not found yet, or the panel rebuilt it: look again once it has changed, once a second.
    if (hl.adopted && changed && !(hl.root && hl.root.isConnected) && Date.now() - hl.matchedAt > 1000) retarget(said);
  }

  function follow(root, range, cold) {
    clearMarks();
    clearFocus();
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
      focusOn(tok);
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
      var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    }
  }

  // --- focus: dim what is not being read, inside the reply being read only
  var BLOCKS = 'p,li,h1,h2,h3,h4,h5,h6,pre,table,blockquote';
  var focus = { root: null, now: null };

  function clearFocus() {
    if (focus.root) focus.root.removeAttribute('data-cra-focus');
    if (focus.now) focus.now.removeAttribute('data-cra-now');
    focus.root = focus.now = null;
  }

  // Lifts while paused, and for a few seconds after a scroll: then the page is the reader's.
  function syncFocus() {
    if (!focus.root) return;
    var on = options.focus && hl && hl.state === 'playing' && Date.now() - userScrolledAt > 5000;
    if (focus.root.getAttribute('data-cra-focus') !== (on ? 'on' : 'off')) {
      focus.root.setAttribute('data-cra-focus', on ? 'on' : 'off');
    }
  }

  function focusOn(tok) {
    var block = tok.node.parentElement && tok.node.parentElement.closest(BLOCKS);
    var root = hl && hl.root;
    if (!block || !root || !root.contains(block) || block === root) { clearFocus(); return; }
    if (focus.root !== root || focus.now !== block) {
      if (focus.root && focus.root !== root) focus.root.removeAttribute('data-cra-focus');
      if (focus.now) focus.now.removeAttribute('data-cra-now');
      focus.root = root; focus.now = block;
      block.setAttribute('data-cra-now', '');
    }
    syncFocus();
  }

  function tickMarks() {
    syncFocus();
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
    paintOwn(state);
  }

  // The reply being read has a speaker of its own: it is a handle on the same reading too.
  var own = null;
  function paintOwn(state) {
    var b = hl && hl.root && active ? hl.root.querySelector('.cra-msg') : null;
    // A highlight over several replies is none of theirs.
    if (b && !(b.craMsg && (b.craMsg === hl.root || b.craMsg.contains(hl.root)))) b = null;
    if (own && own !== b && own !== active) paint(own, 'idle');
    own = b;
    if (b && b !== active) paint(b, state);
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
      var base = active.className.replace(/\bcra-(composer|msg|draft|plan)\b/g, '').trim() + ' cra-ctl';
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
    if (own) paint(own, 'idle');
    own = active = null;
    spoken = '';
    if (timer) { clearInterval(timer); timer = null; }
    if (markTimer) { clearInterval(markTimer); markTimer = null; }
    hl = null;
    clearMarks();
    clearFocus();
    syncControls();
  }

  // React rebuilds these buttons constantly, including mid-reading. Find the
  // one that now stands where the pressed one stood.
  function heir(old) {
    if (old.craKind === 'msg' && old.craMsg && old.craMsg.isConnected) {
      return old.craMsg.querySelector('.cra-msg');
    }
    return document.querySelector(old.craKind === 'draft' ? '.cra-draft'
      : old.craKind === 'plan' ? '.cra-plan' : '.cra-composer');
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
          checkTarget(j.head);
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
    follow(root, range, false);
    hl.toEnd = !range;                       // a highlighted part is read as it is, never more
    paintAll('loading');                     // seconds of silence follow: show them
    syncControls();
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

    if (b.craKind === 'msg' || b.craKind === 'plan') {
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
  // show it on the composer button, and follow along only in the reply it reads.
  function adopt(b, j) {
    if (active || !b || !b.isConnected) return;
    active = b;
    startedAt = 0;
    paintAll(j.state);
    retarget(typeof j.head === 'string' && j.head ? j.head : null);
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

  // --------------------------------------------------- reading options (Aa)

  // `auto`: reads each reply by itself. Read: All / Short shapes only that, so it is off without it.
  var options = { speed: 1, length: 'full', easyRead: false, focus: true, auto: true };
  var sheet = null;
  var alwaysAt = 0;                          // when the switch was last pressed here

  function paintAlways() {
    document.querySelectorAll('.cra-always').forEach(function (b) {
      var name = options.auto ? 'Always read aloud is on in this chat. Click to turn it off here'
        : 'Always read aloud is off in this chat. Click to turn it on here';
      if (b.title === name) return;
      b.title = name;
      b.setAttribute('aria-label', 'Always read aloud');
      b.setAttribute('aria-checked', String(options.auto));
    });
  }

  function applyOptions(j) {
    if (!j) return;
    ['speed', 'length', 'easyRead', 'focus', 'auto'].forEach(function (k) {
      if (typeof j[k] === typeof options[k]) options[k] = j[k];
    });
    if (options.easyRead) document.body.setAttribute('data-cra-easy', '');
    else document.body.removeAttribute('data-cra-easy');
    if (!options.focus) clearFocus();
    paintSheet();
    paintAlways();
  }

  function loadOptions() {
    return ask(forChat('/reading-options')).then(function (r) { return r.ok ? r.json() : null; })
      .then(applyOptions).catch(function () {});
  }

  function setOption(key, value) {
    var was = options[key], change = {};
    change[key] = value;
    applyOptions(change);                    // show it at once
    if (chat()) change.chat = chatId;
    else if (key === 'auto') { early = { on: value, box: document.querySelector('form') }; return; }
    ask('/reading-options', JSON.stringify(change), 'application/json').then(function (r) {
      if (!r.ok) throw new Error('refused');
      return r.json();
    }).then(function (j) {
      applyOptions(j);
      // A new speed is heard from the paragraph being read, not next time.
      if (key === 'speed' && value !== was && active && active.dataset.state === 'playing' && hl && hl.toEnd && focusBlock()) {
        readFrom(hl.root, focusBlock(), active);
      }
    }).catch(function () { change[key] = was; applyOptions(change); });
  }

  // Where the voice is now, whether or not dimming is on.
  function focusBlock() {
    var tok = hl && hl.root && hl.tokens && hl.tokens[hl.shown];
    var block = tok && tok.node.parentElement && tok.node.parentElement.closest(BLOCKS);
    return block && hl.root.contains(block) ? block : null;
  }

  var ROWS = [
    ['Speed', 'speed', [[0.75, '0.75\u00d7'], [1, '1\u00d7'], [1.25, '1.25\u00d7'], [1.5, '1.5\u00d7']]],
    ['Read', 'length', [['full', 'All of it'], ['short', 'Short']]],
    ['Text', 'easyRead', [[false, 'Normal'], [true, 'Easy read']]],
    ['Focus', 'focus', [[true, 'On'], [false, 'Off']]]
  ];

  function paintSheet() {
    if (!sheet) return;
    var opts = sheet.querySelectorAll('.cra-opt');
    for (var i = 0; i < opts.length; i++) {
      var off = opts[i].craKey === 'length' && !options.auto;
      opts[i].disabled = off;
      opts[i].title = off ? 'Turn auto-read on first' : opts[i].getAttribute('aria-label');
      opts[i].setAttribute('aria-pressed', String(!off && options[opts[i].craKey] === opts[i].craValue));
    }
  }

  function closeSheet() {
    if (sheet) sheet.remove();
    sheet = null;
  }

  function toggleSheet(b) {
    if (sheet) { closeSheet(); return; }
    sheet = document.createElement('div');
    sheet.className = 'cra-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Reading options');
    ROWS.forEach(function (row) {
      var line = document.createElement('div'), name = document.createElement('span');
      line.className = 'cra-row';
      name.textContent = row[0];
      line.appendChild(name);
      row[2].forEach(function (o) {
        var opt = plain('cra-opt', '', row[0] + ': ' + o[1], function () { setOption(row[1], o[0]); });
        opt.textContent = o[1];
        opt.craKey = row[1]; opt.craValue = o[0];
        line.appendChild(opt);
      });
      sheet.appendChild(line);
    });
    document.body.appendChild(sheet);
    var at = b.getBoundingClientRect();
    sheet.style.left = Math.max(8, at.right - sheet.offsetWidth) + 'px';
    sheet.style.bottom = Math.max(8, window.innerHeight - at.top + 6) + 'px';
    paintSheet();
    loadOptions();
  }

  document.addEventListener('mousedown', function (e) {
    if (sheet && !sheet.contains(e.target) && !(e.target.closest && e.target.closest('.cra-aa'))) closeSheet();
  }, true);
  document.addEventListener('keydown', function (e) { if (sheet && e.key === 'Escape') closeSheet(); }, true);

  // --------------------------------------------------------- read from here

  // The reply's words from `block` to its end: that block and the ones after it.
  function textFrom(root, block) {
    var said = [], last = null, all = root.querySelectorAll(BLOCKS), begun = false;
    for (var i = 0; i < all.length; i++) {
      if (all[i] === block) begun = true;
      if (!begun || (last && last.contains(all[i])) || all[i].closest(FURNITURE)) continue;
      last = all[i];
      var t = (last.innerText || '').trim();
      if (t) said.push(t);
    }
    return said.join('\n\n');
  }

  function readFrom(root, block, b) {
    var text = textFrom(root, block);
    if (!text || !b) return;
    var range = document.createRange();
    range.setStartBefore(block);
    range.setEnd(root, root.childNodes.length);
    speak(b, text, root, range);
    hl.toEnd = true;
  }

  var here = null, hereBlock = null, hereRoot = null;

  function hideHere() {
    if (here) here.style.display = 'none';
    hereBlock = hereRoot = null;
  }

  function ownButton(root) {
    return root === planRoot() ? document.querySelector('.cra-plan') : root.querySelector('.cra-msg');
  }

  function showHere(e) {
    var t = e.target;
    if (!t || !t.closest || (here && here.contains(t))) return;
    var root = t.closest('[data-testid="assistant-message"]');
    if (!root && planRoot() && planRoot().contains(t)) root = planRoot();
    var block = root && !t.closest(FURNITURE) && t.closest('p,li,h1,h2,h3,h4,h5,h6,blockquote');
    // The gutter between the paragraph and the button belongs to neither: leave the button up.
    if (!block) { if (!root) hideHere(); return; }
    if (block === hereBlock || !root.contains(block) || !ownButton(root)) return;
    if (!here || !here.isConnected) {
      here = plain('cra-plain cra-btn cra-here', ICONS.idle, 'Read from here', function () {
        if (hereBlock && hereBlock.isConnected) readFrom(hereRoot, hereBlock, ownButton(hereRoot));
        hideHere();
      });
      here.addEventListener('mouseup', function (ev) { ev.stopPropagation(); });
      document.body.appendChild(here);
    }
    hereBlock = block; hereRoot = root;
    var box = block.getBoundingClientRect();
    here.style.left = Math.max(2, box.left - 36) + 'px';
    here.style.top = Math.max(2, box.top - 3) + 'px';
    here.style.display = '';
  }
  document.addEventListener('mouseover', showHere, { capture: true, passive: true });
  document.addEventListener('scroll', hideHere, { capture: true, passive: true });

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
    if (!wrap.querySelector('.cra-aa')) {
      var aa = plain('cra-plain cra-btn cra-aa', 'Aa', 'Reading options', function () { toggleSheet(aa); });
      wrap.insertBefore(aa, d && d.parentElement === wrap ? d : b);
      var always = plain('cra-plain cra-btn cra-always', ICONS.idle + '<i></i>', '', function () {
        alwaysAt = Date.now();
        setOption('auto', !options.auto);
      });
      always.setAttribute('role', 'switch');
      wrap.insertBefore(always, aa);
      paintAlways();
    }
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

  // One speaker in the plan tab, outside #content: a new version of the plan
  // replaces everything inside it.
  function ensurePlan() {
    var root = planRoot();
    if (!root || document.querySelector('.cra-planbar')) return;
    var bar = document.createElement('div');
    bar.className = 'cra-planbar';
    // The page opens its comment box on mouseup: ours is not a selection.
    bar.addEventListener('mouseup', function (e) { e.stopPropagation(); });
    var b = make('plan', 'cra-plain cra-btn cra-plan');
    b.craMsg = root;
    var aa = plain('cra-plain cra-btn cra-aa', 'Aa', 'Reading options', function () { toggleSheet(aa); });
    bar.appendChild(aa);
    bar.appendChild(b);
    document.body.appendChild(bar);
  }

  function ensure() {
    ensurePlan();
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
    changed = true;
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; ensure(); }, 200);
  }

  function start() {
    addStyles();
    try { new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true }); } catch (e) {}
    document.addEventListener('input', soon, true);
    ensure();
    loadOptions();
    setInterval(function () {
      ensure();
      if (early !== null) chat();            // also while hidden: the first reply may be near
      // Notice a reading that began somewhere else.
      if (!active && !document.hidden) {
        status().then(function (j) {
          if (j.state === 'idle') return;
          // The plan tab shows only a reading of the plan it holds.
          if (!planRoot()) adopt(document.querySelector('.cra-composer'), j);
          else if (replyFor(j.head)) adopt(document.querySelector('.cra-plan'), j);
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
