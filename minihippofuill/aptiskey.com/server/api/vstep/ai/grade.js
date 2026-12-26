import { createAiGradingHandler } from '../../_utils/aiGradingEndpoint.js';

// POST /api/vstep/ai/grade — chấm AI bài Writing/Speaking VSTEP.
export default createAiGradingHandler('vstep_results');
