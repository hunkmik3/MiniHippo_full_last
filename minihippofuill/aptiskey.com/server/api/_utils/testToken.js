// Token mở khoá bài test Aptis (TEST CUỐI KHÓA / TEST KHÓA ÔN) — xem docs/APTIS_TEST_SPEC.md.
// Học viên nhập đúng mật khẩu ở /api/practice_sets/test-unlock → nhận token ký HMAC;
// khi nộp bài, /api/practice_results/submit kiểm tra token (đúng bài, đúng người, còn hạn).
import { createHmac, timingSafeEqual } from 'node:crypto';

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

function secret() {
  return String(process.env.APTIS_TEST_SECRET || process.env.SUPABASE_SERVICE_KEY || 'minihippo-aptis-test');
}

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function fromB64url(input) {
  return Buffer.from(String(input).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function sign(body) {
  return b64url(createHmac('sha256', secret()).update(body).digest());
}

export function createTestToken(testId, userId, now = Date.now()) {
  const exp = now + TOKEN_TTL_MS;
  const body = b64url(JSON.stringify({ t: String(testId), u: String(userId), e: exp }));
  return { token: `${body}.${sign(body)}`, expiresAt: new Date(exp).toISOString() };
}

// → { ok: true } | { ok: false, error }
export function verifyTestToken(token, testId, userId, now = Date.now()) {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) return { ok: false, error: 'Thiếu mã mở bài test. Vào lại bài test và nhập mật khẩu.' };
  const expected = sign(body);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, error: 'Mã mở bài test không hợp lệ. Vào lại bài test và nhập mật khẩu.' };
  }
  let payload;
  try { payload = JSON.parse(fromB64url(body)); } catch { return { ok: false, error: 'Mã mở bài test không hợp lệ.' }; }
  if (payload.t !== String(testId) || payload.u !== String(userId)) {
    return { ok: false, error: 'Mã mở bài test không khớp bài hoặc tài khoản.' };
  }
  if (!Number.isFinite(payload.e) || payload.e < now) {
    return { ok: false, error: 'Phiên làm bài test đã hết hạn. Vào lại bài test và nhập mật khẩu.' };
  }
  return { ok: true };
}

// So khớp mật khẩu không lộ thời gian.
export function passwordMatches(input, expected) {
  const a = Buffer.from(String(input ?? '').trim());
  const b = Buffer.from(String(expected ?? '').trim());
  if (!b.length) return false;
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
