'use strict';
// Admin-only: lists past career uploads in Blob and re-sends them to Ekin Bloom.
// Auth: header X-Admin-Key must equal env CAREERS_ADMIN_KEY.
// GET  → { ok, items:[{ id, at, files:[...], record? }] }   (record = stored undelivered application, if any)
// POST { id, fields:{first_name,last_name,email,phone,country,linkedin,position_title,cover_letter}, cv:{url,name} } → Bloom result
const BLOOM_URL = process.env.EKIN_BLOOM_URL || 'https://career.ekin.com/api/method/ekin_erp.api.career.submit_application';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
const BLOB_HOST_RE = /\.public\.blob\.vercel-storage\.com$/i;

function send(res, code, body) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (_) { return null; } }
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 64 * 1024) { d = ''; req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch (_) { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}
const token = () => process.env.BLOB_READ_WRITE_TOKEN || Object.keys(process.env).filter((k) => /READ_WRITE_TOKEN$/.test(k) && !/^MANUALS/.test(k)).map((k) => process.env[k]).find(Boolean);
const clip = (s, n) => String(s == null ? '' : s).slice(0, n).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postBloom(key, payload) {
  let last = { status: 0, body: null };
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BLOOM_URL, { method: 'POST', headers: { 'X-Ekin-Api-Key': key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      last = { status: r.status, body: (j && j.message && typeof j.message === 'object') ? j.message : j };
      if (r.status < 500 && r.status !== 429) return last;
    } catch (e) { last = { status: 0, body: { error: String((e && e.message) || e) } }; }
    await sleep(700 * (i + 1));
  }
  return last;
}

module.exports = async function handler(req, res) {
  const admin = process.env.CAREERS_ADMIN_KEY;
  if (!admin) return send(res, 503, { ok: false, message: 'CAREERS_ADMIN_KEY is not set in Vercel.' });
  if (String(req.headers['x-admin-key'] || '') !== admin) return send(res, 401, { ok: false, message: 'Wrong admin key.' });
  const tok = token();
  if (!tok) return send(res, 503, { ok: false, message: 'Careers Blob store is not connected.' });
  const { list } = require('@vercel/blob');

  if (req.method === 'GET') {
    const blobs = []; let cursor;
    do { const r = await list({ prefix: 'careers/', cursor, limit: 1000, token: tok }); blobs.push(...r.blobs); cursor = r.hasMore ? r.cursor : undefined; } while (cursor);
    const map = {}; const records = {};
    for (const b of blobs) {
      const p = b.pathname.split('/');
      if (p[1] === '_undelivered') {
        try { const j = await (await fetch(b.url)).json(); if (j && j.request_id) records[j.request_id] = j; } catch (_) {}
        continue;
      }
      if (p.length < 3) continue;
      const id = p[1]; const fn = p.slice(2).join('/');
      const m = fn.match(/^([a-z_]+)-(.*)$/i); const field = m ? m[1] : 'file';
      const name = (m ? m[2] : fn).replace(/-[A-Za-z0-9]{20,}(\.[a-z0-9]+)$/i, '$1');
      (map[id] = map[id] || { id, at: b.uploadedAt, files: [] }).files.push({ field, name, url: b.url, size: b.size, at: b.uploadedAt });
      if (b.uploadedAt < map[id].at) map[id].at = b.uploadedAt;
    }
    const items = Object.values(map).map((it) => (records[it.id] ? Object.assign(it, { record: records[it.id] }) : it)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return send(res, 200, { ok: true, items });
  }

  if (req.method !== 'POST') return send(res, 405, { ok: false });
  const key = process.env.EKIN_BLOOM_API_KEY;
  if (!key) return send(res, 503, { ok: false, message: 'EKIN_BLOOM_API_KEY is not set.' });
  const b = await readBody(req) || {};
  const f = b.fields || {};
  const id = String(b.id || '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return send(res, 400, { ok: false, message: 'Bad id' });
  const errs = {};
  if (!clip(f.first_name, 140)) errs.first_name = 'First name required';
  if (!clip(f.last_name, 140)) errs.last_name = 'Last name required';
  if (!EMAIL_RE.test(clip(f.email, 200))) errs.email = 'Valid e-mail required';
  if (!clip(f.phone, 60)) errs.phone = 'Phone required';
  let cvUrl; try { const u = new URL(b.cv && b.cv.url); if (u.protocol !== 'https:' || !BLOB_HOST_RE.test(u.hostname)) throw 0; cvUrl = u.href; } catch (_) { errs.cv = 'CV missing'; }
  if (Object.keys(errs).length) return send(res, 400, { ok: false, errors: errs, message: Object.values(errs).join(', ') });

  let cvB64;
  try { const r = await fetch(cvUrl); if (!r.ok) throw new Error('blob ' + r.status); const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 5 * 1024 * 1024) return send(res, 400, { ok: false, message: 'CV is larger than 5 MB' }); cvB64 = buf.toString('base64'); }
  catch (e) { return send(res, 502, { ok: false, message: 'Could not read CV: ' + String((e && e.message) || e) }); }

  const ext = ((b.cv.name || '').match(/\.[a-z0-9]+$/i) || ['.pdf'])[0].toLowerCase();
  const slug = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cv';
  const payload = {
    request_id: id, application_type: /\bintern(ship)?\b|staj/i.test(f.position_title || '') ? 'internship' : 'job',
    first_name: clip(f.first_name, 140), last_name: clip(f.last_name, 140), email: clip(f.email, 200), phone: clip(f.phone, 60), consent: true,
    cv_base64: cvB64, cv_filename: slug(f.first_name + '-' + f.last_name) + ext
  };
  const cover = clip(f.cover_letter, 12000);
  if (clip(f.position_title, 160)) payload.position_title = clip(f.position_title, 160);
  if (/^[A-Z]{2}$/.test(clip(f.country, 2).toUpperCase())) payload.country = clip(f.country, 2).toUpperCase();
  if (clip(f.linkedin, 300)) payload.linkedin = clip(f.linkedin, 300);
  payload.cover_letter = clip('Recovered website application (originally submitted ' + clip(b.at, 40) + ').' + (cover ? '\n\n' + cover : ''), 12000);

  let out = await postBloom(key, payload);
  if (out.status === 400 && /no longer open|not open|closed/i.test(JSON.stringify(out.body || ''))) {
    payload.cover_letter = clip('Applied for: ' + (payload.position_title || '') + '\n' + payload.cover_letter, 12000);
    delete payload.position_title; out = await postBloom(key, payload);
  }
  const m = out.body || {};
  console.log('[careers/backfill]', id, out.status, JSON.stringify(m).slice(0, 300));
  if (out.status === 200 && m.ok) return send(res, 200, { ok: true, applicant: m.applicant || '', duplicate: !!m.duplicate });
  return send(res, out.status || 502, { ok: false, status: out.status, errors: m.errors, message: (m.errors && (m.errors.__ || Object.values(m.errors).join(', '))) || m.error || ('Bloom returned ' + out.status) });
};
