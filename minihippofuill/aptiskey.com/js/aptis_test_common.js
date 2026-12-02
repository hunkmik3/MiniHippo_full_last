/*
 * Dùng chung cho bài test Aptis (TEST CUỐI KHÓA / TEST KHÓA ÔN) — docs/APTIS_TEST_SPEC.md.
 * window.AptisTest:
 *   testIdFromUrl()                 → testId (?test=… hoặc ?id=… trên trang hub) | ''
 *   isTestMode()                    → URL có ?test=
 *   hubUrl(testId)                  → 'bai_test.html?id=…'
 *   getUnlock(testId) / saveUnlock(testId, payload) / clearUnlock(testId)
 *   requireUnlock(testId)           → unlock | null (đã chuyển về hub nhập mật khẩu)
 *   sectionConfig(unlock, key)      → data.sections[key]
 *   startTimer({ testId, section, minutes, el, onExpire, onTick }) → { stop, remaining }
 *       Mốc hết giờ lưu localStorage (tải lại trang không được thêm giờ). Hết giờ → onExpire().
 *   clearTimer(testId, section)
 *   submitMeta(unlock, section)     → metadata gắn vào bài nộp (submission_kind, test_id, test_token…)
 *   markSubmitted(testId, section) / isSubmittedLocally(testId, section)
 *   showBanner(unlock, sectionLabel) → dải tiêu đề nhỏ "Bài test … · Listening"
 *   fetchJson(url, options)         → fetch kèm Authorization + thiết bị, ném Error(message)
 */
(function () {
    'use strict';

    const UNLOCK_PREFIX = 'aptis_test_unlock_';
    const SECTION_LABELS = { listening: 'Listening', reading: 'Reading', speaking: 'Speaking', writing: 'Writing' };
    const CLOSE_GRACE_MS = 30 * 60 * 1000; // khớp APTIS_TEST_CLOSE_GRACE_MS ở server (submit.js)

    function query() {
        try { return new URLSearchParams(window.location.search); } catch { return new URLSearchParams(); }
    }

    function testIdFromUrl() {
        const q = query();
        return String(q.get('test') || q.get('id') || '').trim();
    }

    function isTestMode() {
        return Boolean(String(query().get('test') || '').trim());
    }

    function hubUrl(testId) {
        return `bai_test.html?id=${encodeURIComponent(testId || '')}`;
    }

    function currentUserId() {
        try {
            const u = typeof getCurrentUser === 'function' ? getCurrentUser() : JSON.parse(localStorage.getItem('auth_user') || 'null');
            return String(u?.id || 'guest');
        } catch { return 'guest'; }
    }

    function getUnlock(testId) {
        if (!testId) return null;
        try {
            const raw = sessionStorage.getItem(UNLOCK_PREFIX + testId);
            if (!raw) return null;
            const data = JSON.parse(raw);
            const exp = Date.parse(data?.expires_at || '');
            if (!data?.token || !data?.test || (Number.isFinite(exp) && exp < Date.now())) {
                sessionStorage.removeItem(UNLOCK_PREFIX + testId);
                return null;
            }
            return data;
        } catch { return null; }
    }

    function saveUnlock(testId, payload) {
        try { sessionStorage.setItem(UNLOCK_PREFIX + testId, JSON.stringify(payload)); } catch { /* ignore */ }
    }

    function clearUnlock(testId) {
        try { sessionStorage.removeItem(UNLOCK_PREFIX + testId); } catch { /* ignore */ }
    }

    function requireUnlock(testId) {
        const unlock = getUnlock(testId);
        if (unlock) return unlock;
        window.location.replace(hubUrl(testId));
        return null;
    }

    function sectionConfig(unlock, key) {
        return unlock?.test?.data?.sections?.[key] || null;
    }

    function storageKey(kind, testId, section) {
        return `aptis_test_${kind}_${testId}_${section}_${currentUserId()}`;
    }

    function formatClock(seconds) {
        const s = Math.max(0, Math.floor(seconds));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const r = s % 60;
        const mm = String(m).padStart(2, '0');
        const ss = String(r).padStart(2, '0');
        return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
    }

    function startTimer({ testId, section, minutes, el, onExpire, onTick }) {
        const key = storageKey('deadline', testId, section);
        let deadline = Number(localStorage.getItem(key));
        if (!Number.isFinite(deadline) || deadline <= 0) {
            deadline = Date.now() + Math.max(1, Number(minutes) || 1) * 60 * 1000;
            try { localStorage.setItem(key, String(deadline)); } catch { /* ignore */ }
        }
        // Không cho đồng hồ chạy quá giờ đóng bài: server chỉ nhận bài tới closes_at + 30′,
        // vào muộn mà làm đủ giờ thì nộp sẽ bị từ chối và mất bài → cắt bớt (chừa 5′ để nộp).
        const closesAt = Date.parse(getUnlock(testId)?.test?.closes_at || '');
        if (Number.isFinite(closesAt)) deadline = Math.min(deadline, closesAt + CLOSE_GRACE_MS - 5 * 60 * 1000);
        let fired = false;
        let interval = null;
        const tick = () => {
            const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
            if (el) {
                el.textContent = formatClock(remaining);
                el.classList.toggle('text-warning', remaining <= 300 && remaining > 60);
                el.classList.toggle('text-danger', remaining <= 60);
            }
            if (typeof onTick === 'function') onTick(remaining);
            if (remaining <= 0 && !fired) {
                fired = true;
                clearInterval(interval);
                if (typeof onExpire === 'function') onExpire();
            }
        };
        interval = setInterval(tick, 500);
        tick();
        return {
            stop() { clearInterval(interval); },
            remaining() { return Math.max(0, Math.round((deadline - Date.now()) / 1000)); },
            deadline
        };
    }

    function clearTimer(testId, section) {
        try { localStorage.removeItem(storageKey('deadline', testId, section)); } catch { /* ignore */ }
    }

    function clientSubmissionId(testId, section) {
        const key = storageKey('submission', testId, section);
        let id = localStorage.getItem(key);
        if (!id) {
            id = `aptis-test-${testId.slice(0, 8)}-${section}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            try { localStorage.setItem(key, id); } catch { /* ignore */ }
        }
        return id;
    }

    function submitMeta(unlock, section) {
        const test = unlock?.test || {};
        return {
            submission_kind: 'aptis_test',
            test_id: test.id,
            test_kind: test.test_kind,
            test_title: test.title,
            test_section: section,
            test_token: unlock?.token || '',
            // Band của lớp (B1/B2) — KHÔNG ghi vào metadata.band vì đó là band giáo viên chấm.
            test_band: test.band || undefined,
            client_submission_id: clientSubmissionId(test.id, section)
        };
    }

    function markSubmitted(testId, section) {
        try {
            localStorage.setItem(storageKey('done', testId, section), String(Date.now()));
            localStorage.removeItem(storageKey('pending', testId, section));
            localStorage.removeItem(storageKey('draft', testId, section));
        } catch { /* ignore */ }
        clearTimer(testId, section);
    }

    // Admin xoá bài nộp (cho làm lại) → gỡ cờ "đã nộp" + mã lượt nộp cũ trên máy này.
    function clearSubmitted(testId, section) {
        try {
            localStorage.removeItem(storageKey('done', testId, section));
            localStorage.removeItem(storageKey('submission', testId, section));
        } catch { /* ignore */ }
    }

    // Bài đã làm xong nhưng gửi chưa thành công (mất mạng…) → giữ lại để gửi lại,
    // tránh trường hợp HV tải lại trang rồi bị nộp tự động bài trắng.
    function savePending(testId, section, payload) {
        try { localStorage.setItem(storageKey('pending', testId, section), JSON.stringify(payload)); } catch { /* ignore */ }
    }

    function getPending(testId, section) {
        try { return JSON.parse(localStorage.getItem(storageKey('pending', testId, section)) || 'null'); } catch { return null; }
    }

    // Trang phần thi gọi lúc mở: còn bài chờ gửi → về hub để hub gửi lại.
    function redirectIfPending(testId, section) {
        if (!getPending(testId, section)) return false;
        window.location.replace(hubUrl(testId));
        return true;
    }

    // Bản nháp (vd. bài Writing đang gõ) — giữ qua tải lại trang.
    function saveDraft(testId, section, data) {
        try { localStorage.setItem(storageKey('draft', testId, section), JSON.stringify({ at: Date.now(), data })); } catch { /* ignore */ }
    }

    function getDraft(testId, section) {
        try { return JSON.parse(localStorage.getItem(storageKey('draft', testId, section)) || 'null')?.data ?? null; } catch { return null; }
    }

    function isSubmittedLocally(testId, section) {
        try { return Boolean(localStorage.getItem(storageKey('done', testId, section))); } catch { return false; }
    }

    // HV đang làm dở bài test (đã mở khoá trong phiên, phần này chưa nộp) mà mở chính bộ đề
    // đó ở chế độ luyện tập (vd. tự xoá "&test=" trên URL để xem đáp án) → trả testId để
    // trang chuyển về chế độ test.
    function activeTestForSet(section, setId) {
        if (!setId) return '';
        try {
            for (let i = 0; i < sessionStorage.length; i += 1) {
                const key = sessionStorage.key(i) || '';
                if (!key.startsWith(UNLOCK_PREFIX)) continue;
                const testId = key.slice(UNLOCK_PREFIX.length);
                const unlock = getUnlock(testId);
                const sec = sectionConfig(unlock, section);
                if (!sec || sec.enabled === false || String(sec.set_id || '') !== String(setId)) continue;
                const closesAt = Date.parse(unlock.test?.closes_at || '');
                if (Number.isFinite(closesAt) && Date.now() > closesAt + CLOSE_GRACE_MS) continue;
                if (!isSubmittedLocally(testId, section)) return testId;
            }
        } catch { /* ignore */ }
        return '';
    }

    // Hỏi server phần này đã có bài nộp chưa (HV đổi máy → cờ localStorage không có).
    // Lỗi mạng → coi như chưa nộp (server vẫn chặn nộp trùng bằng 409).
    async function checkSubmittedOnServer(testId, section) {
        try {
            const data = await fetchJson('/api/practice_results/my-list?submissionKind=aptis_test&limit=300');
            const hit = (data.results || []).some((r) => {
                const md = r.metadata || {};
                return String(md.test_id) === String(testId) && String(md.test_section) === String(section);
            });
            if (hit) markSubmitted(testId, section);
            return hit;
        } catch { return false; }
    }

    function showBanner(unlock, sectionLabel) {
        if (!unlock?.test || document.getElementById('aptisTestBanner')) return;
        const bar = document.createElement('div');
        bar.id = 'aptisTestBanner';
        bar.setAttribute('role', 'status');
        bar.style.cssText = 'background:#1f3a68;color:#fff;font-weight:600;font-size:14px;padding:6px 14px;'
            + 'display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;position:relative;z-index:1050;';
        const title = document.createElement('span');
        title.textContent = `${unlock.test.title || 'Bài test'} · ${sectionLabel || ''}`;
        const back = document.createElement('a');
        back.href = hubUrl(unlock.test.id);
        back.textContent = 'Về danh sách phần thi';
        back.style.cssText = 'color:#ffd666;font-weight:600;text-decoration:underline;';
        const sectionKey = Object.keys(SECTION_LABELS).find((k) => SECTION_LABELS[k] === sectionLabel) || '';
        back.addEventListener('click', (event) => {
            // Đã nộp xong phần này → quay lại thoải mái, không cần hỏi.
            if (sectionKey && isSubmittedLocally(unlock.test.id, sectionKey)) return;
            if (!window.confirm('Rời phần thi? Đồng hồ vẫn tiếp tục chạy, bài chưa nộp sẽ không được lưu.')) event.preventDefault();
        });
        bar.append(title, back);
        document.body.insertBefore(bar, document.body.firstChild);
    }

    function authHeaders(extra) {
        const headers = { ...(extra || {}) };
        const token = typeof getAuthToken === 'function' ? getAuthToken() : localStorage.getItem('auth_token');
        if (token) headers.Authorization = `Bearer ${token}`;
        return typeof buildDeviceHeaders === 'function' ? buildDeviceHeaders(headers) : headers;
    }

    async function fetchJson(url, options) {
        const opts = options || {};
        const response = await fetch(url, { ...opts, headers: authHeaders(opts.headers) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = new Error(data.error || `Lỗi ${response.status}`);
            error.status = response.status;
            error.data = data;
            throw error;
        }
        return data;
    }

    window.AptisTest = {
        SECTION_LABELS,
        testIdFromUrl,
        isTestMode,
        hubUrl,
        getUnlock,
        saveUnlock,
        clearUnlock,
        requireUnlock,
        sectionConfig,
        startTimer,
        clearTimer,
        formatClock,
        submitMeta,
        markSubmitted,
        isSubmittedLocally,
        clearSubmitted,
        savePending,
        getPending,
        redirectIfPending,
        saveDraft,
        getDraft,
        checkSubmittedOnServer,
        activeTestForSet,
        showBanner,
        fetchJson,
        authHeaders
    };
})();
