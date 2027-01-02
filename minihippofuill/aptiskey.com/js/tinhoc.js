// Trang học viên Tin học: chọn trường → Học tập, Luyện thi, Bảng xếp hạng, Lịch sử của tôi.
(async function () {
    if (!(await requireAuth())) return;
    const { esc, formatDate, percent, api, SCHOOL_NAMES, topbar, number, score, scoreClass, duration, picture, questionHtml, pickedOf, fail, draft } = window.Tinhoc;
    const root = document.getElementById('thApp');
    const userId = getCurrentUser()?.id || '';
    const BANK_KEY = `mh_tinhoc_bank:${userId}`;
    const TABS = {
        'hoc-tap': { label: 'Học tập', icon: 'bi-book', render: renderStudy },
        'luyen-thi': { label: 'Luyện thi', icon: 'bi-stopwatch', render: renderPractice },
        'xep-hang': { label: 'Bảng xếp hạng', icon: 'bi-trophy', render: renderRanking },
        'lich-su': { label: 'Lịch sử của tôi', icon: 'bi-clock-history', render: renderHistory }
    };
    const RANGES = { week: 'Tuần này', month: 'Tháng này', all: 'Tất cả' };

    let schools = [];
    let banks = [];
    let bank = null;
    let range = 'week';
    let ticket = 0; // mỗi lần đổi màn hình tăng 1: dữ liệu tải xong trễ của màn hình cũ thì bỏ

    const choiceCount = (item) => item.chapters.reduce((sum, chapter) => sum + chapter.choice, 0);
    const spinner = '<p class="th-loading">Đang tải...</p>';

    // ---------- Chọn trường ----------
    function renderPicker() {
        topbar();
        document.title = 'Chọn trường - Tin học Mini Hippo';
        root.innerHTML = `<section class="th-picker"><h1>Bạn đang ôn theo trường nào?</h1>
            <p>Mỗi trường có bộ câu hỏi riêng. Bạn có thể đổi trường bất cứ lúc nào.</p>
            <div class="th-schools">${schools.map((school) => {
                const ready = banks.filter((item) => item.school === school);
                const count = ready.reduce((sum, item) => sum + choiceCount(item), 0);
                return `<button type="button" class="th-school ${bank?.school === school ? 'is-current' : ''}" data-school="${esc(school)}" ${ready.length ? '' : 'disabled'}>
                    <strong>${esc(school)}</strong><span>${esc(SCHOOL_NAMES[school] || '')}</span><small>${ready.length ? `${number(count)} câu hỏi` : 'Sắp có'}</small></button>`;
            }).join('')}</div></section>`;
    }

    function pickBank(next) {
        bank = next;
        localStorage.setItem(BANK_KEY, bank.id);
    }

    // ---------- Khung trang: tên trường + 4 mục ----------
    function frame(tab) {
        topbar(schools.length > 1 ? '<a class="th-btn is-amber" href="#chon-truong"><i class="bi bi-arrow-left-right" aria-hidden="true"></i><span>Đổi trường</span></a>' : '');
        document.title = `${TABS[tab].label} - Tin học ${bank.school}`;
        const siblings = banks.filter((item) => item.school === bank.school);
        root.innerHTML = `<header class="th-head"><div><h1>Lý thuyết Tin học ${esc(bank.school)}</h1><p>${esc(SCHOOL_NAMES[bank.school] || '')}</p></div>
                ${siblings.length > 1 ? `<div class="th-segment" role="group" aria-label="Chọn bộ đề">${siblings.map((item) => (
                    `<button type="button" data-bank="${item.id}" aria-pressed="${item.id === bank.id}">${esc(item.title)}</button>`)).join('')}</div>` : ''}</header>
            <nav class="th-tabs" aria-label="Các mục">${Object.entries(TABS).map(([key, item]) => (
                `<a href="#${key}" ${key === tab ? 'aria-current="page"' : ''}><i class="bi ${item.icon}" aria-hidden="true"></i>${item.label}</a>`)).join('')}</nav>
            ${bank.status === 'published' ? '' : '<p class="th-note">Bộ đề này còn là bản nháp, chỉ giáo viên thấy.</p>'}
            <div id="thBody">${spinner}</div>`;
        return document.getElementById('thBody');
    }

    // ---------- Học tập: lưu tiến độ trên máy, { "Tên chương": { id câu: 1 đúng / 0 sai } } ----------
    const studyKey = () => `mh_tinhoc_study:${userId}:${bank.id}`;
    function studyState() { try { return JSON.parse(localStorage.getItem(studyKey())) || {}; } catch (_) { return {}; } }
    function saveStudy(chapter, id, right) {
        const state = studyState();
        (state[chapter] ||= {})[id] = right ? 1 : 0;
        try { localStorage.setItem(studyKey(), JSON.stringify(state)); } catch (_) { /* máy hết chỗ lưu: vẫn học bình thường */ }
    }

    async function renderStudy(body, rest) {
        if (rest[0]) return renderChapter(body, Number(rest[0]) - 1, Number(rest[1]) || 1);
        const state = studyState();
        body.innerHTML = `<p class="th-lead">Bấm vào chương để học. Chọn đáp án là biết đúng hay sai ngay.</p>
            <ol class="th-chapters">${bank.chapters.map((chapter, at) => {
                const total = chapter.choice + chapter.essay;
                if (!total) return '';
                const done = Object.values(state[chapter.title] || {});
                const right = done.reduce((sum, value) => sum + value, 0);
                return `<li><a href="#hoc-tap/${at + 1}"><strong>${esc(chapter.title)}</strong>
                    <span>${[chapter.choice ? `${chapter.choice} câu trắc nghiệm` : '', chapter.essay ? `${chapter.essay} câu hỏi đáp` : ''].filter(Boolean).join(', ')}</span>
                    ${chapter.choice ? `<span class="th-bar"><i style="width:${Math.min(100, percent(done.length, chapter.choice))}%"></i></span>
                    <small>${done.length ? `Đã làm ${Math.min(done.length, chapter.choice)}/${chapter.choice}, đúng ${percent(right, done.length)}%` : 'Chưa học'}</small>` : ''}</a></li>`;
            }).join('')}</ol>`;
    }

    async function renderChapter(body, at, page) {
        const chapter = bank.chapters[at];
        if (!chapter) { window.location.hash = 'hoc-tap'; return; }
        const mine = ticket;
        const { questions, pageSize } = await api(`learn/chapter?bank=${bank.id}&page=${page}&chapter=${encodeURIComponent(chapter.title)}`);
        if (mine !== ticket) return;
        const pages = Math.ceil((chapter.choice + chapter.essay) / pageSize) || 1;
        const from = (page - 1) * pageSize;
        const pager = pages < 2 ? '' : `<nav class="th-pager" aria-label="Chuyển trang">
            ${page > 1 ? `<a class="th-btn is-soft" href="#hoc-tap/${at + 1}/${page - 1}"><i class="bi bi-chevron-left" aria-hidden="true"></i>Trang trước</a>` : '<span></span>'}
            <label>Trang <select data-pages>${Array.from({ length: pages }, (_, i) => `<option ${i + 1 === page ? 'selected' : ''}>${i + 1}</option>`).join('')}</select> / ${pages}</label>
            ${page < pages ? `<a class="th-btn is-main" href="#hoc-tap/${at + 1}/${page + 1}">Trang sau<i class="bi bi-chevron-right" aria-hidden="true"></i></a>` : '<span></span>'}</nav>`;
        const draw = (question, index, options) => (question.kind === 'choice' ? questionHtml(question, from + index, options)
            : `<li class="th-question"><span class="th-number">${from + index + 1}</span><div class="th-question-body"><details class="th-essay"><summary>${esc(question.prompt)}</summary>
                <div class="th-explain">${esc(question.explain)}${picture(question.image)}</div></details></div></li>`);
        body.innerHTML = `<div class="th-chapter-head"><a href="#hoc-tap"><i class="bi bi-arrow-left" aria-hidden="true"></i> Tất cả chương</a><h2>${esc(chapter.title)}</h2></div>
            <ol class="th-questions">${questions.map((question, index) => draw(question, index)).join('')}</ol>${pager}`;

        const check = (item) => {
            const index = Number(item.dataset.at) - from;
            const question = questions[index];
            const picked = pickedOf(item);
            if (!picked.length) return;
            saveStudy(chapter.title, question.id, String(picked) === String(question.answers));
            item.outerHTML = draw(question, index, { picked, answers: question.answers });
        };
        body.querySelector('.th-questions').addEventListener('change', (event) => {
            const item = event.target.closest('.th-question');
            if (event.target.type === 'radio') { check(item); return; }
            // Câu nhiều đáp án: chọn xong mới bấm Kiểm tra.
            if (!item.querySelector('[data-check]')) item.querySelector('.th-options').insertAdjacentHTML('afterend', '<button type="button" class="th-btn is-main" data-check>Kiểm tra</button>');
        });
        body.onclick = (event) => { if (event.target.closest('[data-check]')) check(event.target.closest('.th-question')); };
        body.querySelector('[data-pages]')?.addEventListener('change', (event) => { window.location.hash = `hoc-tap/${at + 1}/${event.target.value}`; });
        window.scrollTo({ top: page > 1 ? body.offsetTop - 12 : 0 });
    }

    // ---------- Luyện thi ----------
    async function loadHistory() {
        let data = await api(`learn/history?bank=${bank.id}`);
        // Bài hết giờ lúc trang đã đóng: nộp giúp phần còn lưu trên máy.
        const late = data.attempts.find((item) => !item.submitted_at && Date.parse(item.expires_at) <= Date.parse(data.now) && draft.read(item.id)?.some((picked) => picked?.length));
        if (late) {
            await api('learn/submit', { attempt: late.id, answers: draft.read(late.id) });
            draft.clear(late.id);
            data = await api(`learn/history?bank=${bank.id}`);
        }
        return { now: Date.parse(data.now), done: data.attempts.filter((item) => item.submitted_at), open: data.attempts.find((item) => !item.submitted_at && Date.parse(item.expires_at) > Date.parse(data.now)) };
    }

    const stats = (done) => `<dl class="th-stats"><div><dt>Số lần thi</dt><dd>${done.length}</dd></div>
        <div><dt>Điểm cao nhất</dt><dd>${done.length ? score(Math.max(...done.map((item) => item.score))) : '–'}</dd></div>
        <div><dt>Điểm trung bình</dt><dd>${done.length ? score(done.reduce((sum, item) => sum + item.score, 0) / done.length) : '–'}</dd></div></dl>`;

    async function renderPractice(body) {
        const mine = ticket;
        const { now, done, open } = await loadHistory();
        if (mine !== ticket) return;
        const size = Math.min(bank.exam_questions, choiceCount(bank));
        const url = `tinhoc_exam.html?bank=${bank.id}`;
        body.innerHTML = `<section class="th-card th-exam-card"><div><h2>Đề thi thử ngẫu nhiên</h2>
                <p>Mỗi lần thi hệ thống bốc <strong>${size} câu</strong> từ ${number(choiceCount(bank))} câu hỏi của trường ${esc(bank.school)}, thứ tự đáp án cũng được xáo trộn.</p>
                <ul><li><i class="bi bi-list-check" aria-hidden="true"></i>${size} câu trắc nghiệm</li><li><i class="bi bi-stopwatch" aria-hidden="true"></i>${bank.exam_minutes} phút, hết giờ tự nộp bài</li>
                    <li><i class="bi bi-trophy" aria-hidden="true"></i>Điểm cao nhất được lên bảng xếp hạng</li></ul></div>
            <div class="th-exam-actions">${open ? `<p>Bạn có bài đang làm dở, còn <strong>${Math.max(1, Math.round((Date.parse(open.expires_at) - now) / 60000))} phút</strong>.</p>
                <a class="th-btn is-main is-big" href="${url}">Làm tiếp</a><a class="th-btn is-soft" href="${url}&new=1" data-confirm="Bỏ bài đang làm dở và bốc đề mới?">Bỏ bài này, thi đề mới</a>`
                : `<a class="th-btn is-main is-big" href="${url}">Bắt đầu thi</a>`}</div></section>${stats(done)}`;
    }

    // ---------- Bảng xếp hạng ----------
    const initials = (name) => name.trim().split(/\s+/).slice(-2).map((word) => word[0]).join('').toUpperCase();

    function podium(rows) {
        const order = rows.length > 2 ? [1, 0, 2] : rows.map((_, index) => index); // hạng 1 đứng giữa
        return `<ol class="th-podium">${order.map((index) => {
            const row = rows[index];
            return `<li class="is-${row.place} ${row.is_me ? 'is-me' : ''}"><span class="th-avatar" aria-hidden="true">${esc(initials(row.full_name))}</span>
                <strong>${esc(row.full_name)}${row.is_me ? ' (bạn)' : ''}</strong><span class="th-podium-score">${score(row.score)} điểm</span><small>${row.correct}/${row.total} câu, <span class="th-keep">${duration(row.duration_seconds)}</span></small>
                <span class="th-step"><span class="th-sr">Hạng </span>${row.place}</span></li>`;
        }).join('')}</ol>`;
    }

    function standing(rows, people) {
        const at = rows.findIndex((row) => row.is_me);
        if (at < 0) return `<p class="th-standing">Bạn chưa có bài thi nào ${range === 'all' ? '' : `trong ${RANGES[range].toLowerCase()} `}để xếp hạng. <a href="#luyen-thi">Thi thử ngay</a></p>`;
        const me = rows[at];
        const above = rows[at - 1];
        const gap = above?.place === me.place - 1 ? above.score - me.score : null;
        const next = me.place === 1 ? 'Bạn đang dẫn đầu!' : gap === null ? '' : gap > 0 ? `Cần thêm ${score(gap)} điểm để bằng hạng ${above.place}.` : `Bằng điểm hạng ${above.place}, bạn ấy làm nhanh hơn.`;
        return `<p class="th-standing"><strong>Hạng ${me.place}</strong> trên ${people} người. ${next}</p>`;
    }

    async function renderRanking(body) {
        const mine = ticket;
        const filter = `<div class="th-segment" role="group" aria-label="Khoảng thời gian">${Object.entries(RANGES).map(([key, label]) => (
            `<button type="button" data-range="${key}" aria-pressed="${key === range}">${label}</button>`)).join('')}</div>`;
        body.innerHTML = `<div class="th-rank-head">${filter}</div>${spinner}`;
        const { rows, people } = await api(`learn/ranking?bank=${bank.id}&range=${range}`);
        if (mine !== ticket) return;
        if (!rows.length) {
            body.innerHTML = `<div class="th-rank-head">${filter}</div><section class="th-card th-center"><i class="bi bi-trophy th-big-icon" aria-hidden="true"></i>
                <p>Chưa có ai thi ${range === 'all' ? 'bộ đề này' : RANGES[range].toLowerCase()}. Bạn mở hàng nhé!</p><a class="th-btn is-main" href="#luyen-thi">Thi thử ngay</a></section>`;
            return;
        }
        const others = rows.slice(3);
        body.innerHTML = `<div class="th-rank-head">${filter}${standing(rows, people)}</div><section class="th-card">${podium(rows.slice(0, 3))}
            ${others.length ? `<ol class="th-ranks">${others.map((row, index) => `${row.place > (others[index - 1]?.place ?? 3) + 1 ? '<li class="th-more" aria-hidden="true">…</li>' : ''}
                <li class="${row.is_me ? 'is-me' : ''}"><span class="th-place">${row.place}</span><span class="th-avatar" aria-hidden="true">${esc(initials(row.full_name))}</span>
                <span class="th-rank-name"><strong>${esc(row.full_name)}${row.is_me ? ' (bạn)' : ''}</strong><small>${row.correct}/${row.total} câu, <span class="th-keep">${duration(row.duration_seconds)}</span></small></span>
                <span class="th-bar"><i style="width:${row.score * 10}%"></i></span><span class="th-rank-score">${score(row.score)}</span></li>`).join('')}</ol>` : ''}</section>
            <p class="th-foot">Xếp theo bài thi cao điểm nhất của mỗi người. Bằng điểm thì ai làm nhanh hơn đứng trên.</p>`;
    }

    // ---------- Lịch sử ----------
    async function renderHistory(body) {
        const mine = ticket;
        const { done } = await loadHistory();
        if (mine !== ticket) return;
        body.innerHTML = !done.length ? `<section class="th-card th-center"><i class="bi bi-clock-history th-big-icon" aria-hidden="true"></i><p>Bạn chưa thi lần nào với bộ đề này.</p>
            <a class="th-btn is-main" href="#luyen-thi">Thi thử ngay</a></section>`
            : `${stats(done)}<ul class="th-history">${done.map((item) => `<li><span class="th-score ${scoreClass(item.score)}">${score(item.score)}</span>
                <span><strong>${esc(formatDate(item.submitted_at))}</strong><small>Đúng ${item.correct}/${item.total} câu, làm trong ${duration(item.duration_seconds)}${item.is_overtime ? '. Nộp quá giờ nên không tính xếp hạng' : ''}</small></span>
                <a class="th-btn is-soft" href="tinhoc_exam.html?attempt=${item.id}">Xem lại</a></li>`).join('')}</ul>`;
    }

    // ---------- Điều hướng: #chon-truong, #hoc-tap/<chương>/<trang>, #luyen-thi, #xep-hang, #lich-su ----------
    async function show() {
        ticket += 1;
        const mine = ticket;
        const [tab, ...rest] = decodeURIComponent(window.location.hash.slice(1)).split('/');
        if (!bank || (!TABS[tab] && schools.length > 1)) { renderPicker(); return; }
        const body = frame(TABS[tab] ? tab : 'hoc-tap');
        try {
            await TABS[TABS[tab] ? tab : 'hoc-tap'].render(body, rest);
        } catch (error) {
            if (mine === ticket) fail(body, error);
        }
    }

    root.addEventListener('click', (event) => {
        const button = event.target.closest('[data-school], [data-bank], [data-range], [data-confirm]');
        if (!button) return;
        const { school, bank: bankId, range: nextRange, confirm } = button.dataset;
        if (school) { pickBank(banks.find((item) => item.id === bank?.id && item.school === school) || banks.find((item) => item.school === school)); window.location.hash = 'hoc-tap'; }
        if (bankId) { pickBank(banks.find((item) => item.id === bankId)); if (/^#hoc-tap\//.test(window.location.hash)) window.location.hash = 'hoc-tap'; else show(); }
        if (nextRange) { range = nextRange; show(); }
        if (confirm && !window.confirm(confirm)) event.preventDefault();
    });
    window.addEventListener('hashchange', show);

    try {
        topbar();
        ({ schools, banks } = await api('learn/home'));
        bank = banks.find((item) => item.id === localStorage.getItem(BANK_KEY)) || null;
        if (schools.length === 1 && !bank) bank = banks[0] || null;
        show();
    } catch (error) {
        fail(root, error);
    }
})();
