// Học viên TOEIC = dòng trong bảng users có course 'TOEIC' (đăng nhập, thiết bị dùng chung hệ thống cũ).
import { callSupabaseAuth, deleteFrom, selectAll, selectFrom, updateTable, upsertInto } from '../_utils/supabase.js';
import { resolveDeviceLimit } from '../_utils/device.js';
import { ApiError, isDuplicate, parseDate, requireUuid, route } from './_shared.js';

const COLUMNS = 'id,email,account_code,full_name,phone_number,status,device_limit,expires_at,assigned_class_id,last_login,created_at';
const isToeic = (row) => String(row?.course || '').toLowerCase() === 'toeic';

export function loadStudents(classId) {
  return selectAll('users', {
    columns: COLUMNS,
    filters: [{ column: 'course', value: 'TOEIC' }, ...(classId ? [{ column: 'assigned_class_id', value: classId }] : [])],
    order: [{ column: 'account_code', asc: true }, { column: 'id', asc: true }]
  });
}

function randomPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => letters[n % letters.length]).join('');
}

function setAuthUser(path, method, payload) {
  return callSupabaseAuth(`admin/users${path}`, { method, ...(payload ? { body: JSON.stringify(payload) } : {}) }, { useAnonKey: false });
}

async function findUser(column, value) {
  return value ? selectFrom('users', { columns: 'id,course', filters: [{ column, value }], single: true }) : null;
}

export const listStudents = route('GET', 'admin', async ({ query }) => (
  { students: await loadStudents(query.class ? requireUuid(query.class, 'Lớp không hợp lệ') : '') }
));

// Tạo mới (không có id) hoặc sửa. Import cả lớp: trang admin gọi lần lượt từng học viên.
export const saveStudent = route('POST', 'admin', async ({ body }) => {
  const id = body.id ? requireUuid(body.id, 'Học viên không hợp lệ') : '';
  const code = String(body.accountCode || '').trim().slice(0, 60);
  const email = (String(body.email || '').trim() || (code ? `${code.replace(/\s+/g, '')}@toeic.minihippo.local` : '')).toLowerCase();
  const password = String(body.password || '').trim();
  if (!code) throw new ApiError(400, 'Nhập mã học viên');
  if (!/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(email)) throw new ApiError(400, 'Email không hợp lệ (mã học viên không dùng dấu hoặc ký tự lạ)');
  if (password && password.length < 6) throw new ApiError(400, 'Mật khẩu cần ít nhất 6 ký tự');

  const classId = body.classId ? requireUuid(body.classId, 'Lớp không hợp lệ') : null;
  if (classId && !await selectFrom('toeic_classes', { columns: 'id', filters: [{ column: 'id', value: classId }], single: true })) {
    throw new ApiError(400, 'Lớp đã chọn không còn tồn tại');
  }
  const [sameCode, sameEmail] = await Promise.all([findUser('account_code', code), findUser('email', email)]);
  if (sameCode && sameCode.id !== id) throw new ApiError(409, `Mã ${code} đã có người dùng (${sameCode.course || 'Aptis'})`);
  if (sameEmail && sameEmail.id !== id) throw new ApiError(409, `Email ${email} đã có người dùng (${sameEmail.course || 'Aptis'})`);

  const profile = {
    email,
    account_code: code,
    full_name: String(body.fullName || '').trim().slice(0, 150) || null,
    phone_number: String(body.phone || '').trim().slice(0, 30) || null,
    status: body.status === 'inactive' ? 'inactive' : 'active',
    device_limit: Number(body.deviceLimit) || resolveDeviceLimit(),
    expires_at: parseDate(body.expiresAt, 'Ngày hết hạn')?.slice(0, 10) || null, // cột kiểu date, không có giờ
    assigned_class_id: classId
  };

  if (id) {
    const current = await selectFrom('users', { columns: 'id,course,email', filters: [{ column: 'id', value: id }], single: true });
    if (!isToeic(current)) throw new ApiError(404, 'Không tìm thấy học viên TOEIC này');
    const authChange = { ...(password ? { password } : {}), ...(current.email !== email ? { email, email_confirm: true } : {}) };
    if (Object.keys(authChange).length) await setAuthUser(`/${id}`, 'PUT', authChange);
    const rows = await updateTable('users', [{ column: 'id', value: id }], profile, { columns: COLUMNS });
    return { student: rows[0], password: password || null };
  }

  const finalPassword = password || randomPassword();
  let authUser;
  try {
    authUser = await setAuthUser('', 'POST', { email, password: finalPassword, email_confirm: true, user_metadata: { username: email } });
  } catch (error) {
    if (error?.details?.error_code === 'email_exists' || /already been registered/i.test(error.message)) {
      throw new ApiError(409, `Email ${email} đã có người dùng`);
    }
    throw error;
  }
  try {
    // Supabase tự tạo sẵn dòng users khi có tài khoản mới → ghi đè (upsert) thay vì thêm.
    const rows = await upsertInto('users', [{
      ...profile, id: authUser.id, username: email, role: 'user', course: 'TOEIC', learning_program: 'toeic',
      started_on: new Date().toISOString().slice(0, 10)
    }]);
    return { student: rows[0], password: finalPassword };
  } catch (error) {
    await deleteFrom('users', [{ column: 'id', value: authUser.id }]).catch(() => {});
    await setAuthUser(`/${authUser.id}`, 'DELETE').catch(() => {});
    if (isDuplicate(error)) throw new ApiError(409, `Mã ${code} đã có người dùng`);
    throw error;
  }
});

export const deleteStudent = route('POST', 'admin', async ({ body }) => {
  const id = requireUuid(body.id, 'Học viên không hợp lệ');
  if (!isToeic(await findUser('id', id))) throw new ApiError(404, 'Không tìm thấy học viên TOEIC này');
  await deleteFrom('toeic_results', [{ column: 'user_id', value: id }]);
  await deleteFrom('user_devices', [{ column: 'user_id', value: id }]);
  await setAuthUser(`/${id}`, 'DELETE').catch((error) => { if (error.status !== 404) throw error; });
  await deleteFrom('users', [{ column: 'id', value: id }]);
  return { success: true };
});
