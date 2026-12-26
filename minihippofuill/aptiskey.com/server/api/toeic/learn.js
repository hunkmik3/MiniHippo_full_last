// API cho học viên: trang đầu, làm bài, nộp bài, xem lại, từ vựng, điểm game.
// Admin gọi được để xem thử theo ?content=<id>; bài admin làm thử không lưu.
import { insertInto, selectAll, selectFrom } from '../_utils/supabase.js';
import { ApiError, isDuplicate, isUuid, requireUuid, route } from './_shared.js';
import { GAMES, gradeExercise, publicExercise, reviewExercise } from './_content.js';
import { loadAssignments } from './assignments.js';
import { CONTENT_SUMMARY, loadContent } from './contents.js';

const RESULT_SUMMARY = 'id,content_id,kind,correct,total,is_late,duration_seconds,submitted_at';
const RESULT_ORDER = [{ column: 'submitted_at', asc: true }, { column: 'id', asc: true }];

export const home = route('GET', 'learner', async ({ user, isAdmin }) => {
  if (isAdmin) {
    const contents = await selectFrom('toeic_contents', {
      columns: CONTENT_SUMMARY, filters: [{ column: 'status', value: 'published' }], order: [{ column: 'session_number' }, { column: 'created_at' }]
    });
    return { preview: true, class: null, results: [], assignments: contents.map((content) => ({ id: null, content_id: content.id, content })) };
  }
  if (!isUuid(user.assignedClassId)) return { class: null, assignments: [], results: [] };
  const [klass, assignments, results] = await Promise.all([
    selectFrom('toeic_classes', { columns: 'id,title,teacher_name', filters: [{ column: 'id', value: user.assignedClassId }], single: true }),
    loadAssignments(user.assignedClassId, { publishedOnly: true }),
    selectAll('toeic_results', { columns: RESULT_SUMMARY, filters: [{ column: 'user_id', value: user.id }], order: RESULT_ORDER })
  ]);
  return { class: klass || null, assignments, results };
});

// Nội dung học viên được phép mở: đã giao cho lớp của mình, đã đăng, đã tới giờ mở.
async function openContent(source, { user, isAdmin }, kind) {
  let assignment = null;
  let content;
  if (isAdmin && source.content) {
    content = await loadContent(requireUuid(source.content, 'Nội dung không hợp lệ'));
  } else {
    assignment = await selectFrom('toeic_assignments', {
      filters: [{ column: 'id', value: requireUuid(source.assignment, 'Link bài không đúng') }], single: true
    });
    if (!assignment || (!isAdmin && assignment.class_id !== user.assignedClassId)) {
      throw new ApiError(404, 'Không tìm thấy bài này trong lớp của bạn.');
    }
    content = await loadContent(assignment.content_id);
    if (!isAdmin && content.status !== 'published') throw new ApiError(404, 'Giáo viên đang chỉnh sửa bài này, bạn quay lại sau nhé.');
    if (!isAdmin && assignment.opens_at && Date.parse(assignment.opens_at) > Date.now()) {
      throw new ApiError(403, `Bài này mở lúc ${new Date(assignment.opens_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}.`);
    }
  }
  if (content.kind !== kind) throw new ApiError(404, 'Link bài không đúng');
  return { assignment, content };
}

function describe({ assignment, content }) {
  return {
    assignment_id: assignment?.id || null,
    content_id: content.id,
    title: content.title,
    session_number: content.session_number,
    item_count: content.item_count,
    due_at: assignment?.due_at || null,
    is_extra: Boolean(assignment?.is_extra)
  };
}

function myResults(user, contentId, extra = []) {
  return selectFrom('toeic_results', {
    columns: RESULT_SUMMARY, filters: [{ column: 'user_id', value: user.id }, { column: 'content_id', value: contentId }, ...extra], order: RESULT_ORDER
  });
}

export const openExercise = route('GET', 'learner', async (ctx) => {
  const opened = await openContent(ctx.query, ctx, 'exercise');
  return {
    ...describe(opened),
    preview: ctx.isAdmin,
    exercise: publicExercise(opened.content.data),
    attempts: await myResults(ctx.user, opened.content.id, [{ column: 'kind', value: 'exercise' }])
  };
});

const clampSeconds = (value) => Math.min(24 * 3600, Math.max(0, Math.round(Number(value) || 0)));
const submissionId = (value) => (/^[\w-]{8,80}$/.test(String(value || '')) ? String(value) : null);

// Ghi kết quả; mạng chập chờn làm trình duyệt gửi 2 lần thì trả lại đúng bài đã lưu.
async function saveResult(row) {
  try {
    return (await insertInto('toeic_results', [row]))[0];
  } catch (error) {
    if (!isDuplicate(error) || !row.client_submission_id) throw error;
    return selectFrom('toeic_results', {
      filters: [{ column: 'user_id', value: row.user_id }, { column: 'client_submission_id', value: row.client_submission_id }], single: true
    });
  }
}

function resultRow({ assignment, content }, user, body) {
  const now = new Date();
  return {
    user_id: user.id,
    class_id: assignment?.class_id || null,
    content_id: content.id,
    content_title: content.title,
    is_extra: Boolean(assignment?.is_extra),
    is_late: Boolean(!assignment?.is_extra && assignment?.due_at && Date.parse(assignment.due_at) < now.getTime()),
    duration_seconds: clampSeconds(body.durationSeconds),
    client_submission_id: submissionId(body.clientSubmissionId),
    submitted_at: now.toISOString()
  };
}

const publicResult = ({ id, correct, total, is_late, duration_seconds, submitted_at }) => (
  { id, correct, total, is_late, duration_seconds, submitted_at }
);

export const submitExercise = route('POST', 'learner', async (ctx) => {
  const opened = await openContent(ctx.body, ctx, 'exercise');
  const graded = gradeExercise(opened.content.data, ctx.body.answers);
  const row = { ...resultRow(opened, ctx.user, ctx.body), kind: 'exercise', ...graded };
  const saved = ctx.isAdmin ? { ...row, id: null } : await saveResult(row);
  return { result: publicResult(saved), review: reviewExercise(opened.content.data, saved.answers) };
});

export const reviewResult = route('GET', 'learner', async ({ user, isAdmin, query }) => {
  const result = await selectFrom('toeic_results', { filters: [{ column: 'id', value: requireUuid(query.result, 'Bài nộp không hợp lệ') }], single: true });
  if (!result || result.kind !== 'exercise' || (!isAdmin && result.user_id !== user.id)) throw new ApiError(404, 'Không tìm thấy bài nộp này.');
  if (!result.content_id) throw new ApiError(404, 'Bài tập này đã bị xoá nên không xem lại được.');
  const [content, student] = await Promise.all([
    loadContent(result.content_id),
    isAdmin ? selectFrom('users', { columns: 'full_name,account_code', filters: [{ column: 'id', value: result.user_id }], single: true }) : null
  ]);
  return { student: student ? student.full_name || student.account_code : null, title: content.title, session_number: content.session_number, result: publicResult(result), review: reviewExercise(content.data, result.answers) };
});

export const openVocab = route('GET', 'learner', async (ctx) => {
  const opened = await openContent(ctx.query, ctx, 'vocab');
  const results = await myResults(ctx.user, opened.content.id);
  return { ...describe(opened), preview: ctx.isAdmin, words: opened.content.data.words || [], results: results.filter((row) => GAMES.includes(row.kind)) };
});

export const saveGame = route('POST', 'learner', async (ctx) => {
  if (!GAMES.includes(ctx.body.game)) throw new ApiError(400, 'Game không hợp lệ');
  const opened = await openContent(ctx.body, ctx, 'vocab');
  const total = Math.round(Number(ctx.body.total));
  const correct = Math.round(Number(ctx.body.correct));
  if (!(total > 0 && total <= opened.content.item_count && correct >= 0 && correct <= total)) throw new ApiError(400, 'Điểm game không hợp lệ');
  const row = { ...resultRow(opened, ctx.user, ctx.body), is_late: false, kind: ctx.body.game, correct, total };
  return { result: publicResult(ctx.isAdmin ? { ...row, id: null } : await saveResult(row)) };
});
