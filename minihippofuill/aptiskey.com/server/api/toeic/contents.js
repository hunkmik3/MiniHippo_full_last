// Kho bài tập + bộ từ vựng (admin).
import { deleteFrom, insertInto, selectAll, selectFrom, updateTable, upsertInto } from '../_utils/supabase.js';
import { ApiError, requireUuid, route } from './_shared.js';
import { exerciseQuestions, gradeExercise, normalizeExercise, normalizeVocab, publishProblems } from './_content.js';

export const CONTENT_SUMMARY = 'id,kind,title,session_number,status,item_count,created_at,updated_at';

export async function loadContent(id) {
  const content = await selectFrom('toeic_contents', { filters: [{ column: 'id', value: id }], single: true });
  if (!content) throw new ApiError(404, 'Nội dung này không còn tồn tại');
  return content;
}

export const listContents = route('GET', 'admin', async () => ({
  contents: await selectAll('toeic_contents', {
    columns: CONTENT_SUMMARY,
    order: [{ column: 'session_number', asc: true }, { column: 'created_at', asc: true }, { column: 'id', asc: true }]
  })
}));

export const getContent = route('GET', 'admin', async ({ query }) => (
  { content: await loadContent(requireUuid(query.id, 'Nội dung không hợp lệ')) }
));

// Giáo viên sửa đáp án/câu hỏi sau khi học viên đã nộp → chấm lại các bài đã nộp theo bản mới.
async function regrade(content) {
  const results = await selectAll('toeic_results', {
    filters: [{ column: 'content_id', value: content.id }, { column: 'kind', value: 'exercise' }],
    order: { column: 'id' }
  });
  const changed = results.map((row) => ({ row, graded: gradeExercise(content.data, row.answers) }))
    .filter(({ row, graded }) => row.correct !== graded.correct || row.total !== graded.total)
    .map(({ row, graded }) => ({ ...row, correct: graded.correct, total: graded.total }));
  if (changed.length) await upsertInto('toeic_results', changed);
  return changed.length;
}

export const saveContent = route('POST', 'admin', async ({ body, user }) => {
  const current = body.id ? await loadContent(requireUuid(body.id, 'Nội dung không hợp lệ')) : null;
  const kind = current ? current.kind : body.kind === 'vocab' ? 'vocab' : 'exercise';
  const title = String(body.title || '').trim().slice(0, 200);
  if (!title) throw new ApiError(400, kind === 'vocab' ? 'Nhập tên bộ từ' : 'Nhập tên bài tập');
  const session = Number(body.sessionNumber);
  const data = kind === 'vocab' ? normalizeVocab(body.data) : normalizeExercise(body.data);
  const status = body.status === 'published' ? 'published' : 'draft';
  if (status === 'published') {
    const problems = publishProblems(kind, data);
    if (problems.length) throw new ApiError(400, `Chưa đăng được: ${problems.join('; ')}.`);
  }
  const payload = {
    title,
    session_number: Number.isInteger(session) && session > 0 && session <= 200 ? session : null,
    status,
    item_count: kind === 'vocab' ? data.words.length : exerciseQuestions(data).length,
    data
  };
  const rows = current
    ? await updateTable('toeic_contents', [{ column: 'id', value: current.id }], payload)
    : await insertInto('toeic_contents', [{ ...payload, kind, created_by: user.id }]);
  const regraded = current && kind === 'exercise' ? await regrade(rows[0]) : 0;
  return { content: rows[0], regraded };
});

export const deleteContent = route('POST', 'admin', async ({ body }) => {
  await deleteFrom('toeic_contents', [{ column: 'id', value: requireUuid(body.id, 'Nội dung không hợp lệ') }]);
  return { success: true };
});
