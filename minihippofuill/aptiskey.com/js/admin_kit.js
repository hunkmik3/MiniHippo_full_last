// Phần dùng chung của trang quản lý TOEIC và Tin học: thông báo, cửa sổ nhập liệu, mục Học viên.
// Trang cần có #toeicNotice, #toeicModal (xem admin_toeic.html) và nạp trước js/toeic_common.js, js/toeic_parse.js.
(function () {
    const { esc, formatDate } = window.Toeic;
    const element = (id) => document.getElementById(id);
    const modal = new bootstrap.Modal(element('toeicModal'));

    let noticeTimer;
    function notice(message, isError) {
        const box = element('toeicNotice');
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
        element('toeicModalTitle').textContent = title;
        element('toeicModalBody').innerHTML = body;
        const submit = element('toeicModalSubmit');
        submit.textContent = submitLabel || '';
        submit.hidden = !submitLabel;
        onModalSubmit = onSubmit;
        modal.show();
    }
    element('toeicModalForm').addEventListener('submit', (event) => {
        event.preventDefault();
        if (onModalSubmit) run(element('toeicModalSubmit'), onModalSubmit);
    });
    const formValues = () => Object.fromEntries(new FormData(element('toeicModalForm')));

    const statusBadge = (status) => (status === 'published'
        ? '<span class="badge text-bg-success">Đã đăng</span>' : '<span class="badge text-bg-secondary">Nháp</span>');

    // Mỗi dòng 1 học viên, mật khẩu chỉ hiện 1 lần (không lưu lại được) nên để sẵn dạng bảng cho giáo viên copy.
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

    // Mục Học viên. Học viên được chia nhóm theo lớp (TOEIC) hoặc theo trường (Tin học):
    //   group: { field (tên gửi lên server), column (cột trong dữ liệu trả về), label, all, none, importLabel,
    //            options() → [{ id, title }], current() → nhóm chọn sẵn khi thêm cả danh sách }
    function students({ root, api, refresh, group, codeExample, deleteWarning }) {
        let list = [];
        const filter = { group: '', text: '' };
        const options = (selected, emptyLabel) => `<option value="">${emptyLabel}</option>${group.options().map((item) => (
            `<option value="${esc(item.id)}" ${item.id === selected ? 'selected' : ''}>${esc(item.title)}</option>`)).join('')}`;
        const isExpired = (student) => student.expires_at && Date.parse(student.expires_at) < Date.now();

        function rows() {
            const text = filter.text.trim().toLowerCase();
            const shown = list.filter((item) => (!filter.group || (filter.group === 'none' ? !item[group.column] : item[group.column] === filter.group))
                && (!text || [item.account_code, item.full_name, item.email, item.phone_number].some((value) => String(value || '').toLowerCase().includes(text))));
            const titles = new Map(group.options().map((item) => [item.id, item.title]));
            return shown.map((item) => `<tr><td><strong>${esc(item.account_code)}</strong></td><td>${esc(item.full_name || '')}</td>
                <td>${esc(item.email)}</td><td>${esc(titles.get(item[group.column]) || group.none)}</td>
                <td>${item.status !== 'active' ? '<span class="badge text-bg-secondary">Đã khoá</span>' : isExpired(item) ? '<span class="badge text-bg-danger">Hết hạn</span>' : '<span class="badge text-bg-success">Đang học</span>'}</td>
                <td>${item.last_login ? esc(formatDate(item.last_login)) : 'Chưa vào'}</td>
                <td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary" data-act="edit-student" data-id="${item.id}">Sửa</button>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete-student" data-id="${item.id}">Xoá</button></td></tr>`).join('')
                || `<tr><td colspan="7" class="text-center text-secondary py-4">${list.length ? 'Không có học viên khớp bộ lọc.' : 'Chưa có học viên nào.'}</td></tr>`;
        }

        function render() {
            root.innerHTML = `<div class="vstep-panel"><div class="vstep-panel-header vstep-panel-header-row flex-wrap">
                    <div class="d-flex flex-wrap gap-2"><select class="form-select w-auto" id="studentClass" aria-label="Lọc theo ${esc(group.label.toLowerCase())}">${options(filter.group, group.all)}
                        <option value="none" ${filter.group === 'none' ? 'selected' : ''}>${group.none}</option></select>
                        <input class="form-control w-auto" id="studentSearch" type="search" placeholder="Tìm mã, tên, email" aria-label="Tìm học viên" value="${esc(filter.text)}"></div>
                    <div class="d-flex flex-wrap gap-2"><button type="button" class="btn btn-primary" data-act="new-student"><i class="bi bi-person-plus me-1"></i>Thêm học viên</button>
                        <button type="button" class="btn btn-outline-primary" data-act="import-students"><i class="bi bi-clipboard-plus me-1"></i>Thêm cả danh sách</button></div></div>
                <div class="table-responsive"><table class="table align-middle"><thead><tr><th>Mã</th><th>Họ tên</th><th>Email đăng nhập</th><th>${group.label}</th><th>Trạng thái</th><th>Vào gần nhất</th><th></th></tr></thead>
                <tbody id="studentBody">${rows()}</tbody></table></div></div>`;
        }

        function form(item) {
            const field = (name, label, value, extra = '') => `<div class="col-md-6"><label class="form-label" for="f-${name}">${label}</label>
                <input class="form-control" id="f-${name}" name="${name}" value="${esc(value)}" ${extra}></div>`;
            const selected = item ? item[group.column] : filter.group;
            openModal(item ? `Sửa học viên ${item.account_code}` : 'Thêm học viên', `<div class="row g-3">
                ${field('accountCode', 'Mã học viên', item?.account_code, 'required maxlength="60"')}
                ${field('fullName', 'Họ tên', item?.full_name, 'required maxlength="150"')}
                ${field('email', 'Email đăng nhập', item?.email, 'type="email" placeholder="Để trống: tự tạo từ mã học viên"')}
                ${field('phone', 'Số điện thoại', item?.phone_number)}
                ${field('password', item ? 'Mật khẩu mới (để trống = giữ nguyên)' : 'Mật khẩu (để trống = tự tạo)', '', 'minlength="6" autocomplete="off"')}
                <div class="col-md-6"><label class="form-label" for="f-group">${group.label}</label><select class="form-select" id="f-group" name="${group.field}">${options(selected, group.none)}</select></div>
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

        function importForm() {
            openModal('Thêm cả danh sách học viên', `
                <p>Dán từ Excel, mỗi dòng 1 học viên theo thứ tự: <strong>mã học viên, họ tên, số điện thoại, email</strong>. Số điện thoại và email có thể bỏ trống. Mật khẩu tự tạo cho từng người.</p>
                <label class="form-label" for="fClass">${group.importLabel}</label><select class="form-select mb-3" id="fClass" name="${group.field}">${options(group.current(), group.none)}</select>
                <label class="form-label" for="fList">Danh sách</label><textarea class="form-control" id="fList" name="list" rows="9" required placeholder="${codeExample}&#9;Nguyễn Văn An&#9;0901234567"></textarea>`,
            'Tạo tài khoản', async () => {
                const { list: text, ...values } = formValues();
                const parsed = window.ToeicParse.parseStudents(text);
                const errors = parsed.skipped.map((line) => `${line}: thiếu mã hoặc họ tên`);
                const created = [];
                const button = element('toeicModalSubmit');
                for (const [index, item] of parsed.students.entries()) {
                    button.textContent = `Đang tạo ${index + 1}/${parsed.students.length}...`;
                    try {
                        const saved = await api('students/save', { ...item, ...values });
                        created.push({ ...saved.student, password: saved.password });
                    } catch (error) {
                        errors.push(`${item.accountCode} ${item.fullName}: ${error.message}`);
                    }
                }
                showAccounts(created, errors); // hiện mật khẩu trước, lỡ tải lại danh sách bị lỗi vẫn không mất
                await refresh();
            });
        }

        const redraw = () => { element('studentBody').innerHTML = rows(); };
        root.addEventListener('change', (event) => { if (event.target.id === 'studentClass') { filter.group = event.target.value; redraw(); } });
        root.addEventListener('input', (event) => { if (event.target.id === 'studentSearch') { filter.text = event.target.value; redraw(); } });

        const find = (button) => list.find((item) => item.id === button.dataset.id);
        return {
            get list() { return list; },
            load: async () => { list = (await api('students/list')).students; },
            render,
            actions: {
                'new-student': () => form(null),
                'edit-student': (button) => form(find(button)),
                'import-students': () => importForm(),
                'delete-student'(button) {
                    const item = find(button);
                    if (!window.confirm(`Xoá học viên ${item.account_code} ${item.full_name || ''}? ${deleteWarning}`)) return;
                    run(button, async () => { await api('students/delete', { id: item.id }); await refresh(); notice('Đã xoá học viên.'); });
                }
            }
        };
    }

    window.AdminKit = { notice, run, openModal, closeModal: () => modal.hide(), formValues, statusBadge, students };
})();
