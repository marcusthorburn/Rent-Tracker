/**
 * NZ Rental Tracker — Server
 * ─────────────────────────────────────────────────────────────────────────────
 * Serves the app, stores data, receives payment webhooks.
 * Zero npm dependencies — pure Node.js built-ins only.
 *
 * HOW TO RUN LOCALLY:
 *   node webhook-server.js
 *   Then open http://localhost:3001 in your browser (laptop OR iPhone on same WiFi)
 *
 * DEPLOY TO RAILWAY (runs 24/7, accessible anywhere including iPhone):
 *   See instructions at the bottom of this file.
 */

const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT      = process.env.PORT || 3001;
const DATA_FILE = path.join(__dirname, 'data.json');
const HTML_FILE = path.join(__dirname, 'rental-tracker.html');

// ─── Data Persistence ─────────────────────────────────────────────────────────
function readData() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) {
    return { tenants: [], payments: [], expenses: [], alerts: [], settings: {} };
  }
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// Initialise data file if missing
if (!fs.existsSync(DATA_FILE)) writeData(readData());

// ─── SSE Clients ──────────────────────────────────────────────────────────────
const clients = new Set();

function broadcast(data) {
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(msg); } catch (e) { clients.delete(res); }
  }
  console.log(`[${ts()}] Broadcast to ${clients.size} client(s):`, JSON.stringify(data));
}

function ts() { return new Date().toLocaleTimeString('en-NZ'); }

// ─── Body Parser ──────────────────────────────────────────────────────────────
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 5e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function json(res, data, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

// ─── Server ───────────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const { method, url } = req;

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  // ── GET / → serve the app ─────────────────────────────────────────────────
  if (method === 'GET' && url === '/') {
    try {
      const html = fs.readFileSync(HTML_FILE, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch (e) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('rental-tracker.html not found — make sure it is in the same folder as webhook-server.js');
    }
    return;
  }

  // ── GET /api/data → return saved data ────────────────────────────────────
  if (method === 'GET' && url === '/api/data') {
    json(res, readData());
    return;
  }

  // ── POST /api/data → save data ────────────────────────────────────────────
  if (method === 'POST' && url === '/api/data') {
    try {
      const data = await readBody(req);
      writeData(data);
      json(res, { ok: true });
    } catch (e) {
      json(res, { error: 'Invalid JSON' }, 400);
    }
    return;
  }

  // ── GET /events → SSE stream ──────────────────────────────────────────────
  if (method === 'GET' && url === '/events') {
    res.writeHead(200, {
      'Content-Type':      'text/event-stream',
      'Cache-Control':     'no-cache',
      'Connection':        'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(': connected\n\n');

    const ping = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (e) { clearInterval(ping); clients.delete(res); }
    }, 25000);

    clients.add(res);
    console.log(`[${ts()}] Browser connected (${clients.size} total)`);

    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
      console.log(`[${ts()}] Browser disconnected (${clients.size} total)`);
    });
    return;
  }

  // ── POST /webhook → receive payment ──────────────────────────────────────
  if (method === 'POST' && url === '/webhook') {
    try {
      const { amount, reference, date, method: payMethod } = await readBody(req);

      const payload = {
        amount:     amount ? parseFloat(amount) : null, // null = use tenant's weekly rent
        reference:  reference || '',
        date:       date || new Date().toISOString().slice(0, 10),
        method:     payMethod || 'bank_transfer',
        receivedAt: new Date().toISOString(),
      };

      console.log(`[${ts()}] Payment webhook received:`, JSON.stringify(payload));
      broadcast(payload);

      json(res, { ok: true, payload, clients: clients.size });
    } catch (e) {
      json(res, { error: 'Invalid JSON: ' + e.message }, 400);
    }
    return;
  }

  // ── GET /health ───────────────────────────────────────────────────────────
  if (method === 'GET' && url === '/health') {
    json(res, { ok: true, clients: clients.size, uptime: Math.floor(process.uptime()) });
    return;
  }

  // 404
  json(res, { error: 'Not found' }, 404);
});

server.listen(PORT, '0.0.0.0', () => {
  // Get local IP so you can open on phone over WiFi
  const { networkInterfaces } = require('os');
  const nets = networkInterfaces();
  let localIp = 'your-local-ip';
  for (const ifaces of Object.values(nets)) {
    for (const iface of ifaces) {
      if (iface.family === 'IPv4' && !iface.internal) { localIp = iface.address; break; }
    }
  }

  console.log(`
╔══════════════════════════════════════════════════════════════╗
║           NZ Rental Tracker — Server Running                 ║
╠══════════════════════════════════════════════════════════════╣
║                                                              ║
║  On this laptop:   http://localhost:${PORT}                     ║
║  On your iPhone:   http://${localIp}:${PORT}              ║
║  (iPhone must be on same WiFi as this laptop)                ║
║                                                              ║
║  Webhook endpoint: POST /webhook                             ║
║  Data stored in:   data.json (same folder as this file)      ║
║                                                              ║
╚══════════════════════════════════════════════════════════════╝
`);
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n❌ Port ${PORT} already in use. Try: PORT=3002 node webhook-server.js\n`);
  } else {
    console.error('Server error:', e);
  }
  process.exit(1);
});

/**
 * ─── DEPLOY TO RAILWAY (free, runs 24/7) ─────────────────────────────────────
 *
 * 1. Create a free account at railway.app (sign in with GitHub)
 *
 * 2. Put these 3 files in a folder on your computer:
 *      webhook-server.js   ← this file
 *      rental-tracker.html ← the app
 *      package.json        ← the other file provided
 *
 * 3. Go to github.com → New repository → name it "rental-tracker"
 *    Drag all 3 files into it → Commit
 *
 * 4. In Railway: New Project → Deploy from GitHub repo → pick rental-tracker
 *    Railway auto-detects Node and deploys it.
 *
 * 5. In Railway dashboard: click your service → Settings → Networking
 *    → Generate Domain → copy the URL (e.g. rental-tracker.up.railway.app)
 *
 * 6. That URL is now your app — open it on any device, any time.
 *    Make.com webhook URL: https://rental-tracker.up.railway.app/webhook
 *
 * ─── IMPORTANT: Persistent data on Railway ───────────────────────────────────
 *
 * Data saves to data.json. On Railway free tier, this file persists between
 * restarts but MAY be wiped on redeploy. To protect your data:
 *
 * Option A (easiest): Export CSV from the app regularly as a backup.
 *
 * Option B (proper): In Railway dashboard → your service → Storage
 *   → Add Volume → mount path: /app
 *   This gives you a permanent disk that survives all redeploys.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 */
