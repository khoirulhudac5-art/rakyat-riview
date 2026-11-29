import crypto from 'node:crypto';
import { config, upstream } from '../lib/buyer-service.mjs';
import {guardPublicServiceRequest} from '../lib/service-role-boundary.mjs';

const BOT_REGEX = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegrambot|twitterbot|pinterest|slackbot|discordbot|applebot|bingbot|googlebot|yandex|duckduckbot|baiduspider|headless|phantom|preview|curl|wget|python|postman/i;

function logScanRequest(req, res) {
  if (process.env.RR_SCAN_DIAGNOSTICS !== '1' || process.env.RR_V2_STAGING !== '1' ||
      process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_TARGET_ENV === 'production' ||
      process.env.SUPABASE_URL !== 'https://tzjymntivwzxdhrxveoq.supabase.co') return;
  // Emit only bounded protocol values; unknown/free-form values never reach logs.
  const header = name => {
    const value = req.headers?.[name];
    return typeof value === 'string' && value.length <= 160 && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : null;
  };
  const choice = (value, allowed) => value === null || value === undefined ? null : allowed.includes(value) ? value : '[invalid]';
  const purpose = name => {
    const value = header(name);
    return value === null ? null : /^(?:prefetch|prerender|preview)(?:;\s*(?:prefetch|prerender|preview|anonymous-client-ip))*$/.test(value) ? value : '[invalid]';
  };
  const id = header('x-vercel-id');
  const requestId = id && /^(?:[a-z0-9]{2,16}::){0,3}[a-z0-9]{2,16}-\d{10,16}-[a-f0-9]{8,40}$/i.test(id) ? id : null;
  console.info(JSON.stringify({
    event: 'rr_scan_request_v1', route: '/r/:code',
    method: choice(req.method, ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']), request_id: requestId,
    sec_fetch_mode: choice(header('sec-fetch-mode'), ['navigate','cors','no-cors','same-origin','websocket']),
    sec_fetch_dest: choice(header('sec-fetch-dest'), ['', 'document','empty','iframe','image','script','style','worker','embed','object']),
    sec_fetch_site: choice(header('sec-fetch-site'), ['none','same-origin','same-site','cross-site']),
    sec_fetch_user: choice(header('sec-fetch-user'), ['?1','?0']),
    purpose: purpose('purpose'), sec_purpose: purpose('sec-purpose'), x_moz: choice(header('x-moz'), ['prefetch']),
    status: Number.isInteger(res.statusCode) && res.statusCode >= 100 && res.statusCode <= 599 ? res.statusCode : null
  }));
}

export default async function handler(req, res) {
  try { return await redirectCard(req, res); }
  finally {
    // Logging failures must never change redirect, authorization or scan writes.
    try { logScanRequest(req, res); } catch { /* best-effort diagnostic only */ }
  }
}

async function redirectCard(req, res) {
  if(!await guardPublicServiceRequest(req,res,'public-scan'))return;
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const cardCode = (req.query?.code || '').trim();
  if (!cardCode || !/^[A-Za-z0-9_-]{1,30}$/.test(cardCode)) {
    res.setHeader('Location', '/');
    return res.status(302).end();
  }

  try {
    const cfg = config();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
    if (!serviceKey) {
      if (process.env.BUYER_USERNAME_ENABLED === 'true') return res.status(503).json({ error: 'Resolver kartu belum tersedia.' });
      res.setHeader('Location', `/pembeli/mulai.html?card=${encodeURIComponent(cardCode)}`);
      return res.status(302).end();
    }

    const forwarded = req.headers['x-forwarded-for'];
    const ip = (typeof forwarded === 'string' ? forwarded.split(',')[0] : req.socket?.remoteAddress || '').trim();
    const ua = req.headers['user-agent'] || '';
    const isBot = BOT_REGEX.test(ua);

    // Cryptographic visitor hash server-side
    const visitorHash = crypto.createHash('sha256').update(`${ip}|${ua}|${serviceKey}`).digest('hex');

    const result = await upstream(
      { ...cfg, key: serviceKey },
      '/rest/v1/rpc/resolve_and_record_card_scan',
      {
        method: 'POST',
        access: serviceKey,
        body: {
          p_card_code: cardCode,
          p_visitor_hash: visitorHash,
          p_is_bot: isBot
        }
      }
    );

    if (result?.status === 'deleted') {
      return res.status(410).json({ error: 'Kartu telah dihapus permanen.' });
    }
    if (process.env.BUYER_USERNAME_ENABLED === 'true' && result?.status === 'not_found') {
      return res.status(404).json({ error: 'Kartu tidak ditemukan.' });
    }
    if (result?.status === 'active' && typeof result.review_url === 'string' && result.review_url.startsWith('https://')) {
      res.setHeader('Location', result.review_url);
      return res.status(302).end();
    }

    if (result?.status === 'inactive' && typeof result.redirect_url === 'string') {
      res.setHeader('Location', result.redirect_url);
      return res.status(302).end();
    }

    // Default fallback to activation wizard
    res.setHeader('Location', `/pembeli/mulai.html?card=${encodeURIComponent(cardCode)}`);
    return res.status(302).end();
  } catch (err) {
    if (process.env.BUYER_USERNAME_ENABLED === 'true') return res.status(503).json({ error: 'Resolver kartu belum tersedia. Coba lagi nanti.' });
    // Fail-safe fallback to client-side resolver if RPC error
    res.setHeader('Location', `/pembeli/mulai.html?card=${encodeURIComponent(cardCode)}`);
    return res.status(302).end();
  }
}
