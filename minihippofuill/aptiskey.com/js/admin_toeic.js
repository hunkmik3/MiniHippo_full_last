// Trang quản lý TOEIC cho giáo viên: lớp + giao bài, học viên, bài tập, từ vựng, kết quả.
(async function () {
    if (!(await requireAdmin())) return;
    const { esc, api, formatDate, dueText, percent, sessionBadge } = window.Toeic;
    const root = document.getElementById('toeicPanel');
    const modalElement = document.getElementById('toeicModal');
    const modal = new bootstrap.Modal(modalElement);
    const GAMES = ['match', 'spell', 'listen'];
    const PANELS = {
        lop: { title: 'Lớp & giao bài', help: 'Tạo lớp, giao bài tập và bộ từ vựng kèm deadline.', render: renderClasses },
        'hoc-vien': { title: 'Học viên', help: 'Tạo tài khoản đăng nhập và xếp lớp.', render: renderStudents },
        'bai-tap': { title: 'Bài tập', help: 'Soạn bài tập dùng chung cho mọi lớp, sau đó giao ở mục Lớp & giao bài.', render: () => renderContents('exercise') },
        'tu-vung': { title: 'Từ vựng', help: 'Mỗi buổi một bộ từ. Game ghép nối, xếp chữ, nghe chọn từ tự có sẵn.', render: () => renderContents('vocab') },
        'ket-qua': { title: 'Kết quả', help: 'Ai chưa làm, nộp trễ và tỷ lệ đúng. Điểm tính theo lần làm đầu tiên.', render: renderResults }
    };

    let classes = [];
    let contents = [];
    let students = [];
    let classId = '';
    let progress = null; // { assignments, students, results } của lớp đang chọn
    let resultKind = 'exercise';
    let activePanel = '';
    let studentFilter = { classId: '', text: '' };

    // ---------- Tiện ích ----------
    const time = (value) => (value ? Date.parse(value) : null);
    const bySession = (a, b) => (a.session_number || 999) - (b.session_number || 999) || a.title.localeCompare(b.title, 'vi');
    const kindLabel = (kind) => (kind === 'vocab' ? 'Từ vựng' : 'Bài tập');
    const statusBadge = (status) => (status === 'published'
        ? '<span class="badge text-bg-success">Đã đăng</span>' : '<span class="badge text-bg-secondary">Nháp</span>');
    const formValues = () => Object.fromEntries(new FormData(document.getElementById('toeicModalForm')));
    const classOptions = (selected, emptyLabel) => `<option value="">${emptyLabel}</option>${classes.map((item) => (
        `<option value="${item.id}" ${item.id === selected ? 'selected' : ''}>${esc(item.title)}</option>`)).join('')}`;

    // Ô ngày giờ của trình duyệt dùng giờ máy, server lưu giờ UTC.
    function toInput(value) {
        if (!value) return '';
        const date = new Date(value);
        return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
    const fromInput = (value) => (value ? new Date(value).toISOString() : '');

    let noticeTimer;
    function notice(message, isError) {
        const box = document.getElementById('toeicNotice');
        box.className = `alert ${isError ? 'alert-danger' : 'alert-success'} shadow`;
        box.textContent = message;
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => { box.className = ''; box.textContent = ''; }, isError ? 9000 : 4000);
    }

    // Chạy 1 thao tác có gọi máy chủ: khoá nút, báo lỗi, tải lại phần liên quan.
    async function run(button, work) {
        if (button) button.disabled = true;
        try {
            await work();
        } catch (error) {
            notice(error.message, true);
        } finally {
            if (button) button.disabled = false;
        }
    }

    let onModalSubmit = null;
    function openModal(title, body, submitLabel, onSubmit) {
        document.getElementById('toeicModalTitle').textContent = title;
        document.getElementById('toeicModalBody').innerHTML = body;
        const submit = document.getElementById('toeicModalSubmit');
        submit.textContent = submitLabel || '';
        submit.hidden = !submitLabel;
        onModalSubmit = onSubmit;
        modal.show();
    }
    document.getElementById('toeicModalForm').addEventListener('submit', (event) => {
        event.preventDefault();
        if (onModalSubmit) run(document.getElementById('toeicModalSubmit'), onModalSubmit);
    });

    async function loadClasses() {
        classes = (await api('classes/list')).classes;
        if (!classes.some((item) => item.id === classId)) { classId = classes[0]?.id || ''; progress = null; }
    }
    const loadContents = async () => { contents = (await api('contents/list')).contents; };
    const loadStudents = async () => { students = (await api('students/list')).students; };
    async function loadProgress() {
        const wanted = classId;
        const data = wanted ? await api(`classes/progress?class=${wanted}`) : null;
        if (wanted === classId) progress = data; // bấm sang lớp khác trong lúc tải → bỏ kết quả cũ
    }

    // ---------- Lớp & giao bài ----------
    function firstResults(contentId) {
        const first = new Map();
        progress.results.forEach((row) => {
            if (row.content_id === contentId && row.kind === 'exercise' && !first.has(row.user_id)) first.set(row.user_id, row);
        });
        return first;
    }

    function assignmentRow(row) {
        const { content } = row;
        const done = content.kind === 'exercise' ? `${firstResults(content.id).size}/${progress.students.length}` : '–';
        const locked = row.opens_at && time(row.opens_at) > Date.now();
        return `<tr><td>${esc(content.session_number || '')}</td>
            <td><strong>${esc(content.title)}</strong><div class="small text-secondary">${kindLabel(content.kind)} · ${content.item_count} ${content.kind === 'vocab' ? 'từ' : 'câu'}
                ${row.is_extra ? '<span class="badge text-bg-info">Làm thêm</span>' : ''} ${content.status === 'published' ? '' : '<span class="badge text-bg-warning">Nháp, học viên chưa thấy</span>'}</div></td>
            <td>${locked ? `Mở ${esc(formatDate(row.opens_at))}` : 'Đang mở'}</td>
            <td>${row.due_at ? `${esc(formatDate(row.due_at))}<div class="small ${time(row.due_at) < Date.now() ? 'text-danger' : 'text-secondary'}">${esc(dueText(row.due_at))}</div>` : 'Không có'}</td>
            <td>${done}</td>
            <td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary" data-act="edit-assignment" data-id="${row.id}">Sửa lịch</button>
                <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-assignment" data-id="${row.id}">Gỡ</button></td></tr>`;
    }

    function renderClasses() {
        const current = classes.find((item) => item.id === classId);
        const rows = progress ? [...progress.assignments].sort((a, b) => bySession(a.content, b.content)) : [];
        root.innerHTML = `<div class="row g-3">
            <div class="col-lg-4"><div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row"><strong>Danh sách lớp</strong>
                <button type="button" class="btn btn-sm btn-primary" data-act="new-class"><i class="bi bi-plus-lg me-1"></i>Tạo lớp</button></div>
                <div class="list-group list-group-flush">${classes.map((item) => `<button type="button" class="list-group-item list-group-item-action ${item.id === classId ? 'active' : ''}" data-act="pick-class" data-id="${item.id}">
                    <strong>${esc(item.title)}</strong><div class="small">${item.teacher_name ? `${esc(item.teacher_name)} · ` : ''}${item.student_count} học viên · ${item.assignment_count} nội dung đã giao</div></button>`).join('')
                    || '<p class="text-secondary p-3 mb-0">Chưa có lớp nào. Bấm "Tạo lớp" để bắt đầu.</p>'}</div></div></div>
            <div class="col-lg-8">${!current ? '' : `<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap">
                <strong>${esc(current.title)}</strong>
                <div class="d-flex flex-wrap gap-2">
                    <button type="button" class="btn btn-sm btn-primary" data-act="assign"><i class="bi bi-send me-1"></i>Giao bài</button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" data-act="edit-class">Sửa lớp</button>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-class">Xoá lớp</button></div></div>
                <div class="table-responsive"><table class="table align-middle"><thead><tr><th>Buổi</th><th>Nội dung</th><th>Trạng thái</th><th>Deadline</th><th>Đã nộp</th><th></th></tr></thead>
                <tbody>${!progress ? '<tr><td colspan="6" class="text-center text-secondary py-4">Đang tải...</td></tr>' : rows.map(assignmentRow).join('')
                    || '<tr><td colspan="6" class="text-center text-secondary py-4">Lớp này chưa được giao bài nào.</td></tr>'}</tbody></table></div></div>`}</div></div>`;
    }

    function classForm(item) {
        openModal(item ? 'Sửa lớp' : 'Tạo lớp', `
            <label class="form-label" for="fTitle">Tên lớp</label><input class="form-control mb-3" id="fTitle" name="title" required maxlength="150" value="${esc(item?.title)}" placeholder="VD: TOEIC 450 tối 2-4-6">
            <label class="form-label" for="fTeacher">Giáo viên</label><input class="form-control mb-3" id="fTeacher" name="teacherName" maxlength="120" value="${esc(item?.teacher_name)}">
            <label class="form-label" for="fNotes">Ghi chú (chỉ giáo viên thấy)</label><textarea class="form-control" id="fNotes" name="notes" rows="2">${esc(item?.notes)}</textarea>`,
        item ? 'Lưu' : 'Tạo lớp', async () => {
            const saved = (await api('classes/save', { id: item?.id, ...formValues() })).class;
            modal.hide();
            if (!item) { classId = saved.id; progress = null; }
            await refresh();
            notice(item ? 'Đã lưu lớp.' : 'Đã tạo lớp.');
        });
    }

    function scheduleFields(row) {
        return `<div class="row g-3">
            <div class="col-md-6"><label class="form-label" for="fOpens">Mở lúc (để trống = mở ngay)</label><input class="form-control" type="datetime-local" id="fOpens" name="opensAt" value="${toInput(row?.opens_at)}"></div>
            <div class="col-md-6"><label class="form-label" for="fDue">Deadline (để trống = không có)</label><input class="form-control" type="datetime-local" id="fDue" name="dueAt" value="${toInput(row?.due_at)}"></div>
            <div class="col-12"><label class="d-flex gap-2 align-items-center"><input type="checkbox" class="form-check-input m-0" name="isExtra" ${row?.is_extra ? 'checked' : ''}>
                Bài "Làm thêm": không có deadline, không tính vào tỷ lệ đúng</label></div></div>`;
    }
    function scheduleValues() {
        const { opensAt, dueAt, isExtra } = formValues();
        return { classId, opensAt: fromInput(opensAt), dueAt: fromInput(dueAt), isExtra: Boolean(isExtra) };
    }

    function assignForm() {
        const assigned = new Set(progress.assignments.map((row) => row.content_id));
        const available = contents.filter((item) => !assigned.has(item.id)).sort((a, b) => a.kind.localeCompare(b.kind) || bySession(a, b));
        if (!available.length) { notice('Mọi bài tập và bộ từ đã được giao cho lớp này. Soạn thêm ở mục Bài tập hoặc Từ vựng.', true); return; }
        openModal('Giao bài cho lớp', `<p class="fw-semibold mb-2">Chọn nội dung (chọn được nhiều)</p>
            <div class="toeic-pick mb-3">${available.map((item) => `<label><input type="checkbox" class="form-check-input m-0" data-pick="${item.id}">
                <span>${sessionBadge(item.session_number)}${esc(item.title)} <small class="text-secondary">${kindLabel(item.kind)}, ${item.item_count} ${item.kind === 'vocab' ? 'từ' : 'câu'}</small>
                ${item.status === 'published' ? '' : statusBadge(item.status)}</span></label>`).join('')}</div>${scheduleFields()}`,
        'Giao bài', async () => {
            const contentIds = [...modalElement.querySelectorAll('[data-pick]:checked')].map((input) => input.dataset.pick);
            if (!contentIds.length) throw new Error('Chọn ít nhất 1 nội dung để giao.');
            await api('assignments/save', { ...scheduleValues(), contentIds });
            modal.hide();
            await refresh();
            notice(`Đã giao ${contentIds.length} nội dung.`);
        });
    }

    // ---------- Học viên ----------
    const isExpired = (student) => student.expires_at && time(student.expires_at) < Date.now();

    function studentRows() {
        const text = studentFilter.text.trim().toLowerCase();
        const list = students.filter((item) => (!studentFilter.classId || (studentFilter.classId === 'none' ? !item.assigned_class_id : item.assigned_class_id === studentFilter.classId))
            && (!text || [item.account_code, item.full_name, item.email, item.phone_number].some((value) => String(value || '').toLowerCase().includes(text))));
        const classTitle = new Map(classes.map((item) => [item.id, item.title]));
        return list.map((item) => `<tr><td><strong>${esc(item.account_code)}</strong></td><td>${esc(item.full_name || '')}</td>
            <td>${esc(item.email)}</td><td>${esc(classTitle.get(item.assigned_class_id) || 'Chưa có lớp')}</td>
            <td>${item.status !== 'active' ? '<span class="badge text-bg-secondary">Đã khoá</span>' : isExpired(item) ? '<span class="badge text-bg-danger">Hết hạn</span>' : '<span class="badge text-bg-success">Đang học</span>'}</td>
            <td>${item.last_login ? esc(formatDate(item.last_login)) : 'Chưa vào'}</td>
            <td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary" data-act="edit-student" data-id="${item.id}">Sửa</button>
                <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-student" data-id="${item.id}">Xoá</button></td></tr>`).join('')
            || `<tr><td colspan="7" class="text-center text-secondary py-4">${students.length ? 'Không có học viên khớp bộ lọc.' : 'Chưa có học viên nào.'}</td></tr>`;
    }

    function renderStudents() {
        root.innerHTML = `<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap">
                <div class="d-flex flex-wrap gap-2"><select class="form-select w-auto" id="studentClass" aria-label="Lọc theo lớp">${classOptions(studentFilter.classId, 'Tất cả lớp')}
                    <option value="none" ${studentFilter.classId === 'none' ? 'selected' : ''}>Chưa có lớp</option></select>
                    <input class="form-control w-auto" id="studentSearch" type="search" placeholder="Tìm mã, tên, email" aria-label="Tìm học viên" value="${esc(studentFilter.text)}"></div>
                <div class="d-flex flex-wrap gap-2"><button type="button" class="btn btn-primary" data-act="new-student"><i class="bi bi-person-plus me-1"></i>Thêm học viên</button>
                    <button type="button" class="btn btn-outline-primary" data-act="import-students"><i class="bi bi-clipboard-plus me-1"></i>Thêm cả danh sách</button></div></div>
            <div class="table-responsive"><table class="table align-middle"><thead><tr><th>Mã</th><th>Họ tên</th><th>Email đăng nhập</th><th>Lớp</th><th>Trạng thái</th><th>Vào gần nhất</th><th></th></tr></thead>
            <tbody id="studentBody">${studentRows()}</tbody></table></div></div>`;
    }

    function studentForm(item) {
        const field = (name, label, value, extra = '') => `<div class="col-md-6"><label class="form-label" for="f-${name}">${label}</label>
            <input class="form-control" id="f-${name}" name="${name}" value="${esc(value)}" ${extra}></div>`;
        openModal(item ? `Sửa học viên ${item.account_code}` : 'Thêm học viên', `<div class="row g-3">
            ${field('accountCode', 'Mã học viên', item?.account_code, 'required maxlength="60"')}
            ${field('fullName', 'Họ tên', item?.full_name, 'required maxlength="150"')}
            ${field('email', 'Email đăng nhập', item?.email, 'type="email" placeholder="Để trống: tự tạo từ mã học viên"')}
            ${field('phone', 'Số điện thoại', item?.phone_number)}
            ${field('password', item ? 'Mật khẩu mới (để trống = giữ nguyên)' : 'Mật khẩu (để trống = tự tạo)', '', 'minlength="6" autocomplete="off"')}
            <div class="col-md-6"><label class="form-label" for="f-classId">Lớp</label><select class="form-select" id="f-classId" name="classId">${classOptions(item ? item.assigned_class_id : (classes.some((c) => c.id === studentFilter.classId) ? studentFilter.classId : ''), 'Chưa có lớp')}</select></div>
            ${field('expiresAt', 'Hết hạn từ ngày (để trống = không hết hạn)', String(item?.expires_at || '').slice(0, 10), 'type="date"')}
            ${field('deviceLimit', 'Số thiết bị được dùng', item?.device_limit ?? 2, 'type="number" min="1" max="20"')}
            ${item ? `<div class="col-md-6"><label class="form-label" for="f-status">Trạng thái</label><select class="form-select" id="f-status" name="status">
                <option value="active">Đang học</option><option value="inactive" ${item.status === 'inactive' ? 'selected' : ''}>Khoá</option></select></div>` : ''}</div>`,
        item ? 'Lưu' : 'Tạo tài khoản', async () => {
            const values = formValues();
            const saved = await api('students/save', { ...values, id: item?.id });
            await refresh();
            if (saved.password) showAccounts([{ ...saved.student, password: saved.password }]);
            else { modal.hide(); notice('Đã lưu học viên.'); }
        });
    }

    // Mật khẩu chỉ hiện 1 lần (không lưu lại được) nên để sẵn dạng bảng cho giáo viên copy.
    function showAccounts(accounts, errors = []) {
        const text = ['Mã\tHọ tên\tEmail đăng nhập\tMật khẩu', ...accounts.map((item) => [item.account_code, item.full_name || '', item.email, item.password].join('\t'))].join('\n');
        openModal('Tài khoản đăng nhập', `${errors.length ? `<div class="alert alert-danger"><strong>${errors.length} dòng chưa tạo được:</strong><br>${errors.map(esc).join('<br>')}</div>` : ''}
            ${accounts.length ? `<div class="alert alert-warning py-2">Mật khẩu chỉ hiện lần này. Copy rồi gửi cho học viên.</div>
            <div class="table-responsive"><table class="table"><thead><tr><th>Mã</th><th>Họ tên</th><th>Email đăng nhập</th><th>Mật khẩu</th></tr></thead>
            <tbody>${accounts.map((item) => `<tr><td>${esc(item.account_code)}</td><td>${esc(item.full_name || '')}</td><td>${esc(item.email)}</td><td><code>${esc(item.password)}</code></td></tr>`).join('')}</tbody></table></div>` : ''}`,
        accounts.length ? 'Copy bảng (dán được vào Excel)' : '', async () => {
            await navigator.clipboard.writeText(text);
            notice('Đã copy.');
        });
    }

    function importForm() {
        openModal('Thêm cả danh sách học viên', `
            <p>Dán từ Excel, mỗi dòng 1 học viên theo thứ tự: <strong>mã học viên, họ tên, số điện thoại, email</strong>. Số điện thoại và email có thể bỏ trống. Mật khẩu tự tạo cho từng người.</p>
            <label class="form-label" for="fClass">Xếp vào lớp</label><select class="form-select mb-3" id="fClass" name="classId">${classOptions(classId, 'Chưa có lớp')}</select>
            <label class="form-label" for="fList">Danh sách</label><textarea class="form-control" id="fList" name="list" rows="9" required placeholder="TO001&#9;Nguyễn Văn An&#9;0901234567"></textarea>`,
        'Tạo tài khoản', async () => {
            const values = formValues();
            const parsed = window.ToeicParse.parseStudents(values.list);
            const errors = parsed.skipped.map((line) => `${line}: thiếu mã hoặc họ tên`);
            const created = [];
            const button = document.getElementById('toeicModalSubmit');
            for (const [index, item] of parsed.students.entries()) {
                button.textContent = `Đang tạo ${index + 1}/${parsed.students.length}...`;
                try {
                    const saved = await api('students/save', { ...item, classId: values.classId });
                    created.push({ ...saved.student, password: saved.password });
                } catch (error) {
                    errors.push(`${item.accountCode} ${item.fullName}: ${error.message}`);
                }
            }
            showAccounts(created, errors); // hiện mật khẩu trước, lỡ tải lại danh sách bị lỗi vẫn không mất
            await refresh();
        });
    }

    // ---------- Bài tập / Từ vựng ----------
    function renderContents(kind) {
        const list = contents.filter((item) => item.kind === kind).sort(bySession);
        const vocab = kind === 'vocab';
        root.innerHTML = `<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row"><strong>${list.length} ${vocab ? 'bộ từ' : 'bài tập'}</strong>
                <button type="button" class="btn btn-primary" data-act="new-content" data-kind="${kind}"><i class="bi bi-plus-lg me-1"></i>${vocab ? 'Tạo bộ từ' : 'Tạo bài tập'}</button></div>
            <div class="table-responsive"><table class="table align-middle"><thead><tr><th>Buổi</th><th>Tên</th><th>${vocab ? 'Số từ' : 'Số câu'}</th><th>Trạng thái</th><th>Sửa lần cuối</th><th></th></tr></thead>
            <tbody>${list.map((item) => `<tr><td>${esc(item.session_number || '')}</td><td><strong>${esc(item.title)}</strong></td><td>${item.item_count}</td><td>${statusBadge(item.status)}</td>
                <td>${esc(formatDate(item.updated_at))}</td><td class="text-end">
                <a class="btn btn-sm btn-outline-secondary" target="_blank" rel="noopener" href="${vocab ? 'toeic_vocab' : 'toeic_exercise'}.html?content=${item.id}">Xem thử</a>
                <button type="button" class="btn btn-sm btn-outline-primary" data-act="edit-content" data-id="${item.id}">Sửa</button>
                <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-content" data-id="${item.id}">Xoá</button></td></tr>`).join('')
                || `<tr><td colspan="6" class="text-center text-secondary py-4">Chưa có ${vocab ? 'bộ từ' : 'bài tập'} nào.</td></tr>`}</tbody></table></div></div>`;
    }

    const openEditor = (item) => window.ToeicEditor.open(root, item, {
        onSaved: () => run(null, loadContents),
        onClose: () => run(null, async () => { await loadContents(); show(); })
    });

    // ---------- Kết quả ----------
    function resultCell(row, student, first) {
        const result = first.get(student.id);
        if (result) {
            const value = percent(result.correct, result.total);
            return `<a class="toeic-cell d-inline-block text-decoration-none ${value >= 80 ? 'is-high' : value >= 50 ? 'is-mid' : 'is-low'}" target="_blank" rel="noopener"
                href="toeic_exercise.html?result=${result.id}" title="Xem bài làm">${value}%${result.is_late ? '<small>Nộp trễ</small>' : ''}</a>`;
        }
        if (row.is_extra) return '<span class="text-secondary">–</span>';
        if (row.opens_at && time(row.opens_at) > Date.now()) return '<span class="text-secondary">Chưa mở</span>';
        const overdue = row.due_at && time(row.due_at) < Date.now();
        return `<span class="toeic-cell d-inline-block ${overdue ? 'is-overdue' : ''}">${overdue ? 'Trễ hạn' : 'Chưa làm'}</span>`;
    }

    function vocabCell(row, student) {
        const best = GAMES.map((game) => Math.max(-1, ...progress.results
            .filter((result) => result.user_id === student.id && result.content_id === row.content_id && result.kind === game)
            .map((result) => percent(result.correct, result.total)))).filter((value) => value >= 0);
        if (!best.length) return '<span class="toeic-cell d-inline-block">Chưa chơi</span>';
        return `<span class="toeic-cell d-inline-block ${best.length === GAMES.length ? 'is-high' : 'is-mid'}">${best.length}/3 game<small>TB ${Math.round(best.reduce((a, b) => a + b, 0) / best.length)}%</small></span>`;
    }

    function matrixHtml() {
        const rows = progress.assignments.filter((row) => (resultKind === 'vocab' ? row.content.kind === 'vocab'
            : row.content.kind === 'exercise' && row.is_extra === (resultKind === 'extra'))).sort((a, b) => bySession(a.content, b.content));
        if (!progress.students.length) return '<p class="text-secondary text-center py-4 mb-0">Lớp này chưa có học viên.</p>';
        if (!rows.length) return '<p class="text-secondary text-center py-4 mb-0">Lớp này chưa được giao nội dung nào thuộc mục đang chọn.</p>';
        const firsts = new Map(rows.map((row) => [row.id, firstResults(row.content_id)]));
        const summary = resultKind === 'exercise';
        return `<div class="toeic-matrix"><table class="table align-middle"><thead><tr><th>Học viên</th>
            ${summary ? '<th>Đã nộp</th><th>Trung bình</th>' : ''}
            ${rows.map((row) => `<th>${row.content.session_number ? `Buổi ${row.content.session_number}<br>` : ''}${esc(row.content.title)}${row.due_at ? `<div class="fw-normal">Hạn ${esc(formatDate(row.due_at))}</div>` : ''}</th>`).join('')}</tr></thead>
            <tbody>${progress.students.map((student) => {
                const done = rows.map((row) => firsts.get(row.id).get(student.id)).filter(Boolean);
                const average = done.length ? `${Math.round(done.reduce((sum, item) => sum + percent(item.correct, item.total), 0) / done.length)}%` : '–';
                return `<tr><td><strong>${esc(student.full_name || student.account_code)}</strong><div class="small text-secondary">${esc(student.account_code)}</div></td>
                    ${summary ? `<td>${done.length}/${rows.length}</td><td><strong>${average}</strong></td>` : ''}
                    ${rows.map((row) => `<td>${resultKind === 'vocab' ? vocabCell(row, student) : resultCell(row, student, firsts.get(row.id))}</td>`).join('')}</tr>`;
            }).join('')}</tbody></table></div>`;
    }

    function renderResults() {
        const tab = (kind, label) => `<button type="button" class="btn ${resultKind === kind ? 'btn-primary' : 'btn-outline-primary'}" data-act="result-kind" data-kind="${kind}">${label}</button>`;
        root.innerHTML = `<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap">
                <select class="form-select w-auto" id="resultClass" aria-label="Chọn lớp">${classes.length ? classes.map((item) => `<option value="${item.id}" ${item.id === classId ? 'selected' : ''}>${esc(item.title)}</option>`).join('') : '<option value="">Chưa có lớp</option>'}</select>
                <div class="d-flex flex-wrap gap-2">${tab('exercise', 'Bài tập')}${tab('extra', 'Làm thêm')}${tab('vocab', 'Từ vựng')}
                    <button type="button" class="btn btn-outline-secondary" data-act="reload"><i class="bi bi-arrow-clockwise me-1"></i>Tải lại</button></div></div>
            <div class="vstep-panel-body p-0">${!classId ? '<p class="text-secondary text-center py-4 mb-0">Chưa có lớp nào.</p>' : progress ? matrixHtml() : '<p class="text-secondary text-center py-4 mb-0">Đang tải...</p>'}</div></div>`;
    }

    // ---------- Điều hướng + sự kiện ----------
    async function refresh() {
        await Promise.all([loadClasses(), loadStudents()]);
        await loadProgress();
        show();
    }

    function show() {
        if (!window.ToeicEditor.isOpen()) PANELS[activePanel].render();
    }

    async function pickClass(id) {
        classId = id;
        progress = null;
        show();
        await loadProgress();
        show();
    }

    const find = (list, button) => list.find((item) => item.id === button.dataset.id);
    const actions = {
        'new-class': () => classForm(null),
        'edit-class': () => classForm(classes.find((item) => item.id === classId)),
        'pick-class': (button) => run(null, () => pickClass(button.dataset.id)),
        'delete-class'(button) {
            const item = classes.find((entry) => entry.id === classId);
            if (!window.confirm(`Xoá lớp "${item.title}"? ${item.student_count} học viên sẽ thành "Chưa có lớp", tài khoản và bài đã nộp vẫn còn.`)) return;
            run(button, async () => { await api('classes/delete', { id: item.id }); await refresh(); notice('Đã xoá lớp.'); });
        },
        // Bấm lúc dữ liệu lớp còn đang tải: chờ tải xong rồi mở khung giao bài.
        assign: (button) => run(button, async () => {
            if (!progress) await loadProgress();
            if (progress) assignForm();
        }),
        'edit-assignment'(button) {
            const row = find(progress.assignments, button);
            openModal(`Sửa lịch: ${row.content.title}`, scheduleFields(row), 'Lưu', async () => {
                await api('assignments/save', { ...scheduleValues(), contentIds: [row.content_id] });
                modal.hide();
                await refresh();
                notice('Đã lưu lịch. Bài nộp trước đó giữ nguyên trạng thái đúng hạn hoặc trễ.');
            });
        },
        'delete-assignment'(button) {
            const row = find(progress.assignments, button);
            if (!window.confirm(`Gỡ "${row.content.title}" khỏi lớp này? Bài học viên đã nộp vẫn được giữ, giao lại sẽ thấy lại.`)) return;
            run(button, async () => { await api('assignments/delete', { id: row.id }); await refresh(); notice('Đã gỡ khỏi lớp.'); });
        },
        'new-student': () => studentForm(null),
        'edit-student': (button) => studentForm(find(students, button)),
        'import-students': () => importForm(),
        'delete-student'(button) {
            const item = find(students, button);
            if (!window.confirm(`Xoá học viên ${item.account_code} ${item.full_name || ''}? Tài khoản và toàn bộ bài đã nộp sẽ mất, không khôi phục được.`)) return;
            run(button, async () => { await api('students/delete', { id: item.id }); await refresh(); notice('Đã xoá học viên.'); });
        },
        'new-content': (button) => openEditor({ kind: button.dataset.kind, title: '', session_number: null, status: 'draft', data: {} }),
        'edit-content': (button) => run(button, async () => openEditor((await api(`contents/get?id=${button.dataset.id}`)).content)),
        'delete-content'(button) {
            const item = find(contents, button);
            if (!window.confirm(`Xoá "${item.title}"? Nội dung sẽ bị gỡ khỏi mọi lớp và không khôi phục được.`)) return;
            run(button, async () => { await api('contents/delete', { id: item.id }); await Promise.all([loadContents(), refresh()]); show(); notice('Đã xoá.'); });
        },
        'result-kind': (button) => { resultKind = button.dataset.kind; show(); },
        reload: (button) => run(button, refresh)
    };

    root.addEventListener('click', (event) => {
        const button = event.target.closest('[data-act]');
        if (button && !window.ToeicEditor.isOpen()) actions[button.dataset.act]?.(button);
    });
    root.addEventListener('change', (event) => {
        if (event.target.id === 'studentClass') { studentFilter.classId = event.target.value; document.getElementById('studentBody').innerHTML = studentRows(); }
        if (event.target.id === 'resultClass') run(null, () => pickClass(event.target.value));
    });
    root.addEventListener('input', (event) => {
        if (event.target.id === 'studentSearch') { studentFilter.text = event.target.value; document.getElementById('studentBody').innerHTML = studentRows(); }
    });
    document.getElementById('toeicLogout').addEventListener('click', () => { if (window.ToeicEditor.canLeave()) logout(); });

    function route() {
        const next = PANELS[window.location.hash.slice(1)] ? window.location.hash.slice(1) : 'lop';
        if (next !== activePanel && window.ToeicEditor.isOpen()) {
            if (!window.ToeicEditor.canLeave()) { window.history.replaceState(null, '', `#${activePanel}`); return; }
            window.ToeicEditor.destroy();
        }
        activePanel = next;
        document.querySelectorAll('[data-panel]').forEach((link) => link.classList.toggle('active', link.dataset.panel === next));
        document.getElementById('toeicPanelTitle').textContent = PANELS[next].title;
        document.getElementById('toeicPanelHelp').textContent = PANELS[next].help;
        show();
    }

    try {
        await Promise.all([loadClasses(), loadContents(), loadStudents()]);
        window.addEventListener('hashchange', route);
        route();
        await loadProgress();
        show();
    } catch (error) {
        root.innerHTML = `<div class="alert alert-danger">${esc(error.message)}</div><button type="button" class="btn btn-primary" onclick="window.location.reload()">Thử lại</button>`;
    }
})();
