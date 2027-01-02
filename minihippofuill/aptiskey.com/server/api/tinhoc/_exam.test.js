import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPaper, examQuestions, gradePaper, optionOrder, reviewQuestions, seeded, studyQuestion, toRow } from './_exam.js';
import { since } from './learn.js';

const options = (...texts) => texts.map((text) => ({ text, image: '' }));
const question = (id, texts, answers, extra = {}) => ({ id, kind: 'choice', prompt: `Câu ${id}`, image: '', options: options(...texts), answers, explain: '', ...extra });
const texts = ['RAM', 'ROM', 'CPU', 'SSD'];

test('xáo trộn phương án: đáp án A được rải đều 4 vị trí', () => {
  const places = [0, 0, 0, 0];
  for (let id = 1; id <= 400; id += 1) places[optionOrder(question(id, texts, [0]), seeded(id)).indexOf('0')] += 1;
  assert(places.every((count) => count > 70 && count < 130), places.join());
});

test('"Tất cả đều đúng" luôn nằm cuối, "A và B đều đúng" thì giữ nguyên thứ tự', () => {
  for (let id = 1; id <= 40; id += 1) {
    for (const last of ['Tất cả đều đúng', 'Cả 3 ý trên', 'Không có câu nào đúng', 'Các câu trên đều sai.', 'Cả hai lựa chọn đều sai']) {
      assert.equal(optionOrder(question(id, ['RAM', last, 'ROM', 'CPU'], [1]), seeded(id)).at(-1), '1', last);
    }
    for (const fixed of ['A và B đều đúng', 'Cả A và B', 'Câu A, C đúng', 'Chỉ A đúng']) assert.equal(optionOrder(question(id, ['RAM', 'ROM', fixed, 'CPU'], [2]), seeded(id)), '0123', fixed);
  }
  assert.equal(optionOrder(question(3, texts, [1], { explain: 'Đáp án B vì ROM chỉ đọc' }), seeded(3)), '0123', 'lời giải nhắc chữ cái');
  const moved = (text) => new Set(Array.from({ length: 30 }, (_, id) => optionOrder(question(id, [...texts.slice(0, 3), text], [0]), seeded(id)).indexOf('3'))).size > 1;
  assert(moved('Tất cả các trang web có trên mạng') && moved('Nhấn Ctrl + A') && moved('Không nhìn thấy trên màn hình') && moved('Đếm các ô có ký tự đầu là A'));
});

test('phần học tập: mở lại vẫn đúng thứ tự cũ, đáp án chỉ đúng phương án', () => {
  const item = question(7, texts, [0], { explain: 'Bộ nhớ tạm' });
  const first = studyQuestion(item);
  assert.deepEqual(first, studyQuestion(item));
  assert.deepEqual(first.answers.map((index) => first.options[index].text), ['RAM']);
  assert.deepEqual(studyQuestion({ id: 9, kind: 'essay', prompt: 'RAM là gì?', image: '', explain: 'Bộ nhớ tạm', options: [], answers: [] }),
    { id: 9, kind: 'essay', prompt: 'RAM là gì?', image: '', explain: 'Bộ nhớ tạm' });
});

test('thi: không lộ đáp án, chấm đúng theo phương án đã xáo trộn', () => {
  const list = [question(1, texts, [0], { explain: 'giải thích bí mật' }), question(2, texts, [1, 3]), question(3, texts, [2]), question(4, texts, [3])];
  const paper = JSON.parse(JSON.stringify(buildPaper(list, seeded(5))));
  const shownList = examQuestions(paper, list);
  assert.deepEqual(shownList.map((item) => item.many), [false, true, false, false]);
  assert(!/answers|explain|right|chosen|bí mật/.test(JSON.stringify(shownList)));
  const pick = (at, ...names) => names.map((name) => shownList[at].options.findIndex((option) => option.text === name));
  // câu 1 đúng, câu 2 chọn đủ 2 ý (ngược thứ tự) đúng, câu 3 sai, câu 4 bỏ trống
  const graded = gradePaper(paper, [pick(0, 'RAM'), pick(1, 'SSD', 'ROM'), pick(2, 'RAM')]);
  assert.deepEqual([graded.total, graded.correct, graded.score], [4, 2, 5]);
  const review = reviewQuestions(graded.paper, list);
  assert.deepEqual(review.map((item) => item.right), [true, true, false, false]);
  assert.deepEqual(review[2].chosen.map((index) => review[2].options[index].text), ['RAM']);
  assert.deepEqual(review[2].answers.map((index) => review[2].options[index].text), ['CPU']);
  assert.deepEqual(review[3].chosen, []);
  assert.equal(review[0].explain, 'giải thích bí mật');
  // chỉ chọn 1 trong 2 đáp án đúng, hoặc chọn thừa → sai; dữ liệu rác không làm hỏng
  assert.equal(gradePaper(paper, [null, pick(1, 'ROM')]).correct, 0);
  assert.equal(gradePaper(paper, [pick(0, 'RAM', 'ROM')]).correct, 0);
  assert.equal(gradePaper(paper, [[99, 'x', -1, '__proto__']]).correct, 0);
  assert.equal(gradePaper(paper, 'rác').correct, 0);
  // giáo viên xoá câu giữa chừng: bài vẫn chấm theo đáp án lúc bốc đề
  assert.equal(examQuestions(paper, list.slice(1))[0].options.length, 0);
});

test('điểm thang 10 làm tròn 2 số', () => {
  const paper = Array.from({ length: 40 }, (_, id) => [id, '01', '0', '']);
  assert.equal(gradePaper(paper, paper.map((_, at) => [at < 37 ? 0 : 1])).score, 9.25);
});

test('câu hỏi gửi lên: làm sạch, bắt lỗi, nhận ra câu trùng', () => {
  const row = toRow({ chapter: ' Chương 1 ', prompt: ' RAM là gì? ', options: options('a', 'b'), answers: ['1', 1, 9, 'x'], image: 'javascript:alert(1)' });
  assert.deepEqual([row.chapter, row.prompt, row.answers, row.image, row.problem], ['Chương 1', 'RAM là gì?', [1], '', null]);
  const key = (extra) => toRow({ prompt: 'RAM là gì', options: options('a', 'b'), answers: [1], ...extra }).fingerprint;
  assert.equal(key(), key({ prompt: 'RAM  LÀ GÌ ?', options: options('b', 'a'), answers: [0], chapter: 'khác' }), 'khác dấu cách, hoa thường, thứ tự phương án → vẫn là 1 câu');
  assert.notEqual(key(), key({ options: options('a', 'c') }));
  const problem = (input) => toRow({ prompt: 'x', options: options('a', 'b'), answers: [0], ...input }).problem;
  assert.equal(problem({}), null);
  assert.match(problem({ prompt: '' }), /nội dung câu hỏi/);
  assert.match(problem({ options: options('a') }), /2 phương án/);
  assert.match(problem({ options: options('a', '') }), /bị trống/);
  assert.match(problem({ answers: [] }), /đáp án đúng/);
  assert.match(problem({ kind: 'essay', explain: '' }), /trả lời/);
  assert.equal(problem({ kind: 'essay', explain: 'có' }), null);
});

test('xếp hạng tuần này / tháng này tính theo giờ Việt Nam', () => {
  const at = Date.parse('2027-01-03T18:00:00Z'); // 01:00 thứ 2 ngày 4/1 giờ VN
  assert.equal(since('week', at), '2027-01-03T17:00:00.000Z');
  assert.equal(since('week', at - 2 * 3600000), '2026-12-27T17:00:00.000Z'); // còn là chủ nhật 3/1
  assert.equal(since('month', at), '2026-12-31T17:00:00.000Z');
  assert.equal(since('all', at), null);
});
