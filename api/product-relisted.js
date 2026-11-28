// /api/product-relisted.js
// Called by a Sanity webhook whenever a published product is created/updated.
// If that product is back IN STOCK, any earlier order containing it is treated
// as cancelled: the piece is removed from that order in the database (and the
// whole order is deleted if it was the only piece).
//
// SAFE BY DESIGN:
//  - The webhook payload is NOT trusted. We only take the product's _id from it,
//    then re-read the product from Sanity ourselves to confirm it is published
//    and inStock === true.
//  - Only orders placed BEFORE the product was last updated are removed, so a
//    new order placed after the relisting can never be deleted by a late webhook.
//  - Updating an in-stock product that was never sold simply removes nothing.
//
// Env vars:
//   SANITY_API_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY  (same as buy.js)
//   RELIST_WEBHOOK_SECRET  — long random string; set the same value as an
//                            HTTP header "x-webhook-secret" in the Sanity webhook.

import { timingSafeEqual } from 'node:crypto';

const PROJECT_ID = 'tyzbuc85';
const DATASET    = 'production';
const API_BASE   = `https://${PROJECT_ID}.api.sanity.io/v2023-01-01/data`;

function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const secret = process.env.RELIST_WEBHOOK_SECRET;
  if (!secret || !safeEqual(req.headers['x-webhook-secret'], secret)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const TOKEN = process.env.SANITY_API_TOKEN || process.env.SANITY_WRITE_TOKEN;
  const SB_URL = process.env.SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!TOKEN || !SB_URL || !SB_KEY) return res.status(200).json({ ok: true, skipped: 'not configured' });

  const id = req.body && req.body._id;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return res.status(400).json({ error: 'bad_id' });   // also rejects "drafts.xxx"
  }

  try {
    // Re-check with Sanity itself (live API, not the CDN).
    const groq = `*[_id == "${id}" && _type == "product" && inStock == true][0]{ _id, _updatedAt }`;
    const q = await fetch(`${API_BASE}/query/${DATASET}?query=${encodeURIComponent(groq)}`, {
      headers: { Authorization: `Bearer ${TOKEN}` }
    });
    if (!q.ok) throw new Error('sanity ' + q.status);
    const doc = (await q.json()).result;
    if (!doc) return res.status(200).json({ ok: true, removed: 0, note: 'not in stock / not published' });

    const r = await fetch(`${SB_URL}/rest/v1/rpc/remove_cancelled_item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
      body: JSON.stringify({ p_sanity_id: doc._id, p_relisted_at: doc._updatedAt })
    });
    if (!r.ok) throw new Error('supabase ' + r.status + ' ' + (await r.text().catch(() => '')));
    const removed = await r.json();
    if (removed > 0) console.log(`Relisted ${doc._id}: removed ${removed} cancelled order item(s)`);
    return res.status(200).json({ ok: true, removed });
  } catch (e) {
    console.error('[product-relisted]', e.message);
    return res.status(500).json({ error: 'failed' });   // Sanity will retry the webhook
  }
}
