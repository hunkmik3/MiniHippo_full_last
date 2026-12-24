// Liên hệ VSTEP (feedback 24/12): bấm "Liên hệ" (menu trái / thanh trên) → bảng Zalo
// thay cho mở Facebook. Gắn vào mọi phần tử có thuộc tính data-vstep-contact.
(function () {
    const CONTACTS = [
        { name: 'Cố Vấn VSTEP', phone: '0911 005 802' },
        { name: 'Vstep Mini Hippo', phone: '0911 023 451' }
    ];
    const HOURS = 'Giờ làm việc: 14h - 21h Thứ 2 - Thứ 7 (Chủ nhật nghỉ)';

    const ZALO_ICON = '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">'
        + '<circle cx="24" cy="24" r="24" fill="#0068ff"/>'
        + '<text x="24" y="29.5" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#fff">Zalo</text>'
        + '</svg>';

    let backdrop = null;

    function zaloUrl(phone) {
        return `https://zalo.me/${phone.replace(/\D/g, '')}`;
    }

    function build() {
        backdrop = document.createElement('div');
        backdrop.className = 'vstep-contact-backdrop';
        backdrop.setAttribute('role', 'dialog');
        backdrop.setAttribute('aria-modal', 'true');
        backdrop.setAttribute('aria-labelledby', 'vstepContactTitle');
        backdrop.innerHTML = `
            <div class="vstep-contact-panel">
                <button type="button" class="vstep-contact-close" aria-label="Đóng">&times;</button>
                <h2 class="vstep-contact-title" id="vstepContactTitle">Liên hệ</h2>
                <p class="vstep-contact-lead">Vui lòng ib qua Zalo:</p>
                <div class="vstep-contact-list">
                    ${CONTACTS.map(c => `
                        <a class="vstep-contact-item" href="${zaloUrl(c.phone)}" target="_blank" rel="noopener">
                            ${ZALO_ICON}
                            <span class="vstep-contact-text">
                                <span class="vstep-contact-name">${c.name}</span>
                                <span class="vstep-contact-phone">${c.phone}</span>
                            </span>
                            <span class="vstep-contact-cta">Chat Zalo <i class="bi bi-box-arrow-up-right"></i></span>
                        </a>`).join('')}
                </div>
                <p class="vstep-contact-hours"><i class="bi bi-clock me-1"></i>${HOURS}</p>
            </div>`;
        backdrop.addEventListener('click', (event) => {
            if (event.target === backdrop || event.target.closest('.vstep-contact-close')) close();
        });
        document.body.appendChild(backdrop);
    }

    function open(event) {
        if (event) event.preventDefault();
        if (!backdrop) build();
        backdrop.classList.add('is-open');
        backdrop.querySelector('.vstep-contact-close')?.focus();
    }

    function close() {
        backdrop?.classList.remove('is-open');
    }

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') close();
    });
    document.addEventListener('click', (event) => {
        const trigger = event.target.closest && event.target.closest('[data-vstep-contact]');
        if (trigger) open(event);
    });

    window.openVstepContact = open;
})();
