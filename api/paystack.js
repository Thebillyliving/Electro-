// Rocero payment confirmation. Runs on Vercel (free).
// Called by the shop right after a customer pays, and by the Paystack webhook as a backup.
// It never trusts the browser: it asks Paystack directly whether the payment succeeded,
// checks the amount against the order and the catalogue, then marks the order Paid.
const PROJECT = 'electroap';
const API_KEY = 'AIzaSyDe-2OdWJj2lMrOENFxaedGdigAmdtq0fc'; // public Firebase web key
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

function dec(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) { const o = {}; const f = v.mapValue.fields || {}; for (const k in f) o[k] = dec(f[k]); return o; }
  return null;
}
const decDoc = d => { const o = { id: d.name.split('/').pop() }; const f = d.fields || {}; for (const k in f) o[k] = dec(f[k]); return o; };
const enc = v => v == null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };

let TOK = { v: '', exp: 0 };
async function token() {
  if (TOK.v && Date.now() < TOK.exp) return TOK.v;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.ROBOT_EMAIL, password: process.env.ROBOT_PASSWORD, returnSecureToken: true })
  });
  const j = await r.json();
  if (!r.ok || !j.idToken) throw new Error('robot login failed');
  TOK = { v: j.idToken, exp: Date.now() + 45 * 60 * 1000 };
  return TOK.v;
}
async function getDoc(path, t) {
  const r = await fetch(`${FS}/${path}`, { headers: { Authorization: 'Bearer ' + t } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('read ' + path + ' ' + r.status);
  return decDoc(await r.json());
}
async function listCol(col, t) {
  const r = await fetch(`${FS}/${col}?pageSize=300`, { headers: { Authorization: 'Bearer ' + t } });
  if (!r.ok) throw new Error('list ' + col + ' ' + r.status);
  return ((await r.json()).documents || []).map(decDoc);
}
async function patch(path, fields, t) {
  const mask = Object.keys(fields).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, enc(v)])) };
  const r = await fetch(`${FS}/${path}?${mask}`, { method: 'PATCH', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('write ' + path + ' ' + r.status);
}
const fprice = p => (Number(p.price) || 0) * (1 - (Number(p.discount) || 0) / 100);
const money = n => '₦' + Math.round(n).toLocaleString('en-NG');

async function debitWallet(o, t) {
  const cb = Number(o.cbUsed) || 0;
  if (!(cb > 0) || o.cbDebited) return;
  const w = (await getDoc('wallets/' + o.userId, t)) || { balance: 0, earned: 0, spent: 0, ledger: [] };
  const led = Array.isArray(w.ledger) ? w.ledger : [];
  if (led.some(x => x.order === o.id && x.type === 'spend')) return;
  const r2 = n => Math.round(n * 100) / 100;
  await patch('wallets/' + o.userId, { balance: Math.max(0, r2((Number(w.balance) || 0) - cb)), earned: Number(w.earned) || 0, spent: r2((Number(w.spent) || 0) + cb), ledger: [{ t: Date.now(), type: 'spend', amt: -cb, order: o.id, note: 'Used on order ' + o.id }, ...led].slice(0, 60) }, t);
}

async function confirm(ref) {
  const m = /^(ORD-[A-Z0-9]+)(?:-(I\d+|BAL|DEL))?-(\d{10,})$/.exec(ref || '');
  if (!m) return { ok: false, status: 'ignored' };
  const orderId = m[1], kind = m[2] || '';
  const pv = await fetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(ref), { headers: { Authorization: 'Bearer ' + process.env.PAYSTACK_SECRET } });
  const pj = await pv.json().catch(() => ({}));
  if (!pv.ok || !pj.status || !pj.data) return { ok: false, status: 'unverified' };
  const d = pj.data;
  if (d.status !== 'success') return { ok: false, status: 'not_successful' };
  if (d.currency && d.currency !== 'NGN') return { ok: false, status: 'wrong_currency' };
  if (d.metadata && d.metadata.orderId && d.metadata.orderId !== orderId) return { ok: false, status: 'mismatch' };

  const t = await token();
  const o = await getDoc('orders/' + orderId, t);
  if (!o) return { ok: false, status: 'order_not_found' };
  const paidK = Math.round(Number(d.amount)), paid = paidK / 100;
  if (kind === 'DEL') {
    // delivery fee, paid after the customer chose delivery and you set the price
    if (!(o.flow === 2 && o.fulfil === 'delivery' && o.delFee != null && o.delFee !== '' && isFinite(Number(o.delFee)))) return { ok: false, status: 'wrong_type' };
    if (o.delPaid) return { ok: true, status: 'already' };
    if (paidK < Math.round(Number(o.delFee) * 100)) {
      await patch('orders/' + orderId, { payNote: ('Delivery fee payment ' + money(paid) + ' ref ' + ref + ' is less than ' + money(o.delFee) + '. CHECK BEFORE SHIPPING').slice(0, 400) }, t);
      return { ok: true, status: 'review', why: ['delivery fee paid is less than the price'] };
    }
    await patch('orders/' + orderId, { delPaid: true, delPaidAt: new Date().toISOString(), delRef: ref, payVia: 'server' }, t);
    return { ok: true, status: 'paid' };
  }
  const plan = o.plan && Array.isArray(o.plan.schedule) ? o.plan : null;
  if (!!plan !== !!kind) return { ok: false, status: 'wrong_type' };
  const why = [], cb = Number(o.cbUsed) || 0;

  if (!plan) {
    if (o.payStatus === 'Paid') return { ok: true, status: 'already' };
    if (paidK < Math.round((Number(o.total) || 0) * 100)) why.push('amount paid ' + money(paid) + ' is less than order total ' + money(o.total));
  } else {
    if (plan.schedule.some(x => x.ref === ref)) return { ok: true, status: 'already' };
    const pend = plan.schedule.filter(x => x.status !== 'Paid');
    if (kind === 'BAL') {
      if (!pend.length) return { ok: true, status: 'already' };
      const need = pend.reduce((a, x) => a + Number(x.amount), 0);
      if (paidK < Math.round(need * 100)) why.push('amount paid ' + money(paid) + ' is less than the balance ' + money(need));
    } else {
      const it = plan.schedule[Number(kind.slice(1))];
      if (!it) return { ok: false, status: 'bad_installment' };
      if (it.status === 'Paid') {
        await patch('orders/' + orderId, { payNote: ('Extra payment ' + money(paid) + ' ref ' + ref + ' for an installment already paid. Refund it.').slice(0, 400) }, t);
        return { ok: true, status: 'duplicate' };
      }
      if (paidK < Math.round(Number(it.amount) * 100)) why.push('amount paid ' + money(paid) + ' is less than the installment ' + money(it.amount));
    }
  }
  try {
    const [prods, settings, coupons] = await Promise.all([listCol('products', t), getDoc('settings/main', t), listCol('coupons', t).catch(() => [])]);
    const items = Array.isArray(o.items) ? o.items : [];
    let cat = 0, own = 0; const found = [];
    for (const it of items) {
      const p = prods.find(x => x.id === it.id);
      if (!p) { why.push('product missing: ' + it.name); continue; }
      found.push({ p, sub: fprice(p) * (Number(it.qty) || 0) });
      cat += fprice(p) * (Number(it.qty) || 0); own += (Number(it.price) || 0) * (Number(it.qty) || 0);
    }
    if (cb < 0) why.push('invalid cashback');
    if (cb > 0) {
      if (cb > (Number(o.subtotal) || 0) - (Number(o.discount) || 0) + (Number(o.vat) || 0) + 1) why.push('cashback is more than the order');
      if (!o.cbDebited) { const w = await getDoc('wallets/' + o.userId, t); if (!w || (Number(w.balance) || 0) < cb - 0.01) why.push('cashback balance too low'); }
    }
    if (Math.abs(own - (Number(o.subtotal) || 0)) > 1) why.push('item prices do not add up');
    if ((Number(o.subtotal) || 0) < cat * 0.95 - 1) why.push('items priced below the catalogue');
    const disc = Number(o.discount) || 0;
    if (disc > 1) {
      const c = coupons.find(k => String(k.code).toLowerCase() === String(o.coupon || '').toLowerCase() && k.active !== false);
      const max = c ? (c.type === 'percent' ? o.subtotal * c.value / 100 : Math.min(Number(c.value), o.subtotal)) : 0;
      if (!c || disc > max + 1) why.push('discount not valid');
    }
    const vatPct = settings && settings.vat != null ? Number(settings.vat) : 7.5;
    if ((Number(o.vat) || 0) < ((Number(o.subtotal) || 0) - disc) * vatPct / 100 - 1) why.push('VAT too low');
    if ((Number(o.total) || 0) < (Number(o.subtotal) || 0) - disc + (Number(o.vat) || 0) + (Number(o.shipping) || 0) - cb - 1) why.push('total does not add up');
    if (plan) {
      const sum = plan.schedule.reduce((a, x) => a + Number(x.amount), 0);
      if (Math.abs(sum - Math.round(Number(o.total) || 0)) > 1) why.push('installments do not add up to the total');
      if (!found.length || !found.every(x => x.p.instOn)) why.push('product not enabled for installments');
      else {
        const minPct = Math.min(90, Math.max(1, Number(settings && settings.instMin) || 10)), months = Math.min(24, Math.max(1, Math.round(Number(settings && settings.instMonths) || 3)));
        const need = Math.round(Math.round(Number(o.total) || 0) * minPct / 100);
        if (Number(plan.schedule[0].amount) < need - 1) why.push('deposit below the minimum (' + money(need) + ')');
        if (plan.schedule.length - 1 > months) why.push('more installments than allowed');
      }
      if (plan.schedule.some(x => !(Number(x.amount) > 0))) why.push('invalid installment amount');
    }
  } catch (e) { why.push('could not check prices (' + String(e.message || e).slice(0, 60) + ')'); }

  if (why.length) {
    await patch('orders/' + orderId, { payNote: ('Paystack ' + money(paid) + ' ref ' + ref + '. CHECK BEFORE SHIPPING: ' + why.join('; ')).slice(0, 400) }, t);
    return { ok: true, status: 'review', why };
  }
  const now = new Date().toISOString();
  if (!plan) {
    const f = { payStatus: 'Paid', payRef: ref, paidAt: now, payChannel: String(d.channel || ''), payVia: 'server' };
    if (o.status === 'Pending') { f.status = 'Processing'; f.track = (Array.isArray(o.track) ? o.track : []).concat([{ t: Date.now(), s: 'Payment received', loc: '', note: '' }]); }
    if (cb > 0) { await debitWallet(o, t); f.cbDebited = true; }
    if (o.status === 'Cancelled') f.payNote = 'Paid after the order was cancelled. Refund or reinstate.';
    await patch('orders/' + orderId, f, t);
    return { ok: true, status: 'paid' };
  }
  const mark = x => { x.status = 'Paid'; x.paidAt = now; x.method = 'card'; x.ref = ref; };
  if (kind === 'BAL') plan.schedule.filter(x => x.status !== 'Paid').forEach(mark); else mark(plan.schedule[Number(kind.slice(1))]);
  const tot = plan.schedule.filter(x => x.status === 'Paid').reduce((a, x) => a + Number(x.amount), 0), all = plan.schedule.every(x => x.status === 'Paid');
  const f = { plan, paidTotal: tot, payStatus: all ? 'Paid' : 'Partial', payRef: ref, paidAt: now, payChannel: String(d.channel || ''), payVia: 'server' };
  if (o.status === 'Pending') { f.status = 'Processing'; f.track = (Array.isArray(o.track) ? o.track : []).concat([{ t: Date.now(), s: 'Payment received', loc: '', note: '' }]); }
  if (cb > 0) { await debitWallet(o, t); f.cbDebited = true; }
  if (o.status === 'Cancelled') f.payNote = 'Paid after the order was cancelled. Refund or reinstate.';
  await patch('orders/' + orderId, f, t);
  return { ok: true, status: 'paid' };
}

module.exports = async (req, res) => {
  const post = req.method === 'POST';
  const send = (c, o) => { res.statusCode = c; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };
  try {
    let ref = '';
    if (post) {
      let b = req.body;
      if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
      if (!b || typeof b !== 'object') { let raw = ''; for await (const c of req) raw += c; try { b = JSON.parse(raw); } catch (e) { b = {}; } }
      if (b.event && b.event !== 'charge.success') return send(200, { ok: true, status: 'ignored' });
      ref = b.data && b.data.reference;
    } else ref = (req.query || {}).reference;
    if (!post && (req.query || {}).diag) {
      const d = { PAYSTACK_SECRET: !!process.env.PAYSTACK_SECRET, ROBOT_EMAIL: !!process.env.ROBOT_EMAIL, ROBOT_PASSWORD: !!process.env.ROBOT_PASSWORD };
      try { const t = await token(); d.robotLogin = true; try { const a = await getDoc('admins/' + JSON.parse(Buffer.from(t.split('.')[1], 'base64').toString()).user_id, t); d.robotIsOwner = !!(a && a.role === 'owner'); } catch (e) { d.robotIsOwner = false; } } catch (e) { d.robotLogin = false; }
      if (d.PAYSTACK_SECRET) { try { const r = await fetch('https://api.paystack.co/balance', { headers: { Authorization: 'Bearer ' + process.env.PAYSTACK_SECRET } }); d.paystackKey = r.ok ? 'ok' : 'rejected (' + r.status + ')'; } catch (e) { d.paystackKey = 'unreachable'; } }
      return send(200, d);
    }
    if (!process.env.PAYSTACK_SECRET || !process.env.ROBOT_EMAIL || !process.env.ROBOT_PASSWORD) return send(post ? 500 : 200, { ok: false, status: 'not_configured' });
    return send(200, await confirm(String(ref || '')));
  } catch (e) {
    return send(post ? 500 : 200, { ok: false, status: 'error', detail: String(e && e.message || e).slice(0, 80) });
  }
};
module.exports.confirm = confirm;
module.exports.h = { token, getDoc, patch, FS, PROJECT, dec, enc };
