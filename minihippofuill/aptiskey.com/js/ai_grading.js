// ===================================================================
// Hiển thị kết quả chấm AI (Writing/Speaking) — dùng chung cho Lịch sử bài học,
// Lịch sử VSTEP và các trang admin.
//
// Trang gọi chèn chỗ trống vào HTML của mình rồi gọi mount():
//   AiGrading.overviewSlot('writing')        điểm ước tính + nhận xét chung + trạng thái
//   AiGrading.answerSlot('writing', key)     nhận xét từng câu
//   AiGrading.mount(root, { api, result, auto, keepOthers })
// auto = true: chưa chấm thì gửi chấm luôn. auto = false (admin): hiện nút "Chấm AI".
// keepOthers = true: không dừng các bài đang theo dõi khác (1 khung có nhiều bài nộp).
// Đối tác chấm 1–6 phút nên trang tự hỏi lại 10 giây/lần khi đang mở.
//
// BTVN Lớp Học (buổi 4–7): AI chỉ nhận xét + sửa lỗi, không hiện band/điểm. Một bài nộp có
// thể gửi thành nhiều phần → trạng thái nằm ở ai_grading.writing, .writing_2, ...
// ===================================================================
(() => {
    const ENDPOINTS = {
        practice: '/api/practice_results/ai-grade',
        vstep: '/api/vstep/ai/grade'
    };
    // Các buổi Lớp Học có AI nhận xét (giống server/api/_utils/classSessions.js).
    const CLASS_AI_SESSIONS = [4, 5, 6, 7];
    const BUCKETS = { writing: 'ai_writing', speaking: 'ai_speaking' };
    const FINISHED = ['completed', 'needs_review'];
    const POLL_MS = 10 * 1000;
    const MAX_POLL_MS = 20 * 60 * 1000;

    const LABELS = {
        task_fulfilment: 'Đáp ứng yêu cầu đề',
        task: 'Đáp ứng yêu cầu đề',
        taskFulfilment: 'Đáp ứng yêu cầu đề',
        organisation: 'Bố cục, liên kết ý',
        cohesion_register: 'Liên kết ý, văn phong',
        discourse_management: 'Phát triển ý',
        vocabulary: 'Từ vựng',
        grammar: 'Ngữ pháp',
        language: 'Ngôn ngữ',
        pronunciation: 'Phát âm',
        fluency: 'Độ trôi chảy',
        fluencyCohesion: 'Độ trôi chảy, liên kết ý',
        scoreReason: 'Lý do cho điểm',
        nextStep: 'Nên luyện tiếp'
    };
    const PART_NOTES = ['scoreReason', 'taskFulfilment', 'grammar', 'vocabulary', 'language',
        'pronunciation', 'fluencyCohesion', 'organisation', 'nextStep'];

    function escapeHtml(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function multiline(value) {
        return escapeHtml(value).replace(/\r?\n/g, '<br>');
    }

    function authHeaders() {
        const headers = { 'Content-Type': 'application/json' };
        if (typeof window.buildAuthorizedHeaders === 'function') return window.buildAuthorizedHeaders(headers);
        const token = typeof getAuthToken === 'function' ? getAuthToken() : localStorage.getItem('auth_token');
        const withToken = { ...headers, Authorization: `Bearer ${token || ''}` };
        return typeof buildDeviceHeaders === 'function' ? buildDeviceHeaders(withToken) : withToken;
    }

    // ---------- Nhận xét từng câu ----------

    const DEL = 'background:#fde8e8;color:#c0392b;text-decoration:line-through;border-radius:2px;padding:0 2px;';
    const INS = 'background:#e6f7ec;color:#1e7e34;text-decoration:underline;border-radius:2px;padding:0 2px;';

    function renderDiff(diffText) {
        return escapeHtml(diffText)
            .replace(/\{-([\s\S]*?)-\}/g, `<del style="${DEL}">$1</del>`)
            .replace(/\{\+([\s\S]*?)\+\}/g, ` <ins style="${INS}">$1</ins>`)
            .replace(/\r?\n/g, '<br>');
    }

    function renderList(title, items, color) {
        if (!Array.isArray(items) || !items.length) return '';
        return `<div class="small mt-2"><strong style="color:${color};">${title}</strong>
            <ul class="mb-0 ps-3">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`;
    }

    function renderCriteria(criteria) {
        if (!Array.isArray(criteria) || !criteria.length) return '';
        return `<details class="mt-2"><summary class="small fw-semibold">Nhận xét theo tiêu chí</summary>
            ${criteria.map((item) => `
                <div class="small py-1 border-bottom">
                    <strong>${escapeHtml(LABELS[item.key] || item.key)}${item.score === undefined ? '' : `: ${escapeHtml(item.score)}/10`}</strong>
                    ${item.comment ? `<div class="text-muted">${escapeHtml(item.comment)}</div>` : ''}
                </div>`).join('')}</details>`;
    }

    // grading: dạng của aiGradingJobs, hoặc dạng cũ (AI trước đây) đã lưu trong bài.
    function renderAnswer(grading) {
        if (!grading) return '';
        const corrections = Array.isArray(grading.corrections) ? grading.corrections : [];
        const errors = corrections.filter((item) => item.kind !== 'improvement').length;
        const countLabel = [errors && `${errors} lỗi`, corrections.length - errors && `${corrections.length - errors} gợi ý`]
            .filter(Boolean).join(', ');
        const sample = grading.improvedVersion || grading.sampleAnswer;
        return `
            <div class="p-2 border rounded mt-2 text-start" style="background:#f6f9ff;">
                <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
                    <span class="badge bg-primary"><i class="bi bi-robot me-1"></i>AI nhận xét${errors ? ` — ${errors} lỗi` : ''}</span>
                    ${grading.source === 'partner' && grading.score !== undefined
                        ? `<span class="badge bg-light text-dark border">Ước tính ${escapeHtml(grading.score)}/10</span>` : ''}
                </div>
                ${grading.transcript ? `
                    <details class="mb-1" ${grading.diffText ? '' : 'open'}><summary class="small fw-semibold">AI nghe được</summary>
                    <div class="p-2 bg-white border rounded small mt-1">${multiline(grading.transcript)}</div></details>` : ''}
                ${grading.diffText ? `
                    <div class="small fw-semibold mt-1">Bài sửa lỗi (đỏ = sai, xanh = sửa đúng):</div>
                    <div class="p-2 bg-white border rounded small" style="line-height:1.8;">${renderDiff(grading.diffText)}</div>` : ''}
                ${grading.feedback ? `<div class="small mt-2"><strong>Nhận xét:</strong> ${multiline(grading.feedback)}</div>` : ''}
                ${renderList('Điểm tốt', grading.strengths, '#1e7e34')}
                ${renderList('Cần cải thiện', grading.improvements, '#b35c00')}
                ${corrections.length ? `
                    <details class="mt-2"><summary class="small fw-semibold">Danh sách sửa & giải thích (${countLabel})</summary>
                    ${corrections.map((item) => `
                        <div class="small py-1 border-bottom">
                            <del style="color:#c0392b;">${escapeHtml(item.original)}</del>
                            → <ins style="color:#1e7e34;text-decoration:underline;">${escapeHtml(item.corrected)}</ins>
                            ${item.kind === 'improvement' ? '<span class="badge bg-light text-dark border ms-1">gợi ý viết hay hơn</span>' : ''}
                            ${item.explanation ? `<div class="text-muted">${escapeHtml(item.explanation)}</div>` : ''}
                        </div>`).join('')}</details>` : ''}
                ${renderCriteria(grading.source === 'partner' ? grading.criteria : null)}
                ${sample ? `
                    <details class="mt-2"><summary class="small fw-semibold">Bài mẫu tham khảo</summary>
                    <div class="p-2 bg-white border rounded small mt-1" style="white-space:pre-wrap;">${escapeHtml(sample)}</div></details>` : ''}
            </div>`;
    }

    // ---------- Điểm ước tính + trạng thái ----------

    function levelText(level) {
        return level === 'below_b1' ? 'Dưới B1' : level;
    }

    function renderPart(part, open) {
        const notes = PART_NOTES.filter((key) => part[key]);
        const score = part.score === undefined ? 'chưa đủ căn cứ chấm điểm' : `${part.score}/${part.maxScore}`;
        return `
            <details class="mt-1 border rounded bg-white px-2 py-1" ${open ? 'open' : ''}>
                <summary class="small"><strong>Part ${escapeHtml(part.part)}</strong> — ${escapeHtml(score)}</summary>
                ${part.summary ? `<div class="small mt-1">${multiline(part.summary)}</div>` : ''}
                ${notes.map((key) => `<div class="small mt-1"><strong>${LABELS[key]}:</strong> ${multiline(part[key])}</div>`).join('')}
                ${renderList('Nên ưu tiên', part.priorities, '#b35c00')}
            </details>`;
    }

    function renderOverview(state) {
        const overview = state.overview || {};
        const parts = Array.isArray(overview.parts) ? overview.parts : [];
        const badges = [
            overview.score !== undefined
                ? `<span class="badge bg-primary fs-6">${escapeHtml(overview.score)}/${escapeHtml(overview.maxScore)}</span>` : '',
            overview.level ? `<span class="badge bg-info text-dark fs-6">${escapeHtml(levelText(overview.level))}</span>` : ''
        ].join(' ');
        return `
            <div class="p-3 border rounded mb-2 text-start" style="background:#f6f9ff;">
                <div class="d-flex flex-wrap align-items-center gap-2">
                    <strong><i class="bi bi-robot me-1"></i>Điểm AI ước tính</strong>
                    ${badges || '<span class="small text-muted">AI chưa đủ căn cứ để cho điểm tổng.</span>'}
                </div>
                ${state.status === 'needs_review' ? '<div class="small mt-1" style="color:#b35c00;">AI chưa đủ căn cứ để chấm trọn vẹn bài này, bạn tham khảo phần nhận xét bên dưới.</div>' : ''}
                ${state.note ? `<div class="small mt-1" style="color:#b35c00;">${escapeHtml(state.note)}</div>` : ''}
                ${overview.summary ? `<div class="small mt-2">${multiline(overview.summary)}</div>` : ''}
                ${renderList('Nên ưu tiên', overview.priorities, '#b35c00')}
                ${renderCriteria(overview.criteria && overview.criteria.some((item) => item.score !== undefined) ? overview.criteria : null)}
                ${parts.length ? `<div class="mt-2">${parts.map((part) => renderPart(part, parts.length === 1)).join('')}</div>` : ''}
                <div class="small text-muted mt-2">Điểm do dịch vụ AI ước tính để luyện tập, không phải điểm chính thức.</div>
            </div>`;
    }

    // Lớp Học: gộp nhận xét của mọi phần đã xong vào 1 khung, không có điểm/band.
    function renderComments(states) {
        const seen = {};
        const parts = states.flatMap((state) => state.overview?.parts || []).sort((a, b) => a.part - b.part).map((part) => {
            seen[part.part] = (seen[part.part] || 0) + 1;
            // Part có nhiều câu được gửi thành nhiều đề: label = 'câu 6–9'.
            const which = part.label || (seen[part.part] > 1 ? `bài ${seen[part.part]}` : '');
            const title = `Part ${escapeHtml(part.part)}${which ? ` (${escapeHtml(which)})` : ''}`;
            const notes = PART_NOTES.filter((key) => part[key]);
            return `
                <div class="mt-2 border rounded bg-white px-2 py-1">
                    <div class="small"><strong>${title}</strong></div>
                    ${part.summary ? `<div class="small mt-1">${multiline(part.summary)}</div>` : ''}
                    ${notes.map((key) => `<div class="small mt-1"><strong>${LABELS[key]}:</strong> ${multiline(part[key])}</div>`).join('')}
                    ${renderList('Nên ưu tiên', part.priorities, '#b35c00')}
                </div>`;
        });
        const priorities = [...new Set(states.flatMap((state) => state.overview?.priorities || []))];
        return `
            <div class="p-3 border rounded mb-2 text-start" style="background:#f6f9ff;">
                <strong><i class="bi bi-robot me-1"></i>AI nhận xét chung</strong>
                ${states.filter((state) => state.note).map((state) => `<div class="small mt-1" style="color:#b35c00;">${escapeHtml(state.note)}</div>`).join('')}
                ${renderList('Nên ưu tiên', priorities, '#b35c00')}
                ${parts.join('')}
                <div class="small text-muted mt-2">AI sửa lỗi và góp ý để bạn tham khảo, giáo viên vẫn là người đánh giá bài. Xem chi tiết ở từng câu bên dưới.</div>
            </div>`;
    }

    const SPINNER = '<span class="spinner-border spinner-border-sm me-1"></span>';

    function box(html, icon = '<i class="bi bi-robot me-1"></i>') {
        return `<div class="p-2 border rounded mb-2 small text-start" style="background:#f8f9fa;">${icon}${html}</div>`;
    }

    function button(label) {
        return `<button type="button" class="btn btn-sm btn-outline-primary ms-2" data-ai-start>${label}</button>`;
    }

    // Trạng thái chưa có kết quả → câu thông báo.
    function renderStatus(state, { auto, hasOldGrading, commentsOnly, partial }) {
        const status = state?.status;
        if (commentsOnly) return renderCommentStatus(state, auto, partial);
        if (['sending', 'queued', 'processing'].includes(status)) {
            return box('AI đang chấm bài, thường mất 1–6 phút (đông bài sẽ lâu hơn). Có thể đóng trang, mở lại sau vẫn xem được.', SPINNER);
        }
        if (status === 'error') return box('Chưa gửi được bài sang hệ thống chấm AI, đang tự thử lại...', SPINNER);
        const adminButton = auto ? '' : button('Thử chấm lại');
        if (status === 'limit') return box(`Hôm nay hệ thống đã hết lượt chấm AI. Mở lại bài này từ ngày mai để AI chấm.${adminButton}`, '<i class="bi bi-hourglass-split me-1"></i>');
        if (status === 'unsupported') return box(`Đề này chưa có trong danh mục chấm AI, giáo viên sẽ chấm và nhận xét.${adminButton}`, '<i class="bi bi-info-circle me-1"></i>');
        if (status === 'failed') {
            if (state.code === 'recording_unreadable') return box('AI không đọc được file ghi âm của bài này, giáo viên sẽ chấm và nhận xét.', '<i class="bi bi-exclamation-circle me-1"></i>');
            return box(`AI chưa chấm được bài này.${button('Chấm lại')}`, '<i class="bi bi-exclamation-circle me-1"></i>');
        }
        if (auto) {
            return hasOldGrading ? box('Bài này AI trước đây đã chấm, xem nhận xét ở từng câu.') : box('Đang gửi bài cho AI chấm...', SPINNER);
        }
        return box(`${hasOldGrading ? 'Nhận xét bên dưới là của AI trước đây.' : 'Bài này chưa được AI chấm.'}${button('Chấm AI')}`);
    }

    // partial: các phần khác của bài đã có nhận xét.
    function renderCommentStatus(state, auto, partial) {
        const status = state?.status;
        const what = partial ? 'một phần của bài này' : 'bài này';
        if (['sending', 'queued', 'processing'].includes(status)) {
            return box(`AI đang đọc ${partial ? 'phần còn lại của bài' : 'bài'} để nhận xét và sửa lỗi, thường mất 1–6 phút (đông bài sẽ lâu hơn). Có thể đóng trang, mở lại sau vẫn xem được.`, SPINNER);
        }
        if (status === 'error') return box('Chưa gửi được bài cho AI, đang tự thử lại...', SPINNER);
        const adminButton = auto ? '' : button('Thử lại');
        if (status === 'limit') return box(`Hôm nay AI đã hết lượt. Mở lại bài này từ ngày mai để AI nhận xét.${adminButton}`, '<i class="bi bi-hourglass-split me-1"></i>');
        if (status === 'unsupported') return box(`AI chưa đọc được đề của buổi này, giáo viên sẽ nhận xét.${adminButton}`, '<i class="bi bi-info-circle me-1"></i>');
        if (status === 'failed') {
            if (state.code === 'recording_unreadable') return box('AI không đọc được file ghi âm của bài này, giáo viên sẽ nhận xét.', '<i class="bi bi-exclamation-circle me-1"></i>');
            return box(`AI chưa nhận xét được ${what}.${button('Thử lại')}`, '<i class="bi bi-exclamation-circle me-1"></i>');
        }
        return auto ? '' : box(`Bài này chưa có nhận xét của AI.${button('AI nhận xét')}`);
    }

    function isHomework(metadata) {
        return String(metadata?.submission_kind || '').toLowerCase() === 'homework';
    }

    // Bài test Aptis và các buổi Lớp Học khác buổi 4–7 do giáo viên chấm, không dùng AI.
    function isTeacherGraded(metadata) {
        if (isHomework(metadata)) {
            return !['B1', 'B2'].includes(String(metadata.band || '').toUpperCase())
                || !CLASS_AI_SESSIONS.includes(Number(metadata.session_number));
        }
        return String(metadata?.submission_kind || '').toLowerCase() === 'aptis_test';
    }

    // ---------- Gắn vào trang ----------

    const activeWatches = new Set();

    function overviewSlot(skill) {
        return `<div data-ai-overview="${escapeHtml(skill)}"></div>`;
    }

    function answerSlot(skill, key) {
        return `<div data-ai-answer="${escapeHtml(skill)}" data-ai-key="${escapeHtml(key)}"></div>`;
    }

    function stop() {
        activeWatches.forEach((watch) => {
            watch.stopped = true;
            clearTimeout(watch.timer);
        });
        activeWatches.clear();
    }

    // result.metadata được cập nhật tại chỗ khi có kết quả mới (mở lại không phải tải lại).
    function mount(root, { api, result, auto = true, keepOthers = false } = {}) {
        if (!keepOthers) stop();
        if (!root || !result?.id || !ENDPOINTS[api]) return;
        const watch = { stopped: false, timer: null, startedAt: Date.now() };
        activeWatches.add(watch);
        const metadata = result.metadata = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};
        const answerSlots = [...root.querySelectorAll('[data-ai-answer]')];
        const skills = [...new Set(answerSlots.map((slot) => slot.dataset.aiAnswer))];
        if (!skills.length) return;

        const gradingOf = (skill, key) => (metadata[BUCKETS[skill]] || {})[key];
        const slotsOf = (skill) => answerSlots.filter((slot) => slot.dataset.aiAnswer === skill);
        const commentsOnly = isHomework(metadata);
        // Một kỹ năng có thể có nhiều phần: writing, writing_2...
        const statesOf = (skill) => Object.keys(metadata.ai_grading || {}).sort()
            .filter((slot) => slot === skill || slot.startsWith(`${skill}_`))
            .map((slot) => metadata.ai_grading[slot]);
        const isFinished = (state) => FINISHED.includes(state?.status);
        const allFinished = (skill) => statesOf(skill).length > 0 && statesOf(skill).every(isFinished);
        const hasOldGrading = (skill) => slotsOf(skill).some((slot) => gradingOf(skill, slot.dataset.aiKey));
        const allGraded = (skill) => slotsOf(skill).every((slot) => gradingOf(skill, slot.dataset.aiKey));
        const hasPending = (skill) => statesOf(skill).some((state) => ['sending', 'queued', 'processing', 'error'].includes(state?.status));

        const overviewHtml = (skill, message) => {
            const states = statesOf(skill);
            const finished = states.filter(isFinished);
            const options = { auto: auto && !message, hasOldGrading: hasOldGrading(skill), commentsOnly, partial: finished.length > 0 };
            const done = commentsOnly ? (finished.length ? renderComments(finished) : '') : finished.map(renderOverview).join('');
            if (message && !finished.length && !options.hasOldGrading) {
                return box(message, '<i class="bi bi-exclamation-circle me-1"></i>');
            }
            if (!states.length) return renderStatus(null, options);
            // Nhiều phần cùng trạng thái thì chỉ báo 1 lần.
            const waiting = new Set(states.filter((state) => !isFinished(state)).map((state) => renderStatus(state, options)));
            return [...waiting].join('') + done;
        };

        const paint = (message = '') => {
            answerSlots.forEach((slot) => {
                slot.innerHTML = renderAnswer(gradingOf(slot.dataset.aiAnswer, slot.dataset.aiKey));
            });
            root.querySelectorAll('[data-ai-overview]').forEach((slot) => {
                const skill = slot.dataset.aiOverview;
                if (!skills.includes(skill)) return;
                slot.innerHTML = overviewHtml(skill, message);
                slot.querySelectorAll('[data-ai-start]').forEach((item) => item.addEventListener('click', () => request('start')));
            });
        };

        const schedule = () => {
            if (watch.stopped || !skills.some(hasPending)) return;
            if (Date.now() - watch.startedAt > MAX_POLL_MS) return;
            watch.timer = setTimeout(tick, POLL_MS);
        };

        const tick = () => {
            // Đóng khung chi tiết (root bị gỡ hoặc ẩn đi) thì thôi hỏi.
            if (watch.stopped || !root.isConnected || !root.getClientRects().length) return;
            if (document.hidden) { schedule(); return; }
            request('ensure');
        };

        async function request(action) {
            clearTimeout(watch.timer);
            if (action === 'start') {
                root.querySelectorAll('[data-ai-start]').forEach((item) => { item.disabled = true; });
            }
            let message = '';
            try {
                const response = await fetch(ENDPOINTS[api], {
                    method: 'POST',
                    headers: authHeaders(),
                    body: JSON.stringify({ resultId: result.id, action })
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(data.error || 'Không lấy được kết quả chấm AI.');
                if (Object.keys(data.states || {}).length) metadata.ai_grading = data.states;
                Object.entries(data.answers || {}).forEach(([skill, answers]) => { metadata[BUCKETS[skill]] = answers; });
                if (!Object.keys(data.states || {}).length && !skills.some(hasOldGrading)) {
                    message = commentsOnly
                        ? 'Không có câu nào để AI nhận xét (bài để trống, hoặc câu hỏi của buổi đã được sửa sau khi học viên nộp).'
                        : 'Bài này không có dữ liệu để AI chấm.';
                }
            } catch (error) {
                // Đang chờ kết quả mà rớt mạng → giữ nguyên thông báo, lần hỏi sau thử lại.
                if (!skills.some(hasPending)) message = escapeHtml(error.message);
            }
            if (watch.stopped) return;
            paint(message);
            schedule();
        }

        paint();
        const needsRequest = skills.filter((skill) => !allFinished(skill))
            .some((skill) => statesOf(skill).length || (auto && !allGraded(skill)));
        if (needsRequest) request(auto ? 'ensure' : 'check');
    }

    window.AiGrading = { mount, stop, overviewSlot, answerSlot, isTeacherGraded };
})();
