// Counts one view for a blog post. POST body: the post id. Called by the blog page itself (once per browser per day).
const PROJECT = 'electroap';
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    let id = req.body; if (id && typeof id === 'object') id = id.id; id = String(id || '').replace(/[^\w-]/g, '').slice(0, 60);
    if (req.method !== 'POST' || !id) { res.statusCode = 400; return res.end('{}'); }
    const name = `projects/${PROJECT}/databases/(default)/documents/posts/${id}`;
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:commit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [{ transform: { document: name, fieldTransforms: [{ fieldPath: 'views', increment: { integerValue: '1' } }] }, currentDocument: { exists: true } }] })
    });
    res.statusCode = r.ok ? 200 : 202; res.end('{}');
  } catch (e) { res.statusCode = 202; res.end('{}'); }
};
