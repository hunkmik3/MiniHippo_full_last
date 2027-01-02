// Học viên TOEIC: mỗi người 1 lớp (users.assigned_class_id = id lớp TOEIC).
import { selectFrom } from '../_utils/supabase.js';
import { ApiError, requireUuid, route } from './_shared.js';
import { makeStudents } from './_students.js';

async function readClass({ classId }) {
  if (!classId) return null;
  if (!await selectFrom('toeic_classes', { columns: 'id', filters: [{ column: 'id', value: requireUuid(classId, 'Lớp không hợp lệ') }], single: true })) {
    throw new ApiError(400, 'Lớp đã chọn không còn tồn tại');
  }
  return classId;
}

export const { loadStudents, listStudents, saveStudent, deleteStudent } = makeStudents({
  route, course: 'TOEIC', program: 'toeic', domain: 'toeic.minihippo.local', results: 'toeic_results', groupColumn: 'assigned_class_id', readGroup: readClass
});
