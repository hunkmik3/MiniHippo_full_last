/*
 * TEST KHÓA ÔN (Ôn thi Aptis): danh sách các đợt test admin mở theo lịch.
 * Mỗi đợt → bai_test.html?id=<testId> (nhập mật khẩu, làm Speaking + Writing).
 * docs/APTIS_TEST_SPEC.md
 */
(function () {
    'use strict';

    const AT = window.AptisTest;
    const $ = (id) => document.getElementById(id);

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
        const el = $('tkoState');
        el.className = `alert alert-${type}`;
        el.textContent = message;
        el.classList.toggle('d-none', !message);
    }

    const STATUS = {
        open: { label: 'Đang mở', cls: 'success' },
        upcoming: { label: 'Sắp mở', cls: 'warning' },
        closed: { label: 'Đã đóng', cls: 'secondary' }
    };

    function sectionText(t) {
        const s = t.sections || {};
        const parts = [];
        if (s.listening?.enabled) parts.push(`Listening ${s.listening.minutes}′`);
        if (s.reading?.enabled) parts.push(`Reading ${s.reading.minutes}′`);
        if (s.speaking?.enabled) parts.push(`Speaking ~${Math.max(1, Math.round((s.speaking.total_seconds || 0) / 60))}′`);
        if (s.writing?.enabled) parts.push(`Writing ${s.writing.minutes}′`);
        return parts.join(' · ');
    }

    async function load() {
        setState('Đang tải danh sách đợt test...');
        $('tkoList').innerHTML = '';
        try {
            const data = await AT.fetchJson('/api/practice_sets/test-list?kind=onthi');
            const tests = data.tests || [];
            if (!tests.length) {
                setState('Hiện chưa có đợt TEST KHÓA ÔN nào. Giáo viên sẽ thông báo khi mở đợt test.', 'warning');
                return;
            }
            setState('');
            $('tkoList').innerHTML = tests.map((t) => {
                const st = STATUS[t.status] || STATUS.open;
                const when = [
                    t.opens_at ? `Mở: <strong>${escapeHtml(viTime(t.opens_at))}</strong>` : '',
                    t.closes_at ? `Đóng: <strong>${escapeHtml(viTime(t.closes_at))}</strong>` : ''
                ].filter(Boolean).join('<br>');
                const action = t.status === 'open'
                    ? `<a class="btn btn-primary fw-semibold w-100" href="${AT.hubUrl(t.id)}"><i class="bi bi-box-arrow-in-right me-1"></i>Vào làm bài</a>`
                    : t.status === 'upcoming'
                        ? '<button class="btn btn-outline-secondary w-100" disabled>Chưa đến giờ mở</button>'
                        : `<a class="btn btn-outline-secondary w-100" href="${AT.hubUrl(t.id)}">Xem trạng thái</a>`;
                return `
                    <div class="col-md-6">
                        <div class="card h-100 shadow-sm border-0" style="border-radius:14px;">
                            <div class="card-body d-flex flex-column gap-2">
                                <div class="d-flex justify-content-between align-items-start gap-2">
                                    <h2 class="h5 fw-bold mb-0" style="color:#12307a;">${escapeHtml(t.title)}</h2>
                                    <span class="badge text-bg-${st.cls}">${st.label}</span>
                                </div>
                                <div class="small text-secondary">${when || 'Không giới hạn thời gian mở'}</div>
                                <div class="small"><i class="bi bi-list-check me-1"></i>${escapeHtml(sectionText(t))}</div>
                                ${t.note ? `<div class="small text-secondary">${escapeHtml(t.note)}</div>` : ''}
                                <div class="mt-auto pt-2">${action}</div>
                            </div>
                        </div>
                    </div>`;
            }).join('');
        } catch (error) {
            setState(error.message || 'Không tải được danh sách đợt test.', 'danger');
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('tkoReload')?.addEventListener('click', load);
        load();
    });
})();
