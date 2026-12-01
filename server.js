#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 8095);
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const MAX_NODES = 400;
const MAX_EDGES = 800;
const MAX_BODY = 2000;
const MAX_TITLE = 200;

fs.mkdirSync(DATA, { recursive: true });

const rooms = new Map();

function roomFile(code) {
  return path.join(DATA, code + '.json');
}

function emptyState() {
  return { nodes: [], edges: [] };
}

function getRoom(code) {
  if (rooms.has(code)) return rooms.get(code);
  let state = emptyState();
  let rev = 0;
  let title = '';
  let updatedAt = null;
  try {
    const raw = JSON.parse(fs.readFileSync(roomFile(code), 'utf8'));
    if (raw && raw.state && Array.isArray(raw.state.nodes) && Array.isArray(raw.state.edges)) {
      state = raw.state;
      rev = Number(raw.rev) || 0;
      title = typeof raw.title === 'string' ? raw.title : '';
      updatedAt = raw.updatedAt || null;
    }
  } catch (e) {}
  const room = { code, state, rev, title, updatedAt, clients: new Set(), timer: null };
  rooms.set(code, room);
  return room;
}

function persist(room) {
  clearTimeout(room.timer);
  room.timer = setTimeout(() => {
    const file = roomFile(room.code);
    try {
      room.updatedAt = new Date().toISOString();
      fs.writeFileSync(file + '.tmp', JSON.stringify({ state: room.state, rev: room.rev, title: room.title || '', updatedAt: room.updatedAt }));
      fs.renameSync(file + '.tmp', file);
    } catch (e) {
      console.error('opslaan mislukt', room.code, e.message);
    }
  }, 300);
}

function str(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(-5000, Math.min(20000, n)) : fallback;
}

function cleanNode(n) {
  return {
    id: str(n.id, 64),
    x: num(n.x, 100),
    y: num(n.y, 100),
    w: num(n.w, 250),
    h: num(n.h, 90),
    title: str(n.title, MAX_TITLE),
    body: str(n.body, MAX_BODY),
    color: ['dark', 'accent', 'light', 'white'].includes(n.color) ? n.color : 'white'
  };
}

function cleanEdge(e) {
  return {
    id: str(e.id, 64),
    from: str(e.from, 64),
    to: str(e.to, 64),
    label: str(e.label, 60)
  };
}

function cleanState(s) {
  if (!s || !Array.isArray(s.nodes) || !Array.isArray(s.edges)) return null;
  return {
    nodes: s.nodes.slice(0, MAX_NODES).map(cleanNode).filter((n) => n.id),
    edges: s.edges.slice(0, MAX_EDGES).map(cleanEdge).filter((e) => e.id && e.from && e.to)
  };
}

function applyOp(room, op) {
  const s = room.state;
  if (!op || typeof op.t !== 'string') return false;

  if (op.t === 'state.set') {
    const next = cleanState(op.state);
    if (!next) return false;
    room.state = next;
    return true;
  }

  if (op.t === 'node.add') {
    const n = op.node && cleanNode(op.node);
    if (!n || !n.id) return false;
    if (s.nodes.some((x) => x.id === n.id)) return false;
    if (s.nodes.length >= MAX_NODES) return false;
    s.nodes.push(n);
    return true;
  }

  if (op.t === 'node.upd') {
    const n = s.nodes.find((x) => x.id === op.id);
    if (!n || !op.patch || typeof op.patch !== 'object') return false;
    const p = op.patch;
    if ('x' in p) n.x = num(p.x, n.x);
    if ('y' in p) n.y = num(p.y, n.y);
    if ('w' in p) n.w = num(p.w, n.w);
    if ('h' in p) n.h = num(p.h, n.h);
    if ('title' in p) n.title = str(p.title, MAX_TITLE);
    if ('body' in p) n.body = str(p.body, MAX_BODY);
    if ('color' in p && ['dark', 'accent', 'light', 'white'].includes(p.color)) n.color = p.color;
    return true;
  }

  if (op.t === 'node.del') {
    const before = s.nodes.length;
    s.nodes = s.nodes.filter((x) => x.id !== op.id);
    s.edges = s.edges.filter((e) => e.from !== op.id && e.to !== op.id);
    return s.nodes.length !== before;
  }

  if (op.t === 'edge.add') {
    const e = op.edge && cleanEdge(op.edge);
    if (!e || !e.id) return false;
    if (s.edges.some((x) => x.id === e.id)) return false;
    if (s.edges.length >= MAX_EDGES) return false;
    if (!s.nodes.some((n) => n.id === e.from) || !s.nodes.some((n) => n.id === e.to)) return false;
    s.edges.push(e);
    return true;
  }

  if (op.t === 'edge.upd') {
    const e = s.edges.find((x) => x.id === op.id);
    if (!e || !op.patch) return false;
    if ('label' in op.patch) e.label = str(op.patch.label, 60);
    return true;
  }

  if (op.t === 'edge.del') {
    const before = s.edges.length;
    s.edges = s.edges.filter((e) => e.id !== op.id);
    return s.edges.length !== before;
  }

  if (op.t === 'positions') {
    if (!Array.isArray(op.positions)) return false;
    let changed = false;
    op.positions.slice(0, MAX_NODES).forEach((p) => {
      const n = s.nodes.find((x) => x.id === p.id);
      if (!n) return;
      n.x = num(p.x, n.x);
      n.y = num(p.y, n.y);
      changed = true;
    });
    return changed;
  }

  return false;
}

function autoTitle(room) {
  if (room.title) return;
  const first = room.state.nodes[0];
  if (first && first.title) room.title = first.title;
}

function names(room) {
  const out = [];
  room.clients.forEach((c) => {
    if (c.name && !out.includes(c.name)) out.push(c.name);
  });
  return out;
}

function send(ws, msg) {
  if (ws.readyState === 1) {
    try { ws.send(JSON.stringify(msg)); } catch (e) {}
  }
}

function broadcast(room, msg, except) {
  room.clients.forEach((c) => {
    if (c !== except) send(c, msg);
  });
}

function serveFile(res, name, type) {
  fs.readFile(path.join(ROOT, name), (err, buf) => {
    if (err) { res.writeHead(404); res.end('niet gevonden'); return; }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
    res.end(buf);
  });
}

function sendJson(res, obj, status) {
  const body = JSON.stringify(obj);
  res.writeHead(status || 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req, cb) {
  let data = '';
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > 20000) { req.destroy(); return; }
    data += chunk;
  });
  req.on('end', () => {
    try { cb(JSON.parse(data || '{}')); } catch (e) { cb(null); }
  });
}

function roomSummary(code, room) {
  return {
    code,
    title: room.title || (room.state.nodes[0] && room.state.nodes[0].title) || 'Naamloos',
    updatedAt: room.updatedAt || null,
    nodes: room.state.nodes.length,
    edges: room.state.edges.length,
    users: names(room)
  };
}

function listRooms() {
  const out = new Map();
  try {
    fs.readdirSync(DATA).filter((f) => f.endsWith('.json')).forEach((f) => {
      const code = f.replace(/\.json$/, '');
      if (!/^[A-Za-z0-9_-]{3,32}$/.test(code)) return;
      try {
        const room = getRoom(code);
        out.set(code, roomSummary(code, room));
      } catch (e) {}
    });
  } catch (e) {}
  rooms.forEach((room, code) => out.set(code, roomSummary(code, room)));
  return Array.from(out.values()).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function deleteRoom(code) {
  const room = rooms.get(code);
  if (room) {
    room.clients.forEach((c) => { try { c.close(1000, 'werkruimte verwijderd'); } catch (e) {} });
    clearTimeout(room.timer);
    rooms.delete(code);
  }
  try { fs.unlinkSync(roomFile(code)); } catch (e) {}
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');

  if (u.pathname === '/api/rooms' && req.method === 'GET') return sendJson(res, { rooms: listRooms() });

  const m = u.pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]{3,32})(\/title)?$/);
  if (m) {
    const code = m[1];
    const room = getRoom(code);
    if (req.method === 'DELETE' && !m[2]) { deleteRoom(code); return sendJson(res, { ok: true }); }
    if (req.method === 'POST' && m[2]) {
      return readBody(req, (body) => {
        if (!body || typeof body.title !== 'string') return sendJson(res, { error: 'titel ontbreekt' }, 400);
        room.title = body.title.trim().slice(0, 80) || 'Naamloos';
        persist(room);
        broadcast(room, { type: 'renamed', title: room.title }, null);
        sendJson(res, { ok: true, title: room.title });
      });
    }
    return sendJson(res, { error: 'niet toegestaan' }, 405);
  }

  if (u.pathname === '/' || u.pathname === '/index.html') return serveFile(res, 'index.html', 'text/html; charset=utf-8');
  if (u.pathname === '/config.js') {
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end("window.WF_COLLAB={ws:(location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws'};");
    return;
  }
  if (u.pathname === '/health') { res.writeHead(200); res.end('ok'); return; }
  res.writeHead(404); res.end('niet gevonden');
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 * 1024 });

wss.on('connection', (ws, req) => {
  const u = new URL(req.url, 'http://localhost');
  const code = (u.searchParams.get('room') || '').trim();
  const name = (u.searchParams.get('name') || '').trim().slice(0, 24) || 'Gast';

  if (!/^[A-Za-z0-9_-]{3,32}$/.test(code)) {
    ws.close(1008, 'ongeldige werkruimte');
    return;
  }

  const room = getRoom(code);
  ws.room = room;
  ws.name = name;
  ws.isAlive = true;
  room.clients.add(ws);

  send(ws, { type: 'init', room: code, title: room.title || '', state: room.state, rev: room.rev, users: names(room) });
  broadcast(room, { type: 'presence', users: names(room) }, null);

  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch (e) { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'cursor') {
      const x = Number(msg.x), y = Number(msg.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      broadcast(room, {
        type: 'cursor',
        name,
        x: Math.max(-5000, Math.min(20000, x)),
        y: Math.max(-5000, Math.min(20000, y))
      }, ws);
      return;
    }

    if (msg.type === 'seed') {
      if (room.state.nodes.length || room.rev > 0) return;
      const next = cleanState(msg.state);
      if (!next || !next.nodes.length) return;
      room.state = next;
      room.rev = 1;
      autoTitle(room);
      persist(room);
      broadcast(room, { type: 'op', op: { t: 'state.set', state: next }, rev: room.rev, from: name }, ws);
      return;
    }

    if (msg.type === 'op') {
      if (!applyOp(room, msg.op)) return;
      room.rev += 1;
      autoTitle(room);
      persist(room);
      broadcast(room, { type: 'op', op: msg.op, rev: room.rev, from: name }, ws);
    }
  });

  ws.on('close', () => {
    room.clients.delete(ws);
    broadcast(room, { type: 'presence', users: names(room) }, null);
  });

  ws.on('error', () => {});
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  });
}, 30000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('workflow-server op http://0.0.0.0:' + PORT);
});
