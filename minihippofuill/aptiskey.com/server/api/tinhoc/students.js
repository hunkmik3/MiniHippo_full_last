// Học viên Tin học: users.band = trường duy nhất được học, để trống = tự chọn và đổi trường thoải mái.
import { makeStudents } from '../toeic/_students.js';
import { COURSE, route } from './_shared.js';

export const { listStudents, saveStudent, deleteStudent } = makeStudents({
  route, course: COURSE, program: 'tinhoc', domain: 'tinhoc.minihippo.local', results: 'tinhoc_attempts', groupColumn: 'band',
  readGroup: ({ school }) => String(school || '').trim().slice(0, 60) || null
});
