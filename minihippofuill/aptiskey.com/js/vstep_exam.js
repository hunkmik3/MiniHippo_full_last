(function () {
    const query = new URLSearchParams(window.location.search);
    const skills = ['listening', 'reading', 'writing', 'speaking'];
    const skillLabels = {
        listening: 'Listening',
        reading: 'Reading',
        writing: 'Writing',
        speaking: 'Speaking'
    };
    const requestedSkill = skills.includes(String(query.get('skill') || '').toLowerCase())
        ? String(query.get('skill')).toLowerCase()
        : '';
    const requestedMode = String(query.get('mode') || '').toLowerCase() === 'set' ? 'set' : '';
    const requestedPartOneBased = Number(query.get('part') || '');
    const requestedPartZeroBased = Number(query.get('partIndex') || '');
    const requestedPartIndex = Number.isFinite(requestedPartOneBased) && requestedPartOneBased > 0
        ? requestedPartOneBased - 1
        : Number.isFinite(requestedPartZeroBased) && requestedPartZeroBased >= 0
            ? requestedPartZeroBased
            : 0;
    const focusedSkillPractice = Boolean(requestedSkill);
    // Nộp xong quay về đúng khu: bài Lớp học → Tiến độ học tập, bài Ôn thi → trang chủ ôn thi.
    function vstepHomeUrl() {
        const flow = state?.data?.vstep_flow || state?.set?.flow || state?.set?.data?.vstep_flow || '';
        return flow === 'lesson_exam' ? '/vstep_lessons.html' : '/vstep_bode.html';
    }
    const singlePartPractice = false;
    // Nút "Bỏ qua chờ" Speaking dành cho admin debug: bật theo QUYỀN ADMIN
    // (hoạt động ở mọi môi trường, kể cả production), kèm ?debug=1 làm cửa hậu cho dev.
    // Trước đây gate theo hostname (localhost) nên admin không dùng được trên production,
    // còn học viên thường lại thấy nút khi chạy localhost.
    const isAdminUser = (() => {
        try { return typeof isAdmin === 'function' && isAdmin(); }
        catch { return false; }
    })();
    const speakingTestSkipEnabled = isAdminUser
        || query.get('debug') === '1'
        || query.get('test') === '1';
    let setId = query.get('set') || query.get('id') || '';
    let assignmentId = query.get('assignment') || query.get('assignmentId') || '';
    if (!assignmentId && !setId) {
        try {
            assignmentId = sessionStorage.getItem('vstep_last_assignment_id') || '';
        } catch {
            assignmentId = '';
        }
    }
    if (!setId) {
        try {
            setId = sessionStorage.getItem('vstep_last_set_id') || '';
            assignmentId = assignmentId || sessionStorage.getItem('vstep_last_assignment_id') || '';
            if (!setId) {
                for (let index = 0; index < sessionStorage.length; index += 1) {
                    const key = sessionStorage.key(index) || '';
                    if (key.startsWith('practice_set_cache_vstep_')) {
                        setId = key.replace('practice_set_cache_vstep_', '');
                        break;
                    }
                }
            }
            if (setId && window.history?.replaceState) {
                const assignmentQuery = assignmentId ? `&assignment=${encodeURIComponent(assignmentId)}` : '';
                const skillQuery = requestedSkill ? `&skill=${encodeURIComponent(requestedSkill)}` : '';
                const modeQuery = requestedMode ? `&mode=${encodeURIComponent(requestedMode)}` : '';
                const partQuery = requestedPartIndex ? `&part=${encodeURIComponent(String(requestedPartIndex + 1))}` : '';
                window.history.replaceState(null, '', `/vstep_exam?set=${encodeURIComponent(setId)}${assignmentQuery}${skillQuery}${modeQuery}${partQuery}`);
            }
        } catch (error) {
            console.warn('Không thể khôi phục đề VSTEP gần nhất:', error);
        }
    }
    const cacheKey = setId ? `practice_set_cache_vstep_${setId}` : '';
    const attemptKey = setId ? `vstep_attempt_${setId}${assignmentId ? `_${assignmentId}` : ''}` : '';

    const refs = {
        loading: document.getElementById('vstepLoading'),
        precheck: document.getElementById('vstepPrecheck'),
        exam: document.getElementById('vstepExam'),
        content: document.getElementById('examContent'),
        tabs: document.getElementById('vstepPartTabs'),
        timer: document.getElementById('examTimer'),
        answeredCount: document.getElementById('answeredCount'),
        questionCount: document.getElementById('questionCount'),
        continueBtn: document.getElementById('continueBtn'),
        savePartBtn: document.getElementById('savePartBtn'),
        submitTopBtn: document.getElementById('submitTopBtn'),
        warning: document.getElementById('vstepWarning'),
        savedModal: document.getElementById('savedModal'),
        skillConfirmModal: document.getElementById('skillConfirmModal'),
        submitModal: document.getElementById('submitModal'),
        submitStatus: document.getElementById('submitStatus'),
        proctorModal: document.getElementById('proctorModal')
    };

    const state = {
        set: null,
        data: null,
        user: null,
        currentSkillIndex: requestedSkill ? skills.indexOf(requestedSkill) : 0,
        currentPartIndex: requestedPartIndex,
        skillRemaining: 0,
        timerInterval: null,
        startedAt: Date.now(),
        answers: {
            listening: {},
            reading: {},
            writing: {},
            speaking: {}
        },
        savedParts: {},
        audioPlayed: {},
        // Đếm số lần HV rời khỏi tab/màn hình làm bài (chuyển tab, minimize).
        // Trước đây chỉ cảnh báo chứ không đếm nên bảng tiến độ ôn thi không có
        // dữ liệu cho cột "Thoát ra khỏi tab".
        tabExitCount: 0,
        skillRemainingBySkill: {},
        speakingStarted: false,
        speakingFinished: false,
        speakingAbort: false,
        speakingSkipRequested: false,
        speakingSkipPartRequested: false,
        speakingSkipResolver: null,
        speakingCurrentAudio: null,
        mediaStream: null,
        recorder: null,
        analyser: null,
        visualizerInterval: null,
        currentChunks: [],
        micTestBlob: null,
        webcamStream: null,
        pendingSkillMove: null,
        submitting: false,
        autoSubmitting: false
    };

    function escapeHtml(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Cho phép hiển thị các thẻ định dạng cơ bản do admin soạn bằng rich editor
    // (<b><i><u><s>...), đồng thời GỠ các thẻ rỗng (vd "<b></b>" bị để lại) để
    // không hiện thẻ thô trên trang thi. Vẫn escape mọi thứ khác → an toàn XSS.
    function allowFormatting(escaped) {
        return String(escaped || '')
            .replace(/&lt;(\/?)(b|i|u|s|strong|em)&gt;/gi, '<$1$2>')
            // thẻ mở có thuộc tính (vd <b style="font-size: 1rem;"> dán từ Word) → bỏ thuộc tính
            .replace(/&lt;(b|i|u|s|strong|em)\s(?:(?!&gt;)[^<])*&gt;/gi, '<$1>')
            // gỡ thẻ định dạng rỗng: <b></b>, <b> </b>, <b>\n</b>, <b><br></b>...
            .replace(/<(b|i|u|s|strong|em)>(?:\s|<br\s*\/?>)*<\/\1>/gi, '');
    }

    function nl2br(value) {
        return allowFormatting(escapeHtml(value)).replace(/\r?\n/g, '<br>');
    }

    // Markdown-lite cho passage/prompt: **đậm**, *nghiêng*, __gạch chân__.
    // Escape HTML TRƯỚC rồi mới thay marker → an toàn XSS. Cũng chấp nhận thẻ
    // định dạng cơ bản (rich editor) và gỡ thẻ rỗng.
    function richText(value) {
        return allowFormatting(escapeHtml(value))
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/__([^_]+)__/g, '<u>$1</u>')
            .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
            .replace(/\r?\n/g, '<br>');
    }

    function safeText(value, fallback = '') {
        const text = typeof value === 'string' ? value.trim() : '';
        return text || fallback;
    }

    function normalizeUrl(url) {
        const value = safeText(url);
        if (!value) return '';
        if (/^https?:\/\//i.test(value)) return value;
        return value.startsWith('/') ? value : `/${value}`;
    }

    function getCurrentSkill() {
        return skills[state.currentSkillIndex] || 'listening';
    }

    function getParts(skill = getCurrentSkill()) {
        return Array.isArray(state.data?.[skill]?.parts) ? state.data[skill].parts : [];
    }

    function getDuration(skill = getCurrentSkill()) {
        const fallback = { listening: 45, reading: 60, writing: 60, speaking: 12 };
        return Number(state.data?.durations?.[skill]) || fallback[skill] || 30;
    }

    function clampCurrentPosition() {
        const skill = getCurrentSkill();
        const parts = getParts(skill);
        state.currentPartIndex = parts.length
            ? Math.min(Math.max(state.currentPartIndex, 0), parts.length - 1)
            : 0;
    }

    function getQuestionId(skill, partIndex, question, index) {
        return question.id || `${skill}-part${partIndex + 1}-q${index + 1}`;
    }

    function formatClock(seconds) {
        const safe = Math.max(0, Math.round(seconds || 0));
        const mins = Math.floor(safe / 60);
        const secs = safe % 60;
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }

    function renderTimer(seconds) {
        const [m1, m2, , s1, s2] = formatClock(seconds).padStart(5, '0');
        refs.timer.innerHTML = `
            <span class="vstep-time-block">${m1}</span>
            <span class="vstep-time-block">${m2}</span>
            <span>:</span>
            <span class="vstep-time-block">${s1}</span>
            <span class="vstep-time-block">${s2}</span>
        `;
    }

    function showOnly(section) {
        [refs.loading, refs.precheck, refs.exam].forEach(el => el?.classList.add('vstep-hidden'));
        section?.classList.remove('vstep-hidden');
    }

    // duration 8s (feedback KH: 2.2s tắt nhanh quá đọc không kịp).
    // options.actionLabel + options.onAction → render nút hành động trong banner
    // (vd "Bật lại toàn màn hình" — fullscreen cần user gesture nên phải qua click).
    function showWarning(message, options = {}) {
        const duration = Number(options.duration) > 0 ? Number(options.duration) : 8000;
        refs.warning.innerHTML = '';
        const text = document.createElement('span');
        text.textContent = message;
        refs.warning.appendChild(text);
        if (options.actionLabel && typeof options.onAction === 'function') {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-sm btn-danger ms-2 vstep-warning-action';
            btn.textContent = options.actionLabel;
            btn.addEventListener('click', () => {
                options.onAction();
                refs.warning.classList.remove('show');
            });
            refs.warning.appendChild(btn);
        }
        refs.warning.classList.add('show');
        clearTimeout(showWarning._timer);
        showWarning._timer = setTimeout(() => refs.warning.classList.remove('show'), duration);
    }

    function showModal(modal) {
        modal?.classList.add('show');
    }

    function hideModal(modal) {
        modal?.classList.remove('show');
    }

    function authorizedHeaders(extra = {}) {
        const token = typeof getAuthToken === 'function' ? getAuthToken() : '';
        const headers = { ...extra };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (typeof buildDeviceHeaders === 'function') {
            return buildDeviceHeaders(headers);
        }
        return headers;
    }

    function normalizeData(set) {
        const data = set?.data || {};
        return {
            __practice_type: 'vstep',
            schemaVersion: data.schemaVersion || 1,
            status: data.status || 'published',
            vstep_flow: data.vstep_flow || 'practice',
            vstep_content_kind: data.vstep_content_kind || 'mock_test',
            vstep_practice_skill: data.vstep_practice_skill || 'full_test',
            onthi: data.onthi && typeof data.onthi === 'object' ? data.onthi : {},
            durations: {
                listening: Number(data.durations?.listening) || 45,
                reading: Number(data.durations?.reading) || 60,
                writing: Number(data.durations?.writing) || 60,
                speaking: Number(data.durations?.speaking) || 12
            },
            listening: { parts: filterMeaningfulParts(data.listening?.parts, 'listening', 3) },
            reading: { parts: filterMeaningfulParts(data.reading?.parts, 'reading', 4) },
            writing: { parts: filterMeaningfulParts(data.writing?.parts, 'writing', 2) },
            speaking: {
                readySeconds: Number(data.speaking?.readySeconds) || 60,
                readyMessage: data.speaking?.readyMessage || 'Bạn đeo tai nghe để làm bài thi nói. Bài làm sẽ được thu âm trực tiếp.',
                parts: filterMeaningfulParts(data.speaking?.parts, 'speaking', 3)
            }
        };
    }

    // Bài học VSTEP Lớp Học có thể chỉ có 1-2 kỹ năng (theo blueprint buổi).
    // Form admin render đủ 3 Listening + 4 Reading + 2 Writing + 3 Speaking
    // editors → khi save có thể lưu cả parts không có content (questions rỗng,
    // prompt trống). Filter ở đây để HV không thấy section trống ở exam page.
    function filterMeaningfulParts(parts, skill, maxSlice) {
        if (!Array.isArray(parts) || !parts.length) return [];
        return parts.slice(0, maxSlice).filter(part => {
            if (!part || typeof part !== 'object') return false;
            if (skill === 'listening') {
                return Boolean(part.audioUrl)
                    || (Array.isArray(part.questions) && part.questions.length > 0);
            }
            if (skill === 'reading') {
                return Boolean(part.passage && String(part.passage).trim()
                    && !String(part.passage).startsWith('Reading Part') /* placeholder */)
                    || (Array.isArray(part.questions) && part.questions.length > 0);
            }
            if (skill === 'writing') {
                const prompt = String(part.prompt || '').trim();
                return prompt.length > 0 && !prompt.startsWith('Writing Part');
            }
            if (skill === 'speaking') {
                const prompt = String(part.prompt || '').trim();
                return prompt.length > 0 && !prompt.startsWith('Speaking Part');
            }
            return true;
        });
    }

    function restoreAttempt() {
        if (!attemptKey) return;
        try {
            const raw = localStorage.getItem(attemptKey);
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (saved && typeof saved === 'object') {
                state.answers = {
                    ...state.answers,
                    ...(saved.answers || {})
                };
                state.savedParts = saved.savedParts || {};
                state.audioPlayed = saved.audioPlayed || {};
                state.startedAt = saved.startedAt || Date.now();
                state.tabExitCount = Number(saved.tabExitCount) || 0;
                state.clientSubmissionId = saved.clientSubmissionId || state.clientSubmissionId || null;
            }
        } catch (error) {
            console.warn('Không thể khôi phục bài làm VSTEP:', error);
        }
    }

    function persistAttempt() {
        if (!attemptKey) return;
        try {
            localStorage.setItem(attemptKey, JSON.stringify({
                setId,
                startedAt: state.startedAt,
                answers: state.answers,
                savedParts: state.savedParts,
                audioPlayed: state.audioPlayed,
                tabExitCount: state.tabExitCount,
                clientSubmissionId: state.clientSubmissionId || null,
                updatedAt: new Date().toISOString()
            }));
        } catch (error) {
            console.warn('Không thể lưu tạm bài làm VSTEP:', error);
        }
    }

    async function loadSet() {
        if (!setId) {
            throw new Error('Thiếu tham số đề VSTEP.');
        }

        let cached = null;
        try {
            cached = cacheKey ? JSON.parse(sessionStorage.getItem(cacheKey) || 'null') : null;
        } catch {
            cached = null;
        }

        // Bộ đề TỔNG HỢP (data.combined_refs) chỉ chứa tham chiếu — bản cache từ
        // trang danh sách CHƯA được gộp 4 kỹ năng. Phải gọi get.js để backend gộp,
        // nếu không sẽ báo "chưa có nội dung". → bỏ cache với bộ tổng hợp.
        // Bản tóm tắt từ trang danh sách (summary) không có câu hỏi → luôn gọi get.js.
        if (cached && cached.id === setId && !cached.data?.combined_refs && !cached.summary) {
            state.set = cached;
        } else {
            const assignmentQuery = assignmentId ? `&assignment=${encodeURIComponent(assignmentId)}` : '';
            const response = await fetch(`/api/vstep/contents/get?id=${encodeURIComponent(setId)}${assignmentQuery}`, {
                headers: authorizedHeaders()
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || 'Không thể tải đề VSTEP.');
            state.set = result.set || result.content;
        }
        if (!assignmentId && state.set?.assignment?.id) {
            assignmentId = state.set.assignment.id;
        }

        state.data = normalizeData(state.set);
        // Bài Lớp Học có thể chỉ có 1-2 kỹ năng (vd Buổi 1 chỉ Reading). Yêu cầu
        // PHẢI có ÍT NHẤT 1 kỹ năng có data — không bắt buộc đủ cả 4.
        const skillsWithData = skills.filter(s => getParts(s).length > 0);
        if (!skillsWithData.length) {
            throw new Error('Bài VSTEP chưa có nội dung. Vui lòng báo admin kiểm tra.');
        }
        // Nếu kỹ năng hiện tại không có data, chuyển sang kỹ năng đầu tiên có data.
        if (!getParts(getCurrentSkill()).length) {
            state.currentSkillIndex = skills.indexOf(skillsWithData[0]);
        }
        clampCurrentPosition();
        restoreAttempt();
    }

    function populateCandidateInfo() {
        state.user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
        const user = state.user || {};
        const name = user.fullName || user.username || user.email || 'Thí sinh';
        const account = user.accountCode || user.username || user.email || '-';
        const code = user.accountCode || user.id || '-';

        document.getElementById('candidateName').textContent = name;
        document.getElementById('candidateGender').textContent = user.gender || '-';
        document.getElementById('candidateAccount').textContent = account;
        document.getElementById('candidateCode').textContent = code;
        document.getElementById('examCandidateName').textContent = name;

        if (focusedSkillPractice) {
            const skill = getCurrentSkill();
            const parts = getParts(skill).length;
            document.getElementById('examDurationSummary').innerHTML = `
                <div>${skillLabels[skill]}: ${parts} part - ${getDuration(skill)} phút</div>
                <div>Chế độ: luyện theo bộ đề</div>
            `;
        } else {
            document.getElementById('examDurationSummary').innerHTML = `
                <div>Listening: 3 parts - ${state.data.durations.listening} phút</div>
                <div>Reading: 4 parts - ${state.data.durations.reading} phút</div>
                <div>Writing: 2 parts - ${state.data.durations.writing} phút</div>
                <div>Speaking: 3 parts - ${state.data.durations.speaking} phút</div>
            `;
        }
    }

    function startSkillTimer() {
        clearInterval(state.timerInterval);
        const skill = getCurrentSkill();
        const savedRemaining = state.skillRemainingBySkill[skill];
        state.skillRemaining = Number.isFinite(savedRemaining) && savedRemaining > 0
            ? savedRemaining
            : getDuration() * 60;
        state.skillRemainingBySkill[skill] = state.skillRemaining;
        renderTimer(state.skillRemaining);
        // Tính theo mốc deadline tuyệt đối (Date.now) thay vì trừ dần mỗi tick —
        // setInterval drift/throttle làm đồng hồ chậm 2-3s so với thời gian thực
        // trong bài dài (feedback KH). Tick 500ms để giây nhảy mượt.
        const deadline = Date.now() + state.skillRemaining * 1000;
        state.timerInterval = setInterval(() => {
            const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
            if (remaining !== state.skillRemaining) {
                state.skillRemaining = remaining;
                state.skillRemainingBySkill[getCurrentSkill()] = remaining;
                renderTimer(remaining);
            }
            if (remaining <= 60) {
                refs.timer.style.filter = 'brightness(1.16)';
            }
            if (remaining <= 0) {
                clearInterval(state.timerInterval);
                handleSkillTimeout();
            }
        }, 500);
    }

    function handleSkillTimeout() {
        saveCurrentPart(false);
        if (focusedSkillPractice || singlePartPractice) {
            state.autoSubmitting = true;
            openSubmitModal();
            refs.submitStatus.textContent = 'Hết giờ làm bài. Hệ thống đang tự động nộp bài...';
            submitExam();
        } else if (findNextSkillWithData(state.currentSkillIndex + 1) !== -1) {
            moveToSkill(findNextSkillWithData(state.currentSkillIndex + 1));
        } else {
            state.autoSubmitting = true;
            openSubmitModal();
            refs.submitStatus.textContent = 'Hết giờ làm bài. Hệ thống đang tự động nộp bài...';
            submitExam();
        }
    }

    function countQuestions(skill) {
        if (skill === 'writing') return getParts(skill).length;
        if (skill === 'speaking') return getParts(skill).length;
        return getParts(skill).reduce((sum, part) => sum + (part.questions || []).length, 0);
    }

    function countAnswered(skill = getCurrentSkill()) {
        if (skill === 'writing') {
            return getParts(skill).filter((_, index) => safeText(state.answers.writing[`part${index + 1}`])).length;
        }
        if (skill === 'speaking') {
            return getParts(skill).filter((_, index) => state.answers.speaking[`part${index + 1}`]?.recordingUrl || state.answers.speaking[`part${index + 1}`]?.recorded).length;
        }
        return getParts(skill).reduce((sum, part, partIndex) => {
            return sum + (part.questions || []).filter((question, questionIndex) => {
                const id = getQuestionId(skill, partIndex, question, questionIndex);
                return Boolean(state.answers[skill][id]);
            }).length;
        }, 0);
    }

    function countPartQuestions(skill = getCurrentSkill(), partIndex = state.currentPartIndex) {
        const part = getParts(skill)[partIndex];
        if (!part) return 0;
        if (skill === 'writing' || skill === 'speaking') return 1;
        return (part.questions || []).length;
    }

    function countAnsweredInPart(skill = getCurrentSkill(), partIndex = state.currentPartIndex) {
        const part = getParts(skill)[partIndex];
        if (!part) return 0;
        if (skill === 'writing') {
            return safeText(state.answers.writing[`part${partIndex + 1}`]) ? 1 : 0;
        }
        if (skill === 'speaking') {
            const answer = state.answers.speaking[`part${partIndex + 1}`];
            return answer?.recordingUrl || answer?.recorded ? 1 : 0;
        }
        return (part.questions || []).filter((question, questionIndex) => {
            const id = getQuestionId(skill, partIndex, question, questionIndex);
            return Boolean(state.answers[skill][id]);
        }).length;
    }

    // Đánh số câu LIÊN TỤC qua các part cho mọi kỹ năng MCQ (feedback KH):
    // Reading P1 1-10, P2 11-20, P3 21-30, P4 31-40; Listening P1 1-8, P2 9-20, P3 21-35.
    function getQuestionNumber(skill, partIndex, questionIndex) {
        const offset = getParts(skill).slice(0, partIndex).reduce((sum, part) => {
            return sum + (part.questions || []).length;
        }, 0);
        return offset + questionIndex + 1;
    }

    function getQuestionRange(skill, part, partIndex) {
        const count = (part.questions || []).length;
        if (!count) return '';
        const start = getQuestionNumber(skill, partIndex, 0);
        const end = getQuestionNumber(skill, partIndex, count - 1);
        return start === end ? `Question ${start}` : `Questions ${start}-${end}`;
    }

    function getListeningDirections(part, partIndex) {
        const fallback = [
            'Directions: In this part, you will hear eight short announcements or instructions. There is one question for each announcement or instruction. For each question, choose the right answer A, B, C or D.',
            'Directions: In this part, you will hear three conversations. There are twelve questions. For each question, choose the right answer A, B, C or D.',
            'Directions: In this part, you will hear three talks or lectures. There are fifteen questions. For each question, choose the right answer A, B, C or D.'
        ];
        return safeText(part.directions, fallback[partIndex] || 'Directions: Listen and choose the correct answer A, B, C or D.');
    }

    function updateAnsweredCounter() {
        const skill = getCurrentSkill();
        refs.answeredCount.textContent = countAnsweredInPart(skill, state.currentPartIndex);
        refs.questionCount.textContent = countPartQuestions(skill, state.currentPartIndex);
    }

    function renderTabs() {
        // Chỉ build tab cho skill có parts thật. Bài Lớp Học có thể chỉ có
        // Reading (vd Buổi 1) → KHÔNG render tab Listening/Writing/Speaking trống.
        const visibleIndexes = focusedSkillPractice
            ? [state.currentSkillIndex]
            : skills.map((_, index) => index).filter(idx => getParts(skills[idx]).length > 0);
        refs.tabs.classList.toggle('vstep-tab-strip-single-skill', visibleIndexes.length === 1);
        refs.tabs.innerHTML = visibleIndexes.map(skillIndex => {
            const skill = skills[skillIndex];
            const parts = getParts(skill);
            const partButtons = parts.map((_, partIndex) => {
                const active = skillIndex === state.currentSkillIndex && partIndex === state.currentPartIndex ? ' active' : '';
                const isCurrentSkill = skillIndex === state.currentSkillIndex;
                const isDifferentSinglePart = singlePartPractice && (!isCurrentSkill || partIndex !== state.currentPartIndex);
                const isCurrentSpeaking = isCurrentSkill && skill === 'speaking';
                const disabled = !isCurrentSkill || isDifferentSinglePart || isCurrentSpeaking ? ' disabled' : '';
                const label = `${skillLabels[skill]} Part ${partIndex + 1}`;
                return `<button type="button" class="vstep-part-tab${active}" data-skill="${skillIndex}" data-part="${partIndex}"${disabled}>${escapeHtml(label)}</button>`;
            }).join('');
            return `
                <div>
                    <div class="vstep-skill-group">${partButtons}</div>
                    <div class="vstep-skill-label">${skillLabels[skill]} - ${getDuration(skill)}</div>
                </div>
            `;
        }).join('');

        refs.tabs.querySelectorAll('.vstep-part-tab:not([disabled])').forEach(button => {
            button.addEventListener('click', () => {
                const targetSkillIndex = Number(button.dataset.skill) || 0;
                const targetPartIndex = Number(button.dataset.part) || 0;
                saveCurrentPart(false);
                if (targetSkillIndex !== state.currentSkillIndex) {
                    return;
                }
                if (targetPartIndex !== state.currentPartIndex && !isPartComplete()) {
                    openPartMoveAlert(targetPartIndex);
                    return;
                }
                state.currentPartIndex = targetPartIndex;
                renderCurrentPart();
            });
        });
    }

    function renderAudioBar(audioUrl, audioKey) {
        const played = Boolean(state.audioPlayed[audioKey]);
        if (!safeText(audioUrl)) {
            return '<div class="alert alert-warning">Part này chưa có audio. Vui lòng báo admin kiểm tra đề.</div>';
        }
        return `
            <div class="vstep-exam-audio${played ? ' is-locked' : ''}" data-audio-key="${escapeHtml(audioKey)}" data-audio-url="${escapeHtml(normalizeUrl(audioUrl))}">
                <button type="button" class="vstep-audio-play" ${played ? 'disabled' : ''} aria-label="Play audio once" title="Play audio once">
                    <i class="bi ${played ? 'bi-lock-fill' : 'bi-play-fill'}"></i>
                </button>
                <span class="vstep-audio-current">00:00</span>
                <div class="vstep-progress-track"><div class="vstep-progress-fill"></div></div>
                <span class="vstep-audio-duration">00:00</span>
                <span class="vstep-audio-status">${played ? 'Đã nghe' : 'Chỉ nghe 1 lần'}</span>
            </div>
        `;
    }

    function setupAudioBars() {
        document.querySelectorAll('.vstep-exam-audio').forEach(bar => {
            const key = bar.dataset.audioKey;
            const url = bar.dataset.audioUrl;
            const button = bar.querySelector('.vstep-audio-play');
            const icon = button?.querySelector('i');
            const currentEl = bar.querySelector('.vstep-audio-current');
            const durationEl = bar.querySelector('.vstep-audio-duration');
            const fill = bar.querySelector('.vstep-progress-fill');
            const status = bar.querySelector('.vstep-audio-status');
            const audio = new Audio(url);
            audio.preload = 'metadata';

            audio.addEventListener('loadedmetadata', () => {
                durationEl.textContent = formatClock(audio.duration || 0);
            });
            audio.addEventListener('timeupdate', () => {
                currentEl.textContent = formatClock(audio.currentTime || 0);
                const percent = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
                fill.style.width = `${Math.min(100, percent)}%`;
            });
            audio.addEventListener('ended', () => {
                icon.className = 'bi bi-lock-fill';
                button.disabled = true;
                bar.classList.remove('is-playing');
                bar.classList.add('is-locked');
                currentEl.textContent = formatClock(audio.duration || audio.currentTime || 0);
                fill.style.width = '100%';
                status.textContent = 'Đã nghe';
                state.audioPlayed[key] = true;
                persistAttempt();
            });
            button?.addEventListener('click', async () => {
                if (state.audioPlayed[key]) return;
                state.audioPlayed[key] = true;
                button.disabled = true;
                icon.className = 'bi bi-volume-up-fill';
                bar.classList.add('is-playing');
                status.textContent = 'Đang phát';
                persistAttempt();
                try {
                    await audio.play();
                } catch (error) {
                    showWarning('Không thể phát audio. Vui lòng kiểm tra trình duyệt hoặc báo giám thị.');
                    button.disabled = false;
                    state.audioPlayed[key] = false;
                    bar.classList.remove('is-playing');
                    icon.className = 'bi bi-play-fill';
                    status.textContent = 'Chỉ nghe 1 lần';
                }
            });
        });
    }

    function renderMcqQuestions(skill, part, partIndex) {
        return (part.questions || []).map((question, questionIndex) => {
            const id = getQuestionId(skill, partIndex, question, questionIndex);
            const selected = state.answers[skill][id] || '';
            const questionNumber = getQuestionNumber(skill, partIndex, questionIndex);
            const titlePrefix = skill === 'listening' ? `Question ${questionNumber}:` : `${questionNumber}.`;
            const options = (question.options || []).map(option => `
                <label class="vstep-option">
                    <input type="radio" name="${escapeHtml(id)}" value="${escapeHtml(option.label)}" ${selected === option.label ? 'checked' : ''}>
                    <span class="vstep-option-copy"><strong>${escapeHtml(option.label)}.</strong> ${escapeHtml(option.text)}</span>
                </label>
            `).join('');
            // Listening per-question audio: mỗi câu có nút Play riêng, HV bấm
            // để nghe (1 lần, lock sau khi nghe xong). audioUrl optional —
            // nếu rỗng thì không render audio bar cho câu đó.
            const audioBar = (skill === 'listening' && question.audioUrl)
                ? renderAudioBar(question.audioUrl, `listening-q-${partIndex}-${questionIndex}`)
                : '';
            return `
                <div class="vstep-question${skill === 'listening' ? ' vstep-listening-question' : ''}" data-question-id="${escapeHtml(id)}" data-question-number="${questionNumber}">
                    <div class="vstep-question-title">${escapeHtml(titlePrefix)} ${escapeHtml(question.prompt)}</div>
                    ${audioBar}
                    ${options}
                </div>
            `;
        }).join('');
    }

    function bindMcq(skill) {
        refs.content.querySelectorAll('.vstep-question').forEach(questionEl => {
            const id = questionEl.dataset.questionId;
            questionEl.querySelectorAll('input[type="radio"]').forEach(input => {
                input.addEventListener('change', () => {
                    state.answers[skill][id] = input.value;
                    updateAnsweredCounter();
                    persistAttempt();
                });
            });
        });
    }

    function renderListening(part, partIndex) {
        const title = safeText(part.title, `Part ${partIndex + 1}`);
        const range = getQuestionRange('listening', part, partIndex);
        const directions = getListeningDirections(part, partIndex);
        // Nếu part có audio chung (legacy) hoặc tất cả câu chưa có audio riêng,
        // dùng part-level audio. Còn không thì mỗi câu có audio riêng.
        const questions = part.questions || [];
        const hasPerQuestionAudio = questions.some(q => q.audioUrl);
        const partAudioBar = (!hasPerQuestionAudio && part.audioUrl)
            ? renderAudioBar(part.audioUrl, `listening-${partIndex}`)
            : '';
        const audioNote = hasPerQuestionAudio
            ? 'Mỗi câu có audio riêng. Bấm Play để nghe — mỗi câu chỉ được nghe 1 lần, không thể tua hoặc nghe lại.'
            : 'Nhấn Play một lần để nghe. Audio sẽ tự chạy đến hết; không thể tạm dừng, tua hoặc nghe lại.';
        refs.content.innerHTML = `
            <div class="vstep-listening-layout">
                <section class="vstep-listening-paper">
                    <div class="vstep-listening-head">
                        <h1>${escapeHtml(title)}</h1>
                        ${range ? `<span>${escapeHtml(range)}</span>` : ''}
                    </div>
                    <div class="vstep-listening-instructions">${nl2br(directions)}</div>
                    ${partAudioBar}
                    <p class="vstep-listening-audio-note">${escapeHtml(audioNote)}</p>
                    <div class="vstep-listening-questions">
                        ${renderMcqQuestions('listening', part, partIndex)}
                    </div>
                </section>
            </div>
        `;
        setupAudioBars();
        bindMcq('listening');
    }

    function renderReading(part, partIndex) {
        const title = safeText(part.title, `Reading Part ${partIndex + 1}`);
        const passage = part.passage || part.text || part.content || '';
        // Header hiện range THẬT theo đánh số liên tục (vd Part 2 → Questions 11-20).
        const rangeLabel = getQuestionRange('reading', part, partIndex) || 'Questions';
        refs.content.innerHTML = `
            <div class="vstep-reading-layout">
                <article class="vstep-passage vstep-reading-pane">
                    <h1>${escapeHtml(title)}</h1>
                    <div class="vstep-reading-passage-copy">${richText(passage)}</div>
                </article>
                <section class="vstep-reading-questions vstep-reading-pane">
                    <div class="vstep-reading-question-head">${escapeHtml(rangeLabel)}</div>
                    ${renderMcqQuestions('reading', part, partIndex)}
                </section>
            </div>
        `;
        bindMcq('reading');
    }

    function wordCount(value) {
        return safeText(value).split(/\s+/).filter(Boolean).length;
    }

    function getWritingDefaultInstruction(part, partIndex) {
        return part.instructions || part.directions || (partIndex === 0
            ? 'You should spend about 20 minutes on this task.'
            : 'You should spend about 40 minutes on this task.');
    }

    function getWritingEvaluationText(part, partIndex) {
        const minimum = part.minWords || (partIndex === 0 ? 120 : 250);
        const nameNote = partIndex === 0 ? ' Do not include your name.' : '';
        return `You should write at least ${minimum} words.${nameNote} Your response will be evaluated in terms of Task Fulfillment, Organization, Vocabulary and Grammar.`;
    }

    function formatWritingCounter(value, part) {
        // Theo yêu cầu: chỉ hiển thị số từ, không hiện min/max.
        const count = wordCount(value);
        return `Word count: ${count}`;
    }

    function renderWriting(part, partIndex) {
        const key = `part${partIndex + 1}`;
        const saved = state.answers.writing[key] || '';
        const title = safeText(part.title, `Writing Part ${partIndex + 1}`);
        const prompt = part.prompt || '';
        const quotedText = part.extract || part.quote || part.reportExtract || '';
        refs.content.innerHTML = `
            <div class="vstep-writing-area">
                <section class="vstep-writing-paper">
                    <h1>${escapeHtml(title)}</h1>
                    <p class="vstep-writing-time">${escapeHtml(getWritingDefaultInstruction(part, partIndex))}</p>
                    <div class="vstep-writing-prompt">${nl2br(prompt)}</div>
                    ${safeText(quotedText) ? `<blockquote class="vstep-writing-extract">${nl2br(quotedText)}</blockquote>` : ''}
                    <p class="vstep-writing-eval">${escapeHtml(getWritingEvaluationText(part, partIndex))}</p>
                    <div class="vstep-writing-answer-head">
                        <span>Your answer:</span>
                        <span id="writingWordCount">${escapeHtml(formatWritingCounter(saved, part))}</span>
                    </div>
                    <textarea class="vstep-writing-textarea" id="writingAnswer" data-key="${escapeHtml(key)}" spellcheck="false" autocomplete="off">${escapeHtml(saved)}</textarea>
                </section>
            </div>
        `;
        const textarea = document.getElementById('writingAnswer');
        const counter = document.getElementById('writingWordCount');
        const blockExternalInput = event => {
            event.preventDefault();
            showWarning('Phần Writing chỉ cho nhập trực tiếp bằng bàn phím.');
        };
        textarea.addEventListener('input', () => {
            state.answers.writing[key] = textarea.value;
            counter.textContent = formatWritingCounter(textarea.value, part);
            updateAnsweredCounter();
            persistAttempt();
        });
        textarea.addEventListener('paste', blockExternalInput);
        textarea.addEventListener('drop', blockExternalInput);
        textarea.addEventListener('beforeinput', event => {
            if (event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') {
                blockExternalInput(event);
            }
        });
    }

    const speakingTiming = [
        { prep: 0, answer: 180 },
        { prep: 60, answer: 180 },
        { prep: 60, answer: 240 }
    ];

    function getSpeakingPrepSeconds(part, partIndex) {
        if (part?.useCustomTiming && Number.isFinite(Number(part.prepSeconds))) {
            return Math.max(0, Number(part.prepSeconds));
        }
        return speakingTiming[partIndex]?.prep || 0;
    }

    function getSpeakingAnswerSeconds(part, partIndex) {
        if (part?.useCustomTiming && Number.isFinite(Number(part.answerSeconds))) {
            return Math.max(1, Number(part.answerSeconds));
        }
        return speakingTiming[partIndex]?.answer || 180;
    }

    function speakingVolumeBars(level = 0) {
        const bars = Array.from({ length: 18 }).map((_, index) => {
            const height = Math.max(2, Math.min(86, (level * 100) - index * 4));
            return `<span class="vstep-volume-bar" style="height:${height}px"></span>`;
        }).join('');
        return `<div class="vstep-volume-box"><div class="vstep-volume-bars">${bars}</div></div>`;
    }

    function renderSpeakingTestSkipButton(label = 'BỎ QUA CHỜ', scope = 'phase') {
        if (!speakingTestSkipEnabled) return '';
        return `
            <button type="button" class="vstep-speaking-test-skip" id="speakingTestSkipBtn" data-skip-scope="${escapeHtml(scope)}">
                <i class="bi bi-skip-forward-fill"></i>
                <span>${escapeHtml(label)}</span>
            </button>
        `;
    }

    function bindSpeakingTestSkipButton() {
        if (!speakingTestSkipEnabled) return;
        const button = document.getElementById('speakingTestSkipBtn');
        if (!button) return;
        button.addEventListener('click', () => {
            button.disabled = true;
            button.classList.add('is-used');
            requestSpeakingSkip(button.dataset.skipScope || 'phase');
        });
    }

    function requestSpeakingSkip(scope = 'phase') {
        state.speakingSkipRequested = true;
        if (scope === 'part') {
            state.speakingSkipPartRequested = true;
        }
        if (state.speakingCurrentAudio) {
            try {
                state.speakingCurrentAudio.pause();
                state.speakingCurrentAudio.currentTime = state.speakingCurrentAudio.duration || state.speakingCurrentAudio.currentTime || 0;
            } catch (error) {
                console.warn('Không thể bỏ qua audio Speaking:', error);
            }
        }
        if (state.recorder && state.recorder.state !== 'inactive') {
            try {
                state.recorder.stop();
            } catch (error) {
                console.warn('Không thể dừng ghi âm Speaking:', error);
            }
        }
        if (typeof state.speakingSkipResolver === 'function') {
            state.speakingSkipResolver();
        }
    }

    function clearSpeakingSkipPhase() {
        state.speakingSkipResolver = null;
        state.speakingSkipRequested = false;
    }

    function shouldSkipSpeakingPhase() {
        return speakingTestSkipEnabled && (state.speakingSkipRequested || state.speakingSkipPartRequested);
    }

    function waitForSpeakingPhase(ms) {
        return new Promise(resolve => {
            let timeout = null;
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                if (timeout) clearTimeout(timeout);
                clearSpeakingSkipPhase();
                resolve();
            };
            state.speakingSkipResolver = finish;
            if (shouldSkipSpeakingPhase()) {
                finish();
                return;
            }
            timeout = setTimeout(finish, ms);
        });
    }

    function createSilentWavBlob(durationSeconds = 0.25) {
        const sampleRate = 8000;
        const channels = 1;
        const bitsPerSample = 16;
        const bytesPerSample = bitsPerSample / 8;
        const sampleCount = Math.max(1, Math.round(sampleRate * durationSeconds));
        const dataSize = sampleCount * channels * bytesPerSample;
        const buffer = new ArrayBuffer(44 + dataSize);
        const view = new DataView(buffer);
        const writeString = (offset, value) => {
            for (let index = 0; index < value.length; index += 1) {
                view.setUint8(offset + index, value.charCodeAt(index));
            }
        };

        writeString(0, 'RIFF');
        view.setUint32(4, 36 + dataSize, true);
        writeString(8, 'WAVE');
        writeString(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, channels, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * channels * bytesPerSample, true);
        view.setUint16(32, channels * bytesPerSample, true);
        view.setUint16(34, bitsPerSample, true);
        writeString(36, 'data');
        view.setUint32(40, dataSize, true);

        return new Blob([buffer], { type: 'audio/wav' });
    }

    function renderSpeakingPrepScreen(remaining = state.data.speaking.readySeconds) {
        refs.content.innerHTML = `
            <div class="vstep-speaking-ready-card">
                <div class="vstep-speaking-test-row">${renderSpeakingTestSkipButton('BỎ QUA CHỜ', 'phase')}</div>
                <i class="bi bi-person-workspace"></i>
                <h1>BẠN ĐEO TAI NGHE ĐỂ LÀM BÀI THI NÓI</h1>
                <h2>BẠN CÓ ${state.data.speaking.readySeconds}s ĐỂ CHUẨN BỊ.</h2>
                <div class="vstep-speaking-ready-count" id="speakingReadyCount">${remaining}s</div>
                <p>BÀI LÀM SẼ ĐƯỢC THU ÂM TRỰC TIẾP<br>TRONG LÚC THU ÂM KHÔNG TƯƠNG TÁC VỚI HỆ THỐNG</p>
            </div>
        `;
        bindSpeakingTestSkipButton();
    }

    function updateSpeakingReadyCount(remaining) {
        const el = document.getElementById('speakingReadyCount');
        if (el) el.textContent = `${remaining}s`;
    }

    function renderSpeakingShell(statusHtml = '', options = {}) {
        const parts = getParts('speaking');
        const part = parts[state.currentPartIndex] || parts[0] || {};
        const partTitle = part.title || `Part ${state.currentPartIndex + 1}`;
        const introLabel = options.introLabel || `QUESTION ${state.currentPartIndex + 1}`;
        const imageUrl = normalizeUrl(part.imageUrl || part.image || '');
        refs.content.innerHTML = `
            <div class="vstep-speaking-layout">
                <div class="vstep-speaking-grid">
                    <section class="vstep-speaking-main">
                        <div class="vstep-speaking-head">
                            <div class="vstep-speaking-question-label">${escapeHtml(introLabel)}</div>
                            ${renderSpeakingTestSkipButton('BỎ QUA ĐOẠN NÀY', 'part')}
                        </div>
                        <div class="vstep-speaking-intro-player" id="speakingIntroPlayer">
                            <i class="bi bi-volume-up-fill"></i>
                            <span id="speakingIntroCurrent">00:00</span>
                            <div class="vstep-speaking-intro-track"><div id="speakingIntroFill"></div></div>
                            <span id="speakingIntroDuration">00:00</span>
                        </div>
                        <div class="vstep-speaking-status" id="speakingStatus">${statusHtml || 'Đang chuẩn bị phần thi nói...'}</div>
                        <article class="vstep-speaking-prompt">
                            <h1>${escapeHtml(partTitle)}</h1>
                            ${imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="" class="vstep-speaking-prompt-image">` : ''}
                            <div>${nl2br(part.prompt || '')}</div>
                        </article>
                    </section>
                    <aside class="vstep-speaking-side">
                        <div id="speakingVolume">${speakingVolumeBars(0)}</div>
                        <div class="vstep-speaking-side-saved" id="speakingSavedSide">
                            <i class="bi bi-check-circle-fill"></i>
                            <strong>BÀI THI ĐÃ ĐƯỢC LƯU VÀO HỆ THỐNG.</strong>
                            <span>NHẤN NÚT "NỘP BÀI" TẠI GÓC TRÊN CÙNG BÊN PHẢI ĐỂ NỘP BÀI THI.</span>
                        </div>
                    </aside>
                </div>
                <div class="vstep-speaking-save-overlay" id="speakingSaveOverlay">
                    <div>
                        <h2 id="speakingSaveTitle">BÀI NÓI ĐÃ ĐƯỢC LƯU VÀO HỆ THỐNG</h2>
                        <p>Câu hỏi tiếp theo sẽ bắt đầu sau.</p>
                    </div>
                </div>
            </div>
        `;
        bindSpeakingTestSkipButton();
    }

    function updateSpeakingStatus(message) {
        const el = document.getElementById('speakingStatus');
        if (el) el.innerHTML = message;
    }

    function updateVolume(level) {
        const el = document.getElementById('speakingVolume');
        if (el) el.innerHTML = speakingVolumeBars(level);
    }

    async function ensureMicStream() {
        if (state.mediaStream) return state.mediaStream;
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
            throw new Error('Trình duyệt không hỗ trợ ghi âm trực tiếp.');
        }
        state.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        return state.mediaStream;
    }

    function pickMimeType() {
        if (!window.MediaRecorder?.isTypeSupported) return '';
        const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
        return types.find(type => MediaRecorder.isTypeSupported(type)) || '';
    }

    function extensionFromMime(mimeType) {
        const value = String(mimeType || '').toLowerCase();
        if (value.includes('ogg')) return 'ogg';
        if (value.includes('mp4')) return 'm4a';
        if (value.includes('mpeg')) return 'mp3';
        return 'webm';
    }

    function blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const value = String(reader.result || '');
                resolve(value.includes(',') ? value.split(',')[1] : value);
            };
            reader.onerror = () => reject(new Error('Không thể đọc file ghi âm.'));
            reader.readAsDataURL(blob);
        });
    }

    // Vercel chặn request > 4.5MB và base64 phình ~33% → bản ghi dài (Part 3 là 4 phút)
    // trước đây luôn lỗi "Không thể upload file ghi âm". File lớn gửi theo từng mảnh.
    const SPEAKING_SINGLE_UPLOAD_MAX_BYTES = 2.5 * 1024 * 1024;
    const SPEAKING_CHUNK_BYTES = 2 * 1024 * 1024;
    const SPEAKING_UPLOAD_ATTEMPTS = 3;

    async function postSpeakingUpload(payload, allowRefresh = true) {
        const response = await fetch('/api/upload-speaking-recording', {
            method: 'POST',
            headers: authorizedHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(payload)
        });
        // Token hết hạn giữa bài thi dài → làm mới rồi gửi lại 1 lần.
        if (response.status === 401 && allowRefresh && typeof window.refreshAuthToken === 'function') {
            let refreshed = null;
            try { refreshed = await window.refreshAuthToken(); } catch (_) { /* ignore */ }
            if (refreshed) return postSpeakingUpload(payload, false);
        }
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = new Error(result.error || result.details || `Không thể upload file ghi âm (lỗi ${response.status}).`);
            error.status = response.status;
            throw error;
        }
        return result;
    }

    async function uploadSpeakingBlobOnce(blob, partIndex, mimeType) {
        const extension = extensionFromMime(mimeType);
        const meta = {
            fileName: `vstep_part_${partIndex + 1}.${extension}`,
            mimeType,
            speakingSetId: setId,
            speakingPart: `vstep-part-${partIndex + 1}`,
            answerKey: `part-${partIndex + 1}`
        };
        if (blob.size <= SPEAKING_SINGLE_UPLOAD_MAX_BYTES) {
            return postSpeakingUpload({ ...meta, contentBase64: await blobToBase64(blob) });
        }
        const uploadId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        const chunkCount = Math.ceil(blob.size / SPEAKING_CHUNK_BYTES);
        for (let index = 0; index < chunkCount; index += 1) {
            const chunk = blob.slice(index * SPEAKING_CHUNK_BYTES, (index + 1) * SPEAKING_CHUNK_BYTES);
            await postSpeakingUpload({ action: 'chunk', uploadId, chunkIndex: index, chunkCount, contentBase64: await blobToBase64(chunk) });
        }
        return postSpeakingUpload({ ...meta, action: 'complete', uploadId, chunkCount, sizeBytes: blob.size });
    }

    async function uploadSpeakingBlob(blob, partIndex, mimeType) {
        let lastError = null;
        for (let attempt = 1; attempt <= SPEAKING_UPLOAD_ATTEMPTS; attempt += 1) {
            try {
                return await uploadSpeakingBlobOnce(blob, partIndex, mimeType);
            } catch (error) {
                lastError = error;
                // Lỗi dữ liệu (4xx trừ 401/408/429) thì thử lại cũng vậy → dừng luôn.
                const status = Number(error.status) || 0;
                if (status >= 400 && status < 500 && ![401, 408, 429].includes(status)) break;
                if (attempt < SPEAKING_UPLOAD_ATTEMPTS) {
                    updateSpeakingStatus(`Mạng chập chờn, đang thử lưu lại file ghi âm (lần ${attempt + 1}/${SPEAKING_UPLOAD_ATTEMPTS})...`);
                    await wait(1500 * attempt);
                }
            }
        }
        throw lastError || new Error('Không thể upload file ghi âm.');
    }

    function startVisualizer(stream) {
        try {
            const audioContext = new (window.AudioContext || window.webkitAudioContext)();
            const analyser = audioContext.createAnalyser();
            const source = audioContext.createMediaStreamSource(stream);
            analyser.fftSize = 256;
            source.connect(analyser);
            state.analyser = analyser;
            const data = new Uint8Array(analyser.frequencyBinCount);
            clearInterval(state.visualizerInterval);
            state.visualizerInterval = setInterval(() => {
                analyser.getByteFrequencyData(data);
                const avg = data.reduce((sum, value) => sum + value, 0) / data.length;
                updateVolume(Math.min(1, avg / 110));
            }, 120);
        } catch (error) {
            console.warn('Visualizer unavailable:', error);
        }
    }

    function stopVisualizer() {
        clearInterval(state.visualizerInterval);
        state.visualizerInterval = null;
        updateVolume(0);
    }

    function wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function countdown(seconds, render) {
        return new Promise(resolve => {
            let remaining = Math.max(0, Math.round(seconds || 0));
            let interval = null;
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                if (interval) clearInterval(interval);
                clearSpeakingSkipPhase();
                resolve();
            };
            state.speakingSkipResolver = finish;
            render(remaining);
            if (shouldSkipSpeakingPhase()) {
                render(0);
                finish();
                return;
            }
            if (remaining <= 0) {
                finish();
                return;
            }
            // Deadline tuyệt đối — tránh drift của setInterval (đồng hồ chậm dần).
            const deadline = Date.now() + remaining * 1000;
            interval = setInterval(() => {
                const next = Math.max(0, Math.round((deadline - Date.now()) / 1000));
                if (next !== remaining) {
                    remaining = next;
                    render(remaining);
                }
                if (remaining <= 0) {
                    finish();
                }
            }, 500);
        });
    }

    function playAudioAndWait(url) {
        const normalized = normalizeUrl(url);
        if (!normalized) return wait(700);
        return new Promise(resolve => {
            const audio = new Audio(normalized);
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                resolve();
            };
            audio.addEventListener('ended', finish);
            audio.addEventListener('error', finish);
            audio.play().catch(finish);
            setTimeout(finish, 90000);
        });
    }

    function setSpeakingIntroProgress(current, duration) {
        const currentEl = document.getElementById('speakingIntroCurrent');
        const durationEl = document.getElementById('speakingIntroDuration');
        const fill = document.getElementById('speakingIntroFill');
        if (currentEl) currentEl.textContent = formatClock(current || 0);
        if (durationEl) durationEl.textContent = formatClock(duration || 0);
        if (fill) fill.style.width = `${duration ? Math.min(100, (current / duration) * 100) : 0}%`;
    }

    function playSpeakingIntro(url) {
        const normalized = normalizeUrl(url);
        const player = document.getElementById('speakingIntroPlayer');
        if (!normalized) {
            if (player) player.classList.add('is-muted');
            setSpeakingIntroProgress(0, 0);
            return waitForSpeakingPhase(700);
        }
        if (shouldSkipSpeakingPhase()) {
            setSpeakingIntroProgress(0, 0);
            clearSpeakingSkipPhase();
            return Promise.resolve();
        }
        return new Promise(resolve => {
            const audio = new Audio(normalized);
            state.speakingCurrentAudio = audio;
            let done = false;
            const timeout = setTimeout(() => finish(), 90000);
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timeout);
                if (state.speakingCurrentAudio === audio) state.speakingCurrentAudio = null;
                clearSpeakingSkipPhase();
                player?.classList.remove('is-playing');
                setSpeakingIntroProgress(audio.duration || audio.currentTime || 0, audio.duration || audio.currentTime || 0);
                resolve();
            };
            state.speakingSkipResolver = finish;
            player?.classList.add('is-playing');
            audio.addEventListener('loadedmetadata', () => setSpeakingIntroProgress(0, audio.duration || 0));
            audio.addEventListener('timeupdate', () => setSpeakingIntroProgress(audio.currentTime || 0, audio.duration || 0));
            audio.addEventListener('ended', finish);
            audio.addEventListener('error', finish);
            audio.play().catch(finish);
        });
    }

    async function showSpeakingSaveNotice(partIndex, isFinal = false) {
        const side = document.getElementById('speakingSavedSide');
        const overlay = document.getElementById('speakingSaveOverlay');
        const title = document.getElementById('speakingSaveTitle');
        if (side) side.classList.add('show');
        if (isFinal) {
            if (overlay) overlay.classList.remove('show');
            updateSpeakingStatus('Bài thi nói đã được lưu vào hệ thống. Nhấn NỘP BÀI để kết thúc bài thi.');
            return;
        }
        if (title) title.textContent = `BÀI NÓI SỐ ${partIndex + 1} ĐÃ ĐƯỢC LƯU VÀO HỆ THỐNG`;
        if (overlay) overlay.classList.add('show');
        await wait(speakingTestSkipEnabled && state.speakingSkipPartRequested ? 250 : 2400);
        if (overlay) overlay.classList.remove('show');
    }

    // 64kbps đủ rõ cho giọng nói. Mặc định nhiều máy ghi ~128kbps → Part 3 (4 phút)
    // nặng ~3.9MB, gấp đôi mức cần thiết. Trình duyệt không nhận tuỳ chọn thì ghi mặc định.
    const SPEAKING_AUDIO_BITS_PER_SECOND = 64000;
    function createSpeakingRecorder(stream, mimeType) {
        const options = mimeType ? { mimeType } : {};
        try {
            return new MediaRecorder(stream, { ...options, audioBitsPerSecond: SPEAKING_AUDIO_BITS_PER_SECOND });
        } catch (_) {
            return new MediaRecorder(stream, mimeType ? options : undefined);
        }
    }

    async function recordSpeakingPart(part, partIndex) {
        const stream = await ensureMicStream();
        const mimeType = pickMimeType();
        const answerSeconds = getSpeakingAnswerSeconds(part, partIndex);
        state.currentChunks = [];
        const recorder = createSpeakingRecorder(stream, mimeType);
        state.recorder = recorder;

        recorder.addEventListener('dataavailable', event => {
            if (event.data && event.data.size) state.currentChunks.push(event.data);
        });

        const stopped = new Promise(resolve => {
            recorder.addEventListener('stop', resolve, { once: true });
        });

        startVisualizer(stream);
        recorder.start();
        await countdown(answerSeconds, remaining => {
            renderTimer(remaining);
            updateSpeakingStatus(`Hệ thống đang thu âm. Thời gian còn lại: <span class="text-danger">${remaining}s</span>`);
        });
        if (recorder.state !== 'inactive') recorder.stop();
        await stopped;
        stopVisualizer();

        let recordingMimeType = mimeType || 'audio/webm';
        let blob = new Blob(state.currentChunks, { type: recordingMimeType });
        if (!blob.size && speakingTestSkipEnabled) {
            blob = createSilentWavBlob();
            recordingMimeType = 'audio/wav';
        }
        const answerKey = `part${partIndex + 1}`;
        state.answers.speaking[answerKey] = {
            recorded: true,
            prompt: part.prompt || '',
            title: part.title || `Part ${partIndex + 1}`,
            durationSeconds: answerSeconds,
            recordedAt: new Date().toISOString()
        };
        persistAttempt();

        updateSpeakingStatus('Đang lưu file ghi âm vào hệ thống...');
        const uploaded = await uploadSpeakingBlob(blob, partIndex, recordingMimeType);
        state.answers.speaking[answerKey] = {
            ...state.answers.speaking[answerKey],
            recordingUrl: uploaded.rawUrl,
            filePath: uploaded.filePath,
            mimeType: uploaded.mimeType || recordingMimeType
        };
        persistAttempt();
    }

    async function runSpeakingFlow() {
        if (state.speakingStarted) return;
        state.speakingStarted = true;
        state.speakingFinished = false;
        clearInterval(state.timerInterval);
        refs.continueBtn.disabled = true;
        refs.savePartBtn.disabled = true;
        refs.savePartBtn.style.display = 'none';
        renderSpeakingPrepScreen(state.data.speaking.readySeconds);

        try {
            await ensureMicStream();
            await countdown(state.data.speaking.readySeconds, remaining => {
                renderTimer(remaining);
                updateSpeakingReadyCount(remaining);
            });

            const parts = getParts('speaking');
            const partIndexes = singlePartPractice
                ? [state.currentPartIndex]
                : parts.map((_, index) => index);
            for (let order = 0; order < partIndexes.length; order += 1) {
                const index = partIndexes[order];
                const part = parts[index];
                state.speakingSkipPartRequested = false;
                state.currentPartIndex = index;
                renderTabs();
                renderSpeakingShell('Hệ thống đang phát audio giới thiệu câu hỏi...', {
                    introLabel: `QUESTION ${index + 1}`
                });
                updateAnsweredCounter();
                await playSpeakingIntro(part.introAudioUrl);
                const prepSeconds = getSpeakingPrepSeconds(part, index);
                await countdown(prepSeconds, remaining => {
                    renderTimer(remaining);
                    updateSpeakingStatus(prepSeconds
                        ? `Thời gian chuẩn bị: <span class="text-danger">${remaining}s</span>. Hệ thống chưa thu âm.`
                        : 'Bắt đầu trả lời. Hệ thống đang chuẩn bị thu âm...');
                });
                await recordSpeakingPart(part, index);
                updateAnsweredCounter();
                await showSpeakingSaveNotice(index, order >= partIndexes.length - 1);
                state.speakingSkipPartRequested = false;
            }

            state.speakingFinished = true;
            refs.continueBtn.disabled = true;
            refs.savePartBtn.disabled = true;
            renderTimer(0);
            persistAttempt();
        } catch (error) {
            updateSpeakingStatus(`<span class="text-danger">${escapeHtml(error.message)}</span>`);
            refs.continueBtn.disabled = false;
        }
    }

    function renderSpeaking() {
        renderSpeakingShell('Đang khởi động kỹ năng Speaking...');
        runSpeakingFlow();
    }

    function renderCurrentPart() {
        const skill = getCurrentSkill();
        const part = getParts(skill)[state.currentPartIndex] || {};
        const isLastPart = state.currentPartIndex >= getParts(skill).length - 1;
        const shouldGoBack = focusedSkillPractice && isLastPart && state.currentPartIndex > 0;
        refs.content.classList.toggle('vstep-work-area-reading', skill === 'reading');
        refs.content.classList.toggle('vstep-work-area-writing', skill === 'writing');
        refs.content.classList.toggle('vstep-work-area-speaking', skill === 'speaking');
        refs.continueBtn.disabled = false;
        refs.savePartBtn.disabled = false;
        refs.continueBtn.style.display = skill === 'speaking' ? 'none' : '';
        refs.continueBtn.textContent = shouldGoBack ? 'QUAY LẠI' : 'TIẾP TỤC';
        refs.savePartBtn.style.display = skill === 'speaking' ? 'none' : '';

        if (skill === 'listening') renderListening(part, state.currentPartIndex);
        if (skill === 'reading') renderReading(part, state.currentPartIndex);
        if (skill === 'writing') renderWriting(part, state.currentPartIndex);
        if (skill === 'speaking') renderSpeaking();

        renderTabs();
        updateAnsweredCounter();
    }

    function saveCurrentPart(showSaved = true) {
        const skill = getCurrentSkill();
        const key = `${skill}-part${state.currentPartIndex + 1}`;
        state.savedParts[key] = new Date().toISOString();
        persistAttempt();
        if (showSaved) showModal(refs.savedModal);
    }

    function isPartComplete(skill = getCurrentSkill(), partIndex = state.currentPartIndex) {
        const total = countPartQuestions(skill, partIndex);
        return total <= 0 || countAnsweredInPart(skill, partIndex) >= total;
    }

    function openPartMoveAlert(targetPartIndex) {
        const skillIndex = state.currentSkillIndex;
        const skill = getCurrentSkill();
        const answered = countAnsweredInPart(skill, state.currentPartIndex);
        const total = countPartQuestions(skill, state.currentPartIndex);
        const countText = `${answered}/${total}`;
        state.pendingSkillMove = {
            skillIndex,
            partIndex: targetPartIndex
        };
        document.getElementById('skillConfirmTitle').innerHTML = `Bạn mới trả lời được <span class="vstep-confirm-count">${escapeHtml(countText)}</span> câu hỏi trong part này`;
        document.getElementById('skillConfirmText').textContent =
            `Bạn vẫn muốn chuyển sang ${skillLabels[skill]} Part ${targetPartIndex + 1}?`;
        document.getElementById('confirmNextSkillBtn').textContent = 'TIẾP TỤC';
        document.getElementById('cancelNextSkillBtn').textContent = 'Ở LẠI';
        showModal(refs.skillConfirmModal);
    }

    // Tìm skill kế tiếp có parts thật (skip skill rỗng trong bài Lớp Học).
    function findNextSkillWithData(fromIndex) {
        for (let i = fromIndex; i < skills.length; i += 1) {
            if (getParts(skills[i]).length > 0) return i;
        }
        return -1;
    }

    function requestNextSkill() {
        if (focusedSkillPractice) {
            openSubmitModal();
            return;
        }
        const nextSkillIndex = findNextSkillWithData(state.currentSkillIndex + 1);
        if (nextSkillIndex === -1) {
            // Không còn skill nào có data → nộp bài.
            openSubmitModal();
            return;
        }
        state.pendingSkillMove = {
            skillIndex: nextSkillIndex,
            partIndex: 0
        };
        document.getElementById('skillConfirmTitle').textContent = `Bạn muốn chuyển sang kỹ năng ${skillLabels[skills[nextSkillIndex]]}?`;
        document.getElementById('skillConfirmText').textContent = 'Sau khi chuyển kỹ năng, hệ thống sẽ bắt đầu thời gian của kỹ năng tiếp theo.';
        document.getElementById('confirmNextSkillBtn').textContent = 'ĐỒNG Ý';
        document.getElementById('cancelNextSkillBtn').textContent = 'HỦY BỎ';
        showModal(refs.skillConfirmModal);
    }

    function continueFlow() {
        const skill = getCurrentSkill();
        if (skill === 'speaking') {
            if (state.speakingFinished) openSubmitModal();
            return;
        }

        saveCurrentPart(false);
        const parts = getParts(skill);
        if (focusedSkillPractice && state.currentPartIndex >= parts.length - 1 && state.currentPartIndex > 0) {
            if (!isPartComplete()) {
                openPartMoveAlert(state.currentPartIndex - 1);
                return;
            }
            state.currentPartIndex -= 1;
            renderCurrentPart();
            return;
        }
        if (singlePartPractice) {
            openSubmitModal();
            return;
        }
        if (state.currentPartIndex < parts.length - 1) {
            if (!isPartComplete()) {
                openPartMoveAlert(state.currentPartIndex + 1);
                return;
            }
            state.currentPartIndex += 1;
            renderCurrentPart();
            return;
        }
        requestNextSkill();
    }

    function moveToSkill(skillIndex, partIndex = 0) {
        state.skillRemainingBySkill[getCurrentSkill()] = state.skillRemaining;
        saveCurrentPart(false);
        state.currentSkillIndex = skillIndex;
        state.currentPartIndex = Math.max(0, partIndex);
        clampCurrentPosition();
        refs.timer.style.filter = '';
        state.speakingStarted = false;
        state.speakingFinished = false;
        startSkillTimer();
        renderCurrentPart();
    }

    function setupPrecheckAudio() {
        const audio = document.getElementById('precheckAudio');
        const firstListeningAudio = state.data.listening.parts.find(part => safeText(part.audioUrl))?.audioUrl || '';
        audio.src = normalizeUrl(firstListeningAudio);
        const playBtn = document.getElementById('headphonePlayBtn');
        const timeEl = document.getElementById('headphoneTime');
        const volume = document.getElementById('headphoneVolume');
        volume.addEventListener('input', () => {
            audio.volume = Number(volume.value) || 1;
        });
        audio.addEventListener('timeupdate', () => {
            timeEl.textContent = `${formatClock(audio.currentTime)} / ${formatClock(audio.duration || 0)}`;
        });
        playBtn.addEventListener('click', async () => {
            if (audio.paused) {
                await audio.play().catch(() => showWarning('Không thể phát audio kiểm tra.'));
                playBtn.innerHTML = '<i class="bi bi-pause-fill"></i>';
            } else {
                audio.pause();
                playBtn.innerHTML = '<i class="bi bi-play-fill"></i>';
            }
        });
        audio.addEventListener('ended', () => {
            playBtn.innerHTML = '<i class="bi bi-play-fill"></i>';
        });
    }

    async function startWebcam() {
        try {
            if (!navigator.mediaDevices?.getUserMedia) throw new Error('Trình duyệt không hỗ trợ webcam.');
            state.webcamStream = await navigator.mediaDevices.getUserMedia({ video: true });
            document.getElementById('webcamPreview').srcObject = state.webcamStream;
            document.getElementById('photoStatus').textContent = 'Webcam đã sẵn sàng.';
        } catch (error) {
            document.getElementById('photoStatus').textContent = error.message;
        }
    }

    function capturePhoto() {
        const video = document.getElementById('webcamPreview');
        const canvas = document.getElementById('webcamCanvas');
        const ctx = canvas.getContext('2d');
        if (!video.videoWidth) {
            document.getElementById('photoStatus').textContent = 'Chưa có tín hiệu webcam để chụp.';
            return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        // Lưu ảnh giám thị (JPEG nén nhỏ) để gửi kèm khi nộp bài.
        try {
            state.proctorPhoto = canvas.toDataURL('image/jpeg', 0.5);
        } catch (error) {
            state.proctorPhoto = null;
        }
        canvas.classList.remove('vstep-hidden');
        // Hiện ảnh vừa chụp + cho phép chụp lại nếu chưa ưng ý.
        const captureBtn = document.getElementById('capturePhotoBtn');
        if (captureBtn) captureBtn.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i> CHỤP LẠI';
        document.getElementById('photoStatus').textContent = 'Đã chụp hình. Nếu chưa ưng ý, bấm "CHỤP LẠI".';
    }

    async function runMicTest() {
        const button = document.getElementById('micTestBtn');
        const replay = document.getElementById('micReplayBtn');
        const status = document.getElementById('micTestStatus');
        try {
            button.disabled = true;
            button.textContent = 'Đang thu...';
            const stream = await ensureMicStream();
            const mimeType = pickMimeType();
            const chunks = [];
            const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
            recorder.addEventListener('dataavailable', event => {
                if (event.data && event.data.size) chunks.push(event.data);
            });
            const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
            recorder.start();
            status.textContent = 'Đang thu âm mẫu trong 4 giây...';
            await wait(4000);
            recorder.stop();
            await stopped;
            state.micTestBlob = new Blob(chunks, { type: mimeType || 'audio/webm' });
            replay.disabled = false;
            status.textContent = 'Đã thu âm mẫu. Nhấn "Nghe lại" để kiểm tra mic.';
        } catch (error) {
            status.textContent = error.message;
        } finally {
            button.disabled = false;
            button.textContent = 'Thu âm';
        }
    }

    function replayMicTest() {
        if (!state.micTestBlob) return;
        const audio = new Audio(URL.createObjectURL(state.micTestBlob));
        audio.play().catch(() => showWarning('Không thể phát lại file thu âm.'));
    }

    function requestExamFullscreen() {
        const el = document.documentElement;
        const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
        if (typeof req !== 'function') return;
        try {
            const result = req.call(el);
            // Trình duyệt/người dùng có thể từ chối fullscreen — vẫn cho làm bài bình thường.
            if (result && typeof result.catch === 'function') result.catch(() => {});
        } catch (error) {
            console.warn('Không thể bật toàn màn hình:', error);
        }
    }

    function openProctorModal() {
        showModal(refs.proctorModal);
    }

    // Sau khi thí sinh "Xác nhận": vào toàn màn hình rồi bắt đầu làm bài.
    function beginExamSession() {
        hideModal(refs.proctorModal);
        requestExamFullscreen();
        startExam();
    }

    function startExam() {
        state.startedAt = state.startedAt || Date.now();
        showOnly(refs.exam);
        startSkillTimer();
        renderCurrentPart();
    }

    function openSubmitModal() {
        refs.submitStatus.textContent = '';
        showModal(refs.submitModal);
    }

    function scoreSkill(skill, onlyPartIndex = null) {
        let score = 0;
        let max = 0;
        const details = [];
        getParts(skill).forEach((part, partIndex) => {
            if (Number.isInteger(onlyPartIndex) && partIndex !== onlyPartIndex) return;
            (part.questions || []).forEach((question, questionIndex) => {
                const id = getQuestionId(skill, partIndex, question, questionIndex);
                const userAnswer = state.answers[skill][id] || '';
                const correct = question.answer || '';
                const ok = userAnswer === correct;
                if (ok) score += 1;
                max += 1;
                details.push({
                    id,
                    part: partIndex + 1,
                    number: getQuestionNumber(skill, partIndex, questionIndex),
                    prompt: question.prompt || '',
                    userAnswer,
                    correct,
                    isCorrect: ok,
                    // Giải thích admin nhập — lưu vào metadata để HV xem lại
                    // trong màn review sau nộp + trang lịch sử.
                    explanation: question.explanation || ''
                });
            });
        });
        return { score, max, details };
    }

    // ===== Màn review đáp án + giải thích sau khi nộp (feedback KH) =====
    function buildReviewHtml(listening, reading) {
        const sections = [
            { label: 'Listening', data: listening },
            { label: 'Reading', data: reading }
        ].filter(s => s.data && s.data.max > 0);
        if (!sections.length) return '';
        return sections.map(section => `
            <div class="vstep-review-section">
                <h3 class="h6 mt-3 mb-2">${escapeHtml(section.label)} — ${section.data.score}/${section.data.max} câu đúng</h3>
                ${section.data.details.map(d => `
                    <div class="vstep-review-item ${d.isCorrect ? 'vstep-review-correct' : 'vstep-review-wrong'}">
                        <div class="vstep-review-q">
                            <strong>Câu ${escapeHtml(String(d.number || ''))}.</strong> ${escapeHtml(d.prompt)}
                        </div>
                        <div class="vstep-review-a">
                            <span>Bạn chọn: <strong>${escapeHtml(d.userAnswer || '—')}</strong></span>
                            <span>Đáp án đúng: <strong>${escapeHtml(d.correct)}</strong></span>
                            <span>${d.isCorrect ? '<i class="bi bi-check-circle-fill text-success"></i> Đúng' : '<i class="bi bi-x-circle-fill text-danger"></i> Sai'}</span>
                        </div>
                        ${d.explanation ? `<div class="vstep-review-explain"><i class="bi bi-lightbulb me-1"></i>${richText(d.explanation)}</div>` : ''}
                    </div>
                `).join('')}
            </div>
        `).join('');
    }

    function showAnswerReview(listening, reading) {
        const html = buildReviewHtml(listening, reading);
        if (!html) return;
        // Render overlay full-screen review — HV đọc xong bấm Quay về trang chủ.
        const overlay = document.createElement('div');
        overlay.className = 'vstep-review-overlay';
        overlay.innerHTML = `
            <div class="vstep-review-panel">
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <h2 class="h5 mb-0"><i class="bi bi-journal-check me-2"></i>Đáp án & giải thích</h2>
                    <button type="button" class="btn btn-sm btn-outline-secondary" id="vstepReviewCloseBtn">
                        <i class="bi bi-x-lg me-1"></i>Đóng
                    </button>
                </div>
                <div class="vstep-review-body">${html}</div>
                <div class="text-center mt-3">
                    <button type="button" class="btn btn-primary" id="vstepReviewHomeBtn">
                        <i class="bi bi-house me-1"></i>Quay về trang chủ
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        overlay.querySelector('#vstepReviewCloseBtn')?.addEventListener('click', () => overlay.remove());
        overlay.querySelector('#vstepReviewHomeBtn')?.addEventListener('click', () => {
            window.location.href = vstepHomeUrl();
        });
    }

    function collectWritingMetadata() {
        return getParts('writing').map((part, index) => {
            const key = `part${index + 1}`;
            const answer = state.answers.writing[key] || '';
            return {
                part: index + 1,
                title: part.title || `Part ${index + 1}`,
                prompt: part.prompt || '',
                answer,
                word_count: wordCount(answer),
                min_words: part.minWords || null,
                max_words: part.maxWords || null
            };
        });
    }

    // Mã riêng của lượt làm bài này (lưu cùng bài làm tạm). Server dùng để bỏ qua
    // bản nộp trùng khi gửi lại sau lỗi mạng.
    function ensureClientSubmissionId() {
        if (!state.clientSubmissionId) {
            const random = (window.crypto && typeof window.crypto.randomUUID === 'function')
                ? window.crypto.randomUUID()
                : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
            state.clientSubmissionId = `vstep_exam-${random}`;
            persistAttempt();
        }
        return state.clientSubmissionId;
    }

    // fetch nộp bài; lỗi MẠNG ("Load failed" / "Failed to fetch" — mất wifi, DNS
    // chập chờn) → tự thử lại, hết lượt thì báo rõ là bài vẫn lưu trên máy.
    async function postSubmitWithRetry(payload) {
        const send = () => fetch('/api/vstep/results/submit', {
            method: 'POST',
            headers: authorizedHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(payload)
        });
        const attempts = 4;
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
            try {
                return await send();
            } catch (error) {
                console.warn(`VSTEP submit network error (lần ${attempt}/${attempts}):`, error);
                if (attempt === attempts) break;
                refs.submitStatus.textContent = `Mất kết nối tới máy chủ — đang thử nộp lại (lần ${attempt + 1}/${attempts})...`;
                await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
            }
        }
        throw new Error('Không kết nối được máy chủ (mạng hoặc DNS đang chập chờn). ✅ Bài làm của bạn VẪN ĐƯỢC LƯU TẠM trên máy này — kiểm tra mạng rồi bấm ĐỒNG Ý để nộp lại. Nếu tải lại trang, bài làm sẽ tự khôi phục.');
    }

    async function submitExam() {
        // Chống nộp trùng: đang nộp HOẶC đã nộp thành công thì bỏ qua.
        if (state.submitting || state.submitted) return;
        state.submitting = true;
        const confirmBtn = document.getElementById('confirmSubmitBtn');
        confirmBtn.disabled = true;
        refs.submitStatus.textContent = 'Đang nộp bài...';

        try {
            saveCurrentPart(false);
            const focusedPartIndex = singlePartPractice ? state.currentPartIndex : null;
            const includeListening = !focusedSkillPractice || requestedSkill === 'listening';
            const includeReading = !focusedSkillPractice || requestedSkill === 'reading';
            const listening = includeListening
                ? scoreSkill('listening', requestedSkill === 'listening' ? focusedPartIndex : null)
                : { score: 0, max: 0, details: [] };
            const reading = includeReading
                ? scoreSkill('reading', requestedSkill === 'reading' ? focusedPartIndex : null)
                : { score: 0, max: 0, details: [] };
            const totalScore = listening.score + reading.score;
            const maxScore = listening.max + reading.max;
            const durationSeconds = Math.max(1, Math.round((Date.now() - state.startedAt) / 1000));
            const metadata = {
                module: 'vstep',
                source: 'vstep_exam',
                submission_kind: 'vstep_exam',
                session_type: getCurrentSkill(),
                vstep_flow: state.data.vstep_flow || 'practice',
                vstep_content_kind: state.data.vstep_content_kind || 'mock_test',
                vstep_set_id: setId,
                vstep_set_title: state.set?.title || '',
                vstep_practice_skill: requestedSkill || 'full_test',
                vstep_practice_mode: requestedMode || 'full_test',
                vstep_onthi: state.data.onthi || {},
                vstep_initial_part: singlePartPractice ? state.currentPartIndex + 1 : null,
                assignment_id: assignmentId || state.set?.assignment?.id || null,
                assignment_submitted_overdue: Boolean(state.overdueAcknowledged),
                vstep_session_number: state.set?.session_number
                    || state.set?.assignment?.session_number
                    || state.data?.vstep_session_number
                    || null,
                submitted_at: new Date().toISOString(),
                client_submission_id: ensureClientSubmissionId(),
                proctor_photo: state.proctorPhoto || null,
                // Số lần rời khỏi tab khi đang làm bài → cột "Thoát ra khỏi tab"
                // ở bảng tiến độ ôn thi.
                tab_exit_count: Number(state.tabExitCount) || 0,
                answers: state.answers,
                listening_details: listening.details,
                reading_details: reading.details,
                writing_answers: collectWritingMetadata(),
                speaking_answers: state.answers.speaking,
                // Đề Speaking từng part — để AI grading có ngữ cảnh đề khi chấm sau.
                speaking_prompts: getParts('speaking').map(part => part.prompt || part.title || ''),
                durations: state.data.durations
            };

            const payload = {
                contentId: setId,
                setId,
                assignmentId: assignmentId || state.set?.assignment?.id || null,
                setTitle: state.set?.title || 'VSTEP exam',
                totalScore,
                maxScore,
                durationSeconds,
                partScores: {
                    listening: { score: listening.score, total: listening.max },
                    reading: { score: reading.score, total: reading.max },
                    writing: { score: 0, total: 0, pendingManualGrade: true },
                    speaking: { score: 0, total: 0, pendingManualGrade: true }
                },
                metadata
            };

            let response = await postSubmitWithRetry(payload);
            // Token hết hạn giữa bài thi dài (VSTEP tới 177 phút) → refresh rồi nộp lại 1 lần.
            if ((response.status === 401 || response.status === 403)
                && typeof window.refreshAuthToken === 'function') {
                let refreshed = null;
                try { refreshed = await window.refreshAuthToken(); } catch (_) { /* ignore */ }
                if (refreshed) {
                    response = await postSubmitWithRetry(payload);
                }
            }
            const savedResult = await response.json().catch(() => ({}));
            // Vẫn lỗi token (refresh_token cũng hết / phiên cũ) → báo rõ, KHÔNG xoá bài
            // làm (attemptKey vẫn còn) để HV đăng nhập lại vào nộp tiếp, không mất bài.
            if (response.status === 401 || response.status === 403) {
                throw new Error('Phiên đăng nhập đã hết hạn. ✅ Bài làm của bạn ĐÃ ĐƯỢC LƯU TẠM trên máy — hãy ĐĂNG NHẬP LẠI rồi mở lại bài thi này để nộp (bài làm sẽ tự khôi phục, không mất).');
            }
            if (!response.ok) throw new Error(savedResult.error || 'Không thể lưu kết quả VSTEP.');
            const saved = savedResult.result || true;
            if (!saved) throw new Error('Không thể lưu kết quả. Vui lòng kiểm tra đăng nhập hoặc báo admin.');

            localStorage.removeItem(attemptKey);
            // Điểm hiện NỔI BẬT (feedback KH: text nhỏ khó nhìn) + nút xem đáp án.
            const hasAutoScore = maxScore > 0;
            // Writing/Speaking được gửi đi chấm AI ngay khi nộp.
            const aiGrading = Boolean(saved?.metadata?.ai_grading);
            refs.submitStatus.innerHTML = `
                <div class="vstep-score-highlight">
                    <div class="vstep-score-check"><i class="bi bi-check-circle-fill"></i> Đã nộp bài thành công</div>
                    ${hasAutoScore ? `
                        <div class="vstep-score-big">${totalScore}<span class="vstep-score-max">/${maxScore}</span></div>
                        <div class="vstep-score-label">Điểm tự động Listening + Reading</div>
                        <button type="button" class="btn btn-outline-primary btn-sm mt-2" id="vstepShowReviewBtn">
                            <i class="bi bi-journal-check me-1"></i>Xem đáp án & giải thích
                        </button>
                    ` : ''}
                    ${aiGrading ? '<div class="vstep-score-label mt-2">Dịch vụ AI đang chấm phần Writing/Speaking (thường 1–6 phút). Xem điểm ước tính và nhận xét ở Lịch sử làm bài.</div>' : ''}
                </div>
            `;
            document.getElementById('vstepShowReviewBtn')?.addEventListener('click', () => {
                showAnswerReview(listening, reading);
            });
            confirmBtn.style.display = 'none';
            // Đã nộp xong: đổi nút thành "Quay về trang chủ" (xem handler ở bindEvents).
            state.submitted = true;
            document.getElementById('cancelSubmitBtn').textContent = 'QUAY VỀ TRANG CHỦ';
            clearInterval(state.timerInterval);
        } catch (error) {
            refs.submitStatus.textContent = error.message;
            confirmBtn.disabled = false;
        } finally {
            state.submitting = false;
        }
    }

    function bindEvents() {
        document.getElementById('findWebcamBtn').addEventListener('click', startWebcam);
        document.getElementById('capturePhotoBtn').addEventListener('click', capturePhoto);
        document.getElementById('micTestBtn').addEventListener('click', runMicTest);
        document.getElementById('micReplayBtn').addEventListener('click', replayMicTest);
        // "NHẬN ĐỀ" -> hiện cảnh báo giám sát; "Xác nhận" -> fullscreen + bắt đầu làm bài.
        document.getElementById('startExamBtn').addEventListener('click', openProctorModal);
        document.getElementById('confirmProctorBtn').addEventListener('click', beginExamSession);
        document.addEventListener('fullscreenchange', () => {
            const inExam = refs.exam && !refs.exam.classList.contains('vstep-hidden');
            if (inExam && !document.fullscreenElement && !state.submitted) {
                showWarning('Bạn đã thoát toàn màn hình. Vui lòng giữ chế độ làm bài để kết quả được ghi nhận.', {
                    duration: 15000,
                    actionLabel: 'Bật lại toàn màn hình',
                    onAction: requestExamFullscreen
                });
            }
        });
        // Phát hiện chuyển tab / minimize khi đang làm bài. Khi quay lại tab:
        // cảnh báo + đề nghị bật lại fullscreen (browser đã thoát fullscreen khi
        // rời tab; requestFullscreen chỉ chạy được từ user gesture → nút bấm).
        document.addEventListener('visibilitychange', () => {
            const inExam = refs.exam && !refs.exam.classList.contains('vstep-hidden');
            if (!inExam || state.submitted) return;
            // Đếm ngay lúc tab bị ẩn (mới là hành vi "thoát ra khỏi tab"); đếm lúc
            // quay lại sẽ bỏ sót trường hợp HV không quay lại trước khi nộp.
            if (document.visibilityState === 'hidden') {
                state.tabExitCount += 1;
                persistAttempt();
            }
            if (document.visibilityState === 'visible' && !document.fullscreenElement) {
                showWarning('Bạn đã rời khỏi màn hình làm bài. Vui lòng không chuyển tab trong khi thi.', {
                    duration: 15000,
                    actionLabel: 'Bật lại toàn màn hình',
                    onAction: requestExamFullscreen
                });
            }
        });
        refs.continueBtn.addEventListener('click', continueFlow);
        refs.savePartBtn.addEventListener('click', () => saveCurrentPart(true));
        refs.submitTopBtn.addEventListener('click', openSubmitModal);
        document.getElementById('savedModalCloseBtn').addEventListener('click', () => hideModal(refs.savedModal));
        document.getElementById('cancelNextSkillBtn').addEventListener('click', () => {
            state.pendingSkillMove = null;
            hideModal(refs.skillConfirmModal);
        });
        document.getElementById('confirmNextSkillBtn').addEventListener('click', () => {
            const target = state.pendingSkillMove || {
                skillIndex: findNextSkillWithData(state.currentSkillIndex + 1),
                partIndex: 0
            };
            state.pendingSkillMove = null;
            hideModal(refs.skillConfirmModal);
            if (target.skillIndex === state.currentSkillIndex) {
                state.currentPartIndex = Math.max(0, target.partIndex);
                clampCurrentPosition();
                renderCurrentPart();
                return;
            }
            moveToSkill(target.skillIndex, target.partIndex);
        });
        document.getElementById('cancelSubmitBtn').addEventListener('click', () => {
            // Sau khi đã nộp bài, nút này đưa thí sinh quay về trang chủ VSTEP.
            if (state.submitted) {
                window.location.href = vstepHomeUrl();
                return;
            }
            hideModal(refs.submitModal);
        });
        document.getElementById('confirmSubmitBtn').addEventListener('click', submitExam);

        document.addEventListener('keydown', event => {
            if (refs.exam.classList.contains('vstep-hidden')) return;
            const target = event.target;
            const isWritingInput = target && target.closest && target.closest('.vstep-writing-area');
            const skill = getCurrentSkill();
            if ((skill === 'listening' || skill === 'reading' || skill === 'speaking') && !isWritingInput) {
                const allowed = ['Tab', 'Shift', 'Escape'].includes(event.key);
                if (!allowed) {
                    event.preventDefault();
                    event.stopPropagation();
                    showWarning(skill === 'speaking'
                        ? 'Không dùng chuột/bàn phím trong thời gian thi Speaking.'
                        : 'Phần này chỉ thao tác chọn đáp án bằng chuột.');
                }
            }
        }, true);
    }

    // Modal cảnh báo "Đã trễ deadline" — chỉ hiện 1 lần trước precheck nếu
    // assignment.due_at đã qua. Học viên phải click "Tôi đã nắm rõ" mới được vào.
    async function gateOverdueDeadline() {
        const assignment = state.set?.assignment || null;
        if (!assignment?.due_at) return; // không có deadline → bỏ qua
        const dueMs = new Date(assignment.due_at).getTime();
        if (!Number.isFinite(dueMs) || dueMs >= Date.now()) return; // còn hạn → bỏ qua

        state.overdueAcknowledged = true;
        const modal = document.getElementById('vstepOverdueModal');
        const confirmBtn = document.getElementById('vstepOverdueConfirmBtn');
        const meta = document.getElementById('vstepOverdueMeta');
        if (!modal || !confirmBtn) return;
        if (meta) {
            const dueText = new Date(dueMs).toLocaleString('vi-VN');
            meta.textContent = `Hạn nộp: ${dueText}`;
        }
        modal.classList.add('show');
        return new Promise(resolve => {
            const handler = () => {
                modal.classList.remove('show');
                confirmBtn.removeEventListener('click', handler);
                resolve();
            };
            confirmBtn.addEventListener('click', handler);
        });
    }

    async function init() {
        try {
            if (typeof requireAuth === 'function') {
                const ok = await requireAuth();
                if (!ok) return;
            }
            bindEvents();
            await loadSet();
            populateCandidateInfo();
            setupPrecheckAudio();
            showOnly(refs.precheck);
            await gateOverdueDeadline();
        } catch (error) {
            refs.loading.innerHTML = `<div class="alert alert-danger">${escapeHtml(error.message)}</div>`;
            showOnly(refs.loading);
        }
    }

    document.addEventListener('DOMContentLoaded', init);
})();
