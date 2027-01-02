// Trang thi thử Tin học: ?bank=<id> (làm bài, &new=1 = bỏ bài dở) hoặc ?attempt=<id> (xem lại bài đã nộp).
(async function () {
    if (!(await requireAuth())) return;
    const { esc, formatDate, api, topbar, score, scoreClass, duration, questionHtml, pickedOf, fail, draft } = window.Tinhoc;
    const root = document.getElementById('thApp');
    const params = new URLSearchParams(window.location.search);

    const navigator = (count) => `<nav class="th-nav" aria-label="Danh sách câu">${Array.from({ length: count }, (_, at) => `<a href="#cau-${at}" data-go="${at}">${at + 1}</a>`).join('')}</nav>`;
    // Nhảy tới câu mà không đổi địa chỉ trang (nút Quay lại của trình duyệt vẫn về trang trước).
    root.addEventListener('click', (event) => {
        const link = event.target.closest('[data-go]');
        if (!link) return;
        event.preventDefault();
        document.getElementById(`cau-${link.dataset.go}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // ---------- Xem lại ----------
    function renderReview({ attempt, bank, questions, student }) {
        topbar();
        document.title = `Kết quả ${score(attempt.score)} điểm - Tin học ${bank.school}`;
        const skipped = questions.filter((question) => !question.chosen.length).length;
        root.innerHTML = `<section class="th-card th-result"><span class="th-score is-big ${scoreClass(attempt.score)}">${score(attempt.score)}</span>
                <div><h1>${student ? `Bài thi của ${esc(student)}` : 'Kết quả thi thử'}</h1><p>Tin học ${esc(bank.school)}, ${esc(formatDate(attempt.submitted_at))}</p>
                    <p>Đúng <strong>${attempt.correct}</strong>, sai <strong>${attempt.total - attempt.correct - skipped}</strong>, bỏ trống <strong>${skipped}</strong>. Làm trong ${duration(attempt.duration_seconds)}.</p>
                    ${attempt.is_overtime ? '<p class="th-skipped">Bài nộp quá giờ nên không tính vào bảng xếp hạng.</p>' : ''}</div>
                ${student ? '' : `<div class="th-result-actions"><a class="th-btn is-main" href="tinhoc_exam.html?bank=${bank.id}">Thi đề khác</a>
                    <a class="th-btn is-soft" href="tinhoc.html#xep-hang">Xem xếp hạng</a><a class="th-btn is-soft" href="tinhoc.html#lich-su">Lịch sử của tôi</a></div>`}</section>
            <div class="th-exam is-review"><aside class="th-side"><h2>Danh sách câu</h2>${navigator(questions.length)}
                    <label class="th-toggle"><input type="checkbox" id="thWrongOnly"> Chỉ xem câu sai và bỏ trống</label></aside>
                <ol class="th-questions">${questions.map((question, at) => questionHtml(question, at, { picked: question.chosen, answers: question.answers })).join('')}</ol></div>`;
        root.querySelectorAll('[data-go]').forEach((link) => link.classList.add(questions[link.dataset.go].right ? 'is-right' : 'is-wrong'));
        document.getElementById('thWrongOnly').addEventListener('change', (event) => {
            root.querySelectorAll('.is-right[data-at], .is-right[data-go]').forEach((item) => { item.hidden = event.target.checked; });
        });
        window.scrollTo({ top: 0 });
    }

    // ---------- Làm bài ----------
    function renderExam({ attempt, now, bank, questions }) {
        topbar();
        document.title = `Thi thử Tin học ${bank.school}`;
        const saved = draft.read(attempt.id) || [];
        const answers = questions.map((_, at) => (Array.isArray(saved[at]) ? saved[at] : []));
        // Đồng hồ máy học viên có thể sai giờ → tính theo giờ máy chủ lúc mở bài.
        const deadline = Date.now() + Date.parse(attempt.expires_at) - Date.parse(now);

        root.innerHTML = `<div class="th-exam"><aside class="th-side"><div class="th-clock"><small>Thời gian còn lại</small><strong id="thClock" role="timer"></strong></div>
                <p id="thDone"></p><button type="button" class="th-btn is-main" id="thSubmit">Nộp bài</button>
                <details class="th-nav-box" ${window.matchMedia('(min-width: 900px)').matches ? 'open' : ''}><summary>Danh sách câu</summary>${navigator(questions.length)}</details>
                <p class="th-error" id="thError" role="alert"></p></aside>
            <div><h1 class="th-exam-title">Thi thử Tin học ${esc(bank.school)}</h1>
                <ol class="th-questions">${questions.map((question, at) => questionHtml(question, at, { picked: answers[at] })).join('')}</ol>
                <button type="button" class="th-btn is-main is-big" data-submit>Nộp bài</button></div></div>`;
        const clock = document.getElementById('thClock');
        const buttons = root.querySelectorAll('#thSubmit, [data-submit]');
        const errorBox = document.getElementById('thError');

        const blank = () => answers.filter((picked) => !picked.length).length;
        function paint() {
            document.getElementById('thDone').innerHTML = `Đã làm <strong>${questions.length - blank()}/${questions.length}</strong> câu`;
            root.querySelectorAll('[data-go]').forEach((link) => link.classList.toggle('is-done', answers[link.dataset.go].length > 0));
        }

        let sending = false;
        let timer = null;
        async function submit() {
            if (sending) return;
            sending = true;
            errorBox.textContent = '';
            buttons.forEach((button) => { button.disabled = true; button.textContent = 'Đang nộp...'; });
            try {
                const result = await api('learn/submit', { attempt: attempt.id, answers });
                clearInterval(timer);
                draft.clear(attempt.id);
                window.history.replaceState(null, '', `tinhoc_exam.html?attempt=${attempt.id}`);
                renderReview(result);
            } catch (error) {
                errorBox.textContent = `Chưa nộp được: ${error.message} Bài làm vẫn còn trên máy này, bấm Nộp lại.`;
                buttons.forEach((button) => { button.disabled = false; button.textContent = 'Nộp lại'; });
                errorBox.scrollIntoView({ block: 'nearest' });
            } finally {
                sending = false;
            }
        }

        let timeUp = false;
        function tick() {
            const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
            clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
            clock.classList.toggle('is-low', left <= 300);
            if (left || timeUp) return;
            timeUp = true; // hết giờ: khoá bài và tự nộp 1 lần, lỗi mạng thì học viên bấm Nộp lại
            root.querySelectorAll('.th-option input').forEach((input) => { input.disabled = true; });
            submit();
        }

        root.querySelector('.th-questions').addEventListener('change', (event) => {
            const item = event.target.closest('.th-question');
            answers[Number(item.dataset.at)] = pickedOf(item);
            draft.write(attempt.id, answers);
            paint();
        });
        buttons.forEach((button) => button.addEventListener('click', () => {
            const left = blank();
            if (timeUp || window.confirm(left ? `Bạn còn ${left} câu chưa làm. Nộp bài luôn?` : 'Nộp bài?')) submit();
        }));
        paint();
        tick();
        timer = setInterval(tick, 1000);
    }

    try {
        topbar();
        if (params.get('attempt')) {
            renderReview(await api(`learn/review?attempt=${encodeURIComponent(params.get('attempt'))}`));
        } else {
            const restart = params.get('new') === '1';
            const exam = await api('learn/start', { bank: params.get('bank') || '', restart });
            // Tải lại trang thì làm tiếp, không bốc đề mới lần nữa.
            if (restart) window.history.replaceState(null, '', `tinhoc_exam.html?bank=${exam.bank.id}`);
            renderExam(exam);
        }
    } catch (error) {
        fail(root, error);
    }
})();
