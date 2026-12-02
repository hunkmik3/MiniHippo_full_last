/*
 * Phần thi Speaking của bài test Aptis (TEST CUỐI KHÓA / TEST KHÓA ÔN).
 * Trang: test_speaking.html?test=<testId>. Hợp đồng: docs/APTIS_TEST_SPEC.md.
 *
 * Luồng: màn "Kiểm tra micro" → Part 1-3 (màn giới thiệu, rồi mỗi câu một màn:
 * phát audio → chuẩn bị (không ghi âm) → tự ghi âm → tự dừng, upload nền, sang câu)
 * → Part 4 (một màn: 3 câu hỏi + ảnh → chuẩn bị → ghi âm một lần) → nộp bài.
 * Không có nút quay lại. Tiến độ lưu localStorage để tải lại trang làm tiếp đúng câu.
 */
(function () {
    'use strict';

    var AT = window.AptisTest;

    var DEFAULT_PREP = { 1: 5, 2: 5, 3: 5, 4: 60 };
    var DEFAULT_ANSWER = { 1: 30, 2: 45, 3: 45, 4: 120 };
    var PART_LABELS = {
        1: 'Câu hỏi cá nhân',
        2: 'Mô tả ảnh',
        3: 'So sánh ảnh',
        4: 'Trình bày quan điểm'
    };
    var INTRO_WAIT_SECONDS = 5;
    var SINGLE_UPLOAD_MAX_BYTES = 2.5 * 1024 * 1024;
    var UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;
    var UPLOAD_ATTEMPTS = 3;
    var SUBMIT_ATTEMPTS = 3;
    var RING_CIRCUMFERENCE = 2 * Math.PI * 42;

    var state = {
        testId: '',
        unlock: null,
        parts: [],
        steps: [],
        recordSteps: [],
        progress: null,
        progressKey: '',
        stream: null,
        audioCtx: null,
        analyser: null,
        meterRaf: 0,
        player: null,
        silentUrl: '',
        wakeLock: null,
        flowActive: false,
        recordingActive: false,
        skipPhase: null,
        uploads: {},
        submitting: false,
        submitted: false
    };

    // ───────────────────────── Tiện ích chung ─────────────────────────

    function $(id) { return document.getElementById(id); }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

    function safeText(value) { return typeof value === 'string' ? value.trim() : ''; }

    function normalizeUrl(url) {
        var value = safeText(url);
        if (!value) return '';
        if (/^(https?:|blob:|data:)/i.test(value)) return value;
        return value.startsWith('/') ? value : '/' + value;
    }

    function pickSeconds() {
        for (var i = 0; i < arguments.length; i += 1) {
            var value = arguments[i];
            if (value === null || value === undefined || value === '') continue;
            var num = Number(value);
            if (Number.isFinite(num) && num >= 0) return Math.round(num);
        }
        return 0;
    }

    function formatClock(seconds) {
        var s = Math.max(0, Math.ceil(seconds));
        return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }

    function currentUserId() {
        try {
            var user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
            return String((user && user.id) || 'guest');
        } catch (error) { return 'guest'; }
    }

    // ───────────────────────── Dựng cấu hình part/câu hỏi ─────────────────────────

    function normalizeParts(rawParts) {
        var list = Array.isArray(rawParts) ? rawParts : [];
        var parts = [];
        list.forEach(function (raw, index) {
            if (!raw || typeof raw !== 'object') return;
            var num = Number(raw.part) || (index + 1);
            if (num < 1 || num > 4) return;
            var questions = (Array.isArray(raw.questions) ? raw.questions : [])
                .map(function (q) {
                    q = q && typeof q === 'object' ? q : {};
                    return {
                        prompt: safeText(q.prompt),
                        audioUrl: normalizeUrl(q.audio_url),
                        prep: q.prep_seconds,
                        answer: q.answer_seconds
                    };
                })
                .filter(function (q) { return q.prompt || q.audioUrl; });
            if (!questions.length) return;
            parts.push({
                num: num,
                title: safeText(raw.title) || ('Part ' + num),
                introText: safeText(raw.intro_text),
                introAudioUrl: normalizeUrl(raw.intro_audio_url),
                images: (Array.isArray(raw.images) ? raw.images : []).map(normalizeUrl).filter(Boolean),
                prep: raw.prep_seconds,
                answer: raw.answer_seconds,
                questions: questions
            });
        });
        parts.sort(function (a, b) { return a.num - b.num; });
        return parts;
    }

    function buildSteps(parts) {
        var steps = [];
        var usedKeys = {};
        function uniqueKey(base) {
            var key = base;
            var n = 2;
            while (usedKeys[key]) { key = base + '_' + n; n += 1; }
            usedKeys[key] = true;
            return key;
        }
        parts.forEach(function (part, partIndex) {
            var pid = 'p' + partIndex + '_part' + part.num;
            steps.push({ id: pid + '_intro', type: 'intro', part: part });
            if (part.num === 4) {
                steps.push({
                    id: pid + '_final',
                    type: 'part4',
                    part: part,
                    key: uniqueKey('part4_final'),
                    prepSeconds: pickSeconds(part.prep, DEFAULT_PREP[4]),
                    answerSeconds: pickSeconds(part.answer, DEFAULT_ANSWER[4]) || DEFAULT_ANSWER[4],
                    prompt: part.questions.map(function (q) { return q.prompt; }).filter(Boolean).join('\n'),
                    pageLabel: 'Part 4'
                });
                return;
            }
            part.questions.forEach(function (question, qIndex) {
                steps.push({
                    id: pid + '_q' + (qIndex + 1),
                    type: 'question',
                    part: part,
                    question: question,
                    qIndex: qIndex,
                    key: uniqueKey('part' + part.num + '_q' + (qIndex + 1)),
                    prepSeconds: pickSeconds(question.prep, part.prep, DEFAULT_PREP[part.num]),
                    answerSeconds: pickSeconds(question.answer, part.answer, DEFAULT_ANSWER[part.num]) || DEFAULT_ANSWER[part.num],
                    prompt: question.prompt,
                    pageLabel: 'Part ' + part.num + ' - Câu ' + (qIndex + 1)
                });
            });
        });
        return steps;
    }

    // ───────────────────────── Lưu tiến độ ─────────────────────────

    function loadProgress() {
        try {
            var raw = localStorage.getItem(state.progressKey);
            var data = raw ? JSON.parse(raw) : null;
            if (data && typeof data === 'object' && data.v === 1) {
                if (!data.recordings || typeof data.recordings !== 'object') data.recordings = {};
                return data;
            }
        } catch (error) { /* ignore */ }
        return null;
    }

    function saveProgress() {
        if (!state.progress) return;
        state.progress.updatedAt = Date.now();
        try { localStorage.setItem(state.progressKey, JSON.stringify(state.progress)); } catch (error) { /* ignore */ }
    }

    function clearProgress() {
        try { localStorage.removeItem(state.progressKey); } catch (error) { /* ignore */ }
    }

    function stepIndexById(id) {
        for (var i = 0; i < state.steps.length; i += 1) {
            if (state.steps[i].id === id) return i;
        }
        return -1;
    }

    // ───────────────────────── Header: đồng hồ, chấm tiến độ, tiêu đề ─────────────────────────

    function setHeaderTimer(label, seconds) {
        var labelEl = $('timerLabel');
        var timerEl = $('countdownTimer');
        if (labelEl) labelEl.textContent = label || 'Thời gian:';
        if (timerEl) timerEl.textContent = seconds === null || seconds === undefined ? '--:--' : formatClock(seconds);
    }

    function setHeaderTitle(text) {
        var node = $('question_step');
        if (node) node.textContent = text || 'Speaking';
    }

    // currentStep: bước đang chạy (intro/câu hỏi); null = chưa bắt đầu; 'all' = đã xong hết.
    function updateDots(currentStep) {
        var container = $('pageDots');
        if (!container) return;
        container.innerHTML = '';
        var currentIndex = currentStep === 'all'
            ? state.steps.length
            : (currentStep ? state.steps.indexOf(currentStep) : -1);
        state.recordSteps.forEach(function (step) {
            var dot = el('div', 'page-dot');
            var index = state.steps.indexOf(step);
            if (step === currentStep) dot.classList.add('active');
            else if (index < currentIndex) dot.classList.add('done');
            dot.title = step.pageLabel;
            container.appendChild(dot);
        });
    }

    // ───────────────────────── Khung màn hình ─────────────────────────

    function showLoading(show) {
        var loading = $('loadingState');
        var content = $('testContent');
        if (loading) loading.style.display = show ? '' : 'none';
        if (content) content.style.display = show ? 'none' : '';
    }

    function newScreen() {
        showLoading(false);
        var screen = $('screen');
        screen.innerHTML = '';
        var card = document.querySelector('.speaking-card');
        if (card) {
            card.classList.remove('page-fade');
            void card.offsetWidth;
            card.classList.add('page-fade');
        }
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (error) { window.scrollTo(0, 0); }
        return screen;
    }

    function hubLink(label, className) {
        var link = el('a', className || 'btn btn-primary', label || 'Về danh sách phần thi');
        link.href = AT.hubUrl(state.testId);
        return link;
    }

    function showMessage(kind, title, message, opts) {
        var screen = newScreen();
        var options = opts || {};
        setHeaderTimer('Thời gian:', null);
        var wrap = el('div', 'text-center py-4');
        var icon = el('div', 'finish-icon mb-3');
        icon.innerHTML = kind === 'success'
            ? '<i class="bi bi-check-circle-fill text-success"></i>'
            : (kind === 'danger' ? '<i class="bi bi-exclamation-octagon-fill text-danger"></i>' : '<i class="bi bi-info-circle-fill text-primary"></i>');
        wrap.appendChild(icon);
        wrap.appendChild(el('h3', 'fw-bold mb-2', title));
        if (message) wrap.appendChild(el('p', 'text-muted mb-4', message));
        if (options.hideHubLink !== true && state.testId) wrap.appendChild(hubLink());
        screen.appendChild(wrap);
        return wrap;
    }

    function renderImages(container, images) {
        if (!images || !images.length) return;
        var row = el('div', 'row g-2 g-md-3 mb-3 justify-content-center');
        var colClass = images.length === 1 ? 'col-12' : (images.length === 2 ? 'col-6' : 'col-6 col-md-4');
        images.forEach(function (src, index) {
            var col = el('div', colClass);
            var img = el('img', images.length > 1 ? 'page-image is-multi' : 'page-image');
            img.src = src;
            img.alt = 'Ảnh ' + (index + 1);
            img.loading = 'eager';
            col.appendChild(img);
            row.appendChild(col);
        });
        container.appendChild(row);
    }

    function preloadImages() {
        state.parts.forEach(function (part) {
            part.images.forEach(function (src) {
                var img = new Image();
                img.src = src;
            });
        });
    }

    function uploadStatusText() {
        var total = 0;
        var done = 0;
        var failed = 0;
        state.recordSteps.forEach(function (step) {
            var saved = state.progress && state.progress.recordings[step.key];
            var entry = state.uploads[step.key];
            if (saved && saved.url) { total += 1; done += 1; return; }
            if (entry) {
                total += 1;
                if (entry.status === 'failed') failed += 1;
            }
        });
        if (!total) return { text: '', failed: 0 };
        var text = 'Đã lưu ' + done + '/' + total + ' bản ghi';
        if (failed) text += ' · ' + failed + ' bản lỗi, sẽ thử lại';
        return { text: text, failed: failed };
    }

    function updateUploadBadge() {
        var badge = $('uploadStatus');
        if (!badge) return;
        var info = uploadStatusText();
        badge.innerHTML = '';
        if (!info.text) return;
        badge.classList.toggle('has-error', info.failed > 0);
        var icon = el('i', info.failed ? 'bi bi-cloud-slash me-1' : 'bi bi-cloud-check me-1');
        badge.appendChild(icon);
        badge.appendChild(document.createTextNode(info.text));
    }

    function screenTop(screen, badgeText) {
        var top = el('div', 'screen-top');
        top.appendChild(el('span', 'badge bg-primary', badgeText));
        var status = el('span', 'upload-status');
        status.id = 'uploadStatus';
        top.appendChild(status);
        screen.appendChild(top);
        updateUploadBadge();
        return top;
    }

    // Bảng trạng thái (vòng đếm ngược + nội dung + nút).
    function createPhasePanel() {
        var root = el('div', 'phase-panel');
        var ring = el('div', 'phase-ring');
        ring.innerHTML = '<svg viewBox="0 0 100 100" width="96" height="96" aria-hidden="true">'
            + '<circle class="ring-bg" cx="50" cy="50" r="42" fill="none" stroke-width="8"></circle>'
            + '<circle class="ring-fg" cx="50" cy="50" r="42" fill="none" stroke-width="8" stroke-linecap="round"></circle></svg>';
        var num = el('div', 'ring-num', '--');
        ring.appendChild(num);
        var fg = ring.querySelector('.ring-fg');
        fg.setAttribute('stroke-dasharray', String(RING_CIRCUMFERENCE));
        fg.setAttribute('stroke-dashoffset', '0');

        var text = el('div', 'phase-text');
        var title = el('div', 'phase-title');
        var sub = el('div', 'phase-sub');
        var meter = el('div', 'level-meter d-none');
        var meterFill = el('span');
        meter.appendChild(meterFill);
        text.appendChild(title);
        text.appendChild(sub);
        text.appendChild(meter);

        var actions = el('div', 'phase-actions');
        root.appendChild(ring);
        root.appendChild(text);
        root.appendChild(actions);

        return {
            root: root,
            actions: actions,
            meterFill: meterFill,
            set: function (kind, titleText, subText, opts) {
                root.classList.remove('is-prep', 'is-recording', 'is-done');
                if (kind === 'prep') root.classList.add('is-prep');
                if (kind === 'recording') root.classList.add('is-recording');
                if (kind === 'done') root.classList.add('is-done');
                title.innerHTML = '';
                if (kind === 'recording') title.appendChild(el('span', 'rec-dot'));
                if (kind === 'audio') title.appendChild(el('i', 'bi bi-volume-up-fill'));
                if (kind === 'done') title.appendChild(el('i', 'bi bi-check-circle-fill'));
                title.appendChild(document.createTextNode(titleText || ''));
                sub.textContent = subText || '';
                meter.classList.toggle('d-none', !(opts && opts.meter));
                if (!(opts && opts.keepRing)) {
                    num.textContent = kind === 'done' ? '✓' : (kind === 'audio' ? '' : '--');
                    if (kind === 'audio') num.appendChild(el('i', 'bi bi-volume-up-fill'));
                    fg.setAttribute('stroke-dashoffset', '0');
                }
            },
            setRemaining: function (remainingMs, totalMs) {
                var secs = Math.ceil(remainingMs / 1000);
                num.textContent = String(secs);
                var fraction = totalMs > 0 ? remainingMs / totalMs : 0;
                fg.setAttribute('stroke-dashoffset', String(RING_CIRCUMFERENCE * (1 - fraction)));
            }
        };
    }

    // ───────────────────────── Đếm ngược theo mốc tuyệt đối ─────────────────────────

    function countdown(seconds, onTick) {
        return new Promise(function (resolve) {
            var totalMs = Math.max(0, Number(seconds) || 0) * 1000;
            var deadline = Date.now() + totalMs;
            var finished = false;
            var timer = null;
            function finish(reason) {
                if (finished) return;
                finished = true;
                clearInterval(timer);
                if (state.skipPhase === skip) state.skipPhase = null;
                resolve(reason);
            }
            function skip() { finish('skipped'); }
            function tick() {
                var remaining = Math.max(0, deadline - Date.now());
                if (typeof onTick === 'function') onTick(remaining, totalMs);
                if (remaining <= 0) finish('timeout');
            }
            state.skipPhase = skip;
            timer = setInterval(tick, 200);
            tick();
        });
    }

    // ───────────────────────── Âm thanh: mở khoá, phát, tiếng bíp ─────────────────────────

    function makeSilentWavUrl() {
        var sampleRate = 8000;
        var samples = 800;
        var buffer = new ArrayBuffer(44 + samples);
        var view = new DataView(buffer);
        function writeStr(offset, text) {
            for (var i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
        }
        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + samples, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate, true);
        view.setUint16(32, 1, true);
        view.setUint16(34, 8, true);
        writeStr(36, 'data');
        view.setUint32(40, samples, true);
        for (var j = 0; j < samples; j += 1) view.setUint8(44 + j, 128);
        return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    }

    // Gọi ĐỒNG BỘ trong sự kiện bấm nút (trước mọi await) để trình duyệt (nhất là iOS)
    // cho phép phát audio tự động về sau trên cùng phần tử <audio>.
    function unlockAudioInGesture() {
        if (!state.player) {
            state.player = new Audio();
            state.player.preload = 'auto';
            state.player.setAttribute('playsinline', '');
        }
        try {
            if (!state.silentUrl) state.silentUrl = makeSilentWavUrl();
            state.player.src = state.silentUrl;
            var p = state.player.play();
            if (p && typeof p.catch === 'function') p.catch(function () { /* ignore */ });
        } catch (error) { /* ignore */ }
        try {
            var Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx && !state.audioCtx) state.audioCtx = new Ctx();
            if (state.audioCtx && state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(function () { });
        } catch (error) { state.audioCtx = null; }
    }

    function beep() {
        var ctx = state.audioCtx;
        if (!ctx) return;
        try {
            if (ctx.state === 'suspended') ctx.resume().catch(function () { });
            var osc = ctx.createOscillator();
            var gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = 880;
            gain.gain.setValueAtTime(0.0001, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.4);
        } catch (error) { /* ignore */ }
    }

    // Phát 1 file audio, trả về khi phát xong / lỗi / bị treo. Nếu trình duyệt chặn
    // tự phát → hiện nút để học viên bấm nghe (luồng chờ tới khi nghe xong).
    function playClip(url, ui) {
        return new Promise(function (resolve) {
            var player = state.player || new Audio();
            state.player = player;
            var done = false;
            var blocked = false;
            var lastProgress = Date.now();
            var watchdog = null;
            var manualBtn = null;

            function cleanup() {
                clearInterval(watchdog);
                player.onended = null;
                player.onerror = null;
                player.ontimeupdate = null;
                player.onplaying = null;
                if (manualBtn && manualBtn.parentNode) manualBtn.parentNode.removeChild(manualBtn);
            }
            function finish(status) {
                if (done) return;
                done = true;
                cleanup();
                try { player.pause(); } catch (error) { /* ignore */ }
                resolve(status);
            }
            function attempt() {
                lastProgress = Date.now();
                var p;
                try { p = player.play(); } catch (error) { finish('error'); return; }
                if (p && typeof p.then === 'function') {
                    p.then(function () {
                        blocked = false;
                        if (manualBtn && manualBtn.parentNode) manualBtn.parentNode.removeChild(manualBtn);
                        if (ui && ui.onPlaying) ui.onPlaying();
                    }).catch(function (error) {
                        if (done) return;
                        if (error && error.name === 'NotAllowedError') {
                            blocked = true;
                            if (ui && ui.container) {
                                if (!manualBtn) {
                                    manualBtn = el('button', 'btn btn-warning fw-semibold');
                                    manualBtn.type = 'button';
                                    manualBtn.innerHTML = '<i class="bi bi-play-circle-fill me-1"></i>';
                                    manualBtn.appendChild(document.createTextNode((ui && ui.buttonLabel) || 'Nghe câu hỏi'));
                                    manualBtn.addEventListener('click', function () { attempt(); });
                                }
                                ui.container.appendChild(manualBtn);
                            }
                            if (ui && ui.onBlocked) ui.onBlocked();
                        } else {
                            finish('error');
                        }
                    });
                } else if (ui && ui.onPlaying) {
                    ui.onPlaying();
                }
            }

            player.onended = function () { finish('ended'); };
            player.onerror = function () { finish('error'); };
            player.ontimeupdate = function () { lastProgress = Date.now(); };
            player.onplaying = function () { lastProgress = Date.now(); };
            player.src = url;
            try { player.currentTime = 0; } catch (error) { /* ignore */ }
            attempt();
            watchdog = setInterval(function () {
                if (!blocked && Date.now() - lastProgress > 20000) finish('stalled');
            }, 1000);
        });
    }

    // ───────────────────────── Micro + ghi âm ─────────────────────────

    function supportsAudioRecording() {
        return Boolean(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    }

    function pickRecordingMimeType() {
        if (!window.MediaRecorder || typeof window.MediaRecorder.isTypeSupported !== 'function') {
            return '';
        }
        var preferred = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/ogg;codecs=opus',
            'audio/mp4'
        ];
        for (var i = 0; i < preferred.length; i += 1) {
            if (window.MediaRecorder.isTypeSupported(preferred[i])) {
                return preferred[i];
            }
        }
        return '';
    }

    function micErrorMessage(error) {
        var name = error && error.name;
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
            return 'Bạn chưa cho phép trang dùng micro. Hãy bấm biểu tượng ổ khoá / micro trên thanh địa chỉ, chọn "Cho phép" (Allow), rồi bấm "Thử lại".';
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
            return 'Không tìm thấy micro. Hãy cắm tai nghe có micro hoặc kiểm tra micro của máy, rồi bấm "Thử lại".';
        }
        if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
            return 'Micro đang bị ứng dụng khác sử dụng (Zoom, Meet, …). Hãy đóng ứng dụng đó rồi bấm "Thử lại".';
        }
        return 'Không mở được micro' + (error && error.message ? ' (' + error.message + ')' : '') + '. Hãy kiểm tra quyền micro rồi bấm "Thử lại".';
    }

    function setupMeter() {
        try {
            if (!state.audioCtx || !state.stream) return;
            var source = state.audioCtx.createMediaStreamSource(state.stream);
            var analyser = state.audioCtx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);
            state.analyser = analyser;
        } catch (error) { state.analyser = null; }
    }

    function startMeter(fillEl) {
        stopMeter();
        if (!state.analyser || !fillEl) return;
        var data = new Uint8Array(state.analyser.fftSize);
        function frame() {
            state.analyser.getByteTimeDomainData(data);
            var peak = 0;
            for (var i = 0; i < data.length; i += 1) {
                var v = Math.abs(data[i] - 128);
                if (v > peak) peak = v;
            }
            fillEl.style.width = Math.min(100, Math.round((peak / 128) * 180)) + '%';
            state.meterRaf = requestAnimationFrame(frame);
        }
        state.meterRaf = requestAnimationFrame(frame);
    }

    function stopMeter() {
        if (state.meterRaf) cancelAnimationFrame(state.meterRaf);
        state.meterRaf = 0;
    }

    function streamIsLive() {
        if (!state.stream) return false;
        var tracks = state.stream.getAudioTracks();
        return tracks.length > 0 && tracks.every(function (t) { return t.readyState === 'live'; });
    }

    async function ensureStream() {
        if (streamIsLive()) return state.stream;
        state.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        setupMeter();
        return state.stream;
    }

    function releaseStream() {
        stopMeter();
        if (state.stream) {
            state.stream.getTracks().forEach(function (track) {
                try { track.stop(); } catch (error) { /* ignore */ }
            });
        }
        state.stream = null;
    }

    // Bắt đầu ghi bằng stream giữ suốt bài. Trả về { stop() → Promise<recording|null> }.
    async function startRecorder() {
        var stream = await ensureStream();
        var preferredType = pickRecordingMimeType();
        var recorder;
        try {
            recorder = preferredType ? new MediaRecorder(stream, { mimeType: preferredType }) : new MediaRecorder(stream);
        } catch (error) {
            preferredType = '';
            recorder = new MediaRecorder(stream);
        }
        var chunks = [];
        var startedAt = Date.now();
        var resolveStop;
        var stopPromise = new Promise(function (resolve) { resolveStop = resolve; });
        var settled = false;

        function buildResult() {
            if (settled) return;
            settled = true;
            var type = recorder.mimeType || preferredType || 'audio/webm';
            var blob = chunks.length ? new Blob(chunks, { type: type }) : null;
            if (!blob || !blob.size) { resolveStop(null); return; }
            resolveStop({
                blob: blob,
                mimeType: blob.type || type,
                sizeBytes: blob.size,
                durationSeconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000))
            });
        }

        recorder.addEventListener('dataavailable', function (event) {
            if (event.data && event.data.size > 0) chunks.push(event.data);
        });
        recorder.addEventListener('stop', buildResult);
        recorder.addEventListener('error', function (event) {
            console.warn('MediaRecorder error:', event && event.error);
        });
        recorder.start(250);
        state.recordingActive = true;

        return {
            stop: function () {
                if (recorder.state !== 'inactive') {
                    try { recorder.stop(); } catch (error) { buildResult(); }
                } else {
                    buildResult();
                }
                // Phòng khi sự kiện 'stop' không tới (lỗi trình duyệt) → lấy phần đã có.
                setTimeout(buildResult, 3000);
                return stopPromise.then(function (result) {
                    state.recordingActive = false;
                    return result;
                });
            }
        };
    }

    // ───────────────────────── Upload (giống speaking_cauhoi_part.js) ─────────────────────────

    function extensionFromMimeType(mimeType) {
        var value = String(mimeType || '').toLowerCase();
        if (value.indexOf('audio/mpeg') >= 0) return 'mp3';
        if (value.indexOf('audio/ogg') >= 0) return 'ogg';
        if (value.indexOf('audio/wav') >= 0) return 'wav';
        if (value.indexOf('audio/mp4') >= 0 || value.indexOf('audio/x-m4a') >= 0) return 'm4a';
        return 'webm';
    }

    function sanitizeFileSegment(value, fallback) {
        var safe = String(value || '')
            .trim()
            .replace(/[^\w.-]+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');
        return safe || String(fallback || 'item');
    }

    function buildRecordingFilePath(key, extension) {
        var user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
        var userCode = sanitizeFileSegment(
            (user && (user.accountCode || user.username || user.id)) || 'user',
            'user'
        );
        var setCode = sanitizeFileSegment(state.testId || 'aptis_test', 'set');
        var answerCode = sanitizeFileSegment(key || 'answer', 'answer');
        var stamp = new Date().toISOString().replace(/[:.]/g, '-');
        var dateFolder = stamp.slice(0, 10);
        return 'audio/speaking_submissions/' + dateFolder + '/' + userCode + '/' + setCode + '_' + answerCode + '_' + stamp + '.' + extension;
    }

    function extractApiErrorMessage(data, fallback) {
        if (data && typeof data === 'object') {
            if (data.error && data.details) return data.error + ' (' + data.details + ')';
            if (data.error) return data.error;
            if (data.details) return data.details;
        }
        return fallback;
    }

    function blobToBase64(blob) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onloadend = function () {
                var result = String(reader.result || '');
                var marker = 'base64,';
                var markerIndex = result.indexOf(marker);
                if (markerIndex < 0) {
                    reject(new Error('Không thể chuyển bản ghi âm sang base64.'));
                    return;
                }
                resolve(result.slice(markerIndex + marker.length));
            };
            reader.onerror = function () {
                reject(new Error('Không thể đọc file ghi âm.'));
            };
            reader.readAsDataURL(blob);
        });
    }

    function getAuthorizedHeaders(extra) {
        var headers = Object.assign({}, extra || {});
        var token = typeof getAuthToken === 'function' ? getAuthToken() : null;
        if (token) headers.Authorization = 'Bearer ' + token;
        if (typeof buildDeviceHeaders === 'function') return buildDeviceHeaders(headers);
        if (typeof getDeviceId === 'function') headers['X-Device-Id'] = getDeviceId();
        if (typeof getDeviceName === 'function') headers['X-Device-Name'] = getDeviceName();
        return headers;
    }

    async function postJsonWithAuthRetry(url, payload, allowRetry) {
        var retry = allowRetry !== false;
        var response = await fetch(url, {
            method: 'POST',
            headers: getAuthorizedHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(payload || {})
        });

        if (response.status === 401 && retry && typeof refreshAuthToken === 'function') {
            var refreshedToken = await refreshAuthToken();
            if (refreshedToken) {
                return postJsonWithAuthRetry(url, payload, false);
            }
        }

        var data = await response.json().catch(function () { return {}; });
        return { response: response, data: data };
    }

    // File lớn (> 2.5MB) gửi theo mảnh như vstep_exam.js (giới hạn 4.5MB/request).
    async function postChunkedRecording(recording, meta) {
        var uploadId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        var chunkCount = Math.ceil(recording.blob.size / UPLOAD_CHUNK_BYTES);
        for (var index = 0; index < chunkCount; index += 1) {
            var chunk = recording.blob.slice(index * UPLOAD_CHUNK_BYTES, (index + 1) * UPLOAD_CHUNK_BYTES);
            var chunkResult = await postJsonWithAuthRetry('/api/upload-speaking-recording', {
                action: 'chunk',
                uploadId: uploadId,
                chunkIndex: index,
                chunkCount: chunkCount,
                contentBase64: await blobToBase64(chunk)
            });
            if (!chunkResult.response.ok) return chunkResult;
        }
        return postJsonWithAuthRetry('/api/upload-speaking-recording', Object.assign({}, meta, {
            action: 'complete',
            uploadId: uploadId,
            chunkCount: chunkCount,
            sizeBytes: recording.blob.size
        }));
    }

    async function uploadRecording(step, recording) {
        var base64 = null;
        var extension = extensionFromMimeType(recording.mimeType);
        var fileName = (state.testId || 'aptis_test') + '_' + step.key + '_' + Date.now() + '.' + extension;
        var filePath = buildRecordingFilePath(step.key, extension);
        var meta = {
            fileName: fileName,
            mimeType: recording.mimeType || 'audio/webm',
            speakingSetId: state.testId,
            speakingPart: 'part' + String(step.part.num),
            answerKey: step.key
        };
        var primaryResult;
        if (recording.blob.size > SINGLE_UPLOAD_MAX_BYTES) {
            primaryResult = await postChunkedRecording(recording, meta);
        } else {
            base64 = await blobToBase64(recording.blob);
            primaryResult = await postJsonWithAuthRetry('/api/upload-speaking-recording', Object.assign({ contentBase64: base64 }, meta));
        }
        var response = primaryResult.response;
        var data = primaryResult.data;
        var uploadedUrl = '';
        var uploadedPath = '';

        if (!response.ok && response.status === 404) {
            if (base64 === null) base64 = await blobToBase64(recording.blob);
            var fallbackResult = await postJsonWithAuthRetry('/api/upload-audio', {
                filePath: filePath,
                content: base64,
                message: 'Upload speaking recording ' + (state.testId || 'aptis_test') + ' ' + step.key
            });
            response = fallbackResult.response;
            data = fallbackResult.data;
            if (response.ok) {
                uploadedUrl = data.rawUrl || '';
                uploadedPath = filePath;
            }
        }

        if (!response.ok) {
            var error = new Error(extractApiErrorMessage(data, 'Không thể upload file ghi âm.'));
            error.status = response.status;
            throw error;
        }
        if (!uploadedUrl) uploadedUrl = data.rawUrl || '';
        if (!uploadedPath) uploadedPath = data.filePath || filePath;
        if (!uploadedUrl) throw new Error('Máy chủ không trả về đường dẫn file ghi âm.');
        return { url: uploadedUrl, filePath: uploadedPath };
    }

    function queueUpload(step, recording) {
        state.uploads[step.key] = { step: step, recording: recording, status: 'pending', promise: null, error: '' };
        if (state.progress && state.progress.recordings[step.key]) {
            delete state.progress.recordings[step.key];
            saveProgress();
        }
        updateUploadBadge();
        uploadWithRetry(step.key, UPLOAD_ATTEMPTS).catch(function () { /* thử lại khi nộp bài */ });
    }

    async function uploadWithRetry(key, attempts) {
        var entry = state.uploads[key];
        if (!entry || entry.status === 'done') return;
        if (entry.promise) return entry.promise;
        entry.promise = (async function () {
            var lastError = null;
            for (var i = 0; i < attempts; i += 1) {
                try {
                    entry.status = 'uploading';
                    var result = await uploadRecording(entry.step, entry.recording);
                    entry.status = 'done';
                    entry.error = '';
                    state.progress.recordings[key] = {
                        url: result.url,
                        filePath: result.filePath,
                        mimeType: entry.recording.mimeType,
                        sizeBytes: entry.recording.sizeBytes,
                        durationSeconds: entry.recording.durationSeconds
                    };
                    saveProgress();
                    return result;
                } catch (error) {
                    lastError = error;
                    entry.status = 'failed';
                    entry.error = error.message || 'Upload thất bại';
                    console.warn('Upload ' + key + ' lần ' + (i + 1) + ' lỗi:', error);
                    updateUploadBadge();
                    if (i < attempts - 1) await sleep(1500 * (i + 1));
                }
            }
            throw lastError || new Error('Upload thất bại');
        })();
        try {
            return await entry.promise;
        } finally {
            entry.promise = null;
            updateUploadBadge();
        }
    }

    function hasPendingUploads() {
        return Object.keys(state.uploads).some(function (key) {
            return state.uploads[key].status !== 'done';
        });
    }

    // ───────────────────────── Màn "Kiểm tra micro" ─────────────────────────

    function totalSpeakingMinutes() {
        var seconds = 0;
        state.steps.forEach(function (step) {
            if (step.type === 'intro') seconds += INTRO_WAIT_SECONDS + 10;
            if (step.type === 'question' || step.type === 'part4') seconds += step.prepSeconds + step.answerSeconds + 10;
        });
        return Math.max(1, Math.round(seconds / 60));
    }

    function renderMicCheck(resumeIndex) {
        var screen = newScreen();
        setHeaderTitle('Speaking · Kiểm tra micro');
        setHeaderTimer('Thời gian:', null);
        updateDots(null);

        var resuming = resumeIndex > 0;
        screen.appendChild(el('h3', 'part-title mb-3', resuming ? 'Tiếp tục phần Speaking' : 'Kiểm tra micro'));

        if (resuming) {
            var resumeStep = state.steps[resumeIndex];
            var where = resumeStep.type === 'intro'
                ? ('phần giới thiệu ' + resumeStep.part.title)
                : (resumeStep.type === 'part4' ? 'Part 4' : (resumeStep.part.title + ' · Câu ' + (resumeStep.qIndex + 1)));
            var resumeNote = el('div', 'alert alert-warning');
            resumeNote.textContent = 'Bạn đang làm dở phần Speaking. Bài sẽ tiếp tục từ ' + where
                + '. Câu đang làm dở sẽ bắt đầu lại; các câu đã ghi âm và lưu xong được giữ nguyên.';
            screen.appendChild(resumeNote);
        }

        var list = el('ul', 'mic-steps mb-3');
        [
            'Phần Speaking gồm ' + state.parts.length + ' part, khoảng ' + totalSpeakingMinutes() + ' phút.',
            'Mỗi câu: nghe/đọc câu hỏi → thời gian chuẩn bị (chưa ghi âm) → hệ thống tự ghi âm trong thời gian trả lời, có tiếng "bíp" báo bắt đầu.',
            'Part 4: đọc 3 câu hỏi, có thời gian chuẩn bị (chưa ghi âm), sau đó nói liền một lượt trả lời cả 3 câu.',
            'Hệ thống tự chuyển câu và KHÔNG quay lại được câu trước. Nói xong sớm có thể bấm "Trả lời xong".',
            'Dùng tai nghe có micro, ngồi nơi yên tĩnh, không tải lại trang hay tắt màn hình khi đang làm bài.'
        ].forEach(function (line) { list.appendChild(el('li', '', line)); });
        screen.appendChild(list);

        var errorBox = el('div', 'alert alert-danger d-none');
        errorBox.setAttribute('role', 'alert');
        screen.appendChild(errorBox);

        var statusLine = el('p', 'text-muted small mb-3', 'Khi bấm nút, trình duyệt sẽ hỏi quyền dùng micro — hãy chọn "Cho phép" (Allow).');
        screen.appendChild(statusLine);

        var startBtn = el('button', 'btn btn-success btn-lg px-4');
        startBtn.type = 'button';
        startBtn.innerHTML = '<i class="bi bi-mic-fill me-2"></i>';
        startBtn.appendChild(document.createTextNode(resuming ? 'Tiếp tục làm bài' : 'Bắt đầu'));
        screen.appendChild(startBtn);

        function fail(message) {
            errorBox.textContent = message;
            errorBox.classList.remove('d-none');
            startBtn.disabled = false;
            startBtn.lastChild.textContent = 'Thử lại';
        }

        startBtn.addEventListener('click', function () {
            if (startBtn.disabled) return;
            errorBox.classList.add('d-none');
            if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                fail('Trình duyệt chỉ cho dùng micro khi trang mở bằng https://. Hãy mở lại trang bằng đường dẫn https:// của Mini Hippo.');
                return;
            }
            if (!supportsAudioRecording()) {
                fail('Trình duyệt này không hỗ trợ ghi âm. Hãy dùng Chrome, Edge hoặc Safari bản mới nhất.');
                return;
            }
            // Mở khoá phát audio NGAY trong sự kiện bấm (trước await).
            unlockAudioInGesture();
            startBtn.disabled = true;
            statusLine.textContent = 'Đang mở micro…';
            navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
                state.stream = stream;
                setupMeter();
                requestWakeLock();
                runFlow(resumeIndex);
            }).catch(function (error) {
                console.warn('getUserMedia failed:', error);
                statusLine.textContent = '';
                fail(micErrorMessage(error));
            });
        });
    }

    // ───────────────────────── Giữ màn hình sáng (mobile) ─────────────────────────

    async function requestWakeLock() {
        try {
            if ('wakeLock' in navigator && document.visibilityState === 'visible' && !state.wakeLock) {
                state.wakeLock = await navigator.wakeLock.request('screen');
                state.wakeLock.addEventListener('release', function () { state.wakeLock = null; });
            }
        } catch (error) { state.wakeLock = null; }
    }

    function releaseWakeLock() {
        try { if (state.wakeLock) state.wakeLock.release(); } catch (error) { /* ignore */ }
        state.wakeLock = null;
    }

    // ───────────────────────── Các màn trong luồng thi ─────────────────────────

    async function runIntroStep(step) {
        var part = step.part;
        var screen = newScreen();
        setHeaderTitle('Speaking · ' + part.title);
        updateDots(step);
        screenTop(screen, part.title + ' · ' + (PART_LABELS[part.num] || 'Speaking'));

        screen.appendChild(el('h2', 'part-title mb-2', part.title));
        if (part.introText) {
            screen.appendChild(el('p', 'intro-text mb-3', part.introText));
        }
        var timing = part.num === 4
            ? 'Bạn có ' + step.next.prepSeconds + ' giây chuẩn bị (chưa ghi âm), sau đó ' + step.next.answerSeconds + ' giây để trả lời cả ' + part.questions.length + ' câu hỏi.'
            : part.questions.length + ' câu hỏi. Mỗi câu có thời gian chuẩn bị, sau đó tự ghi âm khi đến giờ trả lời.';
        screen.appendChild(el('p', 'page-hint mb-3', timing));
        renderImages(screen, part.images);

        var audioRow = el('div', 'audio-row');
        screen.appendChild(audioRow);
        var panel = createPhasePanel();
        screen.appendChild(panel.root);

        var played = false;
        if (part.introAudioUrl) {
            panel.set('audio', 'Đang phát hướng dẫn…', 'Hãy lắng nghe. Bài sẽ tự bắt đầu sau khi hướng dẫn kết thúc.');
            setHeaderTimer('Hướng dẫn:', null);
            var status = await playClip(part.introAudioUrl, {
                container: audioRow,
                buttonLabel: 'Nghe hướng dẫn',
                onBlocked: function () { panel.set('audio', 'Bấm "Nghe hướng dẫn" để nghe', 'Trình duyệt chưa cho tự phát âm thanh.'); }
            });
            played = status === 'ended';
        }
        var wait = played ? 2 : INTRO_WAIT_SECONDS;
        panel.set('prep', 'Sắp bắt đầu ' + part.title, 'Tự động bắt đầu sau ' + wait + ' giây…');
        await countdown(wait, function (ms, total) {
            panel.setRemaining(ms, total);
            setHeaderTimer('Bắt đầu sau:', ms / 1000);
        });
    }

    async function playQuestionAudios(urls, panel, audioRow, onEach) {
        for (var i = 0; i < urls.length; i += 1) {
            if (!urls[i]) continue;
            if (typeof onEach === 'function') onEach(i);
            panel.set('audio', urls.length > 1 ? 'Đang phát câu hỏi ' + (i + 1) + '…' : 'Đang phát câu hỏi…', 'Hãy lắng nghe câu hỏi.');
            setHeaderTimer('Câu hỏi:', null);
            var status = await playClip(urls[i], {
                container: audioRow,
                buttonLabel: urls.length > 1 ? 'Nghe câu hỏi ' + (i + 1) : 'Nghe câu hỏi',
                onBlocked: function () { panel.set('audio', 'Bấm "Nghe câu hỏi" để nghe', 'Trình duyệt chưa cho tự phát âm thanh.'); }
            });
            if (status === 'error' || status === 'stalled') {
                audioRow.textContent = 'Không phát được audio câu hỏi — hãy đọc câu hỏi trên màn hình.';
                await sleep(1200);
            }
        }
        if (typeof onEach === 'function') onEach(-1);
    }

    async function runPrep(panel, seconds, title, sub) {
        if (seconds <= 0) return;
        panel.set('prep', title, sub);
        await countdown(seconds, function (ms, total) {
            panel.setRemaining(ms, total);
            setHeaderTimer('Chuẩn bị:', ms / 1000);
        });
    }

    async function runRecording(step, panel, sub) {
        var recorder = null;
        try {
            recorder = await startRecorder();
        } catch (error) {
            console.error('Start recording failed:', error);
        }

        if (!recorder) {
            panel.set('recording', 'Không ghi âm được', 'Không mở được micro. Hãy kiểm tra micro — bài vẫn tiếp tục theo thời gian.');
        } else {
            beep();
            panel.set('recording', 'Đang ghi âm… ' + step.answerSeconds + 's', sub, { meter: true });
            startMeter(panel.meterFill);
        }

        var doneBtn = el('button', 'btn btn-danger btn-lg fw-semibold');
        doneBtn.type = 'button';
        doneBtn.innerHTML = '<i class="bi bi-stop-circle-fill me-1"></i>';
        doneBtn.appendChild(document.createTextNode('Trả lời xong'));
        doneBtn.disabled = true;
        panel.actions.appendChild(doneBtn);
        var enableTimer = setTimeout(function () { doneBtn.disabled = false; }, 2000);
        doneBtn.addEventListener('click', function () {
            if (doneBtn.disabled) return;
            doneBtn.disabled = true;
            if (typeof state.skipPhase === 'function') state.skipPhase();
        });

        var lastSecs = -1;
        await countdown(step.answerSeconds, function (ms, total) {
            panel.setRemaining(ms, total);
            setHeaderTimer('Ghi âm:', ms / 1000);
            var secs = Math.ceil(ms / 1000);
            if (secs !== lastSecs && recorder) {
                lastSecs = secs;
                panel.set('recording', 'Đang ghi âm… ' + secs + 's', sub, { meter: true, keepRing: true });
            }
        });

        clearTimeout(enableTimer);
        if (doneBtn.parentNode) doneBtn.parentNode.removeChild(doneBtn);
        stopMeter();
        setHeaderTimer('Thời gian:', null);

        if (!recorder) return;
        panel.set('done', 'Đã ghi âm xong', 'Đang lưu bản ghi và chuyển tiếp…');
        var recording = await recorder.stop();
        if (recording) {
            queueUpload(step, recording);
        } else {
            console.warn('Recording empty for', step.key);
        }
        await sleep(600);
    }

    async function runQuestionStep(step) {
        var part = step.part;
        var screen = newScreen();
        var total = part.questions.length;
        setHeaderTitle('Speaking · ' + part.title + ' · Câu ' + (step.qIndex + 1) + '/' + total);
        updateDots(step);
        screenTop(screen, part.title + ' · Câu ' + (step.qIndex + 1) + '/' + total);

        renderImages(screen, part.images);
        var prompt = el('p', 'q-prompt', step.question.prompt || 'Hãy nghe câu hỏi.');
        if (!step.question.prompt) prompt.classList.add('is-audio-only');
        screen.appendChild(prompt);

        var audioRow = el('div', 'audio-row');
        screen.appendChild(audioRow);
        var panel = createPhasePanel();
        screen.appendChild(panel.root);

        if (step.question.audioUrl) {
            await playQuestionAudios([step.question.audioUrl], panel, audioRow);
        }
        await runPrep(panel, step.prepSeconds, 'Chuẩn bị… ' + step.prepSeconds + 's', 'Chưa ghi âm. Hệ thống sẽ tự ghi âm khi hết thời gian chuẩn bị.');
        await runRecording(step, panel, 'Hãy trả lời câu hỏi. Ghi âm tự dừng khi hết giờ.');
    }

    async function runPart4Step(step) {
        var part = step.part;
        var screen = newScreen();
        setHeaderTitle('Speaking · ' + part.title);
        updateDots(step);
        screenTop(screen, part.title + ' · ' + PART_LABELS[4]);

        renderImages(screen, part.images);
        var list = el('ol', 'p4-questions');
        var items = part.questions.map(function (q) {
            var li = el('li', '');
            li.appendChild(el('span', '', q.prompt || 'Hãy nghe câu hỏi.'));
            list.appendChild(li);
            return li;
        });
        screen.appendChild(list);

        var audioRow = el('div', 'audio-row');
        screen.appendChild(audioRow);
        var panel = createPhasePanel();
        screen.appendChild(panel.root);

        var urls = part.questions.map(function (q) { return q.audioUrl; });
        if (urls.some(Boolean)) {
            await playQuestionAudios(urls, panel, audioRow, function (index) {
                items.forEach(function (li, i) { li.classList.toggle('is-playing', i === index); });
            });
        }
        await runPrep(panel, step.prepSeconds, 'Thời gian chuẩn bị — chưa ghi âm',
            'Hãy suy nghĩ ý trả lời cho cả ' + part.questions.length + ' câu hỏi. Hệ thống sẽ tự ghi âm sau ' + step.prepSeconds + ' giây.');
        await runRecording(step, panel, 'Hãy trả lời lần lượt cả ' + part.questions.length + ' câu hỏi trong một lượt nói.');
    }

    // ───────────────────────── Điều khiển luồng ─────────────────────────

    async function runFlow(startIndex) {
        if (state.flowActive) return;
        state.flowActive = true;
        if (!state.progress.startedAt) {
            state.progress.startedAt = Date.now();
            saveProgress();
        }
        for (var i = Math.max(0, startIndex); i < state.steps.length; i += 1) {
            var step = state.steps[i];
            state.progress.stepId = step.id;
            saveProgress();
            if (step.type === 'intro') await runIntroStep(step);
            else if (step.type === 'part4') await runPart4Step(step);
            else await runQuestionStep(step);
        }
        state.progress.stepId = 'finish';
        saveProgress();
        state.flowActive = false;
        releaseStream();
        releaseWakeLock();
        finishAndSubmit();
    }

    function buildAnswers() {
        return state.recordSteps.map(function (step) {
            var saved = (state.progress && state.progress.recordings[step.key]) || null;
            return {
                key: step.key,
                part: step.part.num,
                page: step.pageLabel,
                prompt: step.prompt || '',
                answer: '',
                recording_url: saved && saved.url ? saved.url : '',
                recording_duration_seconds: saved && saved.durationSeconds ? saved.durationSeconds : 0,
                recording_mime_type: saved && saved.mimeType ? saved.mimeType : '',
                recording_file_path: saved && saved.filePath ? saved.filePath : '',
                recording_size_bytes: saved && saved.sizeBytes ? saved.sizeBytes : 0
            };
        });
    }

    async function submitPayload() {
        var unlock = state.unlock;
        var startedAt = Number(state.progress && state.progress.startedAt) || Date.now();
        var answers = buildAnswers();
        // Câu không có bản ghi (mất khi tải lại trang lúc đang upload, mic lỗi…) → ghi rõ cho giáo viên.
        state.missingRecordings = answers.filter(function (a) { return !a.recording_url; }).map(function (a) { return a.page || a.key; });
        var payload = {
            practiceType: 'speaking',
            mode: 'test',
            setId: state.testId,
            setTitle: (unlock.test.title || 'Bài test') + ' — Speaking',
            totalScore: 0,
            maxScore: 0,
            durationSeconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
            metadata: Object.assign({}, AT.submitMeta(unlock, 'speaking'), {
                band: 'Pending',
                admin_note: null,
                speaking_answers: answers,
                missing_recordings: state.missingRecordings,
                speaking_submitted_at: new Date().toISOString()
            })
        };

        var lastError = 'Không thể nộp bài.';
        for (var attempt = 0; attempt < SUBMIT_ATTEMPTS; attempt += 1) {
            try {
                var result = await postJsonWithAuthRetry('/api/practice_results/submit', payload);
                var status = result.response.status;
                if (result.response.ok || status === 409) {
                    return { ok: true, status: status, data: result.data };
                }
                lastError = extractApiErrorMessage(result.data, 'Không thể nộp bài (lỗi ' + status + ').');
                if (status < 500) return { ok: false, error: lastError };
            } catch (error) {
                console.warn('Submit network error:', error);
                lastError = 'Mất kết nối mạng, chưa nộp được bài.';
            }
            if (attempt < SUBMIT_ATTEMPTS - 1) await sleep(2000 * (attempt + 1));
        }
        return { ok: false, error: lastError };
    }

    async function finishAndSubmit(options) {
        if (state.submitting || state.submitted) return;
        state.submitting = true;
        var opts = options || {};
        setHeaderTitle('Speaking · Nộp bài');
        setHeaderTimer('Thời gian:', null);
        updateDots('all');

        var screen = newScreen();
        var wrap = el('div', 'text-center py-4');
        var spinner = el('div', 'spinner-border text-primary mb-3');
        spinner.setAttribute('role', 'status');
        wrap.appendChild(spinner);
        wrap.appendChild(el('h3', 'fw-bold mb-2', 'Đang nộp bài…'));
        var line = el('p', 'text-muted mb-0', 'Vui lòng không đóng trang.');
        wrap.appendChild(line);
        screen.appendChild(wrap);

        var failedKeys = [];
        if (!opts.skipFailedUploads) {
            var keys = Object.keys(state.uploads).filter(function (key) { return state.uploads[key].status !== 'done'; });
            if (keys.length) {
                var finished = 0;
                line.textContent = 'Đang lưu ' + keys.length + ' bản ghi âm còn lại…';
                await Promise.all(keys.map(function (key) {
                    return uploadWithRetry(key, UPLOAD_ATTEMPTS).catch(function () {
                        failedKeys.push(key);
                    }).then(function () {
                        finished += 1;
                        line.textContent = 'Đang lưu bản ghi âm ' + finished + '/' + keys.length + '…';
                    });
                }));
            }
        }

        if (failedKeys.length) {
            state.submitting = false;
            renderSubmitError('Không lưu được ' + failedKeys.length + ' bản ghi âm lên máy chủ ('
                + (state.uploads[failedKeys[0]].error || 'lỗi mạng') + '). Hãy kiểm tra mạng rồi bấm "Nộp lại".', failedKeys.length);
            return;
        }

        line.textContent = 'Đang gửi bài cho giáo viên…';
        var result = await submitPayload();
        state.submitting = false;
        if (!result.ok) {
            renderSubmitError(result.error, 0);
            return;
        }

        state.submitted = true;
        AT.markSubmitted(state.testId, 'speaking');
        clearProgress();
        setHeaderTitle('Speaking · Đã nộp');
        showMessage('success',
            result.status === 409 ? 'Bạn đã nộp phần Speaking trước đó' : 'Đã nộp phần Speaking',
            result.status === 409
                ? 'Hệ thống đã ghi nhận bài Speaking của bạn từ lần nộp trước.'
                : 'Bài ghi âm đã được gửi. Giáo viên sẽ chấm và trả kết quả sau.'
                    + (state.missingRecordings && state.missingRecordings.length
                        ? ' Lưu ý: ' + state.missingRecordings.length + ' câu không có bản ghi âm (' + state.missingRecordings.join(', ') + ').'
                        : ''));
    }

    function renderSubmitError(message, missingCount) {
        var wrap = showMessage('danger', 'Chưa nộp được bài', message, { hideHubLink: true });
        var actions = el('div', 'd-flex flex-wrap gap-2 justify-content-center');
        var retryBtn = el('button', 'btn btn-primary btn-lg');
        retryBtn.type = 'button';
        retryBtn.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i>';
        retryBtn.appendChild(document.createTextNode('Nộp lại'));
        retryBtn.addEventListener('click', function () { finishAndSubmit(); });
        actions.appendChild(retryBtn);
        if (missingCount > 0) {
            var skipBtn = el('button', 'btn btn-outline-secondary');
            skipBtn.type = 'button';
            skipBtn.textContent = 'Nộp luôn (thiếu ' + missingCount + ' bản ghi)';
            skipBtn.addEventListener('click', function () {
                if (window.confirm('Nộp bài mà thiếu ' + missingCount + ' bản ghi âm? Các câu này sẽ không được chấm.')) {
                    finishAndSubmit({ skipFailedUploads: true });
                }
            });
            actions.appendChild(skipBtn);
        }
        wrap.appendChild(actions);
    }

    // ───────────────────────── Khởi động ─────────────────────────

    function init() {
        if (!AT) {
            showLoading(false);
            $('screen').textContent = 'Thiếu thư viện bài test. Vui lòng tải lại trang.';
            return;
        }
        state.testId = AT.testIdFromUrl();
        if (!state.testId) {
            var wrap = showMessage('danger', 'Thiếu mã bài test', 'Đường dẫn không hợp lệ. Hãy mở phần Speaking từ trang bài test.', { hideHubLink: true });
            var home = el('a', 'btn btn-primary', 'Về trang chủ');
            home.href = 'index.html';
            wrap.appendChild(home);
            return;
        }

        var unlock = AT.requireUnlock(state.testId);
        if (!unlock) return; // đã chuyển về hub nhập mật khẩu
        state.unlock = unlock;
        AT.showBanner(unlock, 'Speaking');
        document.title = 'Mini Hippo - ' + (unlock.test.title || 'Bài test') + ' - Speaking';

        if (AT.isSubmittedLocally(state.testId, 'speaking')) {
            showMessage('success', 'Bạn đã nộp phần Speaking', 'Mỗi phần thi chỉ được nộp một lần.');
            return;
        }

        var section = AT.sectionConfig(unlock, 'speaking');
        state.parts = section && section.enabled !== false ? normalizeParts(section.parts) : [];
        if (!state.parts.length) {
            showMessage('info', 'Phần Speaking chưa mở', 'Bài test này không có phần Speaking hoặc phần này đang tắt.');
            return;
        }

        state.steps = buildSteps(state.parts);
        state.steps.forEach(function (step, index) {
            if (step.type === 'intro') step.next = state.steps[index + 1];
        });
        state.recordSteps = state.steps.filter(function (step) { return step.type !== 'intro'; });
        state.progressKey = 'aptis_test_speaking_progress_' + state.testId + '_' + currentUserId();
        state.progress = loadProgress() || { v: 1, stepId: '', startedAt: 0, recordings: {} };
        preloadImages();

        if (state.progress.stepId === 'finish') {
            finishAndSubmit();
            return;
        }
        var resumeIndex = state.progress.stepId ? stepIndexById(state.progress.stepId) : 0;
        // Máy khác đã nộp phần này → báo ngay, không để HV làm lại ~15 phút rồi mới bị 409.
        if (typeof AT.checkSubmittedOnServer !== 'function') {
            renderMicCheck(Math.max(0, resumeIndex));
            return;
        }
        AT.checkSubmittedOnServer(state.testId, 'speaking').then(function (already) {
            if (already) {
                clearProgress();
                showMessage('success', 'Bạn đã nộp phần Speaking', 'Mỗi phần thi chỉ được nộp một lần.');
                return;
            }
            renderMicCheck(Math.max(0, resumeIndex));
        });
    }

    window.addEventListener('beforeunload', function (event) {
        if (state.submitted) return;
        if (state.recordingActive || state.submitting || hasPendingUploads()) {
            event.preventDefault();
            event.returnValue = '';
        }
    });

    document.addEventListener('visibilitychange', function () {
        if (state.flowActive && document.visibilityState === 'visible') requestWakeLock();
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
