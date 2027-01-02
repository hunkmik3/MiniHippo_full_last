// Phần dùng chung của các API /api/toeic/* và /api/tinhoc/*: kiểm tra quyền, đọc body, báo lỗi.
import parseBody from '../_utils/parseBody.js';
import { verifyAdminRequest, verifyUserRequest } from '../_utils/auth.js';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const isUuid = (value) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(value || ''));

export function requireUuid(value, message) {
  if (!isUuid(value)) throw new ApiError(400, message);
  return String(value);
}

export const inList = (ids) => ({ operator: 'in', value: `(${ids.join(',')})` });

// '' / null → null; ngày sai → báo lỗi thay vì lưu nhầm.
export function parseDate(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new ApiError(400, `${label} không hợp lệ`);
  return new Date(time).toISOString();
}

function errorText(error) {
  return [error?.message, error?.details?.message, error?.details?.hint].filter(Boolean).join(' ');
}

export const isDuplicate = (error) => error?.details?.code === '23505' || /duplicate key/i.test(errorText(error));

// module: { course (chữ thường), label, prefix (đầu tên bảng), sql (file tạo bảng) }
// route(method, role, run) — role: 'admin' = giáo viên/quản trị; 'learner' = học viên của module (admin vào được để xem thử).
export const makeRoute = ({ course, label, prefix, sql }) => function route(method, role, run) {
  const isMissingTable = (text) => text.includes(prefix) && /does not exist|schema cache|could not find/i.test(text);
  return async function handler(req, res) {
    if (req.method !== method) return res.status(405).json({ error: 'Method not allowed' });
    try {
      const auth = role === 'admin' ? await verifyAdminRequest(req) : await verifyUserRequest(req, { requireDevice: true });
      if (!auth.success) throw new ApiError(auth.status || 401, auth.error || 'Unauthorized');
      const { user } = auth;
      const isAdmin = user.role === 'admin';
      if (!isAdmin && String(user.course || '').trim().toLowerCase() !== course) {
        throw new ApiError(403, `Tài khoản này không thuộc module ${label}.`);
      }
      const body = method === 'GET' ? {} : await parseBody(req).catch(() => { throw new ApiError(400, 'Dữ liệu gửi lên không đọc được'); });
      return res.status(200).json(await run({ user, isAdmin, body: body || {}, query: req.query || {} }));
    } catch (error) {
      if (error instanceof ApiError) return res.status(error.status).json({ error: error.message });
      if (isMissingTable(errorText(error))) {
        return res.status(500).json({ error: `Database chưa có bảng ${label}. Hãy chạy ${sql}.`, code: 'MISSING_SCHEMA' });
      }
      console.error(`${label} API lỗi:`, req.url, error);
      return res.status(500).json({ error: 'Máy chủ gặp lỗi, vui lòng thử lại.', details: error?.message || null });
    }
  };
};

export const route = makeRoute({ course: 'toeic', label: 'TOEIC', prefix: 'toeic_', sql: 'SUPABASE_TOEIC_TABLES.sql' });
