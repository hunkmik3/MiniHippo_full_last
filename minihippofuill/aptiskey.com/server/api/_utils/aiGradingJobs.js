// ===================================================================
// Chấm AI bài Writing/Speaking đã nộp (practice_results + vstep_results) qua API đối tác.
//
// Đối tác chấm 1–6 phút/bài nên chia 2 bước:
//   1. Gửi bài: ngay sau khi học viên nộp (chạy nền), hoặc lúc mở chi tiết nếu chưa gửi.
//   2. Lấy kết quả: trang lịch sử / admin hỏi ~10 giây một lần tới khi xong thì lưu lại.
//      Không ai mở trang thì kết quả vẫn nằm ở đối tác (90 ngày), lần mở sau sẽ lấy về.
//
// Trạng thái: metadata.ai_grading[writing|speaking] =
//   { status, id, attempt, tries, started_at, finished_at, retry_after, code, note, overview }
// Nhận xét từng câu: metadata.ai_writing[khoá câu] / metadata.ai_speaking[khoá câu].
// Bài test Aptis do giáo viên chấm → không gửi AI.
// Lớp Học: chỉ buổi 4–7 (classSessions.js), AI nhận xét + sửa lỗi, KHÔNG lưu band/điểm. Một bài
// nộp có thể gồm nhiều đề → thêm khoá trạng thái 'writing_2', 'speaking_2' (gọi là slot).
// ===================================================================
import { selectFrom, updateTable } from './supabase.js';
import { isAiSession, loadClassItems } from './classSessions.js';
import {
  PartnerGradingError, createGrading, fetchGrading, isPartnerGradingConfigured,
  normalizeGradingResult, uploadRecording, withoutScores
} from './partnerGrading.js';

const PENDING = new Set(['queued', 'processing']);
const FINISHED = new Set(['completed', 'needs_review']);

const SENDING_STALE_MS = 90 * 1000;              // gửi dở mà chết giữa chừng → cho gửi lại
const ERROR_RETRY_MS = 60 * 1000;
const UNSUPPORTED_RETRY_MS = 12 * 60 * 60 * 1000; // đối tác có thể bổ sung đề sau
const MAX_TRIES = 5;
const MAX_STUDENT_RESTARTS = 3;
const PARTNER_REQUEUE_MS = 4 * 24 * 60 * 60 * 1000; // bài hỏng gửi lại y nguyên trong 5 ngày thì được chấm lại
const MAX_RECORDINGS = 12;                        // Cloudflare: tối đa 50 lượt gọi ra ngoài/request
const MAX_RECORDING_BYTES = 10 * 1024 * 1024;

const BUCKETS = { writing: 'ai_writing', speaking: 'ai_speaking' };

// Đối tác từ chối cả bài nếu có câu vượt số từ này (Aptis Writing).
const APTIS_WORD_LIMITS = [
  [/^question2/, 45],
  [/^question3_/, 60],
  [/^question4_1$/, 75],
  [/^question4_2$/, 225]
];

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 'writing_2' → 'writing'
function skillOf(slot) {
  return String(slot).split('_')[0];
}

function submissionKind(metadata) {
  return String(metadata?.submission_kind || '').toLowerCase();
}

// ---------- Bài nộp → bài gửi chấm ----------

function limitWords(answer, limit) {
  const words = [...answer.matchAll(/\S+/g)];
  if (!limit || words.length <= limit) return answer;
  const last = words[limit - 1];
  return answer.slice(0, last.index + last[0].length);
}

function writingJob(exam, itemId, entries, extra = {}) {
  const texts = {};
  const keyByCode = {};
  const shortened = [];
  for (const { code, key, answer, label, borrowed } of entries) {
    const full = String(answer || '').trim();
    if (!full) continue;
    const limit = exam === 'aptis' ? (APTIS_WORD_LIMITS.find(([pattern]) => pattern.test(code)) || [])[1] : 0;
    texts[code] = limitWords(full, limit);
    if (borrowed) continue;   // câu thuộc đề khác, gửi kèm cho đủ khuôn đề
    keyByCode[code] = key;
    if (texts[code] !== full) shortened.push(`${label || key} (${limit} từ đầu)`);
  }
  return {
    exam, skill: 'writing', slot: 'writing', itemId, texts, keyByCode, ...extra,
    note: shortened.length ? `Bài dài hơn giới hạn của đề nên AI chỉ chấm: ${shortened.join(', ')}.` : ''
  };
}

function speakingJob(exam, itemId, entries, extra = {}) {
  const recordings = {};
  const keyByCode = {};
  for (const { code, key, url } of entries) {
    if (!code || !String(url || '').trim()) continue;
    recordings[code] = String(url).trim();
    keyByCode[code] = key;
  }
  return { exam, skill: 'speaking', slot: 'speaking', itemId, recordings, keyByCode, ...extra, note: '' };
}

// part2_page1_intro → pages.0.picture · part2_page1_q1 → pages.0.0 · part4_page1_final → pages.0
export function aptisSpeakingCode(key) {
  const match = String(key || '').match(/^part\d+_page(\d+)_(?:(intro)|(final)|q(\d+))$/);
  if (!match) return '';
  const page = `pages.${Number(match[1]) - 1}`;
  if (match[2]) return `${page}.picture`;
  if (match[3]) return page;
  return `${page}.${Number(match[4]) - 1}`;
}

function buildPracticeJobs(row) {
  const metadata = isObject(row.metadata) ? row.metadata : {};
  if (['homework', 'aptis_test'].includes(submissionKind(metadata))) return [];
  if (row.practice_type === 'writing' && isObject(metadata.user_answers)) {
    const items = Object.values(metadata.user_answers).flat().filter(isObject);
    return [writingJob('aptis', row.set_id, items.map((item) => (
      { code: String(item.key || ''), key: String(item.key || ''), answer: item.answer }
    )))];
  }
  if (row.practice_type === 'speaking' && Array.isArray(metadata.speaking_answers)) {
    return [speakingJob('aptis', row.set_id, metadata.speaking_answers.map((item) => (
      { code: aptisSpeakingCode(item?.key), key: String(item?.key || ''), url: item?.recording_url || item?.recordingUrl }
    )))];
  }
  return [];
}

function buildVstepJobs(row) {
  const metadata = isObject(row.metadata) ? row.metadata : {};
  const itemId = row.content_id || metadata.vstep_content_id;
  const writing = Array.isArray(metadata.writing_answers) ? metadata.writing_answers : [];
  const speaking = isObject(metadata.speaking_answers) ? metadata.speaking_answers : {};
  return [
    writingJob('vstep', itemId, writing.map((item, index) => (
      { code: `writing:p${index + 1}`, key: String(index), answer: item?.answer }
    ))),
    speakingJob('vstep', itemId, Object.entries(speaking).map(([key, item]) => (
      { code: /^part\d+$/.test(key) ? `speaking:p${key.slice(4)}` : '', key, url: item?.recordingUrl }
    )))
  ];
}

// Lớp Học: ghép câu trả lời với đề của buổi theo khoá câu. Giáo viên đã sửa câu hỏi sau khi
// học viên nộp thì bỏ câu đó (không để AI chấm câu trả lời cũ theo câu hỏi mới).
function buildClassJobs(row, items) {
  const metadata = row.metadata;
  const answered = row.practice_type === 'speaking' ? metadata.speaking_answers
    : Object.values(isObject(metadata.user_answers) ? metadata.user_answers : {}).flat();
  const byKey = new Map((Array.isArray(answered) ? answered : []).filter(isObject).map((item) => [String(item.key || ''), item]));
  return items.filter((item) => item.skill === row.practice_type).map((item) => {
    const toEntries = (questions) => questions.map(({ code, key, prompt, label, borrowed }) => {
      const answer = byKey.get(key);
      if (!answer || String(answer.prompt || '').trim() !== prompt.trim()) return null;
      return { code, key, label, borrowed, answer: answer.answer, url: answer.recording_url || answer.recordingUrl };
    }).filter(Boolean);
    const entries = toEntries(item.questions);
    const extra = {
      slot: item.slot, part: item.part, partLabels: item.partLabels, ownItem: true,
      merged: item.mergedQuestions?.length ? writingJob('aptis', item.id, toEntries(item.mergedQuestions)) : null
    };
    return item.skill === 'writing' ? writingJob('aptis', item.id, entries, extra) : speakingJob('aptis', item.id, entries, extra);
  });
}

function isClassRow(table, row) {
  return table === 'practice_results' && submissionKind(row.metadata) === 'homework';
}

export async function buildJobs(table, row) {
  let jobs;
  if (isClassRow(table, row)) {
    const { band, session_number: sessionNumber } = row.metadata;
    jobs = isAiSession(band, sessionNumber) ? buildClassJobs(row, await loadClassItems(band, sessionNumber)) : [];
  } else {
    jobs = table === 'vstep_results' ? buildVstepJobs(row) : buildPracticeJobs(row);
  }
  return jobs.filter((job) => Object.keys(job.keyByCode).length);
}

// Kết quả của đối tác → { overview, answers } để lưu. Bài Lớp Học bỏ hết band/điểm.
function toStoredResult(result, sentJob) {
  let job = sentJob;
  // Kết quả của bài gửi kiểu cũ (mọi câu gộp 1 đề, xem mergedQuestions ở classSessions.js).
  const { merged } = job;
  if (merged && (result?.parts || []).some((part) => (part?.tasks || []).some((task) => merged.keyByCode[task?.taskId]))) {
    job = { ...job, partLabels: null, texts: { ...job.texts, ...merged.texts }, keyByCode: { ...job.keyByCode, ...merged.keyByCode } };
  }
  const normalized = normalizeGradingResult(result, job);
  if (!job.ownItem) return normalized;
  // Đề Speaking của buổi chỉ có 1 Part → mọi nhận xét chung đều thuộc Part đó.
  if (job.part) normalized.overview.parts?.forEach((part) => { part.part = job.part; });
  const parts = job.part ? [job.part] : Object.keys(job.keyByCode).map((code) => Number(code.match(/^question(\d)/)?.[1]));
  const stored = withoutScores(normalized, new Set(parts));
  stored.overview.parts?.forEach((part) => {
    const label = job.partLabels?.[part.part];
    if (label) part.label = label;
  });
  return stored;
}

// practice_results lưu set_id = 'writingkey001'; đối tác cần id của bài trong bảng lessons.
async function resolveItemId(job) {
  if (job.ownItem || job.exam !== 'aptis' || job.skill !== 'writing') return String(job.itemId || '');
  const fileKey = String(job.itemId || '').trim();
  if (!/^[\w-]+$/.test(fileKey)) return '';
  const lesson = await selectFrom('lessons', {
    columns: 'id',
    filters: [{ column: 'part', value: 'writing' }, { column: 'file_path', value: `js/writing/${fileKey}.js` }],
    single: true
  });
  return lesson?.id || '';
}

// ---------- File ghi âm ----------

// Link ghi âm nằm trong dữ liệu trình duyệt gửi lên → chỉ tải file do chính web này lưu.
function ownRecordingUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (url.protocol !== 'https:' || !url.pathname.includes('/audio/speaking_submissions/')) return '';
  let storageHost = '';
  try { storageHost = new URL(process.env.R2_PUBLIC_BASE_URL || '').host; } catch { /* chưa cấu hình R2 */ }
  if (storageHost && url.host === storageHost) return url.href;
  const repoPath = `/${process.env.GITHUB_OWNER}/${process.env.GITHUB_REPO}/`;
  return url.host === 'raw.githubusercontent.com' && url.pathname.startsWith(repoPath) ? url.href : '';
}

// Nhận dạng theo nội dung file: tên file/mime lưu lúc ghi âm không phải lúc nào cũng đúng.
export function detectAudioType(bytes) {
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'audio/webm';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 4) === 'RIFF') return 'audio/wav';
  if (ascii(4, 8) === 'ftyp') return 'audio/mp4';
  if (ascii(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return '';
}

// → URL phía đối tác; '' = file hỏng/mất (bỏ qua câu này). Lỗi mạng → ném ra để thử lại sau.
async function transferRecording(rawUrl) {
  const url = ownRecordingUrl(rawUrl);
  if (!url) return '';
  const response = await fetch(url, { signal: AbortSignal.timeout(20 * 1000) });
  if (response.status === 404 || response.status === 410) return '';
  if (!response.ok) throw new Error(`Không tải được file ghi âm (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const contentType = detectAudioType(bytes);
  if (!contentType || bytes.length > MAX_RECORDING_BYTES) return '';
  try {
    return await uploadRecording(bytes, contentType);
  } catch (error) {
    if (error.code === 'invalid_recording') return '';
    throw error;
  }
}

// ---------- Gửi bài ----------

function externalId(table, rowId, slot, attempt) {
  return `mh-${table === 'vstep_results' ? 'v' : 'p'}-${rowId}-${slot}-${attempt}`;
}

async function sendJob(table, rowId, job, attempt) {
  const itemId = await resolveItemId(job);
  if (!itemId) throw new PartnerGradingError('Không xác định được mã đề', { status: 404, code: 'item_not_found' });

  let answers = job.texts;
  let note = job.note;
  if (job.skill === 'speaking') {
    const codes = Object.keys(job.recordings);
    if (codes.length > MAX_RECORDINGS) {
      throw new PartnerGradingError('Bài có quá nhiều file ghi âm', { status: 400, code: 'unsupported_content' });
    }
    const urls = await Promise.all(codes.map((code) => transferRecording(job.recordings[code])));
    answers = Object.fromEntries(codes.map((code, index) => [code, urls[index]]).filter(([, url]) => url));
    const missing = codes.length - Object.keys(answers).length;
    if (missing === codes.length) {
      throw new PartnerGradingError('Không đọc được file ghi âm', { status: 400, code: 'recording_unreadable' });
    }
    if (missing) note = `Có ${missing} file ghi âm không đọc được nên AI chưa chấm câu đó.`;
  }

  const created = await createGrading({
    externalId: externalId(table, rowId, job.slot, attempt),
    exam: job.exam,
    skill: job.skill,
    itemId,
    answers
  });
  return { id: created.id, note };
}

// 0h05 ngày hôm sau theo giờ Việt Nam (hạn mức của đối tác tính theo ngày VN).
export function nextVietnamDay(now) {
  const offset = 7 * 60 * 60 * 1000;
  const day = 24 * 60 * 60 * 1000;
  return (Math.floor((now + offset) / day) + 1) * day - offset + 5 * 60 * 1000;
}

function failureState(error, base, now) {
  const at = (time) => new Date(time).toISOString();
  const { status, code } = error;
  if (code === 'daily_limit_reached') return { ...base, status: 'limit', code, retry_after: at(nextVietnamDay(now)) };
  if (['item_not_found', 'unsupported_content', 'unknown_task'].includes(code)) {
    return { ...base, status: 'unsupported', code, retry_after: at(now + UNSUPPORTED_RETRY_MS) };
  }
  // 400/413/415: bài gửi không hợp lệ, gửi lại y nguyên cũng vô ích.
  const permanent = [400, 413, 415].includes(status) && code !== 'recording_expired';
  const reason = code || (status ? `http_${status}` : 'network');
  if (permanent || base.tries >= MAX_TRIES) return { ...base, status: 'failed', code: reason };
  return { ...base, status: 'error', code: reason, retry_after: at(now + ERROR_RETRY_MS) };
}

// Gửi 1 bài, trả trạng thái mới (không ném lỗi).
async function startJob(table, rowId, job, state) {
  let { attempt } = state;
  const { status: _status, attempt: _attempt, ...base } = state;
  const conflict = (error) => ['external_id_conflict', 'recording_used', 'recording_expired'].includes(error.code);
  try {
    let sent;
    try {
      sent = await sendJob(table, rowId, job, attempt);
    } catch (error) {
      if (!conflict(error)) throw error;
      attempt += 1;   // mã lượt chấm đã dùng cho nội dung khác → dùng mã mới
      sent = await sendJob(table, rowId, job, attempt);
    }
    return { ...base, attempt, status: 'queued', id: sent.id, ...(sent.note ? { note: sent.note } : {}) };
  } catch (error) {
    console.error('Gửi chấm AI lỗi:', table, rowId, job.slot, error.status || '', error.code || '', error.message);
    return failureState(error, { ...base, attempt }, Date.now());
  }
}

// ---------- Trạng thái ----------

function reached(iso, now) {
  const time = Date.parse(iso || '');
  return !Number.isFinite(time) || now >= time;
}

// force: bấm "Chấm lại" / "Chấm AI". Học viên chỉ được bấm chấm lại vài lần mỗi bài
// (hạn mức 200 bài/ngày dùng chung cho cả web); admin không giới hạn.
export function shouldStart(state, { now, force = false, isAdmin = false }) {
  if (!state?.status) return true;
  if (state.status === 'sending') return now - Date.parse(state.started_at || 0) > SENDING_STALE_MS;
  if (state.status === 'failed') return force && (isAdmin || (state.restarts || 0) < MAX_STUDENT_RESTARTS);
  if (['error', 'limit', 'unsupported'].includes(state.status)) {
    return (force && isAdmin) || reached(state.retry_after, now);
  }
  return false;
}

function sendingState(previous, skill, now, { force = false } = {}) {
  // Writing gửi lại cùng mã = nhận lại bài cũ (bài hỏng thì được chấm lại), không tốn thêm
  // lượt. Speaking phải tải file lại (URL mới = nội dung khác) nên cần mã mới.
  const expired = previous?.code === 'grading_not_found'
    || (previous?.id && now - Date.parse(previous.started_at || 0) > PARTNER_REQUEUE_MS);
  const bump = previous && (skill === 'speaking' || expired || previous.renew);
  const restarts = (previous?.restarts || 0) + (previous && force ? 1 : 0);
  return {
    status: 'sending',
    attempt: (previous?.attempt || 1) + (bump ? 1 : 0),
    tries: force ? 1 : (previous?.tries || 0) + 1,
    ...(restarts ? { restarts } : {}),
    started_at: new Date(now).toISOString()
  };
}

// Ghi cả metadata nhưng chỉ khi bài chưa bị nơi khác sửa từ lúc đọc (2 tab cùng mở, giáo
// viên vừa lưu điểm...). Trả false nếu không ghi được → người gọi đọc lại rồi tính tiếp.
async function saveMetadata(table, row, slot, metadata) {
  const same = (column, value) => (value === undefined || value === null
    ? { column, operator: 'is', value: 'null' }
    : { column, value });
  const before = isObject(row.metadata) ? row.metadata : {};
  const updated = await updateTable(table, [
    { column: 'id', value: row.id },
    same(`metadata->ai_grading->${slot}->>started_at`, before.ai_grading?.[slot]?.started_at),
    same(`metadata->ai_grading->${slot}->>status`, before.ai_grading?.[slot]?.status),
    same('metadata->>admin_graded_at', before.admin_graded_at)
  ], { metadata }, { columns: 'id' });
  return Array.isArray(updated) && updated.length > 0;
}

function withStates(row, states, extra = {}) {
  const metadata = isObject(row.metadata) ? row.metadata : {};
  return { ...metadata, ...extra, ai_grading: { ...(metadata.ai_grading || {}), ...states } };
}

function readRow(table, id) {
  return selectFrom(table, { filters: [{ column: 'id', value: id }], single: true });
}

// Gọi TRƯỚC khi lưu bài nộp: đánh dấu "đang gửi" luôn trong bản ghi để không phải ghi thêm
// một lượt. Đồng thời bỏ dữ liệu chấm do trình duyệt gửi lên (không để học viên tự chế).
// Không ném lỗi: không đọc được đề của buổi học thì vẫn lưu bài, chỉ là chưa gửi AI.
export async function withInitialGradingState(table, row) {
  const metadata = isObject(row.metadata) ? { ...row.metadata } : row.metadata;
  if (!isObject(metadata)) return row;
  ['ai_grading', 'ai_writing', 'ai_speaking'].forEach((key) => delete metadata[key]);
  const cleanRow = { ...row, metadata };
  if (!isPartnerGradingConfigured()) return cleanRow;
  const jobs = await buildJobs(table, cleanRow).catch((error) => {
    console.error('Không dựng được bài gửi AI:', table, error);
    return [];
  });
  if (jobs.length) {
    const now = Date.now();
    metadata.ai_grading = Object.fromEntries(jobs.map((job) => [job.slot, sendingState(null, job.skill, now)]));
  }
  return cleanRow;
}

// Gửi các bài đang ở trạng thái "đang gửi" của một bản ghi rồi lưu trạng thái mới.
async function runJobs(table, row, jobs) {
  if (!jobs.length) return {};
  const results = await Promise.all(jobs.map((job) => (
    startJob(table, row.id, job, row.metadata.ai_grading[job.slot])
  )));
  const states = Object.fromEntries(jobs.map((job, index) => [job.slot, results[index]]));
  if (await saveMetadata(table, row, jobs[0].slot, withStates(row, states))) return states;
  // Bài vừa được sửa ở nơi khác (vd giáo viên lưu điểm) → đọc lại rồi ghi thêm lần nữa.
  const fresh = await readRow(table, row.id);
  const owned = fresh && jobs.every((job) => (
    fresh.metadata?.ai_grading?.[job.slot]?.started_at === row.metadata.ai_grading[job.slot].started_at
  ));
  if (owned) await saveMetadata(table, fresh, jobs[0].slot, withStates(fresh, states));
  return states;
}

// Chạy nền sau khi lưu bài nộp (row = bản ghi vừa insert). Không bao giờ ném lỗi.
export function startGradingInBackground(req, table, row) {
  const pending = Object.values(row?.metadata?.ai_grading || {}).some((state) => state?.status === 'sending');
  if (!pending) return;
  const work = buildJobs(table, row)
    .then((jobs) => runJobs(table, row, jobs.filter((job) => row.metadata.ai_grading[job.slot])))
    .catch((error) => console.error('Gửi chấm AI nền lỗi:', table, row.id, error));
  if (typeof req.waitUntil === 'function') req.waitUntil(work);
}

async function startDueJobs(table, row, { force, isAdmin }) {
  const now = Date.now();
  const current = row.metadata?.ai_grading || {};
  const jobs = (await buildJobs(table, row)).filter((job) => {
    const state = current[job.slot];
    if (!shouldStart(state, { now, force, isAdmin })) return false;
    // Bài cũ đã được AI trước đây chấm đủ câu → giữ nguyên, trừ khi bấm chấm.
    const old = row.metadata?.[BUCKETS[job.skill]] || {};
    return Boolean(state) || force || !Object.values(job.keyByCode).every((key) => old[key]);
  });
  if (!jobs.length) return current;

  const sending = Object.fromEntries(jobs.map((job) => (
    [job.slot, sendingState(current[job.slot], job.skill, now, { force })]
  )));
  const metadata = withStates(row, sending);
  if (!await saveMetadata(table, row, jobs[0].slot, metadata)) {
    // Request khác vừa giành gửi bài này.
    return (await readRow(table, row.id))?.metadata?.ai_grading || current;
  }
  const states = await runJobs(table, { ...row, metadata }, jobs);
  return { ...metadata.ai_grading, ...states };
}

function hasFeedback({ overview, answers }) {
  return Object.keys(answers).length > 0 || overview.score !== undefined
    || Boolean(overview.summary || overview.parts?.length);
}

// Hỏi đối tác các bài đang chấm. Trả null nếu chưa bài nào xong (không ghi DB).
async function pollPending(states) {
  const finished = {};
  await Promise.all(Object.entries(states).map(async ([slot, state]) => {
    if (!PENDING.has(state?.status) || !state.id) return;
    try {
      const data = await fetchGrading(state.id);
      if (FINISHED.has(data?.status) || data?.status === 'failed') finished[slot] = data;
    } catch (error) {
      if (error.code === 'grading_not_found') finished[slot] = { status: 'failed', failureCode: error.code };
      else console.warn('Hỏi kết quả chấm AI lỗi:', state.id, error.status || '', error.message);
    }
  }));
  return Object.keys(finished).length ? finished : null;
}

async function saveFinished(table, id, finished) {
  for (let round = 0; round < 3; round += 1) {
    const row = await readRow(table, id);
    if (!row) return {};
    const current = row.metadata?.ai_grading || {};
    const jobs = await buildJobs(table, row);
    const states = {};
    const buckets = {};
    Object.entries(finished).forEach(([slot, data]) => {
      const state = current[slot];
      const job = jobs.find((item) => item.slot === slot);
      if (!PENDING.has(state?.status) || !job) return;   // tab khác đã lưu
      const { retry_after: _retry, code: _code, ...base } = state;
      const next = { ...base, status: data.status, finished_at: data.completedAt || new Date().toISOString() };
      if (data.failureCode) next.code = String(data.failureCode);
      const stored = data.result ? toStoredResult(data.result, job) : null;
      if (stored && hasFeedback(stored)) {
        const bucket = BUCKETS[job.skill];
        next.overview = stored.overview;
        buckets[bucket] = { ...(buckets[bucket] || row.metadata[bucket] || {}), ...stored.answers };
      } else if (data.status !== 'failed') {
        // "Xong" mà không có nhận xét nào (vd needs_review + invalid_feedback) → cho bấm chấm lại.
        // Gửi cùng mã chỉ nhận lại kết quả rỗng đó nên lần sau phải dùng mã mới (renew).
        Object.assign(next, { status: 'failed', code: next.code || 'no_feedback', renew: true });
      }
      states[slot] = next;
    });
    const slots = Object.keys(states);
    if (!slots.length) return current;
    if (await saveMetadata(table, row, slots[0], withStates(row, states, buckets))) return { ...current, ...states };
  }
  throw new Error('Không lưu được kết quả chấm AI, vui lòng thử lại');
}

// ---------- API dùng chung ----------

const LIGHT_COLUMNS = {
  practice_results: 'id,user_id,submission_kind:metadata->>submission_kind,band:metadata->>band,session_number:metadata->>session_number,ai_grading:metadata->ai_grading',
  vstep_results: 'id,user_id,ai_grading:metadata->ai_grading'
};

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

// action: 'ensure' (chưa gửi thì gửi, đang chấm thì hỏi kết quả) · 'check' (chỉ hỏi) ·
//         'start' (bấm nút: gửi cả bài lỗi / bài cũ đã có AI trước đây).
export async function getGrading({ table, resultId, user, action = 'ensure' }) {
  if (!isPartnerGradingConfigured()) throw httpError(503, 'Hệ thống chấm AI chưa được cấu hình trên máy chủ.');
  const light = await selectFrom(table, {
    columns: LIGHT_COLUMNS[table],
    filters: [{ column: 'id', value: resultId }],
    single: true
  });
  if (!light) throw httpError(404, 'Không tìm thấy kết quả');
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  if (!isAdmin && light.user_id !== user?.id) throw httpError(403, 'Bạn không có quyền xem bài này');
  const kind = submissionKind(light);
  const isClass = kind === 'homework';
  if (kind === 'aptis_test' || (isClass && !isAiSession(light.band, light.session_number))) {
    throw httpError(403, 'Bài này do giáo viên chấm, không dùng AI chấm.');
  }

  let states = light.ai_grading || {};
  // Bài Lớp Học nộp trước khi có AI: chỉ giáo viên bấm mới gửi (giữ hạn mức 200 bài/ngày).
  if (isClass && !isAdmin && !Object.keys(states).length) return { states: {}, answers: {} };
  const now = Date.now();
  const force = action === 'start';
  const needsStart = action !== 'check' && (
    !Object.keys(states).length || Object.values(states).some((state) => shouldStart(state, { now, force, isAdmin }))
  );
  if (needsStart) {
    const row = await readRow(table, resultId);
    if (row) states = await startDueJobs(table, row, { force, isAdmin });
  } else {
    const finished = await pollPending(states);
    if (finished) states = await saveFinished(table, resultId, finished);
  }

  const done = [...new Set(Object.keys(states).filter((slot) => FINISHED.has(states[slot]?.status)).map(skillOf))]
    .filter((skill) => BUCKETS[skill]);
  const answers = {};
  if (done.length) {
    const row = await selectFrom(table, {
      columns: done.map((skill) => `${skill}:metadata->${BUCKETS[skill]}`).join(','),
      filters: [{ column: 'id', value: resultId }],
      single: true
    });
    done.forEach((skill) => { answers[skill] = row?.[skill] || {}; });
  }
  return { states, answers };
}
