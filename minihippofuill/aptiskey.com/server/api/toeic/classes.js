import { deleteFrom, insertInto, selectAll, selectFrom, updateTable } from '../_utils/supabase.js';
import { ApiError, requireUuid, route } from './_shared.js';
import { loadStudents } from './students.js';

export const listClasses = route('GET', 'admin', async () => {
  const [classes, students, assignments] = await Promise.all([
    selectFrom('toeic_classes', { order: { column: 'created_at', asc: false } }),
    loadStudents(),
    selectAll('toeic_assignments', { columns: 'id,class_id', order: { column: 'id' } })
  ]);
  const count = (rows, key, id) => rows.filter((row) => row[key] === id).length;
  return {
    classes: classes.map((item) => ({
      ...item,
      student_count: count(students, 'assigned_class_id', item.id),
      assignment_count: count(assignments, 'class_id', item.id)
    }))
  };
});

export const saveClass = route('POST', 'admin', async ({ body, user }) => {
  const title = String(body.title || '').trim().slice(0, 150);
  if (!title) throw new ApiError(400, 'Nhập tên lớp');
  const payload = {
    title,
    teacher_name: String(body.teacherName || '').trim().slice(0, 120) || null,
    notes: String(body.notes || '').trim().slice(0, 1000) || null
  };
  const rows = body.id
    ? await updateTable('toeic_classes', [{ column: 'id', value: requireUuid(body.id, 'Lớp không hợp lệ') }], payload)
    : await insertInto('toeic_classes', [{ ...payload, created_by: user.id }]);
  if (!rows?.[0]) throw new ApiError(404, 'Không tìm thấy lớp');
  return { class: rows[0] };
});

// Xoá lớp: học viên giữ tài khoản (thành "chưa có lớp"), bài đã nộp vẫn còn.
export const deleteClass = route('POST', 'admin', async ({ body }) => {
  const id = requireUuid(body.id, 'Lớp không hợp lệ');
  await updateTable('users', [{ column: 'course', value: 'TOEIC' }, { column: 'assigned_class_id', value: id }], { assigned_class_id: null });
  await deleteFrom('toeic_classes', [{ column: 'id', value: id }]);
  return { success: true };
});
