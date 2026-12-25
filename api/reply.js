// Admin replies to a problem report by email (Resend).
// POST {id, text} with the admin's Firebase login token in Authorization.
// Vercel env: RESEND_API_KEY, RESEND_FROM (e.g. Rocero <no-reply@rocero.com.ng>), optional SUPPORT_EMAIL (reply-to).
const { token, getDoc, patch } = require('./paystack.js').h;
const API_KEY = 'AIzaSyDe-2OdWJj2lMrOENFxaedGdigAmdtq0fc';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function whoami(idToken) {
  if (!idToken) return null;
  try {
    const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
    const j = await r.json(); const u = j.users && j.users[0]; return u ? { uid: u.localId } : null;
  } catch (e) { return null; }
}
module.exports = async (req, res) => {
  const send = (c, o) => { res.statusCode = c; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };
  try {
    if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } } b = b || {};
    const me = await whoami(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!me) return send(401, { ok: false, error: 'Please login again.' });
    const t = await token();
    const adm = await getDoc('admins/' + me.uid, t), st = adm ? null : await getDoc('staff/' + me.uid, t);
    if (!adm && !(st && st.active !== false && (st.tabs || []).includes('reports'))) return send(403, { ok: false, error: 'Not allowed.' });
    const text = String(b.text || '').trim().slice(0, 4000);
    if (text.length < 2) return send(200, { ok: false, error: 'Write your reply first.' });
    const rep = await getDoc('reports/' + String(b.id || '').replace(/[^\w-]/g, ''), t);
    if (!rep) return send(200, { ok: false, error: 'Report not found.' });
    if (!rep.email) return send(200, { ok: false, error: 'This person gave no email. Reply by phone: ' + (rep.phone || 'no number') });
    if (!process.env.RESEND_API_KEY) return send(200, { ok: false, error: 'Email sending is not set up (RESEND_API_KEY missing in Vercel).' });
    const support = process.env.SUPPORT_EMAIL || 'roserosupport@gmail.com';
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || 'Rocero <onboarding@resend.dev>', to: [rep.email], reply_to: support, subject: 'Re: your report to Rocero',
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:20px"><h2 style="color:#ff6a00;margin:0 0 14px">Rocero</h2><p>Hello ${esc(rep.name || '')},</p><p style="white-space:pre-wrap">${esc(text)}</p><p style="color:#6b7280;font-size:13px;margin-top:22px">You wrote:</p><blockquote style="margin:0;padding:8px 12px;border-left:3px solid #e5e7eb;color:#6b7280;white-space:pre-wrap">${esc(rep.message || '')}</blockquote><p style="color:#9ca3af;font-size:12px;margin-top:22px">Reply to this email or write to ${esc(support)}.</p></div>`,
        text: text + '\n\nYou wrote:\n' + (rep.message || '')
      })
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); return send(200, { ok: false, error: 'Could not send the email. ' + (e.message || '') }); }
    const replies = (rep.replies || []).concat([{ text, at: new Date().toISOString(), by: 'Rocero' }]);
    await patch('reports/' + rep.id, { replies, status: 'Replied' }, t);
    return send(200, { ok: true, replies });
  } catch (e) { return send(200, { ok: false, error: 'Something went wrong. Try again.' }); }
};
