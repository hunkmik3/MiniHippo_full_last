// ===================================================================
// Kết nối API chấm Writing/Speaking của đối tác (Aptis + VSTEP).
//   - Lấy token (Basic Auth, dùng lại ~3 ngày), tải file ghi âm, gửi bài, hỏi kết quả.
//   - Chuẩn hoá kết quả của đối tác về 1 dạng chung cho giao diện MiniHippo.
// CHỈ chạy ở server: tài khoản nằm trong biến môi trường GRADING_API_URL,
// GRADING_API_USERNAME, GRADING_API_PASSWORD.
// ===================================================================

const REQUEST_TIMEOUT_MS = 25 * 1000;
const TOKEN_SAFETY_MS = 10 * 60 * 1000;   // bỏ token sớm hơn hạn 10 phút

let tokenCache = { account: '', value: '', expiresAt: 0 };

export class PartnerGradingError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.name = 'PartnerGradingError';
    this.status = status;
    this.code = code;
  }
}

function readConfig() {
  const clean = (value) => String(value || '').trim();
  return {
    url: clean(process.env.GRADING_API_URL).replace(/\/+$/, ''),
    username: clean(process.env.GRADING_API_USERNAME),
    password: clean(process.env.GRADING_API_PASSWORD)
  };
}

export function isPartnerGradingConfigured() {
  const { url, username, password } = readConfig();
  return Boolean(url && username && password);
}

async function send(url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new PartnerGradingError(`Không kết nối được hệ thống chấm AI (${error?.name || 'lỗi mạng'})`);
  }
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* lỗi hạ tầng trả HTML */ }
  if (!response.ok) {
    throw new PartnerGradingError(
      String(data?.detail || data?.title || `Hệ thống chấm AI trả lỗi HTTP ${response.status}`),
      { status: response.status, code: String(data?.code || '') }
    );
  }
  return data;
}

async function getToken(config, { fresh = false } = {}) {
  const account = `${config.url}|${config.username}`;
  if (!fresh && tokenCache.account === account && tokenCache.value && Date.now() < tokenCache.expiresAt) {
    return tokenCache.value;
  }
  const basic = Buffer.from(`${config.username}:${config.password}`, 'utf8').toString('base64');
  const data = await send(`${config.url}/token`, { method: 'POST', headers: { Authorization: `Basic ${basic}` } });
  if (!data?.accessToken) throw new PartnerGradingError('Hệ thống chấm AI không trả token');
  const lifetimeMs = (Number(data.expiresIn) || 0) * 1000;
  tokenCache = { account, value: data.accessToken, expiresAt: Date.now() + Math.max(0, lifetimeMs - TOKEN_SAFETY_MS) };
  return data.accessToken;
}

async function call(method, path, { body, contentType } = {}) {
  const config = readConfig();
  const request = (token) => send(`${config.url}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(contentType ? { 'Content-Type': contentType } : {}) },
    body
  });
  try {
    return await request(await getToken(config));
  } catch (error) {
    if (error.status !== 401) throw error;
    // Token hết hạn / bị thu hồi → xin token mới đúng 1 lần.
    return request(await getToken(config, { fresh: true }));
  }
}

// → URL file ghi âm (hạn 24 giờ, mỗi URL chỉ dùng cho 1 câu của 1 bài).
export async function uploadRecording(bytes, contentType) {
  const data = await call('POST', '/recordings', { body: bytes, contentType });
  if (!data?.url) throw new PartnerGradingError('Hệ thống chấm AI không nhận file ghi âm');
  return data.url;
}

export async function createGrading(payload) {
  const data = await call('POST', '/gradings', { body: JSON.stringify(payload), contentType: 'application/json' });
  if (!data?.id) throw new PartnerGradingError('Hệ thống chấm AI không trả mã bài chấm');
  return data;
}

export function fetchGrading(id) {
  return call('GET', `/gradings/${encodeURIComponent(id)}`);
}

// ---------- Chuẩn hoá kết quả ----------

const MAX_CORRECTIONS = 60;

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function textList(value) {
  return (Array.isArray(value) ? value : []).map(text).filter(Boolean);
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// Bỏ trường rỗng để metadata gọn (lịch sử bài học tải cả trăm bài một lần).
function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => (
    value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && !value.length)
  )));
}

function normalizeCorrections(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_CORRECTIONS)
    .map((item) => compact({
      original: text(item?.quote),
      corrected: text(item?.suggestion),
      explanation: text(item?.explanation),
      kind: text(item?.kind)
    }))
    .filter((item) => item.original || item.corrected);
}

function normalizeCriteria(list, keyField = 'key') {
  return (Array.isArray(list) ? list : [])
    .map((item) => compact({ key: text(item?.[keyField]), score: numberOrNull(item?.score), comment: text(item?.comment) }))
    .filter((item) => item.key && (item.comment || item.score !== undefined));
}

// Bài gốc + danh sách lỗi → "... {-sai-}{+đúng+} ..." để tô đỏ/xanh ngay trong bài.
// Chỉ chèn lỗi thật (kind = error hoặc không ghi); gợi ý viết hay hơn nằm ở danh sách.
export function buildDiffText(original, corrections) {
  const source = String(original || '');
  const marks = [];
  for (const item of corrections || []) {
    if (!item.original || !item.corrected || item.kind === 'improvement') continue;
    let from = source.indexOf(item.original);
    while (from !== -1) {
      const start = from;
      const end = start + item.original.length;
      if (!marks.some((mark) => start < mark.end && end > mark.start)) {
        marks.push({ start, end, corrected: item.corrected });
        break;
      }
      from = source.indexOf(item.original, start + 1);
    }
  }
  if (!marks.length) return '';
  let cursor = 0;
  let output = '';
  marks.sort((a, b) => a.start - b.start).forEach((mark) => {
    output += `${source.slice(cursor, mark.start)}{-${source.slice(mark.start, mark.end)}-}{+${mark.corrected}+}`;
    cursor = mark.end;
  });
  return output + source.slice(cursor);
}

function buildTaskGrading(task, { corrections, answer }) {
  const fixes = normalizeCorrections(corrections);
  const transcript = text(task?.transcript);
  return compact({
    source: 'partner',
    score: numberOrNull(task?.score),
    feedback: text(task?.summary) || text(task?.feedback),
    criteria: normalizeCriteria(task?.criteria),
    strengths: textList(task?.strengths),
    improvements: textList(task?.improvements),
    corrections: fixes,
    diffText: buildDiffText(answer || transcript, fixes),
    transcript,
    sampleAnswer: text(task?.modelAnswer)
  });
}

const APTIS_PART_NOTES = [
  'scoreReason', 'taskFulfilment', 'language', 'organisation', 'grammar', 'vocabulary',
  'pronunciation', 'fluencyCohesion', 'nextStep'
];

function buildAptisPart(partNumber, status, feedback) {
  return compact({
    part: numberOrNull(partNumber),
    status: text(status),
    score: numberOrNull(feedback?.score),
    maxScore: numberOrNull(feedback?.maxScore),
    summary: text(feedback?.summary),
    ...Object.fromEntries(APTIS_PART_NOTES.map((key) => [key, text(feedback?.[key])])),
    priorities: textList(feedback?.priorities)
  });
}

// job: { exam, skill, keyByCode: { mã câu đối tác → khoá câu của mình }, texts: { mã câu → bài viết } }
// → { overview, answers: { khoá câu của mình → grading } }
export function normalizeGradingResult(result, job) {
  const answers = {};
  const addTask = (task, corrections) => {
    const code = text(task?.taskId);
    const key = job.keyByCode[code];
    if (key === undefined) return;
    answers[key] = buildTaskGrading(task, { corrections, answer: job.texts?.[code] });
  };

  if (job.exam === 'vstep') {
    (result?.tasks || []).forEach((task) => addTask(task, task?.corrections));
    return {
      answers,
      overview: compact({
        score: numberOrNull(result?.score),
        maxScore: 10,
        level: text(result?.referenceLevel),
        summary: text(result?.summary),
        priorities: textList(result?.priorities),
        criteria: normalizeCriteria(result?.criteria)
      })
    };
  }

  const parts = [];
  if (job.skill === 'writing') {
    (result?.parts || []).forEach((part) => {
      parts.push(buildAptisPart(part?.part, part?.status, part));
      (part?.tasks || []).forEach((task) => addTask(task, (part?.corrections || [])
        .filter((item) => item?.taskId === task?.taskId)));
    });
  } else {
    (result?.units || []).forEach((unit) => {
      parts.push(buildAptisPart(unit?.partNumber, unit?.status, unit?.feedback));
      (unit?.feedback?.tasks || []).forEach((task) => addTask(task, task?.corrections));
    });
  }
  return {
    answers,
    overview: compact({
      score: numberOrNull(result?.overview?.estimatedScore),
      maxScore: 50,
      level: text(result?.overview?.estimatedCefr),
      summary: text(result?.overview?.summary),
      priorities: textList(result?.overview?.priorities),
      criteria: normalizeCriteria(result?.overview?.skills, 'criterion'),
      parts
    })
  };
}

// ---------- Bài Lớp Học: chỉ giữ nhận xét + sửa lỗi, không band, không điểm ----------

// Đối tác hay viết band/điểm ngay trong lời nhận xét ("mức B1", "Điểm 3/5") → bỏ cả câu đó.
// "4/5 câu trả lời đúng" là đếm câu, không phải điểm → giữ.
const SCORE_PATTERNS = [
  /(?<![\p{L}\p{N}'’"])(?:pre-)?(?:A[012]|B[12]|C[12])(?![\p{L}\p{N}])/u,
  /(?<!\p{L})(?:band|CEFR|below_b1)(?!\p{L})/iu,
  /\d+(?:[.,]\d+)?\s*\/\s*\d+(?!\s*(?:câu|ý|phần|email|bức|hình|part))/iu,
  /(?<!\p{L})điểm\s*(?:số|chính|tổng|ước tính|tối đa|là|:|phần này)*\s*\d/iu,
  /\d\s*điểm(?!\p{L})/iu,
  /(?<!\p{L})(?:cho|được|đạt|mất|trừ|thang|chấm|lên|tăng|số|mức|nâng)\s+điểm(?!\s+(?:tốt|mạnh|yếu|nhấn|chung))(?!\p{L})/iu
];

export function withoutScoreTalk(value) {
  return String(value || '').split(/(?<=[.!?;])\s+|\n+/)
    .filter((sentence) => !SCORE_PATTERNS.some((pattern) => pattern.test(sentence)))
    .join(' ').trim().replace(/;$/, '.');
}

// Đề của buổi học đã đủ câu hỏi nhưng chỉ có vài Part → câu than "thiếu ngữ cảnh" không giúp gì học viên.
const NO_CONTEXT = /(?:thiếu|chưa đủ|không đủ)\s+(?:\S+\s+)?ngữ cảnh|ngữ cảnh(?:\s+\S+){0,3}\s+(?:chưa|không)\s+(?:đầy\s+)?đủ/iu;

function classComment(value) {
  return withoutScoreTalk(value).split(/(?<=[.!?;])\s+/).filter((sentence) => !NO_CONTEXT.test(sentence))
    .join(' ').replace(/;$/, '.');
}

const cleanList = (list) => (list || []).map(classComment).filter(Boolean);

// answeredParts: các Part học viên có làm trong đề này. Đề của buổi học thường chỉ có vài Part
// nên nhận xét kiểu "Part 1 để trống" là vô nghĩa → bỏ.
export function withoutScores({ overview = {}, answers = {} }, answeredParts) {
  const aboutMissingPart = (value) => [...String(value).matchAll(/(?:part|phần)\s*([1-4])/gi)]
    .some((match) => !answeredParts.has(Number(match[1])));
  const parts = (overview.parts || []).filter((part) => answeredParts.has(part.part)).map((part) => compact({
    part: part.part,
    summary: classComment(part.summary),
    ...Object.fromEntries(APTIS_PART_NOTES.filter((key) => key !== 'scoreReason')
      .map((key) => [key, classComment(part[key])])),
    priorities: cleanList(part.priorities)
  })).filter((part) => Object.keys(part).length > 1);
  return {
    overview: compact({
      priorities: cleanList(overview.priorities).filter((item) => !aboutMissingPart(item)),
      parts
    }),
    answers: Object.fromEntries(Object.entries(answers).map(([key, grading]) => {
      const { score: _score, criteria: _criteria, ...rest } = grading;
      return [key, compact({
        ...rest,
        feedback: classComment(rest.feedback),
        strengths: cleanList(rest.strengths),
        improvements: cleanList(rest.improvements),
        corrections: (rest.corrections || []).map((item) => compact({ ...item, explanation: classComment(item.explanation) }))
      })];
    }).filter(([, grading]) => Object.keys(grading).some((key) => key !== 'source')))
  };
}
