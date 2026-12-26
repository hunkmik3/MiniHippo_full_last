// node --test server/api/toeic/_content.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exerciseQuestions, gradeExercise, normalizeExercise, normalizeVocab, publicExercise, publishProblems, reviewExercise
} from './_content.js';

const exercise = (over = {}) => normalizeExercise({
  theory: 'would like + to V',
  sections: [
    { type: 'choice', questions: [
      { id: 'q1', prompt: 'I would like ____ by', options: ['drop', 'to drop', 'dropping', 'will drop'], answer: 1, explain: 'would like to V' },
      { id: 'q2', audio: 'https://x.vn/a.mp3', image: 'https://x.vn/a.png', options: ['', '', '', ''], answer: '3' }
    ] },
    { type: 'fill', questions: [{ id: 'q3', prompt: '____ you buy a pass?', audio: 'https://x.vn/b.mp3', answer: 'Did / Do' }] }
  ],
  ...over
});

test('bản gửi học viên không lộ đáp án và lời giải', () => {
  const json = JSON.stringify(publicExercise(exercise()));
  assert.ok(!json.includes('"answer"') && !json.includes('explain') && !json.includes('Did'));
  assert.equal(exerciseQuestions(publicExercise(exercise())).length, 3);
});

test('chấm trắc nghiệm và điền từ', () => {
  assert.deepEqual(gradeExercise(exercise(), { q1: 1, q2: 3, q3: ' Did ' }), { answers: { q1: 1, q2: 3, q3: ' Did ' }, correct: 3, total: 3 });
  assert.equal(gradeExercise(exercise(), { q1: '1', q2: 0, q3: 'Do' }).correct, 2);
  assert.equal(gradeExercise(exercise(), {}).correct, 0);
  assert.equal(gradeExercise(exercise(), null).total, 3);
});

test('điền từ: phân biệt hoa/thường, trừ khi giáo viên tắt', () => {
  assert.equal(gradeExercise(exercise(), { q3: 'did' }).correct, 0);
  const loose = exercise();
  loose.sections[1].caseSensitive = false;
  assert.equal(gradeExercise(loose, { q3: 'did' }).correct, 1);
});

test('điền từ: nháy cong và khoảng trắng thừa không bị tính sai', () => {
  const data = normalizeExercise({ sections: [{ type: 'fill', questions: [{ id: 'a', prompt: '__', answer: "Who's going" }] }] });
  assert.equal(gradeExercise(data, { a: 'Who\u2019s  going' }).correct, 1);
});

test('bỏ câu trả lời lạ, vị trí phương án sai', () => {
  const graded = gradeExercise(exercise(), { q1: 9, q2: -1, la: 1, q3: '   ' });
  assert.deepEqual(graded, { answers: {}, correct: 0, total: 3 });
  assert.equal(gradeExercise(exercise(), { constructor: 1, toString: 1 }).correct, 0);
});

test('phương án đầu tiên (vị trí 0) và chưa trả lời không bị lẫn', () => {
  const data = normalizeExercise({ sections: [{ questions: [{ id: 'a', prompt: 'x', options: ['go', 'going'], answer: 0 }] }] });
  assert.equal(gradeExercise(data, { a: 0 }).correct, 1);
  assert.equal(gradeExercise(data, { a: '' }).correct, 0);
  assert.equal(reviewExercise(data, {}).sections[0].questions[0].ok, false);
});

test('chưa chọn đáp án đúng thì để trống, không thành A', () => {
  const data = normalizeExercise({ sections: [{ questions: [
    { prompt: 'x', options: ['a', 'b'], answer: null }, { prompt: 'y', options: ['a', 'b'], answer: '' }, { prompt: 'z', options: ['a', 'b'] }
  ] }] });
  assert.deepEqual(exerciseQuestions(data).map(({ question }) => question.answer), [null, null, null]);
  assert.equal(publishProblems('exercise', data).length, 3);
});

test('giữ id câu cũ, cấp id mới khi thiếu hoặc trùng', () => {
  const data = normalizeExercise({ sections: [{ questions: [{ id: 'q1', prompt: 'a' }, { id: 'q1', prompt: 'b' }, { prompt: 'c' }] }] });
  const ids = exerciseQuestions(data).map(({ question }) => question.id);
  assert.equal(ids[0], 'q1');
  assert.equal(new Set(ids).size, 3);
});

test('xem lại có đáp án đúng, đáp án đã chọn và đúng/sai', () => {
  const [q1, q2] = reviewExercise(exercise(), { q1: 0, q2: 3 }).sections[0].questions;
  assert.deepEqual([q1.given, q1.answer, q1.ok, q1.explain], [0, 1, false, 'would like to V']);
  assert.equal(q2.ok, true);
});

test('chặn link media lạ', () => {
  const data = normalizeExercise({ sections: [{ audio: 'javascript:alert(1)', image: '//xau.vn/a', questions: [{ prompt: 'a', audio: '/audio/a.mp3' }] }] });
  assert.deepEqual([data.sections[0].audio, data.sections[0].image, data.sections[0].questions[0].audio], ['', '', '/audio/a.mp3']);
});

test('điều kiện đăng bài', () => {
  assert.deepEqual(publishProblems('exercise', exercise()), []);
  assert.deepEqual(publishProblems('exercise', normalizeExercise({})), ['Bài tập chưa có câu hỏi nào']);
  assert.deepEqual(publishProblems('vocab', normalizeVocab({ words: [{ word: ' ' }] })), ['Bộ từ chưa có từ nào']);
  assert.deepEqual(publishProblems('vocab', normalizeVocab({ words: [{ word: 'invoice' }] })), ['Từ "invoice" chưa có nghĩa']);
});
