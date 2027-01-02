// API cho học viên Tin học: chọn trường, học theo chương, thi thử, xếp hạng, lịch sử.
// Admin gọi được để xem thử (thấy cả bộ đề nháp); bài thi của admin không tính xếp hạng.
import { callFunction, deleteFrom, insertInto, selectFrom, updateTable } from '../_utils/supabase.js';
import { ApiError, inList, requireUuid } from '../toeic/_shared.js';
import { buildPaper, examQuestions, gradePaper, reviewQuestions, studyQuestion } from './_exam.js';
import { SCHOOLS, canOpen, openBank, route } from './_shared.js';

const PAGE_SIZE = 20;
const GRACE_MS = 2 * 60 * 1000; // mạng chậm lúc hết giờ: nộp muộn trong 2 phút vẫn tính đúng giờ
const ATTEMPT_SUMMARY = 'id,bank_id,total,correct,score,started_at,expires_at,submitted_at,duration_seconds,is_overtime';
const byId = (id) => [{ column: 'id', value: id }];

export const home = route('GET', 'learner', async (ctx) => {
  const banks = (await selectFrom('tinhoc_banks', {
    columns: 'id,school,title,status,chapters,exam_questions,exam_minutes', order: [{ column: 'position' }, { column: 'created_at' }]
  })).filter((bank) => canOpen(bank, ctx));
  const school = ctx.isAdmin ? '' : ctx.user.band || '';
  return { schools: school ? [school] : [...new Set([...SCHOOLS, ...banks.map((bank) => bank.school)])], banks };
});

export const chapter = route('GET', 'learner', async (ctx) => {
  const bank = await openBank(ctx.query.bank, ctx);
  const page = Math.max(1, Math.floor(Number(ctx.query.page)) || 1);
  const questions = await selectFrom('tinhoc_questions', {
    columns: 'id,kind,prompt,image,options,answers,explain',
    filters: [{ column: 'bank_id', value: bank.id }, { column: 'chapter', value: String(ctx.query.chapter || '') }, { column: 'problem', operator: 'is', value: 'null' }],
    order: [{ column: 'position' }, { column: 'id' }], limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE
  });
  return { page, pageSize: PAGE_SIZE, questions: questions.map(studyQuestion) };
});

// ---------- Thi ----------
const loadQuestions = (paper) => (paper.length ? selectFrom('tinhoc_questions', {
  columns: 'id,prompt,image,options,answers,explain', filters: [{ column: 'id', ...inList(paper.map(([id]) => id)) }]
}) : []);

function openAttempt(attempt, bank, questions) {
  return {
    attempt: { id: attempt.id, started_at: attempt.started_at, expires_at: attempt.expires_at }, now: new Date().toISOString(),
    bank: { id: bank.id, school: bank.school, title: bank.title }, questions: examQuestions(attempt.paper, questions)
  };
}

// Còn bài đang làm dở thì mở lại bài đó; restart = bỏ bài cũ, bốc đề mới.
export const start = route('POST', 'learner', async (ctx) => {
  const bank = await openBank(ctx.body.bank, ctx);
  const mine = [{ column: 'user_id', value: ctx.user.id }, { column: 'bank_id', value: bank.id }, { column: 'submitted_at', operator: 'is', value: 'null' }];
  const [unfinished] = await selectFrom('tinhoc_attempts', { filters: mine, order: { column: 'started_at', asc: false }, limit: 1 });
  if (unfinished && !ctx.body.restart && Date.parse(unfinished.expires_at) > Date.now()) {
    return openAttempt(unfinished, bank, await loadQuestions(unfinished.paper));
  }
  const questions = await callFunction('tinhoc_draw', { p_bank: bank.id });
  if (!questions.length) throw new ApiError(409, 'Bộ đề này chưa có câu hỏi nào để thi.');
  if (unfinished) await deleteFrom('tinhoc_attempts', mine);
  const now = Date.now();
  const [attempt] = await insertInto('tinhoc_attempts', [{
    user_id: ctx.user.id, bank_id: bank.id, paper: buildPaper(questions), total: questions.length,
    started_at: new Date(now).toISOString(), expires_at: new Date(now + bank.exam_minutes * 60000).toISOString()
  }]);
  return openAttempt(attempt, bank, questions);
});

async function loadAttempt(id, { user, isAdmin }) {
  const attempt = await selectFrom('tinhoc_attempts', { filters: byId(requireUuid(id, 'Bài thi không hợp lệ')), single: true });
  if (!attempt || (!isAdmin && attempt.user_id !== user.id)) throw new ApiError(404, 'Không tìm thấy bài thi này.');
  return attempt;
}

const summary = ({ paper, user_id, ...rest }) => ({ ...rest, score: Number(rest.score) });

async function review(attempt) {
  const [questions, bank] = await Promise.all([
    loadQuestions(attempt.paper), selectFrom('tinhoc_banks', { columns: 'id,school,title', filters: byId(attempt.bank_id), single: true })
  ]);
  return { attempt: summary(attempt), bank, questions: reviewQuestions(attempt.paper, questions) };
}

export const submit = route('POST', 'learner', async (ctx) => {
  const attempt = await loadAttempt(ctx.body.attempt, ctx);
  if (attempt.user_id !== ctx.user.id) throw new ApiError(403, 'Đây không phải bài thi của bạn.');
  if (attempt.submitted_at) return review(attempt); // mạng chập chờn gửi 2 lần → trả lại kết quả đã chấm
  const now = Date.now();
  const limit = Date.parse(attempt.expires_at);
  const [saved] = await updateTable('tinhoc_attempts', [...byId(attempt.id), { column: 'submitted_at', operator: 'is', value: 'null' }], {
    ...gradePaper(attempt.paper, ctx.body.answers),
    submitted_at: new Date(now).toISOString(),
    duration_seconds: Math.round((Math.min(now, limit) - Date.parse(attempt.started_at)) / 1000),
    is_overtime: now > limit + GRACE_MS
  });
  return review(saved || await loadAttempt(attempt.id, ctx));
});

export const reviewAttempt = route('GET', 'learner', async (ctx) => {
  const attempt = await loadAttempt(ctx.query.attempt, ctx);
  if (!attempt.submitted_at) throw new ApiError(409, 'Bài thi này chưa nộp.');
  const student = attempt.user_id === ctx.user.id ? null
    : await selectFrom('users', { columns: 'full_name,account_code', filters: byId(attempt.user_id), single: true });
  return { ...await review(attempt), student: student ? student.full_name || student.account_code : null };
});

// Lượt thi mới nhất trước; lượt chưa nộp (submitted_at null) là bài đang làm dở.
export const history = route('GET', 'learner', async (ctx) => {
  const user = ctx.isAdmin && ctx.query.user ? requireUuid(ctx.query.user, 'Học viên không hợp lệ') : ctx.user.id;
  const attempts = await selectFrom('tinhoc_attempts', {
    columns: ATTEMPT_SUMMARY, order: { column: 'started_at', asc: false }, limit: 200,
    filters: [{ column: 'user_id', value: user }, { column: 'bank_id', value: requireUuid(ctx.query.bank, 'Bộ đề không hợp lệ') }]
  });
  return { now: new Date().toISOString(), attempts: attempts.map(summary) };
});

// ---------- Xếp hạng ----------
// Mốc đầu tuần (thứ 2) / đầu tháng theo giờ Việt Nam (UTC+7, không đổi giờ mùa hè).
export function since(range, now = Date.now()) {
  const local = new Date(now + 7 * 3600000);
  const day = range === 'month' ? 1 : local.getUTCDate() - ((local.getUTCDay() + 6) % 7);
  return range === 'all' ? null : new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), day) - 7 * 3600000).toISOString();
}

export const ranking = route('GET', 'learner', async (ctx) => {
  const bank = await openBank(ctx.query.bank, ctx);
  const range = ['week', 'month'].includes(ctx.query.range) ? ctx.query.range : 'all';
  const rows = await callFunction('tinhoc_ranking', { p_bank: bank.id, p_since: since(range), p_limit: ctx.isAdmin ? 1000 : 50, p_user: ctx.user.id });
  return {
    people: rows[0]?.people || 0,
    rows: rows.map(({ user_id, account_code, people, ...row }) => ({
      ...row, score: Number(row.score), full_name: row.full_name || 'Học viên', is_me: user_id === ctx.user.id, ...(ctx.isAdmin ? { user_id, account_code } : {})
    }))
  };
});
