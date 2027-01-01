// GET /api/practice_sets/demo-set?id=<uuid>&key=...
//   → nội dung đầy đủ của 1 bộ đề Aptis (Reading / Listening / Speaking)
//
// Trả được MỌI bộ đề là bài học Aptis (đúng những gì catalog liệt kê). Dữ liệu
// nội bộ cùng bảng (lớp học, nội dung buổi học, bộ Key của Lớp Học...) trả 404
// như thể không tồn tại.
//
// Trả nguyên data của bộ đề như trang thi đang dùng (gồm cả đáp án).

import { selectFrom } from '../_utils/supabase.js';
import { findClassItem, parseClassItemId } from '../_utils/classSessions.js';
import {
  demoGuard,
  resolveSkill,
  isAptisLessonSet,
  cached,
  CONTENT_TTL_MS
} from './_shared.js';

// Đề Speaking của Lớp Học (buổi 4–7), cùng dạng với bộ đề "học theo câu hỏi".
async function loadClassSet(id) {
  const item = await findClassItem(id, 'speaking');
  return item && { id: item.id, title: item.title, type: 'speaking', description: '', data: item.data };
}

async function loadSet(id) {
  const set = await selectFrom('practice_sets', {
    filters: [{ column: 'id', value: id }],
    single: true
  });
  if (!set || !isAptisLessonSet(set)) return null;
  return set;
}

export default async function handler(req, res) {
  if (demoGuard(req, res).done) return;

  const id = String(req.query?.id || '').trim();
  if (!id) {
    return res.status(400).json({ error: 'Thiếu tham số id' });
  }

  try {
    const set = parseClassItemId(id)
      ? await loadClassSet(id)
      : await cached(`set:${id}`, CONTENT_TTL_MS, () => loadSet(id));
    if (!set) {
      return res.status(404).json({ error: 'Không tìm thấy bộ đề' });
    }

    return res.status(200).json({
      set,
      skill: resolveSkill(set),
      demo: true
    });
  } catch (error) {
    console.error('demo set error:', error);
    return res.status(500).json({ error: 'Không tải được bộ đề.' });
  }
}
