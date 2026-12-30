// Rocero SEO pages: runs on Vercel, reads your public Firestore data and returns
// crawlable HTML for products, categories, cities and policies, plus sitemap and robots.
const PROJECT = 'electroap';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

const CITIES = ['Lagos','Abuja','Port Harcourt','Ibadan','Kano','Benin City','Enugu','Kaduna','Warri','Abeokuta','Owerri','Asaba','Uyo','Jos','Ilorin'];
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PICK_DEF = '63 Jagunmolu Street, Somolu, Bariga, Lagos';
const DAYSET = { 'mon-sat': ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], 'mon-fri': ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], all: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] };
const DAYTXT = { 'mon-sat': 'Monday to Saturday', 'mon-fri': 'Monday to Friday', all: 'Every day' };
const t12 = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); if (!m) return t; const h = +m[1]; return ((h + 11) % 12 + 1) + (m[2] === '00' ? '' : ':' + m[2]) + (h < 12 ? ' AM' : ' PM'); };
function pickInfo(s) {
  const k = DAYSET[s.pickupDays] ? s.pickupDays : 'mon-sat', op = /^\d{1,2}:\d{2}$/.test(s.pickupOpen || '') ? s.pickupOpen : '09:00', cl = /^\d{1,2}:\d{2}$/.test(s.pickupClose || '') ? s.pickupClose : '18:00';
  return { addr: s.pickupAddr || PICK_DEF, days: DAYSET[k], opens: op, closes: cl, text: `${DAYTXT[k]}, ${t12(op)} to ${t12(cl)}` };
}
const placeLd = (s, o) => { const i = pickInfo(s); return { '@type': 'Place', name: (s.name || 'Rocero') + ' store pickup', address: { '@type': 'PostalAddress', streetAddress: i.addr, addressLocality: 'Lagos', addressCountry: 'NG' }, openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: i.days, opens: i.opens, closes: i.closes }] }; };
const money = n => '₦' + Math.round(Number(n) || 0).toLocaleString('en-NG');
const fprice = p => Math.round((Number(p.price) || 0) * (1 - (Number(p.discount) || 0) / 100));

function dec(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue.fields || {});
  return null;
}
function decFields(f) { const o = {}; for (const k in f) o[k] = dec(f[k]); return o; }
function decDoc(d) { return { id: d.name.split('/').pop(), ...decFields(d.fields || {}) }; }

async function list(col) {
  const out = []; let token = '';
  for (let i = 0; i < 10; i++) {
    const r = await fetch(`${BASE}/${col}?pageSize=300${token ? '&pageToken=' + token : ''}`);
    if (!r.ok) throw new Error(col + ' ' + r.status);
    const j = await r.json();
    (j.documents || []).forEach(d => out.push(decDoc(d)));
    if (!j.nextPageToken) break;
    token = encodeURIComponent(j.nextPageToken);
  }
  return out;
}
async function settings() {
  try { const r = await fetch(`${BASE}/settings/main`); if (r.ok) return decDoc(await r.json()); } catch (e) {}
  return {};
}

const origin = req => `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
const firstImg = p => p.image || (Array.isArray(p.images) ? p.images.find(x => x) : '') || '';
const extOf = d => { const m = /^data:image\/(\w+)/.exec(String(d)); return m ? (m[1] === 'jpeg' ? 'jpg' : m[1]) : 'jpg'; };
const imgUrl = (p, o) => { const f = firstImg(p); return !f ? o + '/icon-512.png' : String(f).startsWith('data:') ? `${o}/img/${p.id}.${extOf(f)}` : f; };
const imgUrls = (p, o) => { const l = (Array.isArray(p.images) && p.images.length ? p.images : [firstImg(p)]).filter(Boolean).slice(0, 6); return l.length ? l.map((x, i) => String(x).startsWith('data:') ? `${o}/img/${p.id}${i ? '~' + i : ''}.${extOf(x)}` : x) : [o + '/icon-512.png']; };
// Product links use the product name only (no id). Names that repeat get the last 4 characters of the id.
let SLUGS = {};
const shortSlug = n => { const w = slugify(n).split('-').filter(Boolean); let o = ''; for (const x of w.slice(0, 4)) { if (o && (o + '-' + x).length > 36) break; o = o ? o + '-' + x : x; } return o || 'product'; };
function slugMap(all, short) {
  const base = {}, cnt = {}, m = {};
  all.forEach(p => { const b = p.slug || (short ? shortSlug(p.name) : (slugify(p.name) || 'category')); base[p.id] = b; cnt[b] = (cnt[b] || 0) + 1; });
  all.forEach(p => { const b = base[p.id]; m[p.id] = (p.slug || cnt[b] <= 1) ? b : b + '-' + String(p.id).slice(-4); });
  return m;
}
const pUrl = (p, o) => `${o}/p/${SLUGS[p.id] || slugify(p.name) || p.id}`;
let CSLUGS = {};
const cSlugOf = c => CSLUGS[c.id] || slugify(c.name) || c.id;
const cUrl = (c, o) => `${o}/c/${cSlugOf(c)}`;
const POLS = require('./policies.js');
const OLD_INFO = { privacy: 'privacy', terms: 'terms', returns: 'return', delivery: 'delivery' };

const CSS = `:root{--acc:#ff6a00;--green:#16a34a}*{box-sizing:border-box;margin:0;padding:0}body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fafaf7;color:#141414;line-height:1.5}a{color:inherit}.top{background:#141414;color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:center}.top b{font-size:20px}.top b span{color:var(--acc)}.top a{text-decoration:none}.wrap{max-width:900px;margin:0 auto;padding:16px}h1{font-size:24px;margin:8px 0}h2{font-size:18px;margin:18px 0 8px}.mut{color:#6b7280;font-size:13px}.price{font-size:26px;font-weight:700;color:var(--acc);margin:8px 0}.old{color:#9ca3af;text-decoration:line-through;font-size:15px;margin-left:8px;font-weight:400}.btn{display:inline-block;background:var(--acc);color:#fff;padding:12px 20px;border-radius:10px;font-weight:600;text-decoration:none;margin:6px 6px 6px 0}.btn.g{background:var(--green)}.btn.d{background:#141414}.pd{display:grid;grid-template-columns:1fr 1fr;gap:20px}.pd img{width:100%;border-radius:12px;background:#fff}@media(max-width:640px){.pd{grid-template-columns:1fr}}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}.card{background:#fff;border:1px solid #e8e8e3;border-radius:12px;padding:10px;text-decoration:none;display:block}.card img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px}.card .n{font-size:13px;margin:6px 0 2px}.card .p{color:var(--acc);font-weight:700}table{width:100%;border-collapse:collapse}td{padding:6px 8px;border-bottom:1px solid #e8e8e3}.foot{background:#141414;color:#cbd5e1;padding:20px 16px;margin-top:30px;font-size:13px;text-align:center}.foot a{color:#86efac;margin:0 6px}.crumb{font-size:13px;color:#6b7280}
body{background:#f6f7f9;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.top{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.92);backdrop-filter:blur(10px);color:#111;border-bottom:1px solid #eceef1;padding:10px 14px}
.top .bk{font-size:28px;font-weight:900;line-height:1;width:42px;height:42px;display:flex;align-items:center;justify-content:center;border-radius:12px;background:#f1f3f5}
.top b{font-size:19px;letter-spacing:.5px}.top .shop{background:#111;color:#fff;padding:9px 15px;border-radius:99px;font-size:13px;font-weight:600}
.wrap{max-width:860px;padding:18px 16px 10px}
h1{font-size:30px;line-height:1.15;letter-spacing:-.02em;font-weight:800;margin:6px 0 10px}h2{font-size:20px;font-weight:750;margin:26px 0 10px;letter-spacing:-.01em}
p{margin:0 0 12px;color:#374151}
.hero{background:linear-gradient(135deg,#fff7ed,#ecfdf5);border:1px solid #eceef1;border-radius:24px;padding:26px 22px;margin-bottom:18px}
.hero .ic{width:56px;height:56px;border-radius:18px;background:#fff;box-shadow:0 6px 18px rgba(0,0,0,.07);display:flex;align-items:center;justify-content:center;font-size:28px;margin-bottom:14px}
.hero h1{margin:0 0 6px}.hero p{margin:0;color:#4b5563;font-size:15px}
.prose{background:#fff;border:1px solid #eceef1;border-radius:22px;padding:22px 20px;box-shadow:0 2px 14px rgba(15,23,42,.04)}
.prose h2:first-child{margin-top:0}.prose ul{list-style:none;padding:0}.prose ul li{position:relative;padding:12px 14px 12px 44px;background:#f8fafc;border-radius:14px;margin:0 0 8px;color:#374151}
.prose ul li:before{content:"✓";position:absolute;left:12px;top:10px;width:22px;height:22px;border-radius:50%;background:#16a34a;color:#fff;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center}
.prose ol{list-style:none;counter-reset:s;padding:0}.prose ol li{counter-increment:s;position:relative;padding:14px 14px 14px 56px;background:#f8fafc;border-radius:16px;margin:0 0 10px;color:#374151}
.prose ol li:before{content:counter(s);position:absolute;left:14px;top:12px;width:30px;height:30px;border-radius:50%;background:#ff6a00;color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center}
.prose a{color:#ea580c;font-weight:600}.prose .mut{margin-bottom:14px}
.btn{border-radius:14px;padding:13px 22px;box-shadow:0 6px 16px rgba(255,106,0,.25)}
.bgrid{display:grid;grid-template-columns:1fr;gap:16px}@media(min-width:700px){.bgrid{grid-template-columns:1fr 1fr}.bgrid .feat{grid-column:1/-1}}
.bc{display:block;background:#fff;border:1px solid #eceef1;border-radius:22px;overflow:hidden;text-decoration:none;box-shadow:0 2px 14px rgba(15,23,42,.05);transition:transform .15s}
.bc:active{transform:scale(.99)}.bc .cv{height:150px;display:flex;align-items:center;justify-content:center;font-size:54px}.bc.feat .cv{height:200px;font-size:72px}
.bc .tx{padding:16px 18px 18px}.bc .tg{font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#16a34a}.bc .tg i{font-style:normal;color:#9ca3af;font-weight:600;margin-left:6px;letter-spacing:.02em;text-transform:none}
.bc h3{font-size:20px;line-height:1.25;margin:6px 0 6px;letter-spacing:-.01em;font-weight:800;color:#111}.bc p{font-size:14px;color:#6b7280;margin:0 0 10px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.bc .rd{font-weight:700;color:#16a34a;font-size:14px}
.art{background:#fff;border:1px solid #eceef1;border-radius:22px;padding:22px 20px}.art p,.art li{font-size:17px;line-height:1.75;color:#1f2937}.art h2{font-size:23px;margin-top:30px}.art ul{padding-left:20px;margin-bottom:14px}.art table{margin:12px 0;font-size:14px;border:1px solid #eceef1;border-radius:12px;overflow:hidden}.art th{background:#f3f4f6;text-align:left;padding:8px}
.meta{display:flex;gap:10px;align-items:center;color:#6b7280;font-size:13px;margin:4px 0 14px}.pill{background:#ecfdf5;color:#15803d;font-weight:700;border-radius:99px;padding:4px 11px;font-size:12px}
.more{margin-top:22px}.more a{display:block;background:#fff;border:1px solid #eceef1;border-radius:16px;padding:14px 16px;margin-bottom:10px;text-decoration:none;font-weight:700;color:#111}
.foot{background:#111827}.foot a{display:inline-block;margin:3px 7px}

.pcr{background:#f1f2f4;margin:0 -16px;padding:12px 16px;font-size:14px;color:#1d4ed8;font-weight:600}.pcr a{text-decoration:none}.pcr i{font-style:normal;color:#6b7280;margin:0 6px}
.phero{margin:0 -16px;aspect-ratio:16/10;background:#e5e7eb;overflow:hidden}.phero img{width:100%;height:100%;object-fit:cover;display:block}
.pt{font-family:Georgia,'Noto Serif',serif;font-size:38px;line-height:1.12;font-weight:500;color:#14213d;margin:34px 0 18px;letter-spacing:-.01em}
.tags{display:flex;flex-wrap:wrap;gap:6px 18px;padding:12px 0;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;margin-bottom:26px}.tags a{display:flex;align-items:center;gap:7px;color:#1d4ed8;text-decoration:none;font-size:16px}.tags a:before{content:"";width:16px;height:16px;background:#1d4ed8;clip-path:polygon(0 0,60% 0,100% 40%,100% 100%,40% 100%,0 60%);border-radius:3px}
.pa p{font-size:19px;line-height:1.85;color:#1f2937;margin:0 0 26px}.pa h2{font-family:Georgia,'Noto Serif',serif;font-weight:500;font-size:30px;line-height:1.2;color:#1f2937;margin:44px 0 20px}
.pa ul{list-style:none;padding:0;margin:0 0 26px}.pa li{position:relative;padding-left:34px;font-size:19px;line-height:1.75;color:#1f2937;margin-bottom:22px}.pa li:before{content:"";position:absolute;left:4px;top:10px;width:14px;height:14px;border-radius:50%;background:#0d9488}.pa li b{color:#111}
.pa .lead{font-size:20px}
.hatch{margin:34px 0;padding:22px;background:repeating-linear-gradient(135deg,#bfdbfe 0 2px,transparent 2px 7px),#fff}.call{background:#0b6fd1;color:#fff;padding:0 0 22px}.call .lb{display:block;background:#0a2f6b;padding:14px 18px;font-size:14px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;width:fit-content;margin-bottom:20px}.call h3{font-family:Georgia,serif;font-weight:500;font-size:26px;line-height:1.2;padding:0 20px;margin:0 0 14px}.call p{color:#fff;font-size:18px;line-height:1.7;margin:0;padding:0 20px}
.rev{font-style:italic;color:#374151;margin:10px 0 0;font-size:17px}
.cta{background:#f4f3ec;margin:40px -16px 0;padding:34px 20px;text-align:center}.cta h3{font-size:22px;margin:0 0 14px}.cta .btn{background:#c2500a;border-radius:4px;box-shadow:none;padding:16px 34px;font-size:17px}.cta p{margin:14px 0 0;font-size:16px}
.relw{background:#f8f8f8;margin:0 -16px;padding:34px 16px}.relw h2{text-align:center;color:#14213d;font-size:24px;margin:0 0 6px;font-family:inherit;font-weight:800}.relw h2:after{content:"";display:block;width:70px;height:3px;background:#facc15;margin:14px auto 24px}
.rc{display:block;text-decoration:none;margin-bottom:30px}.rc .im{position:relative;aspect-ratio:3/2;overflow:hidden;background:#e5e7eb}.rc .im img{width:100%;height:100%;object-fit:cover}.rc .im span{position:absolute;left:16px;bottom:16px;background:#14213d;color:#fff;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;padding:8px 12px}.rc h3{color:#0b6fd1;font-size:22px;line-height:1.3;margin:14px 0 0;font-weight:700}
.rtp{text-align:center;padding:34px 0 10px}.rtp h2{color:#14213d;font-size:22px;font-weight:800;margin:0}.rtp h2:after{content:"";display:block;width:70px;height:3px;background:#facc15;margin:14px auto 22px}.rtp a{display:inline-block;background:#eaf2fb;color:#0b6fd1;border-radius:14px;padding:16px 26px;margin:6px;text-decoration:none;font-size:18px}
.fig{margin:0 0 28px}.fig img{width:100%;border-radius:6px;display:block}.fig figcaption{font-size:14px;color:#6b7280;margin-top:8px}.pa h3.sub{font-size:22px;font-weight:700;color:#14213d;margin:30px 0 14px}.pa .btn{color:#fff}
.bc .cv img{width:100%;height:100%;object-fit:cover}

.sb{position:relative;display:flex;gap:8px;margin-bottom:14px}.sb input{flex:1;padding:14px 16px;border:1px solid #cbd5e1;border-radius:12px;font-size:16px;background:#fff;min-width:0}.sb #bf{width:52px;border:1px solid #cbd5e1;background:#fff;border-radius:12px;font-size:20px}
#bm{position:absolute;right:0;top:56px;z-index:5;background:#fff;border:1px solid #e5e7eb;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.12);padding:6px;min-width:180px}#bm button{display:block;width:100%;text-align:left;border:0;background:transparent;padding:12px 14px;font-size:16px;border-radius:10px}#bm button.on{background:#ecfdf5;font-weight:700;color:#15803d}
.wk{display:flex;gap:14px;align-items:flex-start;background:#fff;border:1px solid #a2a9b1;padding:14px;margin-bottom:12px;text-decoration:none;color:#111}.wk .wi{flex:none;width:64px;height:64px;border:1px solid #c8ccd1;overflow:hidden;background:#f8f9fa}.wk .wi img{width:100%;height:100%;object-fit:cover;display:block}.wk .wi i{width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:28px;font-style:normal}
.wk .wt{min-width:0}.wk b{display:block;font-size:19px;line-height:1.3;font-weight:700}.wk em{display:block;font-style:normal;color:#54595d;font-size:17px;line-height:1.5;margin-top:4px}
.rlh{font-size:14px;letter-spacing:.12em;color:#54595d;margin:0 0 14px}.relw{background:#eaecf0;margin:30px -16px 0;padding:28px 16px}.relw h2{display:none}
.rep input,.rep textarea{width:100%;padding:13px 14px;border:1px solid #cbd5e1;border-radius:12px;font-size:16px;margin:4px 0 12px;font-family:inherit}.rep label{font-weight:600;font-size:14px}
`;

let POSTS = [];
const SOC = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['x', 'X'], ['youtube', 'YouTube'], ['linkedin', 'LinkedIn']];
function shell(o, s, { title, desc, canonical, image, body, ld, noindex }) {
  const name = s.name || 'Rocero';
  const gaId = /^G-[A-Z0-9]{4,}$/i.test(s.gaId || '') ? s.gaId : '';
  const ga = gaId ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${gaId}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${gaId}')</script>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">${noindex ? '<meta name="robots" content="noindex">' : '<meta name="robots" content="index,follow,max-image-preview:large">'}
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(name)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${esc(image || o + '/icon-512.png')}">
<meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#ff6a00"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png">
${ga}
${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}
<style>${CSS}</style></head><body>
<div class="top"><a class="bk" href="/" aria-label="Back" onclick="try{if(history.length>1&&document.referrer){history.back();return false}}catch(e){}">←</a><a href="/"><b>ROCE<span>RO</span></b></a><a class="shop" href="/">Shop</a></div>
<div class="wrap">${body}</div>
<div class="foot"><div>${esc(name)} · ${esc(s.address || 'Nigeria')} · ${esc(s.phone || '')}</div>
<div style="margin-top:8px"><a href="/info/privacy">Privacy policy</a><a href="/info/contact">Contact Rocero</a><a href="/info/buyer-protection">Buyer protection</a><a href="/info/payment-security">Payment security</a><a href="/info/product-info">Product info</a><a href="/info/report">Report a problem</a></div><div style="margin-top:8px"><a href="/policy/terms">Terms</a><a href="/policy/refund">Refunds</a><a href="/policy/delivery">Delivery</a><a href="/info/about">About</a><a href="/guide">How to shop</a><a href="/blog">Blog</a><a href="/info/contact">Contact</a><a href="/info/dispute">Disputes</a></div>${SOC.filter(x => /^https:\/\//.test(s['soc_' + x[0]] || '')).length ? `<div style="margin-top:8px">${SOC.filter(x => /^https:\/\//.test(s['soc_' + x[0]] || '')).map(x => `<a rel="me noopener" href="${esc(s['soc_' + x[0]])}">${x[1]}</a>`).join('')}</div>` : ''}<div style="margin-top:8px">${CITIES.map(c => `<a href="/city/${slugify(c)}">${esc(c)}</a>`).join('')}</div></div>
</body></html>`;
}

function card(p, o) {
  return `<a class="card" href="${pUrl(p, o)}"><img loading="lazy" src="${esc(imgUrl(p, o))}" alt="${esc(p.name)}"><div class="n">${esc(p.name)}</div><div class="p">${money(fprice(p))}</div></a>`;
}

function reviewStats(revs) {
  const a = revs.filter(r => r.approved);
  return a.length ? { n: a.length, avg: a.reduce((t, r) => t + (Number(r.rating) || 0), 0) / a.length, list: a } : null;
}

const IXKEY = 'rocero7c41e9a2d85b4f30a6e1';
function faqLd(f) { return { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: f.map(x => ({ '@type': 'Question', name: x[0], acceptedAnswer: { '@type': 'Answer', text: x[1] } })) }; }
const faqHtml = f => `<h2>Frequently asked questions</h2>${f.map(x => `<h3>${esc(x[0])}</h3><p>${esc(x[1])}</p>`).join('')}`;
function productFaq(s, p, c, price) {
  const n = s.name || 'Rocero', inst = p.instOn;
  return [
    [`How much is the ${p.name} in Nigeria?`, `The ${p.name} costs ${money(price)} at ${n}${p.discount > 0 ? `, down from ${money(p.price)}` : ''}. The price shown includes the discount, and delivery is added at checkout.`],
    [`Does the ${p.name} come with a warranty?`, p.warranty ? `Yes. It comes with a ${p.warranty} warranty from ${n}.` : `Ask us on WhatsApp for the warranty on this item before you order.`],
    [`How fast is delivery?`, `We deliver within 24 hours in Lagos and within 72 hours to other states. You can also pick up free at 63 Jagunmolu Street, Somolu, Bariga, Lagos.`],
    [`How do I pay?`, `Pay online by card or bank transfer through Paystack. In Lagos you can also pay on delivery. Outside Lagos, payment is online only.${inst ? ' You can also pay in installments for this product.' : ''}`],
    [`Can I return it if something is wrong?`, `Yes. If the item is faulty or not as described, contact us and we will repair, replace or refund under our return policy.`]
  ];
}
function productGuide(s, p, c, price) {
  const n = s.name || 'Rocero', cn = c.name || 'product', b = p.brand ? p.brand + ' ' : '';
  return `<h2>Who is the ${esc(p.name)} for?</h2><p>The ${esc(b)}${esc(p.name)} suits buyers in Nigeria who want a genuine ${esc(cn.toLowerCase())} item with a ${p.warranty ? esc(p.warranty) + ' warranty' : 'seller guarantee'}, a clear price (${money(price)}) and delivery to their door or free pickup in Lagos.</p>
<h2>How to choose a ${esc(cn.toLowerCase())}</h2><ul><li>Check the specifications above against what you need it for.</li><li>Compare the warranty length. A longer warranty means the seller stands behind the item.</li><li>Confirm the item is brand new and from a seller with clear return and delivery policies.</li><li>Compare the final price with delivery included, not only the sticker price.</li></ul>`;
}
function shipLd(s) {
  const f1 = Number(s.doorFee) || 1950, f2 = Number(s.doorFee2) || 2950;
  const mk = (region, fee, minD, maxD) => ({ '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: fee, currency: 'NGN' }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'NG', ...(region ? { addressRegion: region } : {}) }, deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 1, unitCode: 'DAY' }, transitTime: { '@type': 'QuantitativeValue', minValue: minD, maxValue: maxD, unitCode: 'DAY' } } });
  return [mk('LA', f1, 0, 1), mk('', f2, 1, 3)];
}
function returnLd() {
  return { '@type': 'MerchantReturnPolicy', applicableCountry: 'NG', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: 2, returnMethod: 'https://schema.org/ReturnByMail', returnFees: 'https://schema.org/ReturnShippingFees', merchantReturnLink: 'https://www.rocero.com.ng/policy/return' };
}
function productPage(o, s, p, cats, prods, reviews) {
  const c = cats.find(x => x.id === p.cat) || { name: 'Products' };
  const rs = reviewStats(reviews.filter(r => r.pid === p.id));
  const url = pUrl(p, o), price = fprice(p);
  const desc = (p.seoDesc || `${p.name} for ${money(price)} in Nigeria. ${(p.desc || '').slice(0, 110)} Warranty: ${p.warranty || 'N/A'}. Delivery nationwide.`).slice(0, 158);
  const ld = [{
    '@context': 'https://schema.org', '@type': 'Product', name: p.name, image: imgUrls(p, o),
    description: p.desc || p.name, sku: p.sku || p.id, ...(/^\d{8,14}$/.test(p.gtin || '') ? { gtin: p.gtin } : {}), mpn: p.mpn || p.sku || p.id, brand: { '@type': 'Brand', name: p.brand || 'Rocero' }, category: c.name,
    offers: { '@type': 'Offer', itemCondition: ({ Refurbished: 'https://schema.org/RefurbishedCondition', Used: 'https://schema.org/UsedCondition' })[p.cond] || 'https://schema.org/NewCondition', url, priceCurrency: 'NGN', price: String(price), availability: Number(p.stock) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', priceValidUntil: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), seller: { '@type': 'Organization', name: s.name || 'Rocero' }, shippingDetails: shipLd(s), hasMerchantReturnPolicy: returnLd(), availableAtOrFrom: placeLd(s, o) },
    ...(rs ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: rs.avg.toFixed(1), reviewCount: rs.n }, review: rs.list.slice(0, 5).map(r => ({ '@type': 'Review', author: { '@type': 'Person', name: r.name }, reviewRating: { '@type': 'Rating', ratingValue: r.rating }, reviewBody: r.text })) } : {})
  }, {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: o + '/' },
      { '@type': 'ListItem', position: 2, name: c.name, item: cUrl(c, o) },
      { '@type': 'ListItem', position: 3, name: p.name, item: url }]
  }, faqLd(productFaq(s, p, c, price))];
  const specs = (p.specs || '').split('\n').filter(Boolean).map(l => { const i = l.indexOf(':'); return i < 0 ? [l, ''] : [l.slice(0, i), l.slice(i + 1)]; });
  const rel = prods.filter(x => x.cat === p.cat && x.id !== p.id).slice(0, 4);
  const wa = `https://wa.me/${esc(s.whatsapp || '')}?text=${encodeURIComponent('Hi, I am interested in: ' + p.name + ' ' + url)}`;
  const body = `<div class="crumb"><a href="/">Home</a> › <a href="/c/${cSlugOf(c)}">${esc(c.name)}</a> › ${esc(p.name)}</div>
<div class="pd"><div><img src="${esc(imgUrl(p, o))}" alt="${esc(p.name)}"></div><div>
<h1>${esc(p.name)}</h1><p><b>Condition: ${esc(p.cond || 'Brand new')}</b></p><div class="mut">${esc(p.brand || '')} · SKU ${esc(p.sku || '')}</div>
${rs ? `<div class="mut">★ ${rs.avg.toFixed(1)} (${rs.n} reviews)</div>` : ''}
<div class="price">${money(price)}${p.discount ? `<span class="old">${money(p.price)}</span>` : ''}</div>
<p>${Number(p.stock) > 0 ? 'In stock' : 'Out of stock'} · Warranty: ${esc(p.warranty || 'N/A')}</p>
<p>🚚 Delivery within 24 hours in Lagos and 72 hours in other states. Free store pickup.</p>
<p>🏬 <b>Pickup address:</b> ${esc(pickInfo(s).addr)}<br>🕘 <b>Opening hours:</b> ${esc(pickInfo(s).text)} · <a href="/info/product-info">Product info</a></p>
${p.instOn ? `<p>💳 Installments available: ${esc(p.instDeposit || 50)}% deposit, the rest in ${esc(p.instMonths || 3)} monthly payments.</p>` : ''}
<a class="btn" href="/#p=${esc(p.id)}">Buy now</a><a class="btn g" href="${wa}">WhatsApp us</a></div></div>
<p><b>${esc(p.name)}: ${money(price)} in Nigeria.</b> ${esc(p.cond || 'Brand new')}, ${p.warranty ? esc(p.warranty) + ' warranty, ' : ''}delivery in 24 hours in Lagos, 72 hours elsewhere, secure online payment.</p>
<h2>Description</h2><p>${esc(p.desc || '')}</p>
${specs.length ? `<h2>Specifications</h2><table>${specs.map(x => `<tr><td><b>${esc(x[0])}</b></td><td>${esc(x[1])}</td></tr>`).join('')}</table>` : ''}
<h2>Delivery and payment</h2><p>Pay securely online, then add your delivery address. Delivery to all Nigerian states, fee shown at checkout. <a href="/policy/delivery">Delivery policy</a> · <a href="/policy/return">Returns</a></p>
${rs ? `<h2>Customer reviews</h2>${rs.list.slice(0, 5).map(r => `<p><b>${esc(r.name)}</b> ★${esc(r.rating)}<br>${esc(r.text)}</p>`).join('')}` : ''}
${productGuide(s, p, c, price)}${faqHtml(productFaq(s, p, c, price))}
${rel.length ? `<h2>Related products</h2><div class="grid">${rel.map(x => card(x, o)).join('')}</div>` : ''}<script>try{if(!/bot|crawl|spider|slurp|google|bing|yandex|baidu|duckduck|facebookexternalhit|whatsapp|telegram|twitter|linkedin|pinterest|embedly|preview|lighthouse/i.test(navigator.userAgent))location.replace('/#p=${esc(p.id)}')}catch(e){}</script>`;
  return shell(o, s, { title: (p.seoTitle || `${p.name} price in Nigeria | ${s.name || 'Rocero'}`).slice(0, 70), desc, canonical: url, image: imgUrl(p, o), body, ld });
}

function categoryPage(o, s, c, prods, city) {
  const list = prods.filter(p => p.cat === c.id);
  const where = city ? ` in ${city}` : ' in Nigeria';
  const url = city ? `${o}/city/${slugify(city)}` : cUrl(c, o);
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: c.name + where, url, mainEntity: { '@type': 'ItemList', itemListElement: list.slice(0, 30).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: pUrl(p, o), name: p.name })) } };
  const fq = [[`Where can I buy ${c.name.toLowerCase()} in ${city || 'Nigeria'}?`, `${s.name || 'Rocero'} sells genuine ${c.name.toLowerCase()} online and delivers to ${city || 'every state in Nigeria'}.`], ['How long does delivery take?', 'Within 24 hours in Lagos and 72 hours in other states. Free pickup in Bariga, Lagos.'], ['Do these products have a warranty?', 'Yes. Each product page shows its warranty. Choose Best deal to see the longest warranties first.'], ['How do I pay?', 'Online by card or bank transfer through Paystack. No cash or pay on delivery.']];
  const body = `<h1>Buy ${esc(c.name)}${where}</h1><p>Shop ${esc(c.name.toLowerCase())}${where} at ${esc(s.name || 'Rocero')}: brand new items, a warranty on each product, secure online payment and delivery across Nigeria.</p><p class="mut">${list.length} products · genuine, warrantied, delivered nationwide</p>
<div class="grid" style="margin-top:12px">${list.map(p => card(p, o)).join('') || '<p>No products yet.</p>'}</div>${faqHtml(fq)}`;
  return shell(o, s, { title: `Buy ${c.name}${where} | ${s.name || 'Rocero'}`, desc: `Shop ${c.name}${where}. Genuine products, warranty, secure online payment and nationwide delivery from ${s.name || 'Rocero'}.`, canonical: url, body, ld: [ld, faqLd(fq)] });
}

function cityPage(o, s, city, cats, prods) {
  const url = `${o}/city/${slugify(city)}`;
  const body = `<h1>Shop online in ${esc(city)}</h1>
<p>${esc(s.name || 'Rocero')} delivers genuine products to ${esc(city)} and all states in Nigeria. Pay securely online, add your address, and we ship with a tracked delivery.</p>
${cats.map(c => { const l = prods.filter(p => p.cat === c.id).slice(0, 4); return l.length ? `<h2>${esc(c.name)} in ${esc(city)}</h2><div class="grid">${l.map(p => card(p, o)).join('')}</div>` : ''; }).join('')}
<h2>Why buy from us</h2><p>Brand new products, warranty on every item, secure Paystack payment and delivery to ${esc(city)}. <a href="/policy/delivery">Delivery info</a></p>`;
  const ld = { '@context': 'https://schema.org', '@type': 'Store', name: s.name || 'Rocero', url: o, telephone: s.phone || undefined, areaServed: { '@type': 'City', name: city } };
  return shell(o, s, { title: `Shop online in ${city} | ${s.name || 'Rocero'}`, desc: `Order genuine products online and get delivery to ${city}. Warranty, secure payment, 24-hour delivery in Lagos.`, canonical: url, body, ld });
}

const bUrl = (p, o) => `${o}/blog/${p.slug ? slugify(p.slug) : slugify(p.title)}`;
const pImg = (p, o) => !p.img ? '' : String(p.img).startsWith('data:') ? `${o}/img/post_${p.id}` : p.img;
const inl = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g, '<a href="$2">$1</a>');
const okUrl = u => /^(https?:\/\/|\/)/.test(String(u || '')) ? u : '/';
function blocksBody(p, o, prods) {
  return (p.blocks || []).map((b, i) => {
    if (b.t === 'h') return `<h2>${esc(b.text)}</h2>`;
    if (b.t === 's') return `<h3 class="sub">${esc(b.text)}</h3>`;
    if (b.t === 'p') return String(b.text || '').split(/\n\s*\n/).filter(x => x.trim()).map(x => `<p>${inl(x.trim()).replace(/\n/g, '<br>')}</p>`).join('');
    if (b.t === 'ul') return `<ul>${String(b.text || '').split('\n').filter(x => x.trim()).map(x => `<li>${inl(x.replace(/^[-•]\s*/, ''))}</li>`).join('')}</ul>`;
    if (b.t === 'img' && b.src) return `<figure class="fig"><img src="${String(b.src).startsWith('data:') ? `${o}/img/post_${p.id}~${i}` : esc(b.src)}" alt="${esc(b.cap || p.title)}" loading="lazy">${b.cap ? `<figcaption>${esc(b.cap)}</figcaption>` : ''}</figure>`;
    if (b.t === 'prod') { const ps = (b.pids || (b.pid ? [b.pid] : [])).map(id => prods.find(x => x.id === id)).filter(Boolean); return ps.length ? `<div class="grid" style="margin:0 0 26px">${ps.map(pr => card(pr, o)).join('')}</div>` : ''; }
    if (b.t === 'link' && b.label) return `<p><a class="btn" href="${esc(okUrl(b.url))}">${esc(b.label)} ›</a></p>`;
    if (b.t === 'call') return `<div class="hatch"><div class="call"><span class="lb">${esc(b.label || 'Good to know')}</span><h3>${esc(b.title)}</h3><p>${inl(b.text || '')}</p></div></div>`;
    return '';
  }).join('');
}
function blogBody(txt, o, cats, prods) {
  const L = String(txt || '').split('\n'), out = []; let ul = false, tb = [];
  const cl = () => { if (ul) { out.push('</ul>'); ul = false; } if (tb.length) { out.push(`<table>${tb.map((r, i) => `<tr>${r.map(c => i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`); tb = []; } };
  for (const raw of L) {
    const l = raw.trim();
    if (!l) { cl(); continue; }
    const m = /^\[\[category:(.+?)\]\]$/i.exec(l);
    if (m) { cl(); const c = cats.find(x => x.name.toLowerCase() === m[1].trim().toLowerCase()); if (c) out.push(`<div class="grid">${prods.filter(p => p.cat === c.id).slice(0, 4).map(p => card(p, o)).join('')}</div>`); continue; }
    if (/^!!\s/.test(l)) { cl(); const q = l.slice(3).split('|').map(x => x.trim()); const [lb, ti, tx] = q.length >= 3 ? q : ['Good to know', q[0], q[1] || '']; out.push(`<div class="hatch"><div class="call"><span class="lb">${esc(lb)}</span><h3>${esc(ti)}</h3><p>${inl(tx)}</p></div></div>`); continue; }
    if (/^##\s/.test(l)) { cl(); out.push(`<h2>${esc(l.slice(3))}</h2>`); continue; }
    if (/^-\s/.test(l)) { if (tb.length) cl(); if (!ul) { out.push('<ul>'); ul = true; } out.push(`<li>${inl(l.slice(2))}</li>`); continue; }
    if (l.includes(' | ')) { if (ul) cl(); tb.push(l.split('|').map(x => x.trim())); continue; }
    cl(); out.push(`<p>${inl(l)}</p>`);
  }
  cl(); return out.join('');
}
const hero = (ic, t, sub) => `<div class="hero"><div class="ic">${ic}</div><h1>${esc(t)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
const ICONS = { report: '🚩', privacy: '🔒', terms: '📜', returns: '↩️', delivery: '🚚', contact: '💬', 'buyer-protection': '🛡️', dispute: '⚖️', 'payment-security': '💳', about: '🏬', 'product-info': '📦' };
const SUBS = { 'product-info': 'What to know before you buy: listings, stock, delivery and pickup.', report: 'We read every report.', contact: 'We reply fast. Pick the way that suits you.', 'buyer-protection': 'Every order on this store is covered.', dispute: 'If something goes wrong, here is how we fix it.', 'payment-security': 'How your money stays safe.', about: 'Who we are and how we sell.' };
const GR = [['#fde68a,#fb923c', '🛍️'], ['#bbf7d0,#34d399', '💡'], ['#bfdbfe,#60a5fa', '📦'], ['#fbcfe8,#f472b6', '⭐'], ['#ddd6fe,#a78bfa', '🔗']];
function guidePage(o, s) {
  const n = s.name || 'Rocero';
  const st = [['Find a product', 'Type in the search box at the top, or open Categories at the bottom of the app.'], ['Sort the results', 'Tap Best deal for the longest warranty first, or Super Discount on Sundays for the biggest price cuts.'], ['Open the product', 'Tap the picture or name to see photos, a 360° view when available, specifications, warranty and reviews.'], ['Add to cart', 'Tap Add to cart, then open Cart at the top.'], ['Pay securely', 'Log in, then pay by card or bank transfer through Paystack, or choose payment on delivery if you are in Lagos.'], ['Choose pickup or delivery', 'Pick up free at 63 Jagunmolu Street, Somolu, Bariga, Lagos, or add your address. Delivery takes 24 hours in Lagos and 72 hours in other states.'], ['Track your order', 'Open Orders at the top to follow your order.']];
  const ld = { '@context': 'https://schema.org', '@type': 'HowTo', name: `How to shop on ${n}`, totalTime: 'PT5M', step: st.map((x, i) => ({ '@type': 'HowToStep', position: i + 1, name: x[0], text: x[1], url: `${o}/guide#step${i + 1}` })) };
  const body = hero('🛒', `How to shop on ${n}`, 'Seven simple steps from finding a product to getting it delivered.') + `<div class="prose"><ol>${st.map((x, i) => `<li id="step${i + 1}"><b>${esc(x[0])}.</b> ${esc(x[1])}</li>`).join('')}</ol><p><a class="btn" href="/">Start shopping</a></p><p>Need help? See  or <a href="/info/buyer-protection">Buyer Protection</a>.</p></div>`;
  return shell(o, s, { title: `How to shop on ${n} | Guide`, desc: `Step by step: how to find, sort, order, pay for and track a product on ${n}.`, canonical: o + '/guide', body, ld });
}
const dts = p => { const t = Date.parse(p.date); return isNaN(t) ? 0 : t; };
const wkRow = (p, o, i) => { const g = GR[String(p.title).length % GR.length], im = pImg(p, o); return `<a class="wk" href="${bUrl(p, o)}" data-t="${esc((p.title + ' ' + (p.summary || '') + ' ' + (p.type || '')).toLowerCase())}" data-d="${dts(p)}" data-v="${Number(p.views) || 0}" data-i="${i}"><span class="wi">${im ? `<img src="${esc(im)}" alt="" loading="lazy">` : `<i style="background:linear-gradient(135deg,${g[0]})">${g[1]}</i>`}</span><span class="wt"><b>${esc(p.title)}</b>${p.summary ? `<em>${esc(p.summary)}</em>` : ''}</span></a>`; };
function blogIndex(o, s, posts) {
  const n = s.name || 'Rocero';
  const list = posts.slice().sort((a, b) => dts(b) - dts(a));
  const body = `<h1 style="margin:6px 0 14px">${esc(n)} Blog</h1>
<div class="sb"><input id="bq" type="search" placeholder="Search articles" autocomplete="off"><button id="bf" type="button" aria-label="Filter">☰</button><div id="bm" hidden><button data-s="r" class="on">Recent</button><button data-s="o">Oldest</button><button data-s="v">Most viewed</button></div></div>
<div id="bl">${list.map((p, i) => wkRow(p, o, i)).join('') || '<p>First articles coming soon.</p>'}</div><p id="be" class="mut" hidden>No articles match.</p>
<script>(function(){var q=document.getElementById('bq'),l=document.getElementById('bl'),m=document.getElementById('bm'),sm='r';function run(){var t=q.value.toLowerCase().trim(),a=[].slice.call(l.children).filter(function(x){return x.className==='wk'});a.sort(function(x,y){return sm==='o'?x.dataset.d-y.dataset.d:sm==='v'?y.dataset.v-x.dataset.v:y.dataset.d-x.dataset.d||x.dataset.i-y.dataset.i});var n=0;a.forEach(function(x){var ok=!t||x.dataset.t.indexOf(t)>-1;x.style.display=ok?'':'none';if(ok)n++;l.appendChild(x)});document.getElementById('be').hidden=n>0}q.addEventListener('input',run);document.getElementById('bf').onclick=function(){m.hidden=!m.hidden};m.onclick=function(e){var b=e.target;if(!b.dataset.s)return;sm=b.dataset.s;[].forEach.call(m.children,function(c){c.className=c===b?'on':''});m.hidden=true;run()}})()</script>`;
  const ld = { '@context': 'https://schema.org', '@type': 'Blog', name: n + ' Blog', url: o + '/blog', blogPost: posts.slice(0, 20).map(p => ({ '@type': 'BlogPosting', headline: p.title, url: bUrl(p, o) })) };
  return shell(o, s, { title: `Blog: buying guides and tips | ${n}`, desc: `Buying guides, product comparisons and answers for shoppers in Nigeria from ${n}.`, canonical: o + '/blog', body, ld });
}
function postPage(o, s, p, cats, prods) {
  const url = bUrl(p, o), n = s.name || 'Rocero';
  const ld = [{ '@context': 'https://schema.org', '@type': 'Article', headline: p.title, description: p.summary || undefined, image: pImg(p, o) ? [pImg(p, o)] : undefined, datePublished: p.date || undefined, dateModified: p.date || undefined, mainEntityOfPage: url, author: { '@type': 'Organization', name: n }, publisher: { '@type': 'Organization', name: n, logo: { '@type': 'ImageObject', url: o + '/icon-512.png' } } },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: o + '/' }, { '@type': 'ListItem', position: 2, name: 'Blog', item: o + '/blog' }, { '@type': 'ListItem', position: 3, name: p.title, item: url }] }];
  if (/\?\s*$/.test(String(p.title || '')) || /faq|question/i.test(String(p.type || ''))) ld.push(faqLd([[p.title, String(p.summary || String(p.body || '').replace(/[#!*|\[\]]|^- /gm, ' ').replace(/\s+/g, ' ')).slice(0, 500)]]));
  const rel = POSTS.filter(x => x !== p).sort((a, b) => dts(b) - dts(a)).slice(0, 5), tags = [p.type].concat(String(p.tags || '').split(',')).map(x => String(x || '').trim()).filter(Boolean);
  const hi = pImg(p, o), g = GR[String(p.title).length % GR.length];
  const body = `<div class="pcr"><a href="/">Home</a><i>›</i><a href="/blog">Blog</a>${p.type ? `<i>›</i><a href="/blog">${esc(p.type)}</a>` : ''}</div>
${hi ? `<div class="phero"><img src="${esc(hi)}" alt="${esc(p.title)}"></div>` : `<div class="phero" style="background:linear-gradient(135deg,${g[0]});display:flex;align-items:center;justify-content:center;font-size:90px">${g[1]}</div>`}
<h1 class="pt">${esc(p.title)}</h1><div class="tags">${tags.map(t => `<a href="/blog">${esc(t)}</a>`).join('')}</div>
<div class="pa">${p.summary ? `<p class="lead"><b>${inl(p.summary)}</b></p>` : ''}${(p.blocks && p.blocks.length) ? blocksBody(p, o, prods) : blogBody(p.body, o, cats, prods)}${p.reviewer ? `<p class="rev">Reviewed by ${esc(p.reviewer)}${p.date ? ', ' + esc(p.date) : ''}</p>` : (p.date ? `<p class="rev">Last updated ${esc(p.date)}</p>` : '')}</div>
<div class="cta"><h3>Ready to shop?</h3><a class="btn" href="/">Shop on ${esc(n)} ›</a>${s.phone ? `<p><b>${esc(s.phone)}</b><br>Questions? Call or chat with us</p>` : ''}</div>
${rel.length ? `<div class="relw"><div class="rlh">RELATED ARTICLES</div>${rel.map((x, k) => wkRow(x, o, k)).join('')}</div>` : ''}
<script>(function(){try{var k='v_'+'${p.id}',d=new Date().toDateString();if(localStorage.getItem(k)===d)return;localStorage.setItem(k,d);navigator.sendBeacon('/api/view','${p.id}')}catch(e){}})()</script>
<div class="rtp"><h2>Related Topics</h2>${tags.map(t => `<a href="/blog">${esc(t)}</a>`).join('')}</div>`;
  return shell(o, s, { title: (p.title + ' | ' + n).slice(0, 70), desc: (p.summary || p.title).slice(0, 158), canonical: url, body, ld });
}
function infoPage(o, s, id) {
  const n = s.name || 'Rocero', em = s.email || '', ph = s.phone || '';
  const P = {
    report: ['Report a problem', `<p>Something went wrong with an order, a product or the app? Tell us and we will reply by email or phone.</p><form class="rep" id="rf"><label>Your name</label><input name="name" required maxlength="80" autocomplete="name"><label>Email</label><input name="email" type="email" maxlength="120" autocomplete="email"><label>Phone (optional)</label><input name="phone" type="tel" maxlength="30" autocomplete="tel"><label>What happened?</label><textarea name="message" rows="6" required maxlength="3000" placeholder="Include your order number if you have one"></textarea><button class="btn" style="border:0;width:100%;font-size:16px">Send report</button><p id="rm" style="margin-top:12px;font-weight:600"></p></form><script>document.getElementById('rf').onsubmit=function(e){e.preventDefault();var f=e.target,m=document.getElementById('rm');if(!f.email.value&&!f.phone.value){m.textContent='Add an email or phone number so we can reply.';return}m.textContent='Sending…';fetch('/api/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:f.name.value,email:f.email.value,phone:f.phone.value,message:f.message.value,source:'web'})}).then(function(r){return r.json()}).then(function(j){if(j.ok){f.reset();m.style.color='#15803d';m.textContent='Thank you. We will reply soon.'}else{m.style.color='#b91c1c';m.textContent=j.error||'Could not send'}}).catch(function(){m.style.color='#b91c1c';m.textContent='Could not send. Check your connection.'})}</script>`],
    privacy: ['Privacy Policy', `<p>${esc(n)} collects the details you give us (name, phone, email, delivery address) only to process and deliver your orders and to contact you about them. Payments are handled by Paystack; we never see or store your card number. We do not sell your data. We share your name, phone and address with delivery partners only to deliver your order. You can ask us to delete your account and data at any time by contacting ${esc(em)}.</p>`],
    terms: ['Terms of Service', `<p>By using ${esc(n)} you agree to these terms. Prices are in Naira and may change without notice. An order is confirmed after payment is received. Delivery fees are shown at checkout by state. We may cancel an order if a product is out of stock and will refund any payment in full. Product images are for illustration. Warranty terms are stated on each product page. Contact: ${esc(ph)} ${esc(em)}.</p>`],
    returns: ['Returns and Refunds', `<p>If your item arrives damaged, faulty or different from what you ordered, contact us within 48 hours of delivery with photos or a short video. We will repair, replace or refund after confirming the issue. Items must be unused and in original packaging unless faulty. Refunds go back to the original payment method within 7 working days of approval. Contact: ${esc(ph)} ${esc(em)}.</p>`],
    delivery: ['Delivery Information', `<p>We deliver to all states in Nigeria. The delivery fee is calculated by state at checkout. Pay first, then add your delivery address on the confirmation screen or from My Orders. Orders are dispatched after payment and address confirmation. Delivery time depends on your location, typically 1-3 working days in major cities and 3-7 days elsewhere. We will contact you by phone or WhatsApp on dispatch.</p>`],
    contact: ['Contact ' + n, `<p>We reply fast. Reach us any of these ways:</p><ul><li>WhatsApp: ${s.whatsapp ? `<a href="https://wa.me/${esc(s.whatsapp)}">chat with us</a>` : 'see the app'}</li><li>Phone: ${esc(ph)}</li><li>Email: ${esc(em || 'roserosupport@gmail.com')}</li><li>Store pickup: ${esc(pickInfo(s).addr)}. Open ${esc(pickInfo(s).text)}</li></ul><p>For an order, include your order number so we can help faster. See <a href="/policy/complaint">how we handle complaints</a>.</p>`],
    'buyer-protection': ['Buyer Protection', `<p>${esc(n)} protects every order.</p><ul><li><b>Genuine products, with the condition (Brand new, Refurbished or Used) and warranty shown on each product page.</b></li><li><b>Secure payment</b> through Paystack. We never see or store your card number.</li><li><b>Clear delivery times:</b> 24 hours in Lagos, 72 hours in other states. If we are late you get cashback as described in our <a href="/policy/delivery">delivery policy</a>.</li><li><b>Faulty or wrong item?</b> Contact us and we repair, replace or refund under our <a href="/policy/return">return policy</a>.</li><li><b>Pay on delivery anywhere in Lagos.</b> Outside Lagos, you pay inside the secure checkout before we ship.</li></ul>`],
    dispute: ['Dispute Resolution', `<p>If something goes wrong with an order, here is how we sort it out:</p><ol><li>Contact us with your order number, what happened and photos or a short video.</li><li>We review within 1 business day and tell you the next step: repair, replacement or refund.</li><li>If you are not happy with the outcome, ask for a senior review and we will look at it again.</li></ol><p>See also <a href="/policy/complaint">Customer Complaint Policy</a>, <a href="/policy/refund">Refund Policy</a> and <a href="/info/buyer-protection">Buyer Protection</a>.</p>`],
    'payment-security': ['Payment and Security', `<p>All payments on ${esc(n)} go through Paystack, a licensed Nigerian payment provider. You can pay by card or bank transfer.</p><ul><li>We never see or store your full card details.</li><li>Your order is confirmed only after payment is received.</li><li>Payment on delivery is available anywhere in Lagos. Outside Lagos, payment is online only.</li><li>Always pay inside the app or website. We will never ask for your card PIN or OTP on WhatsApp or by phone.</li></ul><p>Read our <a href="/policy/payment">Payment Policy</a> and <a href="/policy/fraud">Fraud Prevention Policy</a>.</p>`],
    'product-info': ['Product information', `<p>Everything you need to know about the products on ${esc(n)}.</p><h2>What we list</h2><ul><li>Each product page shows the price, the condition (Brand new, Refurbished or Used), the warranty, the specifications and photos.</li><li>Prices are in Naira. The price you see is the price you pay for the item. Delivery is added separately.</li><li>Stock shows as <b>In stock</b> or <b>No units left</b>. If an item has no units left you can come back later or message us.</li></ul><h2>Delivery</h2><p>Delivery within 24 hours in Lagos and 72 hours in other states. See the <a href="/policy/delivery">delivery policy</a>.</p><h2>Store pickup</h2><p><b>Address:</b> ${esc(pickInfo(s).addr)}<br><b>Opening hours:</b> ${esc(pickInfo(s).text)}<br>Pickup is free. Your order is ready for pickup 5 hours after you order. Bring your pickup code.</p><p><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pickInfo(s).addr)}">Open in Google Maps</a></p><h2>Payment</h2><p>Pay by card or bank transfer. Some products can be paid in installments. See <a href="/info/payment-security">payment security</a>.</p><h2>Returns</h2><p>Report a problem within 48 hours of delivery. See <a href="/policy/refund">refund policy</a> and <a href="/info/buyer-protection">buyer protection</a>.</p>`],
    about: ['About ' + n, (s.aboutText ? String(s.aboutText).split(/\n\s*\n/).map(x => `<p>${esc(x.trim())}</p>`).join('') : `<p>${esc(n)} is a Nigerian online store for genuine products across many categories. ${esc(s.tagline || '')}</p>`) + `<h2>Contact us</h2><p>Address: ${esc(s.address || '63 Jagunmolu Street, Somolu, Bariga, Lagos')}<br>Phone: ${esc(ph)}<br>Email: ${esc(em)}</p><h2>How we sell</h2><p>Brand new products, warranty, secure card or bank transfer payment, tracked delivery nationwide (within 24 hours in Lagos) and free store pickup.</p>`]
  };
  const x = P[id]; if (!x) return null;
  const ld = id === 'about' ? { '@context': 'https://schema.org', '@type': 'Store', name: n, url: o, description: s.seoDesc || (s.aboutText ? String(s.aboutText).slice(0, 300) : undefined), telephone: ph || undefined, email: em || undefined, address: { '@type': 'PostalAddress', streetAddress: s.pickupAddr || s.address || '63 Jagunmolu Street, Somolu, Bariga', addressLocality: 'Lagos', addressCountry: 'NG' }, openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: pickInfo(s).days, opens: pickInfo(s).opens, closes: pickInfo(s).closes }], areaServed: { '@type': 'Country', name: 'Nigeria' } } : undefined;
  return shell(o, s, { title: `${x[0]} | ${n}`, desc: id === 'about' && s.aboutText ? String(s.aboutText).replace(/\s+/g, ' ').slice(0, 155) : `${x[0]} for ${n}, an online store in Nigeria.`, canonical: `${o}/info/${id}`, body: hero(ICONS[id] || '📄', x[0], SUBS[id] || '') + `<div class="prose">${x[1]}</div>`, ld });
}

function polBody(t) {
  const L = t.split('\n'), out = []; let ul = false;
  const e = x => esc(x).replace(/([\w.+-]+@[\w-]+\.[\w.]+)/g, '<a href="mailto:$1">$1</a>');
  const cl = () => { if (ul) { out.push('</ul>'); ul = false; } };
  for (let i = 3; i < L.length; i++) {
    const x = L[i].trim(); if (!x) { cl(); continue; }
    if (x[0] === '·') { if (!ul) { out.push('<ul>'); ul = true; } out.push('<li>' + e(x.slice(1).trim()) + '</li>'); continue; }
    cl();
    if (/^\d+\.\s/.test(x) && !(L[i - 1] || '').trim() && !(L[i + 1] || '').trim() && x.length < 70 && !/[.;:]$/.test(x)) { out.push('<h2>' + e(x) + '</h2>'); continue; }
    if (/^\d+\.\d+\s/.test(x) && x.length < 60) { out.push('<h3>' + e(x) + '</h3>'); continue; }
    out.push('<p>' + e(x) + '</p>');
  }
  cl(); return out.join('\n');
}
function policyPage(o, s, id) {
  const p = POLS.find(x => x.id === id); if (!p) return null;
  const n = s.name || 'Rocero', up = (p.b.split('\n')[2] || '').trim();
  const others = POLS.filter(x => x.id !== id).map(x => `<a href="/policy/${x.id}">${esc(x.t)}</a>`).join(' · ');
  const body = hero(ICONS[id] || '📜', p.t, up) + `<div class="prose">${polBody(p.b)}<h2>Other policies</h2><p>${others}</p></div>`;
  return shell(o, s, { title: `${p.t} | ${n}`, desc: `${p.t} for ${n}, an online store in Nigeria.`, canonical: `${o}/policy/${id}`, body });
}
function feed(o, s, cats, prods) {
  const cdata = x => String(x == null ? '' : x).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const items = prods.filter(p => Number(p.price) > 0).map(p => {
    const c = cats.find(x => x.id === p.cat) || { name: 'Products' }, price = fprice(p);
    return `<item><g:id>${esc(p.id)}</g:id><title>${esc(cdata(p.name).slice(0, 150))}</title><description>${esc(cdata(p.desc || p.name).slice(0, 4900))}</description><link>${esc(pUrl(p, o))}</link><g:image_link>${esc(imgUrl(p, o))}</g:image_link><g:availability>in_stock</g:availability><g:price>${Number(p.price).toFixed(2)} NGN</g:price>${Number(p.discount) > 0 ? `<g:sale_price>${price.toFixed(2)} NGN</g:sale_price>` : ''}<g:brand>${esc(p.brand || s.name || 'Rocero')}</g:brand><g:condition>new</g:condition>${/^\d{8,14}$/.test(p.gtin || '') ? `<g:gtin>${esc(p.gtin)}</g:gtin><g:identifier_exists>yes</g:identifier_exists>` : '<g:identifier_exists>no</g:identifier_exists>'}<g:mpn>${esc(p.mpn || p.sku || p.id)}</g:mpn><g:product_type>${esc(c.name)}</g:product_type></item>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${esc(s.name || 'Rocero')}</title><link>${esc(o)}</link><description>${esc(s.tagline || 'Products')}</description>${items}</channel></rss>`;
}

function sitemap(o, cats, prods, posts) {
  const u = [[o + '/', 1.0]].concat(cats.map(c => [cUrl(c, o), 0.8]), CITIES.map(c => [`${o}/city/${slugify(c)}`, 0.6]), prods.map(p => [pUrl(p, o), 0.9]), POLS.map(x => [`${o}/policy/${x.id}`, 0.3]).concat([[`${o}/info/about`, 0.3], [`${o}/info/contact`, 0.4], [`${o}/info/buyer-protection`, 0.4], [`${o}/info/dispute`, 0.3], [`${o}/info/payment-security`, 0.3], [`${o}/info/product-info`, 0.4], [`${o}/blog`, 0.7], [`${o}/guide`, 0.5]], (posts || []).map(p => [bUrl(p, o), 0.6])));
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u.map(([l, pr]) => `<url><loc>${esc(l)}</loc><priority>${pr}</priority></url>`).join('')}</urlset>`;
}

module.exports = async (req, res) => {
  let q = req.query || {}, t = q.t, id = q.id; const o = origin(req);
  const html = (code, b, cache = 's-maxage=300, stale-while-revalidate=3600') => { res.statusCode = code; res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', cache); res.end(b); };
  try {
    if (t === 'robots') { res.setHeader('Content-Type', 'text/plain'); res.setHeader('Cache-Control', 's-maxage=3600'); return res.end(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /orders\nDisallow: /track\nDisallow: /balance\nDisallow: /cashback\n\nUser-agent: GPTBot\nAllow: /\nUser-agent: OAI-SearchBot\nAllow: /\nUser-agent: ChatGPT-User\nAllow: /\nUser-agent: PerplexityBot\nAllow: /\nUser-agent: ClaudeBot\nAllow: /\nUser-agent: Google-Extended\nAllow: /\nUser-agent: Bingbot\nAllow: /\n\nSitemap: ${o}/sitemap.xml\n`); }
    if (t === 'img') {
      id = String(id || '').replace(/\.(jpe?g|png|webp|gif)$/i, '');
      const isP = String(id).startsWith('post_'), bi = isP ? String(id).slice(5).split('~') : [], r = await fetch(`${BASE}/${isP ? 'posts' : 'products'}/${encodeURIComponent(isP ? bi[0] : String(id).split('~')[0])}`); if (!r.ok) { res.statusCode = 404; return res.end(); }
      const p = decDoc(await r.json()); if (isP) p.image = bi[1] !== undefined ? ((p.blocks || [])[+bi[1]] || {}).src : p.img; else { const pi = String(id).split('~'); p.image = pi[1] !== undefined ? (p.images || [])[+pi[1]] : firstImg(p); } const m = /^data:([^;]+);base64,(.*)$/.exec(p.image || '');
      if (!m && /^https?:\/\//.test(p.image || '')) { res.statusCode = 302; res.setHeader('Location', p.image); res.setHeader('Cache-Control', 'public, s-maxage=3600'); return res.end(); }
      if (!m) { res.statusCode = 404; return res.end(); }
      res.setHeader('Content-Type', m[1]); res.setHeader('Cache-Control', 'public, s-maxage=86400, max-age=86400'); return res.end(Buffer.from(m[2], 'base64'));
    }
    if (t === 'file' && String(id || '') === IXKEY + '.txt') { res.setHeader('Content-Type', 'text/plain'); res.setHeader('Cache-Control', 's-maxage=86400'); return res.end(IXKEY); }
    if (t === 'file') {
      const f = String(id || '').toLowerCase();
      const nf = c => { res.statusCode = 404; res.setHeader('Cache-Control', 'no-store'); return res.end('Not found'); };
      if (!/^google[a-z0-9]+\.html$/.test(f)) return nf();
      const s0 = await settings();
      if (String(s0.gscFile || '').toLowerCase() !== f) return nf();
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 's-maxage=60');
      return res.end('google-site-verification: ' + f);
    }
    if (t === 'policy') { const s = await settings(); const h = policyPage(o, s, id); return h ? html(200, h, 's-maxage=3600') : html(404, shell(o, s, { title: 'Not found', desc: 'Not found', canonical: o, body: '<h1>Page not found</h1><a class="btn" href="/">Shop</a>', noindex: true }), 'no-store'); }
    if (t === 'info' && OLD_INFO[id]) { res.statusCode = 301; res.setHeader('Location', `${o}/policy/${OLD_INFO[id]}`); res.setHeader('Cache-Control', 's-maxage=3600'); return res.end(); }
    if (t === 'info') { const s = await settings(); const h = infoPage(o, s, id); return h ? html(200, h, 's-maxage=3600') : html(404, shell(o, s, { title: 'Not found', desc: 'Not found', canonical: o, body: '<h1>Page not found</h1><a class="btn" href="/">Shop</a>', noindex: true }), 'no-store'); }
    const [s, cats, prodsAll] = await Promise.all([settings(), list('categories'), list('products')]);
    SLUGS = slugMap(prodsAll, true); CSLUGS = slugMap(cats);
    const prods = prodsAll.filter(p => p.active !== false);
    if (t === 'blog' || t === 'post' || t === 'sitemap' || t === 'llms') { try { POSTS = (await list('posts')).filter(x => x.published).sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))); } catch (e) { POSTS = []; } }
    if (t === 'blog') return html(200, blogIndex(o, s, POSTS));
    if (t === 'post') { const p = POSTS.find(x => (x.slug ? slugify(x.slug) : slugify(x.title)) === id); return p ? html(200, postPage(o, s, p, cats, prods)) : html(404, shell(o, s, { title: 'Not found', desc: 'Not found', canonical: o + '/blog', body: '<h1>Article not found</h1><a class="btn" href="/blog">Blog</a>', noindex: true }), 'no-store'); }
    if (t === 'guide') return html(200, guidePage(o, s), 's-maxage=3600');
    if (t === 'feed') { const s = await settings(); res.setHeader('Content-Type', 'application/xml; charset=utf-8'); res.setHeader('Cache-Control', 's-maxage=1800'); return res.end(feed(o, s, cats, prods)); }
    if (t === 'llms') { const cn = cats.map(c => `- [${c.name}](${cUrl(c, o)})`).join('\n'); res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Cache-Control', 's-maxage=3600'); return res.end(`# ${s.name || 'Rocero'}\n\n> Online store in Nigeria. Genuine brand-new products with warranty, secure Paystack payment, delivery in 24 hours in Lagos and 72 hours in other states, free pickup at 63 Jagunmolu Street, Somolu, Bariga, Lagos.\n\n## Categories\n${cn}\n\n## Info\n- [Blog](${o}/blog)\n- [Buyer protection](${o}/info/buyer-protection)\n- [Contact](${o}/info/contact)\n- [Delivery](${o}/policy/delivery)\n- [Returns](${o}/policy/return)\n- [Privacy](${o}/policy/privacy)\n- [Sitemap](${o}/sitemap.xml)\n`); }
    if (t === 'indexnow') {
      const p = prodsAll.find(x => x.id === id), urls = [o + '/'];
      if (p) { urls.push(pUrl(p, o)); const c = cats.find(x => x.id === p.cat); if (c) urls.push(cUrl(c, o)); }
      const host = new URL(o).host;
      const r = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host, key: IXKEY, keyLocation: `${o}/${IXKEY}.txt`, urlList: urls }) }).catch(() => null);
      res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); return res.end(JSON.stringify({ ok: !!r && r.status < 300, status: r && r.status, urls }));
    }
    if (t === 'sitemap') { res.setHeader('Content-Type', 'application/xml'); res.setHeader('Cache-Control', 's-maxage=1800'); return res.end(sitemap(o, cats, prods, POSTS)); }
    if (t === 'p') {
      let p = prodsAll.find(x => x.id === id);
      const viaId = !!p;
      if (!p) { const sid = Object.keys(SLUGS).find(k => SLUGS[k] === id); p = sid && prodsAll.find(x => x.id === sid); }
      if (p && p.active !== false && viaId) { res.statusCode = 301; res.setHeader('Location', pUrl(p, o)); res.setHeader('Cache-Control', 's-maxage=3600'); return res.end(); }
      if (!p) { const lp = prodsAll.find(x => (x.oldSlugs || []).includes(id) || slugify(x.name) === id || slugify(x.name) + '-' + String(x.id).slice(-4) === id); if (lp && lp.active !== false) { res.statusCode = 301; res.setHeader('Location', pUrl(lp, o)); res.setHeader('Cache-Control', 's-maxage=3600'); return res.end(); } }
      if (!p || p.active === false) return html(404, shell(o, s, { title: 'Product not found', desc: 'Not found', canonical: o, body: '<h1>Product no longer available</h1><a class="btn" href="/">Browse products</a>', noindex: true }), 'no-store');
      const reviews = await list('reviews').catch(() => []);
      return html(200, productPage(o, s, p, cats, prods, reviews));
    }
    if (t === 'c') {
      let c = cats.find(x => x.id === id);
      if (c) { res.statusCode = 301; res.setHeader('Location', cUrl(c, o)); res.setHeader('Cache-Control', 's-maxage=3600'); return res.end(); }
      { const cid = Object.keys(CSLUGS).find(k => CSLUGS[k] === id); c = cid && cats.find(x => x.id === cid); }
      if (!c) return html(404, shell(o, s, { title: 'Not found', desc: 'Not found', canonical: o, body: '<h1>Category not found</h1><a class="btn" href="/">Shop</a>', noindex: true }), 'no-store');
      return html(200, categoryPage(o, s, c, prods));
    }
    if (t === 'city') {
      const city = CITIES.find(c => slugify(c) === id);
      if (!city) return html(404, shell(o, s, { title: 'Not found', desc: 'Not found', canonical: o, body: '<h1>Page not found</h1><a class="btn" href="/">Shop</a>', noindex: true }), 'no-store');
      return html(200, cityPage(o, s, city, cats, prods));
    }
    res.statusCode = 404; res.end('Not found');
  } catch (e) {
    res.statusCode = 502; res.setHeader('Cache-Control', 'no-store'); res.end('Temporarily unavailable');
  }
};
