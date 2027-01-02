// Phần dùng chung của các API /api/tinhoc/*: kiểm tra quyền và bộ đề học viên được mở.
import { selectFrom } from '../_utils/supabase.js';
import { ApiError, makeRoute, requireUuid } from '../toeic/_shared.js';

export const COURSE = 'Tin học';
export const route = makeRoute({ course: COURSE.toLowerCase(), label: 'Tin học', prefix: 'tinhoc_', sql: 'SUPABASE_TINHOC_TABLES.sql' });

// Các trường luôn hiện ở màn hình chọn trường; trường chưa có bộ đề thì ghi "Sắp có".
// Giáo viên tạo bộ đề cho trường khác thì trường đó tự thêm vào danh sách.
export const SCHOOLS = ['HUIT', 'IUH', 'SGU', 'UTE', 'HUB'];

export async function loadBank(id) {
  const bank = await selectFrom('tinhoc_banks', { filters: [{ column: 'id', value: requireUuid(id, 'Bộ đề không hợp lệ') }], single: true });
  if (!bank) throw new ApiError(404, 'Không tìm thấy bộ đề này.');
  return bank;
}

// users.band = trường duy nhất học viên được học; để trống = tự chọn.
export const canOpen = (bank, { user, isAdmin }) => isAdmin || (bank.status === 'published' && (!user.band || user.band === bank.school));

export async function openBank(id, ctx) {
  const bank = await loadBank(id);
  if (!canOpen(bank, ctx)) throw new ApiError(404, 'Bộ đề này hiện không mở cho bạn. Chọn lại trường nhé.');
  return bank;
}
