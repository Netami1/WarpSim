// Logs a Bambu printer's temperatures from Bambu's cloud while a test print runs and cools, with no
// window to keep open. It listens to the status the printer already sends to Bambu's cloud (the stream
// Bambu Studio and Bambu Handy read) and writes a CSV row every interval. Read-only: the one thing it
// ever sends the printer is "pushall", the request for a full status report that Bambu Studio sends too.
// No printer settings to change (no LAN-only or developer mode).
//
//   node calibration/cloudlog.mjs login                 sign in once (asks for your Bambu account in this
//                                                       terminal); keeps the token in your user profile
//   node calibration/cloudlog.mjs log --out <folder> [--interval 30] [--minutes 180] [--printer <name>]
//
// The token is kept in %LOCALAPPDATA%\WarpSim\bambu-cloud.json (outside the repo) and lasts about three
// months; run login again when it runs out. BAMBU_REGION=cn for the China servers.
// CSV columns: time, elapsed_s, then each nozzle (on the H2D, nozzle_0 is the right one and nozzle_1 the left),
// the bed and the chamber (actual and target, °C; a target shows only while the printer reports one),
// percent, layer, remaining (min), state. state.jsonl beside it keeps the full status every tick, so
// a field read wrong can be checked; it may hold printer details, so keep it out of git.
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

const REGION = process.env.BAMBU_REGION === 'cn' ? 'cn' : 'us';
const API = REGION === 'cn' ? 'https://api.bambulab.cn' : 'https://api.bambulab.com';
const BROKER = REGION === 'cn' ? 'cn.mqtt.bambulab.com' : 'us.mqtt.bambulab.com';
const STORE = process.env.WARPSIM_CLOUD_STORE || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.config'), 'WarpSim', 'bambu-cloud.json');

// ---------- small helpers ----------
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.startsWith(q)) process.stdout.write(q); };
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}
async function api(method, url, token, body) {
  const r = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON: a block page or an error page */ }
  if (!r.ok || !json) throw new Error(`${method} ${new URL(url).pathname}: HTTP ${r.status}${json ? ' ' + (json.message || json.error || '') : ' (not a JSON answer; the server may be refusing scripts)'}`);
  return json;
}

// ---------- login ----------
async function login() {
  console.log(`Signing in to Bambu's ${REGION === 'cn' ? 'China' : 'global'} cloud. Nothing typed here is shown or stored except the token you get back.`);
  let token = '';
  const how = (await ask('Sign in with email + password (1) or paste a token from bambulab.com (2)? [1] ')) || '1';
  if (how === '2') {
    console.log('In a browser signed in at bambulab.com: developer tools > Application > Cookies > bambulab.com > "token". Copy its value.');
    token = await ask('Token: ', true);
  } else {
    const account = await ask('Email: ');
    const password = await ask('Password: ', true);
    let r = await api('POST', `${API}/v1/user-service/user/login`, null, { account, password, apiError: '' });
    if (!r.accessToken && r.loginType === 'verifyCode') {
      await api('POST', `${API}/v1/user-service/user/sendemail/code`, null, { email: account, type: 'codeLogin' });
      const code = await ask('Bambu emailed you a code. Code: ');
      r = await api('POST', `${API}/v1/user-service/user/login`, null, { account, code });
    } else if (!r.accessToken && r.loginType === 'tfa') {
      const tfaCode = await ask('Two-factor code from your authenticator app: ');
      const t = await fetch('https://bambulab.com/api/sign-in/tfa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tfaKey: r.tfaKey, tfaCode }) });
      const m = /(?:^|[;,]\s*)token=([^;]+)/.exec(t.headers.get('set-cookie') || '');
      if (!m) throw new Error(`two-factor sign-in failed (HTTP ${t.status}); try option 2, the token from the browser`);
      r = { accessToken: m[1] };
    }
    if (!r.accessToken) throw new Error('sign-in gave no token' + (r.loginType ? ` (it asked for "${r.loginType}")` : '') + '; try option 2, the token from the browser');
    token = r.accessToken;
  }
  const pref = await api('GET', `${API}/v1/design-user-service/my/preference`, token);
  if (!pref.uid) throw new Error('could not read your user id with that token');
  const bind = await api('GET', `${API}/v1/iot-service/api/user/bind`, token);
  const printers = (bind.devices || []).map((d) => ({ serial: d.dev_id, name: d.name, model: d.dev_product_name || d.dev_model_name }));
  if (!printers.length) throw new Error('no printers are bound to this account');
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  fs.writeFileSync(STORE, JSON.stringify({ region: REGION, uid: String(pref.uid), token, printers, savedAt: new Date().toISOString() }, null, 1));
  console.log(`Saved to ${STORE}. Printers: ${printers.map((p) => `${p.name} (${p.model})`).join(', ')}`);
}

// ---------- a minimal MQTT 3.1.1 client: connect, subscribe, publish, ping ----------
const str = (s) => { const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
function packet(type, body) {
  const len = []; let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
  return Buffer.concat([Buffer.from([type, ...len]), body]);
}
function mqtt({ host, user, pass, onConnect, onMessage, onClose }) {
  const sock = tls.connect({ host, port: 8883, servername: host });
  let buf = Buffer.alloc(0), ping = null;
  sock.on('secureConnect', () => {
    const id = 'warpsim-log-' + Math.random().toString(16).slice(2, 10);
    const head = Buffer.concat([str('MQTT'), Buffer.from([4, 0xc2, 0, 60])]); // user + password + clean session, keepalive 60 s
    sock.write(packet(0x10, Buffer.concat([head, str(id), str(user), str(pass)])));
  });
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      let mul = 1, len = 0, i = 1, byte;
      do { if (i >= buf.length) return; byte = buf[i++]; len += (byte & 127) * mul; mul *= 128; } while (byte & 128);
      if (buf.length < i + len) return;
      const type = buf[0] >> 4, qos = (buf[0] >> 1) & 3, body = buf.subarray(i, i + len);
      buf = buf.subarray(i + len);
      if (type === 2) { // CONNACK
        if (body[1] !== 0) { console.error(`cloud refused the connection (code ${body[1]}${body[1] === 4 || body[1] === 5 ? ': token expired or wrong; run login again' : ''})`); if (body[1] === 4 || body[1] === 5) process.exit(1); sock.end(); return; }
        ping = setInterval(() => sock.write(Buffer.from([0xc0, 0])), 30000);
        onConnect({
          subscribe: (topic) => sock.write(packet(0x82, Buffer.concat([Buffer.from([0, 1]), str(topic), Buffer.from([0])]))),
          publish: (topic, payload) => sock.write(packet(0x30, Buffer.concat([str(topic), Buffer.from(payload)]))),
        });
      } else if (type === 3) { // PUBLISH
        const tl = body.readUInt16BE(0);
        onMessage(body.subarray(2, 2 + tl).toString(), body.subarray(2 + tl + (qos ? 2 : 0)).toString());
      }
    }
  });
  sock.on('error', (e) => console.error('connection error:', e.message));
  sock.on('close', () => { if (ping) clearInterval(ping); onClose(); });
  return sock;
}

// ---------- the status, merged from full and partial reports ----------
function merge(dst, src) {
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) merge(dst[k], v);
    else dst[k] = v;
  }
}
// H2D-era reports pack a temperature as (target << 16) | actual; older ones send plain numbers
const unpack = (v) => (typeof v === 'number' && v > 0xffff ? [v & 0xffff, v >>> 16] : [v, undefined]);
function readings(p) {
  const out = {};
  const ex = p.device?.extruder?.info;
  if (Array.isArray(ex) && ex.length) {
    for (const e of ex) { const [a, t] = unpack(e.temp); out[`nozzle_${e.id ?? 0}`] = a; out[`nozzle_${e.id ?? 0}_target`] = t; }
  } else {
    out.nozzle_0 = p.nozzle_temper; out.nozzle_0_target = p.nozzle_target_temper;
  }
  const bed = p.device?.bed?.info?.temp;
  if (bed !== undefined) { const [a, t] = unpack(bed); out.bed = a; out.bed_target = t; } else { out.bed = p.bed_temper; out.bed_target = p.bed_target_temper; }
  const ch = p.device?.ctc?.info?.temp;
  if (ch !== undefined) { const [a, t] = unpack(ch); out.chamber = a; out.chamber_target = t; } else { out.chamber = p.chamber_temper; }
  if (out.bed_target === undefined) out.bed_target = p.bed_target_temper;
  out.percent = p.mc_percent; out.layer = p.layer_num !== undefined ? `${p.layer_num}/${p.total_layer_num}` : undefined;
  out.remaining = p.mc_remaining_time; out.state = p.gcode_state;
  return out;
}

const localTime = (ms) => { const d = new Date(ms), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`; };
async function log() {
  if (!fs.existsSync(STORE)) { console.error('Not signed in: run  node calibration/cloudlog.mjs login  first.'); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(STORE, 'utf8'));
  const outDir = opt('out');
  if (!outDir) { console.error('--out <folder> is required'); process.exit(1); }
  const interval = Number(opt('interval', 30)), minutes = Number(opt('minutes', 180));
  const want = opt('printer');
  const pr = want ? cfg.printers.find((p) => p.name === want || p.serial === want) : cfg.printers.find((p) => /H2D/i.test(p.model || '')) || cfg.printers[0];
  if (!pr) { console.error(`no printer "${want}"; have: ${cfg.printers.map((p) => p.name).join(', ')}`); process.exit(1); }
  fs.mkdirSync(outDir, { recursive: true });
  const csv = path.join(outDir, 'temps.csv'), raw = path.join(outDir, 'state.jsonl');
  const cols = ['time', 'elapsed_s', 'nozzle_0', 'nozzle_0_target', 'nozzle_1', 'nozzle_1_target', 'bed', 'bed_target', 'chamber', 'chamber_target', 'percent', 'layer', 'remaining', 'state'];
  if (!fs.existsSync(csv)) fs.writeFileSync(csv, cols.join(',') + '\n');
  const state = {};
  let lastMsg = 0, client = null, sock = null;
  const t0 = Date.now(), end = t0 + minutes * 60000;
  const connect = () => {
    sock = mqtt({
      host: BROKER, user: 'u_' + cfg.uid, pass: cfg.token,
      onConnect: (c) => {
        client = c;
        console.log(`connected; logging ${pr.name} (${pr.model}) every ${interval} s until ${new Date(end).toLocaleTimeString()}`);
        c.subscribe(`device/${pr.serial}/report`);
        c.publish(`device/${pr.serial}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall' } }));
      },
      onMessage: (_t, payload) => { try { const m = JSON.parse(payload); if (m.print) { merge(state, m.print); lastMsg = Date.now(); } } catch { /* ignore */ } },
      onClose: () => { client = null; if (Date.now() < end) { console.error('disconnected; reconnecting in 10 s'); setTimeout(connect, 10000); } },
    });
  };
  connect();
  const tick = () => {
    const now = Date.now();
    const r = readings(state);
    const row = { time: localTime(now), elapsed_s: Math.round((now - t0) / 1000), ...r };
    if (!lastMsg) row.state = 'no report yet';
    else if (now - lastMsg > 120000) row.state = `stale ${Math.round((now - lastMsg) / 1000)} s` + (r.state ? ` (${r.state})` : '');
    fs.appendFileSync(csv, cols.map((c) => (row[c] ?? '')).join(',') + '\n');
    fs.appendFileSync(raw, JSON.stringify({ t: row.time, print: state }) + '\n');
    console.log(`${row.time}  ${cols.slice(2).map((c) => `${c} ${row[c] ?? '-'}`).join('  ')}`);
    if (now >= end) { sock?.end(); process.exit(0); }
    // ask for a full report now and then, in case a partial one was missed (Bambu asks for no more than every 5 min)
    if (client && Math.round((now - t0) / 1000) % 600 < interval) client.publish(`device/${pr.serial}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall' } }));
  };
  setTimeout(() => { tick(); setInterval(tick, interval * 1000); }, 5000);
}

// ---------- the account's recent print jobs: when each started and ended (to time a removal) ----------
async function tasks() {
  if (!fs.existsSync(STORE)) { console.error('Not signed in: run  node calibration/cloudlog.mjs login  first.'); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(STORE, 'utf8'));
  const n = Number(opt('limit', 10));
  const j = await api('GET', `${API}/v1/user-service/my/tasks?limit=${n}`, cfg.token);
  const when = (t) => (t ? new Date(t).toLocaleString() : '-');
  for (const t of j.hits || []) {
    const mins = t.startTime && t.endTime ? ((new Date(t.endTime) - new Date(t.startTime)) / 60000).toFixed(0) + ' min' : '';
    console.log(`${when(t.startTime)}  ->  ${when(t.endTime)}  ${mins.padStart(8)}  status ${t.status}  ${t.deviceName || ''}  ${t.title || t.designTitle || ''}`);
  }
}

const cmd = args[0];
if (cmd === 'login') login().catch((e) => { console.error('Sign-in failed:', e.message); process.exit(1); });
else if (cmd === 'log') log();
else if (cmd === 'tasks') tasks().catch((e) => { console.error(e.message); process.exit(1); });
else console.log('usage: node calibration/cloudlog.mjs login | log --out <folder> [--interval 30] [--minutes 180] [--printer <name>] | tasks [--limit 10]');
