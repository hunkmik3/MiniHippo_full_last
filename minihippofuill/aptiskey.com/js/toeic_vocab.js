// Từ vựng TOEIC theo buổi: danh sách từ + 3 game (mỗi game mở màn hình riêng, có lưu điểm).
(function () {
    const { esc, api, percent, sessionBadge, source, sourceQuery, speak, fail } = window.Toeic;
    const root = document.getElementById('toeicApp');
    const GAMES = {
        match: { label: 'Ghép nối', icon: 'bi-link-45deg', guide: 'Bấm một từ rồi bấm nghĩa đúng của từ đó.', play: playMatch },
        spell: { label: 'Xếp chữ', icon: 'bi-grid-3x2-gap', guide: 'Xếp các chữ cái thành từ đúng với nghĩa.', play: playSpell },
        listen: { label: 'Nghe chọn từ', icon: 'bi-volume-up', guide: 'Nghe phát âm rồi chọn từ bạn nghe được.', play: playListen }
    };
    let info = null;
    let words = [];
    let keyHandler = null;
    let round = 0; // đổi mỗi lần sang màn hình khác, để hẹn giờ của màn hình cũ không chạy tiếp

    const fold = (value) => String(value).trim().toLowerCase();
    function shuffle(list) {
        const copy = [...list];
        for (let i = copy.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
    }

    function show(html) {
        root.innerHTML = `<section class="vstep-onthi-dashboard toeic-vocab">${html}</section>`;
        window.scrollTo(0, 0);
    }
    const later = (callback, ms) => {
        const current = round;
        setTimeout(() => { if (current === round) callback(); }, ms);
    };

    // ---------- Danh sách từ ----------
    function showList() {
        const best = (game) => {
            const scores = info.results.filter((row) => row.kind === game).map((row) => percent(row.correct, row.total));
            return scores.length ? `Cao nhất ${Math.max(...scores)}%` : 'Chưa chơi';
        };
        show(`<a class="toeic-back" href="toeic.html"><i class="bi bi-arrow-left me-1"></i>Trang TOEIC</a>
            <h1 class="toeic-title">${sessionBadge(info.session_number)}${esc(info.title)}</h1>
            <p class="text-secondary mb-3">${words.length} từ</p>
            ${info.preview ? '<div class="alert alert-warning py-2">Chế độ xem thử của giáo viên, điểm game không được lưu.</div>' : ''}
            ${words.length < 2 ? '' : `<div class="toeic-game-grid">${Object.entries(GAMES).map(([key, game]) => `<a class="toeic-game-card" href="#${key}">
                <i class="bi ${game.icon}"></i><strong>${game.label}</strong><small>${best(key)}</small></a>`).join('')}</div>`}
            <div class="vstep-onthi-band mt-4"><i class="bi bi-journal-text"></i><span>DANH SÁCH TỪ</span></div>
            <ul class="toeic-words">${words.map((item, index) => `<li>
                <button type="button" class="toeic-listen" data-speak="${index}" aria-label="Nghe từ ${esc(item.word)}"><i class="bi bi-volume-up-fill"></i></button>
                <div><strong>${esc(item.word)}</strong>${item.ipa ? `<span class="toeic-ipa">${esc(item.ipa)}</span>` : ''}
                    ${item.example ? `<p>${esc(item.example)}</p>` : ''}</div>
                <span class="toeic-meaning">${esc(item.meaning)}</span></li>`).join('')}</ul>`);
    }

    // ---------- Khung chung của game ----------
    function gameShell(key, done, body) {
        show(`<div class="toeic-game-head">
                <a class="toeic-back" href="#"><i class="bi bi-x-lg me-1"></i>Thoát game</a>
                <strong>${GAMES[key].label}</strong><span>${done}/${words.length}</span>
            </div>
            <div class="toeic-progress"><span style="width:${percent(done, words.length)}%"></span></div>
            <p class="toeic-game-guide">${GAMES[key].guide}</p>${body}`);
    }

    // missed: các từ làm sai ít nhất 1 lần. Điểm = số từ đúng ngay lần đầu.
    async function finish(key, missed, startedAt, submissionId = crypto.randomUUID()) {
        const correct = words.length - missed.size;
        const wrong = words.filter((item) => missed.has(item.id));
        const current = round;
        show(`<div class="toeic-game-result">
            <div class="toeic-result-score">${percent(correct, words.length)}%</div>
            <h1 class="toeic-title">Đúng ngay lần đầu ${correct}/${words.length} từ</h1>
            <p id="toeicSaved" class="text-secondary" role="status">Đang lưu điểm...</p>
            ${wrong.length ? `<p class="mb-1">Từ cần ôn lại:</p><ul class="toeic-words">${wrong.map((item) => `<li>
                <button type="button" class="toeic-listen" data-speak="${words.indexOf(item)}" aria-label="Nghe từ ${esc(item.word)}"><i class="bi bi-volume-up-fill"></i></button>
                <div><strong>${esc(item.word)}</strong></div><span class="toeic-meaning">${esc(item.meaning)}</span></li>`).join('')}</ul>` : ''}
            <div class="d-flex gap-2 justify-content-center mt-3">
                <button type="button" class="btn btn-outline-primary" id="toeicAgain">Chơi lại</button>
                <a class="btn btn-primary" href="#">Về danh sách từ</a>
            </div></div>`);
        document.getElementById('toeicAgain').addEventListener('click', route);
        const durationSeconds = (Date.now() - startedAt) / 1000;
        const save = async () => {
            let message = info.preview ? 'Chế độ xem thử, điểm không được lưu.' : 'Đã lưu điểm.';
            try {
                const { result } = await api('learn/game', {
                    ...source(), game: key, correct, total: words.length, durationSeconds, clientSubmissionId: submissionId
                });
                info.results.push({ ...result, kind: key });
            } catch (error) {
                message = `Chưa lưu được điểm: ${error.message} <button type="button" class="btn btn-sm btn-outline-danger" id="toeicSaveAgain">Lưu lại</button>`;
            }
            if (current !== round) return;
            document.getElementById('toeicSaved').innerHTML = message;
            document.getElementById('toeicSaveAgain')?.addEventListener('click', save);
        };
        save();
    }

    // ---------- Ghép nối: chia đều thành các lượt tối đa 5 cặp ----------
    function playMatch() {
        const startedAt = Date.now();
        const missed = new Set();
        const pool = shuffle(words);
        const rounds = Math.ceil(pool.length / 5);
        const groups = Array.from({ length: rounds }, (_, i) => pool.filter((_, index) => index % rounds === i));
        let done = 0;

        function next() {
            const group = groups.shift();
            if (!group) return finish('match', missed, startedAt);
            const column = (items, side) => `<div>${items.map((item) => `<button type="button" class="toeic-tile" data-side="${side}" data-id="${item.id}">
                ${esc(side === 'word' ? item.word : item.meaning)}</button>`).join('')}</div>`;
            gameShell('match', done, `<div class="toeic-match">${column(group, 'word')}${column(shuffle(group), 'meaning')}</div>`);
            const picked = {};
            let left = group.length;
            root.querySelector('.toeic-match').addEventListener('click', (event) => {
                const tile = event.target.closest('.toeic-tile');
                if (!tile || tile.disabled) return;
                picked[tile.dataset.side]?.classList.remove('is-picked');
                picked[tile.dataset.side] = tile;
                tile.classList.add('is-picked');
                if (!picked.word || !picked.meaning) return;
                const { word, meaning } = picked;
                delete picked.word;
                delete picked.meaning;
                const item = words.find((entry) => entry.id === word.dataset.id);
                const chosen = words.find((entry) => entry.id === meaning.dataset.id);
                const ok = fold(item.meaning) === fold(chosen.meaning); // 2 từ trùng nghĩa thì ghép cặp nào cũng đúng
                [word, meaning].forEach((el) => {
                    el.classList.remove('is-picked');
                    el.classList.add(ok ? 'is-right' : 'is-wrong');
                    if (ok) el.disabled = true;
                });
                if (!ok) {
                    missed.add(item.id);
                    setTimeout(() => [word, meaning].forEach((el) => el.classList.remove('is-wrong')), 500);
                    return;
                }
                done += 1;
                left -= 1;
                if (!left) later(next, 600);
            });
        }
        next();
    }

    // ---------- Xếp chữ ----------
    function playSpell() {
        const startedAt = Date.now();
        const missed = new Set();
        const queue = shuffle(words);
        let done = 0;

        function next() {
            const item = queue.shift();
            if (!item) return finish('spell', missed, startedAt);
            const chars = [...item.word];
            const isLetter = (char) => /[\p{L}\p{N}]/u.test(char);
            const letters = chars.filter(isLetter);
            let tiles = shuffle(letters);
            for (let i = 0; i < 5 && tiles.join('') === letters.join(''); i += 1) tiles = shuffle(letters);
            let placed = []; // vị trí các ô chữ đã bấm, theo thứ tự

            // Dấu cách, gạch nối... hiện sẵn; học viên chỉ xếp chữ cái.
            const slots = chars.map((char) => (isLetter(char) ? '<span class="toeic-slot"></span>' : `<span class="toeic-slot-fixed">${esc(char)}</span>`)).join('');
            gameShell('spell', done, `<div class="toeic-spell">
                <p class="toeic-spell-meaning">${esc(item.meaning)}</p>
                <button type="button" class="toeic-listen" data-speak="${words.indexOf(item)}" aria-label="Nghe phát âm"><i class="bi bi-volume-up-fill"></i></button>
                <div class="toeic-slots" aria-live="polite">${slots}</div>
                <div class="toeic-letters">${tiles.map((char, index) => `<button type="button" class="toeic-letter" data-tile="${index}">${esc(char)}</button>`).join('')}</div>
                <div class="d-flex gap-2 justify-content-center">
                    <button type="button" class="btn btn-outline-secondary" data-act="undo"><i class="bi bi-backspace me-1"></i>Xoá</button>
                    <button type="button" class="btn btn-outline-primary" data-act="hint">Xem đáp án</button>
                </div>
                <p class="toeic-game-message" role="status"></p></div>`);
            const box = root.querySelector('.toeic-spell');
            const slotEls = [...box.querySelectorAll('.toeic-slot')];
            const message = box.querySelector('.toeic-game-message');
            let locked = false;

            function draw() {
                slotEls.forEach((slot, index) => { slot.textContent = placed[index] === undefined ? '' : tiles[placed[index]]; });
                box.querySelectorAll('.toeic-letter').forEach((button) => { button.disabled = locked || placed.includes(Number(button.dataset.tile)); });
            }
            function end(ok) {
                locked = true;
                done += 1;
                slotEls.forEach((slot, index) => { slot.textContent = letters[index]; slot.classList.add(ok ? 'is-right' : 'is-wrong'); });
                box.querySelectorAll('button').forEach((button) => { button.disabled = !button.matches('.toeic-listen'); });
                message.textContent = ok ? 'Chính xác!' : `Đáp án: ${item.word}`;
                speak(item);
                later(next, ok ? 1100 : 2200);
            }
            function add(tile) {
                if (locked || placed.includes(tile)) return;
                placed.push(tile);
                message.textContent = '';
                draw();
                if (placed.length < letters.length) return;
                if (fold(placed.map((index) => tiles[index]).join('')) === fold(letters.join(''))) return end(true);
                missed.add(item.id);
                locked = true;
                slotEls.forEach((slot) => slot.classList.add('is-wrong'));
                message.textContent = 'Chưa đúng, bạn thử lại nhé.';
                later(() => {
                    locked = false;
                    placed = [];
                    slotEls.forEach((slot) => slot.classList.remove('is-wrong'));
                    draw();
                }, 900);
            }
            function undo() {
                if (locked) return;
                placed.pop();
                draw();
            }
            box.addEventListener('click', (event) => {
                const button = event.target.closest('button');
                if (!button) return;
                if (button.dataset.tile !== undefined) add(Number(button.dataset.tile));
                else if (button.dataset.act === 'undo') undo();
                else if (button.dataset.act === 'hint' && !locked) { missed.add(item.id); end(false); }
            });
            // Máy tính: gõ thẳng bằng bàn phím cũng được.
            keyHandler = (event) => {
                if (event.ctrlKey || event.metaKey || event.altKey) return;
                if (event.key === 'Backspace') { event.preventDefault(); undo(); return; }
                const tile = tiles.findIndex((char, index) => !placed.includes(index) && fold(char) === fold(event.key));
                if (event.key.length === 1 && tile >= 0) { event.preventDefault(); add(tile); }
            };
        }
        next();
    }

    // ---------- Nghe chọn từ ----------
    function playListen() {
        const startedAt = Date.now();
        const missed = new Set();
        const queue = shuffle(words);
        let done = 0;

        function next() {
            const item = queue.shift();
            if (!item) return finish('listen', missed, startedAt);
            const others = [...new Map(words.filter((entry) => fold(entry.word) !== fold(item.word)).map((entry) => [fold(entry.word), entry])).values()];
            const options = shuffle([item, ...shuffle(others).slice(0, 3)]);
            gameShell('listen', done, `<div class="toeic-listen-game">
                <button type="button" class="toeic-listen is-big" data-speak="${words.indexOf(item)}" aria-label="Nghe lại"><i class="bi bi-volume-up-fill"></i></button>
                <div class="toeic-choices">${options.map((option) => `<button type="button" class="toeic-tile" data-id="${option.id}">${esc(option.word)}</button>`).join('')}</div>
                <p class="toeic-game-message" role="status"></p></div>`);
            if (!speak(item)) root.querySelector('.toeic-game-message').textContent = 'Trình duyệt này không đọc được từ. Bạn mở bằng Chrome hoặc Safari nhé.';
            root.querySelector('.toeic-choices').addEventListener('click', (event) => {
                const tile = event.target.closest('.toeic-tile');
                if (!tile) return;
                const ok = tile.dataset.id === item.id;
                if (!ok) missed.add(item.id);
                root.querySelectorAll('.toeic-choices .toeic-tile').forEach((button) => {
                    button.disabled = true;
                    if (button.dataset.id === item.id) button.classList.add('is-right');
                });
                if (!ok) tile.classList.add('is-wrong');
                root.querySelector('.toeic-game-message').textContent = `${item.word}: ${item.meaning}`;
                done += 1;
                later(next, ok ? 1000 : 2200);
            });
        }
        next();
    }

    function route() {
        if (!info) return;
        round += 1;
        keyHandler = null;
        window.speechSynthesis?.cancel();
        const game = GAMES[window.location.hash.slice(1)];
        if (game && words.length > 1) game.play();
        else showList();
    }

    root.addEventListener('click', (event) => {
        const button = event.target.closest('[data-speak]');
        if (button) speak(words[Number(button.dataset.speak)]);
    });
    document.addEventListener('keydown', (event) => keyHandler?.(event));
    window.addEventListener('hashchange', route);

    api(`learn/vocab?${sourceQuery()}`).then((data) => {
        info = data;
        words = data.words;
        route();
    }).catch((error) => fail(root, error));
})();
