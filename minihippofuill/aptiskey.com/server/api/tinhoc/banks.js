// API cho giáo viên: bộ đề của từng trường và câu hỏi trong bộ đề.
import { callFunction, deleteFrom, insertInto, selectFrom, updateTable, upsertInto } from '../_utils/supabase.js';
import { ApiError, isDuplicate, requireUuid } from '../toeic/_shared.js';
import { toRow } from './_exam.js';
import { SCHOOLS, loadBank, route } from './_shared.js';

const PAGE_SIZE = 50;
const byId = (id) => [{ column: 'id', value: id }];
const text = (value, max) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);

export const listBanks = route('GET', 'admin', async () => ({
  schools: SCHOOLS, banks: await selectFrom('tinhoc_banks', { order: [{ column: 'school' }, { column: 'position' }, { column: 'created_at' }] })
}));

function wholeNumber(value, label, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max) throw new ApiError(400, `${label} phải là số từ 1 đến ${max}`);
  return number;
}

export const saveBank = route('POST', 'admin', async ({ user, body }) => {
  const bank = body.id ? await loadBank(body.id) : null;
  const row = { school: text(body.school, 60), title: text(body.title, 100), status: body.status === 'published' ? 'published' : 'draft' };
  if (!row.school || !row.title) throw new ApiError(400, 'Nhập tên trường và tên bộ đề');
  row.exam_minutes = wholeNumber(body.examMinutes, 'Số phút làm bài', 300);

  const ready = new Map((bank?.chapters || []).map((item) => [item.title, item.choice]));
  const total = [...ready.values()].reduce((sum, count) => sum + count, 0);
  // examChapters { "Tên chương": số câu } = lấy đúng số câu mỗi chương; không có = bốc ngẫu nhiên cả bộ.
  const picks = Object.entries(body.examChapters || {}).map(([title, count]) => [title, Math.floor(Number(count)) || 0]).filter(([, count]) => count > 0);
  const short = picks.find(([title, count]) => count > (ready.get(title) || 0));
  if (short) throw new ApiError(400, `Chương "${short[0]}" chỉ có ${ready.get(short[0]) || 0} câu dùng được`);
  row.exam_chapters = picks.length ? Object.fromEntries(picks) : null;
  row.exam_questions = wholeNumber(picks.length ? picks.reduce((sum, [, count]) => sum + count, 0) : body.examQuestions, 'Số câu mỗi đề', 200);
  if (row.status === 'published' && total < row.exam_questions) {
    throw new ApiError(400, `Bộ đề mới có ${total} câu trắc nghiệm dùng được, chưa đủ cho đề ${row.exam_questions} câu. Nhập thêm câu hỏi rồi mở cho học viên.`);
  }
  try {
    const rows = bank ? await updateTable('tinhoc_banks', byId(bank.id), row) : await insertInto('tinhoc_banks', [{ ...row, created_by: user.id }]);
    return { bank: rows[0] };
  } catch (error) {
    if (isDuplicate(error)) throw new ApiError(409, `Trường ${row.school} đã có bộ đề "${row.title}"`);
    throw error;
  }
});

export const deleteBank = route('POST', 'admin', async ({ body }) => {
  await deleteFrom('tinhoc_banks', byId((await loadBank(body.id)).id)); // câu hỏi + lượt thi xoá theo
  return { success: true };
});

// ---------- Câu hỏi ----------
// Mọi thay đổi câu hỏi đều đếm lại số câu từng chương trên bộ đề.
const refresh = async (bankId) => ({ chapters: await callFunction('tinhoc_refresh_bank', { p_bank: bankId }) });

export const listQuestions = route('GET', 'admin', async ({ query }) => {
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const search = text(query.search, 100).replace(/[*%\\]/g, ' ');
  const rows = await selectFrom('tinhoc_questions', {
    columns: 'id,chapter,position,kind,prompt,image,options,answers,explain,problem',
    filters: [
      { column: 'bank_id', value: requireUuid(query.bank, 'Bộ đề không hợp lệ') },
      ...(query.chapter ? [{ column: 'chapter', value: query.chapter }] : []),
      ...(query.problem ? [{ column: 'problem', operator: 'not.is', value: 'null' }] : []),
      ...(search ? [{ column: 'prompt', operator: 'ilike', value: `*${search}*` }] : [])
    ],
    order: [{ column: 'position' }, { column: 'id' }], limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE
  });
  return { page, hasMore: rows.length > PAGE_SIZE, questions: rows.slice(0, PAGE_SIZE) };
});

async function nextPosition(bankId) {
  const last = await selectFrom('tinhoc_questions', { columns: 'position', filters: [{ column: 'bank_id', value: bankId }], order: { column: 'position', asc: false }, single: true });
  return (last?.position ?? -1) + 1;
}

export const saveQuestion = route('POST', 'admin', async ({ body }) => {
  const bank = await loadBank(body.bank);
  const row = toRow(body);
  if (row.problem) throw new ApiError(400, row.problem);
  try {
    if (body.id) await updateTable('tinhoc_questions', [{ column: 'id', value: Number(body.id) }, { column: 'bank_id', value: bank.id }], row, { columns: 'id' });
    else await insertInto('tinhoc_questions', [{ ...row, bank_id: bank.id, position: await nextPosition(bank.id) }]);
  } catch (error) {
    if (isDuplicate(error)) throw new ApiError(409, 'Câu này đã có trong bộ đề.');
    throw error;
  }
  return refresh(bank.id);
});

export const deleteQuestion = route('POST', 'admin', async ({ body }) => {
  const bank = await loadBank(body.bank);
  await deleteFrom('tinhoc_questions', [{ column: 'id', value: Number(body.id) }, { column: 'bank_id', value: bank.id }]);
  return refresh(bank.id);
});

// Nhập từ file Word, mỗi lần tối đa 300 câu. Câu đã có trong bộ đề thì bỏ qua → nhập lại cùng file không bị trùng.
export const importQuestions = route('POST', 'admin', async ({ body }) => {
  const bank = await loadBank(body.bank);
  const list = Array.isArray(body.questions) ? body.questions : [];
  if (!list.length || list.length > 300) throw new ApiError(400, 'Mỗi lần nhập từ 1 đến 300 câu');
  const from = await nextPosition(bank.id);
  // Câu trình duyệt đã báo lỗi (vd 2 phương án cùng in đậm) vẫn nhập, nằm ở mục Cần sửa.
  const rows = list.map((item, index) => {
    const row = toRow(item);
    return { ...row, problem: text(item.problem, 300) || row.problem, bank_id: bank.id, position: from + index };
  });
  const unique = [...new Map(rows.map((row) => [row.fingerprint, row])).values()];
  const added = await upsertInto('tinhoc_questions', unique, { onConflict: 'bank_id,fingerprint', ignoreDuplicates: true, columns: 'id' });
  return { added: added.length, skipped: list.length - added.length, ...await refresh(bank.id) };
});

// Đổi tên chương (title mới trùng chương khác = gộp) hoặc xoá cả chương (title để trống).
export const saveChapter = route('POST', 'admin', async ({ body }) => {
  const bank = await loadBank(body.bank);
  const filters = [{ column: 'bank_id', value: bank.id }, { column: 'chapter', value: String(body.chapter || '') }];
  const title = text(body.title, 200);
  if (title) await updateTable('tinhoc_questions', filters, { chapter: title }, { columns: 'id' });
  else await deleteFrom('tinhoc_questions', filters);
  if (bank.exam_chapters?.[body.chapter]) {
    const { [body.chapter]: count, ...picks } = bank.exam_chapters;
    if (title) picks[title] = (picks[title] || 0) + count;
    const left = Object.values(picks).reduce((sum, value) => sum + value, 0);
    await updateTable('tinhoc_banks', byId(bank.id), { exam_chapters: left ? picks : null, exam_questions: left || bank.exam_questions }, { columns: 'id' });
  }
  return refresh(bank.id);
});
