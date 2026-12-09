/* ═══════════════════════════════════════════════════════
   Admin — Quản lý bài test Aptis
   - TEST CUỐI KHÓA (Lớp học, theo band) + TEST KHÓA ÔN (Ôn thi, nhiều đợt)
   - Soạn đề: Listening / Reading (chọn bộ Key), Speaking (4 part, ảnh + audio),
     Writing (chọn bài writing)
   - Xem bài nộp theo từng test + chấm tay
   Hợp đồng dữ liệu: docs/APTIS_TEST_SPEC.md
   ═══════════════════════════════════════════════════════ */
(function () {
    'use strict';

    const TEST_TYPE = 'aptis_test';
    const SECTION_ORDER = ['listening', 'reading', 'speaking', 'writing'];
    const SECTION_LABELS = { listening: 'Listening', reading: 'Reading', speaking: 'Speaking', writing: 'Writing' };
    const SECTION_ICONS = { listening: 'bi-headphones', reading: 'bi-book', speaking: 'bi-mic', writing: 'bi-pencil' };
    const DEFAULT_MINUTES = { listening: 40, reading: 35, writing: 50 };
    const DEFAULT_PREP_SECONDS = { 1: 5, 2: 5, 3: 5, 4: 60 };
    const DEFAULT_ANSWER_SECONDS = { 1: 30, 2: 45, 3: 45, 4: 120 };
    const RECOMMENDED_IMAGES = { 1: 0, 2: 1, 3: 2, 4: 1 };
    const DEFAULT_INTRO_TEXT = {
        1: "In this part, I'm going to ask you three short questions about yourself and your interests. You will have 30 seconds to reply to each question.",
        2: "In this part, I'm going to ask you to describe a picture. Then I will ask you two questions about it. You will have 45 seconds for each response.",
        3: "In this part, I'm going to ask you to compare two pictures and then I will ask you two questions about them. You will have 45 seconds for each response.",
        4: "In this part, I'm going to show you a picture and ask you three questions. You will have one minute to think about your answers before you start speaking. You will have two minutes to answer all three questions."
    };
    const SPEAKING_TARGET_SECONDS = 15 * 60;
    const PASSWORD_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
    const JSON_UPLOAD_LIMIT = 3 * 1024 * 1024;      // giữ payload JSON < 4.5MB (giới hạn cũ của Vercel)
    const CHUNK_UPLOAD_BYTES = 3 * 1024 * 1024;
    const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
    const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.oga', '.opus', '.webm', '.flac'];
    const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    const TAB_META = {
        'tab-list': {
            title: 'Quản lý bài test Aptis',
            description: 'Tạo, sửa, mở/đóng TEST CUỐI KHÓA (Lớp học) và các đợt TEST KHÓA ÔN (Ôn thi).',
            breadcrumb: 'Bài test / Danh sách'
        },
        'tab-editor': {
            title: 'Soạn bài test',
            description: 'Đặt mật khẩu, lịch mở và nội dung từng phần Listening / Reading / Speaking / Writing.',
            breadcrumb: 'Bài test / Soạn bài'
        },
        'tab-submissions': {
            title: 'Bài nộp & chấm điểm',
            description: 'Xem điểm Listening/Reading, nghe ghi âm Speaking, đọc bài Writing và chấm tay theo từng bài test.',
            breadcrumb: 'Bài test / Bài nộp'
        }
    };

    const state = {
        activeTab: 'tab-list',
        tests: [],
        testsLoaded: false,
        classes: [],            // lớp Lớp học (homework_class) — { id, title, band }
        classMap: new Map(),
        keySets: { key_listening: null, key_reading: null },
        writingLessons: null,
        optionsPromise: null,
        results: [],
        resultsLoaded: false,
        resultsPromise: null,
        users: null,
        usersPromise: null,
        editor: null,           // { id, kind, title, data, dirty }
        uploading: 0,
        saving: false,
        subs: { testId: '', classId: '', date: '', section: '', status: '', search: '' },
        detail: null,           // bản đầy đủ đang mở trong modal
        detailSeq: 0
    };

    /* ═══════════════ Helpers ═══════════════ */

    function esc(value) {
        if (value === undefined || value === null) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeUrl(value) {
        const url = String(value || '').trim();
        if (!url) return '';
        if (/^\s*(javascript|data|vbscript):/i.test(url)) return '';
        return url;
    }

    function deepClone(value) {
        return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }

    function isObj(value) {
        return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    }

    function toNumberOrNull(value) {
        if (value === '' || value === null || value === undefined) return null;
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }

    function toTime(value) {
        const t = Date.parse(value || '');
        return Number.isFinite(t) ? t : null;
    }

    function pad(n) {
        return String(n).padStart(2, '0');
    }

    function formatDateTime(value) {
        const t = toTime(value);
        if (t === null) return '—';
        const d = new Date(t);
        return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    }

    function isoToLocalInput(value) {
        const t = toTime(value);
        if (t === null) return '';
        const d = new Date(t);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    function localInputToIso(value) {
        if (!value) return null;
        const d = new Date(value); // datetime-local → giờ máy
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }

    function formatSeconds(total) {
        const s = Math.max(0, Math.round(Number(total) || 0));
        const m = Math.floor(s / 60);
        const r = s % 60;
        if (!m) return `${r} giây`;
        return r ? `${m} phút ${r} giây` : `${m} phút`;
    }

    function formatDuration(seconds) {
        if (seconds === null || seconds === undefined || Number.isNaN(Number(seconds))) return '—';
        const total = Math.max(0, Math.round(Number(seconds)));
        return `${Math.floor(total / 60)}p ${pad(total % 60)}s`;
    }

    function countWords(text) {
        const t = String(text || '').trim();
        return t ? t.split(/\s+/).filter(Boolean).length : 0;
    }

    function randomPassword(length = 6) {
        const out = [];
        const values = new Uint32Array(length);
        if (window.crypto?.getRandomValues) window.crypto.getRandomValues(values);
        for (let i = 0; i < length; i += 1) {
            const v = values[i] || Math.floor(Math.random() * 1e9);
            out.push(PASSWORD_CHARS[v % PASSWORD_CHARS.length]);
        }
        return out.join('');
    }

    function lessonKeyFromPath(filePath) {
        const base = String(filePath || '').split('/').pop() || '';
        return base.replace(/\.js$/i, '');
    }

    function getPath(obj, path) {
        return String(path).split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
    }

    function setPath(obj, path, value) {
        const keys = String(path).split('.');
        let cur = obj;
        for (let i = 0; i < keys.length - 1; i += 1) {
            const key = keys[i];
            if (cur[key] === undefined || cur[key] === null) {
                cur[key] = /^\d+$/.test(keys[i + 1]) ? [] : {};
            }
            cur = cur[key];
        }
        cur[keys[keys.length - 1]] = value;
    }

    function cssEscape(value) {
        return window.CSS?.escape ? window.CSS.escape(value) : String(value).replace(/["\\]/g, '\\$&');
    }

    async function copyText(text) {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch (_) { /* fallback bên dưới */ }
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        } catch (_) {
            return false;
        }
    }

    function flashButton(btn, html, ms = 1400) {
        if (!btn) return;
        const original = btn.innerHTML;
        btn.innerHTML = html;
        btn.disabled = true;
        setTimeout(() => {
            btn.innerHTML = original;
            btn.disabled = false;
        }, ms);
    }

    /* ═══════════════ API ═══════════════ */

    function authHeaders(extra = {}) {
        const token = (typeof getAuthToken === 'function' ? getAuthToken() : null)
            || localStorage.getItem('auth_token');
        const headers = { ...extra };
        if (token) headers.Authorization = `Bearer ${token}`;
        return typeof buildDeviceHeaders === 'function' ? buildDeviceHeaders(headers) : headers;
    }

    async function api(url, options = {}, allowRetry = true) {
        const init = { method: options.method || 'GET', headers: authHeaders(options.headers || {}) };
        if (options.body !== undefined) {
            init.headers['Content-Type'] = 'application/json';
            init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
        }
        const res = await fetch(url, init);
        const raw = await res.text();
        let data = {};
        if (raw) {
            try { data = JSON.parse(raw); } catch (_) { data = { raw }; }
        }
        if (res.ok) return data;

        const message = data?.error || data?.message || `Lỗi máy chủ (HTTP ${res.status})`;
        if (res.status === 401 && allowRetry && typeof refreshAuthToken === 'function') {
            const fresh = await refreshAuthToken().catch(() => null);
            if (fresh) return api(url, options, false);
        }
        const error = new Error(res.status === 401 ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : message);
        error.status = res.status;
        error.code = data?.code || '';
        throw error;
    }

    /* ═══════════════ Chuẩn hoá dữ liệu bài test ═══════════════ */

    function defaultPart(n) {
        return {
            part: n,
            title: `Part ${n}`,
            intro_text: DEFAULT_INTRO_TEXT[n] || '',
            intro_audio_url: '',
            images: [],
            prep_seconds: DEFAULT_PREP_SECONDS[n],
            answer_seconds: DEFAULT_ANSWER_SECONDS[n],
            questions: [0, 1, 2].map(() => ({ prompt: '', audio_url: '', prep_seconds: null, answer_seconds: null }))
        };
    }

    function normalizeQuestion(q) {
        const base = isObj(q) ? q : {};
        return {
            ...base,
            prompt: String(base.prompt || ''),
            audio_url: String(base.audio_url || ''),
            prep_seconds: toNumberOrNull(base.prep_seconds),
            answer_seconds: toNumberOrNull(base.answer_seconds)
        };
    }

    function normalizePart(raw, n) {
        const p = isObj(raw) ? raw : {};
        const prep = toNumberOrNull(p.prep_seconds);
        const answer = toNumberOrNull(p.answer_seconds);
        return {
            ...p,
            part: n,
            title: String(p.title || `Part ${n}`),
            intro_text: String(p.intro_text || ''),
            intro_audio_url: String(p.intro_audio_url || ''),
            images: Array.isArray(p.images) ? p.images.map((u) => String(u || '')).filter(Boolean) : [],
            prep_seconds: prep === null ? DEFAULT_PREP_SECONDS[n] : prep,
            answer_seconds: answer === null ? DEFAULT_ANSWER_SECONDS[n] : answer,
            questions: Array.isArray(p.questions) ? p.questions.map(normalizeQuestion) : []
        };
    }

    function normalizeParts(rawParts) {
        const list = Array.isArray(rawParts) ? rawParts : [];
        const byNumber = new Map();
        list.forEach((p, index) => {
            const n = Number(p?.part) || index + 1;
            if (n >= 1 && n <= 4 && !byNumber.has(n)) byNumber.set(n, p);
        });
        return [1, 2, 3, 4].map((n) => (byNumber.has(n) ? normalizePart(byNumber.get(n), n) : defaultPart(n)));
    }

    // Dữ liệu bài test → bản sao để soạn (giữ nguyên các key lạ).
    // TEST CUỐI KHÓA gắn với các lớp (data.class_ids). Rỗng = bài cũ áp dụng cho mọi lớp cùng band.
    function classIdsOf(data) {
        return Array.isArray(data?.class_ids)
            ? [...new Set(data.class_ids.map((id) => String(id || '').trim()).filter((id) => UUID_RE.test(id)))]
            : [];
    }

    function classTitle(id) {
        if (!id) return '';
        const cls = state.classMap.get(id);
        return cls ? (cls.title || `Lớp ${String(id).slice(0, 8)}…`) : `Lớp đã xoá (${String(id).slice(0, 8)}…)`;
    }

    function normalizeTestData(raw, kind) {
        const data = isObj(raw) ? deepClone(raw) : {};
        data.__practice_type = TEST_TYPE;
        data.test_kind = kind;
        data.band = kind === 'final' ? String(data.band || '').toUpperCase() : null;
        if (kind === 'final') data.class_ids = classIdsOf(data);
        else delete data.class_ids;
        data.enabled = data.enabled !== false;
        data.access_password = String(data.access_password || '');
        data.opens_at = data.opens_at || null;
        data.closes_at = data.closes_at || null;
        data.note = String(data.note || '');
        const sections = isObj(data.sections) ? data.sections : {};
        ['listening', 'reading'].forEach((key) => {
            const s = isObj(sections[key]) ? sections[key] : {};
            sections[key] = {
                ...s,
                enabled: Boolean(s.enabled),
                set_id: s.set_id || null,
                minutes: Number(s.minutes) > 0 ? Number(s.minutes) : DEFAULT_MINUTES[key]
            };
        });
        const sp = isObj(sections.speaking) ? sections.speaking : {};
        sections.speaking = { ...sp, enabled: Boolean(sp.enabled), parts: normalizeParts(sp.parts) };
        const wr = isObj(sections.writing) ? sections.writing : {};
        sections.writing = {
            ...wr,
            enabled: Boolean(wr.enabled),
            lesson: String(wr.lesson || ''),
            minutes: Number(wr.minutes) > 0 ? Number(wr.minutes) : DEFAULT_MINUTES.writing
        };
        data.sections = sections;
        return data;
    }

    function newTestData(kind) {
        return normalizeTestData({
            __practice_type: TEST_TYPE,
            test_kind: kind,
            band: kind === 'final' ? suggestFinalBand() : null,
            enabled: true,
            access_password: randomPassword(),
            opens_at: null,
            closes_at: null,
            note: '',
            sections: {
                listening: { enabled: kind === 'final', set_id: null, minutes: DEFAULT_MINUTES.listening },
                reading: { enabled: kind === 'final', set_id: null, minutes: DEFAULT_MINUTES.reading },
                speaking: { enabled: true, parts: [1, 2, 3, 4].map(defaultPart) },
                writing: { enabled: true, lesson: '', minutes: DEFAULT_MINUTES.writing }
            }
        }, kind);
    }

    function testKind(test) {
        return test?.data?.test_kind === 'final' ? 'final' : 'onthi';
    }

    // Bài mới: mặc định band có nhiều lớp nhất (mỗi lớp giờ có bài riêng).
    function suggestFinalBand() {
        const count = (band) => state.classes.filter((c) => String(c.band || '').toUpperCase() === band).length;
        return count('B2') > count('B1') ? 'B2' : 'B1';
    }

    function nextOnthiTitle() {
        const onthi = state.tests.filter((t) => testKind(t) === 'onthi');
        let max = onthi.length;
        onthi.forEach((t) => {
            const m = String(t.title || '').match(/Đợt\s*(\d+)/i);
            if (m) max = Math.max(max, Number(m[1]));
        });
        return `TEST KHÓA ÔN — Đợt ${max + 1}`;
    }

    // Giống speakingTotals ở server/api/practice_sets/tests.js.
    function speakingTotals(parts) {
        let questions = 0;
        let seconds = 0;
        const perPart = [];
        (Array.isArray(parts) ? parts : []).forEach((p) => {
            const part = Number(p?.part) || 1;
            const qs = Array.isArray(p?.questions) ? p.questions.filter((q) => String(q?.prompt || q?.audio_url || '').trim()) : [];
            const prepDefault = Number.isFinite(Number(p?.prep_seconds)) && p?.prep_seconds !== null && p?.prep_seconds !== ''
                ? Number(p.prep_seconds) : DEFAULT_PREP_SECONDS[part];
            const answerDefault = Number(p?.answer_seconds) || DEFAULT_ANSWER_SECONDS[part];
            let partSeconds = 0;
            if (part === 4) {
                if (qs.length) partSeconds = prepDefault + answerDefault;
            } else {
                qs.forEach((q) => {
                    const prep = q?.prep_seconds !== null && q?.prep_seconds !== undefined && q?.prep_seconds !== '' && Number.isFinite(Number(q.prep_seconds))
                        ? Number(q.prep_seconds) : prepDefault;
                    partSeconds += prep + (Number(q?.answer_seconds) || answerDefault);
                });
            }
            questions += qs.length;
            seconds += partSeconds;
            perPart.push({ part, questions: qs.length, seconds: partSeconds });
        });
        return { questions, seconds, perPart };
    }

    function summarize(data) {
        const sections = data?.sections || {};
        const sp = sections.speaking || {};
        const totals = speakingTotals(sp.parts);
        return {
            listening: { enabled: Boolean(sections.listening?.enabled && sections.listening?.set_id), minutes: Number(sections.listening?.minutes) || 0 },
            reading: { enabled: Boolean(sections.reading?.enabled && sections.reading?.set_id), minutes: Number(sections.reading?.minutes) || 0 },
            speaking: { enabled: Boolean(sp.enabled && totals.questions), question_count: totals.questions, total_seconds: totals.seconds },
            writing: { enabled: Boolean(sections.writing?.enabled && sections.writing?.lesson), minutes: Number(sections.writing?.minutes) || 0, lesson: sections.writing?.lesson || '' }
        };
    }

    function testStatus(data, now = Date.now()) {
        const opens = toTime(data?.opens_at);
        const closes = toTime(data?.closes_at);
        if (opens !== null && now < opens) return 'upcoming';
        if (closes !== null && now > closes) return 'closed';
        return 'open';
    }

    function totalMinutes(data) {
        const s = summarize(data);
        let total = 0;
        if (data.test_kind === 'final') {
            if (data.sections.listening.enabled) total += Number(data.sections.listening.minutes) || 0;
            if (data.sections.reading.enabled) total += Number(data.sections.reading.minutes) || 0;
        }
        if (data.sections.speaking.enabled) total += Math.ceil(s.speaking.total_seconds / 60);
        if (data.sections.writing.enabled) total += Number(data.sections.writing.minutes) || 0;
        return Math.max(1, Math.round(total));
    }

    /* ═══════════════ Tabs & sidebar ═══════════════ */

    function switchTab(tabId) {
        if (!TAB_META[tabId]) return;
        state.activeTab = tabId;
        document.querySelectorAll('.tab-panel').forEach((el) => { el.style.display = el.id === tabId ? 'block' : 'none'; });
        document.querySelectorAll('.menu-item[data-tab]').forEach((el) => el.classList.toggle('active', el.dataset.tab === tabId));

        const meta = TAB_META[tabId];
        const title = document.getElementById('workspace-title');
        const desc = document.getElementById('workspace-description');
        const crumb = document.getElementById('workspace-breadcrumb');
        if (title) title.textContent = meta.title;
        if (desc) desc.textContent = meta.description;
        if (crumb) crumb.innerHTML = `<i class="bi bi-dot"></i><span>${esc(meta.breadcrumb)}</span>`;

        if (tabId === 'tab-editor' && state.editor && title) {
            title.textContent = state.editor.id ? 'Sửa bài test' : (state.editor.kind === 'final' ? 'Tạo TEST CUỐI KHÓA' : 'Tạo đợt TEST KHÓA ÔN');
        }
        if (tabId === 'tab-submissions') showSubmissionsTab();

        if (window.innerWidth <= 768) document.getElementById('sidebar')?.classList.remove('show');
        window.scrollTo({ top: 0 });
    }

    window.toggleSidebar = function () {
        document.getElementById('sidebar')?.classList.toggle('show');
    };

    document.addEventListener('click', (e) => {
        const sidebar = document.getElementById('sidebar');
        const toggle = document.getElementById('sidebarToggle');
        if (window.innerWidth <= 768 && sidebar && toggle && !sidebar.contains(e.target) && !toggle.contains(e.target)) {
            sidebar.classList.remove('show');
        }
    });

    /* ═══════════════ Danh sách bài test ═══════════════ */

    async function loadTests() {
        const finalBody = document.getElementById('final-tests-body');
        try {
            const data = await api('/api/practice_sets/test-admin');
            state.tests = Array.isArray(data.tests) ? data.tests : [];
            state.classes = Array.isArray(data.classes) ? data.classes : [];
            state.classMap = new Map(state.classes.map((c) => [c.id, c]));
            state.testsLoaded = true;
            renderTestLists();
            populateSubmissionTestSelect();
        } catch (error) {
            const html = `<tr><td colspan="8" class="text-center text-danger py-4"><i class="bi bi-exclamation-triangle me-1"></i>${esc(error.message)}</td></tr>`;
            if (finalBody) finalBody.innerHTML = html;
            const onthiBody = document.getElementById('onthi-tests-body');
            if (onthiBody) onthiBody.innerHTML = html;
        }
    }

    function statusBadges(data) {
        const status = testStatus(data);
        const map = {
            upcoming: '<span class="badge-soft badge-upcoming"><i class="bi bi-hourglass-split me-1"></i>Sắp mở</span>',
            open: '<span class="badge-soft badge-open"><i class="bi bi-unlock me-1"></i>Đang mở</span>',
            closed: '<span class="badge-soft badge-closed"><i class="bi bi-lock me-1"></i>Đã đóng</span>'
        };
        const off = data?.enabled === false ? '<span class="badge-soft badge-off"><i class="bi bi-eye-slash me-1"></i>Đang tắt</span>' : '';
        return `<div class="d-flex flex-column align-items-start gap-1">${map[status]}${off}</div>`;
    }

    function sectionBadges(data) {
        const s = summarize(data);
        const kind = data?.test_kind === 'final' ? 'final' : 'onthi';
        const keys = kind === 'final' ? SECTION_ORDER : ['speaking', 'writing'];
        return keys.map((key) => {
            const info = s[key];
            let detail = '';
            if (key === 'speaking') detail = info.question_count ? ` ${info.question_count} câu · ${Math.ceil(info.total_seconds / 60)}′` : '';
            else detail = info.minutes ? ` ${info.minutes}′` : '';
            return `<span class="badge-soft badge-section ${info.enabled ? '' : 'off'}" title="${info.enabled ? 'Đang bật' : 'Đang tắt / chưa chọn đề'}"><i class="bi ${SECTION_ICONS[key]} me-1"></i>${SECTION_LABELS[key]}${esc(detail)}</span>`;
        }).join(' ');
    }

    function passwordCell(test) {
        const pw = String(test.data?.access_password || '');
        if (!pw) return '<span class="badge-soft badge-closed">Chưa đặt</span>';
        return `<span class="password-pill">${esc(pw)}<button type="button" class="btn btn-link btn-sm p-0 px-1 btn-icon" data-action="copy-password" data-id="${esc(test.id)}" title="Copy mật khẩu"><i class="bi bi-clipboard"></i></button></span>`;
    }

    function submissionCountCell(testId) {
        if (!state.resultsLoaded) return '<span class="text-muted small">…</span>';
        const stats = resultStatsForTest(testId);
        if (!stats.total) return '<span class="text-muted small">0</span>';
        const pending = stats.pending ? ` <span class="badge-soft badge-pending" title="Speaking/Writing chờ chấm">${stats.pending} chờ chấm</span>` : '';
        return `<div><strong>${stats.total}</strong> bài · ${stats.students} HV</div>${pending}`;
    }

    function rowActions(test) {
        return `
            <td class="actions-cell">
                <button class="btn btn-outline-primary btn-xs" type="button" data-action="edit-test" data-id="${esc(test.id)}"><i class="bi bi-pencil"></i>Sửa</button>
                <button class="btn btn-outline-secondary btn-xs" type="button" data-action="view-subs" data-id="${esc(test.id)}"><i class="bi bi-inboxes"></i>Xem bài nộp</button>
                <button class="btn btn-outline-secondary btn-xs btn-icon" type="button" data-action="duplicate-test" data-id="${esc(test.id)}" title="Nhân bản (tạo bài mới giống hệt — VD cho lớp khác)"><i class="bi bi-copy"></i></button>
                <a class="btn btn-outline-secondary btn-xs btn-icon" href="bai_test.html?id=${encodeURIComponent(test.id)}" target="_blank" rel="noopener" title="Mở trang học viên"><i class="bi bi-box-arrow-up-right"></i></a>
                <button class="btn btn-outline-danger btn-xs btn-icon" type="button" data-action="delete-test" data-id="${esc(test.id)}" title="Xoá bài test"><i class="bi bi-trash"></i></button>
            </td>`;
    }

    function scheduleText(data) {
        const opens = data?.opens_at ? formatDateTime(data.opens_at) : 'Mở ngay';
        const closes = data?.closes_at ? formatDateTime(data.closes_at) : 'Không đóng';
        return `<div class="small nowrap" title="Mở"><i class="bi bi-play-circle text-success me-1"></i>${esc(opens)}</div><div class="small nowrap" title="Đóng"><i class="bi bi-stop-circle text-danger me-1"></i>${esc(closes)}</div>`;
    }

    function titleCell(test) {
        const note = String(test.data?.note || '').trim();
        const updated = test.updated_at ? `Cập nhật ${formatDateTime(test.updated_at)}` : '';
        return `<td class="title-cell"><div class="row-title">${esc(test.title || '(Không tên)')}</div><div class="row-sub">${esc(note ? (note.length > 70 ? `${note.slice(0, 70)}…` : note) : updated)}</div></td>`;
    }

    // Cột "Band / Lớp" của TEST CUỐI KHÓA.
    function bandClassCell(test) {
        const band = String(test.data?.band || '').toUpperCase();
        const bandHtml = band ? `<span class="badge-soft badge-${band.toLowerCase()}">${esc(band)}</span>` : '<span class="badge-soft badge-closed">Thiếu band</span>';
        const ids = classIdsOf(test.data);
        if (!ids.length) {
            return `${bandHtml}<div class="row-sub text-warning-emphasis mt-1"><i class="bi bi-exclamation-triangle me-1"></i>Chưa chọn lớp — đang áp dụng cho tất cả lớp ${esc(band || '')}</div>`;
        }
        const names = ids.map(classTitle);
        const shown = names.slice(0, 2).map((n) => `<div>${esc(n)}</div>`).join('');
        const more = names.length > 2 ? `<div class="text-muted">+${names.length - 2} lớp khác</div>` : '';
        return `${bandHtml} <span class="badge-soft badge-section">${ids.length} lớp</span><div class="row-sub class-names mt-1" title="${esc(names.join('\n'))}">${shown}${more}</div>`;
    }

    // Cảnh báo phía trên bảng TEST CUỐI KHÓA: bài chưa chọn lớp, lớp có nhiều bài cùng bật.
    function finalTestWarnings(finals) {
        // Bài đã đóng thì không cần nhắc.
        const enabled = finals.filter((t) => t.data?.enabled !== false && testStatus(t.data) !== 'closed');
        const notes = [];
        enabled.filter((t) => !classIdsOf(t.data).length).forEach((t) => {
            const band = String(t.data?.band || '').toUpperCase() || '?';
            notes.push(`Bài "${esc(t.title)}" chưa chọn lớp nên đang áp dụng cho <strong>tất cả lớp ${esc(band)}</strong>. Bấm "Sửa" → chọn lớp để chỉ lớp đó thấy bài.`);
        });
        const byClass = new Map();
        enabled.forEach((t) => classIdsOf(t.data).forEach((id) => {
            if (!byClass.has(id)) byClass.set(id, []);
            byClass.get(id).push(t);
        }));
        byClass.forEach((list, id) => {
            if (list.length > 1) notes.push(`Lớp "${esc(classTitle(id))}" đang có ${list.length} bài TEST CUỐI KHÓA bật (${list.map((t) => `"${esc(t.title)}"`).join(', ')}) — học viên chỉ thấy 1 bài (ưu tiên bài đang mở).`);
        });
        return notes;
    }

    function renderTestLists() {
        const finals = state.tests.filter((t) => testKind(t) === 'final')
            .sort((a, b) => String(a.data?.band || 'Z').localeCompare(String(b.data?.band || 'Z'))
                || (toTime(b.created_at) || 0) - (toTime(a.created_at) || 0));
        const onthis = state.tests.filter((t) => testKind(t) === 'onthi')
            .sort((a, b) => ((toTime(a.data?.opens_at) ?? -Infinity) - (toTime(b.data?.opens_at) ?? -Infinity))
                || String(a.title).localeCompare(String(b.title), 'vi', { numeric: true }));

        const finalBody = document.getElementById('final-tests-body');
        if (finalBody) {
            finalBody.innerHTML = finals.length ? finals.map((t) => {
                return `<tr data-test-row="${esc(t.id)}">
                    ${titleCell(t)}
                    <td class="band-class-cell">${bandClassCell(t)}</td>
                    <td>${scheduleText(t.data)}</td>
                    <td>${statusBadges(t.data)}</td>
                    <td class="nowrap">${passwordCell(t)}</td>
                    <td class="sections-cell">${sectionBadges(t.data)}</td>
                    <td>${submissionCountCell(t.id)}</td>
                    ${rowActions(t)}
                </tr>`;
            }).join('') : `<tr><td colspan="8"><div class="empty-state"><i class="bi bi-mortarboard d-block"></i><p class="mb-0">Chưa có TEST CUỐI KHÓA. Bấm "Tạo TEST CUỐI KHÓA" để tạo bài cho band B1/B2.</p></div></td></tr>`;
        }

        const onthiBody = document.getElementById('onthi-tests-body');
        if (onthiBody) {
            onthiBody.innerHTML = onthis.length ? onthis.map((t) => `<tr data-test-row="${esc(t.id)}">
                    ${titleCell(t)}
                    <td>${scheduleText(t.data)}</td>
                    <td>${statusBadges(t.data)}</td>
                    <td class="nowrap">${passwordCell(t)}</td>
                    <td class="sections-cell">${sectionBadges(t.data)}</td>
                    <td>${submissionCountCell(t.id)}</td>
                    ${rowActions(t)}
                </tr>`).join('') : `<tr><td colspan="7"><div class="empty-state"><i class="bi bi-calendar-event d-block"></i><p class="mb-0">Chưa có đợt TEST KHÓA ÔN nào.</p></div></td></tr>`;
        }

        const warnEl = document.getElementById('final-warning');
        if (warnEl) {
            const notes = finalTestWarnings(finals);
            warnEl.innerHTML = notes.length
                ? `<div class="alert alert-warning py-2 small mb-3"><i class="bi bi-exclamation-triangle me-1"></i>${notes.join('<br>')}</div>`
                : '';
        }

        const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
        setText('stat-final', finals.length);
        setText('stat-onthi', onthis.length);
        setText('stat-open', state.tests.filter((t) => t.data?.enabled !== false && testStatus(t.data) === 'open').length);
        setText('stat-pending', state.resultsLoaded ? resultsForKnownTests().filter((r) => gradeState(r) === 'pending').length : '…');
    }

    async function deleteTest(id) {
        const test = state.tests.find((t) => t.id === id);
        if (!test) return;
        const stats = state.resultsLoaded ? resultStatsForTest(id) : null;
        const extra = stats?.total ? `\n\nBài test đang có ${stats.total} bài nộp của ${stats.students} học viên (bài nộp vẫn được giữ lại trong hệ thống nhưng sẽ không xem được ở trang này nữa).` : '';
        if (!window.confirm(`Xoá bài test "${test.title}"?${extra}\n\nThao tác này không hoàn tác được.`)) return;
        try {
            await api(`/api/practice_sets/delete?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
            if (state.editor?.id === id) {
                state.editor = null;
                renderEditor();
            }
            await loadTests();
            alert('Đã xoá bài test.');
        } catch (error) {
            alert(`Không xoá được bài test: ${error.message}`);
        }
    }

    /* ═══════════════ Editor ═══════════════ */

    function loadEditorOptions(force = false) {
        if (state.optionsPromise && !force) return state.optionsPromise;
        const loadSets = async (type) => {
            try {
                const data = await api(`/api/practice_sets/list?type=${type}&fields=summary`);
                const sets = (Array.isArray(data.sets) ? data.sets : [])
                    .sort((a, b) => String(a.title).localeCompare(String(b.title), 'vi', { numeric: true }));
                state.keySets[type] = sets;
            } catch (error) {
                console.error(`Load ${type} error:`, error);
                state.keySets[type] = [];
                state.keySets[`${type}_error`] = error.message;
            }
        };
        const loadLessons = async () => {
            try {
                const data = await api('/api/lessons/list?part=writing');
                const seen = new Set();
                state.writingLessons = (Array.isArray(data.lessons) ? data.lessons : [])
                    .map((l) => ({ key: lessonKeyFromPath(l.file_path), title: l.title || '', topic: l.topic || '' }))
                    .filter((l) => l.key && !seen.has(l.key) && seen.add(l.key))
                    .sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
            } catch (error) {
                console.error('Load writing lessons error:', error);
                state.writingLessons = [];
                state.writingLessonsError = error.message;
            }
        };
        state.optionsPromise = Promise.all([loadSets('key_listening'), loadSets('key_reading'), loadLessons()]);
        return state.optionsPromise;
    }

    async function openEditor(test, kind, { duplicate = false } = {}) {
        if (state.editor?.dirty && !window.confirm('Bài test đang soạn có thay đổi chưa lưu. Bỏ các thay đổi đó?')) return;
        if (test && duplicate) {
            // Bản sao: giữ nguyên đề + thời gian, bỏ lớp, mật khẩu mới → chọn lớp khác rồi lưu.
            const k = testKind(test);
            const data = normalizeTestData(test.data, k);
            if (k === 'final') data.class_ids = [];
            data.access_password = randomPassword();
            state.editor = {
                id: null,
                kind: k,
                title: `${String(test.title || '').trim()} (bản sao)`,
                data,
                dirty: true,
                notice: `Đang tạo bản sao của "${String(test.title || '')}" — đề và thời gian giữ nguyên, mật khẩu mới.${k === 'final' ? ' Chọn lớp' : ' Đặt lịch'} rồi bấm "Tạo bài test".`
            };
        } else if (test) {
            const k = testKind(test);
            state.editor = { id: test.id, kind: k, title: String(test.title || ''), data: normalizeTestData(test.data, k), dirty: false };
        } else {
            state.editor = {
                id: null,
                kind,
                title: kind === 'final' ? 'TEST CUỐI KHÓA' : nextOnthiTitle(),
                data: newTestData(kind),
                dirty: false
            };
        }
        const root = document.getElementById('editor-root');
        if (root) root.innerHTML = '<div class="form-section text-center text-muted py-5"><span class="spinner-border spinner-border-sm me-2"></span>Đang tải danh sách bộ đề...</div>';
        switchTab('tab-editor');
        await loadEditorOptions();
        renderEditor();
    }

    function closeEditor() {
        if (state.editor?.dirty && !window.confirm('Huỷ các thay đổi chưa lưu?')) return;
        state.editor = null;
        renderEditor();
        switchTab('tab-list');
    }

    function mediaPreviewHtml(kind, value) {
        const url = safeUrl(value);
        if (!url) return '';
        if (kind === 'audio') return `<audio controls preload="none" src="${esc(url)}"></audio>`;
        return `<img src="${esc(url)}" alt="" style="max-width:160px;max-height:100px;border-radius:6px;margin-top:6px;">`;
    }

    function mediaFieldHtml(path, value, kind, placeholder) {
        const accept = kind === 'audio' ? `audio/*,${AUDIO_EXTENSIONS.join(',')}` : `image/*,${IMAGE_EXTENSIONS.join(',')}`;
        return `
            <div class="media-field">
                <div class="input-group input-group-sm">
                    <input type="text" class="form-control" data-path="${esc(path)}" data-media="${kind}" value="${esc(value)}" placeholder="${esc(placeholder || 'Dán URL hoặc bấm Upload')}">
                    <label class="btn btn-outline-secondary mb-0" title="Upload từ máy">
                        <i class="bi bi-upload"></i>Upload
                        <input type="file" class="d-none" accept="${esc(accept)}" data-upload="${kind}" data-target="${esc(path)}">
                    </label>
                    <button type="button" class="btn btn-outline-secondary btn-icon" data-action="clear-media" data-target="${esc(path)}" title="Bỏ file"><i class="bi bi-x-lg"></i></button>
                </div>
                <div class="media-status text-muted" data-status-for="${esc(path)}"></div>
                <div class="media-preview" data-preview-for="${esc(path)}">${mediaPreviewHtml(kind, value)}</div>
            </div>`;
    }

    function switchHtml(path, checked, label = 'Bật phần này') {
        const id = `sw-${path.replace(/[^a-z0-9]+/gi, '-')}`;
        return `<div class="form-check form-switch skill-switch mb-0">
                <input class="form-check-input" type="checkbox" role="switch" id="${id}" data-path="${esc(path)}" data-type="bool" data-rerender="1" ${checked ? 'checked' : ''}>
                <label class="form-check-label" for="${id}">${esc(label)}</label>
            </div>`;
    }

    // Lớp → các TEST CUỐI KHÓA khác (đang bật) đã gắn lớp đó, để báo "Đã có bài".
    function otherFinalTestsByClass(excludeId) {
        const map = new Map();
        state.tests.forEach((t) => {
            if (t.id === excludeId || testKind(t) !== 'final' || t.data?.enabled === false) return;
            classIdsOf(t.data).forEach((id) => {
                if (!map.has(id)) map.set(id, []);
                map.get(id).push(t.title || '(Không tên)');
            });
        });
        return map;
    }

    function classMatchesFilter(cls, filter) {
        const q = String(filter || '').trim().toLowerCase();
        return !q || String(cls.title || '').toLowerCase().includes(q);
    }

    // Ô chọn lớp cho TEST CUỐI KHÓA: lớp cùng band, lớp đã chọn lên đầu, lọc theo tên.
    function classPickerHtml(ed) {
        const d = ed.data;
        const band = String(d.band || '').toUpperCase();
        const selected = new Set(classIdsOf(d));
        const filter = ed.classFilter || '';
        const head = `<div class="field-label">Lớp áp dụng <span class="text-danger">*</span>
                <span class="class-picker-count" id="class-picker-count">${selected.size ? `— đã chọn ${selected.size} lớp` : ''}</span></div>`;
        if (!band) {
            return `<div class="col-12">${head}<div class="class-picker-empty">Chọn band trước để hiện danh sách lớp.</div></div>`;
        }
        const used = otherFinalTestsByClass(ed.id);
        const inBand = state.classes.filter((c) => String(c.band || '').toUpperCase() === band);
        // Lớp đã chọn nhưng không còn trong danh sách (đã xoá / đổi band) vẫn hiện để bỏ chọn.
        const missing = [...selected].filter((id) => !inBand.some((c) => c.id === id))
            .map((id) => ({ id, title: classTitle(id), band: state.classMap.get(id)?.band || '', missing: true }));
        const list = [...missing, ...inBand.filter((c) => selected.has(c.id)), ...inBand.filter((c) => !selected.has(c.id))];
        const rows = list.map((c) => {
            const checked = selected.has(c.id);
            const usedBy = used.get(c.id);
            const usedHtml = usedBy ? `<span class="class-used" title="${esc(usedBy.join('\n'))}"><i class="bi bi-exclamation-circle me-1"></i>Đã có: ${esc(usedBy[0])}${usedBy.length > 1 ? ` +${usedBy.length - 1}` : ''}</span>` : '';
            const missingHtml = c.missing ? `<span class="class-used">${c.band && c.band !== band ? `band ${esc(c.band)}` : 'không còn trong danh sách lớp'}</span>` : '';
            const hidden = classMatchesFilter(c, filter) ? '' : ' style="display:none;"';
            return `<label class="class-option${checked ? ' is-checked' : ''}" data-class-row data-title="${esc(String(c.title || '').toLowerCase())}"${hidden}>
                    <input type="checkbox" class="form-check-input mt-0" data-class-id="${esc(c.id)}" ${checked ? 'checked' : ''}>
                    <span class="class-option-title">${esc(c.title || c.id)}</span>${usedHtml}${missingHtml}
                </label>`;
        }).join('');
        const legacy = ed.id && !selected.size
            ? `<div class="alert alert-warning py-2 small mb-2"><i class="bi bi-exclamation-triangle me-1"></i>Bài này chưa chọn lớp nên đang áp dụng cho <strong>tất cả lớp ${esc(band)}</strong>. Chọn lớp rồi lưu để chỉ các lớp đó thấy bài.</div>`
            : '';
        return `
            <div class="col-12">
                ${head}
                ${legacy}
                <div class="class-picker">
                    <div class="class-picker-toolbar">
                        <input type="search" class="form-control form-control-sm" data-class-filter value="${esc(filter)}" placeholder="Tìm lớp: giờ học, ngày khai giảng, tên giáo viên..." style="max-width: 340px;">
                        <button type="button" class="btn btn-outline-secondary btn-xs" data-action="classes-select-visible"><i class="bi bi-check2-all"></i>Chọn các lớp đang hiện</button>
                        <button type="button" class="btn btn-outline-secondary btn-xs" data-action="classes-clear"><i class="bi bi-x-lg"></i>Bỏ chọn tất cả</button>
                    </div>
                    <div class="class-picker-list" id="class-picker-list">
                        ${rows || `<div class="class-picker-empty">Chưa có lớp band ${esc(band)} nào. Tạo lớp ở trang Quản lý Lớp học trước.</div>`}
                    </div>
                </div>
                <div class="field-help">Chỉ học viên của các lớp đã chọn mới thấy bài (thẻ "TEST CUỐI KHÓA" ở trang Lớp học). Mỗi lớp nên chỉ có 1 bài đang bật.</div>
            </div>`;
    }

    function updateClassPickerCount() {
        const el = document.getElementById('class-picker-count');
        const n = classIdsOf(state.editor?.data).length;
        if (el) el.textContent = n ? `— đã chọn ${n} lớp` : '';
    }

    function setClassSelected(id, checked) {
        const ed = state.editor;
        if (!ed) return;
        const set = new Set(classIdsOf(ed.data));
        if (checked) set.add(id);
        else set.delete(id);
        ed.data.class_ids = [...set];
        const input = document.querySelector(`#class-picker-list [data-class-id="${cssEscape(id)}"]`);
        if (input) {
            input.checked = checked;
            input.closest('.class-option')?.classList.toggle('is-checked', checked);
        }
        markDirty();
    }

    function generalSectionHtml(ed) {
        const d = ed.data;
        const isFinal = ed.kind === 'final';
        const kindBadge = isFinal
            ? '<span class="editor-kind-badge"><i class="bi bi-mortarboard"></i>TEST CUỐI KHÓA · Lớp học</span>'
            : '<span class="editor-kind-badge onthi"><i class="bi bi-calendar-event"></i>TEST KHÓA ÔN · Ôn thi</span>';
        const studentLink = ed.id
            ? `<a class="btn btn-outline-secondary btn-xs" href="bai_test.html?id=${encodeURIComponent(ed.id)}" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i>Trang học viên</a>`
            : '';
        const scheduleRequired = isFinal ? '' : ' <span class="text-danger">*</span>';
        const notice = ed.notice ? `<div class="alert alert-info py-2 small mb-3"><i class="bi bi-copy me-1"></i>${esc(ed.notice)}</div>` : '';
        return `
            <div class="form-section">
                <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
                    <h3 class="mb-0"><i class="bi bi-info-circle text-purple"></i> Thông tin chung</h3>
                    <div class="d-flex gap-2 align-items-center flex-wrap">${kindBadge}${studentLink}</div>
                </div>
                ${notice}
                <div class="row g-3">
                    <div class="col-md-${isFinal ? 8 : 12}">
                        <div class="field-label">Tiêu đề (hiện cho học viên) <span class="text-danger">*</span></div>
                        <input type="text" class="form-control" data-path="__title" value="${esc(ed.title)}" maxlength="200">
                    </div>
                    ${isFinal ? `
                    <div class="col-md-4">
                        <div class="field-label">Band <span class="text-danger">*</span></div>
                        <select class="form-select" data-path="band" data-rerender="1">
                            <option value="" ${!d.band ? 'selected' : ''}>-- Chọn band --</option>
                            <option value="B1" ${d.band === 'B1' ? 'selected' : ''}>B1</option>
                            <option value="B2" ${d.band === 'B2' ? 'selected' : ''}>B2</option>
                        </select>
                        <div class="field-help">Chọn band để hiện danh sách lớp của band đó.</div>
                    </div>
                    ${classPickerHtml(ed)}` : ''}
                    <div class="col-md-4">
                        <div class="field-label">Mật khẩu vào bài <span class="text-danger">*</span></div>
                        <div class="input-group">
                            <input type="text" class="form-control" id="editor-password" data-path="access_password" value="${esc(d.access_password)}" autocomplete="off" spellcheck="false" maxlength="64" style="font-family: monospace;">
                            <button type="button" class="btn btn-outline-secondary" data-action="gen-password" title="Tạo mật khẩu ngẫu nhiên 6 ký tự"><i class="bi bi-shuffle"></i>Tạo ngẫu nhiên</button>
                            <button type="button" class="btn btn-outline-secondary btn-icon" data-action="copy-editor-password" title="Copy"><i class="bi bi-clipboard"></i></button>
                        </div>
                        <div class="field-help">Giáo viên đọc mật khẩu cho học viên khi bắt đầu test.</div>
                    </div>
                    <div class="col-md-4">
                        <div class="field-label">Mở lúc${scheduleRequired}</div>
                        <input type="datetime-local" class="form-control" data-path="opens_at" data-type="datetime" value="${esc(isoToLocalInput(d.opens_at))}">
                        <div class="field-help">${isFinal ? 'Để trống = mở ngay.' : 'Lịch cố định do admin cài đặt.'}</div>
                    </div>
                    <div class="col-md-4">
                        <div class="field-label">Đóng lúc${scheduleRequired}</div>
                        <input type="datetime-local" class="form-control" data-path="closes_at" data-type="datetime" value="${esc(isoToLocalInput(d.closes_at))}">
                        <div class="field-help">${isFinal ? 'Để trống = không đóng.' : 'Quá giờ đóng 30 phút, hệ thống từ chối bài nộp.'}</div>
                    </div>
                    <div class="col-md-8">
                        <div class="field-label">Ghi chú cho học viên</div>
                        <textarea class="form-control" rows="2" data-path="note" placeholder="VD: Làm bài trong phòng lab, đeo tai nghe, không mở tab khác.">${esc(d.note)}</textarea>
                    </div>
                    <div class="col-md-4 d-flex align-items-center">
                        ${switchHtml('enabled', d.enabled, 'Bật cho học viên (hiện trong danh sách)')}
                    </div>
                </div>
            </div>`;
    }

    function keySetSectionHtml(skill) {
        const ed = state.editor;
        const sec = ed.data.sections[skill];
        const type = skill === 'listening' ? 'key_listening' : 'key_reading';
        const sets = state.keySets[type] || [];
        const current = sec.set_id || '';
        let options = `<option value="">-- Chọn bộ KEY ${SECTION_LABELS[skill].toUpperCase()} --</option>`;
        options += sets.map((s) => `<option value="${esc(s.id)}" ${s.id === current ? 'selected' : ''}>${esc(s.title || s.id)}</option>`).join('');
        let missing = '';
        if (current && !sets.some((s) => s.id === current)) {
            options += `<option value="${esc(current)}" selected>(Không tìm thấy bộ ${esc(current.slice(0, 8))}…)</option>`;
            missing = '<div class="field-help text-danger">Bộ đề đã chọn không còn trong danh sách — hãy chọn lại.</div>';
        }
        const loadErr = state.keySets[`${type}_error`] ? `<div class="field-help text-danger">Không tải được danh sách bộ đề: ${esc(state.keySets[`${type}_error`])}</div>` : '';
        const page = skill === 'listening' ? 'listening_bode_set.html' : 'reading_bode_set.html';
        const preview = current ? `<a class="btn btn-outline-secondary btn-xs mt-2" href="${page}?set=${encodeURIComponent(current)}" target="_blank" rel="noopener"><i class="bi bi-eye"></i>Xem thử bộ đề</a>` : '';
        return `
            <div class="form-section" data-skill="${skill}">
                <div class="skill-header">
                    <h3><i class="bi ${SECTION_ICONS[skill]} text-purple"></i> ${SECTION_LABELS[skill]}</h3>
                    ${switchHtml(`sections.${skill}.enabled`, sec.enabled)}
                </div>
                <div class="skill-body ${sec.enabled ? '' : 'is-off'}">
                    <div class="row g-3">
                        <div class="col-md-8">
                            <div class="field-label">Bộ KEY ${SECTION_LABELS[skill]} <span class="text-danger">*</span></div>
                            <select class="form-select" data-path="sections.${skill}.set_id" data-type="strOrNull" data-rerender="1">${options}</select>
                            ${missing}${loadErr}
                            <div class="field-help">Bộ đề tạo ở Admin Workspace → ${skill === 'listening' ? 'Listening sets (KEY LISTENING)' : 'Reading sets (KEY READING)'}.</div>
                            ${preview}
                        </div>
                        <div class="col-md-4">
                            <div class="field-label">Thời gian (phút) <span class="text-danger">*</span></div>
                            <input type="number" class="form-control" min="1" max="300" data-path="sections.${skill}.minutes" data-type="intOrNull" value="${esc(sec.minutes ?? '')}">
                            <div class="field-help">Mặc định ${DEFAULT_MINUTES[skill]} phút. Hết giờ bài tự nộp.</div>
                        </div>
                    </div>
                </div>
            </div>`;
    }

    function imagesBlockHtml(part, i) {
        const n = Number(part.part);
        const rec = RECOMMENDED_IMAGES[n];
        const imgs = Array.isArray(part.images) ? part.images : [];
        const thumbs = imgs.map((url, j) => `
            <div class="image-thumb">
                <a href="${esc(safeUrl(url))}" target="_blank" rel="noopener" title="${esc(url)}"><img src="${esc(safeUrl(url))}" alt="Ảnh ${j + 1}" loading="lazy" onerror="this.style.opacity=0.2"></a>
                <span class="thumb-index">${j + 1}</span>
                <button type="button" class="thumb-remove" data-action="remove-image" data-part="${i}" data-img="${j}" title="Xoá ảnh">&times;</button>
            </div>`).join('');
        const recText = rec === 0 ? 'Part 1 thường không có ảnh.' : `Khuyến nghị ${rec} ảnh${n === 4 ? ' (hiện cùng 3 câu hỏi)' : ' (hiện ở mọi câu của part)'}.`;
        const mismatch = rec !== imgs.length && !(rec === 0 && !imgs.length)
            ? ` <span class="text-warning-emphasis"><i class="bi bi-exclamation-circle"></i> Hiện có ${imgs.length} ảnh.</span>` : '';
        return `
            <div class="field-label mt-3">Ảnh</div>
            <div class="field-help mb-2">${recText}${mismatch}</div>
            ${imgs.length ? `<div class="image-grid">${thumbs}</div>` : ''}
            <div class="input-group input-group-sm" style="max-width: 640px;">
                <input type="text" class="form-control" placeholder="Dán URL ảnh rồi bấm Thêm" data-image-url-for="${i}">
                <button type="button" class="btn btn-outline-secondary" data-action="add-image-url" data-part="${i}"><i class="bi bi-plus-lg"></i>Thêm</button>
                <label class="btn btn-outline-secondary mb-0" title="Upload ảnh từ máy">
                    <i class="bi bi-upload"></i>Upload
                    <input type="file" class="d-none" accept="image/*,${IMAGE_EXTENSIONS.join(',')}" multiple data-upload="image" data-part="${i}">
                </label>
            </div>
            <div class="media-status text-muted" data-status-for="images-${i}"></div>`;
    }

    function questionHtml(part, i, q, k) {
        const base = `sections.speaking.parts.${i}.questions.${k}`;
        const isP4 = Number(part.part) === 4;
        const overrides = isP4 ? '' : `
            <div class="col-6 col-lg-2">
                <div class="field-label">Chờ (giây)</div>
                <input type="number" min="0" max="600" class="form-control form-control-sm" data-path="${base}.prep_seconds" data-type="intOrNull" value="${esc(q.prep_seconds ?? '')}" data-ph-part="${i}" data-ph-kind="prep" placeholder="${esc(part.prep_seconds ?? '')} (theo part)">
            </div>
            <div class="col-6 col-lg-3">
                <div class="field-label">Ghi âm (giây)</div>
                <input type="number" min="5" max="600" class="form-control form-control-sm" data-path="${base}.answer_seconds" data-type="intOrNull" value="${esc(q.answer_seconds ?? '')}" data-ph-part="${i}" data-ph-kind="answer" placeholder="${esc(part.answer_seconds ?? '')} (theo part)">
            </div>`;
        return `
            <div class="question-row">
                <div class="d-flex justify-content-between align-items-center mb-1">
                    <span class="q-index">Câu ${k + 1}</span>
                    <button type="button" class="btn btn-outline-danger btn-xs btn-icon" data-action="remove-question" data-part="${i}" data-q="${k}" title="Xoá câu này"><i class="bi bi-trash"></i></button>
                </div>
                <textarea class="form-control form-control-sm mb-2" rows="2" data-path="${base}.prompt" placeholder="Nội dung câu hỏi (tiếng Anh)">${esc(q.prompt)}</textarea>
                <div class="row g-2">
                    <div class="col-lg-${isP4 ? 12 : 7}">
                        <div class="field-label">Audio câu hỏi (tuỳ chọn)</div>
                        ${mediaFieldHtml(`${base}.audio_url`, q.audio_url, 'audio', 'URL audio câu hỏi')}
                    </div>
                    ${overrides}
                </div>
            </div>`;
    }

    function partCardHtml(part, i) {
        const n = Number(part.part);
        const p = `sections.speaking.parts.${i}`;
        const isP4 = n === 4;
        const questions = (part.questions || []).map((q, k) => questionHtml(part, i, q, k)).join('');
        return `
            <div class="part-card" data-part-index="${i}">
                <div class="part-card-header">
                    <div class="d-flex align-items-center gap-2 flex-grow-1" style="min-width: 220px;">
                        <span class="part-number">P${n}</span>
                        <input type="text" class="form-control form-control-sm" style="max-width: 240px;" data-path="${p}.title" value="${esc(part.title)}" placeholder="Part ${n}">
                    </div>
                    <span class="part-time-chip" data-part-time="${i}"></span>
                </div>
                ${isP4 ? '<div class="alert alert-light border py-2 small mb-3"><i class="bi bi-info-circle me-1"></i>Part 4 là <strong>một màn</strong>: hiện cả 3 câu (mỗi câu một dòng) cùng ảnh → chuẩn bị (không ghi âm) → ghi âm một lần cho cả part.</div>' : ''}
                <div class="row g-3">
                    <div class="col-lg-6">
                        <div class="field-label">Hướng dẫn đầu part</div>
                        <textarea class="form-control form-control-sm" rows="3" data-path="${p}.intro_text" placeholder="Có thể để trống">${esc(part.intro_text)}</textarea>
                    </div>
                    <div class="col-lg-6">
                        <div class="field-label">Audio hướng dẫn (tuỳ chọn)</div>
                        ${mediaFieldHtml(`${p}.intro_audio_url`, part.intro_audio_url, 'audio', 'URL audio hướng dẫn')}
                    </div>
                </div>
                ${imagesBlockHtml(part, i)}
                <div class="row g-3 mt-1">
                    <div class="col-6 col-md-3">
                        <div class="field-label">${isP4 ? 'Chuẩn bị (giây, không ghi âm)' : 'Chờ trước khi ghi (giây)'}</div>
                        <input type="number" min="0" max="600" class="form-control form-control-sm" data-path="${p}.prep_seconds" data-type="intOrNull" value="${esc(part.prep_seconds ?? '')}">
                        <div class="field-help">Mặc định ${DEFAULT_PREP_SECONDS[n]}.</div>
                    </div>
                    <div class="col-6 col-md-3">
                        <div class="field-label">${isP4 ? 'Thời gian nói (giây, 1 file)' : 'Thời gian ghi âm (giây)'}</div>
                        <input type="number" min="5" max="900" class="form-control form-control-sm" data-path="${p}.answer_seconds" data-type="intOrNull" value="${esc(part.answer_seconds ?? '')}">
                        <div class="field-help">Mặc định ${DEFAULT_ANSWER_SECONDS[n]}.</div>
                    </div>
                    <div class="col-md-6 d-flex align-items-end">
                        <div class="field-help">${isP4 ? 'Câu hỏi Part 4 dùng chung thời gian của part.' : 'Để trống "Chờ"/"Ghi âm" ở từng câu = dùng thời gian của part.'}</div>
                    </div>
                </div>
                <div class="field-label mt-3">Câu hỏi</div>
                ${questions || '<div class="text-muted small mb-2">Part này chưa có câu hỏi (sẽ bị bỏ qua khi làm bài).</div>'}
                <button type="button" class="btn btn-outline-purple btn-xs" data-action="add-question" data-part="${i}"><i class="bi bi-plus-lg"></i>Thêm câu hỏi</button>
            </div>`;
    }

    function speakingSectionHtml() {
        const sec = state.editor.data.sections.speaking;
        return `
            <div class="form-section" data-skill="speaking">
                <div class="skill-header">
                    <h3><i class="bi bi-mic text-purple"></i> Speaking</h3>
                    ${switchHtml('sections.speaking.enabled', sec.enabled)}
                </div>
                <div class="skill-body ${sec.enabled ? '' : 'is-off'}">
                    <div class="time-summary mb-3" id="speaking-time-summary"></div>
                    <div class="field-help mb-3">Học viên làm liên tục, tự chuyển câu, không quay lại. Part 1–3: mỗi câu một màn (audio câu hỏi → chờ → ghi âm). Có màn "Kiểm tra micro" trước Part 1.</div>
                    <div id="speaking-parts">
                        ${sec.parts.map((part, i) => partCardHtml(part, i)).join('')}
                    </div>
                </div>
            </div>`;
    }

    function writingSectionHtml() {
        const sec = state.editor.data.sections.writing;
        const lessons = state.writingLessons || [];
        const current = sec.lesson || '';
        let options = '<option value="">-- Chọn bài writing --</option>';
        options += lessons.map((l) => `<option value="${esc(l.key)}" ${l.key === current ? 'selected' : ''}>${esc(l.key)} — ${esc(l.title)}${l.topic ? ` · ${esc(l.topic)}` : ''}</option>`).join('');
        if (current && !lessons.some((l) => l.key === current)) {
            options += `<option value="${esc(current)}" selected>${esc(current)} (nhập tay)</option>`;
        }
        const loadErr = state.writingLessonsError ? `<div class="field-help text-danger">Không tải được danh sách bài writing: ${esc(state.writingLessonsError)}</div>` : '';
        return `
            <div class="form-section" data-skill="writing">
                <div class="skill-header">
                    <h3><i class="bi bi-pencil text-purple"></i> Writing</h3>
                    ${switchHtml('sections.writing.enabled', sec.enabled)}
                </div>
                <div class="skill-body ${sec.enabled ? '' : 'is-off'}">
                    <div class="row g-3">
                        <div class="col-md-5">
                            <div class="field-label">Chọn bài writing <span class="text-danger">*</span></div>
                            <select class="form-select" id="writing-lesson-select" data-action-change="pick-lesson">${options}</select>
                            ${loadErr}
                        </div>
                        <div class="col-md-3">
                            <div class="field-label">Hoặc nhập mã bài</div>
                            <input type="text" class="form-control" id="writing-lesson-input" data-path="sections.writing.lesson" value="${esc(current)}" placeholder="writingkey001" spellcheck="false">
                        </div>
                        <div class="col-md-2">
                            <div class="field-label">Thời gian (phút) <span class="text-danger">*</span></div>
                            <input type="number" class="form-control" min="1" max="300" data-path="sections.writing.minutes" data-type="intOrNull" value="${esc(sec.minutes ?? '')}">
                        </div>
                        <div class="col-md-2 d-flex align-items-end">
                            <a class="btn btn-outline-secondary btn-xs ${current ? '' : 'disabled'}" id="writing-preview-link" href="${current ? `writing_question.html?lesson=${encodeURIComponent(current)}` : '#'}" target="_blank" rel="noopener"><i class="bi bi-eye"></i>Xem thử</a>
                        </div>
                    </div>
                    <div class="field-help mt-2">Bài writing lấy từ Lessons library (part writing). Học viên làm ở trang writing_question.html theo thời gian đặt ở đây; bài nộp do giáo viên chấm (không chạy AI).</div>
                </div>
            </div>`;
    }

    function saveBarHtml() {
        const ed = state.editor;
        return `
            <div id="editor-errors"></div>
            <div class="editor-savebar">
                <div class="small">
                    <div><strong>Tổng thời gian:</strong> <span id="editor-total-minutes">–</span> phút <span class="text-muted">(lưu vào duration_minutes)</span></div>
                    <div class="text-muted" id="editor-dirty-label">${ed.id ? 'Đang sửa bài đã có' : 'Bài mới — chưa lưu'}</div>
                </div>
                <div class="d-flex gap-2">
                    <button type="button" class="btn btn-outline-secondary" data-action="cancel-edit"><i class="bi bi-x-lg"></i>Đóng</button>
                    <button type="button" class="btn btn-purple" data-action="save-test" id="editor-save-btn"><i class="bi bi-save"></i>${ed.id ? 'Lưu thay đổi' : 'Tạo bài test'}</button>
                </div>
            </div>`;
    }

    function emptyEditorHtml() {
        return `
            <div class="form-section">
                <div class="empty-state">
                    <i class="bi bi-pencil-square d-block"></i>
                    <p class="mb-3">Chưa mở bài test nào. Chọn "Sửa" ở danh sách hoặc tạo bài mới.</p>
                    <div class="d-flex gap-2 justify-content-center flex-wrap">
                        <button class="btn btn-purple btn-sm" type="button" data-action="create-final"><i class="bi bi-plus-circle"></i>Tạo TEST CUỐI KHÓA</button>
                        <button class="btn btn-outline-purple btn-sm" type="button" data-action="create-onthi"><i class="bi bi-calendar-plus"></i>Tạo đợt TEST KHÓA ÔN</button>
                    </div>
                </div>
            </div>`;
    }

    function renderEditor() {
        const root = document.getElementById('editor-root');
        if (!root) return;
        const ed = state.editor;
        if (!ed) {
            root.innerHTML = emptyEditorHtml();
            return;
        }
        const parts = [generalSectionHtml(ed)];
        if (ed.kind === 'final') {
            parts.push(keySetSectionHtml('listening'));
            parts.push(keySetSectionHtml('reading'));
        }
        parts.push(speakingSectionHtml());
        parts.push(writingSectionHtml());
        parts.push(saveBarHtml());
        root.innerHTML = parts.join('');
        updateComputed();
    }

    function rerenderPart(i) {
        const card = document.querySelector(`#speaking-parts .part-card[data-part-index="${i}"]`);
        const part = state.editor?.data.sections.speaking.parts[i];
        if (!card || !part) return;
        card.outerHTML = partCardHtml(part, i);
        updateComputed();
    }

    function updateComputed() {
        const ed = state.editor;
        if (!ed) return;
        const sp = ed.data.sections.speaking;
        const totals = speakingTotals(sp.parts);
        totals.perPart.forEach((info, i) => {
            const chip = document.querySelector(`[data-part-time="${i}"]`);
            if (chip) chip.innerHTML = `<i class="bi bi-stopwatch me-1"></i>${info.questions} câu · ${esc(formatSeconds(info.seconds))}`;
        });
        const summary = document.getElementById('speaking-time-summary');
        if (summary) {
            const diff = Math.abs(totals.seconds - SPEAKING_TARGET_SECONDS);
            const cls = diff <= 3 * 60 ? 'ok' : 'warn';
            summary.innerHTML = `
                <span class="chip ${cls}"><i class="bi bi-clock me-1"></i>Tổng Speaking ≈ ${esc(formatSeconds(totals.seconds))}</span>
                <span class="chip">${totals.questions} câu hỏi</span>
                <span class="chip">Mục tiêu ~15 phút (chưa tính thời lượng audio)</span>`;
        }
        // Placeholder thời gian từng câu = giá trị của part.
        document.querySelectorAll('[data-ph-part]').forEach((input) => {
            const part = sp.parts[Number(input.dataset.phPart)];
            if (!part) return;
            input.placeholder = `${input.dataset.phKind === 'prep' ? part.prep_seconds ?? '' : part.answer_seconds ?? ''} (theo part)`;
        });
        const totalEl = document.getElementById('editor-total-minutes');
        if (totalEl) totalEl.textContent = String(totalMinutes(ed.data));
        const dirtyEl = document.getElementById('editor-dirty-label');
        if (dirtyEl) {
            dirtyEl.textContent = ed.dirty ? 'Có thay đổi chưa lưu' : (ed.id ? 'Đang sửa bài đã có — chưa có thay đổi' : 'Bài mới — chưa lưu');
            dirtyEl.classList.toggle('text-warning-emphasis', ed.dirty);
        }
    }

    function markDirty() {
        if (!state.editor) return;
        state.editor.dirty = true;
    }

    function readInputValue(el) {
        const type = el.dataset.type || 'str';
        if (type === 'bool') return Boolean(el.checked);
        if (type === 'intOrNull') {
            if (el.value === '') return null;
            const n = Number(el.value);
            return Number.isFinite(n) ? Math.round(n) : null;
        }
        if (type === 'datetime') return localInputToIso(el.value);
        if (type === 'strOrNull') return el.value ? el.value : null;
        return el.value;
    }

    function refreshMediaPreview(path, kind) {
        const preview = document.querySelector(`[data-preview-for="${cssEscape(path)}"]`);
        if (preview) preview.innerHTML = mediaPreviewHtml(kind, getPath(state.editor.data, path));
    }

    function setMediaStatus(key, type, text) {
        const el = document.querySelector(`[data-status-for="${cssEscape(key)}"]`);
        if (!el) return;
        el.className = `media-status ${type === 'error' ? 'text-danger' : type === 'success' ? 'text-success' : 'text-muted'}`;
        el.innerHTML = type === 'loading' ? `<span class="spinner-border spinner-border-sm me-1"></span>${esc(text)}` : esc(text);
    }

    function onEditorInput(e) {
        const el = e.target;
        if (!state.editor || !el?.dataset) return;

        if (el.dataset.classId !== undefined) {
            if (e.type !== 'change') return;
            setClassSelected(el.dataset.classId, el.checked);
            updateClassPickerCount();
            updateComputed();
            return;
        }
        if (el.dataset.classFilter !== undefined) {
            state.editor.classFilter = el.value;
            document.querySelectorAll('#class-picker-list [data-class-row]').forEach((row) => {
                row.style.display = classMatchesFilter({ title: row.dataset.title }, el.value) ? '' : 'none';
            });
            return;
        }
        if (el.dataset.path === 'band' && e.type === 'change') {
            // Đổi band → bỏ các lớp không thuộc band mới.
            const band = String(el.value || '').toUpperCase();
            state.editor.data.class_ids = classIdsOf(state.editor.data)
                .filter((id) => String(state.classMap.get(id)?.band || '').toUpperCase() === band);
        }

        if (el.dataset.actionChange === 'pick-lesson') {
            if (e.type !== 'change') return;
            state.editor.data.sections.writing.lesson = el.value;
            const input = document.getElementById('writing-lesson-input');
            if (input) input.value = el.value;
            markDirty();
            updateWritingPreview();
            updateComputed();
            return;
        }

        const path = el.dataset.path;
        if (!path) return;
        const value = readInputValue(el);
        if (path === '__title') state.editor.title = value;
        else setPath(state.editor.data, path, value);
        markDirty();

        if (el.dataset.media) refreshMediaPreview(path, el.dataset.media);
        if (path === 'sections.writing.lesson') {
            const select = document.getElementById('writing-lesson-select');
            const key = String(value || '').trim();
            if (select) {
                const has = Array.from(select.options).some((o) => o.value === key);
                select.value = has ? key : '';
            }
            updateWritingPreview();
        }
        if (el.dataset.rerender && e.type === 'change') {
            renderEditor();
            return;
        }
        updateComputed();
    }

    function updateWritingPreview() {
        const link = document.getElementById('writing-preview-link');
        const key = String(state.editor?.data.sections.writing.lesson || '').trim();
        if (!link) return;
        link.classList.toggle('disabled', !key);
        link.href = key ? `writing_question.html?lesson=${encodeURIComponent(key)}` : '#';
    }

    /* ═══════════════ Upload media ═══════════════ */

    function fileExt(name) {
        const m = String(name || '').toLowerCase().match(/(\.[a-z0-9]+)$/);
        return m ? m[1] : '';
    }

    function sanitizeFileName(name) {
        return String(name || 'file')
            .toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd')
            .replace(/[^\w.\-]+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_+|_+$/g, '') || 'file';
    }

    function isAcceptedFile(file, kind) {
        const ext = fileExt(file.name);
        const type = String(file.type || '').toLowerCase();
        if (kind === 'audio') return AUDIO_EXTENSIONS.includes(ext) || type.startsWith('audio/');
        return IMAGE_EXTENSIONS.includes(ext) || type.startsWith('image/');
    }

    function readFileAsBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const base64 = String(reader.result || '').split(',')[1];
                if (base64) resolve(base64);
                else reject(new Error('Không đọc được nội dung file.'));
            };
            reader.onerror = () => reject(new Error('Không đọc được file từ máy.'));
            reader.readAsDataURL(blob);
        });
    }

    async function uploadViaJson(file, filePath) {
        const content = await readFileAsBase64(file);
        const result = await api('/api/upload-audio', {
            method: 'POST',
            body: { filePath, content, message: `Upload aptis_test media: ${filePath}` }
        });
        if (!result.rawUrl) throw new Error('Server không trả về URL file.');
        return result.rawUrl;
    }

    async function uploadViaChunks(file, filePath) {
        const uploadId = `aptis-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const chunkCount = Math.ceil(file.size / CHUNK_UPLOAD_BYTES);
        for (let index = 0; index < chunkCount; index += 1) {
            const chunk = file.slice(index * CHUNK_UPLOAD_BYTES, Math.min(file.size, (index + 1) * CHUNK_UPLOAD_BYTES));
            const content = await readFileAsBase64(chunk);
            await api('/api/upload-audio', {
                method: 'POST',
                body: { action: 'upload-r2-chunk', uploadId, filePath, chunkIndex: index, chunkCount, content, contentType: file.type || '', sizeBytes: file.size }
            });
        }
        const result = await api('/api/upload-audio', {
            method: 'POST',
            body: { action: 'complete-r2-chunk-upload', uploadId, filePath, chunkCount, contentType: file.type || '', sizeBytes: file.size }
        });
        if (!result.rawUrl) throw new Error('Server không trả về URL file.');
        return result.rawUrl;
    }

    // Cùng endpoint với "Nội dung buổi học" (admin_lop_hoc.js → uploadSessionMediaFile).
    async function uploadMediaFile(file, kind) {
        if (!isAcceptedFile(file, kind)) {
            throw new Error(kind === 'audio'
                ? 'Vui lòng chọn file audio (mp3/m4a/aac/wav/ogg/opus/webm/flac).'
                : 'Vui lòng chọn file ảnh (png/jpg/jpeg/webp/gif).');
        }
        if (file.size > MAX_UPLOAD_BYTES) throw new Error('File quá lớn (tối đa 50MB).');
        const folder = state.editor?.id ? state.editor.id.slice(0, 8) : 'draft';
        const ext = fileExt(file.name);
        let name = `${Date.now()}_${sanitizeFileName(file.name)}`;
        if (ext && !name.endsWith(ext)) name += ext;
        const filePath = `${kind === 'audio' ? 'audio' : 'images'}/aptis_test/${folder}/${name}`;
        if (file.size <= JSON_UPLOAD_LIMIT) return uploadViaJson(file, filePath);
        try {
            return await uploadViaChunks(file, filePath);
        } catch (error) {
            if (error.code === 'r2_not_configured' || error.status === 503) return uploadViaJson(file, filePath);
            throw error;
        }
    }

    function setSaveDisabled() {
        const btn = document.getElementById('editor-save-btn');
        if (btn) btn.disabled = state.uploading > 0 || state.saving;
    }

    async function onFileChosen(input) {
        const kind = input.dataset.upload;
        const files = Array.from(input.files || []);
        if (!files.length || !state.editor) return;
        const editorRef = state.editor;

        if (input.dataset.target) {
            const path = input.dataset.target;
            setMediaStatus(path, 'loading', 'Đang upload...');
            state.uploading += 1;
            setSaveDisabled();
            try {
                const url = await uploadMediaFile(files[0], kind);
                if (state.editor !== editorRef) return;
                setPath(editorRef.data, path, url);
                markDirty();
                const field = document.querySelector(`[data-path="${cssEscape(path)}"]`);
                if (field) field.value = url;
                refreshMediaPreview(path, kind);
                setMediaStatus(path, 'success', 'Upload thành công.');
                updateComputed();
            } catch (error) {
                setMediaStatus(path, 'error', error.message || 'Upload thất bại.');
            } finally {
                state.uploading -= 1;
                setSaveDisabled();
                input.value = '';
            }
            return;
        }

        if (input.dataset.part !== undefined) {
            const i = Number(input.dataset.part);
            const statusKey = `images-${i}`;
            setMediaStatus(statusKey, 'loading', `Đang upload ${files.length} ảnh...`);
            state.uploading += 1;
            setSaveDisabled();
            const errors = [];
            let added = 0;
            try {
                for (const file of files) {
                    try {
                        const url = await uploadMediaFile(file, 'image');
                        if (state.editor !== editorRef) return;
                        editorRef.data.sections.speaking.parts[i].images.push(url);
                        added += 1;
                    } catch (error) {
                        errors.push(`${file.name}: ${error.message}`);
                    }
                }
                if (added) {
                    markDirty();
                    rerenderPart(i);
                }
                setMediaStatus(statusKey, errors.length ? 'error' : 'success',
                    errors.length ? `Lỗi: ${errors.join('; ')}` : `Đã thêm ${added} ảnh.`);
            } finally {
                state.uploading -= 1;
                setSaveDisabled();
                input.value = '';
            }
        }
    }

    /* ═══════════════ Validate & save ═══════════════ */

    function collectPayloadData() {
        const ed = state.editor;
        const data = deepClone(ed.data);
        data.__practice_type = TEST_TYPE;
        data.test_kind = ed.kind;
        data.band = ed.kind === 'final' ? (String(data.band || '').toUpperCase() || null) : null;
        if (ed.kind === 'final') data.class_ids = classIdsOf(data);
        else delete data.class_ids;
        data.enabled = data.enabled !== false;
        data.access_password = String(data.access_password || '').trim();
        data.note = String(data.note || '').trim();
        data.opens_at = data.opens_at || null;
        data.closes_at = data.closes_at || null;
        const s = data.sections;
        if (ed.kind !== 'final') {
            // TEST KHÓA ÔN chỉ có Speaking + Writing.
            s.listening = { ...s.listening, enabled: false, set_id: null, minutes: 0 };
            s.reading = { ...s.reading, enabled: false, set_id: null, minutes: 0 };
        }
        s.writing.lesson = String(s.writing.lesson || '').trim();
        s.speaking.parts = s.speaking.parts.map((p) => ({
            ...p,
            title: String(p.title || '').trim() || `Part ${p.part}`,
            intro_text: String(p.intro_text || '').trim(),
            intro_audio_url: String(p.intro_audio_url || '').trim(),
            images: (p.images || []).map((u) => String(u || '').trim()).filter(Boolean),
            questions: (p.questions || []).map((q) => ({
                ...q,
                prompt: String(q.prompt || '').trim(),
                audio_url: String(q.audio_url || '').trim(),
                prep_seconds: toNumberOrNull(q.prep_seconds),
                answer_seconds: toNumberOrNull(q.answer_seconds)
            }))
        }));
        return data;
    }

    function validate(title, data) {
        const errors = [];
        const warnings = [];
        const isFinal = data.test_kind === 'final';
        const s = data.sections;

        if (!title) errors.push('Nhập tiêu đề bài test.');
        if (!data.access_password) errors.push('Đặt mật khẩu vào bài (bấm "Tạo ngẫu nhiên" nếu cần).');
        else if (/\s/.test(data.access_password)) errors.push('Mật khẩu không được chứa khoảng trắng.');
        if (isFinal && !['B1', 'B2'].includes(data.band)) errors.push('Chọn band (B1/B2) cho TEST CUỐI KHÓA.');
        if (isFinal) {
            const ids = classIdsOf(data);
            if (!ids.length) errors.push('Chọn ít nhất một lớp cho TEST CUỐI KHÓA (mục "Lớp áp dụng").');
            const wrongBand = ids.filter((id) => {
                const cls = state.classMap.get(id);
                return cls && String(cls.band || '').toUpperCase() !== data.band;
            });
            if (wrongBand.length) errors.push(`Lớp không thuộc band ${data.band}: ${wrongBand.map(classTitle).join(', ')} — bỏ chọn các lớp này.`);
            const gone = ids.filter((id) => !state.classMap.has(id));
            if (gone.length) warnings.push(`${gone.length} lớp đã chọn không còn trong danh sách lớp (có thể đã bị xoá).`);
        }
        if (!isFinal && (!data.opens_at || !data.closes_at)) errors.push('TEST KHÓA ÔN cần đặt đủ giờ mở và giờ đóng.');
        const opens = toTime(data.opens_at);
        const closes = toTime(data.closes_at);
        if (opens !== null && closes !== null && closes <= opens) errors.push('Giờ đóng phải sau giờ mở.');

        const enabled = SECTION_ORDER.filter((k) => (isFinal || ['speaking', 'writing'].includes(k)) && s[k]?.enabled);
        if (!enabled.length) errors.push('Bật ít nhất một phần (Listening / Reading / Speaking / Writing).');

        ['listening', 'reading'].forEach((k) => {
            if (!isFinal || !s[k].enabled) return;
            if (!s[k].set_id) errors.push(`${SECTION_LABELS[k]}: chọn bộ KEY ${SECTION_LABELS[k].toUpperCase()}.`);
            else if (!UUID_RE.test(s[k].set_id)) errors.push(`${SECTION_LABELS[k]}: mã bộ đề không hợp lệ.`);
            if (!(Number(s[k].minutes) >= 1)) errors.push(`${SECTION_LABELS[k]}: thời gian phải ≥ 1 phút.`);
        });

        if (s.writing.enabled) {
            if (!s.writing.lesson) errors.push('Writing: chọn bài writing.');
            else if (!/^[A-Za-z0-9_-]{1,80}$/.test(s.writing.lesson)) errors.push('Writing: mã bài chỉ gồm chữ, số, "_" hoặc "-" (VD writingkey001).');
            else if (Array.isArray(state.writingLessons) && state.writingLessons.length && !state.writingLessons.some((l) => l.key === s.writing.lesson)) {
                warnings.push(`Writing: không thấy bài "${s.writing.lesson}" trong Lessons library — kiểm tra lại bằng nút "Xem thử".`);
            }
            if (!(Number(s.writing.minutes) >= 1)) errors.push('Writing: thời gian phải ≥ 1 phút.');
        }

        if (s.speaking.enabled) {
            let total = 0;
            s.speaking.parts.forEach((p) => {
                const n = p.part;
                if (!(Number(p.prep_seconds) >= 0) || p.prep_seconds === null) errors.push(`Speaking Part ${n}: nhập thời gian chờ/chuẩn bị (≥ 0 giây).`);
                if (!(Number(p.answer_seconds) >= 5)) errors.push(`Speaking Part ${n}: thời gian ghi âm phải ≥ 5 giây.`);
                const empty = [];
                p.questions.forEach((q, k) => {
                    if (!q.prompt && !q.audio_url) empty.push(k + 1);
                    else total += 1;
                    if (n !== 4) {
                        if (q.prep_seconds !== null && !(q.prep_seconds >= 0)) errors.push(`Speaking Part ${n} — Câu ${k + 1}: thời gian chờ không hợp lệ.`);
                        if (q.answer_seconds !== null && !(q.answer_seconds >= 5)) errors.push(`Speaking Part ${n} — Câu ${k + 1}: thời gian ghi âm phải ≥ 5 giây.`);
                    }
                });
                if (empty.length) errors.push(`Speaking Part ${n}: câu ${empty.join(', ')} đang trống — nhập câu hỏi (hoặc audio) hoặc xoá câu.`);
                const rec = RECOMMENDED_IMAGES[n];
                if (rec && p.questions.length && p.images.length !== rec) warnings.push(`Speaking Part ${n} có ${p.images.length} ảnh (khuyến nghị ${rec}).`);
            });
            if (!total) errors.push('Speaking đang bật nhưng chưa có câu hỏi nào.');
        }

        if (isFinal && data.enabled) {
            const used = otherFinalTestsByClass(state.editor.id);
            const clashes = classIdsOf(data).filter((id) => used.has(id));
            if (clashes.length) {
                warnings.push(`${clashes.length} lớp đã có TEST CUỐI KHÓA khác đang bật (${clashes.slice(0, 3).map((id) => `${classTitle(id)}: "${used.get(id)[0]}"`).join('; ')}${clashes.length > 3 ? '; …' : ''}) — mỗi lớp học viên chỉ thấy 1 bài (ưu tiên bài đang mở). Nên tắt bài cũ.`);
            }
        }
        if (closes !== null && closes < Date.now()) warnings.push('Giờ đóng đã qua — học viên sẽ không vào làm được.');
        return { errors, warnings };
    }

    function showEditorErrors(errors) {
        const box = document.getElementById('editor-errors');
        if (!box) return;
        box.innerHTML = errors.length
            ? `<div class="alert alert-danger small"><strong><i class="bi bi-exclamation-triangle me-1"></i>Chưa lưu được:</strong><ul class="mb-0 mt-1">${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`
            : '';
    }

    async function saveTest() {
        const ed = state.editor;
        if (!ed || state.saving) return;
        if (state.uploading > 0) {
            alert('Đang upload file, vui lòng chờ xong rồi lưu.');
            return;
        }
        const title = String(ed.title || '').trim();
        const data = collectPayloadData();
        const { errors, warnings } = validate(title, data);
        showEditorErrors(errors);
        if (errors.length) {
            alert(`Chưa lưu được bài test:\n\n- ${errors.join('\n- ')}`);
            return;
        }
        if (warnings.length && !window.confirm(`Lưu ý:\n\n- ${warnings.join('\n- ')}\n\nVẫn lưu bài test?`)) return;

        const body = { title, type: TEST_TYPE, duration_minutes: totalMinutes(data), data };
        const btn = document.getElementById('editor-save-btn');
        state.saving = true;
        setSaveDisabled();
        if (btn) btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Đang lưu...';
        try {
            const result = ed.id
                ? await api(`/api/practice_sets/update?id=${encodeURIComponent(ed.id)}`, { method: 'PUT', body })
                : await api('/api/practice_sets/create', { method: 'POST', body });
            const savedId = result?.set?.id || ed.id;
            state.editor = null;
            renderEditor();
            await loadTests();
            switchTab('tab-list');
            const row = savedId ? document.querySelector(`[data-test-row="${cssEscape(savedId)}"]`) : null;
            if (row) {
                row.scrollIntoView({ block: 'center' });
                row.style.transition = 'background 1.5s';
                row.style.background = '#ede9fe';
                setTimeout(() => { row.style.background = ''; }, 1600);
            }
            alert(ed.id ? 'Đã lưu thay đổi bài test.' : 'Đã tạo bài test mới.');
        } catch (error) {
            alert(`Không lưu được bài test: ${error.message}`);
        } finally {
            state.saving = false;
            setSaveDisabled();
            const b = document.getElementById('editor-save-btn');
            if (b) b.innerHTML = `<i class="bi bi-save"></i>${state.editor?.id ? 'Lưu thay đổi' : 'Tạo bài test'}`;
        }
    }

    /* ═══════════════ Bài nộp ═══════════════ */

    function sectionOf(result) {
        const s = String(result?.metadata?.test_section || result?.practice_type || '').toLowerCase();
        return SECTION_ORDER.includes(s) ? s : (s || 'khác');
    }

    function testIdOf(result) {
        return result?.metadata?.test_id || result?.set_id || '';
    }

    // Trang Speaking lưu band "Pending" khi chưa chấm → coi như chưa có band.
    function realBand(value) {
        const band = String(value || '').trim();
        return /^pending$/i.test(band) ? '' : band;
    }

    function gradeState(result) {
        if (result?.metadata?.admin_graded_at) return 'graded';
        const section = sectionOf(result);
        return section === 'listening' || section === 'reading' ? 'auto' : 'pending';
    }

    function resultsForKnownTests() {
        const ids = new Set(state.tests.map((t) => t.id));
        return state.results.filter((r) => ids.has(testIdOf(r)));
    }

    function resultStatsForTest(testId) {
        const rows = state.results.filter((r) => testIdOf(r) === testId);
        return {
            total: rows.length,
            students: new Set(rows.map((r) => r.user_id)).size,
            pending: rows.filter((r) => gradeState(r) === 'pending').length
        };
    }

    async function fetchResults() {
        const ids = state.tests.map((t) => t.id).filter((id) => UUID_RE.test(id));
        const all = [];
        if (!ids.length) return all;
        // Lọc theo set_id (có index) → nhanh hơn nhiều so với chỉ lọc metadata.submission_kind.
        try {
            for (let i = 0; i < ids.length; i += 100) {
                const chunk = ids.slice(i, i + 100).join(',');
                const data = await api(`/api/practice_results/list?setIds=${chunk}&submissionKind=${TEST_TYPE}&fields=summary&limit=1000`);
                all.push(...(Array.isArray(data.results) ? data.results : []));
            }
            return all;
        } catch (error) {
            console.warn('Load results by setIds failed, fallback:', error);
            const data = await api(`/api/practice_results/list?submissionKind=${TEST_TYPE}&fields=summary&limit=1000`);
            return Array.isArray(data.results) ? data.results : [];
        }
    }

    function loadResults(force = false) {
        if (state.resultsPromise && !force) return state.resultsPromise;
        state.resultsPromise = (async () => {
            try {
                state.results = await fetchResults();
                state.resultsLoaded = true;
                state.resultsError = '';
            } catch (error) {
                state.resultsError = error.message;
                state.resultsLoaded = false;
                throw error;
            } finally {
                renderTestLists();
            }
        })();
        state.resultsPromise.catch(() => { state.resultsPromise = null; });
        return state.resultsPromise;
    }

    function loadUsers() {
        if (state.usersPromise) return state.usersPromise;
        state.usersPromise = api('/api/users/list')
            .then((data) => {
                const users = Array.isArray(data.users) ? data.users : (Array.isArray(data) ? data : []);
                state.users = new Map(users.map((u) => [u.id, u]));
            })
            .catch((error) => {
                console.error('Load users error:', error);
                state.users = new Map();
                state.usersPromise = null;
            });
        return state.usersPromise;
    }

    function userInfo(userId) {
        const u = state.users?.get(userId);
        return {
            name: u?.full_name || u?.email || u?.username || (userId ? `${String(userId).slice(0, 8)}…` : '—'),
            code: u?.account_code || u?.username || '',
            email: u?.email || '',
            band: u?.band || '',
            classId: u?.assigned_class_id || ''
        };
    }

    // Lớp của bài nộp: lớp lúc nộp (server gắn vào metadata.class_id); bài cũ chưa có
    // thì lấy lớp hiện tại của học viên.
    function classOfResult(result) {
        return String(result?.metadata?.class_id || '') || userInfo(result?.user_id).classId || '';
    }

    function matchesClassFilter(result, classId) {
        if (!classId) return true;
        const cls = classOfResult(result);
        return classId === '__none' ? !cls : cls === classId;
    }

    // Dropdown "Lớp" ở tab Bài nộp: các lớp có bài nộp trong bài test đang chọn.
    function populateSubmissionClassSelect(rows) {
        const select = document.getElementById('sub-class-select');
        if (!select) return;
        // TEST KHÓA ÔN: học viên Ôn thi không thuộc lớp nào → tắt bộ lọc lớp.
        const test = state.tests.find((t) => t.id === state.subs.testId);
        if (test && testKind(test) === 'onthi') {
            state.subs.classId = '';
            const html = '<option value="">Không chia lớp (TEST KHÓA ÔN)</option>';
            if (select.dataset.html !== html) {
                select.innerHTML = html;
                select.dataset.html = html;
            }
            select.value = '';
            select.disabled = true;
            return;
        }
        const counts = new Map();
        let none = 0;
        rows.forEach((r) => {
            const cls = classOfResult(r);
            if (!cls) none += 1;
            else counts.set(cls, (counts.get(cls) || 0) + 1);
        });
        if (state.subs.classId && state.subs.classId !== '__none' && !counts.has(state.subs.classId)) state.subs.classId = '';
        if (state.subs.classId === '__none' && !none) state.subs.classId = '';
        const options = [...counts.entries()]
            .map(([id, n]) => ({ id, n, title: classTitle(id) }))
            .sort((a, b) => a.title.localeCompare(b.title, 'vi', { numeric: true }));
        const html = `<option value="">Tất cả lớp${counts.size ? ` (${counts.size})` : ''}</option>`
            + options.map((o) => `<option value="${esc(o.id)}">${esc(o.title)} — ${o.n} bài</option>`).join('')
            + (none ? `<option value="__none">Chưa xác định lớp — ${none} bài</option>` : '');
        if (select.dataset.html !== html) {
            select.innerHTML = html;
            select.dataset.html = html;
        }
        select.value = state.subs.classId;
        select.disabled = !counts.size && !none;
    }

    // Ngày nộp theo giờ máy (YYYY-MM-DD) — so với ô lọc "Ngày nộp" (input type=date).
    function localDateKey(value) {
        const t = toTime(value);
        if (t === null) return '';
        const d = new Date(t);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    function matchesDateFilter(result, date) {
        return !date || localDateKey(result?.submitted_at) === date;
    }

    // Bài nộp khớp bộ lọc hiện tại (dùng cho bảng và xuất Word / CSV).
    function filteredSubmissionRows({ ignoreSection = false } = {}) {
        const { testId, classId, date, section, status, search } = state.subs;
        const q = String(search || '').trim().toLowerCase();
        return state.results.filter((r) => {
            if (testIdOf(r) !== testId) return false;
            if (!matchesClassFilter(r, classId)) return false;
            if (!matchesDateFilter(r, date)) return false;
            if (!ignoreSection && section && sectionOf(r) !== section) return false;
            if (status && gradeState(r) !== status) return false;
            if (q) {
                const u = userInfo(r.user_id);
                const hay = [u.name, u.code, u.email, r.user_id].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function populateSubmissionTestSelect() {
        const select = document.getElementById('sub-test-select');
        if (!select) return;
        const current = state.subs.testId || select.value;
        const finals = state.tests.filter((t) => testKind(t) === 'final');
        const onthis = state.tests.filter((t) => testKind(t) === 'onthi')
            .sort((a, b) => (toTime(a.data?.opens_at) ?? -Infinity) - (toTime(b.data?.opens_at) ?? -Infinity));
        const opt = (t) => {
            const extra = testKind(t) === 'final' ? ` (${t.data?.band || '?'})` : (t.data?.opens_at ? ` — ${formatDateTime(t.data.opens_at)}` : '');
            return `<option value="${esc(t.id)}" ${t.id === current ? 'selected' : ''}>${esc(t.title)}${esc(extra)}</option>`;
        };
        select.innerHTML = '<option value="">-- Chọn bài test --</option>'
            + (finals.length ? `<optgroup label="TEST CUỐI KHÓA (Lớp học)">${finals.map(opt).join('')}</optgroup>` : '')
            + (onthis.length ? `<optgroup label="TEST KHÓA ÔN (Ôn thi)">${onthis.map(opt).join('')}</optgroup>` : '');
        if (current && !state.tests.some((t) => t.id === current)) state.subs.testId = '';
    }

    async function showSubmissionsTab(testId) {
        if (testId !== undefined) state.subs.testId = testId;
        populateSubmissionTestSelect();
        const body = document.getElementById('sub-table-body');
        if (body) body.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm me-2"></span>Đang tải bài nộp...</td></tr>';
        try {
            await loadResults();
        } catch (error) {
            if (body) body.innerHTML = `<tr><td colspan="8" class="text-center text-danger py-4">${esc(error.message)}</td></tr>`;
            return;
        }
        if (!state.subs.testId) {
            const withSubs = state.tests.find((t) => resultStatsForTest(t.id).total);
            state.subs.testId = (withSubs || state.tests[0])?.id || '';
            populateSubmissionTestSelect();
        }
        if (state.results.some((r) => testIdOf(r) === state.subs.testId) && !state.users) {
            if (body) body.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm me-2"></span>Đang tải danh sách học viên...</td></tr>';
            await loadUsers();
        }
        renderSubmissions();
    }

    function sectionBadge(section) {
        return `<span class="badge-soft badge-section"><i class="bi ${SECTION_ICONS[section] || 'bi-question'} me-1"></i>${esc(SECTION_LABELS[section] || section)}</span>`;
    }

    function gradeBadge(result) {
        const st = gradeState(result);
        if (st === 'graded') return '<span class="badge-soft badge-graded"><i class="bi bi-check2-circle me-1"></i>Đã chấm</span>';
        if (st === 'auto') return '<span class="badge-soft badge-auto"><i class="bi bi-cpu me-1"></i>Tự chấm</span>';
        return '<span class="badge-soft badge-pending"><i class="bi bi-hourglass me-1"></i>Chờ chấm</span>';
    }

    function scoreText(result) {
        const st = gradeState(result);
        const total = result.total_score;
        const max = result.max_score;
        if (st === 'pending' && !Number(total)) return '<span class="text-muted">—</span>';
        if (total === null || total === undefined) return '<span class="text-muted">—</span>';
        return `<strong>${esc(total)}</strong>${max ? `/${esc(max)}` : ''}`;
    }

    function renderSubmissions() {
        const body = document.getElementById('sub-table-body');
        const summaryEl = document.getElementById('sub-summary');
        if (!body) return;
        const { testId } = state.subs;
        if (!testId) {
            body.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4">Chọn một bài test để xem bài nộp.</td></tr>';
            if (summaryEl) summaryEl.innerHTML = '';
            populateSubmissionClassSelect([]);
            return;
        }
        const testRows = state.results.filter((r) => testIdOf(r) === testId);
        populateSubmissionClassSelect(testRows);
        // Nút xuất CSV Listening/Reading chỉ có ý nghĩa với TEST CUỐI KHÓA.
        const csvBtn = document.querySelector('[data-action="export-lr-csv"]');
        if (csvBtn) csvBtn.style.display = testKind(state.tests.find((t) => t.id === testId)) === 'final' ? '' : 'none';
        // Số liệu tóm tắt theo lớp + ngày nộp đang lọc.
        const all = testRows.filter((r) => matchesClassFilter(r, state.subs.classId) && matchesDateFilter(r, state.subs.date));
        if (summaryEl) {
            const students = new Set(all.map((r) => r.user_id)).size;
            const test = state.tests.find((t) => t.id === testId);
            const keys = testKind(test) === 'final' ? SECTION_ORDER : ['speaking', 'writing'];
            summaryEl.innerHTML = `<div class="section-count-chip"><strong>${students}</strong> học viên · <strong>${all.length}</strong> bài nộp</div>`
                + keys.map((k) => {
                    const rows = all.filter((r) => sectionOf(r) === k);
                    const pending = rows.filter((r) => gradeState(r) === 'pending').length;
                    return `<div class="section-count-chip"><i class="bi ${SECTION_ICONS[k]} me-1"></i>${SECTION_LABELS[k]}: <strong>${rows.length}</strong>${pending ? ` <span class="badge-soft badge-pending ms-1">${pending} chờ chấm</span>` : ''}</div>`;
                }).join('');
        }
        const rows = filteredSubmissionRows();
        if (!rows.length) {
            body.innerHTML = `<tr><td colspan="8"><div class="empty-state"><i class="bi bi-inbox d-block"></i><p class="mb-0">${testRows.length ? 'Không có bài nộp khớp bộ lọc.' : 'Bài test này chưa có bài nộp nào.'}</p></div></td></tr>`;
            return;
        }
        body.innerHTML = rows.map((r) => {
            const u = userInfo(r.user_id);
            const bandValue = realBand(r.metadata?.band);
            const band = bandValue ? `<span class="badge-soft badge-section">${esc(bandValue)}</span>` : '<span class="text-muted">—</span>';
            const cls = classOfResult(r);
            const classLine = cls ? `<div class="row-sub"><i class="bi bi-people me-1"></i>${esc(classTitle(cls))}</div>` : '';
            return `<tr>
                <td><div class="row-title">${esc(u.name)}</div><div class="row-sub">${esc(u.email)}</div>${classLine}</td>
                <td>${esc(u.code || '—')}</td>
                <td>${sectionBadge(sectionOf(r))}</td>
                <td>${scoreText(r)}</td>
                <td>${band}</td>
                <td>${esc(formatDateTime(r.submitted_at))}</td>
                <td>${gradeBadge(r)}</td>
                <td class="actions-cell">
                    <button class="btn btn-outline-primary btn-xs" type="button" data-action="open-submission" data-id="${esc(r.id)}"><i class="bi bi-eye"></i>Xem / Chấm</button>
                    <button class="btn btn-outline-danger btn-xs btn-icon" type="button" data-action="delete-submission" data-id="${esc(r.id)}" title="Xoá bài nộp (cho làm lại)"><i class="bi bi-trash"></i></button>
                </td>
            </tr>`;
        }).join('');
    }

    function keyReviewHtml(md, row) {
        const review = Array.isArray(md.key_review) ? md.key_review : null;
        if (review && review.length) {
            return review.map((part) => {
                const rowsHtml = (part.rows || []).map((item, i) => `
                    <tr>
                        <td>${esc(item.q || `Câu ${i + 1}`)}</td>
                        <td class="${item.ok ? 'text-success' : 'text-danger'} fw-semibold">${esc(item.user || '(không trả lời)')}</td>
                        <td class="text-success">${esc(item.correct || '')}</td>
                    </tr>`).join('');
                return `
                    <div class="detail-card">
                        <div class="d-flex justify-content-between align-items-center mb-2">
                            <strong>${esc(part.label || '')}</strong>
                            <span class="badge-soft badge-section">${esc(part.score ?? 0)}/${esc(part.total ?? 0)}</span>
                        </div>
                        <div class="table-responsive">
                            <table class="data-table">
                                <thead><tr><th>Câu</th><th>Đáp án học viên</th><th>Đáp án đúng</th></tr></thead>
                                <tbody>${rowsHtml || '<tr><td colspan="3" class="text-muted">Không có dữ liệu.</td></tr>'}</tbody>
                            </table>
                        </div>
                    </div>`;
            }).join('');
        }
        const partScores = isObj(row.part_scores) ? row.part_scores : null;
        if (partScores && Object.keys(partScores).length) {
            const rowsHtml = Object.keys(partScores).map((key) => {
                const ps = partScores[key] || {};
                return `<tr><td>${esc(key)}</td><td>${esc(ps.score ?? 0)}/${esc(ps.total ?? 0)}</td></tr>`;
            }).join('');
            return `<div class="table-responsive"><table class="data-table"><thead><tr><th>Part</th><th>Điểm</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
        }
        return '<div class="text-muted small">Bài nộp không lưu chi tiết từng câu (chỉ có tổng điểm).</div>';
    }

    function speakingAnswersHtml(md) {
        const raw = md.speaking_answers;
        const answers = Array.isArray(raw) ? raw : (isObj(raw) ? Object.entries(raw).map(([key, v]) => ({ key, ...(isObj(v) ? v : { recording_url: v }) })) : []);
        if (!answers.length) return '<div class="text-muted small">Không có dữ liệu ghi âm Speaking trong bài nộp này.</div>';
        return answers.map((item, index) => {
            const url = safeUrl(item?.recording_url || item?.recordingUrl || item?.audio_url || item?.url);
            const prompts = Array.isArray(item?.prompts) ? item.prompts : null;
            const prompt = prompts ? prompts.filter(Boolean).map((p, i) => `${i + 1}. ${p}`).join('\n') : String(item?.prompt || item?.question || '').trim();
            const labelParts = [];
            if (item?.part) labelParts.push(`Part ${item.part}`);
            if (item?.question !== undefined && typeof item.question === 'number') labelParts.push(`Câu ${item.question}`);
            const label = item?.page || labelParts.join(' · ') || item?.key || `Câu ${index + 1}`;
            const dur = Number(item?.recording_duration_seconds || item?.duration_seconds || 0);
            const answerText = String(item?.answer || item?.transcript || '').trim();
            return `
                <div class="detail-card">
                    <div class="prompt">${esc(label)}</div>
                    ${prompt ? `<div class="text-muted mb-2" style="font-size:0.84rem;white-space:pre-wrap;">${esc(prompt)}</div>` : ''}
                    ${answerText ? `<div class="answer mb-2">${esc(answerText)}</div>` : ''}
                    ${url ? `<audio controls preload="none" src="${esc(url)}" style="width:100%;"></audio>` : '<div class="text-muted small">Không có file ghi âm.</div>'}
                    ${dur > 0 ? `<div class="text-muted small mt-1">Thời lượng: ${esc(Math.round(dur))} giây</div>` : ''}
                </div>`;
        }).join('');
    }

    // Các câu trả lời Writing trong metadata.user_answers → [{ part, key, prompt, answer, wc }].
    function writingItems(md) {
        const ua = md?.user_answers;
        const items = [];
        if (isObj(ua)) {
            Object.keys(ua).forEach((partKey) => {
                const list = Array.isArray(ua[partKey]) ? ua[partKey] : (isObj(ua[partKey]) ? [ua[partKey]] : (typeof ua[partKey] === 'string' ? [{ answer: ua[partKey] }] : []));
                list.forEach((item, i) => {
                    const answer = String(item?.answer ?? item?.text ?? '');
                    const wc = Number.isFinite(Number(item?.word_count)) ? Number(item.word_count) : countWords(answer);
                    items.push({ part: partKey, key: item?.key || `${partKey}_${i + 1}`, prompt: String(item?.prompt || ''), answer, wc });
                });
            });
        }
        return items;
    }

    function writingAnswersHtml(md, test, row) {
        const items = writingItems(md);
        const lesson = md.lesson || md.lesson_key || test?.data?.sections?.writing?.lesson || '';
        const lessonLink = lesson ? `<a class="btn btn-outline-secondary btn-xs mb-2" href="writing_question.html?lesson=${encodeURIComponent(lesson)}" target="_blank" rel="noopener"><i class="bi bi-file-text"></i>Xem đề (${esc(lesson)})</a>` : '';
        const wordBtn = items.length && row?.id
            ? `<button class="btn btn-outline-primary btn-xs mb-2 ms-1" type="button" data-action="export-writing-one" data-id="${esc(row.id)}"><i class="bi bi-file-earmark-word"></i>Tải file Word</button>`
            : '';
        if (!items.length) return `${lessonLink}<div class="text-muted small">Không có dữ liệu bài viết trong bài nộp này.</div>`;
        const totalWords = items.reduce((sum, it) => sum + it.wc, 0);
        return `${lessonLink}${wordBtn}<div class="text-muted small mb-2">Tổng số từ: <strong>${totalWords}</strong></div>` + items.map((it) => `
            <div class="detail-card">
                <div class="d-flex justify-content-between align-items-center mb-1">
                    <div class="prompt mb-0">[${esc(String(it.part).toUpperCase())}] ${esc(it.key)}</div>
                    <span class="badge-soft badge-section">${it.wc} từ</span>
                </div>
                ${it.prompt ? `<div class="text-muted mb-2" style="font-size:0.84rem;white-space:pre-wrap;">${esc(it.prompt)}</div>` : ''}
                <div class="answer">${esc(it.answer || '(Không trả lời)')}</div>
            </div>`).join('');
    }

    function submissionMetaHtml(row) {
        const u = userInfo(row.user_id);
        const section = sectionOf(row);
        const chips = [
            ['Học viên', u.name],
            ['Mã HV', u.code || '—'],
            ['Lớp', classTitle(classOfResult(row)) || '—'],
            ['Phần', SECTION_LABELS[section] || section],
            ['Nộp lúc', formatDateTime(row.submitted_at)],
            ['Điểm', row.total_score !== null && row.total_score !== undefined ? `${row.total_score}${row.max_score ? `/${row.max_score}` : ''}` : '—'],
            ['Thời gian làm', formatDuration(row.duration_seconds)]
        ];
        return chips.map(([label, value]) => `<div class="detail-chip"><span class="label">${esc(label)}</span>${esc(value)}</div>`).join('');
    }

    function fillGradeForm(row) {
        const md = row.metadata || {};
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
        set('grade-band', realBand(md.band));
        set('grade-score', row.total_score ?? '');
        set('grade-max', row.max_score ?? '');
        set('grade-note', md.admin_note || '');
        const status = document.getElementById('grade-status');
        if (status) {
            status.innerHTML = md.admin_graded_at
                ? `<i class="bi bi-check2-circle text-success me-1"></i>Đã chấm lúc ${esc(formatDateTime(md.admin_graded_at))}`
                : (gradeState(row) === 'auto' ? 'Điểm Listening/Reading được chấm tự động — có thể sửa tay nếu cần.' : 'Chưa chấm.');
        }
    }

    async function openSubmission(id) {
        const row = state.results.find((r) => r.id === id);
        if (!row) return;
        const seq = ++state.detailSeq;
        state.detail = row;
        const section = sectionOf(row);
        const title = document.getElementById('submissionModalTitle');
        const test = state.tests.find((t) => t.id === testIdOf(row));
        if (title) title.textContent = `${SECTION_LABELS[section] || 'Bài nộp'} — ${test?.title || row.set_title || ''}`;
        const meta = document.getElementById('submission-meta');
        if (meta) meta.innerHTML = submissionMetaHtml(row);
        fillGradeForm(row);
        const content = document.getElementById('submission-content');
        if (content) content.innerHTML = '<div class="text-muted"><span class="spinner-border spinner-border-sm me-2"></span>Đang tải chi tiết bài nộp...</div>';
        const modalEl = document.getElementById('submissionModal');
        if (modalEl && window.bootstrap) bootstrap.Modal.getOrCreateInstance(modalEl).show();

        try {
            const data = await api(`/api/practice_results/list?ids=${encodeURIComponent(id)}`);
            if (seq !== state.detailSeq) return;
            const full = (Array.isArray(data.results) ? data.results : []).find((r) => r.id === id);
            if (!full) throw new Error('Không tìm thấy bài nộp (có thể đã bị xoá).');
            state.detail = full;
            fillGradeForm(full);
            if (meta) meta.innerHTML = submissionMetaHtml(full);
            const md = full.metadata || {};
            let html = '';
            if (section === 'listening' || section === 'reading') {
                html = `<div class="detail-section-title"><i class="bi ${SECTION_ICONS[section]}"></i>Chi tiết ${SECTION_LABELS[section]}</div>${keyReviewHtml(md, full)}`;
            } else if (section === 'speaking') {
                html = `<div class="detail-section-title"><i class="bi bi-mic"></i>Ghi âm Speaking</div>${speakingAnswersHtml(md)}`;
            } else if (section === 'writing') {
                html = `<div class="detail-section-title"><i class="bi bi-pencil"></i>Bài viết Writing</div>${writingAnswersHtml(md, test, full)}`;
            } else {
                html = '<div class="text-muted">Không nhận dạng được phần của bài nộp.</div>';
            }
            if (md.admin_note) {
                html = `<div class="alert alert-light border small"><strong>Nhận xét hiện tại:</strong> ${esc(md.admin_note)}</div>${html}`;
            }
            if (content) content.innerHTML = html;
        } catch (error) {
            if (seq !== state.detailSeq) return;
            if (content) content.innerHTML = `<div class="alert alert-danger small">${esc(error.message)}</div>`;
        }
    }

    async function saveGrade() {
        const row = state.detail;
        if (!row?.id) return;
        const band = (document.getElementById('grade-band')?.value || '').trim();
        const note = (document.getElementById('grade-note')?.value || '').trim();
        const score = document.getElementById('grade-score')?.value;
        const max = document.getElementById('grade-max')?.value;
        if (score !== '' && max !== '' && Number(max) > 0 && Number(score) > Number(max)) {
            alert('Điểm không được lớn hơn tổng điểm.');
            return;
        }
        const payload = { id: row.id, metadataPatch: { band: band || null, admin_note: note || null } };
        if (score !== '' && score !== undefined) payload.totalScore = Number(score);
        if (max !== '' && max !== undefined) payload.maxScore = Number(max);

        const btn = document.getElementById('grade-save-btn');
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Đang lưu...';
        }
        try {
            const data = await api('/api/practice_results/update', { method: 'PATCH', body: payload });
            const updated = data?.result;
            if (updated?.id) {
                state.detail = updated;
                state.results = state.results.map((r) => (r.id === updated.id ? { ...r, ...updated } : r));
                fillGradeForm(updated);
                const meta = document.getElementById('submission-meta');
                if (meta) meta.innerHTML = submissionMetaHtml(updated);
                renderSubmissions();
                renderTestLists();
            }
            alert('Đã lưu chấm điểm.');
        } catch (error) {
            alert(`Không lưu được chấm điểm: ${error.message}`);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="bi bi-save"></i>Lưu chấm điểm';
            }
        }
    }

    async function deleteSubmission(id) {
        const row = state.results.find((r) => r.id === id) || (state.detail?.id === id ? state.detail : null);
        if (!row) return;
        const u = userInfo(row.user_id);
        const section = SECTION_LABELS[sectionOf(row)] || sectionOf(row);
        if (!window.confirm(`Xoá bài nộp ${section} của ${u.name}${u.code ? ` (${u.code})` : ''}?\n\nHọc viên sẽ được làm lại phần này (nếu bài test còn mở). Thao tác không hoàn tác được.`)) return;
        try {
            await api(`/api/practice_results/delete?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
            state.results = state.results.filter((r) => r.id !== id);
            if (state.detail?.id === id) {
                state.detail = null;
                const modalEl = document.getElementById('submissionModal');
                if (modalEl && window.bootstrap) bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            }
            renderSubmissions();
            renderTestLists();
            alert('Đã xoá bài nộp. Học viên có thể làm lại phần này.');
        } catch (error) {
            alert(`Không xoá được bài nộp: ${error.message}`);
        }
    }

    /* ═══════════════ Sự kiện ═══════════════ */

    /* ═══════════════ Xuất Word (Writing) ═══════════════ */

    // Khối nội dung Word cho một bài Writing (khuôn chung: DocxWriter.writingBlocks).
    function writingDocBlocks(row, test) {
        const md = row.metadata || {};
        const u = userInfo(row.user_id);
        const cls = classOfResult(row);
        const graded = Boolean(md.admin_graded_at);
        const band = realBand(md.band);
        const score = graded && row.total_score !== null && row.total_score !== undefined
            ? `${row.total_score}${row.max_score ? `/${row.max_score}` : ''}` : '';
        return window.DocxWriter.writingBlocks({
            heading: `${u.name}${u.code ? ` — ${u.code}` : ''}`,
            info: [
                ['Bài test', `${test?.title || row.set_title || md.test_title || ''} · Writing`],
                ['Lớp', cls ? classTitle(cls) : ''],
                ['Nộp lúc', formatDateTime(row.submitted_at)],
                ['Thời gian làm', formatDuration(row.duration_seconds)]
            ],
            score: [['Band', graded && band ? band : ''], ['Điểm', score]],
            items: writingItems(md),
            note: md.admin_note || ''
        });
    }

    // Tên file Word của 1 học viên (trong file .zip).
    function writingFileName(row, test) {
        const u = userInfo(row.user_id);
        const cls = testKind(test) === 'final' ? classTitle(classOfResult(row)) : '';
        return `${cls ? `${cls} - ` : ''}${u.name}${u.code ? ` (${u.code})` : ''}.docx`;
    }

    // Phần "lớp" trong tên file xuất (bỏ với TEST KHÓA ÔN — không chia lớp).
    function exportClassPart(test) {
        if (testKind(test) === 'onthi') return '';
        const classId = state.subs.classId;
        return ` - ${classId ? (classId === '__none' ? 'Chưa xác định lớp' : classTitle(classId)) : 'Tất cả lớp'}`;
    }

    function exportDatePart() {
        const d = state.subs.date;
        return d ? ` - nộp ${d.split('-').reverse().join('-')}` : '';
    }

    function fileDate(date = new Date()) {
        return `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()}`;
    }

    function setButtonBusy(btn, busy, html) {
        if (!btn) return;
        if (busy) {
            btn.dataset.html = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span>${html || ''}`;
        } else {
            btn.disabled = false;
            if (btn.dataset.html) btn.innerHTML = btn.dataset.html;
        }
    }

    // Bản đầy đủ (có user_answers) của các bài nộp — API trả tối đa 50 bài mỗi lần.
    async function fetchFullResults(ids) {
        const out = [];
        for (let i = 0; i < ids.length; i += 50) {
            const data = await api(`/api/practice_results/list?ids=${ids.slice(i, i + 50).join(',')}`);
            out.push(...(Array.isArray(data.results) ? data.results : []));
        }
        return out;
    }

    async function exportOneWriting(id, btn) {
        if (!window.DocxWriter) return alert('Chưa tải được bộ tạo file Word — tải lại trang rồi thử lại.');
        let row = state.detail?.id === id && state.detail?.metadata?.user_answers ? state.detail : null;
        setButtonBusy(btn, true, 'Đang tạo...');
        try {
            if (!row) row = (await fetchFullResults([id]))[0];
            if (!row) throw new Error('Không tìm thấy bài nộp (có thể đã bị xoá).');
            const test = state.tests.find((t) => t.id === testIdOf(row));
            const u = userInfo(row.user_id);
            const blob = window.DocxWriter.build(writingDocBlocks(row, test));
            window.DocxWriter.download(blob, `Writing - ${u.name}${u.code ? ` (${u.code})` : ''} - ${test?.title || 'Bai test'}`);
        } catch (error) {
            alert(`Không tạo được file Word: ${error.message}`);
        } finally {
            setButtonBusy(btn, false);
        }
    }

    // Xuất mọi bài Writing khớp bộ lọc hiện tại (bài test, lớp, ngày nộp, trạng thái, tìm kiếm).
    //   mode 'zip' (mặc định): mỗi học viên 1 file .docx, nén chung 1 file .zip (1 bài → tải thẳng .docx).
    //   mode 'combined': 1 file .docx, mỗi học viên 1 trang.
    async function exportWritingWord(btn, mode = 'zip') {
        if (!window.DocxWriter) return alert('Chưa tải được bộ tạo file Word — tải lại trang rồi thử lại.');
        const testId = state.subs.testId;
        if (!testId) return alert('Chọn bài test trước.');
        const test = state.tests.find((t) => t.id === testId);
        const rows = filteredSubmissionRows({ ignoreSection: true }).filter((r) => sectionOf(r) === 'writing');
        if (!rows.length) return alert('Không có bài Writing nào khớp bộ lọc hiện tại.');
        setButtonBusy(btn, true, `Đang tạo (${rows.length} bài)...`);
        try {
            if (!state.users) await loadUsers();
            const full = await fetchFullResults(rows.map((r) => r.id));
            if (!full.length) throw new Error('Không tải được bài nộp.');
            const sortKey = (r) => [classTitle(classOfResult(r)) || '~', userInfo(r.user_id).name].join('|');
            full.sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'vi', { numeric: true }));
            const baseName = `Writing - ${test?.title || 'Bai test'}${exportClassPart(test)}${exportDatePart()} - ${fileDate()}`;
            if (mode === 'combined') {
                const blocks = [];
                full.forEach((row, i) => {
                    if (i) blocks.push({ type: 'pagebreak' });
                    blocks.push(...writingDocBlocks(row, test));
                });
                window.DocxWriter.download(window.DocxWriter.build(blocks), `${baseName}.docx`);
            } else if (full.length === 1) {
                window.DocxWriter.download(window.DocxWriter.build(writingDocBlocks(full[0], test)), `Writing - ${writingFileName(full[0], test)}`);
            } else {
                const files = full.map((row) => ({ name: writingFileName(row, test), blob: window.DocxWriter.build(writingDocBlocks(row, test)) }));
                window.DocxWriter.download(await window.DocxWriter.zip(files), `${baseName}.zip`);
            }
            if (full.length < rows.length) alert(`Đã xuất ${full.length}/${rows.length} bài (một số bài không tải được).`);
        } catch (error) {
            alert(`Không tạo được file Word: ${error.message}`);
        } finally {
            setButtonBusy(btn, false);
        }
    }

    /* ═══════════════ Xuất CSV (Listening / Reading) ═══════════════ */

    function csvCell(value) {
        const text = String(value ?? '');
        return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }

    function partKeysOf(rows) {
        const keys = new Set();
        rows.forEach((r) => { if (isObj(r.part_scores)) Object.keys(r.part_scores).forEach((k) => keys.add(k)); });
        return [...keys].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    }

    // Kết quả Listening + Reading của bài test đang chọn (theo bộ lọc lớp, ngày nộp, trạng thái,
    // tìm kiếm) → CSV, mỗi học viên 1 dòng: điểm tổng + điểm từng Part của 2 phần.
    async function exportListeningReadingCsv(btn) {
        const testId = state.subs.testId;
        if (!testId) return alert('Chọn bài test trước.');
        const test = state.tests.find((t) => t.id === testId);
        if (testKind(test) !== 'final') return alert('TEST KHÓA ÔN không có phần Listening / Reading.');
        const rows = filteredSubmissionRows({ ignoreSection: true }).filter((r) => ['listening', 'reading'].includes(sectionOf(r)));
        if (!rows.length) return alert('Không có bài Listening / Reading nào khớp bộ lọc hiện tại.');
        setButtonBusy(btn, true, 'Đang tạo...');
        try {
            if (!state.users) await loadUsers();
            const full = await fetchFullResults(rows.map((r) => r.id));
            const byUser = new Map();
            full.forEach((r) => {
                if (!byUser.has(r.user_id)) byUser.set(r.user_id, {});
                const sec = sectionOf(r);
                const cur = byUser.get(r.user_id)[sec];
                if (!cur || String(r.submitted_at) > String(cur.submitted_at)) byUser.get(r.user_id)[sec] = r;
            });
            const lKeys = partKeysOf(full.filter((r) => sectionOf(r) === 'listening'));
            const rKeys = partKeysOf(full.filter((r) => sectionOf(r) === 'reading'));
            const partHead = (prefix, k) => `${prefix} ${k.replace(/^part\s*/i, 'Part ')}`;
            const header = ['STT', 'Học viên', 'Mã HV', 'Email', 'Lớp',
                'Listening điểm', 'Listening tổng', ...lKeys.map((k) => partHead('Listening', k)), 'Listening nộp lúc',
                'Reading điểm', 'Reading tổng', ...rKeys.map((k) => partHead('Reading', k)), 'Reading nộp lúc',
                'Tổng L+R'];
            const sectionCells = (r, keys) => {
                if (!r) return ['', '', ...keys.map(() => ''), ''];
                const ps = isObj(r.part_scores) ? r.part_scores : {};
                return [r.total_score ?? '', r.max_score ?? '', ...keys.map((k) => (ps[k] ? `${ps[k].score ?? 0}/${ps[k].total ?? 0}` : '')), formatDateTime(r.submitted_at)];
            };
            const people = [...byUser.entries()].map(([userId, secs]) => ({ userId, secs, u: userInfo(userId), cls: classTitle(classOfResult(secs.listening || secs.reading)) }))
                .sort((a, b) => `${a.cls}|${a.u.name}`.localeCompare(`${b.cls}|${b.u.name}`, 'vi', { numeric: true }));
            const lines = [header.map(csvCell).join(',')];
            people.forEach((p, i) => {
                const l = p.secs.listening, r = p.secs.reading;
                const total = (l || r) ? (Number(l?.total_score) || 0) + (Number(r?.total_score) || 0) : '';
                lines.push([i + 1, p.u.name, p.u.code, p.u.email, p.cls, ...sectionCells(l, lKeys), ...sectionCells(r, rKeys), total].map(csvCell).join(','));
            });
            const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
            window.DocxWriter.download(blob, `Ket qua Listening Reading - ${test?.title || 'Bai test'}${exportClassPart(test)}${exportDatePart()} - ${fileDate()}.csv`);
        } catch (error) {
            alert(`Không tạo được file CSV: ${error.message}`);
        } finally {
            setButtonBusy(btn, false);
        }
    }

    async function onActionClick(e) {
        const target = e.target.closest('[data-action], .menu-item[data-tab]');
        if (!target) return;
        if (target.matches('.menu-item[data-tab]')) {
            e.preventDefault();
            switchTab(target.dataset.tab);
            return;
        }
        const action = target.dataset.action;
        const id = target.dataset.id;
        if (target.tagName === 'A' && target.getAttribute('href') === '#') e.preventDefault();

        switch (action) {
            case 'create-final':
                e.preventDefault();
                openEditor(null, 'final');
                break;
            case 'create-onthi':
                e.preventDefault();
                openEditor(null, 'onthi');
                break;
            case 'reload-tests':
                await loadTests();
                loadResults(true).catch(() => {});
                break;
            case 'edit-test': {
                const test = state.tests.find((t) => t.id === id);
                if (test) openEditor(test);
                break;
            }
            case 'duplicate-test': {
                const test = state.tests.find((t) => t.id === id);
                if (test) openEditor(test, undefined, { duplicate: true });
                break;
            }
            case 'classes-select-visible': {
                const rows = Array.from(document.querySelectorAll('#class-picker-list [data-class-row]'))
                    .filter((row) => row.style.display !== 'none');
                rows.forEach((row) => {
                    const input = row.querySelector('[data-class-id]');
                    if (input) setClassSelected(input.dataset.classId, true);
                });
                updateClassPickerCount();
                updateComputed();
                break;
            }
            case 'classes-clear': {
                classIdsOf(state.editor?.data).forEach((cid) => setClassSelected(cid, false));
                updateClassPickerCount();
                updateComputed();
                break;
            }
            case 'export-writing-word':
                exportWritingWord(document.querySelector('button[data-action="export-writing-word"]') || target, 'zip');
                break;
            case 'export-writing-word-combined':
                exportWritingWord(document.querySelector('button[data-action="export-writing-word"]') || target, 'combined');
                break;
            case 'export-lr-csv':
                exportListeningReadingCsv(target);
                break;
            case 'export-writing-one':
                exportOneWriting(id, target);
                break;
            case 'view-subs':
                state.subs.section = '';
                state.subs.status = '';
                state.subs.classId = '';
                ['sub-section-select', 'sub-status-select', 'sub-class-select'].forEach((sid) => { const el = document.getElementById(sid); if (el) el.value = ''; });
                state.subs.testId = id;
                switchTab('tab-submissions');
                break;
            case 'delete-test':
                deleteTest(id);
                break;
            case 'copy-password': {
                const test = state.tests.find((t) => t.id === id);
                const ok = await copyText(String(test?.data?.access_password || ''));
                flashButton(target, ok ? '<i class="bi bi-check2 text-success"></i>' : '<i class="bi bi-x text-danger"></i>');
                break;
            }
            case 'gen-password': {
                if (!state.editor) break;
                const pw = randomPassword(6);
                state.editor.data.access_password = pw;
                const input = document.getElementById('editor-password');
                if (input) input.value = pw;
                markDirty();
                updateComputed();
                break;
            }
            case 'copy-editor-password': {
                const ok = await copyText(String(state.editor?.data.access_password || ''));
                flashButton(target, ok ? '<i class="bi bi-check2 text-success"></i>' : '<i class="bi bi-x text-danger"></i>');
                break;
            }
            case 'cancel-edit':
                closeEditor();
                break;
            case 'save-test':
                saveTest();
                break;
            case 'add-question': {
                const i = Number(target.dataset.part);
                const part = state.editor?.data.sections.speaking.parts[i];
                if (!part) break;
                part.questions.push({ prompt: '', audio_url: '', prep_seconds: null, answer_seconds: null });
                markDirty();
                rerenderPart(i);
                break;
            }
            case 'remove-question': {
                const i = Number(target.dataset.part);
                const k = Number(target.dataset.q);
                const part = state.editor?.data.sections.speaking.parts[i];
                if (!part) break;
                const q = part.questions[k];
                if ((q?.prompt || q?.audio_url) && !window.confirm(`Xoá câu ${k + 1} của Part ${part.part}?`)) break;
                part.questions.splice(k, 1);
                markDirty();
                rerenderPart(i);
                break;
            }
            case 'add-image-url': {
                const i = Number(target.dataset.part);
                const input = document.querySelector(`[data-image-url-for="${i}"]`);
                const url = safeUrl(input?.value);
                if (!url) {
                    alert('Dán URL ảnh hợp lệ trước khi bấm Thêm.');
                    break;
                }
                state.editor.data.sections.speaking.parts[i].images.push(url);
                markDirty();
                rerenderPart(i);
                break;
            }
            case 'remove-image': {
                const i = Number(target.dataset.part);
                const j = Number(target.dataset.img);
                const part = state.editor?.data.sections.speaking.parts[i];
                if (!part) break;
                part.images.splice(j, 1);
                markDirty();
                rerenderPart(i);
                break;
            }
            case 'clear-media': {
                const path = target.dataset.target;
                if (!state.editor || !path) break;
                setPath(state.editor.data, path, '');
                const field = document.querySelector(`[data-path="${cssEscape(path)}"]`);
                if (field) field.value = '';
                refreshMediaPreview(path, field?.dataset.media || 'audio');
                setMediaStatus(path, 'info', '');
                markDirty();
                updateComputed();
                break;
            }
            case 'reload-submissions':
                state.usersPromise = null;
                state.users = null;
                loadResults(true).catch(() => {});
                showSubmissionsTab();
                break;
            case 'open-submission':
                openSubmission(id);
                break;
            case 'delete-submission':
                deleteSubmission(id);
                break;
            default:
                break;
        }
    }

    function bindEvents() {
        document.addEventListener('click', onActionClick);

        const editorRoot = document.getElementById('editor-root');
        editorRoot?.addEventListener('input', (e) => {
            if (e.target?.type === 'file') return;
            onEditorInput(e);
        });
        editorRoot?.addEventListener('change', (e) => {
            if (e.target?.type === 'file') {
                onFileChosen(e.target);
                return;
            }
            onEditorInput(e);
        });
        editorRoot?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && e.target?.dataset?.imageUrlFor !== undefined) {
                e.preventDefault();
                const btn = document.querySelector(`[data-action="add-image-url"][data-part="${e.target.dataset.imageUrlFor}"]`);
                btn?.click();
            }
        });

        document.getElementById('sub-test-select')?.addEventListener('change', async (e) => {
            state.subs.testId = e.target.value;
            state.subs.classId = '';
            if (state.subs.testId && !state.users && state.results.some((r) => testIdOf(r) === state.subs.testId)) await loadUsers();
            renderSubmissions();
        });
        document.getElementById('sub-class-select')?.addEventListener('change', (e) => { state.subs.classId = e.target.value; renderSubmissions(); });
        const dateInput = document.getElementById('sub-date-input');
        ['change', 'input'].forEach((ev) => dateInput?.addEventListener(ev, (e) => {
            state.subs.date = String(e.target.value || '');
            renderSubmissions();
        }));
        document.getElementById('sub-section-select')?.addEventListener('change', (e) => { state.subs.section = e.target.value; renderSubmissions(); });
        document.getElementById('sub-status-select')?.addEventListener('change', (e) => { state.subs.status = e.target.value; renderSubmissions(); });
        document.getElementById('sub-search-input')?.addEventListener('input', (e) => { state.subs.search = e.target.value; renderSubmissions(); });

        document.getElementById('grade-save-btn')?.addEventListener('click', saveGrade);
        document.getElementById('submission-delete-btn')?.addEventListener('click', () => {
            if (state.detail?.id) deleteSubmission(state.detail.id);
        });

        window.addEventListener('beforeunload', (e) => {
            if (state.editor?.dirty || state.uploading > 0) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
    }

    window.initAptisTestsAdmin = async function () {
        bindEvents();
        await loadTests();
        loadResults().catch((error) => console.warn('Load results error:', error));
        loadEditorOptions();
        const params = new URLSearchParams(window.location.search);
        const editId = params.get('edit');
        if (editId) {
            const test = state.tests.find((t) => t.id === editId);
            if (test) openEditor(test);
        } else if (params.get('tab') === 'submissions') {
            state.subs.testId = params.get('test') || '';
            switchTab('tab-submissions');
        }
    };
})();
