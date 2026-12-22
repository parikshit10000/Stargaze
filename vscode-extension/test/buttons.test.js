let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch (e) {
  if (e && e.code !== 'MODULE_NOT_FOUND') throw e;
  console.log('SKIP: jsdom not installed. Run npm install.');
  process.exit(process.env.CI ? 1 : 0);
}
const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'inject', 'buttons.js'), 'utf8').replace('__SERVER__', 'http://127.0.0.1:48777');
const row = '<div class="assistantActions_a" data-answer-actions><button class="copyResponseButton_a" aria-label="Copy response"></button></div>';
const html = `<body><div class="pane">
  <div data-testid="assistant-message" id="m1"><span data-reply-stamp>7:32 PM</span><p>Hello <b>brave</b> new world. This is <code>speak.py</code>, ok?</p><ul><li>First item</li><li>Second item</li></ul>${row}</div>
  <div data-testid="assistant-message" id="m2"><p>Second reply text.</p>${row}</div>
  <form><div class="box"><div role="textbox" aria-label="Message input" contenteditable="true" id="input"></div></div>
  <div class="foot"><button type="submit" class="sendButton_x" id="send"></button></div></form>
 </div></body>`;
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent.replace(/\s+/g, ' '); } });
w.Element.prototype.getClientRects = () => [1];
w.Element.prototype.scrollIntoView = function () { w.__scrolled = (w.__scrolled || 0) + 1; };
w.Highlight = function (r) { this.range = r; };
w.CSS = { highlights: new Map() };
// ---- a fake reader + extension server
const srv = { playing: false, phase: 'idle', chunk: 0, t0: 0, pos: 0, seq: 0, calls: [], words: {} };
const spoken = 'Hello brave new world This is link speak.py ok First item Second item'.split(' ');
srv.words[0] = spoken.map((t, i) => [t, i * 0.3, i * 0.3 + 0.25]);
w.fetch = (url, opts = {}) => {
  const route = url.replace('http://127.0.0.1:48777', '');
  srv.calls.push(route + (opts.body ? ' :: ' + opts.body : ''));
  if (route === '/speak') { srv.playing = true; srv.phase = 'loading'; srv.chunk = 0;
    setTimeout(() => { if (srv.playing) { srv.phase = 'playing'; srv.t0 = Date.now() / 1000; } }, 500); }
  if (route === '/stop') { srv.playing = false; srv.phase = 'idle'; }
  if (route === '/toggle') { if (srv.phase === 'playing') { srv.phase = 'paused'; srv.pos = Date.now() / 1000 - srv.t0; }
    else if (srv.phase === 'paused') { srv.phase = 'playing'; srv.t0 = Date.now() / 1000 - srv.pos; } }
  if (route === '/back') { srv.t0 = Date.now() / 1000; }       // jump to the start
  if (route.startsWith('/words')) { const n = +route.split('chunk=')[1];
    return srv.words[n] ? Promise.resolve({ json: () => Promise.resolve({ chunk: n, words: srv.words[n] }) }) : Promise.reject(new Error('404')); }
  const snap = { playing: srv.playing, phase: srv.playing ? srv.phase : 'idle', chunk: srv.chunk, chunks: 1, pos: srv.pos, t0: srv.t0, seq: ++srv.seq, head: srv.head };
  return Promise.resolve({ json: () => Promise.resolve(snap) });
};
w.eval(src);
const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)], sleep = ms => new Promise(r => setTimeout(r, ms));
const word = () => { const h = w.CSS.highlights.get('cra-word'); return h ? h.range.toString() : null; };
const sent = () => { const h = w.CSS.highlights.get('cra-sentence'); return h ? h.range.toString().replace(/\s+/g, ' ') : null; };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  await sleep(60);
  const comp = $('.cra-composer'), b1 = $('#m1 .cra-msg'), b2 = $('#m2 .cra-msg');
  ok(comp && comp.nextElementSibling.id === 'send', 'composer speaker sits before Send');
  ok(b1 && b2 && $$('.cra-msg').length === 2, 'each reply has one speaker');
  ok(!$('.cra-draft') || $('.cra-draft').style.display === 'none', 'no draft button while the box is empty');
  ok($$('.cra-ctl').length === 0, 'no back/stop buttons while idle');

  // --- reduced motion: the loading spinner stops, or turns far slower
  {
    const rules = [...(w.document.adoptedStyleSheets || []), ...$$('style').map(s => s.sheet)].filter(Boolean).flatMap(s => [...s.cssRules]);
    const spin = r => r.selectorText != null && r.selectorText.split(',').some(s => s.trim() === '.cra-spin');
    const secs = v => { const m = /^([\d.]+)(m?s)$/.exec(String(v).trim()); return m ? +m[1] / (m[2] === 'ms' ? 1000 : 1) : NaN; };
    // Some jsdom versions keep only the `animation` shorthand: read it from there.
    const part = (st, prop) => {
      const own = st.getPropertyValue(prop);
      if (own) return own;
      const words = st.getPropertyValue('animation').trim().split(/\s+/);
      return (prop === 'animation-duration' ? words.find(x => /^[\d.]+m?s$/.test(x)) : words[0]) || '';
    };
    const base = rules.find(spin);
    const calm = rules.filter(r => r.media && /prefers-reduced-motion:\s*reduce/.test(r.media.mediaText)).flatMap(r => [...r.cssRules]).filter(spin);
    const normal = base ? secs(part(base.style, 'animation-duration')) : NaN;
    const stops = calm.some(r => part(r.style, 'animation-name') === 'none');
    const slow = calm.map(r => secs(part(r.style, 'animation-duration'))).filter(n => n > 0).pop();
    ok(normal > 0 && stops,
      'reduced motion: the loading spinner stops (' + normal + ' s -> ' + (stops ? 'still' : slow + ' s') + ')');
  }

  // --- read reply 1, follow along
  b1.click(); await sleep(40);
  const said = srv.calls.find(c => c.startsWith('/speak'));
  ok(said === '/speak :: Hello brave new world. This is speak.py, ok?First itemSecond item' || /Hello brave new world\. This is speak\.py, ok\?/.test(said), 'reply 1 text sent without stamp: ' + said);
  ok(b1.dataset.state === 'loading' && b1.querySelector('.cra-spin'), 'spinner while the voice loads');
  ok($$('.cra-ctl').length === 2 && $$('.cra-ctl')[0].style.display === 'none', 'stop shows during loading, back hidden: ' + $$('.cra-ctl').map(x => x.title + '/' + x.style.display));
  await sleep(1150);     // playing since ~0.5s -> t ~0.65s -> word index 2 "new"
  ok(b1.dataset.state === 'playing' && b1.title === 'Pause reading' && b1.getAttribute('aria-pressed') === 'true', 'playing: button becomes Pause');
  ok($$('.cra-ctl').length === 2 && $$('.cra-ctl').every(x => x.style.display !== 'none') && b1.nextElementSibling.title === 'Go back 10 seconds', 'back and stop sit beside the reading button');
  ok(['new', 'world.', 'world'].includes(word()), 'word mark follows the voice: "' + word() + '"');
  ok(sent() === 'Hello brave new world.', 'sentence mark covers the sentence: "' + sent() + '"');
  await sleep(1200);     // t ~1.9 -> index 6 "link" (not on page) -> stays on "is"; then speak.py
  ok(['is', 'speak.py'].includes(word()), 'a spoken word that is not on the page does not derail it: "' + word() + '"');
  await sleep(700);
  ok(['speak.py', 'ok?'].includes(word()), 'finds its place again after it: "' + word() + '"');

  // --- pause / resume on the same button
  b1.click(); await sleep(40);
  const atPause = word();
  ok(srv.calls.includes('/toggle') && b1.dataset.state === 'paused' && b1.title === 'Resume reading', 'click while playing pauses');
  await sleep(900);
  ok(word() === atPause && b1.dataset.state === 'paused', 'mark stays put while paused: "' + word() + '"');
  b1.click(); await sleep(700);
  ok(b1.dataset.state === 'playing', 'click again resumes');
  // --- back
  $$('.cra-ctl')[0].click(); await sleep(500);
  ok(srv.calls.includes('/back') && ['Hello', 'brave'].includes(word()), 'back button rewinds and the mark follows: "' + word() + '"');
  // --- stop
  $$('.cra-ctl')[1].click(); await sleep(60);
  ok(!srv.playing && b1.dataset.state === 'idle' && $$('.cra-ctl').length === 0 && word() === null, 'stop button ends it, clears marks and controls');

  // --- the two buttons are one control
  const speaks = () => srv.calls.filter(c => c.startsWith('/speak')).length;
  const toggles = () => srv.calls.filter(c => c === '/toggle').length;
  srv.calls.length = 0; b1.click(); await sleep(1100);
  ok(b1.dataset.state === 'playing' && comp.dataset.state === 'playing' && comp.title === 'Pause reading', 'reply button plays: the Send-side button shows Pause too');
  comp.click(); await sleep(40);
  ok(speaks() === 1 && toggles() === 1 && srv.phase === 'paused', 'Send-side button pauses the reply reading, no restart');
  ok(b1.dataset.state === 'paused' && comp.dataset.state === 'paused', 'both show Play while paused');
  await sleep(800);
  ok(b1.dataset.state === 'paused' && comp.dataset.state === 'paused' && srv.phase === 'paused', 'and it stays paused');
  comp.click(); await sleep(700);
  ok(speaks() === 1 && toggles() === 2 && b1.dataset.state === 'playing' && comp.dataset.state === 'playing', 'Send-side button resumes it');
  ok(b1.nextElementSibling.classList.contains('cra-ctl'), 'back and stop stay beside the button that started it');
  srv.words[0] = 'Second reply text'.split(' ').map((t, i) => [t, i * 0.4, i * 0.4 + 0.3]);
  b2.click(); await sleep(60);
  ok(speaks() === 2 && /Second reply text/.test(srv.calls.filter(c => c.startsWith('/speak'))[1]) && b2.dataset.state === 'loading' && b1.dataset.state === 'idle' && comp.dataset.state === 'loading', "another reply's button still reads that reply");
  await sleep(700); $$('.cra-ctl')[1].click(); await sleep(60);
  ok(b2.dataset.state === 'idle' && comp.dataset.state === 'idle' && !srv.playing, 'stop clears both buttons');
  srv.calls.length = 0; comp.click(); await sleep(1100);
  ok(speaks() === 1 && /Second reply text/.test(srv.calls[0]) && comp.dataset.state === 'playing', 'Send-side button with nothing reading starts the latest reply');
  b2.click(); await sleep(40);
  ok(speaks() === 1 && toggles() === 1 && comp.dataset.state === 'paused' && b2.dataset.state === 'paused' && b1.dataset.state === 'idle', "that reply's own button pauses it too, and shows it");
  b2.click(); await sleep(700);
  ok(toggles() === 2 && comp.dataset.state === 'playing', 'and resumes it');
  // while it plays, the button shows Pause and pauses, whatever is highlighted
  const pick = w.document.createRange(); pick.selectNodeContents($('#m1 li'));
  const sel = w.getSelection(); sel.empty(); sel.addRange(pick);
  comp.click(); await sleep(40);
  ok(speaks() === 1 && toggles() === 3 && comp.dataset.state === 'paused', 'a highlight made during a reading does not hijack Pause');
  // once paused it shows Play: a fresh highlight is then a request for that text
  comp.click(); await sleep(60);
  ok(speaks() === 2 && /First item/.test(srv.calls.filter(c => c.startsWith('/speak'))[1]), 'paused + new highlight reads the highlight: ' + srv.calls.filter(c => c.startsWith('/speak'))[1]);
  await sleep(1000); comp.click(); await sleep(40);
  ok(speaks() === 2 && srv.phase === 'paused', 'pressed again, it pauses and does not restart');
  comp.click(); await sleep(700);
  ok(speaks() === 2 && srv.phase === 'playing' && comp.dataset.state === 'playing', 'and the same highlight resumes, it is not read again');
  sel.empty(); $$('.cra-ctl')[1].click(); await sleep(60);
  srv.words[0] = spoken.map((t, i) => [t, i * 0.3, i * 0.3 + 0.25]);

  // --- draft
  $('#input').textContent = 'Please check the delivery report for me.';
  $('#input').dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(350);
  {
    const wide = w.document.createRange(); wide.setStart($('#m1 li').firstChild, 0); wide.setEnd($('#m2 p').firstChild, 6);
    sel.empty(); sel.addRange(wide); comp.click(); await sleep(60);
    ok(comp.dataset.state === 'loading' && b1.dataset.state === 'idle' && b2.dataset.state === 'idle', 'a highlight over two replies: neither speaker claims the reading');
    sel.empty(); $$('.cra-ctl')[1].click(); await sleep(60);
  }
  const d = $('.cra-draft');
  ok(d && d.style.display !== 'none' && /Draft/.test(d.textContent) && d.nextElementSibling === comp, 'draft button appears beside the speaker once there is a draft');
  srv.words[0] = 'Please check the delivery report for me'.split(' ').map((t, i) => [t, i * 0.3, i * 0.3 + 0.25]);
  srv.calls.length = 0; d.click(); await sleep(1250);
  ok(srv.calls.includes('/speak :: Please check the delivery report for me.') && d.dataset.state === 'playing', 'draft button reads the draft');
  ok(['check', 'the', 'delivery'].includes(word()), 'follow-along works inside the message box: "' + word() + '"');
  ok(comp.dataset.state === 'playing' && d.nextElementSibling.classList.contains('cra-ctl'), 'controls moved beside the draft button, Send-side button mirrors it');
  comp.click(); await sleep(60);
  ok(srv.calls.filter(c => c.startsWith('/speak')).length === 1 && comp.dataset.state === 'paused' && d.dataset.state === 'paused', 'Send-side button pauses the draft reading');
  await sleep(700); $$('.cra-ctl')[1].click(); await sleep(60);
  $('#input').textContent = ''; $('#input').dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(350);
  ok($('.cra-draft').style.display === 'none', 'draft button hides again when the box is empty');

  // --- a reading started elsewhere (hotkey / auto-read) is adopted and followed
  srv.words[0] = spoken.map((t, i) => [t, i * 0.3, i * 0.3 + 0.25]);
  srv.words[0] = 'Second reply text'.split(' ').map((t, i) => [t, i * 0.4, i * 0.4 + 0.3]);
  srv.head = 'Second reply text.';
  srv.playing = true; srv.phase = 'playing'; srv.chunk = 0; srv.t0 = Date.now() / 1000;
  await sleep(2700);
  ok(comp.dataset.state === 'playing' && $$('.cra-ctl').length === 2, 'a reading started elsewhere shows on the composer button');
  ok(['Second', 'reply', 'text.'].includes(word()), 'and is followed in the newest reply: "' + word() + '"');
  srv.playing = false; await sleep(700);
  ok(comp.dataset.state === 'idle' && word() === null && $$('.cra-ctl').length === 0, 'everything resets when it ends by itself');
  // --- an adopted reading is highlighted in ITS message, found by its opening words
  {
    const marked = () => { const h = w.CSS.highlights.get('cra-word'); return h ? h.range.startContainer.parentElement.closest('[data-testid="assistant-message"]').id : null; };
    const timed = t => t.split(' ').map((x, i) => [x, i * 0.2, i * 0.2 + 0.15]);
    const start = (head, said) => { srv.head = head; srv.words[0] = timed(said); srv.playing = true; srv.phase = 'playing'; srv.chunk = 0; srv.t0 = Date.now() / 1000 - 0.5; };
    const end = async () => { srv.playing = false; srv.head = undefined; await sleep(700); };
    const older = 'Hello brave new world. This is ok? First item Second item';

    start(older, older);                       // two replies; the OLDER one is read
    await sleep(2700);
    ok(marked() === 'm1' && comp.dataset.state === 'playing', 'the words match the older reply: that one is marked, not the newest (' + marked() + ')');
    start('Second reply text.', 'Second reply text');   // the queue moves on, no idle gap
    await sleep(900);
    ok(marked() === 'm2', 'the next reading in line: the mark moves to its message (' + marked() + ')');
    start('From other project. The migration finished and all tables are fine.', 'From other project The migration finished');
    await sleep(900);
    ok(marked() === null && sent() === null && comp.dataset.state === 'playing',
      'a reply from another chat: Pause shows, nothing is marked (' + marked() + ')');
    await end();

    start('From stargaze. Second reply text.', 'From stargaze Second reply text');
    await sleep(2700);
    ok(marked() === 'm2', 'the spoken "From <chat>." lead-in does not stop the match (' + marked() + ')');
    await end();

    // File names are taken out of speech and underscores read as spaces.
    const m3 = w.document.createElement('div');
    m3.setAttribute('data-testid', 'assistant-message'); m3.id = 'm3';
    m3.innerHTML = '<p>The fix is in <code>src/app/queue.py</code> and the auto_read flag now works.</p><pre>lots of code words here</pre><p>See https://example.com for more.</p>' + row;
    $('#m1').before(m3);
    await sleep(350);
    start('The fix is and the auto read flag now works. (code omitted) See link for more.', 'The fix is and the auto read flag now works');
    await sleep(2700);
    ok(marked() === 'm3', 'paths, code, links and underscores differ on the page: still the right message (' + marked() + ')');
    await end();
    m3.remove();

    start(undefined, 'Second reply text');       // a reader that does not say what it reads
    await sleep(2700);
    ok(marked() === null && comp.dataset.state === 'playing', 'no opening words: nothing is guessed (' + marked() + ')');
    await end();

    // A reading this tab started, then another one cuts in: the mark must not stay on the old reply.
    srv.words[0] = timed(older);
    b1.click(); await sleep(100); srv.head = older; await sleep(1100);
    ok(marked() === 'm1', 'clicked: marked as before (' + marked() + ')');
    start('Something said in a different tab entirely, not here.', 'Something said in a different tab');
    await sleep(900);
    ok(marked() === null, 'another tab cuts in: the old mark goes (' + marked() + ')');
    await end();
  }

  // --- tables near the start, a page that stands still, and a switch pressed in a new chat
  {
    const d = new JSDOM(`<body><div data-testid="assistant-message" id="t1"><p>Here are the results:</p>
      <table><tr><th>Name</th><th>Time</th></tr><tr><td>Alpha</td><td>nine</td></tr></table><p>All went well today.</p>${row}</div>
      <form><div role="textbox" aria-label="Message input" contenteditable="true"></div><button type="submit" class="sendButton_x"></button></form></body>`,
    { runScripts: 'outside-only', pretendToBeVisual: true });
    const p = d.window, doc = p.document, calls = [];
    let head = '', walks = 0, hidden = false;
    Object.defineProperty(p.HTMLElement.prototype, 'innerText', { get() { return this.textContent; } });
    Object.defineProperty(doc, 'hidden', { get: () => hidden });
    p.Element.prototype.getClientRects = () => [1];
    p.Element.prototype.scrollIntoView = () => {};
    p.Highlight = function (r) { this.range = r; };
    p.CSS = { highlights: new Map() };
    const walker = doc.createTreeWalker.bind(doc);
    doc.createTreeWalker = (...a) => { walks++; return walker(...a); };
    p.fetch = (url, opts = {}) => {
      const route = url.replace('http://127.0.0.1:48777', '');
      calls.push(route + (opts.body ? ' :: ' + opts.body : ''));
      const body = route.startsWith('/words') ? { words: head.split(' ').map((t, i) => [t, i * 0.05, i * 0.05 + 0.04]) }
        : route.startsWith('/status') ? { playing: !!head, phase: head ? 'playing' : 'idle', chunk: 0, pos: 0, t0: Date.now() / 1000 - 5, head }
          : opts.body ? JSON.parse(opts.body) : {};
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    };
    p.eval(src);
    const speaker = () => doc.querySelector('#t1 .cra-msg').dataset.state;
    for (const said of ['Here are the results: Name: Time. Alpha: nine. All went well today.',
      'Here are the results: A table with 12 rows is on screen. All went well today.']) {
      head = said; await sleep(2800);
      ok(p.CSS.highlights.get('cra-word') && speaker() === 'playing', 'a reply with a table is marked, its own speaker shows Pause: ' + said.slice(22, 45));
      head = ''; await sleep(700);
      ok(speaker() === 'idle', 'and goes back to Play when it ends');
    }
    head = 'Words of some other chat that are nowhere on this page.'; await sleep(2900);
    walks = 0; await sleep(2300);
    ok(walks === 0, 'no match and a page that stands still: it is not searched again and again (' + walks + ')');
    head = ''; await sleep(700);

    const be = id => { const f = doc.querySelector('form'); f.__reactFiber$x = { memoizedProps: { session: { sessionId: id } } }; };
    const press = () => doc.querySelector('.cra-always').click();
    const told = () => calls.filter(c => /"auto"/.test(c));
    if (!doc.querySelector('.cra-always')) ok(false, 'the switch is there');
    else {
      press(); await sleep(50);
      ok(told().length === 0, 'a chat with no id yet: the choice is kept');
      hidden = true; be('new-chat'); await sleep(2300);
      ok(told().length === 1 && /new-chat/.test(told()[0]), 'and sent once the chat has an id, also from a hidden tab: ' + told()[0]);
      hidden = false; calls.length = 0; be(''); await sleep(2300);
      press(); await sleep(50);
      const f = doc.querySelector('form'), g = f.cloneNode(true); f.replaceWith(g); be('old-chat'); await sleep(2500);
      ok(told().length === 0, 'another chat opened instead: it is not switched (' + told() + ')');
    }
    p.close();
  }

  // --- the Draft button's words are the size of the chat box's own labels
  {
    const rules = [...(w.document.adoptedStyleSheets || []), ...$$('style').map(s => s.sheet)].filter(Boolean).flatMap(s => [...s.cssRules]);
    const draft = rules.find(r => r.selectorText === '.cra-plain.cra-draft');
    ok(draft && draft.style.getPropertyValue('font-size') === '13px', 'Draft label is 13px: ' + (draft && draft.style.getPropertyValue('font-size')));
  }
  // --- the plan tab: the same script in Claude Code's plan page
  {
    const d = new JSDOM(`<body><div id="content"><h1>Faster search</h1><p>Search is slow today.</p></div>
      <div id="comment-btn">Add Comment</div></body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const p = d.window, posted = [];
    let reading = '';
    Object.defineProperty(p.HTMLElement.prototype, 'innerText', { get() { return this.textContent.replace(/\s+/g, ' '); } });
    p.Element.prototype.getClientRects = () => [1];
    p.Element.prototype.scrollIntoView = () => {};
    p.Highlight = function (r) { this.range = r; };
    p.CSS = { highlights: new Map() };
    p.fetch = (url, opts = {}) => {
      const route = url.replace('http://127.0.0.1:48777', '');
      if (route === '/speak') { posted.push(opts.body); reading = opts.body; }
      if (route.startsWith('/words')) return Promise.resolve({ json: () => Promise.resolve({
        words: reading.split(/\s+/).filter(Boolean).map((t, i) => [t, i * 0.05, i * 0.05 + 0.04]) }) });
      const on = !!reading;
      return Promise.resolve({ json: () => Promise.resolve({ playing: on, phase: on ? 'playing' : 'idle',
        chunk: 0, pos: 0, t0: Date.now() / 1000 - 5, head: reading }) });
    };
    p.eval(src);
    await sleep(100);
    const all = () => p.document.querySelectorAll('.cra-plan');
    const content = p.document.getElementById('content');
    ok(all().length === 1 && !content.contains(all()[0]), 'plan tab: one speaker, outside the plan itself');
    let ups = 0;
    p.document.addEventListener('mouseup', () => ups++);
    all()[0].dispatchEvent(new p.MouseEvent('mouseup', { bubbles: true }));
    ok(ups === 0, 'plan tab: a click on it never reaches the page\'s comment box');
    content.innerHTML = '<h1>Faster search</h1><p>Search is slow today. A new line.</p>';
    await sleep(400);
    ok(all().length === 1, 'plan tab: still one speaker after the plan is updated');
    all()[0].click();
    await sleep(800);
    ok(posted.length === 1 && posted[0] === 'Faster searchSearch is slow today. A new line.',
      'plan tab: the whole plan text is posted: ' + JSON.stringify(posted));
    const h = p.CSS.highlights.get('cra-word');
    ok(h && content.contains(h.range.startContainer), 'plan tab: the spoken word is marked inside the plan');
  }
  console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
})();
