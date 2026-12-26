// Làm bài TOEIC: lý thuyết ngắn → làm bài → chấm ngay (chấm ở máy chủ) → xem lại đáp án.
(function () {
    const { esc, api, formatDate, dueText, percent, sessionBadge, source, sourceQuery, fail } = window.Toeic;
    const root = document.getElementById('toeicApp');
    const LETTERS = 'ABCDEF';
    let info = null;
    let answers = {};
    let startedAt = 0;
    let submissionId = '';

    const questionsOf = (exercise) => exercise.sections.flatMap((section) => section.questions);
    const answered = (value) => value !== undefined && value !== null && String(value).trim() !== '';
    const rich = (value) => esc(value).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

    // ---------- Bài làm dở lưu trên máy: lỡ tải lại trang vẫn còn ----------
    const draftKey = () => `toeic_draft_${getCurrentUser()?.id || ''}_${info.content_id}`;
    function saveDraft() {
        try { localStorage.setItem(draftKey(), JSON.stringify({ answers, startedAt, submissionId })); } catch (_) { /* máy hết chỗ lưu */ }
    }
    function readDraft() {
        try { return JSON.parse(localStorage.getItem(draftKey())) || null; } catch (_) { return null; }
    }
    function clearDraft() {
        try { localStorage.removeItem(draftKey()); } catch (_) { /* bỏ qua */ }
    }

    // ---------- Hiển thị câu hỏi (dùng chung lúc làm và lúc xem lại) ----------
    function mediaHtml(item) {
        return `${item.image ? `<img class="toeic-image" src="${esc(item.image)}" alt="Hình của câu hỏi">` : ''}
            ${item.audio ? `<audio class="toeic-audio" controls preload="none" src="${esc(item.audio)}"></audio>` : ''}`;
    }

    function promptHtml(question, blankHtml) {
        const parts = rich(question.prompt).split(/_{3,}/);
        if (parts.length === 1) return `<div class="toeic-prompt">${parts[0]}</div>${blankHtml ? `<div class="mt-2">${blankHtml}</div>` : ''}`;
        const gap = '<span class="toeic-gap"></span>';
        return `<div class="toeic-prompt">${parts.map((part, i) => (i ? (i === 1 && blankHtml ? blankHtml : gap) : '') + part).join('')}</div>`;
    }

    function questionHtml(section, question, number, review) {
        let body;
        if (section.type === 'fill') {
            const blank = review
                ? `<span class="toeic-given ${question.ok ? 'is-right' : 'is-wrong'}">${esc(question.given ?? '') || 'Bỏ trống'}</span>`
                : `<input type="text" class="form-control toeic-blank" data-question="${question.id}" value="${esc(answers[question.id] ?? '')}"
                    aria-label="Đáp án câu ${number}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">`;
            body = promptHtml(question, blank)
                + (review && !question.ok ? `<p class="toeic-correct">Đáp án đúng: <strong>${esc(question.answer)}</strong></p>` : '');
        } else {
            const onlyLetters = question.options.every((option) => !option);
            body = `${question.prompt ? promptHtml(question) : ''}
                <div class="toeic-options${onlyLetters ? ' is-letters' : ''}">${question.options.map((option, index) => {
                    let state = '';
                    if (review && index === question.answer) state = 'is-right';
                    else if (review && index === question.given) state = 'is-wrong';
                    return `<label class="toeic-option ${state}">
                        <input type="radio" name="${question.id}" value="${index}" ${review ? 'disabled' : ''}
                            ${Number(review ? question.given : answers[question.id]) === index && answered(review ? question.given : answers[question.id]) ? 'checked' : ''}>
                        <b>${LETTERS[index]}</b>${option ? `<span>${esc(option)}</span>` : ''}</label>`;
                }).join('')}</div>
                ${review && !answered(question.given) ? '<p class="toeic-skipped">Bạn bỏ trống câu này.</p>' : ''}`;
        }
        return `<li class="toeic-question ${review ? (question.ok ? 'is-right' : 'is-wrong') : ''}" id="cau-${number}">
            <span class="toeic-number">${number}</span>
            <div class="toeic-question-body">${mediaHtml(question)}${body}
                ${review && question.explain ? `<div class="toeic-explain"><strong>Giải thích:</strong> ${rich(question.explain)}</div>` : ''}
            </div></li>`;
    }

    function sectionsHtml(exercise, review) {
        let number = 0;
        return exercise.sections.map((section) => `<section class="toeic-section">
            ${section.title ? `<h2>${esc(section.title)}</h2>` : ''}
            ${mediaHtml(section)}
            ${section.passage ? `<div class="toeic-passage">${rich(section.passage)}</div>` : ''}
            ${section.type === 'fill' && section.caseSensitive !== false && !review
                ? '<p class="toeic-note">Viết đúng chính tả, nhớ viết hoa nếu có.</p>' : ''}
            <ol class="toeic-questions">${section.questions.map((question) => questionHtml(section, question, ++number, review)).join('')}</ol>
        </section>`).join('');
    }

    const theoryHtml = (theory, open) => (theory
        ? `<details class="toeic-theory" ${open ? 'open' : ''}><summary><i class="bi bi-lightbulb me-2"></i>Lý thuyết ngắn</summary><div>${rich(theory)}</div></details>` : '');

    const titleHtml = (item, sub) => `<a class="toeic-back" href="toeic.html${info?.is_extra ? '#lam-them' : ''}"><i class="bi bi-arrow-left me-1"></i>Trang TOEIC</a>
        <h1 class="toeic-title">${sessionBadge(item.session_number)}${esc(item.title)}</h1>
        ${sub ? `<p class="text-secondary mb-3">${sub}</p>` : ''}`;

    function show(html) {
        root.innerHTML = `<section class="vstep-onthi-dashboard toeic-exercise">${html}</section>`;
        window.scrollTo(0, 0);
    }

    // ---------- Màn hình làm bài ----------
    function showExercise() {
        const draft = readDraft();
        answers = draft?.answers || {};
        startedAt = draft?.startedAt || Date.now();
        submissionId = draft?.submissionId || crypto.randomUUID();

        const late = !info.is_extra && !info.attempts.length && info.due_at && Date.parse(info.due_at) < Date.now();
        const sub = info.is_extra ? `${info.item_count} câu · Bài làm thêm, không tính deadline`
            : `${info.item_count} câu${info.due_at ? ` · Hạn ${esc(formatDate(info.due_at))}${info.attempts.length ? '' : ` (${esc(dueText(info.due_at))})`}` : ''}`;
        show(`${titleHtml(info, sub)}
            ${info.preview ? '<div class="alert alert-warning py-2">Chế độ xem thử của giáo viên, bài làm không được lưu.</div>' : ''}
            ${late ? '<div class="alert alert-danger py-2">Bài này đã quá hạn. Bạn vẫn nộp được, bài sẽ được ghi là nộp trễ.</div>' : ''}
            ${info.attempts.length && !info.is_extra ? '<div class="alert alert-info py-2">Bạn đang làm lại để luyện tập. Tỷ lệ đúng vẫn tính theo lần làm đầu tiên.</div>' : ''}
            ${theoryHtml(info.exercise.theory, true)}
            <form id="toeicForm">${sectionsHtml(info.exercise, false)}
                <div class="toeic-submit-bar">
                    <span id="toeicCount"></span>
                    <button type="submit" class="btn btn-primary btn-lg">Nộp bài</button>
                </div>
                <p class="text-danger mt-2 mb-0" id="toeicError" role="alert"></p>
            </form>`);

        const form = document.getElementById('toeicForm');
        const total = questionsOf(info.exercise).length;
        const count = () => questionsOf(info.exercise).filter((question) => answered(answers[question.id])).length;
        const updateCount = () => { document.getElementById('toeicCount').innerHTML = `Đã làm <strong>${count()}/${total}</strong> câu`; };
        updateCount();
        form.addEventListener('input', (event) => {
            const input = event.target;
            if (input.type === 'radio') answers[input.name] = Number(input.value);
            else answers[input.dataset.question] = input.value;
            saveDraft();
            updateCount();
        });
        // Enter trong ô điền từ: sang ô kế tiếp, không nộp bài nhầm.
        form.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' || !event.target.matches('.toeic-blank')) return;
            event.preventDefault();
            const blanks = [...form.querySelectorAll('.toeic-blank')];
            blanks[blanks.indexOf(event.target) + 1]?.focus();
        });
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            const missing = total - count();
            if (missing && !window.confirm(`Bạn còn ${missing} câu chưa làm. Vẫn nộp bài?`)) return;
            const button = form.querySelector('[type="submit"]');
            const error = document.getElementById('toeicError');
            button.disabled = true;
            button.textContent = 'Đang chấm...';
            error.textContent = '';
            try {
                const { result, review } = await api('learn/submit', {
                    ...source(), answers, clientSubmissionId: submissionId, durationSeconds: (Date.now() - startedAt) / 1000
                });
                clearDraft();
                info.attempts.push(result);
                showResult({ ...info, result, review }, true);
            } catch (err) {
                error.textContent = err.message;
                button.disabled = false;
                button.textContent = 'Nộp bài';
            }
        });
    }

    // ---------- Kết quả + xem lại ----------
    function showResult(item, justSubmitted) {
        const { result, review } = item;
        const value = percent(result.correct, result.total);
        const wrong = questionsOf(review).map((question, index) => ({ question, number: index + 1 })).filter(({ question }) => !question.ok);
        show(`${titleHtml(item, justSubmitted ? '' : `${item.student ? `Học viên: ${esc(item.student)} · ` : ''}Nộp ${esc(formatDate(result.submitted_at))}`)}
            <div class="toeic-result">
                <div class="toeic-result-score">${value}%</div>
                <div>
                    <strong>Đúng ${result.correct}/${result.total} câu</strong>
                    ${result.is_late ? '<span class="badge text-bg-danger ms-1">Nộp trễ</span>' : ''}
                    <p class="mb-0">${wrong.length ? `Câu cần xem lại: ${wrong.map(({ number }) => `<a href="#cau-${number}">${number}</a>`).join(', ')}` : 'Bạn làm đúng hết, tuyệt vời!'}</p>
                </div>
                <div class="toeic-result-actions">
                    ${info ? '<button type="button" class="btn btn-outline-primary" id="toeicRetry">Làm lại</button>' : ''}
                    <a class="btn btn-primary" href="toeic.html">Về trang TOEIC</a>
                </div>
            </div>
            ${theoryHtml(review.theory, false)}
            ${sectionsHtml(review, true)}`);
        document.getElementById('toeicRetry')?.addEventListener('click', retry);
    }

    function retry() {
        window.history.replaceState(null, '', `?${sourceQuery()}`);
        showExercise();
    }

    // ---------- Đã làm rồi: chọn xem lại hoặc làm lại ----------
    function showAttempts() {
        show(`${titleHtml(info, `${info.item_count} câu${info.is_extra ? ' · Bài làm thêm' : ''}`)}
            <p>Bạn đã làm bài này ${info.attempts.length} lần.${info.is_extra ? '' : ' Tỷ lệ đúng tính theo lần làm đầu tiên.'}</p>
            <div class="toeic-tasks">${info.attempts.map((attempt, index) => `<article class="toeic-task">
                <div class="toeic-score">${percent(attempt.correct, attempt.total)}%</div>
                <div class="toeic-task-main"><h2>Lần ${index + 1}</h2>
                    <p>Đúng ${attempt.correct}/${attempt.total} câu · ${esc(formatDate(attempt.submitted_at))}
                    ${attempt.is_late ? '<span class="badge text-bg-danger">Nộp trễ</span>' : ''}</p></div>
                <a class="btn btn-outline-primary" href="?${sourceQuery()}&result=${attempt.id}">Xem lại</a></article>`).join('')}</div>
            <button type="button" class="btn btn-primary mt-3" id="toeicRetry">${readDraft() ? 'Làm tiếp bài đang dở' : 'Làm lại'}</button>`);
        document.getElementById('toeicRetry').addEventListener('click', retry);
    }

    async function load() {
        const resultId = new URLSearchParams(window.location.search).get('result');
        const { assignment, content } = source();
        try {
            // Xem lại vẫn mở được khi bài đã bị gỡ khỏi lớp; lúc đó chỉ không có nút "Làm lại".
            const [opened, reviewed] = await Promise.all([
                assignment || content ? api(`learn/exercise?${sourceQuery()}`).catch((error) => { if (resultId) return null; throw error; }) : null,
                resultId ? api(`learn/review?result=${encodeURIComponent(resultId)}`) : null
            ]);
            info = opened;
            if (reviewed) showResult(reviewed, false);
            else if (!info) throw new Error('Link bài không đúng.');
            else if (info.attempts.length) showAttempts();
            else showExercise();
        } catch (error) {
            fail(root, error);
        }
    }

    load();
})();
