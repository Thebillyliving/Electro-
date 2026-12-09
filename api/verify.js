// Rocero email confirmation with Resend. Runs on Vercel (free).
// POST {action:'send'}            -> emails a 6-digit code to the signed-in customer's email
// POST {action:'check', code:'123456'} -> confirms the code and marks users/<uid>.emailVerified = true
// The customer's Firebase login token goes in the Authorization header. The code is stored hashed.
// Vercel env needed: RESEND_API_KEY, RESEND_FROM (e.g. Rocero <no-reply@rocero.com.ng>), plus the ROBOT_* ones already set.
const crypto = require('crypto');
const { token, getDoc, patch } = require('./paystack.js').h;
const API_KEY = 'AIzaSyDe-2OdWJj2lMrOENFxaedGdigAmdtq0fc'; // public Firebase web key
const PHONE_DOMAIN = '@phone.rocero.com.ng';
const hash = (uid, code) => crypto.createHash('sha256').update(uid + ':' + code + ':' + (process.env.ROBOT_PASSWORD || 'x')).digest('hex');

async function whoami(idToken) {
  if (!idToken) return null;
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
  const j = await r.json().catch(() => ({}));
  const u = j.users && j.users[0];
  return u ? { uid: u.localId, email: String(u.email || '') } : null;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

module.exports = async (req, res) => {
  const send = (c, o) => { res.statusCode = c; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };
  try {
    if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } } b = b || {};
    const me = await whoami(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!me) return send(401, { ok: false, error: 'Please login again.' });
    if (!me.email || me.email.endsWith(PHONE_DOMAIN)) return send(200, { ok: false, error: 'This account uses a phone number. There is no email to confirm.' });
    const t = await token();
    const user = await getDoc('users/' + me.uid, t);
    if (user && user.emailVerified) return send(200, { ok: true, already: true });

    if (b.action === 'send') {
      if (!process.env.RESEND_API_KEY) return send(200, { ok: false, error: 'Email sending is not set up yet (RESEND_API_KEY missing in Vercel).' });
      const v = (await getDoc('verify/' + me.uid, t)) || {};
      const now = Date.now();
      if (v.sentAt && now - v.sentAt < 45000) return send(200, { ok: false, error: 'Please wait a minute before asking for another code.' });
      const hourOk = v.hourStart && now - v.hourStart < 3600000;
      const n = hourOk ? (v.hourN || 0) : 0;
      if (n >= 5) return send(200, { ok: false, error: 'Too many codes requested. Try again in an hour.' });
      const code = String(crypto.randomInt(100000, 1000000));
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: process.env.RESEND_FROM || 'Rocero <onboarding@resend.dev>', to: [me.email], subject: 'Your Rocero confirmation code: ' + code,
          html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:20px"><h2 style="color:#ff6a00;margin:0 0 12px">Rocero</h2><p>Use this code to confirm your email:</p><p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:16px 0">${esc(code)}</p><p style="color:#666;font-size:13px">It expires in 10 minutes. If you did not create a Rocero account, ignore this email.</p></div>`,
          text: 'Your Rocero confirmation code is ' + code + '. It expires in 10 minutes.'
        })
      });
      if (!r.ok) { const e = await r.json().catch(() => ({})); return send(200, { ok: false, error: 'Could not send the email. ' + (e.message || 'Check the Resend key and sender domain.') }); }
      await patch('verify/' + me.uid, { h: hash(me.uid, code), exp: now + 600000, tries: 0, sentAt: now, hourStart: hourOk ? v.hourStart : now, hourN: n + 1 }, t);
      return send(200, { ok: true });
    }

    if (b.action === 'check') {
      const code = String(b.code || '').replace(/\D/g, '');
      const v = await getDoc('verify/' + me.uid, t);
      if (!v || !v.h || !v.exp) return send(200, { ok: false, error: 'Ask for a new code first.' });
      if (Date.now() > v.exp) return send(200, { ok: false, error: 'That code has expired. Ask for a new one.' });
      if ((v.tries || 0) >= 5) return send(200, { ok: false, error: 'Too many wrong tries. Ask for a new code.' });
      const a = Buffer.from(hash(me.uid, code)), c = Buffer.from(String(v.h));
      if (code.length !== 6 || a.length !== c.length || !crypto.timingSafeEqual(a, c)) {
        await patch('verify/' + me.uid, { tries: (v.tries || 0) + 1 }, t);
        return send(200, { ok: false, error: 'Wrong code. Check and try again.' });
      }
      await patch('users/' + me.uid, { emailVerified: true, emailVerifiedAt: new Date().toISOString() }, t);
      await patch('verify/' + me.uid, { h: '', exp: 0 }, t);
      return send(200, { ok: true });
    }
    return send(400, { ok: false, error: 'Unknown action' });
  } catch (e) { return send(200, { ok: false, error: 'Server problem: ' + String(e.message || e).slice(0, 120) }); }
};
