// ===================================================================
// NHÓM (Ôn thi + Lớp học VSTEP) — admin tạo nhóm, thêm học viên, giao bài
// kèm lịch mở + deadline RIÊNG cho từng nhóm.
//   - Nhóm ôn  (khu Ôn thi):  giao BỘ ĐỀ   (vstep_contents.flow = 'practice')
//   - Nhóm học (khu Lớp học): giao BÀI HỌC (vstep_contents.flow = 'lesson_exam')
//
// Dùng lại bảng của khu Học tập, phân biệt bằng dấu schedule.kind:
//   vstep_classes        schedule = { kind: 'onthi_group' | 'lophoc_group' }
//   vstep_class_students thành viên (mỗi học viên chỉ ở 1 nhóm trong mỗi khu)
//   vstep_assignments    class_id = nhóm, content_id = bài, KHÔNG gắn học viên;
//                        available_from = mở từ, due_at = deadline,
//                        close_at = mở đến (cho làm tiếp sau deadline — "trễ deadline")
// (Cột schedule_type có CHECK chỉ nhận 246/357 nên không dùng làm dấu được.)
//
// Quy tắc cho học viên:
//   Ôn thi   — có nhóm: chỉ thấy bộ đề nhóm được giao, lịch theo nhóm;
//              chưa nhóm: thấy mọi bộ đề published, không có deadline.
//              Đóng đề: tới "mở đến" (close_at); để trống = đóng khi hết deadline.
//   Lớp học  — có nhóm: chỉ thấy bài nhóm được giao (làm lại được, nộp sau
//              deadline ghi nhận "trễ"); đóng khi tới "mở đến" (để trống = không đóng).
//              Chưa nhóm: giữ luồng lớp/buổi cũ.
// ===================================================================
import { deleteFrom, selectFrom, upsertInto } from '../_utils/supabase.js';

export const ONTHI_GROUP_KIND = 'onthi_group';
export const LOPHOC_GROUP_KIND = 'lophoc_group';
export const GROUP_KIND_BY_PROGRAM = { onthi: ONTHI_GROUP_KIND, lophoc: LOPHOC_GROUP_KIND };
// Loại bài mỗi kiểu nhóm được giao.
export const FLOW_BY_GROUP_KIND = { [ONTHI_GROUP_KIND]: 'practice', [LOPHOC_GROUP_KIND]: 'lesson_exam' };

export function groupKindOf(row) {
  const kind = String(row?.schedule?.kind || '');
  return FLOW_BY_GROUP_KIND[kind] ? kind : '';
}

export function isOnthiGroup(row) {
  return groupKindOf(row) === ONTHI_GROUP_KIND;
}

// Nhóm ôn / nhóm học (không phải lớp lịch 246/357 của khu Học tập).
export function isStudyGroup(row) {
  return Boolean(groupKindOf(row));
}

function inFilter(column, ids) {
  return { column, operator: 'in', value: `(${ids.join(',')})` };
}

// Cột close_at cần chạy SUPABASE_VSTEP_CLOSE_AT.sql. Chưa chạy SQL thì vẫn đọc
// được lịch (không có "mở đến") thay vì làm hỏng cả trang của học viên.
const ASSIGNMENT_BASE_COLUMNS = 'id,class_id,content_id,available_from,due_at,status,notes';

// Tag bài học (khu Lớp học, feedback 19/12): Lesson 1–24 hoặc "Luyện tập thêm". Lưu ở
// vstep_assignments.notes dạng "tag:lesson-5" | "tag:extra" (bài giao theo nhóm không
// dùng notes vào việc khác) → không cần thêm cột.
export const LESSON_TAG_MAX = 24;

export function normalizeLessonTag(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'extra') return 'extra';
  const m = v.match(/^lesson-(\d{1,2})$/);
  return m && Number(m[1]) >= 1 && Number(m[1]) <= LESSON_TAG_MAX ? `lesson-${Number(m[1])}` : '';
}

export function lessonTagOf(notes) {
  const m = String(notes || '').trim().match(/^tag:([a-z0-9-]+)$/i);
  return m ? normalizeLessonTag(m[1]) : '';
}

export function lessonTagLabel(tag) {
  if (tag === 'extra') return 'Luyện tập thêm';
  const m = String(tag || '').match(/^lesson-(\d+)$/);
  return m ? `Lesson ${m[1]}` : '';
}
let closeAtColumnMissing = false;

export function isMissingCloseAtError(error) {
  const code = String(error?.details?.code || '');
  const message = String(error?.details?.message || error?.message || '');
  return (code === '42703' || code === 'PGRST204') && message.includes('close_at');
}

export async function selectGroupAssignments(options = {}) {
  if (!closeAtColumnMissing) {
    try {
      return await selectFrom('vstep_assignments', { ...options, columns: `${ASSIGNMENT_BASE_COLUMNS},close_at` });
    } catch (error) {
      if (!isMissingCloseAtError(error)) throw error;
      closeAtColumnMissing = true;
    }
  }
  return selectFrom('vstep_assignments', { ...options, columns: ASSIGNMENT_BASE_COLUMNS });
}

function toTime(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
}

// Trạng thái lịch của 1 bài giao cho nhóm tại thời điểm now.
//   closeAtDeadline: Ôn thi = true (không có "mở đến" thì hết deadline là đóng),
//                    Lớp học = false (không có "mở đến" thì không đóng).
export function groupAssignmentWindow(assignment, { now = Date.now(), closeAtDeadline = false } = {}) {
  const opensAt = toTime(assignment?.available_from);
  const dueAt = toTime(assignment?.due_at);
  const closeAt = toTime(assignment?.close_at) ?? (closeAtDeadline ? dueAt : null);
  return {
    notOpenYet: opensAt !== null && now < opensAt,
    overdue: dueAt !== null && now > dueAt,
    closed: closeAt !== null && now > closeAt,
    opensAt,
    dueAt,
    closeAt
  };
}

// Trường lịch trong data.onthi bị thay bằng lịch của nhóm ôn.
const SCHEDULE_FIELDS = ['examDate', 'accessFrom', 'accessUntil', 'deadlineAt'];

// Nhóm (theo kiểu) đang hoạt động của học viên + bài được giao (Map content_id -> assignment).
// null = học viên chưa ở nhóm nào của kiểu này.
export async function loadGroupContext(userId, kind) {
  if (!userId || !FLOW_BY_GROUP_KIND[kind]) return null;
  const memberships = await selectFrom('vstep_class_students', {
    columns: 'class_id',
    filters: [
      { column: 'user_id', value: userId },
      { column: 'status', value: 'active' }
    ]
  });
  const classIds = [...new Set((Array.isArray(memberships) ? memberships : []).map((m) => m.class_id).filter(Boolean))];
  if (!classIds.length) return null;

  const groups = await selectFrom('vstep_classes', {
    columns: 'id,title,band,status,schedule',
    filters: [
      inFilter('id', classIds),
      { column: 'schedule->>kind', value: kind },
      { column: 'status', value: 'active' }
    ]
  });
  const group = (Array.isArray(groups) ? groups : [])[0];
  if (!group) return null;

  const assignments = await selectGroupAssignments({
    filters: [
      { column: 'class_id', value: group.id },
      { column: 'status', value: 'active' }
    ]
  });
  const byContent = new Map((Array.isArray(assignments) ? assignments : []).map((a) => [a.content_id, a]));
  return { group, byContent };
}

export function loadOnthiGroupContext(userId) {
  return loadGroupContext(userId, ONTHI_GROUP_KIND);
}

export function loadLophocGroupContext(userId) {
  return loadGroupContext(userId, LOPHOC_GROUP_KIND);
}

// Ôn thi: bản sao content với data.onthi mang lịch của học viên này (không sửa gốc).
// accessUntil = "mở đến" của nhóm; để trống → practiceAccessWindowStatus đóng khi hết deadline.
export function applyOnthiSchedule(content, groupContext) {
  if (!content || content.flow !== 'practice') return content;
  const data = content.data && typeof content.data === 'object' ? content.data : {};
  const onthi = data.onthi && typeof data.onthi === 'object' ? { ...data.onthi } : {};
  SCHEDULE_FIELDS.forEach((field) => { onthi[field] = null; });
  const assignment = groupContext?.byContent?.get(content.id) || null;
  if (assignment) {
    onthi.accessFrom = assignment.available_from || null;
    onthi.deadlineAt = assignment.due_at || null;
    onthi.accessUntil = assignment.close_at || null;
    onthi.groupId = groupContext.group.id;
    onthi.groupTitle = groupContext.group.title || '';
  }
  return { ...content, data: { ...data, onthi } };
}

// Lớp học: gắn lịch của nhóm vào bài. Đặt tên group_assignment (KHÔNG phải
// "assignment") để trang thi không gửi kèm khi nộp — nộp bài sẽ đóng
// assignment, mà assignment này là của cả nhóm.
export function attachGroupAssignment(content, groupContext) {
  const assignment = groupContext?.byContent?.get(content?.id) || null;
  if (!assignment) return content;
  return {
    ...content,
    group_assignment: {
      available_from: assignment.available_from || null,
      due_at: assignment.due_at || null,
      close_at: assignment.close_at || null,
      tag: lessonTagOf(assignment.notes) || null,
      tag_label: lessonTagLabel(lessonTagOf(assignment.notes)) || null,
      group_id: groupContext.group.id,
      group_title: groupContext.group.title || ''
    }
  };
}

// Học viên có nhóm chỉ được làm bài nhóm được giao.
export function isVisibleForGroup(content, groupContext) {
  if (!groupContext) return true;
  return groupContext.byContent.has(content?.id);
}

// Thêm học viên (dòng vstep_students: cần id + user_id) vào nhóm. Mỗi học viên
// chỉ ở 1 nhóm của CÙNG kiểu → rời nhóm cũ cùng kiểu; lớp 246/357 và nhóm của
// khu kia giữ nguyên. Trả về số học viên được chuyển từ nhóm khác.
export async function addStudentsToGroup(group, students) {
  const kind = groupKindOf(group);
  const list = (Array.isArray(students) ? students : []).filter((s) => s?.id);
  if (!kind || !list.length) return { added: 0, moved: 0 };
  const studentIds = list.map((s) => s.id);

  const current = await selectFrom('vstep_class_students', {
    columns: 'id,class_id',
    filters: [inFilter('student_id', studentIds)]
  });
  const otherClassIds = [...new Set((current || []).map((m) => m.class_id).filter((id) => id !== group.id))];
  let moved = 0;
  if (otherClassIds.length) {
    const sameKindGroups = await selectFrom('vstep_classes', {
      columns: 'id',
      filters: [inFilter('id', otherClassIds), { column: 'schedule->>kind', value: kind }]
    });
    const sameKindIds = new Set((sameKindGroups || []).map((g) => g.id));
    const toRemove = (current || []).filter((m) => sameKindIds.has(m.class_id)).map((m) => m.id);
    if (toRemove.length) {
      await deleteFrom('vstep_class_students', [inFilter('id', toRemove)]);
      moved = toRemove.length;
    }
  }

  await upsertInto('vstep_class_students', list.map((s) => ({
    class_id: group.id,
    student_id: s.id,
    user_id: s.user_id || null,
    status: 'active',
    updated_at: new Date().toISOString()
  })), { onConflict: 'class_id,student_id' });

  return { added: list.length, moved };
}

// Tìm nhóm (bất kỳ kiểu) theo id; null nếu không phải nhóm ôn/nhóm học.
export async function findStudyGroup(id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''))) return null;
  const group = await selectFrom('vstep_classes', {
    filters: [{ column: 'id', value: id }],
    single: true
  });
  return isStudyGroup(group) ? group : null;
}
