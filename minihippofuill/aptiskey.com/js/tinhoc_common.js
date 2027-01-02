// Phần dùng chung của 2 trang học viên Tin học: thanh trên, gọi API, vẽ câu hỏi.
// Cần nạp js/auth.js và js/toeic_common.js trước (dùng lại cách gọi API + làm mới phiên đăng nhập).
(function () {
    const { esc, formatDate, percent } = window.Toeic;
    const api = (path, body) => window.Toeic.api(`/api/tinhoc/${path}`, body);

    const SCHOOL_NAMES = {
        HUIT: 'Đại học Công Thương TP.HCM',
        IUH: 'Đại học Công nghiệp TP.HCM',
        SGU: 'Đại học Sài Gòn',
        UTE: 'Đại học Công nghệ Kỹ thuật TP.HCM',
        HUB: 'Đại học Ngân hàng TP.HCM'
    };

    // actions: HTML các nút thêm bên trái nút Đăng xuất.
    function topbar(actions = '') {
        const user = getCurrentUser() || {};
        document.getElementById('thTopbar').innerHTML = `<div class="th-wrap th-topbar-row">
            <a class="th-brand" href="tinhoc.html"><img src="images/assets/img/AdminLTELogo.png" alt="" width="40" height="40"><span>Tin học <span class="th-brand-more">Mini Hippo</span></span></a>
            <div class="th-topbar-actions"><span class="th-user">${esc(user.fullName || user.accountCode || '')}</span>${actions}
                <button type="button" class="th-btn is-line" id="thLogout"><i class="bi bi-box-arrow-right" aria-hidden="true"></i><span>Đăng xuất</span></button></div></div>`;
        document.getElementById('thLogout').addEventListener('click', () => logout());
    }

    const number = (value) => Number(value).toLocaleString('vi-VN');
    const score = (value) => Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
    const scoreClass = (value) => (value >= 8 ? 'is-high' : value >= 5 ? 'is-mid' : 'is-low');
    const duration = (seconds) => (seconds >= 60 ? `${Math.floor(seconds / 60)} phút${seconds % 60 ? ` ${seconds % 60} giây` : ''}` : `${seconds} giây`);

    const picture = (url) => (url ? `<img class="th-image" src="${esc(url)}" alt="Hình minh hoạ" loading="lazy">` : '');
    const LETTERS = 'ABCDEF';

    // 1 câu trắc nghiệm. picked: các vị trí đang chọn; answers: có thì khoá lại và tô đúng/sai.
    function questionHtml(question, at, { picked = [], answers = null } = {}) {
        const state = !answers ? '' : String(picked) === String(answers) ? 'is-right' : 'is-wrong';
        return `<li class="th-question ${state}" id="cau-${at}" data-at="${at}"><span class="th-number">${at + 1}</span>
            <div class="th-question-body"><p class="th-prompt">${esc(question.prompt)}</p>${picture(question.image)}
                ${question.many && !answers ? '<p class="th-hint">Câu này có nhiều đáp án đúng.</p>' : ''}
                <div class="th-options">${question.options.map((option, index) => {
                    const mark = !answers ? '' : answers.includes(index) ? 'is-right' : picked.includes(index) ? 'is-wrong' : '';
                    return `<label class="th-option ${mark}"><input type="${question.many ? 'checkbox' : 'radio'}" name="cau${at}" value="${index}"
                        ${picked.includes(index) ? 'checked' : ''} ${answers ? 'disabled' : ''}><b>${LETTERS[index]}</b><span>${esc(option.text)}${picture(option.image)}</span>
                        ${mark ? `<i class="bi ${mark === 'is-right' ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}" role="img" aria-label="${mark === 'is-right' ? 'Đáp án đúng' : 'Bạn chọn sai'}"></i>` : ''}</label>`;
                }).join('')}</div>
                ${answers && !picked.length ? '<p class="th-skipped">Bạn bỏ trống câu này.</p>' : ''}
                ${answers && question.explain ? `<div class="th-explain"><strong>Giải thích</strong><br>${esc(question.explain)}</div>` : ''}</div></li>`;
    }
    const pickedOf = (item) => [...item.querySelectorAll('input:checked')].map((input) => Number(input.value));

    function fail(root, error) {
        root.innerHTML = `<section class="th-card th-center"><p class="th-error">${esc(error.message)}</p>
            <button type="button" class="th-btn is-main" onclick="window.location.reload()">Thử lại</button>
            <a class="th-btn is-soft" href="tinhoc.html">Về trang Tin học</a></section>`;
    }

    // Bài đang thi lưu tạm trên máy theo id lượt thi: lỡ tắt trang vẫn còn.
    const draftKey = (id) => `mh_tinhoc_exam:${id}`;
    const draft = {
        read(id) { try { return JSON.parse(localStorage.getItem(draftKey(id))) || null; } catch (_) { return null; } },
        write(id, answers) { try { localStorage.setItem(draftKey(id), JSON.stringify(answers)); } catch (_) { /* máy hết chỗ lưu: vẫn làm bài bình thường */ } },
        clear(id) { localStorage.removeItem(draftKey(id)); }
    };

    window.Tinhoc = { esc, formatDate, percent, api, SCHOOL_NAMES, topbar, number, score, scoreClass, duration, picture, questionHtml, pickedOf, fail, draft };
})();
