// ===================================================================
// Nội dung TOEIC: chuẩn hoá khi lưu, bỏ đáp án khi gửi cho học viên, chấm điểm.
// Hàm thuần (không gọi mạng) — test: _content.test.js.
//
// Bài tập  data = { theory, sections: [Section] }
//   Section = { id, type: 'choice' | 'fill', title, passage, audio, image,
//               caseSensitive (chỉ 'fill'), questions: [Question] }
//   Question = { id, prompt, audio, image, explain,
//                options: ['drop', ...] + answer: 1        (choice, answer = vị trí từ 0)
//                answer: 'Did / Do'                        (fill, nhiều đáp án cách nhau bởi " / ") }
//   Phương án để trống chữ ('') = chỉ nghe rồi chọn A/B/C/D.
// Từ vựng  data = { words: [{ id, word, ipa, meaning, example, audio }] }
// ===================================================================

const MAX_SECTIONS = 30;
const MAX_QUESTIONS = 200;
const MAX_OPTIONS = 6;
const MAX_WORDS = 300;

export const GAMES = ['match', 'spell', 'listen'];

function text(value, max = 2000) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function mediaUrl(value) {
  const url = text(value, 1000);
  return /^(https?:\/\/|\/(?!\/))/i.test(url) ? url : '';
}

// Giữ id cũ (bài làm đã nộp trỏ theo id câu); thiếu hoặc trùng thì cấp id mới.
function uniqueId(value, used, prefix) {
  let id = /^[\w-]{1,40}$/.test(String(value || '')) ? String(value) : '';
  while (!id || used.has(id)) id = `${prefix}${Math.random().toString(36).slice(2, 10)}`;
  used.add(id);
  return id;
}

function normalizeQuestion(raw, type, usedIds) {
  const question = {
    id: uniqueId(raw?.id, usedIds, 'q'),
    prompt: text(raw?.prompt),
    audio: mediaUrl(raw?.audio),
    image: mediaUrl(raw?.image),
    explain: text(raw?.explain, 4000)
  };
  if (type === 'fill') {
    question.answer = text(raw?.answer, 300);
    return question;
  }
  question.options = (Array.isArray(raw?.options) ? raw.options : []).slice(0, MAX_OPTIONS).map((option) => text(option, 500));
  const answer = Number(raw?.answer);
  question.answer = raw?.answer !== null && raw?.answer !== '' && Number.isInteger(answer)
    && answer >= 0 && answer < question.options.length ? answer : null;
  return question;
}

export function normalizeExercise(raw) {
  const usedIds = new Set();
  const usedSectionIds = new Set();
  let count = 0;
  const sections = (Array.isArray(raw?.sections) ? raw.sections : []).slice(0, MAX_SECTIONS).map((section) => {
    const type = section?.type === 'fill' ? 'fill' : 'choice';
    const questions = (Array.isArray(section?.questions) ? section.questions : [])
      .slice(0, Math.max(0, MAX_QUESTIONS - count))
      .map((question) => normalizeQuestion(question, type, usedIds));
    count += questions.length;
    return {
      id: uniqueId(section?.id, usedSectionIds, 's'),
      type,
      title: text(section?.title, 300),
      passage: text(section?.passage, 10000),
      audio: mediaUrl(section?.audio),
      image: mediaUrl(section?.image),
      ...(type === 'fill' ? { caseSensitive: section?.caseSensitive !== false } : {}),
      questions
    };
  }).filter((section) => section.questions.length);
  return { theory: text(raw?.theory, 20000), sections };
}

export function normalizeVocab(raw) {
  const usedIds = new Set();
  const words = (Array.isArray(raw?.words) ? raw.words : [])
    .filter((item) => text(item?.word, 120))
    .slice(0, MAX_WORDS)
    .map((item) => ({
      id: uniqueId(item?.id, usedIds, 'w'),
      word: text(item.word, 120).replace(/\s+/g, ' '),
      ipa: text(item?.ipa, 120),
      meaning: text(item?.meaning, 300),
      example: text(item?.example, 500),
      audio: mediaUrl(item?.audio)
    }));
  return { words };
}

export function exerciseQuestions(data) {
  return (data?.sections || []).flatMap((section) => section.questions.map((question) => ({ section, question })));
}

// Lỗi khiến bài chưa đăng cho học viên được (thiếu đáp án, thiếu chữ...). Rỗng = đăng được.
export function publishProblems(kind, data) {
  if (kind === 'vocab') {
    if (!data.words.length) return ['Bộ từ chưa có từ nào'];
    return data.words.filter((item) => !item.meaning).slice(0, 5).map((item) => `Từ "${item.word}" chưa có nghĩa`);
  }
  const items = exerciseQuestions(data);
  if (!items.length) return ['Bài tập chưa có câu hỏi nào'];
  return items.flatMap(({ section, question }, index) => {
    const name = `Câu ${index + 1}`;
    const problems = [];
    if (section.type === 'fill' ? !acceptedAnswers(question).length : question.answer === null) {
      problems.push(`${name} chưa có đáp án đúng`);
    }
    if (section.type === 'choice' && question.options.length < 2) problems.push(`${name} cần ít nhất 2 phương án`);
    if (!question.prompt && !question.audio && !question.image && !section.audio && !section.image && !section.passage) {
      problems.push(`${name} chưa có nội dung (chữ, audio hoặc hình)`);
    }
    return problems;
  }).slice(0, 8);
}

// Bản gửi cho học viên lúc làm bài: KHÔNG có đáp án, lời giải.
export function publicExercise(data) {
  return {
    theory: data?.theory || '',
    sections: (data?.sections || []).map((section) => ({
      ...section,
      questions: section.questions.map(({ answer, explain, ...rest }) => rest)
    }))
  };
}

// ---------- Chấm ----------

function acceptedAnswers(question) {
  return String(question.answer ?? '').split(/\s+\/\s+/).map((item) => item.trim()).filter(Boolean);
}

// Bỏ khác biệt do bàn phím (nháy cong, khoảng trắng thừa), giữ nguyên chính tả và hoa/thường.
function cleanTyped(value) {
  return String(value ?? '').normalize('NFC').replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ').trim();
}

function isCorrect(section, question, value) {
  if (value === undefined || value === null || value === '') return false;
  if (section.type === 'choice') return question.answer !== null && Number(value) === question.answer;
  const fold = (item) => (section.caseSensitive === false ? cleanTyped(item).toLowerCase() : cleanTyped(item));
  return acceptedAnswers(question).some((item) => fold(item) === fold(value));
}

// answers = { [id câu]: vị trí phương án | chữ đã gõ }. Chỉ giữ câu có trong đề.
export function gradeExercise(data, answers) {
  const kept = {};
  let correct = 0;
  const items = exerciseQuestions(data);
  for (const { section, question } of items) {
    const raw = answers && Object.prototype.hasOwnProperty.call(answers, question.id) ? answers[question.id] : null;
    if (raw === null || raw === undefined || raw === '') continue;
    let value;
    if (section.type === 'choice') {
      value = Number(raw);
      if (!Number.isInteger(value) || value < 0 || value >= question.options.length) continue;
    } else {
      value = String(raw).slice(0, 300);
      if (!value.trim()) continue;
    }
    kept[question.id] = value;
    if (isCorrect(section, question, value)) correct += 1;
  }
  return { answers: kept, correct, total: items.length };
}

// Bản xem lại sau khi nộp: đủ đáp án đúng, lời giải và câu nào đúng/sai.
export function reviewExercise(data, answers = {}) {
  return {
    theory: data?.theory || '',
    sections: (data?.sections || []).map((section) => ({
      ...section,
      questions: section.questions.map((question) => {
        const value = Object.prototype.hasOwnProperty.call(answers || {}, question.id) ? answers[question.id] : null;
        return {
          ...question,
          answer: section.type === 'fill' ? acceptedAnswers(question).join(' / ') : question.answer,
          given: value,
          ok: isCorrect(section, question, value)
        };
      })
    }))
  };
}
