import { createAiGradingHandler } from '../_utils/aiGradingEndpoint.js';

// POST /api/practice_results/ai-grade — chấm AI bài Writing/Speaking Aptis ôn thi.
export default createAiGradingHandler('practice_results');
