// Chạy: node --test server/api/toeic/_parse.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../../js/toeic_parse.js';

const { parseQuestions, parseKey, applyKey, parseWords, parseStudents } = globalThis.ToeicParse;

test('câu trắc nghiệm mỗi phương án 1 dòng, khoảng trắng lộn xộn như file Word mẫu', () => {
  const { type, questions, missing, skipped } = parseQuestions(`Buổi 3

1. I would like __________ by your office.
(A)  drop
(B)  to drop
(C) dropping
(D)  will drop
 8. Would you like __________ with me?
(A) to go shopping
(B) to shopping
Buổi 17: Nghe Audio`);
  assert.equal(type, 'choice');
  assert.deepEqual(questions.map((q) => q.options), [['drop', 'to drop', 'dropping', 'will drop'], ['to go shopping', 'to shopping']]);
  assert.equal(questions[1].prompt, 'Would you like __________ with me?');
  assert.deepEqual(missing, [1, 2]);
  assert.deepEqual(skipped, ['Buổi 3', 'Buổi 17: Nghe Audio']);
});

test('phương án cùng 1 dòng, dấu * ở đáp án đúng, lời giải', () => {
  const { questions } = parseQuestions('Câu 1: He ___ a job.\nA. may\tB. may get*\tC. mays\nGiải thích: may + V\n2) She ___ (A) go *(B) goes (C) gone');
  assert.deepEqual(questions[0], { prompt: 'He ___ a job.', options: ['may', 'may get', 'mays'], answer: 1, explain: 'may + V' });
  assert.deepEqual([questions[1].prompt, questions[1].options, questions[1].answer], ['She ___', ['go', 'goes', 'gone'], 1]);
});

test('bảng đáp án ở cuối và dòng đáp án riêng từng câu', () => {
  const text = '1. a ___\n(A) x\n(B) y\n2. b ___\n(A) x\n(B) y\n';
  assert.deepEqual(parseQuestions(`${text}Đáp án\n1B 2A`).questions.map((q) => q.answer), [1, 0]);
  assert.deepEqual(parseQuestions(`${text}Answer key: 1. B, 2. A`).questions.map((q) => q.answer), [1, 0]);
  assert.deepEqual(parseQuestions('1. a ___\n(A) x\n(B) y\nĐáp án: B\n2. b\n(A) x\n(B) y\nĐáp án: (A)').questions.map((q) => q.answer), [1, 0]);
});

test('điền từ: không có phương án, đáp án theo dòng', () => {
  const { type, questions, missing } = parseQuestions('1. ______ you buy a parking pass?\n2. ______ is it?\nĐáp án:\n1. Did\n2. What time / When');
  assert.equal(type, 'fill');
  assert.deepEqual(questions.map((q) => q.answer), ['Did', 'What time / When']);
  assert.deepEqual(missing, []);
});

test('số trong câu không bị hiểu là câu mới', () => {
  const { questions } = parseQuestions('1. The shop opens at\n9.30 a.m. ___\n(A) x\n(B) y');
  assert.equal(questions.length, 1);
  assert.equal(questions[0].prompt, 'The shop opens at\n9.30 a.m. ___');
});

test('dán đáp án sau', () => {
  assert.deepEqual(parseKey('1B 2C 3d'), { 1: 'B', 2: 'C', 3: 'D' });
  assert.deepEqual(parseKey('1. B\n2. C'), { 1: 'B', 2: 'C' });
  assert.deepEqual(parseKey('1. Did\n2. A lot of'), { 1: 'Did', 2: 'A lot of' });
  const questions = [{ options: ['x', 'y'], answer: null }, { options: ['x', 'y'], answer: null }, { options: ['x'], answer: null }];
  assert.deepEqual(applyKey(questions, parseKey('1B 2D'), 'choice'), [2, 3]);
  assert.equal(questions[0].answer, 1);
});

test('từ vựng từ Excel và gõ tay', () => {
  const { words, skipped } = parseWords(`STT\tTừ vựng\tPhiên âm\tNghĩa
Từ\tPhiên âm\tNghĩa
1\tinvoice\t/ˈɪnvɔɪs/\thoá đơn\tPlease send the invoice.
deadline\t(n)\t/ˈdedlaɪn/\thạn chót
purchase (v)\tmua
2. refund /ˈriːfʌnd/: hoàn tiền
well-known - nổi tiếng
chỉ có từ`);
  assert.deepEqual(words, [
    { word: 'invoice', ipa: '/ˈɪnvɔɪs/', meaning: 'hoá đơn', example: 'Please send the invoice.' },
    { word: 'deadline', ipa: '/ˈdedlaɪn/', meaning: '(n) hạn chót', example: '' },
    { word: 'purchase', ipa: '', meaning: '(v) mua', example: '' },
    { word: 'refund', ipa: '/ˈriːfʌnd/', meaning: 'hoàn tiền', example: '' },
    { word: 'well-known', ipa: '', meaning: 'nổi tiếng', example: '' }
  ]);
  assert.deepEqual(skipped, ['chỉ có từ']);
});

test('danh sách học viên', () => {
  const { students, skipped } = parseStudents('Mã HV\tHọ tên\tSĐT\nTO001\tNguyễn An\t0901 234 567\ta@b.vn\nTO002, Trần Bình\nthiếu mã');
  assert.deepEqual(students, [
    { accountCode: 'TO001', fullName: 'Nguyễn An', phone: '0901234567', email: 'a@b.vn' },
    { accountCode: 'TO002', fullName: 'Trần Bình', phone: '', email: '' }
  ]);
  assert.deepEqual(skipped, ['thiếu mã']);
});

test('Word tự đổi (C) thành ©: vẫn nhận đủ phương án', () => {
  const { questions } = parseQuestions('1. I would like __________ by.\n(A) drop\n(B) to drop\n© dropping\n(D) will drop\n2. (A) (B) © (D)\nĐáp án: 1© 2B');
  assert.deepEqual(questions.map((q) => q.options.length), [4, 4]);
  assert.equal(questions[0].options[2], 'dropping');
  assert.deepEqual(questions.map((q) => q.answer), [2, 1]);
  assert.deepEqual(parseKey('1. (B)\n2. ©'), { 1: 'B', 2: 'C' });
});

test('bảng từ vựng trong Word còn dòng trống: bỏ qua, không báo lỗi', () => {
  const { words, skipped } = parseWords('STT\tTừ vựng\tLoại từ\tPhiên âm\tNghĩa tiếng Việt\tCâu ví dụ\n1\tinvoice\tn\t/ˈɪnvɔɪs/\thoá đơn\t\n2\t\t\t\t\t\n3\t\t\t\t\t');
  assert.deepEqual(words.map((item) => [item.word, item.meaning]), [['invoice', '(n) hoá đơn']]);
  assert.deepEqual(skipped, []);
});
