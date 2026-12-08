// Bài test Aptis: TEST CUỐI KHÓA (Lớp học, theo band) + TEST KHÓA ÔN (Ôn thi, nhiều đợt).
// Hợp đồng dữ liệu: docs/APTIS_TEST_SPEC.md.
//   GET  /api/practice_sets/test-list[?kind=final|onthi]   danh sách bài học viên được thấy (tóm tắt)
//   POST /api/practice_sets/test-unlock  { id, password }   kiểm tra mật khẩu + lịch → đề đầy đủ + token
//   GET  /api/practice_sets/test-admin                       admin: nguyên bản ghi (cả mật khẩu)
import { selectFrom } from '../_utils/supabase.js';
import { verifyAdminRequest, verifyUserRequest } from '../_utils/auth.js';
import { parseJsonBody } from '../_utils/parseBody.js';
import { createTestToken, passwordMatches } from '../_utils/testToken.js';

export const APTIS_TEST_TYPE = 'aptis_test';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECTION_KEYS = ['listening', 'reading', 'speaking', 'writing'];
const DEFAULT_ANSWER_SECONDS = { 1: 30, 2: 45, 3: 45, 4: 120 };
const DEFAULT_PREP_SECONDS = { 1: 5, 2: 5, 3: 5, 4: 60 };

const viTime = (time) => new Date(time).toLocaleString('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric'
});

function toTime(value) {
  const t = Date.parse(value || '');
  return Number.isFinite(t) ? t : null;
}

// TEST CUỐI KHÓA gắn với các lớp cụ thể (data.class_ids). Rỗng = bài cũ, áp dụng cho
// mọi lớp cùng band (giữ cho bài tạo trước khi có chọn lớp).
export function classIdsOf(data) {
  return Array.isArray(data?.class_ids)
    ? [...new Set(data.class_ids.map((id) => String(id || '').trim()).filter((id) => UUID_RE.test(id)))]
    : [];
}

export function isAptisTest(set) {
  return String(set?.data?.__practice_type || '').toLowerCase() === APTIS_TEST_TYPE;
}

export function testStatus(data, now = Date.now()) {
  const opens = toTime(data?.opens_at);
  const closes = toTime(data?.closes_at);
  if (opens !== null && now < opens) return 'upcoming';
  if (closes !== null && now > closes) return 'closed';
  return 'open';
}

function speakingTotals(parts) {
  let questions = 0;
  let seconds = 0;
  (Array.isArray(parts) ? parts : []).forEach((p) => {
    const part = Number(p?.part) || 1;
    const qs = Array.isArray(p?.questions) ? p.questions.filter((q) => String(q?.prompt || q?.audio_url || '').trim()) : [];
    const prepDefault = Number.isFinite(Number(p?.prep_seconds)) ? Number(p.prep_seconds) : DEFAULT_PREP_SECONDS[part];
    const answerDefault = Number(p?.answer_seconds) || DEFAULT_ANSWER_SECONDS[part];
    if (part === 4) {
      if (qs.length) { questions += qs.length; seconds += prepDefault + answerDefault; }
      return;
    }
    qs.forEach((q) => {
      questions += 1;
      const prep = Number.isFinite(Number(q?.prep_seconds)) && q?.prep_seconds !== null && q?.prep_seconds !== '' ? Number(q.prep_seconds) : prepDefault;
      seconds += prep + (Number(q?.answer_seconds) || answerDefault);
    });
  });
  return { questions, seconds };
}

// Tóm tắt an toàn cho học viên: không mật khẩu, không nội dung đề.
export function testSummary(set, now = Date.now()) {
  const data = set?.data || {};
  const sections = data.sections || {};
  const sp = sections.speaking || {};
  const totals = speakingTotals(sp.parts);
  return {
    id: set.id,
    title: set.title,
    test_kind: data.test_kind === 'final' ? 'final' : 'onthi',
    band: data.band || null,
    enabled: data.enabled !== false,
    opens_at: data.opens_at || null,
    closes_at: data.closes_at || null,
    note: data.note || '',
    status: testStatus(data, now),
    // true = bài riêng của lớp học viên (trang Lớp học ưu tiên bài này hơn bài chung cả band).
    for_class: data.test_kind === 'final' && classIdsOf(data).length > 0,
    updated_at: set.updated_at || null,
    sections: {
      listening: { enabled: Boolean(sections.listening?.enabled && sections.listening?.set_id), minutes: Number(sections.listening?.minutes) || 0 },
      reading: { enabled: Boolean(sections.reading?.enabled && sections.reading?.set_id), minutes: Number(sections.reading?.minutes) || 0 },
      speaking: { enabled: Boolean(sp.enabled && totals.questions), part_count: (sp.parts || []).length, question_count: totals.questions, total_seconds: totals.seconds },
      writing: { enabled: Boolean(sections.writing?.enabled && sections.writing?.lesson), minutes: Number(sections.writing?.minutes) || 50 }
    }
  };
}

// Đề đầy đủ cho học viên đã mở khoá (bỏ mật khẩu).
function testFull(set, now = Date.now()) {
  const data = { ...(set.data || {}) };
  delete data.access_password;
  return { ...testSummary(set, now), data };
}

const norm = (v) => String(v || '').trim().toLowerCase();
const isClassroomUser = (user) => norm(user.course) === 'lớp học' || norm(user.course) === 'lop hoc' || norm(user.learningProgram) === 'classroom';
const isOnthiUser = (user) => ['aptis', 'lớp ôn thi', 'lop on thi'].includes(norm(user.course)) || norm(user.learningProgram) === 'aptis';

async function userBand(user) {
  const direct = String(user.band || '').toUpperCase();
  if (direct === 'B1' || direct === 'B2') return direct;
  if (!user.assignedClassId) return '';
  const cls = await selectFrom('practice_sets', {
    columns: 'id,band:data->>band',
    filters: [{ column: 'id', value: user.assignedClassId }],
    single: true
  }).catch(() => null);
  const band = String(cls?.band || '').toUpperCase();
  return band === 'B1' || band === 'B2' ? band : '';
}

// Học viên có được thấy / làm bài này không. → '' (được) hoặc lý do.
async function audienceProblem(set, user, bandCache) {
  if (user.role === 'admin') return '';
  const data = set.data || {};
  if (data.enabled === false) return 'Bài test chưa được mở cho học viên.';
  if (data.test_kind === 'final') {
    if (!isClassroomUser(user)) return 'Bài test này dành cho học viên Lớp học.';
    const classIds = classIdsOf(data);
    if (classIds.length) {
      // Bài riêng theo lớp: đúng lớp là đủ (lớp đã mang band).
      return classIds.includes(String(user.assignedClassId || '')) ? '' : 'Bài test này không dành cho lớp của bạn.';
    }
    const band = bandCache.value ?? (bandCache.value = await userBand(user));
    if (data.band && band && String(data.band).toUpperCase() !== band) return `Bài test này dành cho band ${data.band}.`;
    if (data.band && !band) return 'Tài khoản chưa có band — liên hệ admin.';
    return '';
  }
  if (!isOnthiUser(user)) return 'Bài test này dành cho học viên Ôn thi Aptis.';
  return '';
}

async function loadTests() {
  const rows = await selectFrom('practice_sets', {
    filters: [{ column: 'data->>__practice_type', value: APTIS_TEST_TYPE }],
    order: { column: 'created_at', asc: false }
  });
  return Array.isArray(rows) ? rows : [];
}

export async function testList(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const auth = await verifyUserRequest(req);
  if (!auth.success) return res.status(auth.status || 401).json({ error: auth.error || 'Unauthorized' });
  const user = auth.user;
  const kind = norm(req.query?.kind);
  try {
    const now = Date.now();
    const bandCache = {};
    const out = [];
    for (const set of await loadTests()) {
      const data = set.data || {};
      if (kind && (data.test_kind === 'final' ? 'final' : 'onthi') !== kind) continue;
      if (await audienceProblem(set, user, bandCache)) continue;
      const summary = testSummary(set, now);
      if (user.role === 'admin') summary.access_password = data.access_password || '';
      out.push(summary);
    }
    // Sắp: đang mở → sắp mở → đã đóng; trong nhóm theo giờ mở.
    const rank = { open: 0, upcoming: 1, closed: 2 };
    out.sort((a, b) => (rank[a.status] - rank[b.status])
      || ((toTime(a.opens_at) ?? 0) - (toTime(b.opens_at) ?? 0))
      || String(a.title).localeCompare(String(b.title), 'vi', { numeric: true }));
    return res.status(200).json({ tests: out });
  } catch (error) {
    console.error('aptis test-list error:', error);
    return res.status(error.status || 500).json({ error: error.message || 'Không tải được danh sách bài test' });
  }
}

export async function testUnlock(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const auth = await verifyUserRequest(req);
  if (!auth.success) return res.status(auth.status || 401).json({ error: auth.error || 'Unauthorized' });
  const user = auth.user;
  try {
    const body = (await parseJsonBody(req)) || {};
    const id = String(body.id || '').trim();
    if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Thiếu mã bài test.' });
    const set = await selectFrom('practice_sets', { filters: [{ column: 'id', value: id }], single: true });
    if (!set || !isAptisTest(set)) return res.status(404).json({ error: 'Không tìm thấy bài test.' });

    const problem = await audienceProblem(set, user, {});
    if (problem) return res.status(403).json({ error: problem });

    const data = set.data || {};
    if (user.role !== 'admin') {
      const status = testStatus(data);
      if (status === 'upcoming') return res.status(403).json({ error: `Bài test sẽ mở lúc ${viTime(toTime(data.opens_at))}.` });
      if (status === 'closed') return res.status(403).json({ error: `Bài test đã đóng lúc ${viTime(toTime(data.closes_at))}.` });
      if (!passwordMatches(body.password, data.access_password)) {
        return res.status(403).json({ error: 'Mật khẩu không đúng.' });
      }
    }
    const { token, expiresAt } = createTestToken(set.id, user.id);
    return res.status(200).json({ test: testFull(set), token, expires_at: expiresAt });
  } catch (error) {
    console.error('aptis test-unlock error:', error);
    return res.status(error.status || 500).json({ error: error.message || 'Không mở được bài test' });
  }
}

export async function testAdmin(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const auth = await verifyAdminRequest(req);
  if (!auth.success) return res.status(auth.status || 401).json({ error: auth.error || 'Unauthorized' });
  try {
    const now = Date.now();
    const [rows, classRows] = await Promise.all([
      loadTests(),
      // Danh sách lớp gọn (id, tên, band) để chọn lớp cho TEST CUỐI KHÓA và lọc bài nộp theo lớp.
      selectFrom('practice_sets', {
        columns: 'id,title,created_at,band:data->>band',
        filters: [{ column: 'data->>__practice_type', value: 'homework_class' }],
        order: { column: 'created_at', asc: false }
      })
    ]);
    const tests = rows.map((set) => ({ ...set, summary: testSummary(set, now) }));
    const classes = (Array.isArray(classRows) ? classRows : []).map((c) => ({
      id: c.id,
      title: c.title || '',
      band: String(c.band || '').toUpperCase() || null,
      created_at: c.created_at || null
    }));
    return res.status(200).json({ tests, classes });
  } catch (error) {
    console.error('aptis test-admin error:', error);
    return res.status(error.status || 500).json({ error: error.message || 'Không tải được bài test' });
  }
}

// list/get công khai: bản ghi aptis_test chỉ còn tóm tắt (không mật khẩu, không đề).
export function redactAptisTest(set) {
  if (!isAptisTest(set)) return set;
  const summary = testSummary(set);
  return { id: set.id, title: set.title, type: set.type, created_at: set.created_at, updated_at: set.updated_at,
    data: { __practice_type: APTIS_TEST_TYPE, test_kind: summary.test_kind, band: summary.band }, summary };
}

export { SECTION_KEYS };
