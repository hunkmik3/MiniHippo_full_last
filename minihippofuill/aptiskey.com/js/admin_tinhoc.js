// Trang quản lý Tin học cho giáo viên: bộ đề theo trường (nhập từ Word), học viên, kết quả thi.
(async function () {
    if (!(await requireAdmin())) return;
    const { esc, formatDate } = window.Toeic;
    const { notice, run, openModal, closeModal, formValues, statusBadge } = window.AdminKit;
    const api = (path, body) => window.Toeic.api(`/api/tinhoc/${path}`, body);
    const root = document.getElementById('toeicPanel');
    const modalBody = document.getElementById('toeicModalBody');
    const LETTERS = 'ABCDEF';
    const IMPORT_CHUNK = 200;
    const PANELS = {
        'bo-de': { title: 'Bộ đề', help: 'Mỗi trường một hoặc nhiều bộ câu hỏi. Nhập cả bộ từ file Word, đáp án đúng là phương án in đậm.', render: renderBanks },
        'hoc-vien': { title: 'Học viên', help: 'Tạo tài khoản đăng nhập. Chọn trường nếu chỉ cho học 1 trường, để trống thì học viên tự chọn.', render: () => students.render() },
        'ket-qua': { title: 'Kết quả', help: 'Điểm cao nhất của từng học viên theo bộ đề.', render: renderResults }
    };

    let banks = [];
    let schools = [];
    let bankId = '';
    let view = { name: 'chapters' }; // chapters | questions { chapter, problem, search, page } | import
    let draft = null;                // file Word đã đọc, đang chờ giáo viên duyệt trước khi nhập
    let activePanel = '';

    const bank = () => banks.find((item) => item.id === bankId);
    const bankLabel = (item) => `${item.school} - ${item.title}`;
    const sum = (item, key) => item.chapters.reduce((total, chapter) => total + chapter[key], 0);
    const number = (value) => Number(value).toLocaleString('vi-VN');
    const allSchools = () => [...new Set([...schools, ...banks.map((item) => item.school)])];

    const students = window.AdminKit.students({
        root, api, codeExample: 'TH001', refresh: async () => { await students.load(); show(); },
        deleteWarning: 'Tài khoản và toàn bộ bài thi sẽ mất, không khôi phục được.',
        group: {
            field: 'school', column: 'band', label: 'Trường', all: 'Tất cả trường', none: 'Tự chọn trường', importLabel: 'Trường được học',
            options: () => allSchools().map((school) => ({ id: school, title: school })), current: () => ''
        }
    });

    async function loadBanks() {
        ({ banks, schools } = await api('banks/list'));
        if (!bank()) { bankId = banks[0]?.id || ''; view = { name: 'chapters' }; }
    }

    // ---------- Bộ đề ----------
    const examText = (item) => `${item.exam_questions} câu, ${item.exam_minutes} phút, ${item.exam_chapters ? 'bốc theo số câu từng chương' : 'bốc ngẫu nhiên cả bộ'}`;

    function renderBanks() {
        const current = bank();
        root.innerHTML = `<div class="row g-3"><div class="col-lg-3"><div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row"><strong>Bộ đề</strong>
                <button type="button" class="btn btn-sm btn-primary" data-act="new-bank"><i class="bi bi-plus-lg me-1"></i>Tạo bộ đề</button></div>
                <div class="list-group list-group-flush">${banks.map((item) => `<button type="button" class="list-group-item list-group-item-action ${item.id === bankId ? 'active' : ''}" data-act="pick-bank" data-id="${item.id}">
                    <strong>${esc(bankLabel(item))}</strong><div class="small">${number(sum(item, 'choice'))} câu dùng được ${statusBadge(item.status)}</div></button>`).join('')
                    || '<p class="text-secondary p-3 mb-0">Chưa có bộ đề nào. Bấm "Tạo bộ đề" để bắt đầu.</p>'}</div></div></div>
            <div class="col-lg-9" id="bankView"></div></div>`;
        if (current) ({ chapters: renderChapters, questions: renderQuestions, import: renderImport })[view.name]();
    }
    const bankView = () => document.getElementById('bankView');

    function bankHeader(extra = '') {
        const item = bank();
        const problems = sum(item, 'problem');
        return `<div class="vstep-panel mb-3"><div class="vstep-panel-header vstep-panel-header-row flex-wrap"><div><strong class="fs-5">${esc(bankLabel(item))}</strong> ${statusBadge(item.status)}
                <div class="text-secondary">${number(sum(item, 'choice'))} câu trắc nghiệm dùng được, ${number(sum(item, 'essay'))} câu hỏi đáp. Đề thi: ${examText(item)}.</div></div>
            <div class="d-flex flex-wrap gap-2"><button type="button" class="btn btn-primary" data-act="open-import"><i class="bi bi-file-earmark-word me-1"></i>Nhập từ Word</button>
                <button type="button" class="btn btn-outline-primary" data-act="edit-bank"><i class="bi bi-sliders me-1"></i>Cài đặt đề thi</button>
                <a class="btn btn-outline-secondary" href="tinhoc.html" target="_blank" rel="noopener">Xem thử</a>
                <button type="button" class="btn btn-outline-danger" data-act="delete-bank">Xoá</button></div></div>
            ${problems ? `<div class="alert alert-warning rounded-0 mb-0 d-flex flex-wrap justify-content-between align-items-center gap-2"><span><strong>${problems} câu cần sửa</strong>, học viên chưa thấy các câu này.</span>
                <button type="button" class="btn btn-sm btn-warning" data-act="show-problems">Xem và sửa</button></div>` : ''}${extra}</div>`;
    }

    function renderChapters() {
        const item = bank();
        bankView().innerHTML = `${bankHeader()}<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap"><strong>${item.chapters.length} chương</strong>
                <div class="d-flex flex-wrap gap-2"><input class="form-control w-auto" type="search" id="bankSearch" placeholder="Tìm câu hỏi, rồi Enter" aria-label="Tìm câu hỏi">
                    <button type="button" class="btn btn-outline-primary" data-act="new-question"><i class="bi bi-plus-lg me-1"></i>Thêm câu</button></div></div>
            <div class="table-responsive"><table class="table align-middle"><thead><tr><th>Chương</th><th>Trắc nghiệm</th><th>Hỏi đáp</th><th>Cần sửa</th><th></th></tr></thead>
            <tbody>${item.chapters.map((chapter, at) => `<tr><td><strong>${esc(chapter.title)}</strong></td><td>${chapter.choice}</td><td>${chapter.essay}</td>
                <td>${chapter.problem ? `<span class="badge text-bg-warning">${chapter.problem}</span>` : 0}</td>
                <td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary" data-act="open-chapter" data-at="${at}">Xem câu hỏi</button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" data-act="rename-chapter" data-at="${at}">Đổi tên</button>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-chapter" data-at="${at}">Xoá</button></td></tr>`).join('')
                || '<tr><td colspan="5" class="text-center text-secondary py-4">Bộ đề chưa có câu nào. Bấm "Nhập từ Word" để nhập cả bộ.</td></tr>'}</tbody></table></div></div>`;
    }

    function bankForm(item) {
        const picks = item?.exam_chapters || null;
        const ready = (item?.chapters || []).filter((chapter) => chapter.choice);
        openModal(item ? 'Cài đặt bộ đề' : 'Tạo bộ đề', `<div class="row g-3">
            <div class="col-md-6"><label class="form-label" for="bSchool">Trường</label><input class="form-control" id="bSchool" name="school" list="bSchools" required maxlength="60" value="${esc(item?.school)}" placeholder="VD: IUH">
                <datalist id="bSchools">${allSchools().map((school) => `<option value="${esc(school)}">`).join('')}</datalist></div>
            <div class="col-md-6"><label class="form-label" for="bTitle">Tên bộ đề</label><input class="form-control" id="bTitle" name="title" required maxlength="100" value="${esc(item?.title ?? 'Cơ bản')}" placeholder="VD: Cơ bản, Nâng cao"></div>
            <div class="col-md-6"><label class="form-label" for="bMinutes">Thời gian làm bài (phút)</label><input class="form-control" type="number" id="bMinutes" name="examMinutes" required min="1" max="300" value="${item?.exam_minutes ?? 45}"></div>
            <div class="col-md-6"><label class="form-label" for="bStatus">Trạng thái</label><select class="form-select" id="bStatus" name="status"><option value="draft">Nháp, học viên chưa thấy</option>
                <option value="published" ${item?.status === 'published' ? 'selected' : ''}>Đã đăng, học viên vào được</option></select></div>
            <div class="col-12"><p class="fw-semibold mb-2">Cách bốc đề thi</p>
                <label class="d-flex align-items-center gap-2 mb-2"><input class="form-check-input m-0" type="radio" name="mode" value="all" ${picks ? '' : 'checked'}> Bốc ngẫu nhiên cả bộ
                    <input class="form-control form-control-sm" style="width:90px" type="number" name="examQuestions" min="1" max="200" value="${item?.exam_questions ?? 40}" aria-label="Số câu mỗi đề"> câu</label>
                ${ready.length ? `<label class="d-flex align-items-center gap-2 mb-2"><input class="form-check-input m-0" type="radio" name="mode" value="chapters" ${picks ? 'checked' : ''}> Lấy số câu cố định ở từng chương</label>
                <div class="toeic-pick" id="bPicks" ${picks ? '' : 'hidden'}>${ready.map((chapter, at) => `<label><input class="form-control form-control-sm" style="width:80px" type="number" min="0" max="${Math.min(200, chapter.choice)}" data-pick="${at}" value="${picks?.[chapter.title] ?? 0}">
                    <span>${esc(chapter.title)} <small class="text-secondary">(có ${chapter.choice} câu)</small></span></label>`).join('')}<p class="p-2 mb-0 fw-semibold" id="bTotal"></p></div>` : ''}</div></div>`,
        item ? 'Lưu' : 'Tạo bộ đề', async () => {
            const { mode, ...values } = formValues();
            const examChapters = mode === 'chapters' ? Object.fromEntries([...modalBody.querySelectorAll('[data-pick]')].map((input) => [ready[input.dataset.pick].title, Number(input.value)])) : null;
            if (examChapters && !Object.values(examChapters).some(Boolean)) throw new Error('Nhập số câu cho ít nhất 1 chương.');
            const saved = await api('banks/save', { ...values, id: item?.id, examChapters });
            closeModal();
            if (!item) { bankId = saved.bank.id; view = { name: 'import' }; draft = null; }
            await loadBanks();
            show();
            notice(item ? 'Đã lưu cài đặt.' : 'Đã tạo bộ đề. Giờ chọn file Word để nhập câu hỏi.');
        });
        modalBody.oninput = () => {
            const box = document.getElementById('bPicks');
            if (!box) return;
            box.hidden = modalBody.querySelector('[name="mode"]:checked').value !== 'chapters';
            document.getElementById('bTotal').textContent = `Tổng: ${[...box.querySelectorAll('[data-pick]')].reduce((total, input) => total + (Number(input.value) || 0), 0)} câu mỗi đề`;
        };
        modalBody.oninput();
    }

    // ---------- Danh sách câu hỏi ----------
    const loadingHtml = '<p class="text-secondary text-center py-4 mb-0">Đang tải...</p>';
    let questions = [];

    async function renderQuestions() {
        const wanted = view;
        const title = view.problem ? 'Câu cần sửa' : view.search ? `Kết quả tìm "${view.search}"` : view.chapter;
        const panel = (body) => `${bankHeader()}<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap"><strong>${esc(title)}</strong>
            <div class="d-flex flex-wrap gap-2"><button type="button" class="btn btn-outline-primary" data-act="new-question"><i class="bi bi-plus-lg me-1"></i>Thêm câu</button>
                <button type="button" class="btn btn-outline-secondary" data-act="all-chapters">Về danh sách chương</button></div></div>${body}</div>`;
        bankView().innerHTML = panel(loadingHtml);
        try {
            const query = new URLSearchParams({ bank: bankId, page: view.page || 1, ...(view.chapter ? { chapter: view.chapter } : {}), ...(view.problem ? { problem: 1 } : {}), ...(view.search ? { search: view.search } : {}) });
            const data = await api(`questions/list?${query}`);
            if (wanted !== view || activePanel !== 'bo-de') return;
            questions = data.questions;
            const pager = data.page > 1 || data.hasMore ? `<div class="d-flex justify-content-between p-3">
                <button type="button" class="btn btn-outline-primary" data-act="page" data-page="${data.page - 1}" ${data.page > 1 ? '' : 'disabled'}>Trang trước</button><span>Trang ${data.page}</span>
                <button type="button" class="btn btn-outline-primary" data-act="page" data-page="${data.page + 1}" ${data.hasMore ? '' : 'disabled'}>Trang sau</button></div>` : '';
            bankView().innerHTML = panel(`<div class="p-3">${questions.map((item, at) => questionRow(item, (data.page - 1) * 50 + at + 1)).join('') || '<p class="text-secondary text-center py-3 mb-0">Không có câu nào.</p>'}</div>${pager}`);
        } catch (error) {
            if (wanted === view) bankView().innerHTML = panel(`<p class="text-danger p-3 mb-0">${esc(error.message)}</p>`);
        }
    }

    function questionRow(item, label) {
        return `<div class="toeic-edit-question ${item.problem ? 'is-missing' : ''}"><span class="toeic-number">${label}</span><div>
            <div class="d-flex justify-content-between gap-3"><div class="fw-semibold text-break">${esc(item.prompt)}</div>${item.id ? `<div class="text-nowrap">
                <button type="button" class="btn btn-sm btn-outline-primary" data-act="edit-question" data-id="${item.id}">Sửa</button>
                <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-question" data-id="${item.id}">Xoá</button></div>` : ''}</div>
            ${item.problem ? `<div class="text-danger small"><i class="bi bi-exclamation-triangle me-1"></i>${esc(item.problem)}</div>` : ''}
            ${/^http/.test(item.image) ? `<img class="toeic-thumb my-1" src="${esc(item.image)}" alt="Hình của câu hỏi" loading="lazy">` : ''}
            <div class="small mt-1">${item.options.map((option, index) => `<div class="toeic-answer ${item.answers.includes(index) ? 'is-right' : ''}"><span>${LETTERS[index]}.</span><span>${esc(option.text)}
                ${/^http/.test(option.image) ? `<img src="${esc(option.image)}" alt="Hình của phương án" loading="lazy">` : ''}</span></div>`).join('')}
            ${item.explain ? `<div class="text-secondary mt-1" style="white-space:pre-line">${item.kind === 'essay' ? '' : 'Giải thích: '}${esc(item.explain)}</div>` : ''}</div></div></div>`;
    }

    function questionForm(item) {
        const data = item ? structuredClone(item) : { kind: 'choice', chapter: view.chapter || bank().chapters[0]?.title || '', prompt: '', image: '', options: [], answers: [], explain: '' };
        while (data.options.length < 4) data.options.push({ text: '', image: '' });
        const media = (image, key) => (image ? `<span class="d-inline-flex align-items-center gap-2"><img class="toeic-thumb" src="${esc(image)}" alt="Hình đã tải"><button type="button" class="btn btn-sm btn-outline-danger" data-clear="${key}">Bỏ hình</button></span>`
            : `<label class="btn btn-sm btn-outline-secondary">Thêm hình<input type="file" class="d-none" accept="image/*" data-file="${key}"></label>`);
        openModal(item ? 'Sửa câu hỏi' : 'Thêm câu hỏi', '', item ? 'Lưu' : 'Thêm câu', async () => {
            read();
            const keep = data.options.map((option, index) => ({ ...option, right: data.answers.includes(index) })).filter((option) => option.text.trim() || option.image || option.right);
            const { chapters } = await api('questions/save', { ...data, options: keep, answers: keep.flatMap((option, index) => (option.right ? [index] : [])), bank: bankId, id: item?.id });
            bank().chapters = chapters;
            closeModal();
            show();
            notice(item ? 'Đã lưu câu hỏi.' : 'Đã thêm câu hỏi.');
        });
        function read() {
            modalBody.querySelectorAll('[data-field]').forEach((input) => { data[input.dataset.field] = input.value; });
            modalBody.querySelectorAll('[data-option]').forEach((input) => { data.options[input.dataset.option].text = input.value; });
            data.answers = [...modalBody.querySelectorAll('[data-right]:checked')].map((input) => Number(input.dataset.right));
        }
        function draw() {
            const choice = data.kind === 'choice';
            modalBody.innerHTML = `${data.problem ? `<div class="alert alert-warning py-2">${esc(data.problem)}</div>` : ''}<div class="row g-3">
                <div class="col-md-8"><label class="form-label" for="qChapter">Chương</label><input class="form-control" id="qChapter" data-field="chapter" list="qChapters" required value="${esc(data.chapter)}">
                    <datalist id="qChapters">${bank().chapters.map((chapter) => `<option value="${esc(chapter.title)}">`).join('')}</datalist></div>
                <div class="col-md-4"><label class="form-label" for="qKind">Loại câu</label><select class="form-select" id="qKind" data-field="kind"><option value="choice">Trắc nghiệm</option>
                    <option value="essay" ${choice ? '' : 'selected'}>Hỏi đáp (chỉ để học)</option></select></div>
                <div class="col-12"><label class="form-label" for="qPrompt">Câu hỏi</label><textarea class="form-control mb-2" id="qPrompt" data-field="prompt" rows="3">${esc(data.prompt)}</textarea>${media(data.image, 'prompt')}</div>
                ${choice ? `<div class="col-12"><p class="form-label mb-1">Phương án (tích vào ô của đáp án đúng, được chọn nhiều ô)</p>${data.options.map((option, index) => `<div class="d-flex flex-wrap align-items-center gap-2 mb-2">
                    <input type="checkbox" class="form-check-input m-0" data-right="${index}" ${data.answers.includes(index) ? 'checked' : ''} aria-label="${LETTERS[index]} là đáp án đúng"><strong>${LETTERS[index]}</strong>
                    <input class="form-control flex-grow-1 w-auto" data-option="${index}" value="${esc(option.text)}" aria-label="Phương án ${LETTERS[index]}">${media(option.image, index)}</div>`).join('')}
                    ${data.options.length < 6 ? '<button type="button" class="btn btn-sm btn-outline-secondary" data-more>Thêm phương án</button>' : ''}</div>` : ''}
                <div class="col-12"><label class="form-label" for="qExplain">${choice ? 'Giải thích (không bắt buộc)' : 'Câu trả lời'}</label><textarea class="form-control" id="qExplain" data-field="explain" rows="${choice ? 2 : 6}">${esc(data.explain)}</textarea>
                    ${choice ? '<div class="form-text">Phương án được xáo trộn khi học viên làm bài, nên ghi nội dung đáp án thay vì "đáp án B".</div>' : ''}</div></div>`;
        }
        draw();
        modalBody.oninput = null;
        modalBody.onclick = (event) => {
            const clear = event.target.closest('[data-clear]')?.dataset.clear;
            if (clear !== undefined) { read(); if (clear === 'prompt') data.image = ''; else data.options[clear].image = ''; draw(); }
            if (event.target.closest('[data-more]')) { read(); data.options.push({ text: '', image: '' }); draw(); }
        };
        modalBody.onchange = (event) => {
            if (event.target.id === 'qKind') { read(); draw(); }
            const key = event.target.dataset.file;
            const file = event.target.files?.[0];
            if (key === undefined || !file) return;
            run(document.getElementById('toeicModalSubmit'), async () => {
                const url = await uploadImage(new Uint8Array(await file.arrayBuffer()), file.type);
                read();
                if (key === 'prompt') data.image = url; else data.options[key].image = url;
                draw();
            });
        };
    }

    // Tên file = mã băm nội dung → nhập lại cùng file Word không tạo hình mới, câu trùng vẫn được nhận ra.
    async function uploadImage(bytes, type) {
        const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[type];
        if (!extension) throw new Error('Hình cần là file png, jpg, gif hoặc webp.');
        if (bytes.length > 3 * 1024 * 1024) throw new Error('Hình quá lớn (tối đa 3MB).');
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        let binary = '';
        for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768));
        const filePath = `images/tinhoc/${hash}.${extension}`;
        const { rawUrl } = await window.Toeic.api('/api/upload-audio', { filePath, content: btoa(binary), message: `Upload hình Tin học: ${filePath}` });
        if (!rawUrl) throw new Error('Máy chủ không trả về đường dẫn hình.');
        return rawUrl;
    }

    // ---------- Nhập từ Word ----------
    async function readFile(file) {
        if (!/\.docx$/i.test(file.name)) throw new Error('Chọn file Word đuôi .docx. File .doc cũ thì mở bằng Word rồi Lưu thành .docx.');
        bankView().innerHTML = `${bankHeader()}${loadingHtml}`;
        const { lines, image } = await window.TinhocDocx.readDocx(await file.arrayBuffer());
        const parsed = window.TinhocDocx.parseLines(lines);
        if (!parsed.questions.length) throw new Error('Không thấy câu hỏi nào trong file. Mỗi câu cần bắt đầu bằng số thứ tự (Câu 1: ...), phương án A. B. C. D.');
        draft = { file: file.name, image, questions: parsed.questions.filter((item) => !item.repeat), repeats: parsed.questions.filter((item) => item.repeat).length,
            chapters: parsed.chapters.map((title) => ({ from: title, title: title || 'Chưa xếp chương', use: true })) };
    }

    function renderImport() {
        const back = '<button type="button" class="btn btn-outline-secondary" data-act="all-chapters">Về danh sách chương</button>';
        if (!draft) {
            bankView().innerHTML = `${bankHeader()}<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row"><strong>Nhập câu hỏi từ file Word</strong>${back}</div><div class="p-3">
                <label class="toeic-drop" id="docDrop"><i class="bi bi-file-earmark-word fs-1 text-primary"></i><br><strong>Chọn file .docx hoặc kéo thả vào đây</strong><input type="file" class="visually-hidden" id="docFile" accept=".docx"></label>
                <ul class="mt-3 mb-0"><li>Tên chương viết IN HOA, ví dụ "CHƯƠNG 1: PHẦN CỨNG".</li><li>Mỗi câu bắt đầu bằng "Câu 1:" hoặc "1.", phương án A. B. C. D.</li>
                    <li><strong>Đáp án đúng in đậm.</strong> Câu không in đậm phương án nào, hoặc in đậm 2 phương án, sẽ được liệt kê để sửa.</li><li>Nhập lại cùng file không bị trùng câu.</li></ul></div></div>`;
            return;
        }
        const of = (chapter) => draft.questions.filter((item) => item.chapter === chapter.from);
        const used = draft.chapters.filter((chapter) => chapter.use).flatMap(of);
        const problems = used.filter((item) => item.problem);
        bankView().innerHTML = `${bankHeader()}<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap"><strong>${esc(draft.file)}</strong>
                <div class="d-flex flex-wrap gap-2"><button type="button" class="btn btn-primary" data-act="do-import" ${used.length ? '' : 'disabled'}>Nhập ${number(used.length)} câu vào ${esc(bankLabel(bank()))}</button>
                    <button type="button" class="btn btn-outline-secondary" data-act="cancel-import">Chọn file khác</button>${back}</div></div>
            <p class="p-3 mb-0">Đọc được <strong>${number(used.filter((item) => item.kind === 'choice' && !item.problem).length)} câu trắc nghiệm dùng được ngay</strong>, ${used.filter((item) => item.kind === 'essay').length} câu hỏi đáp,
                ${problems.length} câu cần sửa.${draft.repeats ? ` Đã bỏ ${draft.repeats} câu lặp lại.` : ''} Xem lại tên chương rồi bấm Nhập.</p>
            <div class="table-responsive"><table class="table align-middle"><thead><tr><th>Nhập</th><th>Tên chương (sửa được)</th><th>Trắc nghiệm</th><th>Hỏi đáp</th><th>Cần sửa</th></tr></thead>
            <tbody>${draft.chapters.map((chapter, at) => {
                const list = of(chapter);
                return `<tr><td><input type="checkbox" class="form-check-input" data-use="${at}" ${chapter.use ? 'checked' : ''} aria-label="Nhập chương này"></td>
                    <td><input class="form-control" data-rename="${at}" value="${esc(chapter.title)}" maxlength="200" aria-label="Tên chương"></td><td>${list.filter((item) => item.kind === 'choice' && !item.problem).length}</td>
                    <td>${list.filter((item) => item.kind === 'essay' && !item.problem).length}</td><td>${list.filter((item) => item.problem).length}</td></tr>`;
            }).join('')}</tbody></table></div>
            ${problems.length ? `<div class="p-3"><p class="fw-semibold mb-1">${problems.length} câu cần sửa (vẫn được nhập, học viên chưa thấy cho tới khi sửa xong)</p>
                <div class="toeic-problems">${problems.map((item) => questionRow(item, item.number)).join('')}</div></div>` : ''}</div>`;
    }

    async function doImport(button) {
        const titles = new Map(draft.chapters.filter((chapter) => chapter.use).map((chapter) => [chapter.from, chapter.title.trim() || 'Chưa xếp chương']));
        const list = draft.questions.filter((item) => titles.has(item.chapter)).map((item) => ({ ...structuredClone(item), chapter: titles.get(item.chapter) }));
        const urls = new Map();
        const ids = [...new Set(list.flatMap((item) => [item.image, ...item.options.map((option) => option.image)]).filter(Boolean))];
        for (const [at, id] of ids.entries()) {
            button.textContent = `Đang tải hình ${at + 1}/${ids.length}...`;
            const image = await draft.image(id);
            if (image) urls.set(id, await uploadImage(image.bytes, image.type));
        }
        let added = 0;
        for (let at = 0; at < list.length; at += IMPORT_CHUNK) {
            button.textContent = `Đang nhập ${Math.min(at + IMPORT_CHUNK, list.length)}/${list.length} câu...`;
            const chunk = list.slice(at, at + IMPORT_CHUNK).map((item) => ({
                kind: item.kind, chapter: item.chapter, prompt: item.prompt, answers: item.answers, explain: item.explain, image: urls.get(item.image) || '',
                options: item.options.map((option) => ({ text: option.text, image: urls.get(option.image) || '' })),
                problem: item.problem || (item.image && !urls.has(item.image) ? 'Hình của câu này là định dạng lạ, cần thêm lại hình' : '')
            }));
            const result = await api('questions/import', { bank: bankId, questions: chunk });
            added += result.added;
            bank().chapters = result.chapters;
        }
        draft = null;
        view = { name: 'chapters' };
        show();
        notice(`Đã nhập ${number(added)} câu.${list.length > added ? ` Bỏ qua ${number(list.length - added)} câu đã có sẵn.` : ''}`);
    }

    // ---------- Kết quả ----------
    let ranking = null; // bảng điểm của bộ đề đang chọn

    async function loadRanking() {
        const wanted = bankId;
        ranking = null;
        const data = wanted ? await api(`learn/ranking?bank=${wanted}`) : { rows: [] };
        if (wanted === bankId) ranking = data.rows;
    }

    function renderResults() {
        const current = bank();
        const done = new Set((ranking || []).map((row) => row.user_id));
        const waiting = current ? students.list.filter((item) => !done.has(item.id) && item.status === 'active' && (!item.band || item.band === current.school)) : [];
        root.innerHTML = `<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap"><select class="form-select w-auto" id="resultBank" aria-label="Chọn bộ đề">
                ${banks.map((item) => `<option value="${item.id}" ${item.id === bankId ? 'selected' : ''}>${esc(bankLabel(item))}</option>`).join('') || '<option value="">Chưa có bộ đề</option>'}</select>
                <button type="button" class="btn btn-outline-secondary" data-act="reload-results"><i class="bi bi-arrow-clockwise me-1"></i>Tải lại</button></div>
            ${!current ? '<p class="text-secondary text-center py-4 mb-0">Chưa có bộ đề nào.</p>' : !ranking ? loadingHtml : `<div class="table-responsive"><table class="table align-middle">
                <thead><tr><th>Hạng</th><th>Học viên</th><th>Điểm cao nhất</th><th>Số câu đúng</th><th>Thời gian làm</th><th>Số lần thi</th><th>Ngày thi</th><th></th></tr></thead>
                <tbody>${ranking.map((row) => `<tr><td>${row.place}</td><td><strong>${esc(row.full_name)}</strong><div class="small text-secondary">${esc(row.account_code || '')}</div></td><td><strong>${row.score.toLocaleString('vi-VN')}</strong></td>
                    <td>${row.correct}/${row.total}</td><td>${Math.floor(row.duration_seconds / 60)} phút ${row.duration_seconds % 60} giây</td><td>${row.attempts}</td><td>${esc(formatDate(row.submitted_at))}</td>
                    <td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary" data-act="attempts" data-id="${row.user_id}" data-name="${esc(row.full_name)}">Xem các bài thi</button></td></tr>`).join('')
                    || '<tr><td colspan="8" class="text-center text-secondary py-4">Chưa có học viên nào thi bộ đề này.</td></tr>'}</tbody></table></div>
                ${waiting.length ? `<div class="p-3 border-top"><strong>${waiting.length} học viên chưa có bài thi tính điểm:</strong> ${waiting.map((item) => esc(item.full_name || item.account_code)).join(', ')}</div>` : ''}`}</div>`;
    }

    // ---------- Điều hướng + sự kiện ----------
    const show = () => PANELS[activePanel].render();
    const chapterAt = (button) => bank().chapters[button.dataset.at];
    const findQuestion = (button) => questions.find((item) => String(item.id) === button.dataset.id);

    const actions = {
        ...students.actions,
        'new-bank': () => bankForm(null),
        'edit-bank': () => bankForm(bank()),
        'pick-bank': (button) => { bankId = button.dataset.id; view = { name: 'chapters' }; draft = null; show(); },
        'delete-bank'(button) {
            const item = bank();
            if (!window.confirm(`Xoá bộ đề "${bankLabel(item)}"? Toàn bộ câu hỏi, bài thi và xếp hạng của bộ này sẽ mất, không khôi phục được.`)) return;
            run(button, async () => { await api('banks/delete', { id: item.id }); await loadBanks(); show(); notice('Đã xoá bộ đề.'); });
        },
        'all-chapters': () => { view = { name: 'chapters' }; show(); },
        'open-import': () => { view = { name: 'import' }; show(); },
        'cancel-import': () => { draft = null; show(); },
        'do-import': (button) => run(button, async () => {
            try { await doImport(button); } catch (error) { await loadBanks(); show(); throw new Error(`${error.message} Bấm Nhập lại để nhập tiếp, câu đã vào không bị trùng.`); }
        }),
        'show-problems': () => { view = { name: 'questions', problem: true }; show(); },
        'open-chapter': (button) => { view = { name: 'questions', chapter: chapterAt(button).title }; show(); },
        page: (button) => { view = { ...view, page: Number(button.dataset.page) }; show(); window.scrollTo({ top: 0 }); },
        'rename-chapter'(button) {
            const { title } = chapterAt(button);
            openModal('Đổi tên chương', `<label class="form-label" for="cTitle">Tên mới (trùng tên chương khác thì 2 chương gộp làm một)</label><input class="form-control" id="cTitle" name="title" required maxlength="200" value="${esc(title)}">`, 'Lưu', async () => {
                await api('questions/chapter', { bank: bankId, chapter: title, title: formValues().title });
                closeModal();
                await loadBanks();
                show();
                notice('Đã đổi tên chương.');
            });
        },
        'delete-chapter'(button) {
            const chapter = chapterAt(button);
            if (!window.confirm(`Xoá chương "${chapter.title}" và ${chapter.choice + chapter.essay + chapter.problem} câu hỏi trong đó? Không khôi phục được.`)) return;
            run(button, async () => { await api('questions/chapter', { bank: bankId, chapter: chapter.title, title: '' }); await loadBanks(); show(); notice('Đã xoá chương.'); });
        },
        'new-question': () => questionForm(null),
        'edit-question': (button) => questionForm(findQuestion(button)),
        'delete-question'(button) {
            if (!window.confirm('Xoá câu hỏi này?')) return;
            run(button, async () => { bank().chapters = (await api('questions/delete', { bank: bankId, id: button.dataset.id })).chapters; show(); notice('Đã xoá câu hỏi.'); });
        },
        'reload-results': (button) => run(button, async () => { await Promise.all([loadRanking(), students.load()]); show(); }),
        attempts: (button) => run(button, async () => {
            const { attempts } = await api(`learn/history?bank=${bankId}&user=${button.dataset.id}`);
            openModal(`Các bài thi của ${button.dataset.name}`, `<table class="table align-middle"><thead><tr><th>Ngày</th><th>Điểm</th><th>Đúng</th><th></th></tr></thead><tbody>${attempts.filter((item) => item.submitted_at).map((item) => `<tr>
                <td>${esc(formatDate(item.submitted_at))}</td><td><strong>${item.score.toLocaleString('vi-VN')}</strong>${item.is_overtime ? ' <span class="badge text-bg-warning">Quá giờ</span>' : ''}</td><td>${item.correct}/${item.total}</td>
                <td class="text-end"><a class="btn btn-sm btn-outline-primary" target="_blank" rel="noopener" href="tinhoc_exam.html?attempt=${item.id}">Xem bài</a></td></tr>`).join('')}</tbody></table>`, '', null);
        })
    };

    const openFile = (file) => file && run(null, async () => { try { await readFile(file); } finally { show(); } });
    root.addEventListener('click', (event) => {
        const button = event.target.closest('[data-act]');
        if (button) actions[button.dataset.act]?.(button);
    });
    root.addEventListener('change', (event) => {
        const { id, dataset, files, value, checked } = event.target;
        if (id === 'docFile') openFile(files[0]);
        if (id === 'resultBank') { bankId = value; view = { name: 'chapters' }; draft = null; run(null, async () => { ranking = null; show(); await loadRanking(); show(); }); }
        if (dataset.use !== undefined) { draft.chapters[dataset.use].use = checked; show(); }
        if (dataset.rename !== undefined) draft.chapters[dataset.rename].title = value;
    });
    root.addEventListener('keydown', (event) => {
        if (event.target.id === 'bankSearch' && event.key === 'Enter' && event.target.value.trim()) { view = { name: 'questions', search: event.target.value.trim() }; show(); }
    });
    for (const type of ['dragover', 'dragleave', 'drop']) {
        root.addEventListener(type, (event) => {
            const drop = event.target.closest('#docDrop');
            if (!drop) return;
            event.preventDefault();
            drop.classList.toggle('is-over', type === 'dragover');
            if (type === 'drop') openFile(event.dataTransfer.files[0]);
        });
    }
    document.getElementById('toeicLogout').addEventListener('click', () => logout());

    async function route() {
        activePanel = PANELS[window.location.hash.slice(1)] ? window.location.hash.slice(1) : 'bo-de';
        document.querySelectorAll('[data-panel]').forEach((link) => link.classList.toggle('active', link.dataset.panel === activePanel));
        document.getElementById('toeicPanelTitle').textContent = PANELS[activePanel].title;
        document.getElementById('toeicPanelHelp').textContent = PANELS[activePanel].help;
        if (activePanel === 'ket-qua') ranking = null;
        show();
        if (activePanel === 'ket-qua') await run(null, async () => { await loadRanking(); if (activePanel === 'ket-qua') show(); });
    }

    try {
        await Promise.all([loadBanks(), students.load()]);
        window.addEventListener('hashchange', route);
        await route();
    } catch (error) {
        root.innerHTML = `<div class="alert alert-danger">${esc(error.message)}</div><button type="button" class="btn btn-primary" onclick="window.location.reload()">Thử lại</button>`;
    }
})();
