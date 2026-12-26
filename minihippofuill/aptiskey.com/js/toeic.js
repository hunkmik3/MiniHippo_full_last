// Trang đầu TOEIC: bài cần làm (hạn gần nhất trước), từ vựng theo buổi, Làm thêm, Kết quả.
(function () {
    const { esc, api, formatDate, dueText, percent, sessionBadge, openUrl, fail } = window.Toeic;
    const root = document.getElementById('toeicApp');
    const GAME_LABELS = { match: 'Ghép nối', spell: 'Xếp chữ', listen: 'Nghe chọn từ' };
    const VIEWS = ['home', 'lam-them', 'ket-qua'];
    let data = null;

    const time = (value) => (value ? Date.parse(value) : null);

    // Điểm của bài = LẦN LÀM ĐẦU TIÊN (kết quả trả về theo thứ tự thời gian); làm lại chỉ để luyện.
    function buildRows() {
        const now = Date.now();
        return data.assignments.map((row) => {
            const attempts = data.results.filter((result) => result.content_id === row.content_id && result.kind === 'exercise');
            const due = time(row.due_at);
            return {
                ...row,
                attempts,
                first: attempts[0] || null,
                locked: time(row.opens_at) !== null && time(row.opens_at) > now,
                overdue: !attempts.length && !row.is_extra && due !== null && due < now
            };
        });
    }

    // Còn hạn: gần nhất trước → không có hạn → đã quá hạn (mới quá trước).
    function byDeadline(a, b) {
        const rank = (row) => (row.overdue ? [2, -time(row.due_at)] : row.due_at ? [0, time(row.due_at)] : [1, 0]);
        const [ga, ka] = rank(a);
        const [gb, kb] = rank(b);
        return ga - gb || ka - kb || (a.content.session_number || 999) - (b.content.session_number || 999);
    }
    const bySession = (a, b) => (a.content.session_number || 999) - (b.content.session_number || 999);

    const stat = (label, value, danger) => `<div class="vstep-stat-card"><span class="vstep-stat-label">${label}</span>
        <strong class="vstep-stat-value${danger ? ' is-danger' : ''}">${value}</strong><span class="vstep-stat-unit">bài</span></div>`;
    const band = (icon, label, cls = '') => `<div class="vstep-onthi-band ${cls}"><i class="bi ${icon}"></i><span>${label}</span></div>`;
    const empty = (message) => `<p class="toeic-empty">${message}</p>`;

    function deadlineHtml(row) {
        if (row.locked) return `<i class="bi bi-lock me-1"></i>Mở lúc ${esc(formatDate(row.opens_at))}`;
        if (!row.due_at) return 'Không giới hạn thời gian';
        const urgent = time(row.due_at) - Date.now() < 24 * 3600 * 1000;
        return `<i class="bi bi-alarm me-1"></i>Hạn ${esc(formatDate(row.due_at))}
            <strong class="${urgent ? 'text-danger' : 'text-success'}">(${esc(dueText(row.due_at))})</strong>`;
    }

    function exerciseCard(row) {
        const last = row.attempts.at(-1);
        const meta = row.is_extra
            ? (last ? `Lần gần nhất đúng ${percent(last.correct, last.total)}%` : 'Chưa làm')
            : deadlineHtml(row);
        const action = row.locked
            ? '<button type="button" class="btn btn-secondary" disabled>Chưa mở</button>'
            : `<a class="btn ${last ? 'btn-outline-primary' : 'btn-primary'}" href="${openUrl(row)}">${last ? 'Xem / làm lại' : 'Làm bài'}</a>`;
        return `<article class="toeic-task${row.overdue ? ' is-overdue' : ''}">
            <div class="toeic-task-main">
                <h2>${sessionBadge(row.content.session_number)}${esc(row.content.title)}</h2>
                <p>${row.content.item_count} câu · ${meta}</p>
            </div>${action}</article>`;
    }

    function vocabCard(row) {
        const best = Object.entries(GAME_LABELS).map(([game, label]) => {
            const scores = data.results.filter((result) => result.content_id === row.content_id && result.kind === game)
                .map((result) => percent(result.correct, result.total));
            return `<span class="${scores.length ? 'is-done' : ''}">${label} ${scores.length ? `${Math.max(...scores)}%` : '–'}</span>`;
        }).join('');
        return `<a class="toeic-vocab-card" href="${openUrl(row)}">
            <span class="toeic-vocab-number">${row.content.session_number || '<i class="bi bi-book"></i>'}</span>
            <strong>${row.content.session_number ? `Buổi ${row.content.session_number}: ` : ''}${esc(row.content.title)}</strong>
            <small>${row.content.item_count} từ</small>
            <span class="toeic-vocab-games">${best}</span></a>`;
    }

    function headHtml(rows) {
        const required = rows.filter((row) => !row.is_extra);
        const done = required.filter((row) => row.first);
        const onTime = done.filter((row) => !row.first.is_late).length;
        const value = percent(onTime, required.length);
        const badge = data.preview
            ? '<span class="badge text-bg-warning">Chế độ xem thử của giáo viên, bài làm không được lưu</span> <a class="ms-2" href="admin_toeic.html">Trang quản lý TOEIC</a>'
            : data.class ? `<span class="badge text-bg-light border">Lớp ${esc(data.class.title)}${data.class.teacher_name ? ` · ${esc(data.class.teacher_name)}` : ''}</span>` : '';
        return `<div class="vstep-onthi-head">
                <div>
                    <h1 class="vstep-onthi-title">BÀI TẬP VỀ NHÀ TOEIC</h1>
                    <div class="mt-2">${badge}</div>
                </div>
            </div>
            <div class="vstep-progress-wrap">
                <div class="vstep-progress-head">
                    <span class="vstep-progress-badge">${value}%</span>
                    <span class="vstep-progress-label">Làm đúng hạn</span>
                    <span class="vstep-progress-count">${onTime}/${required.length} bài</span>
                </div>
                <div class="toeic-progress"><span style="width:${value}%"></span></div>
            </div>
            <div class="vstep-onthi-stats">
                ${stat('CHƯA LÀM', required.filter((row) => !row.first && !row.overdue).length)}
                ${stat('TRỄ HẠN', required.filter((row) => row.overdue).length, true)}
                ${stat('ĐÃ NỘP', done.length)}
            </div>`;
    }

    function homeView(rows, vocab) {
        const todo = rows.filter((row) => !row.is_extra && !row.first).sort(byDeadline);
        const nothing = rows.some((row) => !row.is_extra) ? 'Bạn đã làm hết bài được giao.' : 'Chưa có bài tập nào được giao.';
        return `${headHtml(rows)}
            ${band('bi-pencil-square', 'BÀI CẦN LÀM')}
            ${todo.length ? `<div class="toeic-tasks">${todo.map(exerciseCard).join('')}</div>` : empty(nothing)}
            ${band('bi-journal-bookmark', 'TỪ VỰNG THEO BUỔI', 'mt-4')}
            ${vocab.length ? `<div class="toeic-vocab-grid">${vocab.map(vocabCard).join('')}</div>` : empty('Chưa có bộ từ vựng nào.')}`;
    }

    function extraView(rows) {
        const extra = rows.filter((row) => row.is_extra).sort(bySession);
        return `<h1 class="vstep-onthi-title">LÀM THÊM</h1>
            <p class="text-secondary">Bài tập tương tự để luyện thêm, không có deadline và không tính vào tỷ lệ đúng.</p>
            ${extra.length ? `<div class="toeic-tasks">${extra.map(exerciseCard).join('')}</div>` : empty('Chưa có bài làm thêm nào.')}`;
    }

    function resultView(rows) {
        const done = rows.filter((row) => !row.is_extra && row.first).sort((a, b) => time(b.first.submitted_at) - time(a.first.submitted_at));
        const average = done.length
            ? Math.round(done.reduce((sum, row) => sum + percent(row.first.correct, row.first.total), 0) / done.length) : 0;
        return `<h1 class="vstep-onthi-title">KẾT QUẢ</h1>
            <p class="text-secondary">${done.length ? `Trung bình đúng <strong>${average}%</strong> trên ${done.length} bài. ` : ''}Tỷ lệ đúng tính theo lần làm đầu tiên.</p>
            ${done.length ? `<div class="toeic-tasks">${done.map((row) => {
                const value = percent(row.first.correct, row.first.total);
                return `<article class="toeic-task">
                    <div class="toeic-score ${value >= 80 ? 'is-high' : value >= 50 ? 'is-mid' : 'is-low'}">${value}%</div>
                    <div class="toeic-task-main">
                        <h2>${sessionBadge(row.content.session_number)}${esc(row.content.title)}</h2>
                        <p>Đúng ${row.first.correct}/${row.first.total} câu · Nộp ${esc(formatDate(row.first.submitted_at))}
                            ${row.first.is_late ? '<span class="badge text-bg-danger">Nộp trễ</span>' : ''}
                            ${row.attempts.length > 1 ? ` · Đã làm ${row.attempts.length} lần` : ''}</p>
                    </div>
                    <a class="btn btn-outline-primary" href="toeic_exercise.html?assignment=${row.id}&result=${row.first.id}">Xem lại</a>
                </article>`;
            }).join('')}</div>` : empty('Bạn chưa nộp bài nào.')}`;
    }

    function render() {
        const hash = window.location.hash.slice(1);
        const view = VIEWS.includes(hash) ? hash : 'home';
        document.querySelectorAll('[data-toeic-view]').forEach((link) => link.classList.toggle('active', link.dataset.toeicView === view));
        if (!data) return;
        let html;
        if (!data.preview && !data.class) {
            html = `<h1 class="vstep-onthi-title">BÀI TẬP VỀ NHÀ TOEIC</h1>${empty('Tài khoản của bạn chưa được xếp lớp. Bạn liên hệ giáo viên để được thêm vào lớp nhé.')}`;
        } else {
            const all = buildRows();
            const rows = all.filter((row) => row.content.kind === 'exercise');
            const vocab = all.filter((row) => row.content.kind === 'vocab' && !row.locked).sort(bySession);
            html = view === 'lam-them' ? extraView(rows) : view === 'ket-qua' ? resultView(rows) : homeView(rows, vocab);
        }
        root.innerHTML = `<section class="vstep-onthi-dashboard">${html}</section>`;
    }

    async function load() {
        try {
            data = await api('learn/home');
            render();
        } catch (error) {
            fail(root, error);
        }
    }

    window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
    // Quay lại bằng nút Back của trình duyệt: tải lại để thấy bài vừa nộp.
    window.addEventListener('pageshow', (event) => { if (event.persisted) load(); });
    render();
    load();
})();
