'use strict';
// The companion's localhost routes (127.0.0.1:48777), with no `vscode` import,
// so tests can drive them without an editor. extension.js hands in what each
// route needs (speak, stop, status, ...); this file owns only the /live state.
//
//   POST /live          a LivePayload from the live-feedback mod (see
//                       docs/DESIGN.md and mods/live-feedback/hooks/model.ts)
//   GET  /live?since=N  the latest state, the events after N, and the sky's
//                       settings, for the sky drawn inside the Claude Code panel
//   GET  /live?since=N&session=S
//                       the same, for one session only: S's own state (or
//                       null) and S's own events. Each Claude Code panel asks
//                       for the session its status strip names, so each sky
//                       follows its own conversation.
//   GET  /sessions      a SessionsReply: every chat that posted lately
//   POST /open {session}          opens that chat: 204, 404 unknown, 409 other window
//   GET/POST /reading-options     { speed, length, auto, easyRead, focus }

const MAX_BODY = 60_000;              // bytes; the same cap every route has always had
const DRAIN_CAP = 1_000_000;          // a too-big body is read and dropped up to here, then cut off
const RING_SIZE = 50;                 // events kept for pollers that fell behind
const STALE_MS = 30 * 60_000;         // no post for this long: there is no live state
const MAX_SESSIONS = 64;              // sessions remembered (duplicate guard, per-session state)
const PHASES = ['idle', 'thinking', 'working', 'waiting', 'done', 'error'];

// A session id as the strip carries it (id="cra-s-<sid>") and as a panel asks
// for it (?session=<sid>): letters, digits and dashes, at most 40. The mod and
// art.ts use the same rule, so the two always meet.
function sid(session) {
  return typeof session === 'string' ? session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) : '';
}

function createLive({ now = Date.now } = {}) {
  let state = null;                   // the last accepted payload (last writer wins)
  let stateAt = 0;
  let lastId = 0;                     // event ids rise from 1 for this process's life
  const ring = [];
  const lastSeq = new Map();          // session -> highest seq accepted
  const bySid = new Map();            // sid -> { payload, at }: each session's own last post

  // Returns { code, payload? }. Only code 204 changes anything.
  function post(text, size) {
    if (size > MAX_BODY) return { code: 413 };
    let p;
    try { p = JSON.parse(text); } catch { return { code: 400 }; }
    if (!p || typeof p !== 'object' || Array.isArray(p) || p.v !== 1) return { code: 400 };
    if (typeof p.session !== 'string' || !p.session || p.session.length > 200) return { code: 400 };
    if (typeof p.seq !== 'number' || !Number.isFinite(p.seq)) return { code: 400 };
    if (!PHASES.includes(p.phase)) return { code: 400 };

    // Duplicate guard: a post at or below the last seq seen for its session is
    // a repeat or arrived out of order. One exception: seq 1 (or 0) after a
    // higher seq is the same session id starting over (a resumed session in a
    // new Claude Code process), not a repeat; without it that session would be
    // ignored until it out-counted its old self.
    const seen = lastSeq.get(p.session);
    if (seen !== undefined && p.seq <= seen && !(p.seq <= 1 && seen > 1)) {
      return { code: 204, duplicate: true };
    }
    lastSeq.delete(p.session);
    lastSeq.set(p.session, p.seq);
    if (lastSeq.size > MAX_SESSIONS) lastSeq.delete(lastSeq.keys().next().value);

    state = p;
    stateAt = now();
    const k = sid(p.session);
    if (k) {
      bySid.delete(k);
      bySid.set(k, { payload: p, at: stateAt });
      if (bySid.size > MAX_SESSIONS) bySid.delete(bySid.keys().next().value);
    }
    if (typeof p.event === 'string' && p.event && p.event.length <= 40) {
      ring.push({ id: ++lastId, kind: p.event, at: stateAt, session: p.session });
      if (ring.length > RING_SIZE) ring.shift();
    }
    return { code: 204, payload: p };
  }

  function fresh() {
    return state && now() - stateAt <= STALE_MS ? state : null;
  }

  // One session's last post, or null when it never posted or went quiet.
  function freshFor(k) {
    const e = bySid.get(k);
    return e && now() - e.at <= STALE_MS ? e.payload : null;
  }

  // session: a sid, or nothing for today's reply (last writer wins, all events).
  function get(since, config, session) {
    const n = Number.isFinite(since) ? since : 0;
    const k = sid(session);
    return {
      state: k ? freshFor(k) : fresh(),
      events: ring.filter(e => e.id > n && (!k || sid(e.session) === k)),
      lastId,
      config,
      now: now(),
    };
  }

  return { post, get, fresh };
}

// Every route is for the Claude Code panel (a vscode-webview:// page) or for
// a local program: the mod posts from Claude Code's own process with no
// Origin, and so do curl and other local tools. A web page open in a browser
// on this machine must not use any of them: /speak and /speak-selection spend
// paid voice credits, /words reads a reply out word by word, /live names the
// project folder, and a fake "Needs you" would flash the taskbar.
const WEBVIEW_ORIGIN = /^vscode-webview:\/\//i;
const WEB_ORIGIN = /^(https?:|file:|null$)/i;
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

// CORS is answered only for the panel's own origin. A web page gets no
// Access-Control-Allow-Origin, so its browser refuses to hand it the reply.
function liveCors(req) {
  const origin = req.headers.origin;
  const h = { 'Vary': 'Origin' };
  if (typeof origin === 'string' && WEBVIEW_ORIGIN.test(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return h;
}

// The Host must name this machine and this server's own port. A web page that
// points its own domain at 127.0.0.1 (DNS rebinding) is then same-origin with
// us in the browser's eyes, but its requests still carry its own host name.
function hostAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const m = host.match(/^(\[[0-9a-f:.]*\]|[^:[\]]+)(?::(\d+))?$/);
  if (!m || !LOCAL_HOSTS.includes(m[1])) return false;
  const port = req.socket && req.socket.localPort;
  return Number(m[2] || 80) === port;
}

// Who may use a route at all. Checked before routing, for every route and
// every method, OPTIONS too.
//  - Host: see hostAllowed.
//  - Origin from a web page (http, https, file, or "null" for a sandboxed
//    page): refused.
//  - Sec-Fetch-Mode other than "cors": an <img>, a <form> or a link on a web
//    page sends no Origin on a GET, but its browser marks the request
//    "no-cors" or "navigate". The panel's buttons.js and sky.js always fetch
//    with mode "cors". Programs that send neither header (the mod, curl)
//    keep working.
function requestAllowed(req) {
  if (!hostAllowed(req)) return false;
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin && WEB_ORIGIN.test(origin)) return false;
  const mode = req.headers['sec-fetch-mode'];
  if (typeof mode === 'string' && mode && mode.toLowerCase() !== 'cors') return false;
  return true;
}

// A POST to /live must also say it is JSON.
function livePostAllowed(req) {
  const type = String(req.headers['content-type'] || '').toLowerCase();
  return /^application\/json\s*(;|$)/.test(type);
}

// One request handler for every route. `d` (deps) comes from extension.js:
//   status()            -> object for GET /status
//   words(n)            -> JSON text of chunk n's word timings, or null
//   speakText(text), speakTranscript(), stop(), tell(word)
//   setSelection(text), selectionText() -> fresh selection text or ''
//   live                -> createLive() instance
//   liveConfig()        -> { enabled, animations, dim, flash }
//   onLive(payload)     called after a post is accepted (status bar, flash)
//   sessions()          -> the list for GET /sessions
//   openSession(id)     -> Promise of a status code
//   readingOptions(), setReadingOptions(change) -> Promise of { code, body? }
// ?chat=<session id>: whose own on/off is meant; '' for all chats.
const CHAT = /^[A-Za-z0-9-]{1,64}$/;
const chatOf = url => { const m = url.match(/[?&]chat=([^&#]*)/); return m && CHAT.test(m[1]) ? m[1] : ''; };

function createHandler(d) {
  return function handle(req, res) {
    const cors = liveCors(req);
    if (!requestAllowed(req)) { res.writeHead(403, cors); res.end(); return; }
    const url = req.url || '';
    const route = url.split('?')[0];
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }

    const body = [];
    let size = 0;
    let refused = false;
    req.on('data', c => {
      size += c.length;
      if (refused) {
        // Past the cap: stop reading altogether. Below it the rest is read
        // and thrown away, so the sender gets the 413 cleanly (closing
        // while it still sends makes it see a reset, not the answer).
        if (size > DRAIN_CAP) req.destroy();
        return;
      }
      if (size <= MAX_BODY) { body.push(c); return; }
      // Too big: answer at once, keep nothing.
      refused = true;
      body.length = 0;
      res.writeHead(413, { ...cors, 'Content-Length': '0' });
      res.end();
    });
    req.on('end', () => {
      if (refused) return;
      const text = Buffer.concat(body).toString('utf8').trim();
      if (route === '/live') { live(req, res, cors, url, text, size); return; }
      if (route === '/sessions' || route === '/open' || route === '/reading-options') {
        chats(req, res, cors, route, text);
        return;
      }
      if (route === '/status') {
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(d.status(chatOf(url))));
        return;
      }
      if (route === '/words') {
        // Word timings for one chunk of the reading in progress.
        const n = parseInt((url.match(/[?&]chunk=(\d+)/) || [])[1], 10);
        const out = n >= 0 ? d.words(n) : null;
        if (out === null || out === undefined) { res.writeHead(404, cors); res.end(); return; }
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(out);
        return;
      }
      if (route === '/speak' && req.method === 'POST' && text) d.speakText(text);
      else if (route === '/speak') d.speakTranscript();
      else if (route === '/stop') d.stop();
      else if (['/pause', '/resume', '/toggle', '/back', '/forward'].includes(route)) d.tell(route.slice(1));
      else if (route === '/selection' && req.method === 'POST') {
        d.setSelection(text);
      } else if (route === '/speak-selection') {
        const s = d.selectionText();
        if (s) d.speakText(s);
        else { res.writeHead(410, cors); res.end(); return; }
      } else { res.writeHead(404, cors); res.end(); return; }
      res.writeHead(204, cors);
      res.end();
    });
  };

  function reply(res, cors, code, body) {
    if (body === undefined) { res.writeHead(code, cors); res.end(); return; }
    res.writeHead(code, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  // The routes that take or give JSON about chats and reading. A POST must say
  // it is JSON, as for /live.
  async function chats(req, res, cors, route, text) {
    try {
      if (req.method === 'GET') {
        if (route === '/sessions') { reply(res, cors, 200, { sessions: d.sessions() }); return; }
        if (route === '/reading-options') {
          const r = await d.readingOptions(chatOf(req.url || ''));
          reply(res, cors, r.code, r.body);
          return;
        }
      }
      if (req.method !== 'POST' || route === '/sessions') { reply(res, cors, 405); return; }
      if (!livePostAllowed(req)) { reply(res, cors, 403); return; }
      let p;
      try { p = JSON.parse(text); } catch { p = null; }
      if (!p || typeof p !== 'object' || Array.isArray(p)) { reply(res, cors, 400); return; }
      if (route === '/open') {
        if (typeof p.session !== 'string' || !CHAT.test(p.session)) { reply(res, cors, 400); return; }
        reply(res, cors, await d.openSession(p.session));
        return;
      }
      const r = await d.setReadingOptions(p);
      reply(res, cors, r.code, r.body);
    } catch {
      try { reply(res, cors, 500); } catch { /* already answered */ }
    }
  }

  function live(req, res, cors, url, text, size) {
    // A bad post changes nothing and never throws out of here: the mod and
    // the sky must not be able to upset the rest of the server.
    try {
      if (req.method === 'POST') {
        if (!livePostAllowed(req)) { res.writeHead(403, cors); res.end(); return; }
        const r = d.live.post(text, size);
        if (r.code === 204 && r.payload && d.onLive) {
          try { d.onLive(r.payload); } catch { /* notifications are extras */ }
        }
        res.writeHead(r.code, cors);
        res.end();
        return;
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        const m = url.match(/[?&]since=(-?\d+)/);
        const q = url.match(/[?&]session=([^&#]*)/);
        let session = '';
        if (q) { try { session = decodeURIComponent(q[1]); } catch { session = ''; } }
        let config;
        try { config = d.liveConfig(); } catch { config = null; }
        const out = JSON.stringify(d.live.get(m ? parseInt(m[1], 10) : 0, config, session));
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : out);
        return;
      }
      res.writeHead(405, cors);
      res.end();
    } catch {
      try { res.writeHead(500, cors); res.end(); } catch { /* already answered */ }
    }
  }
}

module.exports = { createLive, createHandler, requestAllowed, sid, MAX_BODY, RING_SIZE, STALE_MS, PHASES };
