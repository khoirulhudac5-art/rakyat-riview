// Buyer email confirmation only; never imports business APIs or privileged keys.
import { randomBytes, createHash } from 'node:crypto';
import { BuyerError, upstream } from './buyer-service.mjs';

const name = cfg => `${cfg.local ? '' : '__Host-'}rr_buyer_pkce`;
export const pkceCookie = (cfg, value = '') => `${name(cfg)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value ? 600 : 0}${cfg.local ? '' : '; Secure'}`;
export function beginBuyerPkce(cfg) {
  const verifier = randomBytes(32).toString('base64url');
  return { cookie: pkceCookie(cfg, verifier), challenge: createHash('sha256').update(verifier).digest('base64url') };
}
export async function finishBuyerVerification(req, cfg, body) {
  const code = body.code, hash = body.token_hash;
  if (Boolean(code) === Boolean(hash)) throw new BuyerError(400, 'Pilih satu format verifikasi.');
  let data;
  if (code) {
    if (typeof code !== 'string' || !/^[A-Za-z0-9._~-]{1,2048}$/.test(code)) throw new BuyerError(400, 'Kode verifikasi tidak valid.');
    const entries = (req.headers.cookie || '').split(';').map(s => s.trim()).filter(s => s.startsWith(name(cfg) + '='));
    const verifier = entries.length === 1 ? entries[0].slice(name(cfg).length + 1) : '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(verifier)) throw new BuyerError(401, 'Buka tautan PKCE pada browser pendaftaran yang sama, atau masuk setelah email terverifikasi.');
    data = await upstream(cfg, '/auth/v1/token?grant_type=pkce', { method: 'POST', body: { auth_code: code, code_verifier: verifier } });
  } else {
    if (typeof hash !== 'string' || !/^[A-Za-z0-9_-]{20,512}$/.test(hash) || !['email', 'signup'].includes(body.type)) throw new BuyerError(400, 'Token atau jenis verifikasi tidak valid.');
    data = await upstream(cfg, '/auth/v1/verify', { method: 'POST', body: { token_hash: hash, type: body.type } });
  }
  if (!data?.access_token || !data?.refresh_token) throw new BuyerError(502, 'Respons sesi verifikasi tidak lengkap.');
  const verified = await upstream(cfg, '/auth/v1/user', { access: data.access_token });
  if (!verified?.id || !verified.email_confirmed_at || (data.user?.id && data.user.id !== verified.id)) throw new BuyerError(401, 'Sesi verifikasi tidak valid.');
  return { data, user: { id: verified.id, email: verified.email, email_verified: true, name: verified.user_metadata?.full_name || null, pending_activation: verified.user_metadata?.pending_activation || null } };
}
