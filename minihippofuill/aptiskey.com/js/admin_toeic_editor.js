// Khung soạn bài tập + bộ từ vựng TOEIC (dùng trong admin_toeic.html).
// ToeicEditor.open(root, content, { onSaved, onClose }) — content = { id?, kind, title, session_number, status, data }
(function () {
    const { esc, api, speak } = window.Toeic;
    const { parseQuestions, parseKey, applyKey, parseWords } = window.ToeicParse;
    const LETTERS = 'ABCDEF';
    const MAX_UPLOAD = 50 * 1024 * 1024;
    const JSON_LIMIT = 3 * 1024 * 1024;
    const CHUNK = 2 * 1024 * 1024;

    let root = null;
    let content = null;
    let hooks = {};
    let dirty = false;
    let uploading = 0;

    const isVocab = () => content.kind === 'vocab';
    const newQuestion = (type, options = ['', '', '', '']) => (type === 'fill'
        ? { prompt: '', answer: '', explain: '', audio: '', image: '' }
        : { prompt: '', options: [...options], answer: null, explain: '', audio: '', image: '' });
    const newSection = (type = 'choice') => ({ type, title: '', passage: '', audio: '', image: '', caseSensitive: true, questions: [] });
    const newWord = () => ({ word: '', ipa: '', meaning: '', example: '', audio: '' });
    const isMissing = (section, question) => (section.type === 'fill' ? !String(question.answer || '').trim() : question.answer === null);

    // ---------- Tải file lên (cùng API với các trang quản lý khác) ----------
    const AUDIO = /\.(mp3|m4a|aac|wav|ogg|opus|webm|flac)$/i;
    const IMAGE = /\.(png|jpe?g|webp|gif)$/i;

    function toBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
            reader.onerror = () => reject(new Error('Không đọc được file từ máy.'));
            reader.readAsDataURL(blob);
        });
    }

    async function upload(file) {
        const kind = AUDIO.test(file.name) ? 'audio' : IMAGE.test(file.name) ? 'image' : '';
        if (!kind) throw new Error(`${file.name}: chỉ nhận audio (mp3, m4a, wav...) hoặc hình (png, jpg, webp, gif).`);
        if (file.size > MAX_UPLOAD) throw new Error(`${file.name}: file quá lớn (tối đa 50MB).`);
        const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const filePath = `${kind === 'audio' ? 'audio' : 'images'}/toeic/${id}${extension}`;
        const send = (body) => api('/api/upload-audio', { filePath, ...body });
        let result;
        if (file.size <= JSON_LIMIT) {
            result = await send({ content: await toBase64(file), message: `Upload TOEIC media: ${filePath}` });
        } else {
            const info = { uploadId: `toeic-${id}`, chunkCount: Math.ceil(file.size / CHUNK), contentType: file.type || '', sizeBytes: file.size };
            for (let chunkIndex = 0; chunkIndex < info.chunkCount; chunkIndex += 1) {
                const chunk = file.slice(chunkIndex * CHUNK, (chunkIndex + 1) * CHUNK);
                await send({ action: 'upload-r2-chunk', ...info, chunkIndex, content: await toBase64(chunk) });
            }
            result = await send({ action: 'complete-r2-chunk-upload', ...info });
        }
        if (!result.rawUrl) throw new Error(`${file.name}: máy chủ không trả về đường dẫn file.`);
        return { kind, url: result.rawUrl };
    }

    // Tải lần lượt từng file; place(file, kết quả) gắn vào đúng chỗ. File lỗi không làm hỏng file khác.
    async function uploadAll(files, place) {
        const errors = [];
        const editing = content;
        uploading += 1;
        try {
            for (const [index, file] of files.entries()) {
                setStatus(`Đang tải file ${index + 1}/${files.length}: ${file.name}`);
                try {
                    place(file, await upload(file), index);
                    dirty = true;
                } catch (error) {
                    errors.push(error.message);
                }
            }
        } finally {
            uploading -= 1;
        }
        if (editing !== content) return; // đã đóng khung soạn trong lúc tải
        render();
        setStatus(errors.length ? `Có ${errors.length} file lỗi: ${errors.join(' ')}` : `Đã tải ${files.length} file. Nhớ bấm lưu.`, errors.length > 0);
    }

    // ---------- Vẽ khung soạn ----------
    function mediaHtml(item, attrs, kinds = ['audio', 'image']) {
        const labels = { audio: 'Audio', image: 'Hình' };
        const show = {
            audio: (url) => `<audio controls preload="none" src="${esc(url)}"></audio>`,
            image: (url) => `<img src="${esc(url)}" alt="Hình đã tải">`
        };
        return `<div class="toeic-media">${kinds.map((kind) => (item[kind]
            ? `${show[kind](item[kind])}<button type="button" class="btn btn-sm btn-outline-danger" data-act="clear-media" data-kind="${kind}" ${attrs}>Bỏ ${labels[kind].toLowerCase()}</button>`
            : `<label class="btn btn-sm btn-outline-secondary"><i class="bi ${kind === 'audio' ? 'bi-volume-up' : 'bi-image'} me-1"></i>${labels[kind]}
                <input type="file" class="d-none" data-upload="${kind}" accept="${kind === 'audio' ? 'audio/*' : 'image/*'}" ${attrs}></label>`)).join('')}</div>`;
    }

    function questionHtml(section, question, s, q, number) {
        const at = `data-s="${s}" data-q="${q}"`;
        const answer = section.type === 'fill'
            ? `<input class="form-control mt-2" ${at} data-field="answer" value="${esc(question.answer)}" aria-label="Đáp án câu ${number}" placeholder="Đáp án đúng. Nhiều đáp án cách nhau bằng dấu / có khoảng trắng 2 bên: What time / When">`
            : `<div class="toeic-edit-options">${question.options.map((option, o) => `<label title="Chọn tròn = đáp án đúng">
                <input type="radio" name="answer-${s}-${q}" ${at} data-answer="${o}" ${question.answer === o ? 'checked' : ''} aria-label="Đáp án đúng của câu ${number} là ${LETTERS[o]}">
                <b>${LETTERS[o]}</b><input class="form-control" ${at} data-option="${o}" value="${esc(option)}" aria-label="Phương án ${LETTERS[o]} câu ${number}" placeholder="Để trống nếu chỉ nghe rồi chọn ${LETTERS[o]}"></label>`).join('')}</div>`;
        return `<div class="toeic-edit-question ${isMissing(section, question) ? 'is-missing' : ''}">
            <span class="toeic-number">${number}</span>
            <div>
                <textarea class="form-control" rows="${Math.min(5, String(question.prompt).split('\n').length)}" ${at} data-field="prompt" aria-label="Câu hỏi ${number}" placeholder="Câu hỏi. Chỗ trống gõ ____ (để trống nếu chỉ có audio/hình)">${esc(question.prompt)}</textarea>
                ${answer}
                <input class="form-control mt-2" ${at} data-field="explain" value="${esc(question.explain)}" aria-label="Giải thích câu ${number}" placeholder="Giải thích (không bắt buộc), học viên thấy sau khi nộp">
                <div class="d-flex flex-wrap justify-content-between align-items-end gap-2">
                    ${mediaHtml(question, at)}
                    <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-question" ${at}>Xoá câu</button>
                </div>
            </div></div>`;
    }

    function sectionHtml(section, s, firstNumber) {
        const at = `data-s="${s}"`;
        return `<section class="toeic-edit-section">
            <header>
                <strong>Phần ${s + 1}</strong>
                <select class="form-select form-select-sm w-auto" ${at} data-act="section-type" aria-label="Dạng bài của phần ${s + 1}">
                    <option value="choice" ${section.type === 'choice' ? 'selected' : ''}>Chọn đáp án A, B, C, D</option>
                    <option value="fill" ${section.type === 'fill' ? 'selected' : ''}>Điền từ / nghe viết đáp án</option>
                </select>
                <span class="text-secondary small me-auto">${section.questions.length} câu</span>
                <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-section" ${at}>Xoá phần</button>
            </header>
            <div>
                <input class="form-control mb-2" ${at} data-field="title" value="${esc(section.title)}" aria-label="Tiêu đề phần" placeholder="Tiêu đề phần, VD: Nghe mô tả tranh, chọn A, B, C, D">
                <textarea class="form-control" rows="2" ${at} data-field="passage" aria-label="Đoạn văn hoặc hướng dẫn chung" placeholder="Đoạn văn hoặc hướng dẫn chung cho cả phần (không bắt buộc)">${esc(section.passage)}</textarea>
                <div class="d-flex flex-wrap align-items-center gap-2">
                    ${mediaHtml(section, at)}<span class="text-secondary small mt-2">Audio, hình dùng chung cho cả phần</span>
                </div>
                ${section.type === 'fill' ? `<label class="d-flex align-items-center gap-2 mt-2"><input type="checkbox" class="form-check-input m-0" ${at} data-act="case" ${section.caseSensitive !== false ? 'checked' : ''}>
                    Bắt buộc viết hoa đúng (VD: Did, không nhận did)</label>` : ''}
                <details class="mt-3" ${section.questions.length ? '' : 'open'}>
                    <summary class="fw-semibold">Dán câu hỏi từ Word</summary>
                    <textarea class="form-control mt-2" rows="7" data-paste="${s}" aria-label="Dán câu hỏi vào đây" placeholder="1. I would like ____ by your office.&#10;(A) drop&#10;(B) to drop&#10;(C) dropping&#10;(D) will drop&#10;2. ...&#10;&#10;Đáp án&#10;1B 2C"></textarea>
                    <button type="button" class="btn btn-sm btn-primary mt-2" data-act="paste-questions" ${at}>Thêm các câu này</button>
                </details>
                <details class="mt-2">
                    <summary class="fw-semibold">Dán bảng đáp án / tải nhiều file cùng lúc</summary>
                    <div class="d-flex gap-2 mt-2"><input class="form-control" data-key="${s}" aria-label="Bảng đáp án" placeholder="${section.type === 'fill' ? '1. Did; 2. Where' : '1B 2C 3D'} (đánh số lại từ 1 trong phần này)">
                        <button type="button" class="btn btn-outline-primary" data-act="paste-key" ${at}>Điền đáp án</button></div>
                    <label class="btn btn-sm btn-outline-secondary mt-2"><i class="bi bi-files me-1"></i>Chọn nhiều audio hoặc hình
                        <input type="file" class="d-none" multiple accept="audio/*,image/*" data-upload-many="${s}"></label>
                    <span class="text-secondary small ms-1">Xếp theo tên file: file 1 vào câu 1, file 2 vào câu 2...</span>
                </details>
                <div class="mt-3">${section.questions.map((question, q) => questionHtml(section, question, s, q, firstNumber + q)).join('')}</div>
                <div class="d-flex flex-wrap align-items-center gap-2 pt-3 border-top">
                    <button type="button" class="btn btn-outline-primary" data-act="add-questions" ${at}><i class="bi bi-plus-lg me-1"></i>Thêm</button>
                    <input type="number" class="form-control" style="width:80px" min="1" max="100" value="1" data-count="${s}" aria-label="Số câu trống muốn thêm"> <span>câu trống</span>
                </div>
            </div></section>`;
    }

    function exerciseHtml() {
        let number = 1;
        return `<div class="vstep-panel mb-3"><div class="vstep-panel-body">
                <label class="form-label fw-semibold" for="toeicTheory">Lý thuyết ngắn (không bắt buộc)</label>
                <textarea class="form-control" id="toeicTheory" rows="5" data-field="theory" placeholder="Hiện ở đầu bài. Muốn in đậm thì đặt giữa 2 cặp dấu sao: **would like + to V**">${esc(content.data.theory)}</textarea>
            </div></div>
            ${content.data.sections.map((section, s) => {
                const html = sectionHtml(section, s, number);
                number += section.questions.length;
                return html;
            }).join('')}
            <button type="button" class="btn btn-outline-primary mb-3" data-act="add-section"><i class="bi bi-plus-lg me-1"></i>Thêm phần</button>`;
    }

    function vocabHtml() {
        const cell = (item, w, field, label) => `<td><input class="form-control" data-w="${w}" data-field="${field}" value="${esc(item[field])}" aria-label="${label} dòng ${w + 1}"></td>`;
        return `<div class="vstep-panel mb-3"><div class="vstep-panel-body">
                <details ${content.data.words.length ? '' : 'open'}>
                    <summary class="fw-semibold">Dán từ Excel hoặc Word</summary>
                    <p class="text-secondary small mb-2 mt-2">Mỗi dòng 1 từ, các cột theo thứ tự: từ, phiên âm, nghĩa, ví dụ. Cũng nhận kiểu "invoice /ˈɪnvɔɪs/: hoá đơn".</p>
                    <textarea class="form-control" rows="6" id="toeicPasteWords" aria-label="Dán từ vựng vào đây"></textarea>
                    <button type="button" class="btn btn-sm btn-primary mt-2" data-act="paste-words">Thêm các từ này</button>
                </details>
                <div class="d-flex flex-wrap align-items-center gap-2 mt-3">
                    <label class="btn btn-sm btn-outline-secondary"><i class="bi bi-files me-1"></i>Tải nhiều audio phát âm
                        <input type="file" class="d-none" multiple accept="audio/*" data-upload-words></label>
                    <span class="text-secondary small">Đặt tên file giống từ (invoice.mp3). Từ chưa có audio sẽ dùng giọng đọc của máy học viên.</span>
                </div>
            </div></div>
            <div class="vstep-panel mb-3"><div class="table-responsive"><table class="table align-middle">
                <thead><tr><th>#</th><th>Từ</th><th>Phiên âm</th><th>Nghĩa</th><th>Ví dụ</th><th>Phát âm</th><th></th></tr></thead>
                <tbody>${content.data.words.map((item, w) => `<tr><td>${w + 1}</td>
                    ${cell(item, w, 'word', 'Từ')}${cell(item, w, 'ipa', 'Phiên âm')}${cell(item, w, 'meaning', 'Nghĩa')}${cell(item, w, 'example', 'Ví dụ')}
                    <td><div class="d-flex gap-1"><button type="button" class="btn btn-sm btn-outline-primary" data-act="speak" data-w="${w}" aria-label="Nghe thử dòng ${w + 1}"><i class="bi bi-volume-up"></i></button>
                        ${item.audio ? `<button type="button" class="btn btn-sm btn-outline-danger" data-act="clear-media" data-kind="audio" data-w="${w}">Bỏ audio</button>`
                            : `<label class="btn btn-sm btn-outline-secondary">Audio<input type="file" class="d-none" accept="audio/*" data-upload="audio" data-w="${w}"></label>`}</div></td>
                    <td><button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-word" data-w="${w}" aria-label="Xoá dòng ${w + 1}"><i class="bi bi-trash"></i></button></td></tr>`).join('')
                    || '<tr><td colspan="7" class="text-center text-secondary py-4">Chưa có từ nào</td></tr>'}</tbody></table></div>
                <div class="p-3"><button type="button" class="btn btn-outline-primary" data-act="add-word"><i class="bi bi-plus-lg me-1"></i>Thêm 1 từ</button></div></div>`;
    }

    function render() {
        const page = isVocab() ? 'toeic_vocab.html' : 'toeic_exercise.html';
        const published = content.status === 'published';
        root.innerHTML = `<div class="toeic-editor">
            <button type="button" class="btn btn-link px-0 mb-2" data-act="close"><i class="bi bi-arrow-left me-1"></i>Về danh sách</button>
            <div class="vstep-panel mb-3"><div class="vstep-panel-body row g-3">
                <div class="col-md-9"><label class="form-label fw-semibold" for="toeicTitle">${isVocab() ? 'Tên bộ từ' : 'Tên bài tập'}</label>
                    <input class="form-control" id="toeicTitle" maxlength="200" data-field="title" value="${esc(content.title)}"></div>
                <div class="col-md-3"><label class="form-label fw-semibold" for="toeicSession">Buổi số</label>
                    <input class="form-control" id="toeicSession" type="number" min="1" max="200" data-field="session_number" value="${esc(content.session_number ?? '')}"></div>
            </div></div>
            ${isVocab() ? vocabHtml() : exerciseHtml()}
            <div class="toeic-save-bar">
                <button type="button" class="btn btn-primary" data-act="save" data-status="published">${published ? 'Lưu thay đổi' : 'Lưu và đăng'}</button>
                <button type="button" class="btn btn-outline-secondary" data-act="save" data-status="draft">${published ? 'Chuyển về nháp' : 'Lưu nháp'}</button>
                ${content.id ? `<a class="btn btn-outline-primary" target="_blank" rel="noopener" href="${page}?content=${content.id}">Xem thử bản đã lưu</a>` : ''}
                <span id="toeicEditorStatus" class="small" role="status"></span>
            </div></div>`;
    }

    function setStatus(message, isError) {
        const element = root.querySelector('#toeicEditorStatus');
        if (!element) return;
        element.textContent = message;
        element.className = `small ${isError ? 'text-danger' : 'text-success'}`;
    }

    // ---------- Thao tác ----------
    // Phần tử đang được bấm/gõ thuộc về: câu hỏi, phần, từ vựng, hay cả bài.
    function targetOf(element) {
        const { s, q, w } = element.dataset;
        if (w !== undefined) return content.data.words[w];
        if (q !== undefined) return content.data.sections[s].questions[q];
        if (s !== undefined) return content.data.sections[s];
        return element.dataset.field === 'theory' ? content.data : content;
    }

    function onInput(event) {
        const input = event.target;
        if (input.dataset.field) targetOf(input)[input.dataset.field] = input.value;
        else if (input.dataset.option !== undefined) targetOf(input).options[input.dataset.option] = input.value;
        else if (input.dataset.answer !== undefined) targetOf(input).answer = Number(input.dataset.answer);
        else return;
        dirty = true;
        if (input.dataset.q !== undefined) {
            input.closest('.toeic-edit-question').classList.toggle('is-missing', isMissing(content.data.sections[input.dataset.s], targetOf(input)));
        }
    }

    function onChange(event) {
        const input = event.target;
        const files = [...(input.files || [])].sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));
        if (input.dataset.act === 'section-type') {
            const section = targetOf(input);
            section.type = input.value;
            // Đổi dạng: giữ câu hỏi, đáp án phải nhập lại vì 2 dạng khác nhau.
            section.questions = section.questions.map((question) => ({ ...newQuestion(input.value), ...question,
                ...(input.value === 'fill' ? { answer: '', options: undefined } : { answer: null, options: question.options || ['', '', '', ''] }) }));
            dirty = true;
            render();
        } else if (input.dataset.act === 'case') {
            targetOf(input).caseSensitive = input.checked;
            dirty = true;
        } else if (!files.length) {
            // không phải ô chọn file
        } else if (input.dataset.upload) {
            const target = targetOf(input);
            uploadAll(files.slice(0, 1), (file, { kind, url }) => {
                if (kind !== input.dataset.upload) throw new Error(`${file.name}: chọn đúng loại file ${input.dataset.upload === 'audio' ? 'audio' : 'hình'}.`);
                target[kind] = url;
            });
        } else if (input.dataset.uploadMany !== undefined) {
            const section = content.data.sections[input.dataset.uploadMany];
            const order = { audio: 0, image: 0 };
            const extra = files.length - section.questions.length;
            if (!section.questions.length || extra > section.questions.length) {
                setStatus(`Phần này có ${section.questions.length} câu, bạn chọn ${files.length} file. Thêm đủ câu trước rồi tải lại.`, true);
                return;
            }
            uploadAll(files, (file, { kind, url }) => {
                const question = section.questions[order[kind]];
                order[kind] += 1;
                if (!question) throw new Error(`${file.name}: dư file, không còn câu để gắn.`);
                question[kind] = url;
            });
        } else if (input.dataset.uploadWords !== undefined) {
            const fold = (value) => String(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
            const items = files.map((file) => ({ file, word: content.data.words.find((entry) => fold(entry.word) === fold(file.name.replace(/\.[^.]+$/, ''))) }));
            const unknown = items.filter((item) => !item.word).map((item) => item.file.name);
            if (unknown.length) { setStatus(`Không có từ nào trùng tên file: ${unknown.join(', ')}. Đổi tên file rồi chọn lại.`, true); return; }
            uploadAll(files, (file, { url }, index) => { items[index].word.audio = url; });
        }
    }

    function pasteQuestions(s) {
        const section = content.data.sections[s];
        const { type, questions, skipped, missing } = parseQuestions(root.querySelector(`[data-paste="${s}"]`).value);
        if (!questions.length) { setStatus('Chưa đọc được câu nào. Mỗi câu cần bắt đầu bằng số thứ tự, VD: 1. ...', true); return; }
        if (section.questions.length && section.type !== type) {
            setStatus(`Các câu vừa dán là dạng ${type === 'fill' ? 'điền từ' : 'chọn đáp án'}, khác với phần này. Thêm phần mới rồi dán vào đó.`, true);
            return;
        }
        section.type = type;
        section.questions.push(...questions.map((question) => ({ ...newQuestion(type), ...question })));
        dirty = true;
        render();
        setStatus([`Đã thêm ${questions.length} câu.`,
            missing.length ? `${missing.length} câu chưa có đáp án (số màu đỏ).` : '',
            skipped.length ? `Bỏ qua ${skipped.length} dòng không thuộc câu nào: "${skipped.slice(0, 3).join('", "')}".` : ''].filter(Boolean).join(' '), missing.length > 0);
    }

    const actions = {
        close() {
            if (canLeave()) { const { onClose } = hooks; destroy(); onClose?.(); }
        },
        'add-section'() { content.data.sections.push(newSection()); },
        'delete-section'(button) {
            const section = targetOf(button);
            if (section.questions.length && !window.confirm(`Xoá phần này cùng ${section.questions.length} câu hỏi?`)) return false;
            content.data.sections.splice(button.dataset.s, 1);
        },
        'add-questions'(button) {
            const section = targetOf(button);
            const count = Math.min(100, Math.max(1, Number(root.querySelector(`[data-count="${button.dataset.s}"]`).value) || 1));
            for (let i = 0; i < count; i += 1) section.questions.push(newQuestion(section.type));
        },
        'delete-question'(button) { content.data.sections[button.dataset.s].questions.splice(button.dataset.q, 1); },
        'clear-media'(button) { targetOf(button)[button.dataset.kind] = ''; },
        'paste-questions'(button) { pasteQuestions(button.dataset.s); return false; },
        'paste-key'(button) {
            const section = targetOf(button);
            const key = parseKey(root.querySelector(`[data-key="${button.dataset.s}"]`).value);
            if (!Object.keys(key).length) { setStatus('Chưa đọc được đáp án. VD: 1B 2C 3D', true); return false; }
            const missing = applyKey(section.questions, key, section.type);
            dirty = true;
            render();
            setStatus(missing.length ? `Chưa điền được đáp án cho câu ${missing.join(', ')} của phần này.` : `Đã điền đáp án ${section.questions.length} câu.`, missing.length > 0);
            return false;
        },
        'add-word'() { content.data.words.push(newWord()); },
        'delete-word'(button) { content.data.words.splice(button.dataset.w, 1); },
        speak(button) { speak(targetOf(button)); return false; },
        'paste-words'() {
            const { words, skipped } = parseWords(root.querySelector('#toeicPasteWords').value);
            if (!words.length) { setStatus('Chưa đọc được từ nào. Mỗi dòng cần có từ và nghĩa.', true); return false; }
            content.data.words.push(...words.map((item) => ({ ...newWord(), ...item })));
            dirty = true;
            render();
            setStatus(`Đã thêm ${words.length} từ.${skipped.length ? ` Bỏ qua ${skipped.length} dòng thiếu nghĩa: "${skipped.slice(0, 3).join('", "')}".` : ''}`, skipped.length > 0);
            return false;
        },
        save(button) { save(button); return false; }
    };

    async function save(button) {
        if (uploading) { setStatus('Đợi tải file xong rồi lưu nhé.', true); return; }
        const status = button.dataset.status;
        if (status === 'draft' && content.status === 'published' && !window.confirm('Chuyển về nháp thì học viên không thấy bài này nữa. Tiếp tục?')) return;
        const editing = content;
        root.querySelectorAll('[data-act="save"]').forEach((element) => { element.disabled = true; });
        setStatus('Đang lưu...');
        try {
            const result = await api('contents/save', {
                id: content.id, kind: content.kind, title: content.title, sessionNumber: content.session_number, status, data: content.data
            });
            if (editing !== content) return;
            content = result.content;
            dirty = false;
            render();
            setStatus(`${status === 'published' ? 'Đã lưu và đăng.' : 'Đã lưu nháp, học viên chưa thấy.'}${result.regraded ? ` Đã chấm lại ${result.regraded} bài nộp theo đáp án mới.` : ''}`);
            hooks.onSaved?.(content);
        } catch (error) {
            root.querySelectorAll('[data-act="save"]').forEach((element) => { element.disabled = false; });
            setStatus(error.message, true);
        }
    }

    function onClick(event) {
        const button = event.target.closest('button[data-act]');
        if (!button || !content || !actions[button.dataset.act]) return; // nút "Sửa", "Tạo" của trang ngoài
        if (actions[button.dataset.act](button) === false || !content) return;
        dirty = true;
        render();
    }

    function canLeave() {
        return !content || (!dirty && !uploading) || window.confirm('Nội dung đang soạn chưa lưu. Bỏ các thay đổi này?');
    }

    function destroy() {
        content = null;
        dirty = false;
    }

    window.addEventListener('beforeunload', (event) => { if (content && (dirty || uploading)) event.preventDefault(); });

    function open(element, item, options = {}) {
        if (root !== element) {
            root = element;
            root.addEventListener('input', (event) => { if (content) onInput(event); });
            root.addEventListener('change', (event) => { if (content) onChange(event); });
            root.addEventListener('click', onClick);
        }
        hooks = options;
        content = structuredClone(item);
        content.data = isVocab() ? { words: [], ...content.data } : { theory: '', sections: [newSection()], ...content.data };
        dirty = false;
        render();
        window.scrollTo(0, 0);
    }

    window.ToeicEditor = { open, canLeave, destroy, isOpen: () => Boolean(content) };
})();
