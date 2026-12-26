import { parseJsonBody } from './parseBody.js';
import { verifyUserRequest } from './auth.js';
import { getGrading } from './aiGradingJobs.js';

const ACTIONS = new Set(['ensure', 'check', 'start']);

// POST { resultId, action } → { success, states, answers } — xem aiGradingJobs.getGrading.
export function createAiGradingHandler(table) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    const auth = await verifyUserRequest(req);
    if (!auth.success) {
      return res.status(auth.status || 401).json({ error: auth.error || 'Unauthorized' });
    }
    try {
      const body = await parseJsonBody(req);
      const resultId = String(body?.resultId || '').trim();
      if (!resultId) return res.status(400).json({ error: 'Thiếu resultId' });
      const action = ACTIONS.has(body?.action) ? body.action : 'ensure';
      const grading = await getGrading({ table, resultId, user: auth.user, action });
      return res.status(200).json({ success: true, ...grading });
    } catch (error) {
      if (!error.status || error.status >= 500) console.error('Chấm AI lỗi:', table, error);
      return res.status(error.status || 500).json({ error: error.message || 'Không thể chấm AI bài này' });
    }
  };
}
