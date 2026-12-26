// Phần dùng chung của các trang TOEIC: menu học viên, gọi API, ngày giờ, phát âm.
(function () {
    const MENU = [
        { href: 'toeic.html#home', view: 'home', icon: 'bi-house-door', label: 'Bài cần làm & từ vựng' },
        { href: 'toeic.html#lam-them', view: 'lam-them', icon: 'bi-plus-square', label: 'Làm thêm' },
        { href: 'toeic.html#ket-qua', view: 'ket-qua', icon: 'bi-bar-chart-line', label: 'Kết quả' }
    ];

    function buildMenu(wrapper) {
        wrapper.insertAdjacentHTML('afterbegin', `
            <nav class="app-header navbar navbar-expand bg-body">
              <div class="container-fluid">
                <ul class="navbar-nav">
                  <li class="nav-item">
                    <a class="nav-link" data-lte-toggle="sidebar" href="#" role="button" aria-label="Mở menu"><i class="bi bi-list"></i></a>
                  </li>
                  <li class="nav-item"><a href="toeic.html" class="nav-link"><i class="bi bi-house-door me-1"></i> Trang TOEIC</a></li>
                </ul>
              </div>
            </nav>
            <aside class="app-sidebar bg-body-secondary shadow" data-bs-theme="dark">
              <div class="sidebar-brand">
                <a href="toeic.html" class="brand-link">
                  <img src="images/assets/img/AdminLTELogo.png" alt="Mini Hippo" class="brand-image opacity-75 shadow" style="max-height:60px;width:auto;">
                  <span class="brand-text fw-light">Mini Hippo</span>
                </a>
              </div>
              <div class="sidebar-wrapper">
                <nav class="mt-2">
                  <ul class="nav sidebar-menu flex-column" aria-label="Menu TOEIC">
                    ${MENU.map((item) => `<li class="nav-item"><a href="${item.href}" class="nav-link" data-toeic-view="${item.view}">
                        <i class="nav-icon bi ${item.icon}"></i><p>${item.label}</p></a></li>`).join('')}
                  </ul>
                </nav>
              </div>
            </aside>`);

        // Điện thoại: menu đóng sẵn để thấy ngay bài cần làm, bấm 1 mục thì đóng lại.
        const closeMenuOnPhone = () => {
            if (window.innerWidth < 992) document.body.classList.replace('sidebar-open', 'sidebar-collapse');
        };
        closeMenuOnPhone();
        wrapper.querySelector('.sidebar-menu').addEventListener('click', closeMenuOnPhone);
    }
    const wrapper = document.querySelector('.app-wrapper'); // trang quản lý không có khung này
    if (wrapper) buildMenu(wrapper);

    function esc(value) {
        return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    // path: 'learn/home' (→ /api/toeic/...) hoặc đường dẫn đầy đủ '/api/...'
    async function api(path, body, retried) {
        const token = (typeof ensureAuthToken === 'function' ? await ensureAuthToken() : getAuthToken()) || '';
        let response;
        try {
            response = await fetch(path.startsWith('/') ? path : `/api/toeic/${path}`, {
                method: body ? 'POST' : 'GET',
                headers: buildDeviceHeaders({ Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }),
                body: body ? JSON.stringify(body) : undefined
            });
        } catch (_) {
            throw new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
        }
        const result = await response.json().catch(() => ({}));
        // Phiên đăng nhập hết hạn (Supabase trả 401 hoặc 403 "Token không hợp lệ"): làm mới rồi gọi lại 1 lần.
        const expired = [401, 403].includes(response.status) && /token|jwt|unauthor|expired|missing authorization/i.test(result.error || '');
        if (expired && !retried) {
            if (await refreshAuthToken() || (body && await showReLoginModal('Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục, nội dung đang làm vẫn được giữ nguyên.'))) {
                return api(path, body, true);
            }
        }
        if (!response.ok) throw new Error(result.error || 'Có lỗi xảy ra, vui lòng thử lại.');
        return result;
    }

    function formatDate(value) {
        return value
            ? new Date(value).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })
            : '';
    }

    // "còn 2 ngày", "còn 5 giờ", "quá hạn 3 ngày"
    function dueText(value) {
        const diff = Date.parse(value) - Date.now();
        const minutes = Math.max(1, Math.round(Math.abs(diff) / 60000));
        const amount = minutes >= 1440 ? `${Math.floor(minutes / 1440)} ngày` : minutes >= 60 ? `${Math.floor(minutes / 60)} giờ` : `${minutes} phút`;
        return diff >= 0 ? `còn ${amount}` : `quá hạn ${amount}`;
    }

    const percent = (correct, total) => (total ? Math.round((correct / total) * 100) : 0);

    function sessionBadge(number) {
        return number ? `<span class="toeic-session">Buổi ${esc(number)}</span>` : '';
    }

    // Đường dẫn mở nội dung: bài đã giao dùng id bài giao; admin xem thử dùng id nội dung.
    function openUrl(row) {
        const page = row.content.kind === 'vocab' ? 'toeic_vocab.html' : 'toeic_exercise.html';
        return `${page}?${row.id ? `assignment=${row.id}` : `content=${row.content_id}`}`;
    }

    // { assignment } hoặc { content } lấy từ thanh địa chỉ — gửi kèm mọi lần gọi API của trang.
    function source() {
        const params = new URLSearchParams(window.location.search);
        const key = params.get('content') ? 'content' : 'assignment';
        return { [key]: params.get(key) || '' };
    }
    const sourceQuery = () => new URLSearchParams(source()).toString();

    // ---------- Phát âm: file ghi âm nếu có, không thì giọng đọc của thiết bị ----------
    let player = null;

    function englishVoice() {
        const voices = window.speechSynthesis?.getVoices() || [];
        return voices.find((v) => /^en[-_]US/i.test(v.lang)) || voices.find((v) => /^en/i.test(v.lang)) || null;
    }
    window.speechSynthesis?.getVoices(); // một số trình duyệt chỉ nạp giọng sau lần hỏi đầu tiên

    function speakByDevice(word) {
        if (!window.speechSynthesis) return false;
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(word);
        utterance.lang = 'en-US';
        utterance.rate = 0.9;
        const voice = englishVoice();
        if (voice) utterance.voice = voice;
        window.speechSynthesis.speak(utterance);
        return true;
    }

    function speak(item) {
        player?.pause();
        if (!item.audio) return speakByDevice(item.word);
        player = new Audio(item.audio);
        player.play().catch(() => speakByDevice(item.word));
        return true;
    }

    function fail(root, error) {
        root.innerHTML = `<section class="vstep-onthi-dashboard text-center py-5">
            <p class="mb-3 text-danger">${esc(error.message)}</p>
            <button type="button" class="btn btn-primary me-2" onclick="window.location.reload()">Thử lại</button>
            <a class="btn btn-outline-primary" href="toeic.html">Về trang TOEIC</a></section>`;
    }

    window.Toeic = { esc, api, formatDate, dueText, percent, sessionBadge, openUrl, source, sourceQuery, speak, fail };
})();
