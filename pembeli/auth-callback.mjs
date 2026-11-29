import { loadDraft, removeDraft } from './drafts.mjs';
import { directReview } from './maps.mjs';

const el = id => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
let accessToken = fragment.get('access_token') || query.get('access_token');
let refreshToken = fragment.get('refresh_token') || query.get('refresh_token') || '';
let busy = false;
let retryAction = runCallback;

// Capture tokens before any redirect; keep only non-sensitive card context.
const clean = new URLSearchParams();
if (query.has('card')) clean.set('card', query.get('card'));
window.history.replaceState(null, '', window.location.pathname + (clean.size ? '?' + clean : ''));

function draftFor(code) {
  for (const kind of ['localStorage', 'sessionStorage']) {
    try { const draft = loadDraft(window[kind], code); if (draft) return draft; } catch {}
  }
  return null;
}
function validCard(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,30}$/.test(value) ? value : '';
}
async function request(action, body, retry = true) {
  const response = await fetch('/api/buyer' + (body ? '' : '?action=' + action), {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json', 'X-Buyer-Request': '1' }, body: JSON.stringify({ ...body, action }) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && retry && !['exchange-session', 'complete-verification', 'refresh'].includes(action)) {
    await request('refresh', {}, false);
    return request(action, body, false);
  }
  if (!response.ok) throw Error(data.error || 'Layanan belum dapat dihubungi. Coba lagi.');
  return data;
}
async function runCallback() {
  const error = fragment.get('error') || query.get('error');
  const code = fragment.get('error_code') || query.get('error_code');
  if (error || code) {
    // A repeated/expired link may still have a usable browser session.
    // A rejected link must never trigger a claim using an unrelated old session.
    try { const session = await request('session'); if (session.user?.id) return complete(); } catch {}
    throw Error('Tautan verifikasi sudah digunakan atau kedaluwarsa. Buka email terbaru atau masuk ke akun Anda.');
  }
  let user;
  if (accessToken) {
    const result = await request('exchange-session', { access_token: accessToken, refresh_token: refreshToken, expires_in: Number(fragment.get('expires_in') || query.get('expires_in')) || 3600 });
    if (!result.success || !result.user?.id) throw Error('Sesi verifikasi belum berhasil disimpan. Coba lagi.');
    user = result.user;
    accessToken = null;
    refreshToken = '';
  } else {
    if (query.has('code') || query.has('token_hash')) {
      // Exchange this link even when another account already has a browser session.
        const result = await request('complete-verification', query.has('code')
          ? { code: query.get('code'), ...(query.has('token_hash') ? { token_hash: query.get('token_hash') } : {}) }
          : { token_hash: query.get('token_hash'), type: query.get('type') || 'email' });
        if (!result.success || !result.user?.id) throw Error('Sesi verifikasi belum berhasil disimpan. Coba lagi.');
        user = result.user;
    } else {
      const session = await request('session');
      user = session.user;
    }
  }
  if (!user?.id) throw Error('Sesi belum tersedia. Masuk ke akun yang emailnya telah diverifikasi.');
  // Retry uses the established cookie session, without replaying verification.
  retryAction = async () => {
    const session = await request('session');
    if (!session.user?.id) throw Error('Sesi belum tersedia. Silakan masuk kembali.');
    return processCardClaimOrRedirect(session.user);
  };
  await processCardClaimOrRedirect(user);
}
async function processCardClaimOrRedirect(user) {
  const pending = user.pending_activation;
  // Local browser pointers are recovery hints, not fresh activation intent.
  const card = validCard(query.get('card')) || validCard(pending?.card_code);
  if (!card) return complete();
  // Server-owned cards are authoritative, including repeated callbacks.
  const inventory = await request('cards');
  if (!Array.isArray(inventory.cards)) throw Error('Daftar kartu belum dapat diperiksa. Coba lagi.');
  if (inventory.cards.some(item => item.card_code === card && item.active === true)) return complete(card);
  const draft = draftFor(card);
  const samePending = pending?.card_code === card ? pending : null;
  const name = (draft?.name || samePending?.business_name || '').trim();
  const review = directReview(draft?.canonical) || directReview(draft?.maps) || directReview(samePending?.review_url);
  if (!name || !review) {
    showError('Email terverifikasi, tetapi informasi kartu belum lengkap. Lengkapi informasi yang tersimpan melalui tombol di bawah.', card);
    return;
  }
  if (el('callback-loading-desc')) el('callback-loading-desc').textContent = 'Menghubungkan kartu Anda...';
  const result = await request('first-claim', { card_code: card, business_name: name, review_url: review });
  if (result.success !== true) throw Error('Kartu belum berhasil dihubungkan. Coba lagi.');
  complete(card);
}
function complete(card) {
  for (const kind of ['localStorage', 'sessionStorage']) {
    try {
      if (card) removeDraft(window[kind], card);
      if (window[kind].getItem('rr-pending-card') === card) {
        window[kind].removeItem('rr-pending-card');
        window[kind].removeItem('rr-pending-email');
      }
    } catch {}
  }
  el('callback-loading').hidden = true;
  el('callback-error').hidden = true;
  el('callback-success').hidden = false;
  el('callback-success-title').textContent = card ? 'Kartu Berhasil Diaktifkan!' : 'Email Berhasil Diverifikasi!';
  el('callback-success-desc').textContent = 'Mengalihkan ke dashboard Anda...';
  el('callback-success-btn').href = '/dashboard.html';
  window.location.replace('/dashboard.html');
}
function showError(message, card = '') {
  el('callback-loading').hidden = true;
  el('callback-success').hidden = true;
  el('callback-error').hidden = false;
  el('callback-error-title').textContent = 'Aktivasi Belum Selesai';
  el('callback-error-desc').textContent = message;
  const resume = el('callback-action-resume');
  resume.hidden = !card;
  resume.href = '/pembeli/mulai.html?card=' + encodeURIComponent(card);
  resume.textContent = 'Lengkapi Informasi Kartu';
  el('callback-retry').hidden = false;
}
async function attempt() {
  if (busy) return;
  busy = true;
  el('callback-retry').disabled = true;
  try { await retryAction(); }
  catch (error) { showError(error.message || 'Koneksi terputus. Coba lagi tanpa mengulang aktivasi.'); }
  finally { busy = false; el('callback-retry').disabled = false; }
}
el('callback-retry').onclick = attempt;
attempt();
