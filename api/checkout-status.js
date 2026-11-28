// /api/checkout-status — tells the website whether checkout is open.
// Returns server time too, so the countdown never depends on the visitor's
// (possibly wrong) phone clock.
import { getCheckoutState } from './_checkout.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const s = await getCheckoutState();
    return res.status(200).json({
      open: s.open,
      mode: s.mode,            // 'auto' | 'open' | 'closed'
      opensAt: s.opensAtMs,    // ms timestamp or null
      closesAt: s.closesAtMs,  // ms timestamp or null
      serverNow: s.serverNow,
    });
  } catch (e) {
    console.error('[checkout-status]', e);
    return res.status(500).json({ error: 'status_unavailable' });
  }
}
