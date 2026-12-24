(function () {
    const VSTEP_TYPE = 'vstep';
    const FLOW_LABELS = {
        practice: 'Ôn thi VSTEP',
        lesson_exam: 'Học tập VSTEP'
    };

    // Page mode: set bởi <script>window.__VSTEP_ADMIN_MODE__ = '...'</script>
    // ngay trước khi load file này. Quyết định trang gộp (legacy) hay 1 trong 2
    // trang con (Ôn thi / Lớp Học). Hardcode flow filter + default panel.
    const ADMIN_MODE = (typeof window !== 'undefined' && window.__VSTEP_ADMIN_MODE__) || 'legacy';
    // learningProgram tag: phân biệt 3 module dùng chung bảng users + vstep_students.
    //   onthi   → 'vstep_onthi'   (HV chỉ truy cập Ôn thi bộ đề)
    //   lophoc  → 'vstep_lophoc'  (HV theo lớp + buổi, có deadline)
    //   legacy  → null           (admin tổng — không filter list)
    const MODE_CONFIG = {
        legacy: { defaultPanel: 'students', forceFlow: null, allowFlowFilter: true, learningProgram: null },
        onthi: { defaultPanel: 'content', forceFlow: 'practice', allowFlowFilter: false, learningProgram: 'vstep_onthi' },
        lophoc: { defaultPanel: 'students', forceFlow: 'lesson_exam', allowFlowFilter: false, learningProgram: 'vstep_lophoc' }
    };
    const PAGE = MODE_CONFIG[ADMIN_MODE] || MODE_CONFIG.legacy;
    // Nhóm ôn (trang Ôn thi, giao bộ đề) / nhóm học (trang Lớp học, giao bài học).
    const GROUPS_ENABLED = ADMIN_MODE === 'onthi' || ADMIN_MODE === 'lophoc';
    // Soạn nội dung theo TỪNG KỸ NĂNG (Reading/Listening/Writing/Speaking) — Ôn thi (bộ đề)
    // và Lớp học (bài học, đặt tên theo bài; bỏ kiểu buổi B1/B2 — feedback 13/11).
    const SKILL_SETS = ADMIN_MODE === 'onthi' || ADMIN_MODE === 'lophoc';
    const SET_COPY = ADMIN_MODE === 'lophoc'
        ? {
            listTitle: label => `${label} - Bài học`,
            newTitle: label => `Tạo bài học ${label} mới`,
            listHelp: () => 'Đặt tên theo bài (VD: Bài 1 - Reading). Giao cho nhóm ở mục Học viên → Nhóm học.',
            emptyName: label => `bài học ${label}`
        }
        : {
            listTitle: label => `${label} - Học theo bộ đề`,
            newTitle: label => `Tạo bài ${label} theo bộ đề mới`,
            listHelp: (meta) => meta.listHelp,
            emptyName: label => `${label} theo bộ đề`
        };
    const GROUP_PROGRAM = ADMIN_MODE === 'lophoc' ? 'lophoc' : 'onthi';
    const GROUP_FLOW = GROUP_PROGRAM === 'lophoc' ? 'lesson_exam' : 'practice';
    const G = GROUP_PROGRAM === 'lophoc'
        ? { noun: 'nhóm học', item: 'bài học', itemCap: 'Bài học', noGroupHint: 'HV chưa có nhóm học sẽ chưa thấy bài nào' }
        : { noun: 'nhóm ôn', item: 'bộ đề', itemCap: 'Bộ đề', noGroupHint: 'HV thấy mọi bộ đề, không có deadline' };
    // Tag bài học (chỉ khu Lớp học): Lesson 1–24 + "Luyện tập thêm". Lưu ở
    // vstep_assignments.notes dạng "tag:lesson-5" (xem server/api/vstep/_onthi_groups.js).
    const LESSON_TAGS = GROUP_PROGRAM === 'lophoc'
        ? [...Array.from({ length: 24 }, (_, i) => ({ value: `lesson-${i + 1}`, label: `Lesson ${i + 1}` })), { value: 'extra', label: 'Luyện tập thêm' }]
        : [];
    function lessonTagOfNotes(notes) {
        const m = String(notes || '').trim().match(/^tag:([a-z0-9-]+)$/i);
        const value = m ? m[1].toLowerCase() : '';
        return LESSON_TAGS.some(t => t.value === value) ? value : '';
    }
    function lessonTagLabel(value) {
        return LESSON_TAGS.find(t => t.value === value)?.label || '';
    }
    // Mỗi Lesson 1 màu riêng (css/vstep.css .vstep-tag-l1..l24), "Luyện tập thêm" xanh lá.
    function lessonTagBadge(value) {
        const label = lessonTagLabel(value);
        if (!label) return '';
        const cls = value === 'extra' ? 'vstep-tag-extra' : `vstep-tag-l${value.replace('lesson-', '')}`;
        return `<span class="vstep-tag ${cls}">${escapeHtml(label)}</span>`;
    }
    const CONTENT_SKILL_LABELS = {
        full_test: 'Full 4 kỹ năng',
        listening: 'Listening',
        reading: 'Reading',
        writing: 'Writing',
        speaking: 'Speaking'
    };
    const SKILL_KEYS = ['reading', 'listening', 'writing', 'speaking'];
    const DEFAULT_PRACTICE_SKILL = 'reading';
    const DEFAULT_CONTENT_SKILL = SKILL_SETS ? DEFAULT_PRACTICE_SKILL : 'full_test';
    const PRACTICE_SKILL_META = {
        reading: {
            label: 'Reading',
            listHelp: 'Giao bộ đề cho nhóm ở mục Học viên → Nhóm ôn; HV trong nhóm thấy bộ đề được giao.',
            subtitle: 'Upload nội dung đúng cấu trúc Reading mà học viên đang làm ở trang Học theo bộ đề.',
            countLabel: 'câu'
        },
        listening: {
            label: 'Listening',
            listHelp: 'Giao bộ đề cho nhóm ở mục Học viên → Nhóm ôn; HV trong nhóm thấy bộ đề được giao.',
            subtitle: 'Upload audio, transcript và câu hỏi đúng cấu trúc Listening theo bộ đề.',
            countLabel: 'câu'
        },
        writing: {
            label: 'Writing',
            listHelp: 'Giao bộ đề cho nhóm ở mục Học viên → Nhóm ôn; HV trong nhóm thấy bộ đề được giao.',
            subtitle: 'Upload 2 Writing tasks để học viên viết bài và nộp cho giáo viên chấm tay.',
            countLabel: 'task Writing'
        },
        speaking: {
            label: 'Speaking',
            listHelp: 'Giao bộ đề cho nhóm ở mục Học viên → Nhóm ôn; HV trong nhóm thấy bộ đề được giao.',
            subtitle: 'Upload prompt, audio giới thiệu, timing và ảnh minh họa cho bài Speaking thu âm.',
            countLabel: 'part Speaking'
        }
    };
    const LISTENING_QUESTION_COUNTS = [8, 12, 15];
    const READING_QUESTION_COUNTS = [10, 10, 10, 10];
    const SPEAKING_TIMING_DEFAULTS = [
        { prep: 0, answer: 180 },
        { prep: 60, answer: 180 },
        { prep: 60, answer: 240 }
    ];
    const WRITING_DEFAULTS = [
        { min: 120, max: 220, instruction: 'You should spend about 20 minutes on this task.' },
        { min: 250, max: 350, instruction: 'You should spend about 40 minutes on this task.' }
    ];
    const MAX_MEDIA_UPLOAD_BYTES = 50 * 1024 * 1024;
    const LEGACY_JSON_UPLOAD_LIMIT_BYTES = 3 * 1024 * 1024;
    const R2_CHUNK_UPLOAD_BYTES = 2 * 1024 * 1024;
    const ENABLE_DIRECT_R2_UPLOAD = Boolean(window.__VSTEP_DIRECT_R2_UPLOAD__);

    const refs = {};
    const state = {
        editingId: '',
        editingClassId: '',
        activeResultId: '',
        currentPanel: PAGE.defaultPanel,
        currentFlow: PAGE.forceFlow || 'practice',
        sets: [],
        users: [],
        results: [],
        resources: [],
        classes: [],
        memberships: [],
        // Nhóm ôn (chỉ trang Ôn thi): nhóm + thành viên + bộ đề đã giao.
        groups: [],
        groupMembers: [],
        groupAssignments: [],
        groupProgress: {},          // groupId → { students: { studentId: {...} } } | { error }
        activeGroupId: '',
        groupEditingContentId: '',
        currentContentSkill: DEFAULT_CONTENT_SKILL
    };

    function $(id) {
        return document.getElementById(id);
    }

    function escapeHtml(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getValue(id) {
        return ($(id)?.value || '').trim();
    }

    function setValue(id, value) {
        const el = $(id);
        if (el) el.value = value == null ? '' : String(value);
    }

    function setChecked(id, value) {
        const el = $(id);
        if (el) el.checked = Boolean(value);
    }

    function isChecked(id) {
        return Boolean($(id)?.checked);
    }

    function selectedValues(id) {
        const el = $(id);
        if (!el) return [];
        return Array.from(el.selectedOptions || []).map(option => option.value).filter(Boolean);
    }

    function parseJsonField(id, fallback) {
        const value = getValue(id);
        if (!value) return fallback;
        try {
            return JSON.parse(value);
        } catch {
            throw new Error(`${id}: JSON không hợp lệ.`);
        }
    }

    function dateTimeValue(id) {
        const value = getValue(id);
        if (!value) return undefined;
        const date = new Date(value);
        return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
    }

    function getNumber(id, fallback) {
        const value = Number(getValue(id));
        return Number.isFinite(value) && value >= 0 ? value : fallback;
    }

    function toDateInputValue(value) {
        if (!value) return '';
        const raw = String(value).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
        const date = new Date(raw);
        return date && Number.isFinite(date.getTime()) ? formatYmd(date) : '';
    }

    function toDateTimeLocalValue(value) {
        if (!value) return '';
        const date = new Date(value);
        if (!date || !Number.isFinite(date.getTime())) return '';
        const ymd = formatYmd(date);
        const hh = String(date.getHours()).padStart(2, '0');
        const mm = String(date.getMinutes()).padStart(2, '0');
        return `${ymd}T${hh}:${mm}`;
    }

    function addDaysLocal(date, days) {
        const next = new Date(date);
        next.setDate(next.getDate() + days);
        return next;
    }

    function endOfLocalDay(date) {
        const next = new Date(date);
        next.setHours(23, 59, 0, 0);
        return next;
    }

    function suggestOnthiTrack(contentSkill = getContentSkill()) {
        if (contentSkill === 'writing' || contentSkill === 'speaking') return 'sw';
        if (contentSkill === 'full_test') return 'full';
        return 'lr';
    }

    function normalizeOnthiTrack(value, contentSkill) {
        const allowed = SKILL_SETS ? ['lr', 'sw'] : ['lr', 'sw', 'full'];
        const raw = String(value || '').toLowerCase();
        if (allowed.includes(raw)) return raw;
        const suggested = suggestOnthiTrack(contentSkill);
        return allowed.includes(suggested) ? suggested : allowed[0];
    }

    function autoFillOnthiWindow(options = {}) {
        const examDate = getValue('vstep-onthi-exam-date');
        if (!examDate) return;
        const date = new Date(`${examDate}T00:00:00`);
        if (!Number.isFinite(date.getTime())) return;
        const accessFrom = addDaysLocal(date, -21);
        accessFrom.setHours(0, 0, 0, 0);
        const accessUntil = endOfLocalDay(date);
        setValue('vstep-onthi-access-from', toDateTimeLocalValue(accessFrom));
        setValue('vstep-onthi-access-until', toDateTimeLocalValue(accessUntil));
        if (options.forceDeadline || !getValue('vstep-onthi-deadline')) {
            setValue('vstep-onthi-deadline', toDateTimeLocalValue(accessUntil));
        }
    }

    function collectOnthiMeta(contentSkill) {
        const order = Number(getValue('vstep-onthi-order'));
        const notifyBeforeHours = getNumber('vstep-onthi-notify-hours', 24);
        return {
            enabled: true,
            track: normalizeOnthiTrack(getValue('vstep-onthi-track'), contentSkill),
            order: Number.isFinite(order) && order > 0 ? Math.round(order) : null,
            examDate: getValue('vstep-onthi-exam-date') || null,
            accessFrom: dateTimeValue('vstep-onthi-access-from') || null,
            accessUntil: dateTimeValue('vstep-onthi-access-until') || null,
            deadlineAt: dateTimeValue('vstep-onthi-deadline') || null,
            notifyBeforeHours: Number.isFinite(notifyBeforeHours) && notifyBeforeHours > 0 ? Math.round(notifyBeforeHours) : 24,
            // Trang Ôn thi đã bỏ ô này (lịch giao theo nhóm ôn) → mặc định bắt buộc.
            required: $('vstep-onthi-required') ? isChecked('vstep-onthi-required') : true
        };
    }

    function onthiMetaOfSet(set) {
        const data = set?.data || {};
        return data.onthi && typeof data.onthi === 'object' ? data.onthi : {};
    }

    function formatOnthiMeta(set) {
        const meta = onthiMetaOfSet(set);
        const chunks = [];
        if (meta.track) chunks.push(String(meta.track).toUpperCase());
        if (meta.order) chunks.push(`#${meta.order}`);
        if (meta.deadlineAt) chunks.push(`DL ${formatLocalDateTime(new Date(meta.deadlineAt))}`);
        return chunks.join(' · ');
    }

    // ===== VSTEP schedule helpers (client-side mirror of server/_utils.js) =====
    // Dùng cho preview sessions + auto-expires; server vẫn là single source of truth.
    const VSTEP_SCHEDULE_DAYS = { '246': [1, 3, 5], '357': [2, 4, 6] };
    const VSTEP_DAY_NAMES = ['Chủ Nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
    const VSTEP_BAND_SESSION_LIMITS = { B1: 18, B2: 24 };

    function parseLocalDateLike(value) {
        if (!value) return null;
        const str = String(value);
        const m = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
        if (!m) return null;
        return new Date(
            Number(m[1]),
            Number(m[2]) - 1,
            Number(m[3]),
            Number(m[4] || 0),
            Number(m[5] || 0),
            0,
            0
        );
    }

    function vstepDefaultSessions(band) {
        return VSTEP_BAND_SESSION_LIMITS[String(band || '').toUpperCase()] || 18;
    }

    function calculateVstepSessionDates(scheduleType, firstDate, numSessions) {
        const days = VSTEP_SCHEDULE_DAYS[scheduleType] || VSTEP_SCHEDULE_DAYS['246'];
        const start = parseLocalDateLike(firstDate);
        if (!start) return [];
        // Đẩy về 00:00 và snap sang ngày học hợp lệ đầu tiên >= ngày khai giảng.
        const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
        let safety = 14;
        while (!days.includes(cur.getDay()) && safety-- > 0) {
            cur.setDate(cur.getDate() + 1);
        }
        const out = [];
        for (let i = 0; i < numSessions; i += 1) {
            out.push(new Date(cur));
            // Tăng ngày cho tới ngày học tiếp theo trong lịch.
            let step = 7;
            do {
                cur.setDate(cur.getDate() + 1);
                step -= 1;
            } while (!days.includes(cur.getDay()) && step > 0);
        }
        return out;
    }

    function calculateVstepDeadline(sessionDates, idx, startTime) {
        const [hh, mm] = String(startTime || '18:00').split(':').map(Number);
        const next = sessionDates[idx + 1];
        if (next) {
            const d = new Date(next);
            d.setHours(hh || 18, mm || 0, 0, 0);
            return d;
        }
        // Buổi cuối: deadline = +2 ngày sau ngày học, cùng giờ học.
        const last = new Date(sessionDates[idx]);
        last.setDate(last.getDate() + 2);
        last.setHours(hh || 18, mm || 0, 0, 0);
        return last;
    }

    function buildVstepSessionsClient({ scheduleType, firstDate, startTime, numSessions }) {
        const dates = calculateVstepSessionDates(scheduleType, firstDate, numSessions);
        if (!dates.length) return [];
        const [hh, mm] = String(startTime || '18:00').split(':').map(Number);
        return dates.map((d, idx) => {
            const start = new Date(d);
            start.setHours(hh || 18, mm || 0, 0, 0);
            const deadline = calculateVstepDeadline(dates, idx, startTime);
            return {
                number: idx + 1,
                date: start.toISOString(),
                deadline: deadline.toISOString(),
                day_name: VSTEP_DAY_NAMES[start.getDay()] || ''
            };
        });
    }

    function addMonthsLocal(value, months) {
        const d = parseLocalDateLike(value);
        if (!d) return null;
        const target = new Date(d.getFullYear(), d.getMonth() + months, d.getDate(), d.getHours(), d.getMinutes());
        return target;
    }

    function formatYmd(date) {
        if (!date || !Number.isFinite(date.getTime())) return '';
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, '0'),
            String(date.getDate()).padStart(2, '0')
        ].join('-');
    }

    function formatLocalDateTime(date) {
        if (!date || !Number.isFinite(date.getTime())) return '';
        const ymd = formatYmd(date);
        const hh = String(date.getHours()).padStart(2, '0');
        const mm = String(date.getMinutes()).padStart(2, '0');
        return `${ymd} ${hh}:${mm}`;
    }

    function getContentSkill() {
        const value = getValue('vstep-practice-skill') || state.currentContentSkill;
        return Object.prototype.hasOwnProperty.call(CONTENT_SKILL_LABELS, value) ? value : DEFAULT_CONTENT_SKILL;
    }

    function isPracticeSkill(skill) {
        return SKILL_KEYS.includes(skill);
    }

    function normalizePracticeSkill(skill) {
        return isPracticeSkill(skill) ? skill : DEFAULT_PRACTICE_SKILL;
    }

    function shouldIncludeSkill(skill, contentSkill = getContentSkill()) {
        return contentSkill === 'full_test' || contentSkill === skill;
    }

    function syncPracticeSkillUi() {
        const contentSkill = getContentSkill();
        const activeSkill = normalizePracticeSkill(contentSkill);
        const meta = PRACTICE_SKILL_META[activeSkill];
        document.querySelectorAll('[data-vstep-practice-skill]').forEach(button => {
            button.classList.toggle('active', button.dataset.vstepPracticeSkill === activeSkill);
            button.setAttribute('aria-pressed', button.dataset.vstepPracticeSkill === activeSkill ? 'true' : 'false');
        });
        if (!SKILL_SETS || !meta) return;
        if (refs.setListTitle) refs.setListTitle.textContent = SET_COPY.listTitle(meta.label);
        if (refs.setListHelp) refs.setListHelp.textContent = SET_COPY.listHelp(meta);
        if (refs.formSubtitle) refs.formSubtitle.textContent = meta.subtitle;
        if (refs.formTitle && !state.editingId) refs.formTitle.textContent = SET_COPY.newTitle(meta.label);
    }

    function updateSkillEditorVisibility() {
        const contentSkill = getContentSkill();
        state.currentContentSkill = contentSkill;
        document.querySelectorAll('.vstep-skill-card[data-vstep-skill]').forEach(card => {
            const show = shouldIncludeSkill(card.dataset.vstepSkill, contentSkill);
            card.classList.toggle('is-hidden-by-skill', !show);
            if (show) card.setAttribute('open', 'open');
        });
        document.querySelectorAll('[data-vstep-duration-skill]').forEach(row => {
            const show = shouldIncludeSkill(row.dataset.vstepDurationSkill, contentSkill);
            row.classList.toggle('d-none', !show);
        });
        syncPracticeSkillUi();
    }

    function setPracticeSkill(skill, options = {}) {
        const normalized = normalizePracticeSkill(skill);
        state.currentContentSkill = normalized;
        setValue('vstep-practice-skill', normalized);
        if (options.updateTrack !== false) {
            setValue('vstep-onthi-track', normalizeOnthiTrack(null, normalized));
        }
        updateSkillEditorVisibility();
        if (options.resetForm) {
            resetForm();
            return;
        }
        renderSetList();
    }

    function authHeaders(extra = {}) {
        const token = typeof getAuthToken === 'function' ? getAuthToken() : '';
        const headers = { ...extra };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (typeof buildDeviceHeaders === 'function') {
            return buildDeviceHeaders(headers);
        }
        return headers;
    }

    async function fetchJson(url, options = {}, _retry = false) {
        const response = await fetch(url, {
            ...options,
            headers: authHeaders(options.headers || {})
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            // Token expired (401/403 với message liên quan token) → tự
            // refresh 1 lần rồi retry. Tránh loop vô hạn bằng cờ _retry.
            // js/auth.js expose window.refreshAuthToken — nếu refresh OK,
            // localStorage.auth_token đã được cập nhật, fetch lại sẽ pass.
            const errMsg = String(result.error || '').toLowerCase();
            const isTokenError = (response.status === 401 || response.status === 403)
                && (errMsg.includes('token') || errMsg.includes('unauthor') || errMsg.includes('expired') || errMsg.includes('missing authorization'));
            if (isTokenError && !_retry) {
                // 1) Thử refresh im lặng. 2) Nếu hỏng → hỏi đăng nhập lại NGAY TẠI CHỖ
                //    (modal, không rời trang) → form đang soạn được giữ nguyên → retry.
                let newToken = null;
                if (typeof window.refreshAuthToken === 'function') {
                    try { newToken = await window.refreshAuthToken(); } catch { /* ignore */ }
                }
                if (!newToken && typeof window.showReLoginModal === 'function') {
                    const ok = await window.showReLoginModal();
                    if (ok) newToken = (typeof getAuthToken === 'function' ? getAuthToken() : null);
                }
                if (newToken) return fetchJson(url, options, true);
            }
            throw new Error(result.error || result.details || 'Không thể xử lý yêu cầu.');
        }
        return result;
    }

    function sanitizeFileName(value) {
        return String(value || 'audio')
            .trim()
            .replace(/[^\w.-]+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '')
            .toLowerCase() || 'audio';
    }

    function formatFileSize(bytes) {
        const value = Number(bytes) || 0;
        if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
        if (value >= 1024) return `${Math.round(value / 1024)} KB`;
        return `${value} B`;
    }

    function readFileAsBase64(file, errorMessage = 'Không thể đọc file.') {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const result = String(reader.result || '');
                resolve(result.includes(',') ? result.split(',')[1] : result);
            };
            reader.onerror = () => reject(new Error(errorMessage));
            reader.readAsDataURL(file);
        });
    }

    async function requestR2UploadTicket(file, filePath, _retry = false) {
        // Session có thể vừa hết hạn → nếu chưa có token, refresh trước khi gọi
        // (tránh lỗi "Missing Authorization header" khi upload).
        if (!_retry && !(typeof getAuthToken === 'function' && getAuthToken())) {
            if (typeof window.ensureAuthTokenInteractive === 'function') {
                try { await window.ensureAuthTokenInteractive(); } catch { /* ignore */ }
            } else if (typeof window.refreshAuthToken === 'function') {
                try { await window.refreshAuthToken(); } catch { /* ignore */ }
            }
        }

        const response = await fetch('/api/upload-audio', {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
                action: 'create-r2-upload',
                filePath,
                contentType: file.type || '',
                sizeBytes: file.size
            })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            // Token hết hạn/thiếu → refresh 1 lần rồi thử lại (giống fetchJson).
            const errMsg = String(result.error || '').toLowerCase();
            const isTokenError = (response.status === 401 || response.status === 403)
                && (errMsg.includes('token') || errMsg.includes('unauthor')
                    || errMsg.includes('expired') || errMsg.includes('missing authorization'));
            if (isTokenError && !_retry) {
                let newToken = null;
                if (typeof window.refreshAuthToken === 'function') {
                    newToken = await window.refreshAuthToken().catch(() => null);
                }
                if (!newToken && typeof window.showReLoginModal === 'function') {
                    const ok = await window.showReLoginModal();
                    if (ok) newToken = (typeof getAuthToken === 'function' ? getAuthToken() : null);
                }
                if (newToken) return requestR2UploadTicket(file, filePath, true);
            }
            const error = new Error(
                isTokenError
                    ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại rồi thử lại.'
                    : (result.error || result.details || 'Không thể tạo link upload R2.')
            );
            error.status = response.status;
            error.code = result.code || '';
            error.stage = 'r2-ticket';
            throw error;
        }
        return result;
    }

    async function uploadFileToR2(file, filePath) {
        const ticket = await requestR2UploadTicket(file, filePath);
        if (!ticket.uploadUrl) {
            throw new Error('API không trả về link upload R2.');
        }

        const headers = {};
        if (ticket.contentType) headers['Content-Type'] = ticket.contentType;
        let response;
        try {
            response = await fetch(ticket.uploadUrl, {
                method: 'PUT',
                headers,
                body: file
            });
        } catch (error) {
            error.stage = 'r2-put';
            throw error;
        }
        if (!response.ok) {
            const error = new Error(`Không upload được lên R2 (${response.status}).`);
            error.status = response.status;
            error.stage = 'r2-put';
            throw error;
        }

        return {
            ...ticket,
            rawUrl: ticket.rawUrl || ticket.publicUrl || filePath,
            filePath: ticket.filePath || filePath
        };
    }

    function canFallbackToLegacyUpload(error) {
        if (!error?.status) return true;
        return error.status === 404 || error.status === 501 || error.status === 503 || error.code === 'r2_not_configured';
    }

    function canAttemptChunkedUpload(error) {
        if (!error) return true;
        if (error.stage === 'r2-put') return true;
        if (error.stage === 'r2-ticket') {
            return error.status >= 500 && error.status !== 501 && error.code !== 'r2_not_configured';
        }
        return ![400, 401, 403].includes(Number(error.status));
    }

    function createUploadId() {
        const random = new Uint32Array(3);
        if (window.crypto?.getRandomValues) {
            window.crypto.getRandomValues(random);
        } else {
            random[0] = Math.floor(Math.random() * 0xffffffff);
            random[1] = Math.floor(Math.random() * 0xffffffff);
            random[2] = Math.floor(Math.random() * 0xffffffff);
        }
        return `vstep-${Date.now()}-${Array.from(random).map((value) => value.toString(36)).join('-')}`;
    }

    async function uploadFileViaJson(file, filePath, message) {
        const base64 = await readFileAsBase64(file);
        return fetchJson('/api/upload-audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                filePath,
                content: base64,
                message
            })
        });
    }

    async function uploadFileViaChunkedR2(file, filePath) {
        const uploadId = createUploadId();
        const chunkCount = Math.ceil(file.size / R2_CHUNK_UPLOAD_BYTES);

        for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
            const start = chunkIndex * R2_CHUNK_UPLOAD_BYTES;
            const end = Math.min(file.size, start + R2_CHUNK_UPLOAD_BYTES);
            const chunk = file.slice(start, end);
            const base64 = await readFileAsBase64(chunk, 'Không thể đọc chunk file.');
            await fetchJson('/api/upload-audio', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'upload-r2-chunk',
                    uploadId,
                    filePath,
                    chunkIndex,
                    chunkCount,
                    content: base64,
                    contentType: file.type || '',
                    sizeBytes: file.size
                })
            });
        }

        return fetchJson('/api/upload-audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'complete-r2-chunk-upload',
                uploadId,
                filePath,
                chunkCount,
                contentType: file.type || '',
                sizeBytes: file.size
            })
        });
    }

    async function uploadMediaFile(file, filePath, message) {
        if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
            throw new Error(`File ${formatFileSize(file.size)} vượt giới hạn ${formatFileSize(MAX_MEDIA_UPLOAD_BYTES)}.`);
        }

        let directUploadError = null;
        if (ENABLE_DIRECT_R2_UPLOAD) {
            try {
                return await uploadFileToR2(file, filePath);
            } catch (error) {
                directUploadError = error;
                const authOrValidationError = error.stage === 'r2-ticket' && [400, 401, 403].includes(Number(error.status));
                if (authOrValidationError) {
                    throw error;
                }
            }
        }

        if (file.size > LEGACY_JSON_UPLOAD_LIMIT_BYTES) {
            if (canAttemptChunkedUpload(directUploadError)) {
                try {
                    return await uploadFileViaChunkedR2(file, filePath);
                } catch (chunkError) {
                    throw new Error(`Không upload được file lớn qua R2 chunked. ${chunkError.message || ''}`.trim());
                }
            }

            const reason = directUploadError?.message ? ` Lý do R2: ${directUploadError.message}` : '';
            throw new Error(
                `File ${formatFileSize(file.size)} quá lớn để upload qua Vercel Function. ` +
                `Hãy kiểm tra cấu hình R2/CORS hoặc nén file xuống dưới ${formatFileSize(LEGACY_JSON_UPLOAD_LIMIT_BYTES)}.${reason}`
            );
        }

        if (!canFallbackToLegacyUpload(directUploadError)) {
            throw directUploadError;
        }

        return uploadFileViaJson(file, filePath, message);
    }

    function parseOption(raw, index) {
        const fallbackLabel = String.fromCharCode(65 + index);
        const text = String(raw || '').trim();
        if (!text) return null;
        const match = text.match(/^([A-H])[\).:\-\s]+(.+)$/i);
        if (match) {
            return {
                label: match[1].toUpperCase(),
                text: match[2].trim()
            };
        }
        return {
            label: fallbackLabel,
            text
        };
    }

    function parseQuestionLines(value, contextLabel) {
        const lines = String(value || '')
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean);

        return lines.map((line, index) => {
            const parts = line.split('|').map(part => part.trim());
            if (parts.length < 3) {
                throw new Error(`${contextLabel}: dòng ${index + 1} cần đúng dạng "Câu hỏi | A. ...; B. ... | A".`);
            }

            const prompt = parts[0];
            const options = parts[1]
                .split(';')
                .map((option, optionIndex) => parseOption(option, optionIndex))
                .filter(Boolean);
            const answer = String(parts[2] || '').trim().replace(/[^A-H]/gi, '').slice(0, 1).toUpperCase();

            if (!prompt || options.length < 2 || !answer) {
                throw new Error(`${contextLabel}: dòng ${index + 1} thiếu câu hỏi, lựa chọn hoặc đáp án.`);
            }

            if (!options.some(option => option.label === answer)) {
                throw new Error(`${contextLabel}: dòng ${index + 1} có đáp án "${answer}" không nằm trong options.`);
            }

            return {
                id: `${contextLabel.toLowerCase().replace(/[^\w]+/g, '-')}-${index + 1}`,
                prompt,
                options,
                answer
            };
        });
    }

    function formatQuestionLines(questions = []) {
        return questions.map(question => {
            const options = (question.options || [])
                .map(option => `${option.label}. ${option.text}`)
                .join('; ');
            return `${question.prompt || ''} | ${options} | ${question.answer || ''}`;
        }).join('\n');
    }

    function buildQuestionHelp(skill) {
        const sample = skill === 'reading'
            ? 'The word "gloom-and-doom" is closest in meaning to? | A. hopeless; B. interesting; C. strange; D. cheerful | C'
            : 'When is the man’s appointment? | A. Friday; B. Wednesday; C. Thursday; D. Tuesday | A';
        return `Mỗi dòng: Câu hỏi | A. lựa chọn; B. lựa chọn; C. lựa chọn; D. lựa chọn | đáp án. Ví dụ: ${sample}`;
    }

    function questionOptionValue(question, label) {
        const option = (question.options || []).find(item => item.label === label);
        return option?.text || '';
    }

    function buildPlaceholderQuestions(skill, contextLabel, count) {
        const safeCount = Math.max(0, Math.min(80, Number(count) || 0));
        return Array.from({ length: safeCount }).map((_, index) => {
            const number = index + 1;
            const prompt = skill === 'reading'
                ? `${contextLabel} - Reading question ${number}?`
                : `${contextLabel} - Listening question ${number}?`;
            return {
                prompt,
                options: [
                    { label: 'A', text: 'Option A' },
                    { label: 'B', text: 'Option B' },
                    { label: 'C', text: 'Option C' },
                    { label: 'D', text: 'Option D' }
                ],
                answer: 'A'
            };
        });
    }

    function questionRowHtml(question = {}, index = 0, includeAudio = false) {
        const labels = ['A', 'B', 'C', 'D'];
        // Listening questions cần audioUrl riêng cho từng câu — học viên click
        // nút Play của câu nào sẽ nghe audio câu đó (1 lần, lock sau khi xong).
        const audioField = includeAudio ? `
                    <div class="vstep-question-builder-prompt">
                        <label class="form-label small fw-semibold">
                            <i class="bi bi-headphones me-1 text-primary"></i>Audio riêng cho câu này
                        </label>
                        <div class="d-flex gap-2 align-items-center">
                            <input type="text" class="form-control form-control-sm vstep-question-audio-url"
                                value="${escapeHtml(question.audioUrl || '')}"
                                placeholder="audio/vstep/listening/... hoặc dán URL">
                            <input type="file" class="form-control form-control-sm vstep-question-audio-file"
                                accept="audio/mp3,audio/mpeg,audio/webm,audio/ogg,audio/mp4,.mp3,.webm,.ogg,.m4a"
                                style="max-width:200px;">
                        </div>
                        <div class="vstep-help mt-1 vstep-question-audio-status"></div>
                    </div>
        ` : '';
        return `
            <div class="vstep-question-builder-row" data-include-audio="${includeAudio ? '1' : '0'}">
                <div class="vstep-question-builder-head">
                    <strong>Câu ${index + 1}</strong>
                    <button type="button" class="btn btn-sm btn-outline-danger vstep-remove-question-row" aria-label="Xóa câu hỏi">
                        <i class="bi bi-trash"></i>
                    </button>
                </div>
                <div class="vstep-question-builder-grid">
                    <div class="vstep-question-builder-prompt">
                        <label class="form-label small fw-semibold">Câu hỏi</label>
                        <input type="text" class="form-control form-control-sm vstep-question-prompt" value="${escapeHtml(question.prompt || '')}" placeholder="Nhập câu hỏi">
                    </div>
                    ${audioField}
                    ${labels.map(label => `
                        <div>
                            <label class="form-label small fw-semibold">Đáp án ${label}</label>
                            <input type="text" class="form-control form-control-sm vstep-question-option" data-label="${label}" value="${escapeHtml(questionOptionValue(question, label))}" placeholder="Option ${label}">
                        </div>
                    `).join('')}
                    <div>
                        <label class="form-label small fw-semibold">Đáp án đúng</label>
                        <input type="text" class="form-control form-control-sm text-uppercase vstep-question-answer" maxlength="1" value="${escapeHtml(question.answer || 'A')}" placeholder="A">
                    </div>
                    <div class="vstep-question-builder-prompt">
                        <label class="form-label small fw-semibold">Giải thích (hiện sau khi học viên nộp bài)</label>
                        <textarea class="form-control form-control-sm vstep-question-explanation" rows="2" placeholder="Vì sao đáp án đúng là...">${escapeHtml(question.explanation || '')}</textarea>
                    </div>
                </div>
            </div>
        `;
    }

    function refreshQuestionRowIndexes(container) {
        container.querySelectorAll('.vstep-question-builder-row').forEach((row, index) => {
            const title = row.querySelector('.vstep-question-builder-head strong');
            if (title) title.textContent = `Câu ${index + 1}`;
        });
    }

    function bindQuestionRows(container) {
        container.querySelectorAll('.vstep-remove-question-row').forEach(button => {
            button.addEventListener('click', () => {
                button.closest('.vstep-question-builder-row')?.remove();
                refreshQuestionRowIndexes(container);
            });
        });
        // Upload audio per câu cho Listening. Đọc file, base64, POST upload-audio
        // → set URL trả về vào input vstep-question-audio-url của câu đó.
        container.querySelectorAll('.vstep-question-audio-file').forEach(input => {
            input.addEventListener('change', () => uploadQuestionAudio(input));
        });
    }

    async function uploadQuestionAudio(input) {
        const file = input.files && input.files[0];
        if (!file) return;
        const row = input.closest('.vstep-question-builder-row');
        const urlInput = row?.querySelector('.vstep-question-audio-url');
        const status = row?.querySelector('.vstep-question-audio-status');
        if (status) status.textContent = 'Đang upload audio...';
        try {
            const filePath = `audio/vstep/listening/questions/${Date.now()}_${sanitizeFileName(file.name)}`;
            const result = await uploadMediaFile(
                file,
                filePath,
                `Upload VSTEP listening question audio ${filePath}`
            );
            if (urlInput) urlInput.value = result.rawUrl || filePath;
            if (status) status.textContent = '✓ Audio đã upload.';
        } catch (error) {
            if (status) status.textContent = 'Lỗi: ' + error.message;
        } finally {
            input.value = '';
        }
    }

    function renderQuestionRows(targetId, questions = []) {
        const container = $(targetId);
        if (!container) return;
        // Auto-detect: target chứa "listening" → render audio field per câu.
        const includeAudio = /listening/i.test(targetId);
        container.innerHTML = questions.map((question, index) => questionRowHtml(question, index, includeAudio)).join('');
        bindQuestionRows(container);
    }

    function collectQuestionRows(targetId, contextLabel, options = {}) {
        const validate = options.validate !== false;
        const container = $(targetId);
        const rows = Array.from(container?.querySelectorAll('.vstep-question-builder-row') || []);
        return rows.map((row, index) => {
            const prompt = row.querySelector('.vstep-question-prompt')?.value.trim() || '';
            const options = Array.from(row.querySelectorAll('.vstep-question-option'))
                .map(input => ({
                    label: input.dataset.label,
                    text: input.value.trim()
                }))
                .filter(option => option.label && option.text);
            const answer = String(row.querySelector('.vstep-question-answer')?.value || '')
                .trim()
                .replace(/[^A-D]/gi, '')
                .slice(0, 1)
                .toUpperCase();

            if (validate && (!prompt || options.length < 2 || !answer)) {
                throw new Error(`${contextLabel}: câu ${index + 1} thiếu câu hỏi, tối thiểu 2 lựa chọn hoặc đáp án đúng.`);
            }
            if (validate && !options.some(option => option.label === answer)) {
                throw new Error(`${contextLabel}: câu ${index + 1} có đáp án "${answer}" nhưng ô đáp án ${answer} đang trống.`);
            }
            const explanation = row.querySelector('.vstep-question-explanation')?.value.trim() || '';
            // audioUrl chỉ tồn tại cho Listening (row có data-include-audio=1).
            const audioUrl = row.querySelector('.vstep-question-audio-url')?.value.trim() || '';
            return {
                audioUrl,
                id: `${contextLabel.toLowerCase().replace(/[^\w]+/g, '-')}-${index + 1}`,
                prompt,
                options,
                answer,
                explanation
            };
        });
    }

    function listeningDefaultDirections(index) {
        const directions = [
            'Directions: In this part, you will hear eight short announcements or instructions. There is one question for each announcement or instruction. For each question, choose the right answer A, B, C or D.',
            'Directions: In this part, you will hear three conversations. There are twelve questions. For each question, choose the right answer A, B, C or D.',
            'Directions: In this part, you will hear three talks or lectures. There are fifteen questions. For each question, choose the right answer A, B, C or D.'
        ];
        return directions[index - 1] || directions[0];
    }

    function mediaFileInput({ id, target, dir, accept, label = 'Upload file' }) {
        return `
            <label class="form-label" for="${id}">${escapeHtml(label)}</label>
            <input type="file" class="form-control vstep-media-file" id="${id}" accept="${escapeHtml(accept)}" data-target="${escapeHtml(target)}" data-dir="${escapeHtml(dir)}">
            <div class="vstep-help mt-1" id="${id.replace(/-file$/, '')}-upload-status"></div>
        `;
    }

    function buildPlaceholderLines(skill, contextLabel, count) {
        const safeCount = Math.max(0, Math.min(80, Number(count) || 0));
        return Array.from({ length: safeCount }).map((_, index) => {
            const number = index + 1;
            const prompt = skill === 'reading'
                ? `${contextLabel} - Reading question ${number}?`
                : `${contextLabel} - Listening question ${number}?`;
            return `${prompt} | A. Option A; B. Option B; C. Option C; D. Option D | A`;
        }).join('\n');
    }

    function questionToolbar(skill, partIndex, targetId, defaultCount) {
        const countId = `${targetId}-count`;
        const contextLabel = `${skill === 'reading' ? 'Reading' : 'Listening'} Part ${partIndex}`;
        return `
            <div class="d-flex flex-wrap gap-2 align-items-end mb-2">
                <div style="width: 150px;">
                    <label class="form-label small mb-1" for="${countId}">Số câu hỏi</label>
                    <input type="number" min="0" max="80" class="form-control form-control-sm" id="${countId}" value="${defaultCount}">
                </div>
                <button type="button" class="btn btn-sm btn-outline-primary vstep-generate-question-lines"
                    data-skill="${skill}" data-context="${escapeHtml(contextLabel)}" data-count="${countId}" data-target="${targetId}">
                    <i class="bi bi-magic me-1"></i>Tạo placeholder câu hỏi
                </button>
                <button type="button" class="btn btn-sm btn-outline-secondary vstep-add-question-row"
                    data-skill="${skill}" data-context="${escapeHtml(contextLabel)}" data-target="${targetId}">
                    <i class="bi bi-plus-circle me-1"></i>Thêm câu
                </button>
                <span class="vstep-help">Mỗi câu có ô riêng cho câu hỏi, lựa chọn A/B/C/D và đáp án đúng.</span>
            </div>
        `;
    }

    function initEditors() {
        refs.listeningEditors.innerHTML = [1, 2, 3].map(index => {
            const questionId = `vstep-listening-${index}-questions`;
            const expectedCount = LISTENING_QUESTION_COUNTS[index - 1] || 0;
            return `
                <div class="vstep-part-editor">
                    <div class="vstep-editor-heading">
                        <h3 class="h6 mb-0">Listening Part ${index}</h3>
                        <span>${expectedCount} câu, audio chỉ nghe 1 lần</span>
                    </div>
                    <div class="row g-3">
                        <div class="col-lg-5">
                            <label class="form-label" for="vstep-listening-${index}-title">Tiêu đề part</label>
                            <input class="form-control" id="vstep-listening-${index}-title" value="Part ${index}">
                        </div>
                        <div class="col-lg-7">
                            <label class="form-label" for="vstep-listening-${index}-audio">Audio URL dùng trong thanh nghe</label>
                            <input class="form-control" id="vstep-listening-${index}-audio" placeholder="audio/vstep/listening/part${index}.mp3">
                        </div>
                        <div class="col-lg-7">
                            ${mediaFileInput({
                                id: `vstep-listening-${index}-file`,
                                target: `vstep-listening-${index}-audio`,
                                dir: `audio/vstep/listening/part${index}`,
                                accept: 'audio/mp3,audio/mpeg,audio/webm,audio/ogg,audio/mp4,.mp3,.webm,.ogg,.m4a',
                                label: 'Upload audio'
                            })}
                        </div>
                        <div class="col-lg-5">
                            <label class="form-label" for="vstep-listening-${index}-directions">Directions hiển thị đầu part</label>
                            <textarea class="form-control" id="vstep-listening-${index}-directions" rows="4">${escapeHtml(listeningDefaultDirections(index))}</textarea>
                        </div>
                        <div class="col-12">
                            <label class="form-label" for="${questionId}">Câu hỏi trắc nghiệm hiển thị dưới audio</label>
                            ${questionToolbar('listening', index, questionId, expectedCount)}
                            <div class="vstep-question-builder" id="${questionId}"></div>
                        </div>
                        <div class="col-12">
                            <label class="form-label" for="vstep-listening-${index}-transcript">Transcript nội bộ (tùy chọn)</label>
                            <textarea class="form-control" id="vstep-listening-${index}-transcript" rows="3"></textarea>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        refs.readingEditors.innerHTML = [1, 2, 3, 4].map(index => {
            const questionId = `vstep-reading-${index}-questions`;
            const expectedCount = READING_QUESTION_COUNTS[index - 1] || 10;
            return `
                <div class="vstep-part-editor">
                    <div class="vstep-editor-heading">
                        <h3 class="h6 mb-0">Reading Part ${index}</h3>
                        <span>Passage bên trái, ${expectedCount} câu bên phải</span>
                    </div>
                    <div class="row g-3">
                        <div class="col-lg-5">
                            <label class="form-label" for="vstep-reading-${index}-title">Tiêu đề part</label>
                            <input class="form-control" id="vstep-reading-${index}-title" value="Part ${index}">
                        </div>
                        <div class="col-12">
                            <label class="form-label" for="vstep-reading-${index}-passage">Bài đọc</label>
                            <div class="d-flex gap-1 mb-1 vstep-format-toolbar" data-target="vstep-reading-${index}-passage">
                                <button type="button" class="btn btn-sm btn-outline-secondary vstep-format-btn" data-format="bold" title="In đậm: **chữ**"><strong>B</strong></button>
                                <button type="button" class="btn btn-sm btn-outline-secondary vstep-format-btn" data-format="italic" title="In nghiêng: *chữ*"><em>I</em></button>
                                <button type="button" class="btn btn-sm btn-outline-secondary vstep-format-btn" data-format="underline" title="Gạch chân: __chữ__"><u>U</u></button>
                                <span class="vstep-help ms-2 align-self-center">Bôi đen chữ rồi bấm nút, hoặc gõ **đậm**, *nghiêng*, __gạch chân__.</span>
                            </div>
                            <textarea class="form-control" id="vstep-reading-${index}-passage" rows="8" placeholder="Nhập passage hoặc để placeholder để dựng khung trước."></textarea>
                        </div>
                        <div class="col-12">
                            <label class="form-label" for="${questionId}">Câu hỏi trắc nghiệm trong pane bên phải</label>
                            ${questionToolbar('reading', index, questionId, expectedCount)}
                            <div class="vstep-question-builder" id="${questionId}"></div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        refs.writingEditors.innerHTML = [1, 2].map(index => {
            const defaults = WRITING_DEFAULTS[index - 1] || WRITING_DEFAULTS[0];
            return `
                <div class="vstep-part-editor">
                    <div class="vstep-editor-heading">
                        <h3 class="h6 mb-0">Writing Part ${index}</h3>
                        <span>${index === 1 ? '20 phút, thư/email' : '40 phút, essay'}; chặn copy/paste ở màn học viên</span>
                    </div>
                    <div class="row g-3">
                        <div class="col-lg-4">
                            <label class="form-label" for="vstep-writing-${index}-title">Tiêu đề</label>
                            <input class="form-control" id="vstep-writing-${index}-title" value="${index === 1 ? 'Part 1: Letter / Email' : 'Part 2: Essay'}">
                        </div>
                        <div class="col-lg-4">
                            <label class="form-label" for="vstep-writing-${index}-instructions">Dòng hướng dẫn thời gian</label>
                            <input class="form-control" id="vstep-writing-${index}-instructions" value="${escapeHtml(defaults.instruction)}">
                        </div>
                        <div class="col-6 col-lg-2">
                            <label class="form-label" for="vstep-writing-${index}-min">Tối thiểu từ</label>
                            <input type="number" min="0" class="form-control" id="vstep-writing-${index}-min" value="${defaults.min}">
                        </div>
                        <div class="col-6 col-lg-2">
                            <label class="form-label" for="vstep-writing-${index}-max">Tối đa từ</label>
                            <input type="number" min="0" class="form-control" id="vstep-writing-${index}-max" value="${defaults.max}">
                        </div>
                        <div class="col-12">
                            <label class="form-label" for="vstep-writing-${index}-prompt">Đề bài chính</label>
                            <textarea class="form-control" id="vstep-writing-${index}-prompt" rows="6" placeholder="Nhập đề Writing hoặc để trống để lưu placeholder."></textarea>
                        </div>
                        <div class="col-12">
                            <label class="form-label" for="vstep-writing-${index}-extract">Trích đoạn / quote / biểu đồ (tùy chọn)</label>
                            <textarea class="form-control" id="vstep-writing-${index}-extract" rows="4" placeholder="Nếu có quote/report extract, nội dung này sẽ hiện trong khung trích dẫn dưới đề bài."></textarea>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        refs.speakingEditors.innerHTML = [1, 2, 3].map(index => {
            const timing = SPEAKING_TIMING_DEFAULTS[index - 1] || SPEAKING_TIMING_DEFAULTS[0];
            return `
                <div class="vstep-part-editor">
                    <div class="vstep-editor-heading">
                        <h3 class="h6 mb-0">Speaking Part ${index}</h3>
                        <span>Audio giới thiệu, prompt, visualizer, lưu file ghi âm</span>
                    </div>
                    <div class="row g-3">
                        <div class="col-lg-4">
                            <label class="form-label" for="vstep-speaking-${index}-title">Tiêu đề</label>
                            <input class="form-control" id="vstep-speaking-${index}-title" value="${index === 1 ? 'Part 1: Social Interaction' : index === 2 ? 'Part 2: Solution Discussion' : 'Part 3: Topic Development'}">
                        </div>
                        <div class="col-lg-5">
                            <label class="form-label" for="vstep-speaking-${index}-audio">Audio giới thiệu câu hỏi</label>
                            <input class="form-control" id="vstep-speaking-${index}-audio" placeholder="audio/vstep/speaking/part${index}.mp3">
                        </div>
                        <div class="col-lg-3">
                            ${mediaFileInput({
                                id: `vstep-speaking-${index}-file`,
                                target: `vstep-speaking-${index}-audio`,
                                dir: `audio/vstep/speaking/part${index}`,
                                accept: 'audio/mp3,audio/mpeg,audio/webm,audio/ogg,audio/mp4,.mp3,.webm,.ogg,.m4a',
                                label: 'Upload audio'
                            })}
                        </div>
                        <div class="col-lg-7">
                            <label class="form-label" for="vstep-speaking-${index}-image">Ảnh minh họa trong prompt (tùy chọn)</label>
                            <input class="form-control" id="vstep-speaking-${index}-image" placeholder="images/vstep/speaking/part${index}.png">
                        </div>
                        <div class="col-lg-3">
                            ${mediaFileInput({
                                id: `vstep-speaking-${index}-image-file`,
                                target: `vstep-speaking-${index}-image`,
                                dir: `images/vstep/speaking/part${index}`,
                                accept: 'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif',
                                label: 'Upload ảnh'
                            })}
                        </div>
                        <div class="col-lg-2">
                            <label class="form-label d-block">Timing</label>
                            <div class="form-check vstep-check-row mt-2">
                                <input class="form-check-input" type="checkbox" id="vstep-speaking-${index}-custom-timing" checked>
                                <label class="form-check-label fw-semibold" for="vstep-speaking-${index}-custom-timing">Dùng timing này</label>
                            </div>
                        </div>
                        <div class="col-6 col-lg-2">
                            <label class="form-label" for="vstep-speaking-${index}-prep">Giây chuẩn bị</label>
                            <input type="number" min="0" class="form-control" id="vstep-speaking-${index}-prep" value="${timing.prep}">
                        </div>
                        <div class="col-6 col-lg-2">
                            <label class="form-label" for="vstep-speaking-${index}-answer">Giây trả lời</label>
                            <input type="number" min="1" class="form-control" id="vstep-speaking-${index}-answer" value="${timing.answer}">
                        </div>
                        <div class="col-12">
                            <label class="form-label" for="vstep-speaking-${index}-prompt">Câu hỏi / nội dung hiển thị</label>
                            <textarea class="form-control" id="vstep-speaking-${index}-prompt" rows="7" placeholder="Nhập prompt Speaking hoặc để trống để lưu placeholder."></textarea>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        document.querySelectorAll('.vstep-media-file').forEach(input => {
            input.addEventListener('change', () => uploadMediaFromInput(input));
        });
        // Toolbar format B/I/U: bọc đoạn đang bôi đen bằng marker markdown-lite.
        // vstep_exam.js render **đậm** / *nghiêng* / __gạch chân__ qua richText().
        document.querySelectorAll('.vstep-format-btn').forEach(button => {
            button.addEventListener('click', () => {
                const toolbar = button.closest('.vstep-format-toolbar');
                const target = toolbar ? $(toolbar.dataset.target) : null;
                if (!target) return;
                const markers = { bold: '**', italic: '*', underline: '__' };
                const marker = markers[button.dataset.format] || '**';
                const start = target.selectionStart || 0;
                const end = target.selectionEnd || 0;
                const value = target.value || '';
                const selected = value.slice(start, end) || 'chữ';
                target.value = value.slice(0, start) + marker + selected + marker + value.slice(end);
                target.focus();
                target.setSelectionRange(start + marker.length, start + marker.length + selected.length);
            });
        });
        document.querySelectorAll('.vstep-generate-question-lines').forEach(button => {
            button.addEventListener('click', () => {
                const target = $(button.dataset.target);
                const count = getNumber(button.dataset.count, 0);
                if (!target) return;
                if (target.querySelector('.vstep-question-builder-row') && !confirm('Ghi đè danh sách câu hỏi hiện tại bằng placeholder mới?')) {
                    return;
                }
                renderQuestionRows(
                    button.dataset.target,
                    buildPlaceholderQuestions(button.dataset.skill, button.dataset.context, count)
                );
            });
        });
        document.querySelectorAll('.vstep-add-question-row').forEach(button => {
            button.addEventListener('click', () => {
                const target = $(button.dataset.target);
                if (!target) return;
                const current = collectQuestionRows(button.dataset.target, button.dataset.context, { validate: false });
                const nextIndex = current.length + 1;
                const nextQuestion = buildPlaceholderQuestions(button.dataset.skill, button.dataset.context, nextIndex).at(-1);
                renderQuestionRows(button.dataset.target, [...current, nextQuestion]);
            });
        });
    }

    function collectPayload() {
        const title = getValue('vstep-title');
        if (!title) throw new Error('Vui lòng nhập tên nội dung VSTEP.');

        const flow = getValue('vstep-flow') || state.currentFlow || 'practice';
        const contentSkill = getContentSkill();
        const durations = {
            listening: getNumber('vstep-duration-listening', 45),
            reading: getNumber('vstep-duration-reading', 60),
            writing: getNumber('vstep-duration-writing', 60),
            speaking: getNumber('vstep-duration-speaking', 12)
        };

        const listeningParts = shouldIncludeSkill('listening', contentSkill)
            ? [1, 2, 3].map(index => {
                const questions = collectQuestionRows(`vstep-listening-${index}-questions`, `Listening Part ${index}`);
                return {
                    title: getValue(`vstep-listening-${index}-title`) || `Part ${index}`,
                    directions: getValue(`vstep-listening-${index}-directions`) || 'Listen and choose the correct answer.',
                    audioUrl: getValue(`vstep-listening-${index}-audio`),
                    transcript: getValue(`vstep-listening-${index}-transcript`),
                    questions
                };
            })
            : [];

        const readingParts = shouldIncludeSkill('reading', contentSkill)
            ? [1, 2, 3, 4].map(index => {
                const questions = collectQuestionRows(`vstep-reading-${index}-questions`, `Reading Part ${index}`);
                return {
                    title: getValue(`vstep-reading-${index}-title`) || `Part ${index}`,
                    passage: getValue(`vstep-reading-${index}-passage`) || `Reading Part ${index} passage placeholder.`,
                    questions
                };
            })
            : [];

        const writingParts = shouldIncludeSkill('writing', contentSkill)
            ? [1, 2].map(index => {
                const defaults = WRITING_DEFAULTS[index - 1] || WRITING_DEFAULTS[0];
                return {
                    title: getValue(`vstep-writing-${index}-title`) || `Part ${index}`,
                    instructions: getValue(`vstep-writing-${index}-instructions`) || defaults.instruction,
                    prompt: getValue(`vstep-writing-${index}-prompt`) || `Writing Part ${index} prompt placeholder.`,
                    extract: getValue(`vstep-writing-${index}-extract`),
                    minWords: getNumber(`vstep-writing-${index}-min`, defaults.min),
                    maxWords: getNumber(`vstep-writing-${index}-max`, defaults.max)
                };
            })
            : [];

        const speakingParts = shouldIncludeSkill('speaking', contentSkill)
            ? [1, 2, 3].map(index => {
                const timing = SPEAKING_TIMING_DEFAULTS[index - 1] || SPEAKING_TIMING_DEFAULTS[0];
                return {
                    title: getValue(`vstep-speaking-${index}-title`) || `Part ${index}`,
                    introAudioUrl: getValue(`vstep-speaking-${index}-audio`),
                    imageUrl: getValue(`vstep-speaking-${index}-image`),
                    prompt: getValue(`vstep-speaking-${index}-prompt`) || `Speaking Part ${index} prompt placeholder.`,
                    useCustomTiming: isChecked(`vstep-speaking-${index}-custom-timing`),
                    prepSeconds: getNumber(`vstep-speaking-${index}-prep`, timing.prep),
                    answerSeconds: getNumber(`vstep-speaking-${index}-answer`, timing.answer)
                };
            })
            : [];

        const data = {
            __practice_type: VSTEP_TYPE,
            __storage_type: 'reading',
            schemaVersion: 1,
            vstep_module: true,
            vstep_flow: flow,
            vstep_practice_skill: contentSkill,
            vstep_content_kind: getValue('vstep-content-kind') || 'mock_test',
            // Trang Ôn thi / Lớp học đã bỏ ô Trạng thái: bài giao theo nhóm → luôn published.
            status: $('vstep-status') ? (getValue('vstep-status') || 'draft') : 'published',
            onthi: (flow === 'practice' || SKILL_SETS) ? collectOnthiMeta(contentSkill) : null,
            durations,
            listening: { parts: listeningParts },
            reading: { parts: readingParts },
            writing: { parts: writingParts },
            speaking: {
                readySeconds: getNumber('vstep-speaking-ready-seconds', 60),
                readyMessage: getValue('vstep-speaking-ready-message'),
                parts: speakingParts
            }
        };

        return {
            title,
            type: VSTEP_TYPE,
            description: getValue('vstep-description'),
            duration_minutes: contentSkill === 'full_test'
                ? Object.values(durations).reduce((sum, value) => sum + value, 0)
                : durations[contentSkill],
            data
        };
    }

    function previewJson() {
        try {
            const payload = collectPayload();
            refs.preview.textContent = JSON.stringify(payload, null, 2);
            refs.preview.closest('details')?.setAttribute('open', 'open');
            return payload;
        } catch (error) {
            refs.preview.textContent = error.message;
            refs.preview.closest('details')?.setAttribute('open', 'open');
            throw error;
        }
    }

    async function uploadMediaFromInput(input) {
        const file = input.files && input.files[0];
        if (!file) return;

        const targetId = input.dataset.target;
        const dir = input.dataset.dir || 'audio/vstep';
        const status = $(`${input.id.replace(/-file$/, '')}-upload-status`);
        if (status) status.textContent = 'Đang upload file...';

        try {
            const filePath = `${dir}/${Date.now()}_${sanitizeFileName(file.name)}`;
            const result = await uploadMediaFile(
                file,
                filePath,
                `Upload VSTEP media ${filePath}`
            );

            setValue(targetId, result.rawUrl || filePath);
            if (status) status.textContent = 'Đã upload file.';
        } catch (error) {
            if (status) status.textContent = error.message;
            alert(error.message);
        } finally {
            input.value = '';
        }
    }

    function flowOfSet(set) {
        return set?.data?.vstep_flow || 'practice';
    }

    function inferContentSkillFromData(data = {}) {
        const explicit = data.vstep_practice_skill;
        if (Object.prototype.hasOwnProperty.call(CONTENT_SKILL_LABELS, explicit)) return explicit;
        const filledSkills = SKILL_KEYS.filter(skill => (Array.isArray(data[skill]?.parts) && data[skill].parts.length)
            || Number(data.__counts?.parts?.[skill]) > 0);
        return filledSkills.length === 1 ? filledSkills[0] : 'full_test';
    }

    function contentSkillOfSet(set) {
        return inferContentSkillFromData(set?.data || {});
    }

    function filteredSets() {
        const keyword = getValue('vstepSetSearch').toLowerCase();
        const contentSkill = getContentSkill();
        return state.sets.filter(set => {
            if (flowOfSet(set) !== state.currentFlow) return false;
            if ((state.currentFlow === 'practice' || SKILL_SETS) && contentSkillOfSet(set) !== contentSkill) return false;
            if (!keyword) return true;
            const haystack = [
                set.title,
                set.description,
                set.data?.status,
                set.data?.vstep_content_kind,
                CONTENT_SKILL_LABELS[contentSkillOfSet(set)]
            ].join(' ').toLowerCase();
            return haystack.includes(keyword);
        });
    }

    function practiceSetCountable(set) {
        if (flowOfSet(set) !== 'practice') return false;
        if (ADMIN_MODE !== 'onthi') return true;
        return isPracticeSkill(contentSkillOfSet(set));
    }

    function summarizeSet(set) {
        const data = set?.data || {};
        // Bản tóm tắt: dùng số đếm sẵn (data.__counts); chưa có thì không hiện số câu.
        if (set?.summary) {
            const counts = data.__counts;
            return counts ? {
                listening: Number(counts.listening) || 0,
                reading: Number(counts.reading) || 0,
                writing: Number(counts.writing) || 0,
                speaking: Number(counts.speaking) || 0
            } : null;
        }
        const sum = parts => (parts || []).reduce((total, part) => total + (part.questions || []).length, 0);
        return {
            listening: sum(data.listening?.parts),
            reading: sum(data.reading?.parts),
            writing: data.writing?.parts?.length || 0,
            speaking: data.speaking?.parts?.length || 0
        };
    }

    function renderSetCounts(summary, contentSkill) {
        if (!summary) return '';
        if (contentSkill === 'full_test') {
            return `
                <span>Listening ${summary.listening}</span>
                <span>Reading ${summary.reading}</span>
                <span>Writing ${summary.writing}</span>
                <span>Speaking ${summary.speaking}</span>
            `;
        }
        const meta = PRACTICE_SKILL_META[contentSkill];
        const value = summary[contentSkill] || 0;
        return `<span>${escapeHtml(meta?.label || CONTENT_SKILL_LABELS[contentSkill] || 'VSTEP')} ${escapeHtml(String(value))} ${escapeHtml(meta?.countLabel || '')}</span>`;
    }

    function updateSetStats(sets) {
        const published = sets.filter(set => (set.data?.status || 'draft') === 'published').length;
        if (refs.statTotal) refs.statTotal.textContent = String(sets.length);
        if (refs.statPublished) refs.statPublished.textContent = String(published);
        if (refs.statDraft) refs.statDraft.textContent = String(Math.max(0, sets.length - published));
    }

    function updateOverview() {
        const practiceCount = state.sets.filter(practiceSetCountable).length;
        const lessonCount = state.sets.filter(set => flowOfSet(set) === 'lesson_exam'
            && (!SKILL_SETS || isPracticeSkill(contentSkillOfSet(set)))).length;
        if (refs.overviewStudents) refs.overviewStudents.textContent = String(state.users.length);
        if (refs.overviewPractice) refs.overviewPractice.textContent = String(practiceCount);
        if (refs.overviewLessons) refs.overviewLessons.textContent = String(lessonCount);
        if (refs.overviewResults) refs.overviewResults.textContent = String(state.results.length);
    }

    function renderSetList() {
        syncPracticeSkillUi();
        const sets = filteredSets();
        updateSetStats(sets);
        if (!sets.length) {
            const meta = PRACTICE_SKILL_META[normalizePracticeSkill(getContentSkill())];
            const name = SKILL_SETS && meta ? SET_COPY.emptyName(meta.label) : FLOW_LABELS[state.currentFlow];
            refs.setList.innerHTML = `<div class="text-secondary small">Chưa có nội dung VSTEP cho ${escapeHtml(name)}.</div>`;
            return;
        }

        refs.setList.innerHTML = sets.map(set => {
            const status = set?.data?.status || 'draft';
            const active = set.id === state.editingId ? ' active' : '';
            const date = set.created_at ? new Date(set.created_at).toLocaleDateString('vi-VN') : '';
            const summary = summarizeSet(set);
            const setSkill = contentSkillOfSet(set);
            const statusClass = status === 'published' ? 'vstep-status-published' : 'vstep-status-draft';
            const onthiText = formatOnthiMeta(set);
            // Hiện band+session nếu có (shared blueprint) hoặc cảnh báo content cũ
            // gắn vstep_class_id (per-class — đã obsolete).
            const setBand = set.band || set?.data?.vstep_band;
            const setSession = set.session_number || set?.data?.vstep_session_number;
            const legacyClassId = set?.data?.vstep_class_id;
            const taxonomyHtml = setBand && setSession
                ? `<span class="badge bg-info text-dark me-1">${escapeHtml(setBand)} - Buổi ${escapeHtml(String(setSession))}</span>`
                : legacyClassId
                    ? `<span class="badge bg-warning text-dark me-1" title="Content cũ gắn 1 lớp — không hiện trong grid shared. Xoá để dọn.">Per-class (legacy)</span>`
                    : '';
            return `
                <div class="vstep-set-item-wrap" style="position:relative;">
                    <button type="button" class="vstep-set-item${active}" data-id="${escapeHtml(set.id)}" style="padding-right:48px;">
                        <div class="vstep-set-item-top">
                            <div class="fw-bold">${escapeHtml(set.title || 'VSTEP content')}</div>
                            ${$('vstep-status') ? `<span class="vstep-status-pill ${statusClass}">${escapeHtml(status)}</span>` : ''}
                        </div>
                        <div class="vstep-set-meta">
                            <span><i class="bi bi-bullseye"></i> ${escapeHtml(CONTENT_SKILL_LABELS[setSkill] || 'VSTEP')}</span>
                            <span><i class="bi bi-clock"></i> ${escapeHtml(String(set.duration_minutes || 177))} phút</span>
                            <span><i class="bi bi-calendar3"></i> ${escapeHtml(date || '-')}</span>
                        </div>
                        ${taxonomyHtml ? `<div class="mt-1">${taxonomyHtml}</div>` : ''}
                        ${onthiText ? `<div class="vstep-set-meta vstep-set-meta-schedule"><span><i class="bi bi-calendar2-check"></i> ${escapeHtml(onthiText)}</span></div>` : ''}
                        <div class="vstep-set-counts">
                            ${renderSetCounts(summary, setSkill)}
                        </div>
                    </button>
                    <button type="button" class="btn btn-sm btn-outline-danger vstep-set-delete-btn"
                        data-delete-id="${escapeHtml(set.id)}" data-delete-title="${escapeHtml(set.title || 'VSTEP content')}"
                        title="Xoá nội dung VSTEP này"
                        style="position:absolute;top:8px;right:8px;padding:2px 8px;">
                        <i class="bi bi-trash"></i>
                    </button>
                </div>
            `;
        }).join('');

        refs.setList.querySelectorAll('[data-id]').forEach(button => {
            button.addEventListener('click', () => {
                const set = state.sets.find(item => item.id === button.dataset.id);
                if (set) fillForm(set);
            });
        });
        refs.setList.querySelectorAll('.vstep-set-delete-btn').forEach(btn => {
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                deleteContentSet(btn.dataset.deleteId, btn.dataset.deleteTitle);
            });
        });
    }

    async function deleteContentSet(id, title) {
        if (!id) return;
        const msg = `Xoá nội dung "${title || id}"?\n\n`
            + `Sẽ dọn luôn các assignment đang trỏ đến content này (HV mất quyền truy cập).\n`
            + `Hành động này KHÔNG thể hoàn tác.`;
        if (!window.confirm(msg)) return;
        try {
            await fetchJson(`/api/vstep/contents/delete?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
            // Nếu đang edit content vừa xoá → reset form.
            if (state.editingId === id) {
                state.editingId = '';
                resetForm();
            }
            await loadSets({ fresh: true });
        } catch (error) {
            alert('Không thể xoá: ' + error.message);
        }
    }

    // Gộp các lần gọi trùng lúc đang tải (init + loadGroups + loadResults cùng gọi).
    // fresh = true (ngay sau khi lưu/xoá): luôn tải mới, không dùng lần tải đang chạy dở
    // (lần đó bắt đầu TRƯỚC khi lưu → dữ liệu cũ).
    const inflight = {};
    function once(key, task, fresh = false) {
        if (fresh || !inflight[key]) {
            const run = Promise.resolve().then(task).finally(() => {
                if (inflight[key] === run) delete inflight[key];
            });
            inflight[key] = run;
        }
        return inflight[key];
    }

    function loadSets({ fresh = false } = {}) {
        return once('sets', loadSetsNow, fresh);
    }

    async function loadSetsNow() {
        if (!state.sets.length) refs.setList.innerHTML = '<div class="text-secondary small">Đang tải dữ liệu...</div>';
        try {
            // Bản tóm tắt (không kèm câu hỏi) — bấm vào bộ đề mới tải đủ nội dung để sửa.
            const flowQuery = PAGE.forceFlow ? `flow=${encodeURIComponent(PAGE.forceFlow)}&` : '';
            const result = await fetchJson(`/api/vstep/contents/list?${flowQuery}view=summary`);
            state.sets = (result.sets || []).sort((a, b) =>
                String(a.title || '').localeCompare(String(b.title || ''), 'vi', { numeric: true })
            );
            updateOverview();
            renderSetList();
            renderAssignmentOptions();
            populateCombinedSelects();
            renderCombinedList();
        } catch (error) {
            refs.setList.innerHTML = `<div class="text-danger small">${escapeHtml(error.message)}</div>`;
        }
    }

    // ===== BỘ ĐỀ TỔNG HỢP: ghép 4 bộ per-skill thành 1 đề hoàn chỉnh =====
    function setsForSkill(skill) {
        return (state.sets || []).filter(s => {
            const sk = String(s?.data?.vstep_practice_skill || '').toLowerCase();
            return sk === skill && !s?.data?.combined_refs; // loại chính các bộ tổng hợp
        });
    }
    function populateCombinedSelects() {
        const map = { reading: 'vstep-combined-reading', listening: 'vstep-combined-listening', writing: 'vstep-combined-writing', speaking: 'vstep-combined-speaking' };
        Object.entries(map).forEach(([skill, id]) => {
            const sel = document.getElementById(id);
            if (!sel) return;
            const cur = sel.value;
            const opts = setsForSkill(skill)
                .map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.title || s.id)}</option>`)
                .join('');
            sel.innerHTML = `<option value="">— Chọn bộ ${skill} —</option>` + opts;
            if (cur) sel.value = cur;
        });
    }
    function renderCombinedList() {
        const el = document.getElementById('vstep-combined-list');
        if (!el) return;
        const combined = (state.sets || []).filter(s => s?.data?.combined_refs);
        if (!combined.length) {
            el.innerHTML = '<div class="text-secondary small">Chưa có bộ đề tổng hợp nào. Tạo ở khung phía trên.</div>';
            return;
        }
        const titleById = new Map((state.sets || []).map(s => [s.id, s.title || s.id]));
        const skillRow = (icon, label, id) =>
            `<div class="small text-secondary"><i class="bi ${icon} me-1"></i>${label}: ${id ? escapeHtml(titleById.get(id) || '(đã xoá)') : '<span class="text-danger">chưa chọn</span>'}</div>`;
        el.innerHTML = combined.map(s => {
            const r = s.data.combined_refs || {};
            const status = s.status || s.data?.status || 'draft';
            return `
                <div class="border rounded p-2 mb-2 d-flex justify-content-between align-items-start gap-2">
                    <div>
                        <strong>${escapeHtml(s.title || s.id)}</strong>
                        <span class="badge bg-${status === 'published' ? 'success' : 'secondary'} ms-1">${escapeHtml(status)}</span>
                        <div class="mt-1">
                            ${skillRow('bi-book', 'Reading', r.reading)}
                            ${skillRow('bi-headphones', 'Listening', r.listening)}
                            ${skillRow('bi-pencil-square', 'Writing', r.writing)}
                            ${skillRow('bi-mic', 'Speaking', r.speaking)}
                        </div>
                    </div>
                    <button type="button" class="btn btn-sm btn-outline-danger vstep-combined-delete-btn" data-id="${escapeHtml(s.id)}" data-title="${escapeHtml(s.title || '')}" title="Xoá">
                        <i class="bi bi-trash"></i>
                    </button>
                </div>`;
        }).join('');
        el.querySelectorAll('.vstep-combined-delete-btn').forEach(btn => {
            btn.addEventListener('click', () => deleteContentSet(btn.dataset.id, btn.dataset.title));
        });
    }

    async function createCombinedSet() {
        const alertEl = document.getElementById('vstep-combined-alert');
        const setAlert = (msg, type) => { if (alertEl) { alertEl.className = `small mt-2 text-${type}`; alertEl.textContent = msg; } };
        const title = (document.getElementById('vstep-combined-title')?.value || '').trim();
        const refs4 = {
            reading: document.getElementById('vstep-combined-reading')?.value || '',
            listening: document.getElementById('vstep-combined-listening')?.value || '',
            writing: document.getElementById('vstep-combined-writing')?.value || '',
            speaking: document.getElementById('vstep-combined-speaking')?.value || ''
        };
        if (!title) return setAlert('Nhập tên bộ đề tổng hợp.', 'warning');
        const missing = Object.entries(refs4).filter(([, v]) => !v).map(([k]) => k);
        if (missing.length) return setAlert('Chưa chọn đủ 4 kỹ năng (thiếu: ' + missing.join(', ') + ').', 'warning');
        const btn = document.getElementById('vstep-combined-create-btn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Đang tạo...'; }
        try {
            await fetchJson('/api/vstep/contents/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title,
                    flow: 'practice',
                    status: 'published',
                    duration_minutes: 177,
                    data: {
                        __practice_type: 'vstep', vstep_module: true,
                        vstep_flow: 'practice', vstep_content_kind: 'mock_test',
                        vstep_practice_skill: 'full_test', status: 'published',
                        vstep_is_combined: true, combined_refs: refs4
                    }
                })
            });
            setAlert('Đã tạo bộ đề tổng hợp "' + title + '". Học viên sẽ thấy ở mục Bộ đề tổng hợp (full test).', 'success');
            const t = document.getElementById('vstep-combined-title'); if (t) t.value = '';
            await loadSets({ fresh: true });
        } catch (error) {
            setAlert('Lỗi: ' + error.message, 'danger');
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-plus-circle me-1"></i>Tạo bộ đề tổng hợp'; }
        }
    }

    async function saveSet() {
        let payload;
        try {
            payload = previewJson();
        } catch (error) {
            alert(error.message);
            return;
        }

        // Defense-in-depth: nếu trang Ôn thi / Lớp Học hardcode flow, ép
        // payload.data.vstep_flow để tránh admin lỡ tạo nhầm flow ngược lại.
        if (PAGE.forceFlow) {
            payload.data = payload.data || {};
            payload.data.vstep_flow = PAGE.forceFlow;
        }

        // Hook cho module "tạo bài học theo buổi" (admin_vstep_class_lessons.js):
        // cho phép inject thêm metadata (vstep_class_id, vstep_session_number...)
        // vào payload.data trước khi POST. Hook trả về Promise để module bên ngoài
        // có thể đồng bộ state nếu cần.
        if (typeof window.__VSTEP_PAYLOAD_HOOK__ === 'function') {
            try { await window.__VSTEP_PAYLOAD_HOOK__(payload); } catch (e) { console.warn(e); }
        }

        refs.saveBtn.disabled = true;
        refs.saveBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Đang lưu...';

        try {
            const isUpdate = Boolean(state.editingId);
            const result = await fetchJson(isUpdate ? `/api/vstep/contents/update?id=${encodeURIComponent(state.editingId)}` : '/api/vstep/contents/create', {
                method: isUpdate ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            state.editingId = result.set?.id || result.content?.id || state.editingId;
            state.currentFlow = payload.data.vstep_flow || state.currentFlow;
            state.currentContentSkill = payload.data.vstep_practice_skill || state.currentContentSkill;
            setValue('vstep-flow', state.currentFlow);
            setValue('vstep-practice-skill', state.currentContentSkill);
            await loadSets({ fresh: true });

            // Hook event cho module ngoài (admin_vstep_class_lessons.js) biết
            // content vừa save để refresh grid + navigate về danh sách buổi.
            window.dispatchEvent(new CustomEvent('vstep:content-saved', {
                detail: { content: result.set || result.content, payload, isUpdate }
            }));

            alert('Đã lưu nội dung VSTEP.');
        } catch (error) {
            alert(error.message);
        } finally {
            refs.saveBtn.disabled = false;
            refs.saveBtn.innerHTML = '<i class="bi bi-cloud-upload me-1"></i> Lưu nội dung';
        }
    }

    function resetForm() {
        state.editingId = '';
        refs.form.reset();
        initEditors();
        const contentSkill = SKILL_SETS
            ? normalizePracticeSkill(state.currentContentSkill)
            : (state.currentContentSkill || DEFAULT_CONTENT_SKILL);
        state.currentContentSkill = contentSkill;
        setValue('vstep-flow', state.currentFlow);
        setValue('vstep-practice-skill', contentSkill);
        setValue('vstep-content-kind', state.currentFlow === 'lesson_exam' ? (SKILL_SETS ? 'lesson' : 'assigned_exam') : 'mock_test');
        setValue('vstep-onthi-track', normalizeOnthiTrack(null, contentSkill));
        setValue('vstep-onthi-order', '');
        setValue('vstep-onthi-exam-date', '');
        setValue('vstep-onthi-access-from', '');
        setValue('vstep-onthi-access-until', '');
        setValue('vstep-onthi-deadline', '');
        setValue('vstep-onthi-notify-hours', 24);
        setChecked('vstep-onthi-required', true);
        setValue('vstep-duration-listening', 45);
        setValue('vstep-duration-reading', 60);
        setValue('vstep-duration-writing', 60);
        setValue('vstep-duration-speaking', 12);
        setValue('vstep-speaking-ready-seconds', 60);
        setValue('vstep-speaking-ready-message', 'Bạn đeo tai nghe để làm bài thi nói. Bài làm sẽ được thu âm trực tiếp.');
        updateSkillEditorVisibility();
        if (!SKILL_SETS) {
            refs.formTitle.textContent = `Tạo ${FLOW_LABELS[state.currentFlow]} VSTEP mới`;
        }
        refs.preview.textContent = '{}';
        renderSetList();
    }

    // Danh sách chỉ có bản tóm tắt (không kèm câu hỏi) → tải đủ nội dung rồi mới đổ vào form.
    let fillRequestId = 0;
    async function fillForm(set) {
        if (!set) return;
        const requestId = ++fillRequestId;
        let full = set;
        if (set.summary) {
            state.editingId = set.id;
            showContentFlow(flowOfSet(set), { reset: false });
            if (refs.formTitle) refs.formTitle.textContent = `Đang tải: ${set.title || 'VSTEP content'}...`;
            try {
                const result = await fetchJson(`/api/vstep/contents/get?id=${encodeURIComponent(set.id)}`);
                full = result.set || null;
            } catch (error) {
                if (requestId === fillRequestId) {
                    alert(`Không tải được nội dung: ${error.message}`);
                    resetForm();
                }
                return;
            }
            // Admin đã bấm bộ đề khác trong lúc chờ → bỏ kết quả cũ.
            if (requestId !== fillRequestId || !full) return;
            const index = state.sets.findIndex(item => item.id === full.id);
            if (index >= 0) state.sets[index] = full;
        }
        fillFormNow(full);
    }

    function fillFormNow(set) {
        const data = set.data || {};
        state.editingId = set.id;
        state.currentFlow = flowOfSet(set);
        showContentFlow(state.currentFlow, { reset: false });
        refs.form.reset();
        initEditors();
        refs.formTitle.textContent = `Đang sửa: ${set.title || 'VSTEP content'}`;
        const inferredSkill = inferContentSkillFromData(data);
        const contentSkill = SKILL_SETS ? normalizePracticeSkill(inferredSkill) : inferredSkill;
        state.currentContentSkill = contentSkill;
        setValue('vstep-title', set.title || '');
        setValue('vstep-description', set.description || '');
        setValue('vstep-flow', data.vstep_flow || state.currentFlow);
        setValue('vstep-practice-skill', contentSkill);
        setValue('vstep-content-kind', data.vstep_content_kind || 'mock_test');
        setValue('vstep-status', data.status || 'draft');
        const onthi = data.onthi && typeof data.onthi === 'object' ? data.onthi : {};
        setValue('vstep-onthi-track', normalizeOnthiTrack(onthi.track, contentSkill));
        setValue('vstep-onthi-order', onthi.order || '');
        setValue('vstep-onthi-exam-date', toDateInputValue(onthi.examDate));
        setValue('vstep-onthi-access-from', toDateTimeLocalValue(onthi.accessFrom));
        setValue('vstep-onthi-access-until', toDateTimeLocalValue(onthi.accessUntil));
        setValue('vstep-onthi-deadline', toDateTimeLocalValue(onthi.deadlineAt));
        setValue('vstep-onthi-notify-hours', onthi.notifyBeforeHours || 24);
        setChecked('vstep-onthi-required', onthi.required !== false);
        setValue('vstep-duration-listening', data.durations?.listening || 45);
        setValue('vstep-duration-reading', data.durations?.reading || 60);
        setValue('vstep-duration-writing', data.durations?.writing || 60);
        setValue('vstep-duration-speaking', data.durations?.speaking || 12);

        (data.listening?.parts || []).slice(0, 3).forEach((part, idx) => {
            const index = idx + 1;
            setValue(`vstep-listening-${index}-title`, part.title || `Part ${index}`);
            setValue(`vstep-listening-${index}-audio`, part.audioUrl || '');
            setValue(`vstep-listening-${index}-directions`, part.directions || '');
            renderQuestionRows(`vstep-listening-${index}-questions`, part.questions || []);
            setValue(`vstep-listening-${index}-questions-count`, (part.questions || []).length);
            setValue(`vstep-listening-${index}-transcript`, part.transcript || '');
        });

        (data.reading?.parts || []).slice(0, 4).forEach((part, idx) => {
            const index = idx + 1;
            setValue(`vstep-reading-${index}-title`, part.title || `Part ${index}`);
            setValue(`vstep-reading-${index}-passage`, part.passage || '');
            renderQuestionRows(`vstep-reading-${index}-questions`, part.questions || []);
            setValue(`vstep-reading-${index}-questions-count`, (part.questions || []).length);
        });

        (data.writing?.parts || []).slice(0, 2).forEach((part, idx) => {
            const index = idx + 1;
            const defaults = WRITING_DEFAULTS[index - 1] || WRITING_DEFAULTS[0];
            setValue(`vstep-writing-${index}-title`, part.title || `Part ${index}`);
            setValue(`vstep-writing-${index}-instructions`, part.instructions || part.directions || defaults.instruction);
            setValue(`vstep-writing-${index}-prompt`, part.prompt || '');
            setValue(`vstep-writing-${index}-extract`, part.extract || part.quote || part.reportExtract || '');
            setValue(`vstep-writing-${index}-min`, part.minWords || defaults.min);
            setValue(`vstep-writing-${index}-max`, part.maxWords || defaults.max);
        });

        setValue('vstep-speaking-ready-seconds', data.speaking?.readySeconds || 60);
        setValue('vstep-speaking-ready-message', data.speaking?.readyMessage || '');
        (data.speaking?.parts || []).slice(0, 3).forEach((part, idx) => {
            const index = idx + 1;
            const timing = SPEAKING_TIMING_DEFAULTS[index - 1] || SPEAKING_TIMING_DEFAULTS[0];
            setValue(`vstep-speaking-${index}-title`, part.title || `Part ${index}`);
            setValue(`vstep-speaking-${index}-audio`, part.introAudioUrl || '');
            setValue(`vstep-speaking-${index}-image`, part.imageUrl || part.image || '');
            setValue(`vstep-speaking-${index}-prompt`, part.prompt || '');
            setChecked(`vstep-speaking-${index}-custom-timing`, part.useCustomTiming === true);
            setValue(`vstep-speaking-${index}-prep`, Number.isFinite(Number(part.prepSeconds)) ? part.prepSeconds : timing.prep);
            setValue(`vstep-speaking-${index}-answer`, Number.isFinite(Number(part.answerSeconds)) ? part.answerSeconds : timing.answer);
        });

        refs.preview.textContent = JSON.stringify({
            title: set.title,
            type: VSTEP_TYPE,
            description: set.description || '',
            duration_minutes: set.duration_minutes,
            data
        }, null, 2);
        updateSkillEditorVisibility();
        renderSetList();
    }

    function setStudentAlert(message, type = 'info') {
        if (!refs.studentAlert) return;
        refs.studentAlert.className = `alert alert-${type} small mb-0`;
        refs.studentAlert.textContent = message;
    }

    function loadUsers({ fresh = false } = {}) {
        return once('users', loadUsersNow, fresh);
    }

    async function loadUsersNow() {
        try {
            // Filter HV theo learning_program của trang: admin Ôn thi chỉ
            // thấy HV Ôn thi, admin Lớp Học chỉ thấy HV Lớp Học. Legacy: tất cả.
            const listUrl = PAGE.learningProgram
                ? `/api/vstep/students/list?learning_program=${encodeURIComponent(PAGE.learningProgram)}`
                : '/api/vstep/students/list';
            const result = await fetchJson(listUrl);
            state.users = result.students || [];
            updateOverview();
            renderUsers();
        } catch (error) {
            if (refs.usersBody) {
                refs.usersBody.innerHTML = `<tr><td colspan="7" class="text-danger text-center py-3">${escapeHtml(error.message)}</td></tr>`;
            } else {
                console.warn('Không thể tải danh sách học viên VSTEP:', error.message);
            }
        }
    }

    // Set HV đang được tick để bulk delete (giữ qua re-render do search).
    const selectedStudentIds = new Set();

    function renderUsers() {
        renderClassStudentOptions();
        renderAssignmentOptions();
        if (!refs.usersBody) return;
        const keyword = getValue('vstepStudentSearch').toLowerCase();
        const users = state.users.filter(user => {
            if (!keyword) return true;
            return [
                user.account_code,
                user.username,
                user.full_name,
                user.email,
                user.phone_number
            ].join(' ').toLowerCase().includes(keyword);
        });
        // Đồng bộ selected set: bỏ HV không còn trong list (vd vừa xoá).
        const visibleIds = new Set(users.map(u => String(u.id)));
        Array.from(selectedStudentIds).forEach(id => {
            if (!visibleIds.has(String(id))) selectedStudentIds.delete(id);
        });

        const userColspan = GROUPS_ENABLED ? 10 : 9;
        if (!users.length) {
            refs.usersBody.innerHTML = `<tr><td colspan="${userColspan}" class="text-center text-muted py-3">Chưa có học viên VSTEP.</td></tr>`;
            updateBulkBar();
            return;
        }
        refs.usersBody.innerHTML = users.map(user => {
            const id = escapeHtml(String(user.id));
            const checked = selectedStudentIds.has(String(user.id)) ? 'checked' : '';
            return `
            <tr data-student-id="${id}">
                <td><input type="checkbox" class="form-check-input vstep-student-check" value="${id}" ${checked}></td>
                <td><span class="vstep-code-pill">${escapeHtml(user.account_code || user.username || '-')}</span></td>
                <td class="fw-semibold">${escapeHtml(user.full_name || '-')}</td>
                ${GROUPS_ENABLED ? `<td>${groupPill(groupOfStudent(user.id))}</td>` : ''}
                <td>${escapeHtml(user.band || '-')}</td>
                <td><span class="vstep-status-pill ${user.practice_access === false ? 'vstep-status-draft' : 'vstep-status-published'}">${user.practice_access === false ? 'Tắt' : 'Bật'}</span></td>
                <td>${escapeHtml(user.email || '-')}</td>
                <td><span class="vstep-device-pill">${escapeHtml(String(user.device_count || 0))}/${escapeHtml(String(user.device_limit || 2))}</span></td>
                <td>${escapeHtml(user.expires_at ? new Date(user.expires_at).toLocaleDateString('vi-VN') : '-')}</td>
                <td class="text-end">
                    <button type="button" class="btn btn-sm btn-outline-primary me-1 vstep-student-edit-btn" data-id="${id}" title="Sửa">
                        <i class="bi bi-pencil-square"></i>
                    </button>
                    <button type="button" class="btn btn-sm btn-outline-danger vstep-student-delete-btn" data-id="${id}" title="Xoá">
                        <i class="bi bi-trash"></i>
                    </button>
                </td>
            </tr>
        `;
        }).join('');
        renderClassStudentOptions();
        renderAssignmentOptions();

        // Bind handlers cho checkbox + nút action.
        refs.usersBody.querySelectorAll('.vstep-student-check').forEach(cb => {
            cb.addEventListener('change', () => {
                if (cb.checked) selectedStudentIds.add(cb.value);
                else selectedStudentIds.delete(cb.value);
                updateBulkBar();
                syncSelectAllCheckbox(users);
            });
        });
        refs.usersBody.querySelectorAll('.vstep-student-edit-btn').forEach(btn => {
            btn.addEventListener('click', () => openEditStudentModal(btn.dataset.id));
        });
        refs.usersBody.querySelectorAll('.vstep-student-delete-btn').forEach(btn => {
            btn.addEventListener('click', () => deleteStudents([btn.dataset.id]));
        });

        updateBulkBar();
        syncSelectAllCheckbox(users);
    }

    function updateBulkBar() {
        const bar = $('vstepStudentsBulkBar');
        const countEl = $('vstepStudentsBulkCount');
        if (!bar || !countEl) return;
        const count = selectedStudentIds.size;
        countEl.textContent = String(count);
        bar.classList.toggle('d-none', count === 0);
    }

    function syncSelectAllCheckbox(visibleUsers) {
        const selectAll = $('vstepStudentsSelectAll');
        if (!selectAll) return;
        const ids = visibleUsers.map(u => String(u.id));
        if (!ids.length) {
            selectAll.checked = false;
            selectAll.indeterminate = false;
            return;
        }
        const tickedCount = ids.filter(id => selectedStudentIds.has(id)).length;
        selectAll.checked = tickedCount === ids.length;
        selectAll.indeterminate = tickedCount > 0 && tickedCount < ids.length;
    }

    async function deleteStudents(ids) {
        if (!Array.isArray(ids) || !ids.length) return;
        const single = ids.length === 1;
        const target = single
            ? (() => {
                const u = state.users.find(x => String(x.id) === String(ids[0]));
                return u ? `"${u.full_name || u.account_code || u.email}"` : 'học viên này';
            })()
            : `${ids.length} học viên`;
        const msg = `Xoá ${target} khỏi hệ thống?\n\n`
            + `Sẽ xoá HẲN: profile, tài khoản đăng nhập, bài đã giao, kết quả, lớp đang tham gia.\n`
            + `Hành động này KHÔNG thể hoàn tác.`;
        if (!window.confirm(msg)) return;
        try {
            const result = await fetchJson('/api/vstep/students/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids })
            });
            const summary = `Đã xoá ${result.deleted || 0} HV` +
                (result.notFound ? `, ${result.notFound} không tìm thấy` : '') +
                (result.errors?.length ? `, ${result.errors.length} lỗi` : '') + '.';
            setStudentAlert(summary, result.errors?.length ? 'warning' : 'success');
            // Bỏ tick ngay với các ids đã xử lý.
            ids.forEach(id => selectedStudentIds.delete(String(id)));
            await loadUsers({ fresh: true });
        } catch (error) {
            setStudentAlert('Không thể xoá: ' + error.message, 'danger');
        }
    }

    function openEditStudentModal(studentId) {
        const user = state.users.find(u => String(u.id) === String(studentId));
        if (!user) return;
        const modalEl = $('vstepEditStudentModal');
        if (!modalEl) return alert('Thiếu modal edit trong DOM.');
        setValue('vstepEditStudentId', user.id);
        setValue('vstepEditStudentAccountCode', user.account_code || user.username || '');
        setValue('vstepEditStudentFullName', user.full_name || '');
        setValue('vstepEditStudentEmail', user.email || '');
        setValue('vstepEditStudentPhone', user.phone_number || '');
        setValue('vstepEditStudentBand', user.band || 'B1');
        setValue('vstepEditStudentDeviceLimit', String(user.device_limit || 2));
        setValue('vstepEditStudentExpiresAt', user.expires_at ? String(user.expires_at).slice(0, 10) : '');
        const pa = $('vstepEditStudentPracticeAccess');
        if (pa) pa.checked = user.practice_access !== false;
        const alertEl = $('vstepEditStudentAlert');
        if (alertEl) { alertEl.classList.add('d-none'); alertEl.textContent = ''; }
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
    }

    async function saveEditStudent() {
        const id = getValue('vstepEditStudentId');
        if (!id) return;
        const btn = $('vstepEditStudentSaveBtn');
        const alertEl = $('vstepEditStudentAlert');
        const showAlert = (msg, type = 'danger') => {
            if (!alertEl) return;
            alertEl.className = `alert alert-${type} mb-0 small`;
            alertEl.textContent = msg;
            alertEl.classList.remove('d-none');
        };
        if (btn) btn.disabled = true;
        try {
            await fetchJson('/api/vstep/students/update', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id,
                    accountCode: getValue('vstepEditStudentAccountCode') || null,
                    fullName: getValue('vstepEditStudentFullName') || null,
                    phone: getValue('vstepEditStudentPhone') || null,
                    band: getValue('vstepEditStudentBand') || 'B1',
                    deviceLimit: getNumber('vstepEditStudentDeviceLimit', 2),
                    expiresAt: getValue('vstepEditStudentExpiresAt') || null,
                    practiceAccess: isChecked('vstepEditStudentPracticeAccess')
                })
            });
            showAlert('Đã cập nhật.', 'success');
            await loadUsers({ fresh: true });
            setTimeout(() => {
                const modalEl = $('vstepEditStudentModal');
                if (modalEl) bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            }, 600);
        } catch (error) {
            showAlert(error.message || 'Không thể lưu.');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function createStudent(event) {
        event.preventDefault();
        const accountCode = getValue('vstep-student-account');
        if (!accountCode) {
            setStudentAlert('Vui lòng nhập mã học viên.', 'warning');
            return;
        }
        refs.createStudentBtn.disabled = true;
        try {
            const notes = ['[VSTEP]', getValue('vstep-student-notes')].filter(Boolean).join(' ');
            const result = await fetchJson('/api/vstep/students/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    accountCode,
                    email: getValue('vstep-student-email') || undefined,
                    fullName: getValue('vstep-student-name') || undefined,
                    phone: getValue('vstep-student-phone') || undefined,
                    band: getValue('vstep-student-band') || 'B1',
                    practiceAccess: isChecked('vstep-student-practice-access'),
                    password: getValue('vstep-student-password') || undefined,
                    deviceLimit: getNumber('vstep-student-device-limit', 2),
                    startedOn: getValue('vstep-student-started') || undefined,
                    expiresAt: getValue('vstep-student-expires') || undefined,
                    notes,
                    course: 'VSTEP',
                    // Gắn theo trang admin đang đứng: 'vstep_onthi' / 'vstep_lophoc'.
                    // Legacy admin (PAGE.learningProgram null) → mặc định lophoc.
                    learningProgram: PAGE.learningProgram || 'vstep_lophoc',
                    groupId: GROUPS_ENABLED ? (getValue('vstep-student-group') || undefined) : undefined
                })
            });
            const keepGroup = getValue('vstep-student-group');
            refs.studentForm.reset();
            setValue('vstep-student-group', keepGroup);
            setValue('vstep-student-device-limit', 2);
            setValue('vstep-student-band', 'B1');
            setValue('vstep-student-started', '');
            setValue('vstep-student-expires', '');
            const practiceAccess = $('vstep-student-practice-access');
            if (practiceAccess) practiceAccess.checked = true;
            const temp = result.temporaryPassword ? ` Mật khẩu tạm: ${result.temporaryPassword}` : '';
            const groupNote = result.group ? ` Đã thêm vào ${G.noun} "${result.group.title}".` : '';
            const groupWarn = result.groupError ? ` Chưa thêm được vào nhóm: ${result.groupError}.` : '';
            setStudentAlert(`Đã tạo học viên VSTEP.${temp}${groupNote}${groupWarn}`, result.groupError ? 'warning' : 'success');
            await loadUsers({ fresh: true });
            if (GROUPS_ENABLED) await loadGroups({ fresh: true });
        } catch (error) {
            setStudentAlert(error.message, 'danger');
        } finally {
            refs.createStudentBtn.disabled = false;
        }
    }

    function setImportAlert(message, type = 'info') {
        if (!refs.importAlert) return;
        refs.importAlert.className = `alert alert-${type} small mt-3 mb-0`;
        // Preserve line breaks (\n) cho mass-import error detail.
        refs.importAlert.style.whiteSpace = 'pre-line';
        refs.importAlert.textContent = message;
    }

    function splitImportLine(line) {
        const delimiter = line.includes('\t') ? '\t' : ',';
        return line.split(delimiter).map(value => value.trim());
    }

    function parseBooleanCell(value, fallback = true) {
        const normalized = String(value || '').trim().toLowerCase();
        if (!normalized) return fallback;
        return ['1', 'true', 'yes', 'y', 'co', 'có', 'bat', 'bật'].includes(normalized);
    }

    function parseStudentImportRows(text) {
        const rows = String(text || '')
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean)
            .map(splitImportLine);
        if (!rows.length) return [];

        const headerAliases = {
            accountcode: 'accountCode',
            account_code: 'accountCode',
            ma: 'accountCode',
            code: 'accountCode',
            full_name: 'fullName',
            fullname: 'fullName',
            name: 'fullName',
            ho_ten: 'fullName',
            phone_number: 'phone',
            phone: 'phone',
            sdt: 'phone',
            email: 'email',
            band: 'band',
            level: 'band',
            expiresat: 'expiresAt',
            expires_at: 'expiresAt',
            expire_date: 'expiresAt',
            startedon: 'startedOn',
            started_on: 'startedOn',
            start_date: 'startedOn',
            ngay_khai_giang: 'startedOn',
            practiceaccess: 'practiceAccess',
            practice_access: 'practiceAccess',
            password: 'password',
            notes: 'notes',
            learningprogram: 'learningProgram',
            learning_program: 'learningProgram',
            module: 'learningProgram',
            devicelimit: 'deviceLimit',
            device_limit: 'deviceLimit',
            username: 'username',
            classname: 'className',
            class_name: 'className',
            ten_lop: 'className',
            tenlop: 'className',
            lop_hoc: 'className',
            scheduletype: 'scheduleType',
            schedule_type: 'scheduleType',
            ca_hoc: 'scheduleType',
            cahoc: 'scheduleType',
            ca: 'scheduleType'
        };
        const first = rows[0].map(cell => cell.toLowerCase().replace(/\s+/g, '_'));
        const hasHeader = first.some(cell => headerAliases[cell]);
        const headers = hasHeader
            ? first.map(cell => headerAliases[cell] || cell)
            : ['accountCode', 'fullName', 'email', 'phone', 'band', 'startedOn', 'expiresAt', 'practiceAccess', 'password', 'notes'];
        const dataRows = hasHeader ? rows.slice(1) : rows;

        return dataRows.map(row => headers.reduce((acc, key, index) => {
            if (!key) return acc;
            const value = row[index] || '';
            if (key === 'practiceAccess') acc.practiceAccess = parseBooleanCell(value, true);
            else if (key) acc[key] = value;
            return acc;
        }, {})).filter(item => item.accountCode || item.email);
    }

    // Đọc file upload (xlsx/xls/csv/tsv/txt) → TSV string → fill vào textarea
    // để admin xem preview + dùng parseStudentImportRows() như paste tay.
    async function handleImportFileChange(input) {
        const file = input.files && input.files[0];
        if (!file) return;
        const name = String(file.name || '').toLowerCase();
        const ext = name.split('.').pop();
        try {
            let text = '';
            if (ext === 'xlsx' || ext === 'xls') {
                // Yêu cầu thư viện SheetJS (XLSX) đã load qua CDN.
                if (typeof window.XLSX === 'undefined') {
                    throw new Error('Thư viện đọc Excel (SheetJS) chưa load. Vui lòng F5 trang và thử lại.');
                }
                const buffer = await file.arrayBuffer();
                const workbook = window.XLSX.read(buffer, { type: 'array' });
                const firstSheetName = workbook.SheetNames[0];
                if (!firstSheetName) throw new Error('File Excel rỗng — không có sheet nào.');
                const sheet = workbook.Sheets[firstSheetName];
                // FS='\t' → TSV để parseStudentImportRows tự detect delimiter.
                text = window.XLSX.utils.sheet_to_csv(sheet, { FS: '\t', blankrows: false });
            } else if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
                text = await file.text();
            } else {
                throw new Error(`Định dạng .${ext} không hỗ trợ. Dùng .xlsx, .xls, .csv, .tsv hoặc .txt.`);
            }
            setValue('vstepImportText', text);
            // Tự đếm số dòng hợp lệ để feedback admin trước khi bấm Import.
            const preview = parseStudentImportRows(text);
            setImportAlert(
                `Đã nạp file "${file.name}" — phát hiện ${preview.length} dòng học viên. Bấm "Import học viên" để tiếp tục.`,
                preview.length ? 'success' : 'warning'
            );
        } catch (error) {
            setImportAlert('Lỗi đọc file: ' + error.message, 'danger');
        } finally {
            // Reset input để admin có thể chọn lại cùng file nếu cần.
            input.value = '';
        }
    }

    function downloadImportTemplateCSV() {
        const headers = [
            'accountCode', 'fullName', 'email', 'phone', 'band',
            'startedOn', 'expiresAt', 'practiceAccess', 'password',
            'className', 'scheduleType'
        ];
        const sample = [
            'VSTEP001', 'Nguyễn Văn A', 'student001@vstep.example', '0901234567', 'B1',
            '2026-06-09', '', 'true', '',
            'Lớp B1 tối 246', '246'
        ];
        // BOM để Excel mở UTF-8 không vỡ tiếng Việt + dùng tab delimiter (TSV).
        const content = '﻿' + headers.join('\t') + '\n' + sample.join('\t') + '\n';
        const blob = new Blob([content], { type: 'text/tab-separated-values;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'vstep-import-template.tsv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function clearImportInput() {
        setValue('vstepImportText', '');
        setImportAlert('Đã xoá nội dung. Chọn file Excel/CSV mới hoặc paste lại dữ liệu.', 'info');
    }

    async function importStudents() {
        const students = parseStudentImportRows(getValue('vstepImportText'));
        if (!students.length) {
            setImportAlert('Chưa có dòng học viên hợp lệ để import.', 'warning');
            return;
        }
        refs.importBtn.disabled = true;
        setImportAlert(`Đang import ${students.length} học viên...`, 'info');
        try {
            // Gửi theo từng nhóm nhỏ: server (Cloudflare) chỉ được ~50 lượt gọi Supabase
            // mỗi request, mỗi HV tốn ~10 lượt → 3 HV/lần. Cộng dồn kết quả các nhóm.
            const CHUNK = 3;
            const batchId = `vstep-import-${Date.now()}`;
            const groupId = GROUPS_ENABLED ? (getValue('vstepImportGroup') || undefined) : undefined;
            const result = { created: 0, updated: 0, failed: 0, classAssignedCount: 0, results: [] };
            for (let start = 0; start < students.length; start += CHUNK) {
                const chunk = students.slice(start, start + CHUNK);
                setImportAlert(`Đang import ${Math.min(start + chunk.length, students.length)}/${students.length} học viên...`, 'info');
                try {
                    const part = await fetchJson('/api/vstep/students/bulk-import', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            students: chunk,
                            rowOffset: start,
                            batchId,
                            // Default learning_program cho cả batch; mỗi row CSV có
                            // thể override bằng cột learningProgram nếu cần.
                            learningProgram: PAGE.learningProgram || 'vstep_lophoc',
                            groupId
                        })
                    });
                    result.created += Number(part.created || 0);
                    result.updated += Number(part.updated || 0);
                    result.failed += Number(part.failed || 0);
                    result.classAssignedCount += Number(part.classAssignedCount || 0);
                    if (Array.isArray(part.results)) result.results.push(...part.results);
                } catch (chunkError) {
                    // Cả nhóm lỗi (mạng/máy chủ) → ghi lỗi cho từng dòng, import tiếp nhóm sau.
                    chunk.forEach((_, i) => result.results.push({ row: start + i + 1, ok: false, error: chunkError.message }));
                    result.failed += chunk.length;
                }
            }
            const failed = Number(result.failed || 0);
            const classCount = Number(result.classAssignedCount || 0);
            let message = `Import xong: tạo mới ${result.created || 0}, cập nhật ${result.updated || 0}, lỗi ${failed}.`;
            if (classCount) {
                message += GROUPS_ENABLED && getValue('vstepImportGroup')
                    ? ` Đã thêm ${classCount} HV vào ${G.noun}.`
                    : ` Đã gán ${classCount} HV vào lớp theo cột tên lớp.`;
            }
            // Hiện chi tiết dòng nào fail + lý do (giúp admin debug ngay).
            if (Array.isArray(result.results)) {
                const errs = result.results
                    .filter(r => !r.ok)
                    .map(r => `• Dòng ${r.row}: ${r.error || 'không rõ lỗi'}`);
                const classErrs = result.results
                    .filter(r => r.ok && r.classError)
                    .map(r => `• Dòng ${r.row}: tạo HV OK nhưng gán lớp lỗi — ${r.classError}`);
                const all = [...errs, ...classErrs];
                if (all.length) message += `\n\nChi tiết lỗi:\n${all.join('\n')}`;
            }
            setImportAlert(message, failed ? 'warning' : 'success');
            await loadUsers({ fresh: true });
            if (GROUPS_ENABLED) await loadGroups({ fresh: true });
        } catch (error) {
            setImportAlert(error.message, 'danger');
        } finally {
            refs.importBtn.disabled = false;
        }
    }

    function setResourceAlert(message, type = 'info') {
        if (!refs.resourceAlert) return;
        refs.resourceAlert.className = `alert alert-${type} small mb-0`;
        refs.resourceAlert.textContent = message;
    }

    function resourceDir(type) {
        if (type === 'image') return 'images/vstep/resources';
        if (type === 'text' || type === 'document') return 'documents/vstep/resources';
        return 'audio/vstep/resources';
    }

    async function uploadResourceFile(file, type) {
        const filePath = `${resourceDir(type)}/${Date.now()}_${sanitizeFileName(file.name)}`;
        const result = await uploadMediaFile(
            file,
            filePath,
            `Upload VSTEP resource ${filePath}`
        );
        return {
            filePath,
            rawUrl: result.rawUrl || filePath,
            mimeType: file.type || null
        };
    }

    async function createResource(event) {
        event.preventDefault();
        const title = getValue('vstep-resource-title');
        const type = getValue('vstep-resource-type') || 'file';
        const file = refs.resourceFile?.files?.[0] || null;
        if (!title) {
            setResourceAlert('Vui lòng nhập tên tài nguyên.', 'warning');
            return;
        }

        refs.saveResourceBtn.disabled = true;
        setResourceAlert(file ? 'Đang upload tài nguyên...' : 'Đang lưu tài nguyên...', 'info');
        try {
            let uploaded = null;
            if (file) {
                uploaded = await uploadResourceFile(file, type);
                setValue('vstep-resource-url', uploaded.rawUrl);
            }
            const result = await fetchJson('/api/vstep/resources/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    resourceType: type,
                    title,
                    description: getValue('vstep-resource-description'),
                    fileUrl: uploaded?.rawUrl || getValue('vstep-resource-url'),
                    filePath: uploaded?.filePath || '',
                    mimeType: uploaded?.mimeType || null
                })
            });
            if (!result.success) throw new Error('Không thể lưu tài nguyên VSTEP.');
            refs.resourceForm.reset();
            setResourceAlert('Đã lưu tài nguyên VSTEP.', 'success');
            await loadResources();
        } catch (error) {
            setResourceAlert(error.message, 'danger');
        } finally {
            refs.saveResourceBtn.disabled = false;
        }
    }

    async function loadResources() {
        if (!refs.resourcesBody) return;
        refs.resourcesBody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-3">Đang tải tài nguyên...</td></tr>';
        try {
            const result = await fetchJson('/api/vstep/resources/list');
            state.resources = result.resources || [];
            renderResources();
        } catch (error) {
            refs.resourcesBody.innerHTML = `<tr><td colspan="4" class="text-danger text-center py-3">${escapeHtml(error.message)}</td></tr>`;
        }
    }

    function renderResources() {
        if (!refs.resourcesBody) return;
        if (!state.resources.length) {
            refs.resourcesBody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-3">Chưa có tài nguyên VSTEP.</td></tr>';
            return;
        }
        refs.resourcesBody.innerHTML = state.resources.map(resource => {
            const url = resource.file_url || resource.file_path || '';
            return `
                <tr>
                    <td><span class="vstep-status-pill vstep-status-draft">${escapeHtml(resource.resource_type || 'file')}</span></td>
                    <td class="fw-semibold">${escapeHtml(resource.title || '-')}</td>
                    <td>
                        <button type="button" class="btn btn-sm btn-outline-secondary vstep-copy-resource" data-url="${escapeHtml(url)}">
                            <i class="bi bi-copy me-1"></i>Copy URL
                        </button>
                        <span class="small text-muted ms-2">${escapeHtml(url.slice(0, 46))}${url.length > 46 ? '...' : ''}</span>
                    </td>
                    <td>${escapeHtml(resource.created_at ? new Date(resource.created_at).toLocaleDateString('vi-VN') : '-')}</td>
                </tr>
            `;
        }).join('');
        refs.resourcesBody.querySelectorAll('.vstep-copy-resource').forEach(button => {
            button.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(button.dataset.url || '');
                    button.textContent = 'Đã copy';
                } catch {
                    prompt('Copy URL tài nguyên:', button.dataset.url || '');
                }
            });
        });
    }

    function setClassAlert(message, type = 'info') {
        if (!refs.classAlert) return;
        refs.classAlert.className = `alert alert-${type} small mb-0`;
        refs.classAlert.textContent = message;
    }

    function setAssignmentAlert(message, type = 'info') {
        if (!refs.assignmentAlert) return;
        refs.assignmentAlert.className = `alert alert-${type} small mb-0`;
        refs.assignmentAlert.textContent = message;
    }

    function renderClassStudentOptions() {
        if (!refs.classStudents) return;
        refs.classStudents.innerHTML = state.users.map(user => `
            <option value="${escapeHtml(user.id)}">${escapeHtml(user.account_code || user.username || user.email || user.id)} - ${escapeHtml(user.full_name || user.email || '')}</option>
        `).join('');
    }

    function renderAssignmentOptions() {
        if (refs.assignmentContent) {
            const eligibleSets = state.sets.filter(set => flowOfSet(set) === 'lesson_exam');
            refs.assignmentContent.innerHTML = eligibleSets.length
                ? eligibleSets.map(set => `<option value="${escapeHtml(set.id)}">${escapeHtml(set.title || set.id)}</option>`).join('')
                : '<option value="">Chưa có nội dung học tập</option>';
        }
        if (refs.assignmentClass) {
            refs.assignmentClass.innerHTML = [
                '<option value="">Không chọn lớp</option>',
                ...state.classes.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.title || item.id)}</option>`)
            ].join('');
        }
        if (refs.assignmentStudent) {
            refs.assignmentStudent.innerHTML = [
                '<option value="">Theo lớp</option>',
                ...state.users.map(user => `<option value="${escapeHtml(user.id)}">${escapeHtml(user.account_code || user.email || user.id)} - ${escapeHtml(user.full_name || '')}</option>`)
            ].join('');
        }
    }

    async function loadClasses() {
        if (!refs.classesList) return;
        refs.classesList.innerHTML = '<div class="text-secondary small">Đang tải lớp...</div>';
        try {
            const result = await fetchJson('/api/vstep/classes/list');
            state.classes = result.classes || [];
            state.memberships = result.memberships || [];
            renderClasses();
            renderAssignmentOptions();
            renderResultClassFilterOptions();
        } catch (error) {
            refs.classesList.innerHTML = `<div class="text-danger small">${escapeHtml(error.message)}</div>`;
        }
    }

    function renderResultClassFilterOptions() {
        const select = refs.resultClassFilter;
        if (!select) return;
        const current = select.value;
        const options = ['<option value="">Tất cả lớp</option>']
            .concat(state.classes.map(item =>
                `<option value="${escapeHtml(item.id)}">${escapeHtml(item.title || item.id)}</option>`
            ));
        select.innerHTML = options.join('');
        if (current) select.value = current;
    }

    function renderClasses() {
        if (!refs.classesList) return;
        if (!state.classes.length) {
            refs.classesList.innerHTML = '<div class="text-secondary small">Chưa có lớp VSTEP.</div>';
            return;
        }
        refs.classesList.innerHTML = state.classes.map(item => {
            const count = state.memberships.filter(member => member.class_id === item.id && member.status !== 'archived').length;
            const start = item.starts_at ? new Date(item.starts_at).toLocaleString('vi-VN') : '-';
            const end = item.ends_at ? new Date(item.ends_at).toLocaleString('vi-VN') : '-';
            return `
                <article class="vstep-class-card" data-vstep-class-id="${escapeHtml(item.id)}" role="button" tabindex="0" title="Click để xem 18/24 buổi học của lớp">
                    <div class="d-flex justify-content-between gap-2">
                        <div>
                            <div class="fw-bold">${escapeHtml(item.title || 'VSTEP class')}</div>
                            <div class="vstep-help">${escapeHtml(item.teacher_name || 'Chưa gán giáo viên')} · ${escapeHtml(item.band || 'B1')}</div>
                        </div>
                        <span class="vstep-status-pill vstep-status-published">${count} HV</span>
                    </div>
                    <div class="vstep-class-meta">
                        <span><i class="bi bi-play-circle"></i> ${escapeHtml(start)}</span>
                        <span><i class="bi bi-flag"></i> ${escapeHtml(end)}</span>
                    </div>
                    <div class="vstep-class-actions d-flex gap-2 mt-2">
                        <button type="button" class="btn btn-sm btn-outline-primary vstep-class-edit-btn" data-class-id="${escapeHtml(item.id)}">
                            <i class="bi bi-pencil me-1"></i>Sửa
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-danger vstep-class-delete-btn" data-class-id="${escapeHtml(item.id)}">
                            <i class="bi bi-trash me-1"></i>Xoá
                        </button>
                    </div>
                </article>
            `;
        }).join('');

        // Nút sửa/xoá phải stopPropagation để không trigger click card mở grid buổi.
        refs.classesList.querySelectorAll('.vstep-class-edit-btn').forEach(btn => {
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                editClass(btn.dataset.classId);
            });
        });
        refs.classesList.querySelectorAll('.vstep-class-delete-btn').forEach(btn => {
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                deleteClass(btn.dataset.classId);
            });
        });
    }

    function editClass(classId) {
        const cls = state.classes.find(item => String(item.id) === String(classId));
        if (!cls) return;
        state.editingClassId = cls.id;

        // Load lại field từ class vào form. Form trở thành "Cập nhật" thay vì "Tạo mới".
        setValue('vstep-class-title', cls.title || '');
        setValue('vstep-class-band', cls.band || 'B1');
        setValue('vstep-class-teacher', cls.teacher_name || '');
        // datetime-local format YYYY-MM-DDTHH:mm — slice ISO string đủ dùng.
        const sliceIsoForInput = (iso) => {
            if (!iso) return '';
            const d = new Date(iso);
            if (!Number.isFinite(d.getTime())) return '';
            const yyyy = d.getFullYear();
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const hh = String(d.getHours()).padStart(2, '0');
            const mi = String(d.getMinutes()).padStart(2, '0');
            return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
        };
        setValue('vstep-class-starts', sliceIsoForInput(cls.starts_at));
        setValue('vstep-class-ends', sliceIsoForInput(cls.ends_at));
        setValue('vstep-class-schedule-type', cls.schedule_type || '246');
        setValue('vstep-class-start-time', cls.start_time || '18:00');
        setValue('vstep-class-num-sessions', cls.num_sessions ? String(cls.num_sessions) : '');
        const holidays = Array.isArray(cls.holidays) ? cls.holidays : [];
        setValue('vstep-class-holidays', JSON.stringify(holidays));
        // Trigger reset listener của module checkboxes để re-render holiday tags.
        $('vstep-class-holidays')?.dispatchEvent(new Event('change'));

        // Đổi nút submit thành "Cập nhật" + hiện nút "Huỷ sửa".
        if (refs.saveClassBtn) {
            refs.saveClassBtn.innerHTML = '<i class="bi bi-check2-circle me-1"></i> Cập nhật lớp';
        }
        let cancelBtn = $('cancelEditClassBtn');
        if (!cancelBtn && refs.saveClassBtn) {
            cancelBtn = document.createElement('button');
            cancelBtn.id = 'cancelEditClassBtn';
            cancelBtn.type = 'button';
            cancelBtn.className = 'btn btn-outline-secondary ms-2';
            cancelBtn.innerHTML = '<i class="bi bi-x-circle me-1"></i>Huỷ sửa';
            cancelBtn.addEventListener('click', cancelEditClass);
            refs.saveClassBtn.parentNode.insertBefore(cancelBtn, refs.saveClassBtn.nextSibling);
        }
        setClassAlert(`Đang sửa lớp "${cls.title || cls.id}". Đổi field rồi bấm "Cập nhật lớp".`, 'info');

        // Scroll lên form lớp để admin thấy ngay.
        $('vstepClassForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function cancelEditClass() {
        state.editingClassId = '';
        refs.classForm?.reset();
        if (refs.saveClassBtn) {
            refs.saveClassBtn.innerHTML = '<i class="bi bi-calendar-plus me-1"></i> Tạo lớp';
        }
        $('cancelEditClassBtn')?.remove();
        setClassAlert('Đã huỷ sửa. Có thể tạo lớp mới hoặc chọn lớp khác để sửa.', 'info');
    }

    async function deleteClass(classId) {
        const cls = state.classes.find(item => String(item.id) === String(classId));
        if (!cls) return;
        const confirmMsg = `Xoá lớp "${cls.title || cls.id}"?\n\n`
            + `Sẽ dọn luôn:\n`
            + `  • Toàn bộ học viên đang gán lớp này (HV không bị xoá, chỉ gỡ lớp)\n`
            + `  • Toàn bộ bài đã giao cho lớp\n\n`
            + `Hành động này KHÔNG thể hoàn tác.`;
        if (!window.confirm(confirmMsg)) return;
        try {
            const result = await fetchJson(`/api/vstep/classes/delete?id=${encodeURIComponent(classId)}`, {
                method: 'DELETE'
            });
            if (!result.success) throw new Error('Không thể xoá lớp VSTEP.');
            if (state.editingClassId === classId) cancelEditClass();
            setClassAlert(`Đã xoá lớp "${cls.title || cls.id}".`, 'success');
            await loadClasses();
            await loadUsers({ fresh: true });
        } catch (error) {
            setClassAlert(error.message, 'danger');
        }
    }

    async function createClass(event) {
        event.preventDefault();
        const title = getValue('vstep-class-title');
        if (!title) {
            setClassAlert('Vui lòng nhập tên lớp.', 'warning');
            return;
        }
        const isUpdate = Boolean(state.editingClassId);
        refs.saveClassBtn.disabled = true;
        try {
            const numSessionsRaw = getValue('vstep-class-num-sessions');
            const body = {
                title,
                band: getValue('vstep-class-band') || 'B1',
                teacherName: getValue('vstep-class-teacher'),
                startsAt: dateTimeValue('vstep-class-starts'),
                endsAt: dateTimeValue('vstep-class-ends') || undefined,
                scheduleType: getValue('vstep-class-schedule-type') || '246',
                startTime: getValue('vstep-class-start-time') || '18:00',
                numSessions: numSessionsRaw ? Number(numSessionsRaw) : undefined,
                holidays: parseJsonField('vstep-class-holidays', []),
                studentIds: selectedValues('vstep-class-students')
            };
            if (isUpdate) body.id = state.editingClassId;
            const url = isUpdate
                ? `/api/vstep/classes/update?id=${encodeURIComponent(state.editingClassId)}`
                : '/api/vstep/classes/create';
            const result = await fetchJson(url, {
                method: isUpdate ? 'PATCH' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            if (!result.success) throw new Error(isUpdate ? 'Không thể cập nhật lớp.' : 'Không thể tạo lớp VSTEP.');

            // Reset state edit + form về chế độ "Tạo mới".
            state.editingClassId = '';
            refs.classForm.reset();
            if (refs.saveClassBtn) {
                refs.saveClassBtn.innerHTML = '<i class="bi bi-calendar-plus me-1"></i> Tạo lớp';
            }
            $('cancelEditClassBtn')?.remove();
            setClassAlert(isUpdate ? 'Đã cập nhật lớp VSTEP.' : 'Đã tạo lớp VSTEP.', 'success');
            await loadClasses();
            await loadUsers({ fresh: true });

            // Hook event cho module admin_vstep_class_lessons.js — chỉ trigger
            // khi TẠO MỚI (update lớp không cần mở lại grid buổi từ đầu).
            if (!isUpdate) {
                window.dispatchEvent(new CustomEvent('vstep:class-created', {
                    detail: { class: result.class }
                }));
            }
        } catch (error) {
            setClassAlert(error.message, 'danger');
        } finally {
            refs.saveClassBtn.disabled = false;
        }
    }

    async function createAssignment(event) {
        event.preventDefault();
        const contentId = getValue('vstep-assignment-content');
        const classId = getValue('vstep-assignment-class');
        const studentId = getValue('vstep-assignment-student');
        if (!contentId) {
            setAssignmentAlert('Vui lòng chọn nội dung cần giao.', 'warning');
            return;
        }
        if (!classId && !studentId) {
            setAssignmentAlert('Chọn lớp hoặc học viên để giao bài.', 'warning');
            return;
        }
        refs.createAssignmentBtn.disabled = true;
        try {
            const result = await fetchJson('/api/vstep/assignments/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contentId,
                    classId: classId || undefined,
                    studentIds: studentId ? [studentId] : undefined,
                    availableFrom: dateTimeValue('vstep-assignment-available'),
                    dueAt: dateTimeValue('vstep-assignment-due'),
                    notes: getValue('vstep-assignment-notes')
                })
            });
            setAssignmentAlert(`Đã giao ${result.assignments?.length || 0} bài VSTEP.`, 'success');
            refs.assignmentForm.reset();
            renderAssignmentOptions();
        } catch (error) {
            setAssignmentAlert(error.message, 'danger');
        } finally {
            refs.createAssignmentBtn.disabled = false;
        }
    }

    function userMap() {
        return state.users.reduce((acc, user) => {
            acc[user.id] = user;
            acc[user.user_id] = user;
            return acc;
        }, {});
    }

    function isVstepResult(result) {
        return true;
    }

    // ===== NHÓM ÔN (trang Ôn thi) / NHÓM HỌC (trang Lớp học) =====
    // Admin tạo nhóm, thêm HV, giao bài + lịch mở/deadline cho từng nhóm.
    // HV trong nhóm chỉ thấy bài nhóm được giao (server xử lý ở /api/vstep/contents/list).
    // Mỗi HV chỉ ở 1 nhóm của mỗi khu.

    function groupOfStudent(studentId) {
        const member = state.groupMembers.find(m => String(m.student_id) === String(studentId));
        return member ? state.groups.find(g => g.id === member.class_id) || null : null;
    }

    function groupOfUser(userId) {
        if (!userId) return null;
        const member = state.groupMembers.find(m => String(m.user_id) === String(userId))
            || state.groupMembers.find(m => {
                const student = state.users.find(u => String(u.user_id) === String(userId));
                return student && String(m.student_id) === String(student.id);
            });
        return member ? state.groups.find(g => g.id === member.class_id) || null : null;
    }

    function groupPill(group) {
        return group
            ? `<span class="badge rounded-pill text-bg-light border">${escapeHtml(group.title)}</span>`
            : '<span class="text-muted small">—</span>';
    }

    function formatGroupTime(value) {
        if (!value) return '—';
        const date = new Date(value);
        return Number.isFinite(date.getTime())
            ? date.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
            : '—';
    }

    function setGroupAlert(message, type = 'info') {
        const el = $('vstepGroupAlert');
        if (!el) return;
        el.className = `alert alert-${type} small${message ? '' : ' d-none'}`;
        el.textContent = message || '';
    }

    // Bài giao được cho nhóm. Lớp học: chỉ bài theo kỹ năng (bài kiểu buổi B1/B2 cũ không giao mới nữa).
    function groupPracticeSets() {
        return state.sets.filter(set => flowOfSet(set) === GROUP_FLOW
            && (GROUP_FLOW !== 'lesson_exam' || isPracticeSkill(contentSkillOfSet(set))));
    }

    // Bài đã giao (tích chọn) để sửa lịch / bỏ giao hàng loạt.
    const groupSelectedContentIds = new Set();

    function setLabel(set) {
        if (GROUP_FLOW === 'lesson_exam' && !isPracticeSkill(contentSkillOfSet(set))) {
            const band = set?.band || set?.data?.vstep_band || '';
            const session = set?.session_number || set?.data?.vstep_session_number || '';
            return [band, session ? `Buổi ${session}` : ''].filter(Boolean).join(' · ') || 'Bài học';
        }
        const skill = CONTENT_SKILL_LABELS[contentSkillOfSet(set)] || '';
        const track = String(set?.data?.onthi?.track || '').toLowerCase();
        return [skill, track === 'sw' ? 'S&W' : (track === 'lr' ? 'L&R' : '')].filter(Boolean).join(' · ');
    }

    function loadGroups({ fresh = false } = {}) {
        if (!GROUPS_ENABLED) return Promise.resolve();
        return once('groups', loadGroupsNow, fresh);
    }

    async function loadGroupsNow() {
        try {
            const tasks = [fetchJson(`/api/vstep/groups/list?program=${GROUP_PROGRAM}`)];
            if (!state.sets.length) tasks.push(loadSets());
            const [result] = await Promise.all(tasks);
            state.groups = result.groups || [];
            state.groupMembers = result.members || [];
            state.groupAssignments = result.assignments || [];
            // Thành viên / bài giao vừa tải lại → tiến độ cũ không còn đúng, tải lại khi vẽ.
            state.groupProgress = {};
            if (!state.groups.some(g => g.id === state.activeGroupId)) {
                state.activeGroupId = state.groups[0]?.id || '';
                state.groupEditingContentId = '';
            }
        } catch (error) {
            setGroupAlert(error.message || `Không tải được ${G.noun}.`, 'danger');
        }
        renderGroups();
        renderGroupBulkOptions();
        if (refs.usersBody && state.users.length) renderUsers();
        populateResultClassDropdown();
    }

    function renderGroupBulkOptions() {
        const select = $('vstepStudentsBulkGroup');
        if (!select) return;
        const current = select.value;
        select.innerHTML = `<option value="">Chọn ${G.noun}...</option>`
            + state.groups.map(g => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.title)}</option>`).join('');
        if (current && state.groups.some(g => g.id === current)) select.value = current;
        // Ô "Nhóm" ở form tạo HV + import: mặc định nhóm đang mở bên khung nhóm.
        ['vstep-student-group', 'vstepImportGroup'].forEach((id) => {
            const el = $(id);
            if (!el) return;
            const keep = el.value;
            el.innerHTML = `<option value="">Không thêm vào ${G.noun}</option>`
                + state.groups.map(g => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.title)}</option>`).join('');
            el.value = state.groups.some(g => g.id === keep) ? keep : (state.activeGroupId || '');
        });
    }

    // Giữ những gì admin đang nhập trong khung nhóm khi khung được vẽ lại (vd dữ liệu
    // vừa tải lại ở nền sau khi bấm tab) — trước đây ngày giờ / ô tick bị xoá trắng.
    let skipGroupFormRestore = false;
    function groupFormKey() {
        const mode = state.groupEditingContentId
            ? `edit:${state.groupEditingContentId}`
            : (groupSelectedContentIds.size ? 'bulk' : 'assign');
        return `${state.activeGroupId}|${mode}`;
    }

    function captureGroupForm(detail) {
        if (!detail?.dataset.formKey) return null;
        const val = sel => detail.querySelector(sel)?.value || '';
        const checked = sel => Array.from(detail.querySelectorAll(`${sel}:checked`)).map(cb => cb.value);
        return {
            key: detail.dataset.formKey,
            from: val('#vstepGroupFrom'),
            due: val('#vstepGroupDue'),
            close: val('#vstepGroupClose'),
            tag: detail.querySelector('#vstepGroupTag') ? val('#vstepGroupTag') : undefined,
            setSearch: val('[data-group-set-search]'),
            addSearch: val('[data-group-add-search]'),
            setChecks: checked('[data-group-set-check]'),
            addChecks: checked('[data-group-add-check]'),
            addOpen: Boolean(detail.querySelector('details')?.open)
        };
    }

    function restoreGroupForm(detail, snap) {
        const setVal = (sel, value) => {
            const el = detail.querySelector(sel);
            if (el && value !== undefined) el.value = value;
        };
        setVal('#vstepGroupFrom', snap.from);
        setVal('#vstepGroupDue', snap.due);
        setVal('#vstepGroupClose', snap.close);
        setVal('#vstepGroupTag', snap.tag);
        detail.querySelectorAll('[data-group-set-check]').forEach(cb => { cb.checked = snap.setChecks.includes(cb.value); });
        detail.querySelectorAll('[data-group-add-check]').forEach(cb => { cb.checked = snap.addChecks.includes(cb.value); });
        const details = detail.querySelector('details');
        if (details && snap.addOpen) details.open = true;
        [['[data-group-set-search]', snap.setSearch], ['[data-group-add-search]', snap.addSearch]].forEach(([sel, value]) => {
            const el = detail.querySelector(sel);
            if (!el || !value) return;
            el.value = value;
            el.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }

    // Tiến độ từng học viên của nhóm (GET /api/vstep/groups/progress) — tải nền, vẽ lại khi xong.
    const groupProgressLoading = new Set();
    async function loadGroupProgress(groupId) {
        if (!groupId || groupProgressLoading.has(groupId)) return;
        groupProgressLoading.add(groupId);
        try {
            const data = await fetchJson(`/api/vstep/groups/progress?groupId=${encodeURIComponent(groupId)}`);
            state.groupProgress[groupId] = { students: data.students || {}, total: data.total || 0 };
        } catch (error) {
            state.groupProgress[groupId] = { error: error.message || 'Không tải được tiến độ.' };
        } finally {
            groupProgressLoading.delete(groupId);
        }
        if (groupId === state.activeGroupId) renderGroups();
    }

    // Thanh tiến độ của 1 học viên: xanh = đã làm đúng hạn (tính %), đỏ = trễ deadline, xám = chưa làm.
    function memberProgressHtml(groupId, studentId) {
        const prog = state.groupProgress[groupId];
        if (!prog) return '<span class="text-secondary small"><span class="spinner-border spinner-border-sm me-1"></span>Đang tải tiến độ…</span>';
        if (prog.error) return `<span class="text-danger small">${escapeHtml(prog.error)}</span>`;
        const s = prog.students?.[studentId];
        if (!s || (!s.total && !s.extra_total)) return `<span class="text-secondary small">Chưa giao ${G.item} nào</span>`;
        const pct = (n) => (s.total ? Math.round((n / s.total) * 1000) / 10 : 0);
        // Bài "Luyện tập thêm" không tính vào tiến độ (feedback 24/12) — chỉ hiện số đã làm.
        const extraHtml = s.extra_total
            ? ` · <span class="vstep-tag vstep-tag-extra">Luyện tập thêm ${s.extra_done}/${s.extra_total}</span>`
            : '';
        const title = `Tổng ${s.total} · Đã làm đúng hạn ${s.done} · Chưa làm ${s.pending} · Trễ deadline ${s.late} (nộp trễ ${s.late_done}, quá hạn chưa nộp ${s.overdue})`
            + (s.extra_total ? ` · Luyện tập thêm (không tính tiến độ): đã làm ${s.extra_done}/${s.extra_total}` : '');
        return `
            <div class="vstep-member-progress" title="${escapeHtml(title)}">
                <div class="d-flex align-items-center gap-2">
                    <span class="badge text-bg-primary">${s.percent}%</span>
                    <div class="progress flex-grow-1" style="height:8px;min-width:120px;">
                        <div class="progress-bar bg-success" style="width:${pct(s.done)}%"></div>
                        <div class="progress-bar bg-danger" style="width:${pct(s.late)}%"></div>
                    </div>
                </div>
                <div class="small text-secondary mt-1 text-nowrap">
                    Tổng <strong>${s.total}</strong> · Đã làm <strong class="text-success">${s.done}</strong>
                    · Chưa làm <strong>${s.pending}</strong> · Trễ DL <strong class="text-danger">${s.late}</strong>${extraHtml}
                </div>
            </div>`;
    }

    function renderGroups() {
        const detail = $('vstepGroupDetail');
        const snap = captureGroupForm(detail);
        renderGroupsNow();
        if (!detail) return;
        const key = groupFormKey();
        if (snap && !skipGroupFormRestore && snap.key === key) restoreGroupForm(detail, snap);
        detail.dataset.formKey = key;
        skipGroupFormRestore = false;
    }

    function renderGroupsNow() {
        const list = $('vstepGroupList');
        const detail = $('vstepGroupDetail');
        if (!list || !detail) return;
        if (!state.groups.length) {
            list.innerHTML = `<div class="list-group-item text-muted small">Chưa có ${G.noun} nào. Tạo nhóm ở ô bên trên.</div>`;
            detail.innerHTML = `<div class="text-muted small">Chưa có ${G.noun}. ${G.noGroupHint}</div>`;
            return;
        }
        list.innerHTML = state.groups.map(group => {
            const memberCount = state.groupMembers.filter(m => m.class_id === group.id).length;
            const setCount = state.groupAssignments.filter(a => a.class_id === group.id).length;
            const active = group.id === state.activeGroupId;
            return `
                <button type="button" class="list-group-item list-group-item-action${active ? ' active' : ''}" data-group-select="${escapeHtml(group.id)}">
                    <div class="fw-semibold">${escapeHtml(group.title)}</div>
                    <small class="${active ? '' : 'text-secondary'}">${escapeHtml(group.band || 'B1')} · ${memberCount} học viên · ${setCount} ${G.item}</small>
                </button>`;
        }).join('');

        const group = state.groups.find(g => g.id === state.activeGroupId);
        if (!group) {
            detail.innerHTML = `<div class="text-muted small">Chọn một ${G.noun}.</div>`;
            return;
        }
        if (!state.groupProgress[group.id]) loadGroupProgress(group.id);
        const members = state.groupMembers.filter(m => m.class_id === group.id);
        const memberIds = new Set(members.map(m => String(m.student_id)));
        const students = members
            .map(m => state.users.find(u => String(u.id) === String(m.student_id)))
            .filter(Boolean)
            .sort((a, b) => String(a.account_code || '').localeCompare(String(b.account_code || ''), 'vi', { numeric: true }));
        const assignments = state.groupAssignments.filter(a => a.class_id === group.id);
        const assignedIds = new Set(assignments.map(a => String(a.content_id)));
        // Bỏ tick các bài không còn giao cho nhóm đang mở.
        Array.from(groupSelectedContentIds).forEach(id => { if (!assignedIds.has(id)) groupSelectedContentIds.delete(id); });
        const setsById = new Map(state.sets.filter(set => flowOfSet(set) === GROUP_FLOW).map(set => [String(set.id), set]));
        const editing = state.groupEditingContentId ? assignments.find(a => String(a.content_id) === state.groupEditingContentId) : null;
        const bulkIds = editing ? [] : Array.from(groupSelectedContentIds);
        const bulkEditing = bulkIds.length > 0;

        const memberRows = students.length
            ? students.map(user => `
                <tr>
                    <td><span class="vstep-code-pill">${escapeHtml(user.account_code || user.username || '-')}</span></td>
                    <td>${escapeHtml(user.full_name || '-')}</td>
                    <td style="min-width:260px;">${memberProgressHtml(group.id, user.id)}</td>
                    <td class="text-end">
                        <button type="button" class="btn btn-sm btn-outline-danger" data-group-remove-member="${escapeHtml(user.id)}" title="Bỏ khỏi nhóm">
                            <i class="bi bi-person-dash"></i>
                        </button>
                    </td>
                </tr>`).join('')
            : '<tr><td colspan="4" class="text-muted small">Chưa có học viên. Thêm ở bên dưới hoặc tick học viên trong bảng rồi bấm "Thêm vào nhóm".</td></tr>';

        const candidates = state.users.filter(u => !memberIds.has(String(u.id)));
        const candidateList = candidates.map(user => {
            const current = groupOfStudent(user.id);
            const hay = [user.account_code, user.username, user.full_name, user.email].join(' ').toLowerCase();
            return `
                <label class="d-flex align-items-center gap-2 py-1 border-bottom small" data-group-candidate="${escapeHtml(hay)}">
                    <input type="checkbox" class="form-check-input m-0" value="${escapeHtml(user.id)}" data-group-add-check>
                    <span class="vstep-code-pill">${escapeHtml(user.account_code || user.username || '-')}</span>
                    <span class="flex-grow-1">${escapeHtml(user.full_name || '-')}</span>
                    ${current ? `<span class="text-warning">đang ở: ${escapeHtml(current.title)}</span>` : ''}
                </label>`;
        }).join('') || '<div class="text-muted small">Mọi học viên Ôn thi đều đã ở nhóm này.</div>';

        const assignmentRows = assignments.length
            ? assignments
                .map(a => ({ a, set: setsById.get(String(a.content_id)) }))
                .sort((x, y) => (Date.parse(x.a.due_at || '') || Infinity) - (Date.parse(y.a.due_at || '') || Infinity)
                    || String(x.set?.title || '').localeCompare(String(y.set?.title || ''), 'vi', { numeric: true }))
                .map(({ a, set }) => {
                    const overdue = a.due_at && Date.parse(a.due_at) < Date.now();
                    const checked = groupSelectedContentIds.has(String(a.content_id));
                    const rowClass = String(a.content_id) === state.groupEditingContentId
                        ? ' class="table-warning"'
                        : (checked ? ' class="table-primary"' : '');
                    const tagBadge = lessonTagBadge(lessonTagOfNotes(a.notes));
                    const tagCell = LESSON_TAGS.length
                        ? `<td class="small text-nowrap">${tagBadge || '<span class="text-secondary">—</span>'}</td>`
                        : '';
                    return `
                    <tr${rowClass}>
                        <td><input type="checkbox" class="form-check-input m-0" data-group-assigned-check value="${escapeHtml(a.content_id)}"${checked ? ' checked' : ''} aria-label="Chọn"></td>
                        <td class="fw-semibold">${escapeHtml(set?.title || `${G.itemCap} đã xoá`)}</td>
                        ${tagCell}
                        <td class="small text-secondary">${escapeHtml(set ? setLabel(set) : '')}</td>
                        <td class="small text-nowrap">${escapeHtml(formatGroupTime(a.available_from))}</td>
                        <td class="small text-nowrap${overdue ? ' text-danger fw-semibold' : ''}">${escapeHtml(formatGroupTime(a.due_at))}</td>
                        <td class="small text-nowrap">${escapeHtml(a.close_at ? formatGroupTime(a.close_at) : '—')}</td>
                        <td class="text-end text-nowrap">
                            <button type="button" class="btn btn-sm btn-outline-primary" data-group-edit-set="${escapeHtml(a.content_id)}" title="Sửa lịch">
                                <i class="bi bi-pencil-square"></i>
                            </button>
                            <button type="button" class="btn btn-sm btn-outline-danger" data-group-unassign="${escapeHtml(a.content_id)}" title="Bỏ giao">
                                <i class="bi bi-x-lg"></i>
                            </button>
                        </td>
                    </tr>`;
                }).join('')
            : `<tr><td colspan="${LESSON_TAGS.length ? 8 : 7}" class="text-muted small">Chưa giao ${G.item} nào — HV của nhóm sẽ chưa thấy bài.</td></tr>`;
        const allChecked = assignments.length > 0 && assignments.every(a => groupSelectedContentIds.has(String(a.content_id)));

        const pickable = groupPracticeSets()
            .filter(set => !assignedIds.has(String(set.id)))
            .sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'vi', { numeric: true }));
        const setChecklist = pickable.map(set => `
            <label class="d-flex align-items-center gap-2 py-1 border-bottom small" data-group-set-candidate="${escapeHtml(String(set.title || '').toLowerCase())}">
                <input type="checkbox" class="form-check-input m-0" value="${escapeHtml(set.id)}" data-group-set-check>
                <span class="flex-grow-1">${escapeHtml(set.title || set.id)}</span>
                <span class="text-secondary">${escapeHtml(setLabel(set))}</span>
            </label>`).join('') || (groupPracticeSets().length
                ? `<div class="text-muted small">Đã giao hết ${G.item}.</div>`
                : `<div class="text-warning small">Chưa có ${G.item} nào. Tạo ở mục ${G.itemCap} rồi quay lại giao.</div>`);

        const editingSet = editing ? setsById.get(String(editing.content_id)) : null;
        // Ô Tag (chỉ nhóm học): sửa hàng loạt mặc định "Giữ nguyên"; sửa 1 bài chọn sẵn tag hiện có.
        const dateCol = LESSON_TAGS.length ? 'col-sm-6 col-lg-3' : 'col-sm-4';
        const editingTag = editing ? lessonTagOfNotes(editing.notes) : '';
        const tagSelectHtml = LESSON_TAGS.length ? `
                            <div class="${dateCol}">
                                <label class="form-label small mb-1" for="vstepGroupTag">Tag</label>
                                <select class="form-select form-select-sm" id="vstepGroupTag">
                                    ${bulkEditing ? '<option value="__keep" selected>Giữ nguyên tag</option>' : ''}
                                    <option value=""${!bulkEditing && !editingTag ? ' selected' : ''}>Không gắn tag</option>
                                    ${LESSON_TAGS.map(t => `<option value="${t.value}"${editingTag === t.value ? ' selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
                                </select>
                            </div>` : '';
        detail.innerHTML = `
            <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
                <div>
                    <h5 class="mb-0">${escapeHtml(group.title)}</h5>
                    <small class="text-secondary">Level ${escapeHtml(group.band || 'B1')} · ${students.length} học viên · ${assignments.length} ${G.item}</small>
                </div>
                <div class="d-flex gap-2">
                    <button type="button" class="btn btn-sm btn-outline-secondary" data-group-rename><i class="bi bi-pencil me-1"></i>Đổi tên</button>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-group-delete><i class="bi bi-trash me-1"></i>Xoá nhóm</button>
                </div>
            </div>
            <div class="row g-3">
                <div class="col-12">
                    <h6 class="fw-bold">Học viên trong nhóm</h6>
                    <div class="table-responsive" style="max-height:280px;overflow-y:auto;">
                        <table class="table table-sm align-middle mb-2"><tbody>${memberRows}</tbody></table>
                    </div>
                    <details class="mt-2">
                        <summary class="small fw-semibold" style="cursor:pointer;">Thêm học viên vào nhóm</summary>
                        <input type="search" class="form-control form-control-sm my-2" data-no-rich data-group-add-search placeholder="Tìm mã, tên hoặc email">
                        <div style="max-height:220px;overflow-y:auto;">${candidateList}</div>
                        <button type="button" class="btn btn-sm btn-primary mt-2" data-group-add-members>
                            <i class="bi bi-person-plus me-1"></i>Thêm học viên đã chọn
                        </button>
                        <div class="vstep-help mt-1">HV đang ở nhóm khác sẽ được chuyển sang nhóm này.</div>
                    </details>
                </div>
                <div class="col-12">
                    <h6 class="fw-bold">${G.itemCap} đã giao</h6>
                    <div class="d-flex flex-wrap align-items-center gap-2 mb-2 small${bulkIds.length ? '' : ' d-none'}">
                        <strong>Đã chọn ${bulkIds.length} ${G.item}</strong>
                        <span class="text-secondary">— sửa lịch ở khung bên dưới, hoặc</span>
                        <button type="button" class="btn btn-sm btn-outline-danger" data-group-bulk-unassign><i class="bi bi-x-lg me-1"></i>Bỏ giao đã chọn</button>
                        <button type="button" class="btn btn-sm btn-link" data-group-clear-selection>Bỏ chọn</button>
                    </div>
                    <div class="table-responsive" style="max-height:420px;overflow-y:auto;">
                        <table class="table table-sm align-middle mb-2">
                            <thead><tr>
                                <th style="width:28px;"><input type="checkbox" class="form-check-input m-0" data-group-assigned-all${allChecked ? ' checked' : ''} title="Chọn tất cả" aria-label="Chọn tất cả"></th>
                                <th>${G.itemCap}</th>${LESSON_TAGS.length ? '<th>Tag</th>' : ''}<th>Loại</th><th>Mở từ</th><th>Deadline</th><th title="Sau deadline vẫn cho làm (trễ) tới lúc này">Mở đến</th><th></th>
                            </tr></thead>
                            <tbody>${assignmentRows}</tbody>
                        </table>
                    </div>
                    <div class="border rounded-3 p-2 mt-2${bulkEditing ? ' border-primary' : ''}">
                        <div class="small fw-semibold mb-2">${editingSet
                            ? `Sửa lịch: ${escapeHtml(editingSet.title)} <a href="#" class="ms-2" data-group-cancel-edit>Huỷ</a>`
                            : bulkEditing
                                ? `Sửa lịch ${bulkIds.length} ${G.item} đã chọn <a href="#" class="ms-2" data-group-clear-selection>Huỷ</a>`
                                : `Giao ${G.item} cho nhóm`}</div>
                        ${editingSet || bulkEditing ? '' : `
                            <input type="search" class="form-control form-control-sm mb-2" data-no-rich data-group-set-search placeholder="Tìm ${G.item}">
                            <div style="max-height:200px;overflow-y:auto;" class="mb-2">${setChecklist}</div>`}
                        <div class="row g-2 align-items-end">
                            <div class="${dateCol}">
                                <label class="form-label small mb-1" for="vstepGroupFrom">Mở từ</label>
                                <input type="datetime-local" class="form-control form-control-sm" id="vstepGroupFrom" value="${escapeHtml(editing ? toDateTimeLocalValue(editing.available_from) : '')}">
                            </div>
                            <div class="${dateCol}">
                                <label class="form-label small mb-1" for="vstepGroupDue">Deadline</label>
                                <input type="datetime-local" class="form-control form-control-sm" id="vstepGroupDue" value="${escapeHtml(editing ? toDateTimeLocalValue(editing.due_at) : '')}">
                            </div>
                            <div class="${dateCol}">
                                <label class="form-label small mb-1" for="vstepGroupClose">Mở đến (làm trễ)</label>
                                <input type="datetime-local" class="form-control form-control-sm" id="vstepGroupClose" value="${escapeHtml(editing ? toDateTimeLocalValue(editing.close_at) : '')}">
                            </div>
                            ${tagSelectHtml}
                        </div>
                        <div class="vstep-help mt-1">${bulkEditing
                            ? 'Chỉ nhập ô cần đổi — ô để trống giữ nguyên lịch cũ của từng bài.'
                            : `Để trống "Mở từ" = mở ngay. Sau deadline HV vẫn làm được (hiện "Trễ deadline") tới "Mở đến"; ${GROUP_FLOW === 'practice' ? 'để trống "Mở đến" = đóng đề khi hết deadline.' : 'để trống "Mở đến" = bài không đóng.'}`}</div>
                        <button type="button" class="btn btn-sm btn-primary mt-2" data-group-assign>
                            <i class="bi bi-send-check me-1"></i>${editingSet ? 'Lưu lịch' : bulkEditing ? `Lưu lịch ${bulkIds.length} ${G.item}` : `Giao ${G.item} đã chọn`}
                        </button>
                    </div>
                </div>
            </div>`;
    }

    async function postGroupApi(action, payload) {
        return fetchJson(`/api/vstep/groups/${action}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
    }

    async function runGroupAction(task, successMessage) {
        try {
            const result = await task();
            await loadGroups({ fresh: true });
            const message = typeof successMessage === 'function' ? successMessage(result) : successMessage;
            if (message) setGroupAlert(message, 'success');
            return result;
        } catch (error) {
            setGroupAlert(error.message || 'Thao tác thất bại.', 'danger');
            return null;
        }
    }

    function addStudentsToGroup(groupId, studentIds) {
        const group = state.groups.find(g => g.id === groupId);
        return runGroupAction(
            () => postGroupApi('members', { groupId, studentIds, action: 'add' }),
            (r) => `Đã thêm ${r?.added || 0} học viên vào "${group?.title || 'nhóm'}"${r?.moved ? ` (${r.moved} HV chuyển từ nhóm khác)` : ''}.`
        );
    }

    async function removeStudentsFromTheirGroups(studentIds) {
        const byGroup = new Map();
        studentIds.forEach(id => {
            const group = groupOfStudent(id);
            if (!group) return;
            if (!byGroup.has(group.id)) byGroup.set(group.id, []);
            byGroup.get(group.id).push(id);
        });
        if (!byGroup.size) {
            setGroupAlert(`Các học viên đã chọn chưa ở ${G.noun} nào.`, 'warning');
            return;
        }
        await runGroupAction(async () => {
            for (const [groupId, ids] of byGroup) {
                await postGroupApi('members', { groupId, studentIds: ids, action: 'remove' });
            }
        }, `Đã bỏ ${studentIds.length} học viên khỏi ${G.noun}.`);
    }

    function bindGroupEvents() {
        if (!GROUPS_ENABLED) return;
        const panel = $('vstepGroupsPanel');
        $('vstepGroupReloadBtn')?.addEventListener('click', () => loadGroups({ fresh: true }));
        $('vstepGroupCreateForm')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            const title = getValue('vstepGroupTitle');
            if (!title) {
                setGroupAlert(`Nhập tên ${G.noun}.`, 'warning');
                return;
            }
            const result = await runGroupAction(
                () => postGroupApi('save', { program: GROUP_PROGRAM, title, band: getValue('vstepGroupBand') }),
                `Đã tạo nhóm "${title}".`
            );
            if (result?.group?.id) {
                state.activeGroupId = result.group.id;
                setValue('vstepGroupTitle', '');
                renderGroups();
            }
        });
        panel?.addEventListener('input', (event) => {
            const target = event.target;
            if (target.matches('[data-group-add-search]')) {
                const q = target.value.trim().toLowerCase();
                panel.querySelectorAll('[data-group-candidate]').forEach(el => {
                    el.classList.toggle('d-none', Boolean(q) && !el.dataset.groupCandidate.includes(q));
                });
            }
            if (target.matches('[data-group-set-search]')) {
                const q = target.value.trim().toLowerCase();
                panel.querySelectorAll('[data-group-set-candidate]').forEach(el => {
                    el.classList.toggle('d-none', Boolean(q) && !el.dataset.groupSetCandidate.includes(q));
                });
            }
        });
        // Tick chọn bài đã giao (sửa lịch / bỏ giao hàng loạt).
        panel?.addEventListener('change', (event) => {
            const target = event.target;
            if (target.matches('[data-group-assigned-check]')) {
                if (target.checked) groupSelectedContentIds.add(target.value);
                else groupSelectedContentIds.delete(target.value);
            } else if (target.matches('[data-group-assigned-all]')) {
                const ids = state.groupAssignments
                    .filter(a => a.class_id === state.activeGroupId)
                    .map(a => String(a.content_id));
                ids.forEach(id => (target.checked ? groupSelectedContentIds.add(id) : groupSelectedContentIds.delete(id)));
            } else {
                return;
            }
            state.groupEditingContentId = '';
            renderGroups();
        });
        panel?.addEventListener('click', async (event) => {
            const el = event.target.closest('button, a');
            if (!el || !panel.contains(el)) return;
            const group = state.groups.find(g => g.id === state.activeGroupId);
            if (el.dataset.groupSelect) {
                state.activeGroupId = el.dataset.groupSelect;
                state.groupEditingContentId = '';
                groupSelectedContentIds.clear();
                setGroupAlert('');
                // Tạo / import HV ngay sau đó sẽ vào đúng nhóm đang mở.
                setValue('vstep-student-group', state.activeGroupId);
                setValue('vstepImportGroup', state.activeGroupId);
                renderGroups();
                return;
            }
            if (!group) return;
            if (el.hasAttribute('data-group-rename')) {
                const title = window.prompt(`Tên mới của ${G.noun}:`, group.title);
                if (!title || !title.trim() || title.trim() === group.title) return;
                await runGroupAction(() => postGroupApi('save', { id: group.id, title: title.trim(), band: group.band, notes: group.notes }), 'Đã đổi tên nhóm.');
            } else if (el.hasAttribute('data-group-delete')) {
                const count = state.groupMembers.filter(m => m.class_id === group.id).length;
                if (!window.confirm(`Xoá nhóm "${group.title}"?\n\n${count} học viên sẽ thành "chưa có nhóm" (${G.noGroupHint}). Kết quả đã nộp vẫn giữ nguyên.`)) return;
                await runGroupAction(() => postGroupApi('delete', { id: group.id }), `Đã xoá nhóm "${group.title}".`);
            } else if (el.dataset.groupRemoveMember) {
                await runGroupAction(
                    () => postGroupApi('members', { groupId: group.id, studentIds: [el.dataset.groupRemoveMember], action: 'remove' }),
                    'Đã bỏ học viên khỏi nhóm.'
                );
            } else if (el.hasAttribute('data-group-add-members')) {
                const ids = Array.from(panel.querySelectorAll('[data-group-add-check]:checked')).map(cb => cb.value);
                if (!ids.length) {
                    setGroupAlert('Tick chọn học viên cần thêm.', 'warning');
                    return;
                }
                await addStudentsToGroup(group.id, ids);
            } else if (el.dataset.groupEditSet) {
                state.groupEditingContentId = el.dataset.groupEditSet;
                groupSelectedContentIds.clear();
                renderGroups();
            } else if (el.hasAttribute('data-group-clear-selection')) {
                event.preventDefault();
                groupSelectedContentIds.clear();
                renderGroups();
            } else if (el.hasAttribute('data-group-bulk-unassign')) {
                const ids = Array.from(groupSelectedContentIds);
                if (!ids.length) return;
                if (!window.confirm(`Bỏ giao ${ids.length} ${G.item} đã chọn khỏi nhóm "${group.title}"? HV của nhóm sẽ không thấy các ${G.item} này nữa.`)) return;
                const result = await runGroupAction(
                    () => postGroupApi('unassign', { groupId: group.id, contentIds: ids }),
                    `Đã bỏ giao ${ids.length} ${G.item}.`
                );
                if (result) {
                    groupSelectedContentIds.clear();
                    renderGroups();
                }
            } else if (el.hasAttribute('data-group-cancel-edit')) {
                event.preventDefault();
                state.groupEditingContentId = '';
                renderGroups();
            } else if (el.dataset.groupUnassign) {
                const set = groupPracticeSets().find(s => String(s.id) === el.dataset.groupUnassign);
                if (!window.confirm(`Bỏ giao "${set?.title || G.item}" khỏi nhóm "${group.title}"? HV của nhóm sẽ không thấy ${G.item} này nữa.`)) return;
                if (state.groupEditingContentId === el.dataset.groupUnassign) state.groupEditingContentId = '';
                await runGroupAction(() => postGroupApi('unassign', { groupId: group.id, contentId: el.dataset.groupUnassign }), `Đã bỏ giao ${G.item}.`);
            } else if (el.hasAttribute('data-group-assign')) {
                const bulkIds = state.groupEditingContentId ? [] : Array.from(groupSelectedContentIds);
                const bulk = bulkIds.length > 0;
                const contentIds = state.groupEditingContentId
                    ? [state.groupEditingContentId]
                    : bulk ? bulkIds : Array.from(panel.querySelectorAll('[data-group-set-check]:checked')).map(cb => cb.value);
                if (!contentIds.length) {
                    setGroupAlert(`Tick chọn ${G.item} cần giao.`, 'warning');
                    return;
                }
                const availableFrom = dateTimeValue('vstepGroupFrom') || null;
                const dueAt = dateTimeValue('vstepGroupDue') || null;
                const closeAt = dateTimeValue('vstepGroupClose') || null;
                // Tag (nhóm học): "__keep" = giữ nguyên tag cũ (không gửi).
                const tagEl = panel.querySelector('#vstepGroupTag');
                const tagValue = tagEl && tagEl.value !== '__keep' ? tagEl.value : undefined;
                if (bulk) {
                    if (!availableFrom && !dueAt && !closeAt && tagValue === undefined) {
                        setGroupAlert('Nhập ít nhất 1 ô (Mở từ / Deadline / Mở đến / Tag) cần đổi cho các bài đã chọn.', 'warning');
                        return;
                    }
                } else if (!dueAt && !window.confirm(`Chưa nhập deadline. Vẫn giao ${G.item} không có deadline?`)) {
                    return;
                }
                const editingNow = Boolean(state.groupEditingContentId);
                const result = await runGroupAction(
                    () => postGroupApi('assign', { groupId: group.id, contentIds, availableFrom, dueAt, closeAt, keepEmpty: bulk, ...(tagValue !== undefined ? { tag: tagValue } : {}) }),
                    (r) => bulk
                        ? `Đã sửa lịch ${contentIds.length} ${G.item}.`
                        : editingNow ? `Đã lưu lịch ${G.item}.` : `Đã giao ${r?.assigned || 0} ${G.item} cho nhóm "${group.title}".`
                );
                if (result) {
                    state.groupEditingContentId = '';
                    groupSelectedContentIds.clear();
                    skipGroupFormRestore = true; // đã lưu → khung giao bài trống lại
                    renderGroups();
                }
            }
        });
        $('vstepStudentsBulkAddGroup')?.addEventListener('click', async () => {
            const groupId = getValue('vstepStudentsBulkGroup');
            if (!selectedStudentIds.size) return;
            if (!groupId) {
                setStudentAlert(`Chọn ${G.noun} cần thêm học viên vào.`, 'warning');
                return;
            }
            await addStudentsToGroup(groupId, Array.from(selectedStudentIds));
            const group = state.groups.find(g => g.id === groupId);
            setStudentAlert(`Đã thêm ${selectedStudentIds.size} học viên vào nhóm "${group?.title || ''}".`, 'success');
            selectedStudentIds.clear();
            renderUsers();
        });
        $('vstepStudentsBulkRemoveGroup')?.addEventListener('click', async () => {
            if (!selectedStudentIds.size) return;
            if (!window.confirm(`Bỏ ${selectedStudentIds.size} học viên đã chọn khỏi ${G.noun} của họ?`)) return;
            await removeStudentsFromTheirGroups(Array.from(selectedStudentIds));
            selectedStudentIds.clear();
            renderUsers();
        });
    }

    // Fill dropdown lớp cho filter Results panel (trang onthi).
    // Giữ giá trị admin đang chọn để không reset filter sau khi reload.
    function populateResultClassDropdown() {
        const select = refs.resultClassFilter;
        if (!select) return;
        const current = select.value;
        const source = GROUPS_ENABLED ? state.groups : state.classes;
        const options = [`<option value="">${GROUPS_ENABLED ? `Tất cả ${G.noun}` : 'Tất cả lớp'}</option>`]
            .concat((source || []).map(cls =>
                `<option value="${escapeHtml(cls.id)}">${escapeHtml(cls.title || cls.id)}</option>`
            ));
        select.innerHTML = options.join('');
        if (current) select.value = current;
    }

    async function loadResults() {
        const initialColspan = refs.resultsTableShell ? 14 : 7;
        refs.resultsBody.innerHTML = `<tr><td colspan="${initialColspan}" class="text-center text-muted py-3">Đang tải kết quả...</td></tr>`;
        try {
            if (!state.users.length) await loadUsers();
            // Trang Ôn thi lọc kết quả theo nhóm ôn — load nếu chưa có.
            if (GROUPS_ENABLED && refs.resultClassFilter && !state.groups.length) {
                try { await loadGroups(); } catch { /* fallback: dropdown trống */ }
            }
            const result = await fetchJson('/api/vstep/results/list?limit=200');
            state.results = (result.results || []).filter(isVstepResult);
            updateOverview();
            populateResultClassDropdown();
            renderResults();
        } catch (error) {
            refs.resultsBody.innerHTML = `<tr><td colspan="${initialColspan}" class="text-danger text-center py-3">${escapeHtml(error.message)}</td></tr>`;
        }
    }

    function resultFlow(result) {
        return result.metadata?.vstep_flow || 'practice';
    }

    function studentClassIdFor(userId) {
        if (GROUPS_ENABLED) return groupOfUser(userId)?.id || '';
        const map = userMap();
        const user = map[userId];
        return user?.assigned_class_id || user?.class_id || '';
    }

    // Filter chung: áp dụng forceFlow + class + band + type + keyword.
    // Dùng cho cả renderResults 7-cột (legacy/lophoc) và 12-cột (onthi).
    function filterResultsForRender() {
        const flowFilter = PAGE.forceFlow || getValue('vstepResultFlowFilter');
        const classFilter = getValue('vstepResultClassFilter');
        const bandFilter = String(getValue('vstepResultBandFilter') || '').toUpperCase();
        const typeFilter = String(getValue('vstepResultTypeFilter') || '').toLowerCase();
        const keyword = getValue('vstepResultSearch').toLowerCase();
        const users = userMap();
        return state.results.filter(result => {
            if (flowFilter && resultFlow(result) !== flowFilter) return false;
            if (classFilter && studentClassIdFor(result.user_id) !== classFilter) return false;
            const user = users[result.user_id] || {};
            const md = result.metadata || {};
            if (bandFilter && String(user.band || '').toUpperCase() !== bandFilter) return false;
            if (typeFilter === 'writing' && !hasWritingDetail(md)) return false;
            if (typeFilter === 'speaking' && !hasSpeakingDetail(md)) return false;
            if (typeFilter === 'pending') {
                const needsManual = hasWritingDetail(md) || hasSpeakingDetail(md);
                if (!needsManual || result.manual_score != null) return false;
            }
            if (!keyword) return true;
            return [
                user.full_name, user.account_code, user.email,
                user.phone_number, result.content_title, md.vstep_set_title,
                result.user_id
            ].join(' ').toLowerCase().includes(keyword);
        });
    }

    // Render row Type badges (Writing / Speaking / VSTEP) cho cột Loại bài.
    function renderResultTypeBadges(result) {
        const md = result.metadata || {};
        const badges = [];
        if (hasWritingDetail(md)) badges.push('<span class="vstep-badge-type vstep-badge-writing">Writing</span>');
        if (hasSpeakingDetail(md)) badges.push('<span class="vstep-badge-type vstep-badge-speaking">Speaking</span>');
        if (!badges.length) badges.push('<span class="vstep-badge-type vstep-badge-vstep">VSTEP</span>');
        return badges.join('');
    }

    function bandBadgeHtml(band) {
        const b = String(band || '').toUpperCase();
        if (b === 'B1' || b === 'B2') {
            return `<span class="vstep-badge-band vstep-badge-band-${b.toLowerCase()}">${b}</span>`;
        }
        return '<span class="text-muted small">-</span>';
    }

    function shortDate(value) {
        if (!value) return '-';
        const d = new Date(value);
        if (!Number.isFinite(d.getTime())) return '-';
        return d.toLocaleDateString('vi-VN');
    }

    function updateResultsSummary(filteredResults) {
        if (!refs.resultsCountTotal) return; // không có DOM (legacy / lophoc page) → skip
        const users = userMap();
        const studentIds = new Set();
        let graded = 0;
        let pending = 0;
        filteredResults.forEach(r => {
            studentIds.add(r.user_id);
            const md = r.metadata || {};
            const needsManual = hasWritingDetail(md) || hasSpeakingDetail(md);
            if (r.manual_score != null) graded += 1;
            else if (needsManual) pending += 1;
        });
        refs.resultsCountTotal.textContent = String(filteredResults.length);
        refs.resultsCountStudents.textContent = String(studentIds.size);
        refs.resultsCountGraded.textContent = String(graded);
        refs.resultsCountPending.textContent = String(pending);
    }

    function renderResults() {
        const results = filterResultsForRender();
        const useRichTable = SKILL_SETS && refs.resultsTableShell;

        if (!refs.resultsBody) return;

        // Empty state — chỉ kích hoạt cho onthi (có element #vstepResultsEmpty).
        if (refs.resultsEmpty) {
            refs.resultsEmpty.style.display = results.length ? 'none' : 'block';
        }
        if (refs.resultsTableShell) {
            refs.resultsTableShell.style.display = results.length ? '' : 'none';
        }

        if (!results.length) {
            const colspan = useRichTable ? 14 : 7;
            refs.resultsBody.innerHTML = `<tr><td colspan="${colspan}" class="text-center text-muted py-3">Chưa có kết quả VSTEP phù hợp.</td></tr>`;
            updateResultsSummary(results);
            return;
        }

        const users = userMap();
        const detailButtonLabel = ADMIN_MODE === 'lophoc' ? 'Chấm bài' : 'Chi tiết';

        if (useRichTable) {
            // BẢNG 12 CỘT cho Ôn thi VSTEP — mô phỏng layout Lớp Học Aptis.
            refs.resultsBody.innerHTML = results.map((result, index) => {
                const user = users[result.user_id] || {};
                const md = result.metadata || {};
                const score = `${Number(result.total_score || 0)}/${Number(result.max_score || 0)}`;
                const manual = result.manual_score == null
                    ? '<span class="text-muted small">—</span>'
                    : `<strong class="text-success">${escapeHtml(String(Number(result.manual_score || 0)))}</strong>`;
                return `
                    <tr>
                        <td class="text-muted">${index + 1}</td>
                        <td><span class="small">${escapeHtml(result.submitted_at ? new Date(result.submitted_at).toLocaleString('vi-VN') : '-')}</span></td>
                        <td><code class="small">${escapeHtml(user.account_code || '-')}</code></td>
                        <td class="small">${escapeHtml(user.email || '-')}</td>
                        <td class="fw-semibold">${escapeHtml(user.full_name || '-')}</td>
                        <td class="small">${escapeHtml(user.phone_number || '-')}</td>
                        <td class="small">${escapeHtml(shortDate(user.started_on))}</td>
                        <td class="small">${escapeHtml(shortDate(user.expires_at))}</td>
                        <td>${bandBadgeHtml(user.band)}</td>
                        <td>${renderResultTypeBadges(result)}</td>
                        <td class="small">${escapeHtml(result.content_title || md.vstep_set_title || '-')}</td>
                        <td class="fw-semibold">${escapeHtml(score)}</td>
                        <td>${manual}</td>
                        <td>
                            <button type="button" class="btn btn-sm btn-outline-primary" data-result-id="${escapeHtml(result.id)}">
                                <i class="bi bi-eye me-1"></i>${escapeHtml(detailButtonLabel)}
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');
        } else {
            // BẢNG 7 CỘT — giữ nguyên cho legacy admin_vstep.html và Lớp Học VSTEP.
            refs.resultsBody.innerHTML = results.map(result => {
                const user = users[result.user_id] || {};
                const md = result.metadata || {};
                const manual = [
                    hasWritingDetail(md) ? 'Writing' : '',
                    hasSpeakingDetail(md) ? 'Speaking' : ''
                ].filter(Boolean).join(', ') || 'Không có';
                const manualScore = result.manual_score == null
                    ? manual
                    : `${Number(result.manual_score || 0)} điểm`;
                const score = `${Number(result.total_score || 0)}/${Number(result.max_score || 0)}`;
                return `
                    <tr>
                        <td>${escapeHtml(result.submitted_at ? new Date(result.submitted_at).toLocaleString('vi-VN') : '-')}</td>
                        <td>${escapeHtml(user.full_name || user.account_code || result.user_id || '-')}</td>
                        <td>${escapeHtml(result.content_title || md.vstep_set_title || '-')}</td>
                        <td><span class="vstep-status-pill vstep-status-published">${escapeHtml(FLOW_LABELS[resultFlow(result)] || resultFlow(result))}</span></td>
                        <td class="fw-semibold">${escapeHtml(score)}</td>
                        <td>${escapeHtml(manualScore)}</td>
                        <td><button type="button" class="btn btn-sm btn-outline-secondary" data-result-id="${escapeHtml(result.id)}"><i class="bi bi-search me-1"></i>${escapeHtml(detailButtonLabel)}</button></td>
                    </tr>
                `;
            }).join('');
        }

        refs.resultsBody.querySelectorAll('[data-result-id]').forEach(button => {
            button.addEventListener('click', () => showResultDetail(button.dataset.resultId));
        });

        updateResultsSummary(results);
    }

    function formatResultDateTime(value) {
        const date = value ? new Date(value) : null;
        return date && Number.isFinite(date.getTime()) ? date.toLocaleString('vi-VN') : '-';
    }

    function formatResultDuration(seconds) {
        const total = Number(seconds);
        if (!Number.isFinite(total) || total <= 0) return '-';
        const mins = Math.floor(total / 60);
        const secs = Math.round(total % 60);
        return `${mins}p ${String(secs).padStart(2, '0')}s`;
    }

    function resultContentKindLabel(value) {
        const kind = String(value || '').toLowerCase();
        if (kind === 'assigned_exam') return 'Bài học được giao';
        if (kind === 'mock_test') return 'Bộ đề ôn thi';
        return value || '-';
    }

    function normalizeMediaUrl(url) {
        const value = String(url || '').trim();
        if (!value || value.toLowerCase().startsWith('javascript:')) return '';
        return value;
    }

    function toSpeakingEntries(raw) {
        if (Array.isArray(raw)) return raw;
        if (!raw || typeof raw !== 'object') return [];
        return Object.entries(raw).map(([key, value]) => ({
            key,
            ...(value && typeof value === 'object' ? value : { answer: value })
        }));
    }

    function collectWritingAnswersFromMetadata(metadata = {}) {
        if (Array.isArray(metadata.writing_answers)) {
            return metadata.writing_answers.map((item, index) => ({
                partLabel: `Writing Part ${Number(item?.part) || index + 1}`,
                title: item?.title || '',
                prompt: item?.prompt || '',
                answer: item?.answer || '',
                wordCount: Number(item?.word_count || 0)
            }));
        }

        const output = [];
        const userAnswers = metadata.user_answers;
        if (!userAnswers || typeof userAnswers !== 'object') return output;

        Object.keys(userAnswers).forEach((partKey) => {
            const items = Array.isArray(userAnswers[partKey]) ? userAnswers[partKey] : [];
            items.forEach((item, index) => {
                output.push({
                    partLabel: String(partKey).replace(/^part/i, 'Part '),
                    title: item?.key || `Câu ${index + 1}`,
                    prompt: item?.prompt || '',
                    answer: item?.answer || '',
                    wordCount: Number(item?.word_count || 0)
                });
            });
        });

        return output;
    }

    function collectSpeakingEntriesFromMetadata(metadata = {}) {
        const primary = toSpeakingEntries(metadata?.speaking_answers);
        if (primary.length) return primary;
        return toSpeakingEntries(metadata?.answers?.speaking);
    }

    function hasWritingDetail(metadata = {}) {
        return collectWritingAnswersFromMetadata(metadata).length > 0;
    }

    function hasSpeakingDetail(metadata = {}) {
        return collectSpeakingEntriesFromMetadata(metadata).length > 0;
    }

    function openBootstrapModal(element) {
        if (!element) return;
        const bootstrapApi = window.bootstrap || globalThis.bootstrap;
        if (bootstrapApi?.Modal) {
            bootstrapApi.Modal.getOrCreateInstance(element).show();
            return;
        }
        element.style.display = 'block';
        element.classList.add('show');
        element.removeAttribute('aria-hidden');
        document.body.classList.add('modal-open');
    }

    function buildResultMetaCards(result, user) {
        const md = result.metadata || {};
        const cards = [
            ['Học viên', user.full_name || user.account_code || user.email || '-'],
            ['Mã học viên', user.account_code || '-'],
            ['Band', user.band || '-'],
            ['Ngày nộp', formatResultDateTime(result.submitted_at)],
            ['Nội dung', result.content_title || md.vstep_set_title || '-'],
            ['Loại bài', resultContentKindLabel(result.content_kind || md.vstep_content_kind)],
            ['Khu vực', FLOW_LABELS[resultFlow(result)] || resultFlow(result)],
            ['Thời gian làm', formatResultDuration(result.duration_seconds)]
        ];
        if (md.assignment_due_at) {
            cards.push(['Deadline', formatResultDateTime(md.assignment_due_at)]);
        }
        return cards.map(([label, value]) => `
            <div class="vstep-result-card">
                <span class="vstep-result-card-label">${escapeHtml(label)}</span>
                <strong>${escapeHtml(String(value || '-'))}</strong>
            </div>
        `).join('');
    }

    function resultClassTitle(result, user) {
        if (GROUPS_ENABLED) return groupOfUser(result.user_id)?.title || '-';
        const classId = result.metadata?.vstep_class_id || studentClassIdFor(result.user_id) || user.assigned_class_id || user.class_id || '';
        const match = state.classes.find(item => String(item.id) === String(classId));
        return match?.title || result.metadata?.class_title || '-';
    }

    function buildResultModalMeta(result, user) {
        const md = result.metadata || {};
        const chips = [
            ['Học viên', user.full_name || user.account_code || user.email || '-'],
            ['Mã HV', user.account_code || '-'],
            ['Lớp', resultClassTitle(result, user)],
            ['Band', user.band || '-'],
            ['Nộp lúc', formatResultDateTime(result.submitted_at)],
            ['Nội dung', result.content_title || md.vstep_set_title || '-'],
            ['Buổi', md.vstep_session_number ? `Buổi ${md.vstep_session_number}` : '-'],
            ['Thời gian làm', formatResultDuration(result.duration_seconds)]
        ];
        return chips.map(([label, value]) => `
            <div class="submission-detail-chip">
                <span class="label">${escapeHtml(label)}</span>
                <span>${escapeHtml(String(value || '-'))}</span>
            </div>
        `).join('');
    }

    function buildResultModalScoreSection(result) {
        const partScores = result.part_scores && typeof result.part_scores === 'object' ? result.part_scores : {};
        const rowsHtml = Object.keys(partScores).length
            ? Object.keys(partScores).map((key) => {
                const item = partScores[key] || {};
                const scoreText = item.pendingManualGrade === true
                    ? 'Chờ chấm tay'
                    : `${Number(item.score || 0)}/${Number(item.total || 0)}`;
                return `
                    <tr>
                        <td>${escapeHtml(CONTENT_SKILL_LABELS[key] || key)}</td>
                        <td>${escapeHtml(scoreText)}</td>
                    </tr>
                `;
            }).join('')
            : '<tr><td colspan="2" class="text-muted">Chưa có điểm theo kỹ năng.</td></tr>';
        return `
            <div class="submission-detail-section-title"><i class="bi bi-clipboard-check"></i>Kết quả bài nộp</div>
            <div class="submission-detail-card">
                <div class="prompt">Tổng điểm hiện tại</div>
                <div class="answer">
                    Điểm tự động: ${escapeHtml(`${Number(result.total_score || 0)}/${Number(result.max_score || 0)}`)}
                    ${result.manual_score == null ? '' : `<br>Điểm chấm tay: ${escapeHtml(String(Number(result.manual_score || 0)))}`}
                </div>
            </div>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead>
                        <tr>
                            <th>Kỹ năng</th>
                            <th>Điểm</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
        `;
    }

    function buildResultModalWritingSection(metadata) {
        const answers = collectWritingAnswersFromMetadata(metadata);
        if (!answers.length) return '';
        const cards = answers.map((item, index) => `
            <div class="submission-detail-card">
                <div class="prompt">${escapeHtml(item.partLabel || `Writing Part ${index + 1}`)}${item.title ? ` - ${escapeHtml(item.title)}` : ''}</div>
                ${item.prompt ? `<div class="text-muted mb-2" style="font-size:0.82rem;">${escapeHtml(item.prompt)}</div>` : ''}
                <div class="answer">${escapeHtml(item.answer || '(Học viên chưa nhập bài)')}</div>
                <div class="text-muted mt-2" style="font-size:0.78rem;">Số từ: ${escapeHtml(String(item.wordCount || 0))}</div>
            </div>
        `).join('');
        return `
            <div class="submission-detail-section-title"><i class="bi bi-pencil-square"></i>Writing</div>
            ${cards}
        `;
    }

    function buildResultModalSpeakingSection(metadata) {
        const entries = collectSpeakingEntriesFromMetadata(metadata);
        if (!entries.length) return '';
        const cards = entries.map((item, index) => {
            const recordingUrl = normalizeMediaUrl(item?.recording_url || item?.recordingUrl || item?.audio_url || item?.audioUrl);
            const transcript = String(item?.answer || item?.transcript || '').trim();
            const prompt = String(item?.prompt || '').trim();
            return `
                <div class="submission-detail-card">
                    <div class="prompt">Speaking ${escapeHtml(String(item.key || index + 1))}</div>
                    ${prompt ? `<div class="text-muted mb-2" style="font-size:0.82rem;">${escapeHtml(prompt)}</div>` : ''}
                    <div class="answer">${escapeHtml(transcript || '(Không có transcript hoặc ghi chú văn bản)')}</div>
                    ${recordingUrl ? `
                        <div class="mt-2">
                            <audio controls preload="none" style="width:100%;">
                                <source src="${escapeHtml(recordingUrl)}">
                            </audio>
                        </div>
                    ` : '<div class="text-muted mt-2" style="font-size:0.78rem;">Không có file ghi âm.</div>'}
                </div>
            `;
        }).join('');
        return `
            <div class="submission-detail-section-title"><i class="bi bi-mic"></i>Speaking</div>
            ${cards}
        `;
    }

    function buildResultModalPhotoSection(metadata) {
        const proctorPhoto = metadata?.proctor_photo || '';
        if (!proctorPhoto) return '';
        return `
            <div class="submission-detail-section-title"><i class="bi bi-camera"></i>Ảnh giám thị</div>
            <div class="submission-detail-card">
                <img src="${escapeHtml(proctorPhoto)}" alt="Ảnh giám thị" style="max-width:320px;width:100%;border-radius:8px;border:1px solid #cbd5e1;display:block;">
            </div>
        `;
    }

    function buildResultModalSections(result) {
        const metadata = result.metadata || {};
        const sections = [
            buildResultModalScoreSection(result),
            buildResultModalWritingSection(metadata),
            buildResultModalSpeakingSection(metadata),
            buildResultModalPhotoSection(metadata)
        ].filter(Boolean);
        return sections.join('<hr class="my-3">');
    }

    function buildResultGradeForm(result) {
        // Ô nhập điểm THÀNH PHẦN theo kỹ năng (feedback KH). Listening/Reading
        // pre-fill điểm auto; Writing/Speaking admin chấm tay.
        const partScores = result.part_scores && typeof result.part_scores === 'object' ? result.part_scores : {};
        const skillValue = (key) => {
            const item = partScores[key] || {};
            if (item.pendingManualGrade === true && !Number.isFinite(Number(item.manualScore))) return '';
            const v = Number.isFinite(Number(item.manualScore)) ? item.manualScore : item.score;
            return v == null ? '' : String(v);
        };
        const skillInputs = ['listening', 'reading', 'writing', 'speaking'].map(key => `
            <div class="col-6 col-lg-3">
                <label class="form-label small mb-1">${escapeHtml(CONTENT_SKILL_LABELS[key] || key)}</label>
                <input type="number" step="0.1" min="0" class="form-control form-control-sm vstep-skill-score-input"
                    id="vstep-skill-score-${key}" data-skill="${key}" value="${escapeHtml(skillValue(key))}"
                    placeholder="—">
            </div>
        `).join('');
        return `
            <div class="mb-2">
                <label class="form-label small fw-semibold">Điểm thành phần theo kỹ năng</label>
                <div class="row g-2">${skillInputs}</div>
            </div>
            <div class="mb-2 mt-3">
                <label class="form-label small">Điểm chấm tay (tổng)</label>
                <input type="number" step="0.1" min="0" class="form-control form-control-sm" id="vstep-manual-score" value="${escapeHtml(result.manual_score ?? '')}">
            </div>
            <div class="mt-2">
                <label class="form-label small">Nhận xét giáo viên</label>
                <textarea class="form-control form-control-sm" id="vstep-manual-feedback" rows="5" placeholder="Nhập nhận xét cho bài nộp này...">${escapeHtml(result.manual_feedback || '')}</textarea>
            </div>
            <div class="alert alert-light border small mt-3 mb-0">
                Điểm thành phần + tổng + nhận xét sẽ lưu vào kết quả và hiển thị cho học viên trong lịch sử bài học.
            </div>
            <div class="small mt-2 text-muted" id="vstepGradeStatus"></div>
        `;
    }

    function buildResultScoreSection(result) {
        const partScores = result.part_scores && typeof result.part_scores === 'object' ? result.part_scores : {};
        const keys = ['listening', 'reading', 'writing', 'speaking'].filter(key => partScores[key]);
        const rows = keys.length
            ? keys.map(key => {
                const item = partScores[key] || {};
                const hasManual = Number.isFinite(Number(item.manualScore));
                const pending = item.pendingManualGrade === true && !hasManual;
                const scoreText = hasManual
                    ? `${Number(item.manualScore)} điểm (GV chấm)`
                    : pending
                        ? 'Chờ chấm tay'
                        : `${Number(item.score || 0)}/${Number(item.total || 0)}`;
                return `
                    <div class="vstep-result-score-row">
                        <span>${escapeHtml(CONTENT_SKILL_LABELS[key] || key)}</span>
                        <strong>${escapeHtml(scoreText)}</strong>
                    </div>
                `;
            }).join('')
            : '<div class="text-muted small">Chưa có điểm theo từng kỹ năng.</div>';
        return `
            <section class="vstep-result-section">
                <div class="vstep-result-section-title"><i class="bi bi-bar-chart-line"></i><span>Điểm theo kỹ năng</span></div>
                <div class="vstep-result-score-total">
                    <span>Tổng điểm tự động</span>
                    <strong>${escapeHtml(`${Number(result.total_score || 0)}/${Number(result.max_score || 0)}`)}</strong>
                </div>
                ${result.manual_score == null ? '' : `
                    <div class="vstep-result-score-total is-manual">
                        <span>Điểm chấm tay</span>
                        <strong>${escapeHtml(String(Number(result.manual_score || 0)))}</strong>
                    </div>
                `}
                <div class="vstep-result-score-list">${rows}</div>
            </section>
        `;
    }

    // Render diff {-sai-}{+đúng+} của AI grading thành del/ins màu (clone LexiBot).
    function renderAiDiffText(diffText) {
        return escapeHtml(diffText)
            .replace(/\{-([\s\S]*?)-\}/g, '<del class="vstep-ai-del">$1</del>')
            .replace(/\{\+([\s\S]*?)\+\}/g, '<ins class="vstep-ai-ins">$1</ins>')
            .replace(/\r?\n/g, '<br>');
    }

    function buildAiGradingBlock(grading, options = {}) {
        if (!grading) return '';
        return `
            <div class="p-2 border rounded mt-2" style="background:#f6f9ff;">
                <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
                    <span class="badge bg-primary"><i class="bi bi-robot me-1"></i>AI sửa lỗi${(grading.corrections || []).length ? ` — ${grading.corrections.length} lỗi` : ''}</span>
                </div>
                ${grading.transcript && options.showTranscript ? `
                    <details class="mb-1"><summary class="small fw-semibold">Transcript</summary>
                    <div class="p-2 bg-white border rounded small mt-1">${escapeHtml(grading.transcript)}</div></details>
                ` : ''}
                ${grading.diffText ? `
                    <div class="small fw-semibold mt-1">Bài sửa lỗi:</div>
                    <div class="p-2 bg-white border rounded small vstep-ai-diff">${renderAiDiffText(grading.diffText)}</div>
                ` : ''}
                ${grading.feedback ? `<div class="small mt-2"><strong>Nhận xét AI:</strong> ${escapeHtml(grading.feedback)}</div>` : ''}
            </div>
        `;
    }

    function buildWritingAnswerSection(metadata) {
        const answers = collectWritingAnswersFromMetadata(metadata);
        if (!answers.length) return '';
        const aiWriting = metadata?.ai_writing || {};
        const cards = answers.map((item, index) => `
            <article class="vstep-result-answer-card">
                <div class="vstep-result-answer-head">
                    <strong>${escapeHtml(item.partLabel || `Writing Part ${index + 1}`)}</strong>
                    <span>${escapeHtml(String(item.wordCount || 0))} từ</span>
                </div>
                ${item.title ? `<div class="vstep-result-answer-subtitle">${escapeHtml(item.title)}</div>` : ''}
                ${item.prompt ? `<div class="vstep-result-answer-prompt">${escapeHtml(item.prompt)}</div>` : ''}
                <div class="vstep-result-answer-body">${escapeHtml(item.answer || '(Học viên chưa nhập bài)')}</div>
                ${buildAiGradingBlock(aiWriting[String(index)])}
                ${!aiWriting[String(index)] && String(item.answer || '').trim() ? `
                    <button type="button" class="btn btn-sm btn-outline-primary mt-2 vstep-admin-ai-grade-btn"
                        data-kind="writing" data-part="${index}">
                        <i class="bi bi-robot me-1"></i>Chấm AI + sửa lỗi
                    </button>
                    <span class="small text-muted ms-2 vstep-admin-ai-status"></span>
                ` : ''}
            </article>
        `).join('');
        return `
            <section class="vstep-result-section">
                <div class="vstep-result-section-title"><i class="bi bi-pencil-square"></i><span>Bài làm Writing</span></div>
                ${cards}
            </section>
        `;
    }

    function buildSpeakingAnswerSection(metadata) {
        const entries = collectSpeakingEntriesFromMetadata(metadata);
        if (!entries.length) return '';
        const aiSpeaking = metadata?.ai_speaking || {};
        const cards = entries.map((item, index) => {
            const recordingUrl = normalizeMediaUrl(item?.recording_url || item?.recordingUrl || item?.audio_url || item?.audioUrl);
            const transcript = String(item?.answer || item?.transcript || '').trim();
            const prompt = String(item?.prompt || '').trim();
            const partKey = String(item.key || `part${index + 1}`);
            return `
                <article class="vstep-result-answer-card">
                    <div class="vstep-result-answer-head">
                        <strong>Speaking ${escapeHtml(partKey)}</strong>
                        <span>${recordingUrl ? 'Có file ghi âm' : 'Chưa có file'}</span>
                    </div>
                    ${prompt ? `<div class="vstep-result-answer-prompt">${escapeHtml(prompt)}</div>` : ''}
                    ${transcript ? `<div class="vstep-result-answer-body">${escapeHtml(transcript)}</div>` : '<div class="vstep-result-answer-empty">Không có transcript hoặc ghi chú văn bản.</div>'}
                    ${recordingUrl ? `
                        <div class="mt-2">
                            <audio controls preload="none" class="w-100">
                                <source src="${escapeHtml(recordingUrl)}">
                            </audio>
                        </div>
                    ` : ''}
                    ${buildAiGradingBlock(aiSpeaking[partKey], { showTranscript: true })}
                    ${!aiSpeaking[partKey] && recordingUrl ? `
                        <button type="button" class="btn btn-sm btn-outline-primary mt-2 vstep-admin-ai-grade-btn"
                            data-kind="speaking" data-part="${escapeHtml(partKey)}">
                            <i class="bi bi-robot me-1"></i>Chấm AI + sửa lỗi
                        </button>
                        <span class="small text-muted ms-2 vstep-admin-ai-status"></span>
                    ` : ''}
                </article>
            `;
        }).join('');
        return `
            <section class="vstep-result-section">
                <div class="vstep-result-section-title"><i class="bi bi-mic"></i><span>File nộp Speaking</span></div>
                ${cards}
            </section>
        `;
    }

    function showResultDetail(id) {
        const result = state.results.find(item => String(item.id) === String(id));
        if (!result) return;
        state.activeResultId = String(id);
        const user = userMap()[result.user_id] || {};
        const metadata = result.metadata || {};

        // Dùng modal cho mọi mode có markup modal (cả onthi + lophoc) — fallback
        // về aside chỉ khi không có modal (admin_vstep.html legacy không có).
        if (refs.resultModal && refs.resultModalMeta && refs.resultModalContent && refs.resultModalGrading) {
            if (refs.resultModalTitle) {
                refs.resultModalTitle.textContent = `Chi tiết bài nộp - ${user.full_name || user.account_code || result.user_id || ''}`;
            }
            refs.resultModalMeta.innerHTML = buildResultModalMeta(result, user);
            refs.resultModalContent.innerHTML = buildResultModalSections(result) || '<div class="text-muted">Bài nộp này chưa có dữ liệu chi tiết Writing/Speaking.</div>';
            refs.resultModalGrading.innerHTML = buildResultGradeForm(result);
            refs.resultModalSaveBtn?.replaceWith(refs.resultModalSaveBtn.cloneNode(true));
            refs.resultModalSaveBtn = $('saveVstepGradeBtnModal');
            refs.resultModalSaveBtn?.addEventListener('click', () => saveManualGrade(result.id));
            openBootstrapModal(refs.resultModal);
            return;
        }

        // Ảnh giám thị (chụp lúc nhận đề) lưu trong metadata.proctor_photo (data URL).
        const proctorPhoto = metadata?.proctor_photo || '';
        const photoHtml = proctorPhoto
            ? `
            <section class="vstep-result-section">
                <div class="vstep-result-section-title"><i class="bi bi-camera"></i><span>Ảnh giám thị</span></div>
                <div><img src="${escapeHtml(proctorPhoto)}" alt="Ảnh giám thị" style="max-width:320px;width:100%;border-radius:8px;border:1px solid #94c7f0;display:block;"></div>
            </section>`
            : '';

        refs.resultDetail.innerHTML = `
            <div class="vstep-grade-box mb-3">
                <label class="form-label text-white" for="vstep-manual-score">Điểm chấm tay</label>
                <input type="number" step="0.1" min="0" class="form-control form-control-sm mb-2" id="vstep-manual-score" value="${escapeHtml(result.manual_score ?? '')}">
                <label class="form-label text-white" for="vstep-manual-feedback">Nhận xét giáo viên</label>
                <textarea class="form-control form-control-sm mb-2" id="vstep-manual-feedback" rows="3">${escapeHtml(result.manual_feedback || '')}</textarea>
                <button type="button" class="btn btn-sm btn-success" id="saveVstepGradeBtn" data-result-id="${escapeHtml(result.id)}">
                    <i class="bi bi-check2-circle me-1"></i>Lưu chấm tay
                </button>
                <div class="small mt-2" id="vstepGradeStatus"></div>
            </div>
            <section class="vstep-result-section">
                <div class="vstep-result-section-title"><i class="bi bi-file-earmark-text"></i><span>Tổng quan bài nộp</span></div>
                <div class="vstep-result-card-grid">${buildResultMetaCards(result, user)}</div>
            </section>
            ${buildResultScoreSection(result)}
            ${buildWritingAnswerSection(metadata)}
            ${buildSpeakingAnswerSection(metadata)}
            ${photoHtml}
        `;
        $('saveVstepGradeBtn')?.addEventListener('click', () => saveManualGrade(result.id));
    }

    async function saveManualGrade(id) {
        const status = $('vstepGradeStatus');
        if (status) status.textContent = 'Đang lưu chấm tay...';
        try {
            // Gom điểm thành phần từ 4 input kỹ năng — merge vào part_scores hiện có
            // (backend results/update đã hỗ trợ body.partScores).
            const result = state.results.find(r => String(r.id) === String(id));
            const existingPartScores = (result?.part_scores && typeof result.part_scores === 'object')
                ? JSON.parse(JSON.stringify(result.part_scores))
                : {};
            let partScoresChanged = false;
            document.querySelectorAll('.vstep-skill-score-input').forEach(input => {
                const skill = input.dataset.skill;
                const raw = String(input.value || '').trim();
                if (!skill || raw === '') return;
                const value = Number(raw);
                if (!Number.isFinite(value)) return;
                const current = existingPartScores[skill] || {};
                existingPartScores[skill] = {
                    ...current,
                    manualScore: value,
                    pendingManualGrade: false
                };
                partScoresChanged = true;
            });
            const body = {
                manualScore: getValue('vstep-manual-score'),
                manualFeedback: getValue('vstep-manual-feedback')
            };
            if (partScoresChanged) body.partScores = existingPartScores;
            await fetchJson(`/api/vstep/results/update?id=${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            await loadResults();
            showResultDetail(id);
            const nextStatus = $('vstepGradeStatus');
            if (nextStatus) nextStatus.textContent = 'Đã lưu điểm thành phần + nhận xét.';
        } catch (error) {
            if (status) status.textContent = error.message;
        }
    }

    // Chấm AI writing/speaking từ result detail (event delegation vì nút render
    // động trong modal/aside). resultId lấy từ state.activeResultId.
    document.addEventListener('click', async (event) => {
        const btn = event.target.closest('.vstep-admin-ai-grade-btn');
        if (!btn) return;
        const resultId = state.activeResultId;
        if (!resultId) return;
        btn.disabled = true;
        const statusEl = btn.parentElement?.querySelector('.vstep-admin-ai-status');
        if (statusEl) statusEl.textContent = 'AI đang chấm... (10-30 giây)';
        try {
            const kind = btn.dataset.kind;
            const endpoint = kind === 'speaking' ? '/api/vstep/ai/grade-speaking' : '/api/vstep/ai/grade-writing';
            const body = kind === 'speaking'
                ? { resultId, partKey: btn.dataset.part }
                : { resultId, partIndex: Number(btn.dataset.part) };
            const data = await fetchJson(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            // Cập nhật state.results để render lại có AI grading mới.
            const result = state.results.find(r => String(r.id) === String(resultId));
            if (result && data.grading) {
                result.metadata = result.metadata || {};
                if (kind === 'speaking') {
                    result.metadata.ai_speaking = { ...(result.metadata.ai_speaking || {}), [btn.dataset.part]: data.grading };
                } else {
                    result.metadata.ai_writing = { ...(result.metadata.ai_writing || {}), [String(btn.dataset.part)]: data.grading };
                }
            }
            showResultDetail(resultId);
        } catch (error) {
            if (statusEl) statusEl.textContent = 'Lỗi: ' + error.message;
            btn.disabled = false;
        }
    });

    function showPanel(panel) {
        state.currentPanel = panel;
        document.querySelectorAll('.vstep-admin-section').forEach(section => section.classList.remove('active'));
        $(`vstep-${panel}-panel`)?.classList.add('active');
        document.querySelectorAll('.vstep-admin-tab').forEach(button => button.classList.remove('active'));
        document.querySelectorAll(`[data-vstep-panel="${panel}"]`).forEach(button => button.classList.add('active'));
    }

    function showContentFlow(flow, options = {}) {
        state.currentFlow = flow || 'practice';
        showPanel('content');
        document.querySelectorAll('.vstep-admin-tab').forEach(button => button.classList.remove('active'));
        document.querySelector(`[data-vstep-flow="${state.currentFlow}"]`)?.classList.add('active');
        setValue('vstep-flow', state.currentFlow);
        if (SKILL_SETS) {
            state.currentContentSkill = normalizePracticeSkill(state.currentContentSkill);
            setValue('vstep-practice-skill', state.currentContentSkill);
            syncPracticeSkillUi();
        } else if (refs.setListTitle) {
            refs.setListTitle.textContent = `${FLOW_LABELS[state.currentFlow]} VSTEP`;
        }
        if (refs.formSubtitle && !SKILL_SETS) {
            refs.formSubtitle.textContent = state.currentFlow === 'practice'
                ? 'Tạo bộ đề ôn thi VSTEP để học viên tự luyện theo mẫu phân khu Aptis.'
                : 'Tạo nội dung học tập VSTEP để giao cho lớp/học viên theo mẫu module lớp học.';
        }
        if (options.reset !== false) resetForm();
        renderSetList();
    }

    function bindRefs() {
        refs.form = $('vstepSetForm');
        refs.formTitle = $('vstepFormTitle');
        refs.formSubtitle = $('vstepFormSubtitle');
        refs.practiceSkill = $('vstep-practice-skill');
        refs.setList = $('vstepSetList');
        refs.setListTitle = $('vstepSetListTitle');
        refs.setListHelp = $('vstepSetListHelp');
        refs.practiceSkillSwitcher = $('vstepPracticeSkillSwitcher');
        refs.preview = $('vstepJsonPreview');
        refs.saveBtn = $('saveVstepSetBtn');
        refs.listeningEditors = $('vstep-listening-editors');
        refs.readingEditors = $('vstep-reading-editors');
        refs.writingEditors = $('vstep-writing-editors');
        refs.speakingEditors = $('vstep-speaking-editors');
        refs.statTotal = $('vstepStatTotal');
        refs.statPublished = $('vstepStatPublished');
        refs.statDraft = $('vstepStatDraft');
        refs.studentForm = $('vstepStudentForm');
        refs.studentAlert = $('vstepStudentAlert');
        refs.usersBody = $('vstepUsersTableBody');
        refs.createStudentBtn = $('createVstepStudentBtn');
        refs.importAlert = $('vstepImportAlert');
        refs.importBtn = $('importVstepStudentsBtn');
        refs.resourceForm = $('vstepResourceForm');
        refs.resourceAlert = $('vstepResourceAlert');
        refs.resourceFile = $('vstep-resource-file');
        refs.resourcesBody = $('vstepResourcesTableBody');
        refs.saveResourceBtn = $('saveVstepResourceBtn');
        refs.classForm = $('vstepClassForm');
        refs.classAlert = $('vstepClassAlert');
        refs.classStudents = $('vstep-class-students');
        refs.classesList = $('vstepClassesList');
        refs.saveClassBtn = $('saveVstepClassBtn');
        refs.assignmentForm = $('vstepAssignmentForm');
        refs.assignmentAlert = $('vstepAssignmentAlert');
        refs.assignmentContent = $('vstep-assignment-content');
        refs.assignmentClass = $('vstep-assignment-class');
        refs.assignmentStudent = $('vstep-assignment-student');
        refs.createAssignmentBtn = $('createVstepAssignmentBtn');
        refs.resultsBody = $('vstepResultsTableBody');
        refs.resultDetail = $('vstepResultDetail');
        refs.resultModal = $('vstepResultDetailModal');
        refs.resultModalTitle = $('vstepResultModalTitle');
        refs.resultModalMeta = $('vstepResultModalMeta');
        refs.resultModalContent = $('vstepResultModalContent');
        refs.resultModalGrading = $('vstepResultModalGrading');
        refs.resultModalSaveBtn = $('saveVstepGradeBtnModal');
        refs.resultClassFilter = $('vstepResultClassFilter');
        refs.resultBandFilter = $('vstepResultBandFilter');
        refs.resultTypeFilter = $('vstepResultTypeFilter');
        refs.resultsTableShell = $('vstepResultsTableShell');
        refs.resultsEmpty = $('vstepResultsEmpty');
        refs.resultsCountTotal = $('vstepResultsCountTotal');
        refs.resultsCountStudents = $('vstepResultsCountStudents');
        refs.resultsCountGraded = $('vstepResultsCountGraded');
        refs.resultsCountPending = $('vstepResultsCountPending');
        refs.exportResultsBtn = $('exportVstepResultsBtn');
        refs.classSessionsPreview = $('vstep-class-sessions-preview');
        refs.overviewStudents = $('vstepOverviewStudents');
        refs.overviewPractice = $('vstepOverviewPractice');
        refs.overviewLessons = $('vstepOverviewLessons');
        refs.overviewResults = $('vstepOverviewResults');
    }

    function csvEscape(value) {
        const str = value == null ? '' : String(value);
        return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    }

    function bandLevelLabel(score, max) {
        // Mức độ VSTEP gợi ý (sơ bộ — dùng để hiển thị nhanh trong export).
        const ratio = Number(max) > 0 ? Number(score) / Number(max) : 0;
        if (ratio >= 0.85) return 'B2+ (Tốt)';
        if (ratio >= 0.7) return 'B2 (Khá)';
        if (ratio >= 0.55) return 'B1 (Đạt)';
        if (ratio > 0) return 'Dưới B1';
        return '';
    }

    function findAssignmentSessionLabel(result) {
        // Buổi BTVN: lưu trong metadata.vstep_session_number nếu là lesson_exam.
        const md = result.metadata || {};
        if (md.vstep_session_number) return `Buổi ${md.vstep_session_number}`;
        if (md.vstep_flow === 'lesson_exam' && md.vstep_set_title) return md.vstep_set_title;
        return '';
    }

    function exportResultsCSV() {
        // Dùng filter chung filterResultsForRender() để xuất đúng bộ data
        // admin đang xem (class + band + type + search + flow đều áp dụng).
        const rows = filterResultsForRender();
        const users = userMap();
        const classMap = {};
        state.classes.forEach(c => { classMap[c.id] = c; });
        const classId = getValue('vstepResultClassFilter');
        if (!rows.length) {
            alert('Không có kết quả phù hợp để xuất.');
            return;
        }

        const headers = [
            'Thời gian nộp',
            'Mã học viên',
            'Email',
            'Họ tên',
            'Số điện thoại',
            'Ngày khai giảng',
            'Ngày kết thúc',
            'Band',
            'Số điểm / Mức độ',
            'BTVN buổi'
        ];
        const lines = [headers.map(csvEscape).join(',')];
        rows.forEach(r => {
            const u = users[r.user_id] || {};
            const cls = classMap[u.assigned_class_id || u.class_id || ''] || {};
            const submitted = r.submitted_at ? new Date(r.submitted_at).toLocaleString('vi-VN') : '';
            const score = `${Number(r.total_score || 0)}/${Number(r.max_score || 0)} - ${bandLevelLabel(r.total_score, r.max_score)}`;
            lines.push([
                submitted,
                u.account_code || '',
                u.email || '',
                u.full_name || '',
                u.phone_number || '',
                u.started_on || (cls.starts_at ? cls.starts_at.slice(0, 10) : ''),
                u.expires_at || (cls.ends_at ? cls.ends_at.slice(0, 10) : ''),
                u.band || '',
                score,
                findAssignmentSessionLabel(r)
            ].map(csvEscape).join(','));
        });

        // BOM ﻿ để Excel mở tiếng Việt không bị lỗi font.
        const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const className = (classMap[classId] || {}).title || 'tat-ca-lop';
        const stamp = new Date().toISOString().slice(0, 10);
        a.download = `vstep-ket-qua-${className.replace(/\s+/g, '_')}-${stamp}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function previewClassSessions() {
        const target = refs.classSessionsPreview;
        if (!target) return;
        const startsAt = getValue('vstep-class-starts');
        if (!startsAt) {
            target.innerHTML = '<div class="text-secondary">Nhập ngày khai giảng để xem 18/24 buổi và deadline tự tính.</div>';
            return;
        }
        const scheduleType = getValue('vstep-class-schedule-type') || '246';
        const startTime = getValue('vstep-class-start-time') || '18:00';
        const band = getValue('vstep-class-band') || 'B1';
        const numRaw = Number(getValue('vstep-class-num-sessions'));
        const numSessions = Number.isFinite(numRaw) && numRaw > 0 ? numRaw : vstepDefaultSessions(band);

        const sessions = buildVstepSessionsClient({ scheduleType, firstDate: startsAt, startTime, numSessions });
        if (!sessions.length) {
            target.innerHTML = '<div class="text-danger">Không thể tính lịch — kiểm tra lại ngày khai giảng.</div>';
            return;
        }
        // Auto-fill ngày kết thúc (+6 tháng) nếu admin chưa nhập.
        if (!getValue('vstep-class-ends')) {
            const end = addMonthsLocal(startsAt, 6);
            if (end) {
                const ymd = formatYmd(end);
                const hh = String(end.getHours()).padStart(2, '0');
                const mm = String(end.getMinutes()).padStart(2, '0');
                setValue('vstep-class-ends', `${ymd}T${hh}:${mm}`);
            }
        }
        target.innerHTML = `
            <div class="mb-1 small text-secondary">${sessions.length} buổi · lịch ${scheduleType} · giờ học ${escapeHtml(startTime)}</div>
            <table class="table table-sm mb-0 small">
                <thead><tr><th>#</th><th>Ngày học</th><th>Deadline</th></tr></thead>
                <tbody>
                    ${sessions.map(s => `
                        <tr>
                            <td>${s.number}</td>
                            <td>${escapeHtml(formatLocalDateTime(new Date(s.date)))} (${escapeHtml(s.day_name)})</td>
                            <td>${escapeHtml(formatLocalDateTime(new Date(s.deadline)))}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    }

    function autoFillStudentExpires() {
        if (getValue('vstep-student-expires')) return;
        const startedOn = getValue('vstep-student-started');
        if (!startedOn) return;
        const expires = addMonthsLocal(startedOn, 6);
        if (expires) setValue('vstep-student-expires', formatYmd(expires));
    }

    async function init() {
        bindRefs();
        if (typeof requireAdmin === 'function') {
            const ok = await requireAdmin();
            if (!ok) return;
        }
        initEditors();
        resetForm();

        document.querySelectorAll('[data-vstep-panel]').forEach(button => {
            button.addEventListener('click', () => {
                showPanel(button.dataset.vstepPanel);
                if (button.dataset.vstepPanel === 'students') {
                    loadUsers();
                    loadGroups();
                }
                if (button.dataset.vstepPanel === 'resources') loadResources();
                if (button.dataset.vstepPanel === 'classes') {
                    loadClasses();
                    renderClassStudentOptions();
                    renderAssignmentOptions();
                }
                if (button.dataset.vstepPanel === 'results') loadResults();
            });
        });
        document.querySelectorAll('[data-vstep-flow]').forEach(button => {
            button.addEventListener('click', () => showContentFlow(button.dataset.vstepFlow));
        });

        $('newVstepSetBtn')?.addEventListener('click', () => showContentFlow(state.currentFlow || 'practice'));
        $('resetVstepFormBtn')?.addEventListener('click', resetForm);
        $('refreshVstepSetsBtn')?.addEventListener('click', loadSets);
        $('vstep-combined-create-btn')?.addEventListener('click', createCombinedSet);
        $('vstep-combined-refresh-btn')?.addEventListener('click', loadSets);
        $('refreshVstepUsersBtn')?.addEventListener('click', loadUsers);
        $('refreshVstepResourcesBtn')?.addEventListener('click', loadResources);
        $('refreshVstepClassesBtn')?.addEventListener('click', loadClasses);
        $('refreshVstepResultsBtn')?.addEventListener('click', loadResults);
        $('vstepResultFlowFilter')?.addEventListener('change', renderResults);
        $('vstepResultClassFilter')?.addEventListener('change', renderResults);
        $('vstepResultBandFilter')?.addEventListener('change', renderResults);
        $('vstepResultTypeFilter')?.addEventListener('change', renderResults);
        $('exportVstepResultsBtn')?.addEventListener('click', exportResultsCSV);
        $('vstepSetSearch')?.addEventListener('input', renderSetList);
        $('vstepStudentSearch')?.addEventListener('input', renderUsers);
        $('vstepResultSearch')?.addEventListener('input', renderResults);

        // Bulk select + delete học viên VSTEP.
        $('vstepStudentsSelectAll')?.addEventListener('change', (ev) => {
            const keyword = getValue('vstepStudentSearch').toLowerCase();
            const visible = state.users.filter(u => {
                if (!keyword) return true;
                return [u.account_code, u.username, u.full_name, u.email, u.phone_number]
                    .join(' ').toLowerCase().includes(keyword);
            });
            if (ev.target.checked) visible.forEach(u => selectedStudentIds.add(String(u.id)));
            else visible.forEach(u => selectedStudentIds.delete(String(u.id)));
            renderUsers();
        });
        $('vstepStudentsBulkClear')?.addEventListener('click', () => {
            selectedStudentIds.clear();
            renderUsers();
        });
        $('vstepStudentsBulkDelete')?.addEventListener('click', () => {
            if (!selectedStudentIds.size) return;
            deleteStudents(Array.from(selectedStudentIds));
        });
        $('vstepEditStudentSaveBtn')?.addEventListener('click', saveEditStudent);
        bindGroupEvents();
        document.querySelectorAll('[data-vstep-practice-skill]').forEach(button => {
            button.addEventListener('click', () => {
                const skill = button.dataset.vstepPracticeSkill;
                // Bấm lại đúng kỹ năng đang sửa → giữ nguyên form (trước đây bị xoá trắng
                // thành "bộ đề mới"). Đổi sang kỹ năng khác → form mới cho kỹ năng đó.
                const sameSkill = normalizePracticeSkill(getContentSkill()) === skill;
                setPracticeSkill(skill, { resetForm: !(sameSkill && state.editingId) });
            });
        });

        // Class form: preview sessions khi đổi schedule_type/start_time/num_sessions/starts_at/band.
        ['vstep-class-starts', 'vstep-class-schedule-type', 'vstep-class-start-time',
         'vstep-class-num-sessions', 'vstep-class-band'].forEach(id => {
            $(id)?.addEventListener('change', previewClassSessions);
        });
        $('vstep-class-preview-btn')?.addEventListener('click', previewClassSessions);

        // Student form: auto-fill expires khi nhập started_on (chỉ khi expires đang trống).
        $('vstep-student-started')?.addEventListener('change', autoFillStudentExpires);
        $('previewVstepJsonBtn')?.addEventListener('click', () => {
            try {
                previewJson();
            } catch (error) {
                alert(error.message);
            }
        });
        refs.saveBtn?.addEventListener('click', saveSet);
        refs.studentForm?.addEventListener('submit', createStudent);
        refs.importBtn?.addEventListener('click', importStudents);
        $('vstepImportFile')?.addEventListener('change', (event) => handleImportFileChange(event.target));
        $('vstepDownloadTemplateBtn')?.addEventListener('click', downloadImportTemplateCSV);
        $('vstepClearImportBtn')?.addEventListener('click', clearImportInput);
        refs.resourceForm?.addEventListener('submit', createResource);
        refs.classForm?.addEventListener('submit', createClass);
        refs.assignmentForm?.addEventListener('submit', createAssignment);
        $('vstep-flow')?.addEventListener('change', () => {
            state.currentFlow = getValue('vstep-flow') || 'practice';
            updateSkillEditorVisibility();
            renderSetList();
        });
        refs.practiceSkill?.addEventListener('change', () => {
            setPracticeSkill(getValue('vstep-practice-skill'));
        });
        $('vstep-onthi-exam-date')?.addEventListener('change', () => autoFillOnthiWindow());
        $('vstep-onthi-autofill-window')?.addEventListener('click', () => autoFillOnthiWindow({ forceDeadline: true }));

        // Mở panel mặc định NGAY (trước khi tải dữ liệu). Trước đây panel được mở
        // SAU khi tải xong mọi thứ → admin đã bấm sang mục khác (vd Học viên) hoặc
        // đang sửa đề thì bị kéo về "Bộ đề" + form bị xoá trắng (feedback 13/11).
        const desired = PAGE.defaultPanel || 'students';
        const fallbackOrder = ['students', 'resources', 'classes', 'content', 'results'];
        const candidate = [desired, ...fallbackOrder].find(name => $(`vstep-${name}-panel`));
        showPanel(candidate || desired);
        if (candidate === 'content') showContentFlow(PAGE.forceFlow || state.currentFlow);

        // Tải song song (trước đây tuần tự → trang chậm). Kho tài nguyên tải khi mở tab.
        // Lớp 246/357 chỉ tải khi trang còn tab đó.
        const hasClassesTab = Boolean(document.querySelector('[data-vstep-panel="classes"]'));
        await Promise.all([
            loadUsers(),
            loadSets(),
            hasClassesTab ? loadClasses() : null,
            GROUPS_ENABLED ? loadGroups() : null
        ]);
        await loadResults();
    }

    // Expose tối thiểu cho module ngoài (admin_vstep_class_lessons.js) đọc
    // state.sets / state.classes và gọi fillForm khi chuyển sang editor.
    window.__VSTEP_STATE__ = state;
    window.__VSTEP_API__ = { fillForm, resetForm, showContentFlow };

    document.addEventListener('DOMContentLoaded', init);
})();
