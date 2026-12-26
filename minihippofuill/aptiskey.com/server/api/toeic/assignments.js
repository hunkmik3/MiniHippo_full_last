// Giao bài tập / bộ từ cho lớp + bảng theo dõi của lớp (admin).
import { deleteFrom, selectAll, selectFrom, upsertInto } from '../_utils/supabase.js';
import { ApiError, inList, parseDate, requireUuid, route } from './_shared.js';
import { CONTENT_SUMMARY } from './contents.js';
import { loadStudents } from './students.js';

// Bài đã giao cho lớp, kèm tóm tắt nội dung (không kèm câu hỏi).
export async function loadAssignments(classId, { publishedOnly = false } = {}) {
  const rows = await selectFrom('toeic_assignments', { filters: [{ column: 'class_id', value: classId }], order: { column: 'created_at' } });
  if (!rows.length) return [];
  const contents = await selectFrom('toeic_contents', {
    columns: CONTENT_SUMMARY,
    filters: [{ column: 'id', ...inList(rows.map((row) => row.content_id)) }]
  });
  const byId = new Map(contents.map((content) => [content.id, content]));
  return rows.map((row) => ({ ...row, content: byId.get(row.content_id) }))
    .filter((row) => row.content && (!publishedOnly || row.content.status === 'published'));
}

// Giao mới hoặc sửa lịch: 1 nội dung chỉ giao 1 lần cho mỗi lớp.
export const saveAssignments = route('POST', 'admin', async ({ body, user }) => {
  const classId = requireUuid(body.classId, 'Chọn lớp');
  const contentIds = [...new Set(Array.isArray(body.contentIds) ? body.contentIds : [])].map((id) => requireUuid(id, 'Nội dung không hợp lệ'));
  if (!contentIds.length) throw new ApiError(400, 'Chọn ít nhất 1 bài để giao');
  const opensAt = parseDate(body.opensAt, 'Thời gian mở');
  const dueAt = parseDate(body.dueAt, 'Deadline');
  if (opensAt && dueAt && opensAt >= dueAt) throw new ApiError(400, 'Deadline phải sau thời gian mở');
  const rows = await upsertInto('toeic_assignments', contentIds.map((contentId) => ({
    class_id: classId,
    content_id: contentId,
    opens_at: opensAt,
    due_at: body.isExtra ? null : dueAt,
    is_extra: Boolean(body.isExtra),
    assigned_by: user.id
  })), { onConflict: 'class_id,content_id' });
  return { assignments: rows };
});

export const deleteAssignment = route('POST', 'admin', async ({ body }) => {
  await deleteFrom('toeic_assignments', [{ column: 'id', value: requireUuid(body.id, 'Bài giao không hợp lệ') }]);
  return { success: true };
});

// Tất cả những gì trang "Lớp học" và "Kết quả" cần cho 1 lớp.
export const classProgress = route('GET', 'admin', async ({ query }) => {
  const classId = requireUuid(query.class, 'Chọn lớp');
  const [assignments, students] = await Promise.all([loadAssignments(classId), loadStudents(classId)]);
  const results = students.length && assignments.length
    ? await selectAll('toeic_results', {
      columns: 'id,user_id,content_id,kind,correct,total,is_late,submitted_at',
      filters: [
        { column: 'user_id', ...inList(students.map((student) => student.id)) },
        { column: 'content_id', ...inList(assignments.map((row) => row.content_id)) }
      ],
      order: [{ column: 'submitted_at', asc: true }, { column: 'id', asc: true }]
    })
    : [];
  return { assignments, students, results };
});
