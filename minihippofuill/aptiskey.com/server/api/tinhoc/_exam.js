// Câu hỏi, đề thi và chấm điểm của module Tin học (thuần, không đụng database) — test: _exam.test.js.
//
// Câu hỏi trong database (bảng tinhoc_questions): options [{ text, image }], answers = vị trí phương án đúng
// tính từ 0. Học viên luôn thấy phương án đã xáo trộn: nhiều bộ đề gốc để đáp án đúng ở A hết.
// Đề của 1 lượt thi (cột paper): [[id câu, thứ tự phương án, đáp án đúng, đã chọn], ...], vd [812, "2013", "1", "1"];
// cả 3 chuỗi đều ghi vị trí gốc. Trang web chỉ biết vị trí đang hiển thị, đổi qua lại ở file này.
import { createHash } from 'node:crypto';
import '../../../js/tinhoc_docx.js';

const MAX_OPTIONS = 6;

// ---------- Soạn câu hỏi ----------
const clean = (value, max) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const cleanImage = (value) => (/^https?:\/\/\S+$/.test(String(value || '')) ? String(value).slice(0, 500) : '');

// Dữ liệu gửi lên → dòng lưu vào database. problem khác null = còn thiếu, chưa cho học viên thấy.
export function toRow(input) {
  const kind = input.kind === 'essay' ? 'essay' : 'choice';
  const row = {
    kind,
    chapter: clean(input.chapter, 200) || 'Chưa xếp chương',
    prompt: clean(input.prompt, 5000),
    image: cleanImage(input.image),
    options: kind === 'choice' ? (input.options || []).slice(0, MAX_OPTIONS).map((option) => ({ text: clean(option?.text, 2000), image: cleanImage(option?.image) })) : [],
    explain: clean(input.explain, 5000)
  };
  row.answers = [...new Set((input.answers || []).map(Number))].filter((index) => kind === 'choice' && row.options[index]).sort();
  row.fingerprint = createHash('md5').update(globalThis.TinhocDocx.fingerprint(row)).digest('hex');

  if (!row.prompt && !row.image) row.problem = 'Chưa có nội dung câu hỏi';
  else if (kind === 'essay') row.problem = row.explain || row.image ? null : 'Chưa có nội dung trả lời';
  else if (row.options.length < 2) row.problem = 'Cần ít nhất 2 phương án';
  else if (row.options.some((option) => !option.text && !option.image)) row.problem = 'Có phương án bị trống';
  else row.problem = row.answers.length ? null : 'Chưa chọn đáp án đúng';
  return row;
}

// ---------- Xáo trộn phương án ----------
// Phương án nhắc tới chữ cái ("A và B đều đúng") → xáo trộn là sai nghĩa, giữ nguyên thứ tự.
const NAMES_LETTER = /(?<![\p{L}\d+\-])[A-F]\s*(?:,|và|hoặc|&)\s*[A-F](?![\p{L}\d])|^(?:[Cc]ả|[Cc]hỉ|[Cc]hỉ có|[Cc]âu|[Ýý]|[Đđ]áp án|[Pp]hương án)\s+[A-F](?![\p{L}\d+])/u;
const CITES_LETTER = /(?:[Cc]âu|[Đđ]áp án|[Pp]hương án)\s+[A-F](?![\p{L}\d+])/u;
// "Tất cả đều đúng", "Cả 3 ý trên", "Không có câu nào đúng" → luôn nằm cuối.
const SUMS_UP = /^(tất cả|tất các|cả\s+(\d|hai|ba|bốn|các)|các\s+(câu|ý|đáp án|phương án|lựa chọn|cách)|không\s+(có\s+)?(câu|ý|đáp án|phương án|lựa chọn|phát biểu|cái))\s.*(trên đều|đúng|sai|trên|nào)[\s.!]*$/iu;

// Số ngẫu nhiên 0..1 lặp lại được theo seed: phần Học tập mở lại vẫn thấy đúng thứ tự cũ.
export function seeded(seed) {
  let state = Number(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// → chuỗi vị trí gốc theo thứ tự hiển thị, vd "2013"
export function optionOrder(question, random = Math.random) {
  const all = question.options.map((_, index) => index);
  if (question.options.some((option) => NAMES_LETTER.test(option.text)) || CITES_LETTER.test(question.explain || '')) return all.join('');
  const last = all.filter((index) => question.options[index].text.length < 80 && SUMS_UP.test(question.options[index].text));
  const free = all.filter((index) => !last.includes(index));
  for (let i = free.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [free[i], free[j]] = [free[j], free[i]];
  }
  return [...free, ...last].join('');
}

// ---------- Dạng gửi cho học viên ----------
const shown = (positions, order) => [...positions].map((index) => order.indexOf(index)).filter((index) => index >= 0).sort();

function publicQuestion(question, order) {
  return {
    id: question.id,
    prompt: question.prompt,
    image: question.image,
    many: question.answers.length > 1,
    options: [...order].map((index) => question.options[index]).filter(Boolean)
  };
}

// Phần Học tập: kèm sẵn đáp án + giải thích để báo đúng/sai ngay khi bấm.
export function studyQuestion(question) {
  if (question.kind === 'essay') return { id: question.id, kind: 'essay', prompt: question.prompt, image: question.image, explain: question.explain };
  const order = optionOrder(question, seeded(question.id));
  return { ...publicQuestion(question, order), kind: 'choice', answers: shown(question.answers.join(''), order), explain: question.explain };
}

// ---------- Thi ----------
export const buildPaper = (questions, random) => questions.map((question) => [question.id, optionOrder(question, random), question.answers.join(''), '']);

// Đề đang làm: không có đáp án đúng và giải thích.
export function examQuestions(paper, questions) {
  const byId = new Map(questions.map((question) => [question.id, question]));
  return paper.map(([id, order, key]) => {
    const question = byId.get(id);
    return question ? { ...publicQuestion(question, order), many: key.length > 1 } : { id, prompt: '(Câu này vừa được giáo viên gỡ khỏi bộ đề)', image: '', many: false, options: [] };
  });
}

// answers: mỗi câu 1 mảng vị trí đang hiển thị mà học viên chọn, xếp theo thứ tự câu trong đề.
export function gradePaper(paper, answers) {
  const graded = paper.map(([id, order, key], at) => {
    const picked = Array.isArray(answers?.[at]) ? answers[at] : [];
    return [id, order, key, [...new Set(picked.map((position) => order[position]).filter(Boolean))].sort().join('')];
  });
  const correct = graded.filter(([, , key, chosen]) => chosen === key).length;
  return { paper: graded, total: paper.length, correct, score: paper.length ? Math.round((correct / paper.length) * 1000) / 100 : 0 };
}

export function reviewQuestions(paper, questions) {
  const byId = new Map(questions.map((question) => [question.id, question]));
  return examQuestions(paper, questions).map((question, at) => {
    const [id, order, key, chosen] = paper[at];
    return { ...question, answers: shown(key, order), chosen: shown(chosen, order), right: key === chosen, explain: byId.get(id)?.explain || '' };
  });
}
