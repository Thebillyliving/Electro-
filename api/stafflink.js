// Staff login links. The link holds the staff login in an encrypted blob that only this server can open.
// Needs the Vercel environment variable LINK_SECRET (any long random text).
const crypto = require('crypto');
const PROJECT = 'electroap';
const API_KEY = 'AIzaSyDe-2OdWJj2lMrOENFxaedGdigAmdtq0fc'; // public Firebase web key
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const key = () => crypto.createHash('sha256').update(String(process.env.LINK_SECRET || '')).digest();
const b64 = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function seal(obj) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv), ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]); return b64(Buffer.concat([iv, c.getAuthTag(), ct])); }
function unseal(s) { const b = unb64(s), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')); }
const idt = (path, body) => fetch(`https://identitytoolkit.googleapis.com/v1/${path}?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
module.exports = async (req, res) => {
  const send = (c, o) => { res.statusCode = c; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };
  try {
    if (!process.env.LINK_SECRET) return send(200, { ok: false, status: 'not_configured' });
    let B = req.body; if (typeof B === 'string') { try { B = JSON.parse(B); } catch (e) { B = {}; } } B = B || {};
    if (B.action === 'open') {
      let o; try { o = unseal(B.k); } catch (e) { return send(200, { ok: false, status: 'bad_link' }); }
      if (!o.t || Date.now() - o.t > 7 * 864e5) return send(200, { ok: false, status: 'expired' });
      return send(200, { ok: true, e: o.e, p: o.p });
    }
    if (B.action === 'make') {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const lk = await idt('accounts:lookup', { idToken: tok }), uid = lk && lk.users && lk.users[0] && lk.users[0].localId;
      if (!uid) return send(200, { ok: false, status: 'not_signed_in' });
      const a = await fetch(`${FS}/admins/${uid}`, { headers: { Authorization: 'Bearer ' + tok } });
      if (!a.ok) return send(200, { ok: false, status: 'not_admin' });
      const email = String(B.email || '').trim().toLowerCase(), pw = String(B.password || '');
      const si = await idt('accounts:signInWithPassword', { email, password: pw, returnSecureToken: true });
      if (!si.idToken) return send(200, { ok: false, status: 'bad_password' });
      const sd = await fetch(`${FS}/staff/${si.localId}`, { headers: { Authorization: 'Bearer ' + si.idToken } });
      if (!sd.ok) return send(200, { ok: false, status: 'not_staff' });
      const f = (await sd.json()).fields || {};
      if ((f.active && f.active.booleanValue === false) || (f.removed && f.removed.booleanValue)) return send(200, { ok: false, status: 'not_staff' });
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'www.rocero.com.ng').split(',')[0];
      return send(200, { ok: true, link: `https://${host}/s/${seal({ e: email, p: pw, t: Date.now() })}` });
    }
    return send(400, { ok: false, status: 'bad_request' });
  } catch (e) { return send(200, { ok: false, status: 'error' }); }
};
