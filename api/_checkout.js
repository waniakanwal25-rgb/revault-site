// /api/_checkout.js  (underscore = shared helper, not a public route)
//
// Single source of truth for "is checkout open right now?".
// Used by BOTH /api/checkout-status (what the website shows) and
// /api/buy (what is actually enforced), so they can never disagree.
//
// Settings are read from Vercel Edge Config if EDGE_CONFIG is set (change them
// in the dashboard, live in seconds, no redeploy). Otherwise they fall back to
// plain Vercel env vars (changing those needs a redeploy).
//
//   checkoutClosesAt  ISO time checkout SHUTS, e.g. 2026-11-29T16:00:00+05:00
//                     (env var name: CHECKOUT_CLOSES_AT). Optional.
//   checkoutOpensAt   ISO time checkout (re)OPENS, e.g. 2026-11-29T17:30:00+05:00
//                     (env var name: CHECKOUT_OPENS_AT)
//
//   Open before closesAt, closed from closesAt until opensAt, open after.
//   With only opensAt set: closed until opensAt. With neither: always open.
//   checkoutOverride  "open"  -> checkout open no matter what
//                     "closed"-> checkout shut no matter what
//                     "auto" / empty -> follow checkoutOpensAt
//                     (env var name: CHECKOUT_OVERRIDE)
//
// If no opening time is set and override isn't "closed", checkout is open,
// i.e. the shop behaves normally on regular days.

// ── THE DROP SCHEDULE (edit here, then push) ────────────────────────────────
// Open until CLOSES_AT, closed until OPENS_AT, open after. Once both times have
// passed, checkout is simply open again, so these can safely stay in the file.
// (A Vercel env var or Edge Config value, if you ever set one, overrides these.)
const DEFAULT_CLOSES_AT = '2026-11-29T16:00:00+05:00';   // Sun 4:00 pm Pakistan time
const DEFAULT_OPENS_AT  = '2026-11-29T17:30:00+05:00';   // Sun 5:00 pm Pakistan time

async function readSettings() {
  const conn = process.env.EDGE_CONFIG;
  if (conn) {
    try {
      const u = new URL(conn);
      const token = u.searchParams.get('token');
      const r = await fetch(`${u.origin}${u.pathname}/items?token=${token}`, { cache: 'no-store' });
      if (r.ok) {
        const items = await r.json();
        return {
          opensAt:  items.checkoutOpensAt  || '',
          closesAt: items.checkoutClosesAt || '',
          override: items.checkoutOverride || '',
        };
      }
    } catch (e) {
      console.warn('[checkout] Edge Config read failed, using env vars:', e.message);
    }
  }
  return {
    opensAt:  process.env.CHECKOUT_OPENS_AT  || DEFAULT_OPENS_AT,
    closesAt: process.env.CHECKOUT_CLOSES_AT || DEFAULT_CLOSES_AT,
    override: process.env.CHECKOUT_OVERRIDE  || '',
  };
}

function parseTime(v) {
  const str = String(v || '').trim();
  if (!str) return { ms: null, bad: false };
  const ms = Date.parse(str);
  return Number.isNaN(ms) ? { ms: null, bad: true } : { ms, bad: false };
}

export async function getCheckoutState() {
  const { opensAt, closesAt, override } = await readSettings();
  const now = Date.now();
  const mode = String(override || 'auto').trim().toLowerCase();

  const o = parseTime(opensAt);
  const c = parseTime(closesAt);

  let open;
  if (mode === 'open')        open = true;
  else if (mode === 'closed') open = false;
  else if (o.bad || c.bad)    open = false;   // a typo keeps checkout CLOSED, never accidentally open
  else if (c.ms !== null)     open = !(now >= c.ms && (o.ms === null || now < o.ms));
  else if (o.ms !== null)     open = now >= o.ms;
  else                        open = true;

  return { open, mode, opensAtMs: o.ms, closesAtMs: c.ms, serverNow: now };
}
