import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';

process.env.SUPABASE_URL = 'https://db.test';
process.env.SUPABASE_SERVICE_KEY = 'service';
process.env.R2_PUBLIC_BASE_URL = 'https://r2.test';
process.env.GRADING_API_URL = 'https://partner.test/api/partner/v1';
process.env.GRADING_API_USERNAME = 'user';
process.env.GRADING_API_PASSWORD = 'pass';

const {
  aptisSpeakingCode, buildJobs, detectAudioType, getGrading, nextVietnamDay, shouldStart,
  startGradingInBackground, withInitialGradingState
} = await import('./aiGradingJobs.js');
const { buildDiffText, normalizeGradingResult, withoutScoreTalk } = await import('./partnerGrading.js');
const { buildClassItems, clearClassItemsCache, parseClassItemId } = await import('./classSessions.js');

const STUDENT = { id: 'student-1', role: 'user' };
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);
const realFetch = globalThis.fetch;
let db;
let partner;
let tokenSerial = 0;

// DB + API đối tác giả, đủ các phép lọc mà module dùng.
function jsonPath(row, column) {
  const [first, ...rest] = column.split(/->>?/);
  return rest.reduce((value, key) => value?.[key], row[first]);
}

function matches(row, params) {
  return [...params].every(([column, condition]) => {
    if (['select', 'limit', 'order'].includes(column)) return true;
    const value = jsonPath(row, column);
    if (condition === 'is.null') return value === undefined || value === null;
    if (condition.startsWith('in.(')) return condition.slice(4, -1).split(',').includes(String(value));
    return String(value) === condition.slice(condition.indexOf('.') + 1);
  });
}

function project(row, select) {
  if (!select || select === '*') return structuredClone(row);
  return Object.fromEntries(select.split(',').map((part) => {
    const [alias, path] = part.includes(':') ? part.split(':') : [part, part];
    return [alias, structuredClone(jsonPath(row, path)) ?? null];
  }));
}

const reply = (status, body) => new Response(JSON.stringify(body), { status });

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.host === 'db.test') {
    const table = url.pathname.split('/').pop();
    const rows = (db[table] || []).filter((row) => matches(row, url.searchParams));
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body);
      rows.forEach((row) => Object.assign(row, structuredClone(patch)));
      db.writes += 1;
    }
    return reply(200, rows.map((row) => project(row, url.searchParams.get('select'))));
  }
  if (url.host === 'r2.test') return partner.recordingMissing ? reply(404, {}) : new Response(WEBM);
  if (url.host === 'partner.test') {
    const path = url.pathname.replace('/api/partner/v1', '');
    if (path === '/token') { tokenSerial += 1; return reply(200, { accessToken: `t${tokenSerial}`, expiresIn: 259200 }); }
    if (partner.rejectToken === options.headers.Authorization) return reply(401, {});
    if (path === '/recordings') { partner.uploads.push(options.headers['Content-Type']); return reply(201, { url: `https://partner.test/rec/${partner.uploads.length}` }); }
    if (path === '/gradings') {
      const body = JSON.parse(options.body);
      partner.sent.push(body);
      const failure = partner.failures.shift();
      if (failure) return reply(failure.status, failure);
      return reply(202, { id: `g${partner.sent.length}`, externalId: body.externalId, status: 'queued' });
    }
    return reply(200, partner.results[path.split('/').pop()] || { status: 'processing', result: null });
  }
  throw new Error(`fetch ngoài dự kiến: ${input}`);
};
after(() => { globalThis.fetch = realFetch; });

function writingRow(overrides = {}) {
  return {
    id: 'r1', user_id: STUDENT.id, practice_type: 'writing', set_id: 'writingkey003',
    metadata: {
      user_answers: {
        part1: [{ key: 'question1_1', answer: 'Tea' }, { key: 'question1_2', answer: '  ' }],
        part2: [{ key: 'question2', answer: 'I has a dog' }]
      }
    },
    ...overrides
  };
}

function speakingRow() {
  const url = 'https://r2.test/audio/speaking_submissions/a.webm';
  return {
    id: 's1', user_id: STUDENT.id, practice_type: 'speaking', set_id: 'set-1',
    metadata: {
      speaking_answers: [
        { key: 'part2_page1_intro', recording_url: url },
        { key: 'part2_page1_q1', recording_url: url },
        { key: 'part2_page1_q2', recording_url: '' }
      ]
    }
  };
}

beforeEach(() => {
  db = { writes: 0, lessons: [{ id: 'lesson-3', part: 'writing', file_path: 'js/writing/writingkey003.js' }], practice_results: [], vstep_results: [] };
  partner = { uploads: [], sent: [], failures: [], results: {} };
});

const ensure = (resultId, extra = {}) => getGrading({ table: 'practice_results', resultId, user: STUDENT, ...extra });

test('mã câu Speaking Aptis', () => {
  assert.equal(aptisSpeakingCode('part2_page1_intro'), 'pages.0.picture');
  assert.equal(aptisSpeakingCode('part1_page1_q3'), 'pages.0.2');
  assert.equal(aptisSpeakingCode('part4_page1_final'), 'pages.0');
  assert.equal(aptisSpeakingCode('page1_q1'), '');
});

test('bài test và bài Lớp Học ngoài buổi 4–7 không có gì để gửi chấm', async () => {
  for (const kind of ['homework', 'aptis_test']) {
    const row = writingRow();
    row.metadata.submission_kind = kind;
    assert.deepEqual(await buildJobs('practice_results', row), []);
    assert.equal((await withInitialGradingState('practice_results', row)).metadata.ai_grading, undefined);
  }
});

test('lúc nộp: bỏ dữ liệu chấm tự chế, gửi nền rồi lưu mã bài chấm', async () => {
  const input = writingRow();
  input.metadata.ai_writing = { question2: { feedback: 'tự khen' } };
  const row = await withInitialGradingState('practice_results', input);
  assert.equal(row.metadata.ai_writing, undefined);
  assert.equal(row.metadata.ai_grading.writing.status, 'sending');
  db.practice_results.push(structuredClone(row));
  let work;
  startGradingInBackground({ waitUntil: (promise) => { work = promise; } }, 'practice_results', row);
  await work;
  assert.deepEqual(partner.sent[0], {
    externalId: 'mh-p-r1-writing-1', exam: 'aptis', skill: 'writing', itemId: 'lesson-3',
    answers: { question1_1: 'Tea', question2: 'I has a dog' }
  });
  const saved = db.practice_results[0].metadata.ai_grading.writing;
  assert.equal(saved.status, 'queued');
  assert.equal(saved.id, 'g1');
});

test('mở lịch sử: gửi 1 lần, hỏi lại không ghi DB, xong thì lưu kết quả', async () => {
  db.practice_results.push(writingRow());
  assert.equal((await ensure('r1')).states.writing.status, 'queued');
  const writes = db.writes;
  assert.equal((await ensure('r1')).states.writing.status, 'queued');
  assert.equal(db.writes, writes);
  assert.equal(partner.sent.length, 1);
  partner.results.g1 = {
    status: 'completed', completedAt: '2026-12-26T03:00:00Z',
    result: {
      overview: { estimatedScore: 30, estimatedCefr: 'B1', summary: 'Ổn' },
      parts: [{
        part: 2, score: 3, maxScore: 5, status: 'graded',
        corrections: [{ taskId: 'question2', quote: 'I has', suggestion: 'I have', explanation: 'chia động từ' }],
        tasks: [{ taskId: 'question2', feedback: 'Tốt', modelAnswer: 'I have a dog.' }, { taskId: 'la' }]
      }]
    }
  };
  const done = await ensure('r1');
  assert.equal(done.states.writing.status, 'completed');
  assert.equal(done.states.writing.overview.score, 30);
  assert.equal(done.answers.writing.question2.diffText, '{-I has-}{+I have+} a dog');
  assert.deepEqual(Object.keys(done.answers.writing), ['question2']);
  assert.ok(db.practice_results[0].metadata.user_answers, 'giữ nguyên bài làm');
  // Đã xong: không hỏi đối tác nữa.
  partner.results = {};
  assert.equal((await ensure('r1')).states.writing.status, 'completed');
});

test('Speaking: tải ghi âm lên trước, câu không ghi âm thì bỏ qua', async () => {
  db.practice_results.push(speakingRow());
  await ensure('s1');
  assert.deepEqual(partner.uploads, ['audio/webm', 'audio/webm']);
  assert.deepEqual(Object.keys(partner.sent[0].answers), ['pages.0.picture', 'pages.0.0']);
});

test('Speaking: mất hết file ghi âm → báo lỗi, không gửi; link lạ không được tải', async () => {
  partner.recordingMissing = true;
  db.practice_results.push(speakingRow());
  assert.equal((await ensure('s1')).states.speaking.code, 'recording_unreadable');
  const foreign = speakingRow();
  foreign.id = 's2';
  foreign.metadata.speaking_answers = [{ key: 'part2_page1_q1', recording_url: 'https://evil.test/audio/speaking_submissions/x.webm' }];
  db.practice_results.push(foreign);
  assert.equal((await ensure('s2')).states.speaking.status, 'failed');
  assert.equal(partner.sent.length, 0);
});

test('hết hạn mức ngày → chờ sang ngày hôm sau; đề không có → báo chưa hỗ trợ', async () => {
  partner.failures = [{ status: 429, code: 'daily_limit_reached' }, { status: 404, code: 'item_not_found' }];
  db.practice_results.push(writingRow(), writingRow({ id: 'r2' }));
  const limited = (await ensure('r1')).states.writing;
  assert.equal(limited.status, 'limit');
  assert.equal(shouldStart(limited, { now: Date.now() }), false);
  assert.equal(shouldStart(limited, { now: Date.parse(limited.retry_after) }), true);
  assert.equal(shouldStart(limited, { now: Date.now(), force: true }), false, 'học viên bấm cũng phải chờ');
  assert.equal(shouldStart(limited, { now: Date.now(), force: true, isAdmin: true }), true);
  assert.equal((await ensure('r2')).states.writing.status, 'unsupported');
  await ensure('r1');
  assert.equal(partner.sent.length, 2, 'chưa tới giờ thì không gửi lại');
});

test('token dùng lại cho mọi bài; hết hạn thì xin token mới rồi gửi tiếp', async () => {
  db.practice_results.push(writingRow(), writingRow({ id: 'r2' }), writingRow({ id: 'r3' }));
  await ensure('r1');
  const before = tokenSerial;
  await ensure('r2');
  assert.equal(tokenSerial, before);
  partner.rejectToken = `Bearer t${before}`;
  assert.equal((await ensure('r3')).states.writing.status, 'queued');
  assert.equal(tokenSerial, before + 1);
});

test('mã lượt chấm bị trùng → dùng mã mới', async () => {
  partner.failures = [{ status: 409, code: 'external_id_conflict' }];
  db.practice_results.push(writingRow());
  const state = (await ensure('r1')).states.writing;
  assert.equal(state.status, 'queued');
  assert.equal(state.attempt, 2);
  assert.equal(partner.sent[1].externalId, 'mh-p-r1-writing-2');
});

test('đối tác chấm hỏng: học viên bấm chấm lại tối đa 3 lần', async () => {
  db.practice_results.push(writingRow());
  await ensure('r1');
  for (let round = 1; round <= 4; round += 1) {
    partner.results = Object.fromEntries(partner.sent.map((_, i) => [`g${i + 1}`, { status: 'failed', failureCode: 'x' }]));
    assert.equal((await ensure('r1')).states.writing.status, 'failed');
    assert.equal((await ensure('r1')).states.writing.status, 'failed', 'không tự gửi lại');
    await ensure('r1', { action: 'start' });
    assert.equal(partner.sent.length, Math.min(round, 3) + 1);
  }
  assert.equal(new Set(partner.sent.map((item) => item.externalId)).size, 1, 'Writing gửi lại y nguyên');
});

test('gửi dở rồi chết giữa chừng → sau 90 giây mới cho gửi lại', () => {
  const now = Date.now();
  const at = (ms) => ({ status: 'sending', started_at: new Date(now - ms).toISOString() });
  assert.equal(shouldStart(at(20 * 1000), { now }), false);
  assert.equal(shouldStart(at(100 * 1000), { now }), true);
});

test('hai tab mở cùng lúc chỉ gửi 1 bài', async () => {
  db.practice_results.push(writingRow());
  await Promise.all([ensure('r1'), ensure('r1')]);
  assert.equal(partner.sent.length, 1);
});

test('giáo viên lưu điểm trong lúc AI chấm: không bị ghi đè', async () => {
  db.practice_results.push(writingRow());
  await ensure('r1');
  Object.assign(db.practice_results[0].metadata, { admin_note: 'Khá', admin_graded_at: '2026-12-26T03:00:00Z' });
  partner.results.g1 = { status: 'completed', result: { overview: { estimatedScore: 20 }, parts: [] } };
  await ensure('r1');
  assert.equal(db.practice_results[0].metadata.admin_note, 'Khá');
  assert.equal(db.practice_results[0].metadata.ai_grading.writing.overview.score, 20);
});

test('không xem / chấm được bài của người khác, bài Lớp Học', async () => {
  db.practice_results.push(writingRow({ user_id: 'nguoi-khac' }));
  await assert.rejects(ensure('r1'), { status: 403 });
  const homework = writingRow({ id: 'r2' });
  homework.metadata.submission_kind = 'homework';
  db.practice_results.push(homework);
  await assert.rejects(ensure('r2'), { status: 403 });
  await assert.rejects(ensure('khong-co'), { status: 404 });
});

test('bài cũ đã được AI trước đây chấm đủ: giữ nguyên, bấm Chấm AI mới gửi', async () => {
  const row = writingRow();
  row.metadata.ai_writing = { question1_1: { feedback: 'cũ' }, question2: { feedback: 'cũ' } };
  db.practice_results.push(row);
  assert.deepEqual((await ensure('r1')).states, {});
  assert.equal((await ensure('r1', { action: 'start' })).states.writing.status, 'queued');
});

test('câu dài quá giới hạn đề: gửi phần đầu và ghi chú', async () => {
  const row = writingRow();
  row.metadata.user_answers.part2[0].answer = Array.from({ length: 50 }, (_, i) => `w${i}`).join(' ');
  const [job] = await buildJobs('practice_results', row);
  assert.equal(job.texts.question2.split(' ').length, 45);
  assert.match(job.note, /question2 \(45 từ đầu\)/);
});

test('VSTEP: gửi cả Writing và Speaking, khoá câu khớp dữ liệu cũ', async () => {
  db.vstep_results.push({
    id: 'v1', user_id: STUDENT.id, content_id: 'content-1',
    metadata: {
      writing_answers: [{ answer: '' }, { answer: 'I agree' }],
      speaking_answers: { part1: { recordingUrl: 'https://r2.test/audio/speaking_submissions/b.webm' } }
    }
  });
  const states = (await getGrading({ table: 'vstep_results', resultId: 'v1', user: STUDENT })).states;
  assert.deepEqual(Object.keys(states).sort(), ['speaking', 'writing']);
  const bySkill = Object.fromEntries(partner.sent.map((item) => [item.skill, item]));
  assert.deepEqual(bySkill.writing.answers, { 'writing:p2': 'I agree' });
  assert.deepEqual(Object.keys(bySkill.speaking.answers), ['speaking:p1']);
  assert.equal(bySkill.writing.itemId, 'content-1');
  const writingId = states.writing.id;
  partner.results[writingId] = { status: 'completed', result: { score: 6.5, referenceLevel: 'B2', tasks: [{ taskId: 'writing:p2', score: 6, summary: 'ok' }] } };
  const next = await getGrading({ table: 'vstep_results', resultId: 'v1', user: STUDENT });
  assert.equal(next.answers.writing['1'].score, 6);
  assert.equal(next.states.speaking.status, 'queued');
});

test('chuẩn hoá: Speaking Aptis thiếu overview, gợi ý viết hay không chèn vào bài', () => {
  const job = { exam: 'aptis', skill: 'speaking', keyByCode: { 'pages.0.0': 'part2_page1_q1' } };
  const { overview, answers } = normalizeGradingResult({
    overview: null,
    units: [{ partNumber: 2, status: 'completed', feedback: { score: 3, maxScore: 5, tasks: [{ taskId: 'pages.0.0', transcript: 'He go', corrections: [{ quote: 'He go', suggestion: 'He goes' }] }] } }]
  }, job);
  assert.equal(overview.score, undefined);
  assert.equal(overview.parts[0].score, 3);
  assert.equal(answers.part2_page1_q1.diffText, '{-He go-}{+He goes+}');
  assert.equal(buildDiffText('a b a', [{ original: 'a', corrected: 'x' }, { original: 'a', corrected: 'y' }, { original: 'b', corrected: 'z', kind: 'improvement' }]), '{-a-}{+x+} b {-a-}{+y+}');
});

test('nhận dạng audio và giờ mở lại hạn mức', () => {
  assert.equal(detectAudioType(WEBM), 'audio/webm');
  assert.equal(detectAudioType(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])), 'audio/mp4');
  assert.equal(detectAudioType(new Uint8Array([60, 104, 116, 109, 108])), '');
  assert.equal(new Date(nextVietnamDay(Date.parse('2026-12-26T16:59:00Z'))).toISOString(), '2026-12-26T17:05:00.000Z');
  assert.equal(new Date(nextVietnamDay(Date.parse('2026-12-26T17:01:00Z'))).toISOString(), '2026-12-27T17:05:00.000Z');
});

// ---------- Lớp Học buổi 4–7 ----------

function sessionContent(key, pages, updatedAt = '2026-12-01T00:00:00Z') {
  return { id: `${key}-${updatedAt}`, updated_at: updatedAt, data: { __practice_type: 'session_content', session_key: key, session_config: { pages } } };
}

const EMAILS = (topic) => ({
  type: 'writing-email',
  data: { topic, topicInstruction: `About ${topic}`, emails: [{ key: 'q4_1', label: `Ngắn ${topic}`, maxWords: 75 }, { key: 'q4_2', label: `Dài ${topic}`, maxWords: 225 }] }
});

function classRow(overrides = {}, metadata = {}) {
  return {
    id: 'c1', user_id: STUDENT.id, practice_type: 'writing', set_id: 'lop-1',
    ...overrides,
    metadata: { submission_kind: 'homework', band: 'B2', session_number: 4, ...metadata }
  };
}

const B2_ANSWERS = {
  part1: [{ key: 'writing-short-0__q1', prompt: 'Where?', answer: 'Hue' }],
  part4: [
    { key: 'writing-email-1__q4_1', prompt: 'Ngắn Art', answer: 'Hi Art' },
    { key: 'writing-email-1__q4_2', prompt: 'Dài Art', answer: '' },
    { key: 'writing-email-2__q4_1', prompt: 'Ngắn English', answer: 'Hi English' },
    { key: 'writing-email-2__q4_2', prompt: 'Dài English', answer: 'Dear English' }
  ]
};

function seedB24() {
  clearClassItemsCache();
  db.practice_sets = [
    sessionContent('B2-4', [{ type: 'writing-short', data: { questions: [{ key: 'q1', prompt: 'Bản cũ' }] } }], '2026-05-01T00:00:00Z'),
    sessionContent('B2-4', [{ type: 'writing-short', data: { questions: [{ key: 'q1', prompt: 'Where?' }] } }, EMAILS('Art'), EMAILS('English')])
  ];
}

test('Lớp Học: 2 chủ đề email → 2 bài chấm, lưu chung nhận xét và không còn band/điểm', async () => {
  seedB24();
  const row = await withInitialGradingState('practice_results', classRow({}, { user_answers: B2_ANSWERS }));
  assert.deepEqual(Object.keys(row.metadata.ai_grading), ['writing', 'writing_2']);
  db.practice_results.push(structuredClone(row));
  let work;
  startGradingInBackground({ waitUntil: (promise) => { work = promise; } }, 'practice_results', row);
  await work;
  const sent = Object.fromEntries(partner.sent.map((item) => [item.externalId, item]));
  assert.deepEqual(sent['mh-p-c1-writing-1'].answers, { question1_1: 'Hue', question4_1: 'Hi Art' });
  assert.deepEqual(sent['mh-p-c1-writing_2-1'].answers, { question4_1: 'Hi English', question4_2: 'Dear English' });
  assert.deepEqual(parseClassItemId(sent['mh-p-c1-writing_2-1'].itemId), { band: 'B2', sessionNumber: 4, skill: 'writing', index: 2 });

  const states = db.practice_results[0].metadata.ai_grading;
  const result = (text) => ({
    status: 'completed',
    result: {
      overview: { estimatedScore: 20, estimatedCefr: 'B1', summary: 'Tổng thể mức B1.', priorities: ['Ôn thì quá khứ.', 'Hoàn thành Part 3.'], skills: [{ criterion: 'grammar', score: 5, comment: 'x' }] },
      parts: [
        { part: 2, score: 0, maxScore: 5, summary: 'Để trống.' },
        { part: 4, score: 3, maxScore: 6, summary: 'Email rõ ý; mức B1.', scoreReason: 'Điểm 3 vì sai.', language: 'Câu còn ngắn.',
          corrections: [{ taskId: 'question4_1', quote: 'Hi', suggestion: 'Dear', explanation: 'Trang trọng hơn. Để đạt B2.', kind: 'error' }],
          tasks: [{ taskId: 'question4_1', score: 5, feedback: `${text}. Đạt 3/6.`, strengths: ['Dùng được cấu trúc B2.', 'Mở bài tốt.'] }] }
      ]
    }
  });
  partner.results[states.writing.id] = result('Nhận xét Art');
  partner.results[states.writing_2.id] = result('Nhận xét English');
  const { states: done, answers } = await ensure('c1');
  assert.equal(done.writing.status, 'completed');
  assert.deepEqual(answers.writing['writing-email-1__q4_1'], {
    source: 'partner', feedback: 'Nhận xét Art.', strengths: ['Mở bài tốt.'], diffText: '{-Hi-}{+Dear+} Art',
    corrections: [{ original: 'Hi', corrected: 'Dear', explanation: 'Trang trọng hơn.', kind: 'error' }]
  });
  assert.equal(answers.writing['writing-email-2__q4_1'].feedback, 'Nhận xét English.');
  assert.deepEqual(done.writing_2.overview, { priorities: ['Ôn thì quá khứ.'], parts: [{ part: 4, summary: 'Email rõ ý.', language: 'Câu còn ngắn.' }] });
  assert.doesNotMatch(JSON.stringify(db.practice_results[0].metadata.ai_grading), /B1|score|level/i);
});

test('Lớp Học: buổi nhiều câu → mỗi đề đúng khuôn 5/1/3 câu, câu mượn không lấy nhận xét', async () => {
  clearClassItemsCache();
  const questions = (prefix, count) => Array.from({ length: count }, (_, i) => ({ key: `${prefix}${i + 1}`, prompt: `${prefix} ${i + 1}?` }));
  const pages = [
    { type: 'writing-short', data: { questions: questions('q', 8) } },
    { type: 'writing-sentences', data: { questions: questions('s', 2) } },
    { type: 'writing-chat', data: { questions: questions('c', 3) } }
  ];
  const items = buildClassItems('B1', 5, pages);
  const codes = items.map((item) => item.questions.map((q) => `${q.code}=${q.prompt}${q.borrowed ? ' (mượn)' : ''}`));
  assert.deepEqual(codes, [
    ['question1_1=q 1?', 'question1_2=q 2?', 'question1_3=q 3?', 'question1_4=q 4?', 'question1_5=q 5?',
      'question2=s 1?', 'question3_1=c 1?', 'question3_2=c 2?', 'question3_3=c 3?'],
    ['question1_1=q 4? (mượn)', 'question1_2=q 5? (mượn)', 'question1_3=q 6?', 'question1_4=q 7?', 'question1_5=q 8?', 'question2=s 2?']
  ]);
  assert.deepEqual(items.map((item) => item.partLabels), [{ 1: 'câu 1–5', 2: 'câu 1' }, { 1: 'câu 6–8', 2: 'câu 2' }]);
  assert.equal(items[1].data.questions1.question1_5, 'q 8?');
  assert.ok(items.every((item) => parseClassItemId(item.id)?.skill === 'writing'));

  db.practice_sets = [sessionContent('B1-5', pages)];
  const answer = (key, prompt) => ({ key, prompt, answer: `Trả lời ${prompt}` });
  const row = (part1) => ({ ...classRow({}, { band: 'B1', session_number: 5, user_answers: { part1 } }) });
  // Chỉ làm câu 5 (câu mượn của đề 2) → không gửi đề 2.
  assert.deepEqual((await buildJobs('practice_results', row([answer('writing-short-0__q5', 'q 5?')]))).map((job) => job.slot), ['writing']);
  const [, second] = await buildJobs('practice_results', row([answer('writing-short-0__q5', 'q 5?'), answer('writing-short-0__q8', 'q 8?')]));
  assert.deepEqual(Object.keys(second.texts), ['question1_2', 'question1_5']);
  assert.deepEqual(second.keyByCode, { question1_5: 'writing-short-0__q8' });
});

test('Lớp Học: bài gửi kiểu cũ (gộp 1 đề) vẫn lấy đủ nhận xét câu 6 trở đi', async () => {
  clearClassItemsCache();
  db.practice_sets = [sessionContent('B1-4', [{ type: 'writing-short', data: { questions: Array.from({ length: 9 }, (_, i) => ({ key: `q${i + 1}`, prompt: `Câu ${i + 1}?` })) } }])];
  const part1 = Array.from({ length: 9 }, (_, i) => ({ key: `writing-short-0__q${i + 1}`, prompt: `Câu ${i + 1}?`, answer: `He go ${i + 1}` }));
  db.practice_results = [classRow({}, { band: 'B1', user_answers: { part1 }, ai_grading: { writing: { status: 'queued', id: 'cu', attempt: 1, tries: 1, started_at: new Date().toISOString() } } })];
  partner.results.cu = { status: 'needs_review', result: { parts: [{ part: 1, summary: 'Câu ngắn, rõ ý.',
    corrections: [{ taskId: 'question1_9', quote: 'He go', suggestion: 'He goes', kind: 'error' }],
    tasks: part1.map((_, i) => ({ taskId: `question1_${i + 1}`, feedback: `Nhận xét ${i + 1}.` })) }] } };
  const { states, answers } = await ensure('c1');
  assert.deepEqual(states.writing.overview.parts, [{ part: 1, summary: 'Câu ngắn, rõ ý.' }]);
  assert.equal(Object.keys(answers.writing).length, 9);
  assert.equal(answers.writing['writing-short-0__q6'].feedback, 'Nhận xét 6.');
  assert.equal(answers.writing['writing-short-0__q9'].diffText, '{-He go-}{+He goes+} 9');
});

test('Lớp Học: AI trả về rỗng hoặc chỉ than thiếu ngữ cảnh → cho thử lại bằng mã mới', async () => {
  for (const reply of [
    { status: 'needs_review', failureCode: 'invalid_feedback', result: null },
    { status: 'needs_review', result: { overview: null, parts: [{ part: 1, summary: 'Không thể đánh giá phần này vì ngữ cảnh đề chưa đầy đủ.',
      tasks: [{ taskId: 'question1_1', feedback: 'Không thể đánh giá câu này vì phần thiếu ngữ cảnh đầy đủ.' }] }] } }
  ]) {
    seedB24();
    db.practice_results = [classRow({}, { user_answers: { part1: B2_ANSWERS.part1 }, ai_grading: { writing: { status: 'queued', id: 'rong', attempt: 1, tries: 1, started_at: new Date().toISOString() } } })];
    partner.sent.length = 0;
    partner.results.rong = reply;
    const { states, answers } = await ensure('c1');
    assert.equal(states.writing.status, 'failed');
    assert.deepEqual(answers, {});
    const again = await getGrading({ table: 'practice_results', resultId: 'c1', user: STUDENT, action: 'start' });
    assert.equal(again.states.writing.status, 'queued');
    assert.equal(partner.sent[0].externalId, 'mh-p-c1-writing-2');
  }
});

test('Lớp Học: Speaking ghép đúng tranh + câu hỏi, mỗi Part một bài chấm', async () => {
  clearClassItemsCache();
  const url = (name) => `https://r2.test/audio/speaking_submissions/${name}.webm`;
  db.practice_sets = [sessionContent('B1-7', [
    { type: 'speaking-intro', partLabel: 'Part 1 - Speaking', data: { introText: 'Listen.', images: ['images/speaking/placeholder.jpg', 'https://x.test/a.jpg'] } },
    { type: 'speaking-audio-q', partLabel: 'Part 2 - Speaking', data: { key: 'sp_1', prompt: 'Q1' } },
    { type: 'speaking-intro', partLabel: 'Part 3 - Speaking', data: { introText: 'Listen.', images: ['https://x.test/b.jpg'] } },
    { type: 'speaking-audio-q', partLabel: 'Part 3 - Speaking', data: { key: 'sp_1', prompt: 'Q2 mới' } }
  ])];
  const jobs = await buildJobs('practice_results', classRow({ practice_type: 'speaking' }, {
    band: 'B1', session_number: '7', speaking_answers: [
      { key: 'sp-0', prompt: 'Listen.', recording_url: url('a') },
      { key: 'speaking-audio-q-1__sp_1', prompt: 'Q1', recording_url: url('b') },
      { key: 'sp-2', prompt: 'Listen.', recording_url: url('c') },
      { key: 'speaking-audio-q-3__sp_1', prompt: 'Q2 cũ', recording_url: url('d') }
    ]
  }));
  assert.deepEqual(jobs.map((job) => [job.slot, job.part, job.keyByCode]), [
    ['speaking', 2, { 'pages.0.picture': 'sp-0', 'pages.0.0': 'speaking-audio-q-1__sp_1' }],
    ['speaking_2', 3, { 'pages.0.picture': 'sp-2' }]   // câu hỏi đã bị giáo viên sửa → không chấm
  ]);
});

test('Lớp Học: bài cũ chỉ giáo viên bấm mới gửi, buổi khác không dùng AI', async () => {
  seedB24();
  db.practice_results.push(classRow({}, { user_answers: B2_ANSWERS }), classRow({ id: 'c2' }, { user_answers: B2_ANSWERS, session_number: 10 }));
  assert.deepEqual(await ensure('c1'), { states: {}, answers: {} });
  assert.deepEqual(await ensure('c1', { action: 'start' }), { states: {}, answers: {} });
  assert.equal(partner.sent.length, 0);
  const admin = { id: 'gv', role: 'admin' };
  assert.equal((await ensure('c1', { user: admin, action: 'start' })).states.writing_2.status, 'queued');
  await assert.rejects(ensure('c2', { user: admin, action: 'start' }), { status: 403 });
});

test('Lớp Học: không đọc được đề của buổi thì bài vẫn lưu, chỉ không gửi AI', async () => {
  clearClassItemsCache();
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('mất mạng'); };
  try {
    const row = await withInitialGradingState('practice_results', classRow({}, { user_answers: B2_ANSWERS }));
    assert.equal(row.metadata.ai_grading, undefined);
    assert.equal(row.metadata.user_answers, B2_ANSWERS);
  } finally { globalThis.fetch = original; }
});

test('lọc câu nhắc band/điểm nhưng giữ nhận xét bình thường', () => {
  assert.equal(withoutScoreTalk('Bài đúng hướng. Mức B1, cần sửa lỗi. Điểm 3/5. Thiếu mạo từ.'), 'Bài đúng hướng. Thiếu mạo từ.');
  assert.equal(withoutScoreTalk('4/5 câu trả lời đúng. Quan điểm rõ, điểm mạnh là từ vựng. Ở thời điểm này nên ôn thì.'), '4/5 câu trả lời đúng. Quan điểm rõ, điểm mạnh là từ vựng. Ở thời điểm này nên ôn thì.');
  assert.equal(withoutScoreTalk('Chưa đạt điểm tối đa. Band còn thấp. Được 2 điểm. Điểm chính là 2/6.'), '');
});
