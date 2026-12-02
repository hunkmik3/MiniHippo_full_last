import { verifyUserRequest } from '../_utils/auth.js';
import { selectFrom } from '../_utils/supabase.js';

// Bài test Aptis (TEST CUỐI KHÓA / TEST KHÓA ÔN): giáo viên công bố kết quả.
// - Không bao giờ trả đáp án đúng (key_review) cho học viên: cùng một bài test
//   cuối khoá được dùng lại cho nhiều lớp/khoá sau.
// - Chưa chấm → ẩn luôn điểm tự tính.
function redactUngradedAptisTest(row) {
  const metadata = row?.metadata;
  if (!metadata || typeof metadata !== 'object') return row;
  if (String(metadata.submission_kind || '').toLowerCase() !== 'aptis_test') return row;
  const { key_review: _keyReview, test_token: _token, ...safeMetadata } = metadata;
  if (metadata.admin_graded_at) return { ...row, metadata: safeMetadata };
  return { ...row, total_score: null, part_scores: null, metadata: safeMetadata };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authResult = await verifyUserRequest(req, { requireDevice: false });
  if (!authResult.success) {
    return res
      .status(authResult.status || 401)
      .json({ error: authResult.error || 'Unauthorized' });
  }

  const { type, mode, submissionKind, limit = 100 } = req.query || {};

  try {
    const filters = [{ column: 'user_id', value: authResult.user.id }];
    if (type) {
      filters.push({ column: 'practice_type', value: type });
    }
    if (mode) {
      filters.push({ column: 'practice_mode', value: mode });
    }
    if (submissionKind) {
      filters.push({ column: 'metadata->>submission_kind', value: submissionKind });
    }

    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 300);

    const results = await selectFrom('practice_results', {
      filters,
      order: { column: 'submitted_at', asc: false },
      limit: parsedLimit
    });

    return res.status(200).json({ results: (results || []).map(redactUngradedAptisTest) });
  } catch (error) {
    console.error('practice_results my-list error:', error);
    return res.status(error.status || 500).json({
      error: error.message || 'Không thể tải lịch sử bài học'
    });
  }
}

