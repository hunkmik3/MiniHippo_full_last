import { verifyAdminRequest } from '../../_utils/auth.js';
import { selectFrom } from '../../_utils/supabase.js';
import { normalizeFlow, vstepSchemaErrorResponse } from '../_utils.js';

// view=summary: chỉ các cột để dựng bảng danh sách (không kéo bài viết, đáp án, ghi âm,
// ảnh giám thị) → trang admin phân trang lấy được HẾT bài. Xem chi tiết 1 bài: ?id=<uuid>.
const SUMMARY_COLUMNS = [
  'id', 'user_id', 'content_id', 'flow', 'content_title', 'total_score', 'max_score', 'manual_score', 'submitted_at',
  'session_number:metadata->vstep_session_number',
  'first_writing:metadata->writing_answers->0->part',
  'speaking_answers:metadata->speaking_answers'
].join(',');
const MAX_FULL_ROWS = 300;
const MAX_SUMMARY_ROWS = 1000; // Supabase trả tối đa 1000 dòng/lần

function summaryRow({ session_number, first_writing, speaking_answers, ...row }) {
  return {
    ...row,
    has_writing: first_writing !== null,
    has_speaking: Boolean(speaking_answers) && typeof speaking_answers === 'object' && Object.keys(speaking_answers).length > 0,
    metadata: { vstep_flow: row.flow, vstep_session_number: session_number }
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const adminCheck = await verifyAdminRequest(req);
  if (!adminCheck.success) {
    return res.status(adminCheck.status || 401).json({ error: adminCheck.error || 'Unauthorized' });
  }

  try {
    const summary = req.query.view === 'summary';
    const filters = [];
    if (req.query.id) filters.push({ column: 'id', value: req.query.id });
    if (req.query.flow) filters.push({ column: 'flow', value: normalizeFlow(req.query.flow) });
    if (req.query.userId) filters.push({ column: 'user_id', value: req.query.userId });
    if (req.query.studentId) filters.push({ column: 'student_id', value: req.query.studentId });
    if (req.query.contentId) filters.push({ column: 'content_id', value: req.query.contentId });
    const parsedLimit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), summary ? MAX_SUMMARY_ROWS : MAX_FULL_ROWS);

    const rows = await selectFrom('vstep_results', {
      ...(summary ? { columns: SUMMARY_COLUMNS } : {}),
      filters,
      // Thêm id để thứ tự cố định khi phân trang (vài bài trùng submitted_at).
      order: [{ column: 'submitted_at', asc: false }, { column: 'id', asc: false }],
      limit: parsedLimit,
      offset: Math.max(parseInt(req.query.offset, 10) || 0, 0)
    });
    const results = Array.isArray(rows) ? rows : [];

    return res.status(200).json({ results: summary ? results.map(summaryRow) : results });
  } catch (error) {
    const schema = vstepSchemaErrorResponse(error);
    if (schema) return res.status(schema.status).json(schema.body);
    console.error('vstep results list error:', error);
    return res.status(error.status || 500).json({
      error: error.message || 'Không thể tải kết quả VSTEP',
      details: error?.details || null
    });
  }
}
