import parseBody from '../_utils/parseBody.js';
import { insertInto, selectFrom } from '../_utils/supabase.js';
import { verifyUserRequest } from '../_utils/auth.js';
import { autoGradeWritingSubmission } from '../_utils/writingAutoGrade.js';
import { verifyTestToken } from '../_utils/testToken.js';

// Bài test Aptis (TEST CUỐI KHÓA / TEST KHÓA ÔN) — docs/APTIS_TEST_SPEC.md.
const APTIS_TEST_SECTIONS = new Set(['listening', 'reading', 'speaking', 'writing']);
const APTIS_TEST_CLOSE_GRACE_MS = 30 * 60 * 1000;   // nộp muộn tối đa 30 phút sau giờ đóng (đang làm dở)

function parseSessionNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.trunc(number);
}

// Bài test Aptis: học viên chỉ cần biết đã nộp thành công — không trả điểm tự tính
// hay đáp án đúng (key_review) về trình duyệt (giáo viên công bố kết quả sau).
function publicResult(row, isAdminSubmitter) {
  const kind = String(row?.metadata?.submission_kind || '').toLowerCase();
  if (isAdminSubmitter || kind !== 'aptis_test') return row;
  const md = row.metadata || {};
  return {
    id: row.id,
    practice_type: row.practice_type,
    submitted_at: row.submitted_at,
    metadata: { submission_kind: 'aptis_test', test_id: md.test_id, test_section: md.test_section }
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authResult = await verifyUserRequest(req, { requireDevice: true });
  if (!authResult.success) {
    return res
      .status(authResult.status || 401)
      .json({ error: authResult.error || 'Unauthorized' });
  }

  let body;
  try {
    body = await parseBody(req);
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Invalid JSON payload' });
  }

  const {
    practiceType,
    mode = 'set',
    setId,
    setTitle,
    totalScore,
    maxScore,
    durationSeconds,
    partScores,
    metadata
  } = body || {};

  if (!practiceType) {
    return res.status(400).json({ error: 'Thiếu loại bài luyện tập' });
  }

  const normalizedPracticeType = String(practiceType || '').trim().toLowerCase();
  let numericTotal = Number(totalScore) || 0;
  let numericMax = Number(maxScore) || 0;
  const numericDuration =
    typeof durationSeconds === 'number' && durationSeconds >= 0
      ? Math.round(durationSeconds)
      : null;
  let mergedMetadata = metadata && typeof metadata === 'object' ? { ...metadata } : metadata || null;

  // Map non-standard practice types to ones allowed by DB constraint.
  // DB only accepts: reading, listening, writing, speaking.
  // "homework" is a logical type used by Lớp Học module — persist the best
  // matching concrete type, plus tag metadata for admin filtering.
  const VALID_DB_TYPES = new Set(['reading', 'listening', 'writing', 'speaking']);
  let dbPracticeType = normalizedPracticeType;
  if (!VALID_DB_TYPES.has(dbPracticeType)) {
    // Prefer session_type in metadata if provided, else fall back to 'writing'.
    const hintedType = String(mergedMetadata?.session_type || '').trim().toLowerCase();
    dbPracticeType = VALID_DB_TYPES.has(hintedType) ? hintedType : 'writing';
    mergedMetadata = {
      ...(mergedMetadata && typeof mergedMetadata === 'object' ? mergedMetadata : {}),
      submission_kind: normalizedPracticeType,
      submitted_as: dbPracticeType
    };
  }

  try {
    const isHomeworkSubmission =
      normalizedPracticeType === 'homework' ||
      String(mergedMetadata?.submission_kind || '').toLowerCase() === 'homework';
    const isAdminSubmitter = String(authResult?.user?.role || '').toLowerCase() === 'admin';

    if (isHomeworkSubmission) {
      const sessionNumber = parseSessionNumber(mergedMetadata?.session_number);
      if (!setId || !sessionNumber) {
        return res.status(400).json({
          error: 'Thiếu class id hoặc số buổi khi nộp BTVN'
        });
      }

      const classSet = await selectFrom('practice_sets', {
        filters: [{ column: 'id', value: setId }],
        single: true
      });

      if (!classSet) {
        return res.status(404).json({ error: 'Không tìm thấy lớp học tương ứng' });
      }

      const logicalType = String(
        classSet?.data?.__practice_type || classSet?.type || ''
      ).toLowerCase();
      if (logicalType !== 'homework_class') {
        return res.status(400).json({
          error: 'Lớp được chọn không phải lớp homework hợp lệ.'
        });
      }

      // Học viên BẮT BUỘC đã được admin gán vào lớp này. Admin được bypass.
      if (!isAdminSubmitter) {
        const userAssignedClassId = String(
          authResult?.user?.assignedClassId || ''
        ).trim();
        if (!userAssignedClassId) {
          return res.status(403).json({
            error: 'Bạn chưa được gán vào lớp học nào. Vui lòng liên hệ admin.'
          });
        }
        if (userAssignedClassId !== String(setId)) {
          return res.status(403).json({
            error: 'Bạn không thuộc lớp này, không thể nộp bài.'
          });
        }
      }

      const sessions = Array.isArray(classSet?.data?.sessions) ? classSet.data.sessions : [];
      const session = sessions.find((item) => parseSessionNumber(item?.number) === sessionNumber);
      if (!session) {
        return res.status(400).json({ error: `Không tìm thấy dữ liệu deadline cho buổi ${sessionNumber}` });
      }

      const deadline = new Date(session.deadline);
      if (!Number.isNaN(deadline.getTime()) && Date.now() > deadline.getTime()) {
        return res.status(403).json({
          error: `Buổi ${sessionNumber} đã quá deadline, không thể nộp bài`
        });
      }
    }

    // Client gửi lại cùng 1 lượt nộp (thử lại sau lỗi mạng / bấm "Nộp lại") →
    // trả bản ghi đã có thay vì tạo bản trùng.
    const clientSubmissionId = typeof mergedMetadata?.client_submission_id === 'string'
      ? mergedMetadata.client_submission_id.trim().slice(0, 120)
      : '';
    if (clientSubmissionId) {
      mergedMetadata.client_submission_id = clientSubmissionId;
      const existing = await selectFrom('practice_results', {
        columns: 'id,user_id,practice_type,set_id,set_title,submitted_at,metadata',
        filters: [
          { column: 'user_id', value: authResult.user.id },
          { column: 'metadata->>client_submission_id', value: clientSubmissionId }
        ],
        limit: 1
      });
      if (Array.isArray(existing) && existing[0]) {
        return res.status(200).json({ success: true, duplicate: true, result: publicResult(existing[0], isAdminSubmitter) });
      }
    }

    // Bài test Aptis: phải có token mở khoá hợp lệ (đã nhập đúng mật khẩu), bài chưa
    // đóng quá hạn, và mỗi phần chỉ nộp 1 lần.
    if (String(mergedMetadata?.submission_kind || '').toLowerCase() === 'aptis_test') {
      const testId = String(mergedMetadata.test_id || setId || '');
      const section = String(mergedMetadata.test_section || '').toLowerCase();
      if (!APTIS_TEST_SECTIONS.has(section)) {
        return res.status(400).json({ error: 'Thiếu phần thi (listening/reading/speaking/writing).' });
      }
      if (normalizedPracticeType !== section) {
        return res.status(400).json({ error: 'Loại bài không khớp với phần thi.' });
      }
      if (!isAdminSubmitter) {
        const check = verifyTestToken(mergedMetadata.test_token, testId, authResult.user.id);
        if (!check.ok) return res.status(403).json({ error: check.error });
      }
      const test = await selectFrom('practice_sets', {
        columns: 'id,title,kind:data->>__practice_type,closes_at:data->>closes_at,test_kind:data->>test_kind',
        filters: [{ column: 'id', value: testId }],
        single: true
      });
      if (!test || test.kind !== 'aptis_test') return res.status(404).json({ error: 'Không tìm thấy bài test.' });
      const closesAt = Date.parse(test.closes_at || '');
      if (!isAdminSubmitter && Number.isFinite(closesAt) && Date.now() > closesAt + APTIS_TEST_CLOSE_GRACE_MS) {
        return res.status(403).json({ error: 'Bài test đã đóng, không nhận bài nộp nữa.' });
      }
      if (!isAdminSubmitter) {
        const done = await selectFrom('practice_results', {
          columns: 'id',
          filters: [
            { column: 'user_id', value: authResult.user.id },
            { column: 'metadata->>submission_kind', value: 'aptis_test' },
            { column: 'metadata->>test_id', value: testId },
            { column: 'metadata->>test_section', value: section }
          ],
          limit: 1
        });
        if (Array.isArray(done) && done[0]) {
          return res.status(409).json({ error: 'Bạn đã nộp phần này rồi.', result: done[0] });
        }
      }
      delete mergedMetadata.test_token;
      mergedMetadata.test_id = testId;
      mergedMetadata.test_section = section;
      mergedMetadata.test_kind = test.test_kind || mergedMetadata.test_kind || null;
      mergedMetadata.test_title = test.title || mergedMetadata.test_title || null;
      mergedMetadata.test_verified = true;
      // Lớp của học viên lúc nộp (server tự gắn) → trang admin lọc bài nộp theo lớp,
      // kể cả khi học viên chuyển lớp sau này.
      if (!isAdminSubmitter) mergedMetadata.class_id = authResult.user.assignedClassId || null;
    }

    if (normalizedPracticeType === 'writing') {
      // Writing auto-grading only provides correction hints. Official score and
      // band stay pending until admin review.
      numericTotal = 0;
      numericMax = 0;
    }

    // Lớp Học (BTVN) KHÔNG còn AI sửa lỗi tự động — giáo viên chấm & trả bài.
    // (Trước đây AI chạy TRƯỚC khi lưu nên AI chậm có thể làm hỏng cả lượt nộp.)
    // Bài test Aptis cũng do giáo viên chấm → không AI sửa lỗi khi nộp.
    const isAptisTestSubmission = String(mergedMetadata?.submission_kind || '').toLowerCase() === 'aptis_test';
    if (normalizedPracticeType === 'writing' && !isHomeworkSubmission && !isAptisTestSubmission) {
      const autoGrade = await autoGradeWritingSubmission({
        metadata: mergedMetadata || {},
        setTitle
      });

      if (autoGrade?.metadataPatch && typeof autoGrade.metadataPatch === 'object') {
        mergedMetadata = {
          ...(mergedMetadata && typeof mergedMetadata === 'object' ? mergedMetadata : {}),
          ...autoGrade.metadataPatch
        };
      }
    }

    const [record] = await insertInto('practice_results', [
      {
        user_id: authResult.user.id,
        practice_type: dbPracticeType,
        practice_mode: mode,
        // Bài test Aptis: luôn gắn set_id = id bài test (trang admin lọc bài nộp theo set_id).
        set_id: (isAptisTestSubmission ? (mergedMetadata.test_id || setId) : setId) || null,
        set_title: setTitle || null,
        total_score: numericTotal,
        max_score: numericMax,
        part_scores: partScores || null,
        duration_seconds: numericDuration,
        device_id: req.headers['x-device-id'] || req.headers['X-Device-Id'] || null,
        metadata: mergedMetadata || null
      }
    ]);

    return res.status(200).json({
      success: true,
      result: publicResult(record, isAdminSubmitter)
    });
  } catch (error) {
    console.error('practice_results submit error:', error);
    return res.status(error.status || 500).json({
      error: error.message || 'Không thể lưu kết quả luyện tập'
    });
  }
}







