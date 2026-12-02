/*
 * Trang hub bài test Aptis: bai_test.html?id=<testId>  (docs/APTIS_TEST_SPEC.md)
 * - Tải tóm tắt bài (test-list), hiện lịch + trạng thái.
 * - Chưa mở khoá → ô nhập mật khẩu → POST test-unlock → lưu sessionStorage.
 * - Đã mở khoá → danh sách phần thi (Listening / Reading / Speaking / Writing) kèm trạng thái
 *   "Chưa làm / Đang làm (còn mm:ss) / Đã nộp" và nút vào từng phần.
 */
(function () {
    'use strict';

    const AT = window.AptisTest;
    const testId = AT.testIdFromUrl();
    const ORDER = ['listening', 'reading', 'speaking', 'writing'];
    const ICONS = { listening: 'bi-headphones', reading: 'bi-book', speaking: 'bi-mic', writing: 'bi-pencil-square' };
    const $ = (id) => document.getElementById(id);
    let summary = null;
    let refreshTimer = null;

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function viTime(iso) {
        const t = Date.parse(iso || '');
        return Number.isFinite(t)
            ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })
            : '';
    }

    function setState(message, type = 'info') {
        const el = $('btState');
        el.className = `alert alert-${type}`;
        el.innerHTML = message;
        el.classList.toggle('d-none', !message);
    }

    function currentUser() {
        try { return typeof getCurrentUser === 'function' ? getCurrentUser() : null; } catch { return null; }
    }

    function isClassroomUser() {
        const u = currentUser() || {};
        const course = String(u.course || '').toLowerCase();
        return course === 'lớp học' || String(u.learningProgram || '').toLowerCase() === 'classroom';
    }

    function setupBackLink(kind) {
        const toClass = kind === 'final' || isClassroomUser();
        const href = toClass ? 'lop_hoc.html' : 'test_khoa_on.html';
        $('btBackLink').href = href;
        $('btHomeLink').href = toClass ? 'lop_hoc.html' : 'home.html';
        $('btBackLabel').textContent = toClass ? 'Về Lớp học' : 'Về danh sách TEST KHÓA ÔN';
    }

    function statusBadge(status, enabled) {
        const el = $('btStatus');
        const map = { open: ['bt-badge-open', 'Đang mở'], upcoming: ['bt-badge-upcoming', 'Sắp mở'], closed: ['bt-badge-closed', 'Đã đóng'] };
        const [cls, label] = enabled === false ? ['bt-badge-closed', 'Đang tắt'] : (map[status] || map.open);
        el.className = `bt-badge ${cls}`;
        el.textContent = label;
    }

    function sectionTime(key, sec) {
        if (key === 'speaking') {
            const minutes = Math.max(1, Math.round((Number(sec.total_seconds) || 0) / 60));
            return `${sec.question_count || 0} câu · khoảng ${minutes} phút`;
        }
        return `${Number(sec.minutes) || 0} phút`;
    }

    async function loadSubmitted() {
        const done = {};
        try {
            const data = await AT.fetchJson('/api/practice_results/my-list?submissionKind=aptis_test&limit=300');
            (data.results || []).forEach((r) => {
                const md = r.metadata || {};
                if (String(md.test_id) === String(testId) && md.test_section && !done[md.test_section]) {
                    done[md.test_section] = r.submitted_at || r.created_at || true;
                    // Đồng bộ cờ "đã nộp" về máy này (HV đổi máy/trình duyệt) để trang
                    // phần thi chặn làm lại ngay từ đầu thay vì làm xong mới báo trùng.
                    if (!AT.isSubmittedLocally(testId, md.test_section)) AT.markSubmitted(testId, md.test_section);
                }
            });
            // Server không có bài nộp nhưng máy còn cờ "đã nộp" → admin đã xoá bài để
            // cho làm lại → gỡ cờ để HV vào làm được.
            ORDER.forEach((key) => {
                if (!done[key] && AT.isSubmittedLocally(testId, key)) AT.clearSubmitted(testId, key);
            });
        } catch (error) {
            console.warn('Không tải được trạng thái bài đã nộp:', error.message);
        }
        return done;
    }

    // Bài đã làm xong nhưng lần gửi trước lỗi (mất mạng / đóng trang) → gửi lại từ hub.
    // Trả { key: 'lỗi' } cho các phần vẫn chưa gửi được.
    async function resendPending(unlock, done) {
        const failed = {};
        for (const key of ORDER) {
            const payload = AT.getPending(testId, key);
            if (!payload) continue;
            if (done[key]) { AT.markSubmitted(testId, key); continue; }
            try {
                const body = { ...payload, metadata: { ...(payload.metadata || {}), test_token: unlock?.token || payload.metadata?.test_token || '' } };
                await AT.fetchJson('/api/practice_results/submit', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                });
                AT.markSubmitted(testId, key);
                done[key] = new Date().toISOString();
            } catch (error) {
                if (error.status === 409) {
                    AT.markSubmitted(testId, key);
                    done[key] = true;
                } else {
                    failed[key] = error.message || 'Lỗi mạng';
                }
            }
        }
        return failed;
    }

    function remainingSeconds(section) {
        // Mốc hết giờ do AptisTest.startTimer lưu (cùng khoá) — để hiện "còn mm:ss".
        try {
            const user = currentUser();
            const key = `aptis_test_deadline_${testId}_${section}_${String(user?.id || 'guest')}`;
            const deadline = Number(localStorage.getItem(key));
            if (!Number.isFinite(deadline) || deadline <= 0) return null;
            return Math.max(0, Math.round((deadline - Date.now()) / 1000));
        } catch { return null; }
    }

    function sectionUrl(key, unlock) {
        const sec = AT.sectionConfig(unlock, key) || {};
        const t = encodeURIComponent(testId);
        if (key === 'listening') return `listening_bode_set.html?set=${encodeURIComponent(sec.set_id)}&test=${t}`;
        if (key === 'reading') return `reading_bode_set.html?set=${encodeURIComponent(sec.set_id)}&test=${t}`;
        if (key === 'writing') return `writing_question.html?lesson=${encodeURIComponent(sec.lesson)}&test=${t}`;
        return `test_speaking.html?test=${t}`;
    }

    async function renderSections(unlock) {
        $('btUnlockForm').classList.add('d-none');
        $('btSections').classList.remove('d-none');
        const sections = summary.sections || {};
        const keys = ORDER.filter((k) => sections[k]?.enabled);
        if (!keys.length) {
            $('btSectionList').innerHTML = '<div class="alert alert-warning mb-0">Bài test chưa có phần thi nào. Vui lòng liên hệ giáo viên.</div>';
            return;
        }
        const done = await loadSubmitted();
        const pendingFailed = await resendPending(unlock, done);
        const closed = summary.status === 'closed';
        $('btSectionList').innerHTML = keys.map((key) => {
            const sec = sections[key];
            const submittedAt = done[key];
            const remaining = remainingSeconds(key);
            let status = '<span class="text-secondary">Chưa làm</span>';
            let button = `<button type="button" class="btn btn-primary fw-semibold" data-start="${key}">Bắt đầu</button>`;
            if (submittedAt) {
                status = `<span class="text-success fw-semibold"><i class="bi bi-check-circle-fill me-1"></i>Đã nộp${typeof submittedAt === 'string' ? ' lúc ' + escapeHtml(viTime(submittedAt)) : ''}</span>`;
                button = '<button type="button" class="btn btn-outline-secondary" disabled>Đã nộp</button>';
            } else if (pendingFailed[key]) {
                status = `<span class="text-danger fw-semibold"><i class="bi bi-exclamation-triangle-fill me-1"></i>Bài đã làm xong nhưng chưa gửi được (${escapeHtml(pendingFailed[key])})</span>`;
                button = '<button type="button" class="btn btn-danger fw-semibold" data-resend="1">Gửi lại</button>';
            } else if (remaining !== null && remaining > 0) {
                status = `<span class="text-warning fw-semibold"><i class="bi bi-hourglass-split me-1"></i>Đang làm — còn ${AT.formatClock(remaining)}</span>`;
                button = `<button type="button" class="btn btn-warning fw-semibold" data-start="${key}" data-resume="1">Tiếp tục</button>`;
            } else if (remaining === 0) {
                status = '<span class="text-danger fw-semibold">Hết giờ — vào để nộp bài</span>';
                button = `<button type="button" class="btn btn-danger fw-semibold" data-start="${key}" data-resume="1">Nộp bài</button>`;
            } else if (closed) {
                button = '<button type="button" class="btn btn-outline-secondary" disabled>Đã đóng</button>';
            }
            return `
                <div class="bt-section${submittedAt ? ' is-done' : ''}">
                    <div class="bt-section-icon bt-ic-${key}"><i class="bi ${ICONS[key]}"></i></div>
                    <div class="bt-section-body">
                        <div class="bt-section-name">${AT.SECTION_LABELS[key]}</div>
                        <div class="small text-secondary">${escapeHtml(sectionTime(key, sec))}</div>
                        <div class="small mt-1">${status}</div>
                    </div>
                    <div>${button}</div>
                </div>`;
        }).join('');
        const doneCount = keys.filter((k) => done[k]).length;
        $('btAllDone').textContent = doneCount === keys.length
            ? 'Bạn đã nộp tất cả các phần. Kết quả sẽ được giáo viên thông báo.'
            : `Đã nộp ${doneCount}/${keys.length} phần.`;

        $('btSectionList').querySelectorAll('[data-resend]').forEach((btn) => {
            btn.addEventListener('click', () => {
                btn.disabled = true;
                btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Đang gửi...';
                renderSections(unlock);
            });
        });

        $('btSectionList').querySelectorAll('[data-start]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.start;
                const sec = sections[key];
                if (!btn.dataset.resume) {
                    // Vào muộn sát giờ đóng → thời gian làm bị cắt (xem AptisTest.startTimer).
                    let lateNote = '';
                    const closesAt = Date.parse(summary.closes_at || '');
                    const needMinutes = key === 'speaking' ? Math.ceil((Number(sec.total_seconds) || 0) / 60) : Number(sec.minutes) || 0;
                    if (Number.isFinite(closesAt)) {
                        const leftMinutes = Math.floor((closesAt + 25 * 60 * 1000 - Date.now()) / 60000);
                        if (leftMinutes < needMinutes) lateNote = `\n\nLƯU Ý: bài test sắp đóng — bạn chỉ còn khoảng ${Math.max(0, leftMinutes)} phút để làm phần này.`;
                    }
                    const ok = window.confirm(`Bắt đầu phần ${AT.SECTION_LABELS[key]} (${sectionTime(key, sec)})?\n\nĐồng hồ chạy ngay khi vào và không dừng lại. Hết giờ bài sẽ được nộp tự động.${lateNote}`);
                    if (!ok) return;
                }
                window.location.href = sectionUrl(key, unlock);
            });
        });

        clearInterval(refreshTimer);
        if (keys.some((k) => !done[k] && remainingSeconds(k) !== null)) {
            refreshTimer = setInterval(() => renderSections(unlock), 15000);
        }
    }

    function showUnlockForm() {
        $('btSections').classList.add('d-none');
        $('btUnlockForm').classList.remove('d-none');
        setTimeout(() => $('btPassword').focus(), 50);
    }

    async function unlock(password) {
        const btn = $('btUnlockBtn');
        const errorEl = $('btUnlockError');
        errorEl.classList.add('d-none');
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Đang mở...';
        try {
            const data = await AT.fetchJson('/api/practice_sets/test-unlock', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: testId, password })
            });
            const payload = { token: data.token, expires_at: data.expires_at, test: data.test };
            AT.saveUnlock(testId, payload);
            await renderSections(payload);
        } catch (error) {
            errorEl.textContent = error.message || 'Không mở được bài test.';
            errorEl.classList.remove('d-none');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Vào bài test';
        }
    }

    async function init() {
        if (!testId) {
            setState('Thiếu mã bài test. Vui lòng vào lại từ trang Lớp học hoặc TEST KHÓA ÔN.', 'warning');
            return;
        }
        if (typeof requireAuth === 'function') {
            const ok = await requireAuth();
            if (!ok) return;
        }
        try {
            const data = await AT.fetchJson('/api/practice_sets/test-list');
            summary = (data.tests || []).find((t) => String(t.id) === String(testId)) || null;
        } catch (error) {
            setState(escapeHtml(error.message || 'Không tải được bài test.'), 'danger');
            return;
        }
        if (!summary) {
            setState('Không tìm thấy bài test, hoặc bài test không dành cho tài khoản của bạn.', 'warning');
            setupBackLink('');
            return;
        }
        setupBackLink(summary.test_kind);
        document.title = `${summary.title} - Mini Hippo`;
        $('btKind').textContent = summary.test_kind === 'final'
            ? `Lớp học${summary.band ? ' · Band ' + summary.band : ''}`
            : 'TEST KHÓA ÔN';
        $('btTitle').textContent = summary.title;
        const schedule = [
            summary.opens_at ? `Mở lúc ${viTime(summary.opens_at)}` : '',
            summary.closes_at ? `Đóng lúc ${viTime(summary.closes_at)}` : ''
        ].filter(Boolean).join(' · ');
        $('btSchedule').textContent = schedule;
        $('btNote').textContent = summary.note || '';
        $('btNote').classList.toggle('d-none', !summary.note);
        statusBadge(summary.status, summary.enabled);
        setState('');
        $('btMain').classList.remove('d-none');

        const existing = AT.getUnlock(testId);
        if (existing) {
            await renderSections(existing);
            return;
        }
        if (summary.status === 'upcoming') {
            setState(`Bài test sẽ mở lúc <strong>${escapeHtml(viTime(summary.opens_at))}</strong>. Vui lòng quay lại sau.`, 'warning');
            return;
        }
        if (summary.status === 'closed') {
            setState(`Bài test đã đóng lúc <strong>${escapeHtml(viTime(summary.closes_at))}</strong>.`, 'secondary');
            return;
        }
        const user = currentUser();
        if (user && String(user.role || '').toLowerCase() === 'admin') {
            await unlock('');   // admin không cần mật khẩu
            return;
        }
        showUnlockForm();
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('btUnlockForm').addEventListener('submit', (event) => {
            event.preventDefault();
            const password = $('btPassword').value.trim();
            if (password) unlock(password);
        });
        init();
    });
})();
