// Rocero problem reports. Public: anyone (signed in or not) can send one.
// POST {name,email,phone,message}. If an Authorization header with a Firebase login token is present, the report is tied to that customer.
// Needs the same Vercel env as the other api files (ROBOT_*). No new env needed.
const { token, patch } = require('./paystack.js').h;
const API_KEY = 'AIzaSyDe-2OdWJj2lMrOENFxaedGdigAmdtq0fc';
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
async function whoami(idToken) {
  if (!idToken) return null;
  try {
    const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
    const j = await r.json(); const u = j.users && j.users[0]; return u ? { uid: u.localId, email: String(u.email || '') } : null;
  } catch (e) { return null; }
}
const HITS = new Map();
function tooMany(req, max, ms) { const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x', now = Date.now(); const a = (HITS.get(ip) || []).filter(t => now - t < ms); if (a.length >= max) { HITS.set(ip, a); return true; } a.push(now); HITS.set(ip, a); if (HITS.size > 5000) HITS.clear(); return false; }
module.exports = async (req, res) => {
  const send = (c, o) => { res.statusCode = c; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };
  try {
    if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } } b = b || {};
    const message = clean(b.message, 3000);
    if (tooMany(req, 5, 3600e3)) return send(200, { ok: false, error: 'Too many reports from this device. Try again later.' });
    if (message.length < 5) return send(200, { ok: false, error: 'Please describe the problem.' });
    const me = await whoami(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    let email = clean(b.email, 120); if (me && me.email && !/@phone\.rocero\.com\.ng$/.test(me.email) && !email) email = me.email;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(200, { ok: false, error: 'That email does not look right.' });
    const phone = clean(b.phone, 30);
    if (!email && !phone && !me) return send(200, { ok: false, error: 'Add an email or phone number so we can reply.' });
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const t = await token();
    await patch('reports/' + id, { name: clean(b.name, 80) || 'Customer', email, phone, uid: me ? me.uid : '', message, created: new Date().toISOString(), status: 'New', replies: [], source: clean(b.source, 20) || 'web' }, t);
    return send(200, { ok: true });
  } catch (e) { return send(200, { ok: false, error: 'Could not send right now. Please try again.' }); }
};
