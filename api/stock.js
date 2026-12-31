// Takes stock (and counts the coupon) for a new order, on the server.
// Customers can no longer change product stock or coupons themselves.
const { h } = require('./paystack.js');
const API_KEY = 'AIzaSyDe-2OdWJj2lMrOENFxaedGdigAmdtq0fc'; // public Firebase web key
module.exports = async (req, res) => {
  const send = (c, o) => { res.statusCode = c; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };
  try {
    if (req.method !== 'POST') return send(405, { ok: false });
    let B = req.body; if (typeof B === 'string') { try { B = JSON.parse(B); } catch (e) { B = {}; } } B = B || {};
    const id = String(B.id || '').replace(/[^\w-]/g, '').slice(0, 40);
    const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!id || !tok) return send(400, { ok: false });
    const lk = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: tok }) })).json();
    const uid = lk && lk.users && lk.users[0] && lk.users[0].localId;
    if (!uid) return send(401, { ok: false });
    const t = await h.token();
    let o = null;
    for (let i = 0; i < 6 && !o; i++) { o = await h.getDoc('orders/' + id, t); if (!o) await new Promise(r => setTimeout(r, 1000)); }
    if (!o || o.userId !== uid) return send(200, { ok: false, status: 'no_order' });
    if (o.stockTaken || o.status !== 'Pending' || o.payStatus !== 'Pending') return send(200, { ok: true, status: 'already' });
    for (const it of (o.items || []).slice(0, 40)) {
      const q = Math.min(100, Math.max(0, Math.floor(Number(it.qty) || 0)));
      if (!q) continue;
      const p = await h.getDoc('products/' + String(it.id).replace(/[^\w-]/g, ''), t);
      if (!p) continue;
      await h.patch('products/' + p.id, { stock: Math.max(0, (Number(p.stock) || 0) - q), sold: (Number(p.sold) || 0) + q }, t);
    }
    if (o.coupon) {
      const r = await fetch(`${h.FS}/coupons?pageSize=200`, { headers: { Authorization: 'Bearer ' + t } });
      const cs = r.ok ? ((await r.json()).documents || []).map(d => { const x = { id: d.name.split('/').pop() }; for (const k in (d.fields || {})) x[k] = h.dec(d.fields[k]); return x; }) : [];
      const c = cs.find(x => String(x.code || '').toLowerCase() === String(o.coupon).toLowerCase());
      if (c) await h.patch('coupons/' + c.id, { used: (Number(c.used) || 0) + 1 }, t);
    }
    const up = { stockTaken: true };
    if (o.fulfil === 'delivery' && (o.delFee == null || o.delFee === '') && o.state) {
      const st = (await h.getDoc('settings/main', t)) || {}, lag = String(o.state).toLowerCase() === 'lagos';
      up.delFee = lag ? (Number(st.doorFee) > 0 ? Number(st.doorFee) : 1950) : (Number(st.doorFee2) > 0 ? Number(st.doorFee2) : 2950);
      up.delQuotedAt = new Date().toISOString(); up.promiseHrs = lag ? 24 : 72;
    }
    await h.patch('orders/' + id, up, t);
    return send(200, { ok: true });
  } catch (e) { return send(200, { ok: false, status: 'error' }); }
};
