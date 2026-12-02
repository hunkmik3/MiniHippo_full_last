(function () {
    const query = new URLSearchParams(window.location.search);
    const setId = query.get('set');
    const fromSource = (query.get('from') || '').toLowerCase();
    // Bài test Aptis (TEST CUỐI KHÓA / TEST KHÓA ÔN — docs/APTIS_TEST_SPEC.md §4): chỉ bật
    // khi URL có ?test=<testId>. Không có tham số này thì trang chạy y như cũ.
    const aptisTest = window.AptisTest || null;
    const TEST_MODE = Boolean(String(query.get('test') || '').trim());
    const testId = TEST_MODE ? String(query.get('test') || '').trim() : '';
    const TEST_SECTION = 'listening';
    const testCtx = { unlock: null, section: null, timer: null, payload: null, autoSubmitted: false };
    const returnPage = TEST_MODE && aptisTest
        ? aptisTest.hubUrl(testId)
        : (fromSource === 'lop_hoc' ? 'lop_hoc.html' : 'listening_bode.html');
    // Ngữ cảnh buổi khi Key mở từ 1 buổi (tuần tự sau BTVN) — để tổng hợp kết quả theo buổi.
    const keySessionNumber = parseInt(query.get('session'), 10);
    const keyClassId = (query.get('classId') || '').trim();
    const keyBand = (query.get('band') || '').trim().toUpperCase();

    const sections = [
        { id: 'intro-section', label: 'Intro', key: 'intro' },
        { id: 'part1-section', label: 'Question 1', key: 'part1' },
        { id: 'part2-section', label: 'Question 2', key: 'part2' },
        { id: 'part3-section', label: 'Question 3', key: 'part3' },
        { id: 'part4-section', label: 'Question 4', key: 'part4' }
    ];
    const CACHE_PREFIX = 'practice_set_cache_listening_';
    const cacheKey = setId ? `${CACHE_PREFIX}${setId}` : null;

    const refs = {
        loading: document.getElementById('loadingState'),
        content: document.getElementById('practiceContent'),
        countdown: document.getElementById('countdownTimer'),
        questionStep: document.getElementById('question_step'),
        backButton: document.getElementById('backButton'),
        nextButton: document.getElementById('nextButton'),
        checkButton: document.getElementById('checkResultButton'),
        submitModal: document.getElementById('submitModal'),
        resultContainer: document.getElementById('result_navigation'),
        comparisonSections: document.querySelectorAll('[id^="comparisonResult_question"]'),
        totalScore: document.getElementById('totalScore'),
        scoreClassification: document.getElementById('scoreClassification'),
        resultTitle: document.getElementById('resultTitle'),
        navButtons: document.querySelectorAll('[data-review-target]')
    };

    const checkHandlers = {};
    const audioPlayCounts = {}; // Track play counts for each audio

    // Fisher-Yates shuffle function
    function shuffleArray(array) {
        const shuffled = [...array];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }

    const state = {
        data: null,
        currentStep: 1,
        totalSteps: 1, // Sẽ được tính lại dựa trên số câu hỏi thực tế
        timeLeft: 35 * 60,
        timerInterval: null,
        setTitle: '',
        completed: false,
        isSubmitting: false,
        currentQuestionIndex: 0, // For Part 1 (questions 1-13)
        questionMapping: [], // Map step number to {part, questionIndex}
        userAnswers: {
            part1: [], // Array of answers for questions 1-13
            part2: [], // Array of 4 answers for question 14
            part3: [], // Array of 4 answers for question 15
            part4: []  // Array of answers for questions 16-17
        },
        part3QuestionMapping: null, // Mapping cho câu hỏi đã xáo trộn ở Part 3
        part4OptionMapping: null // Mapping cho options đã xáo trộn ở Part 4
    };
    let hasRendered = false;

    function getAuthorizedHeaders(extra = {}) {
        const headers = { ...(extra || {}) };
        const token = typeof getAuthToken === 'function' ? getAuthToken() : null;
        if (token) {
            headers.Authorization = `Bearer ${token}`;
        }
        if (typeof buildDeviceHeaders === 'function') {
            return buildDeviceHeaders(headers);
        }
        if (typeof getDeviceId === 'function') {
            headers['X-Device-Id'] = getDeviceId();
        }
        if (typeof getDeviceName === 'function') {
            headers['X-Device-Name'] = getDeviceName();
        }
        return headers;
    }

    if (!setId) {
        if (refs.loading) {
            refs.loading.innerHTML = '<div class="alert alert-danger">Thiếu tham số bộ đề. Vui lòng quay lại trang trước.</div>';
        }
        return;
    }

    function formatTime(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }

    // Normalize audio URL (support relative paths and encode spaces)
    function normalizeAudioUrl(url) {
        if (!url) return '';
        const trimmed = url.trim();
        if (!trimmed) return '';

        // Decode once (nếu URL đã encode sẵn), rồi encode lại 1 lần
        const decodeOnce = (value) => {
            try {
                return decodeURI(value);
            } catch {
                return value;
            }
        };

        let absolute = '';
        if (/^https?:\/\//i.test(trimmed)) {
            absolute = encodeURI(decodeOnce(trimmed));
        } else {
            const relative = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
            absolute = `${window.location.origin}${encodeURI(decodeOnce(relative))}`;
        }

        // Strip ephemeral token query from githubusercontent/raw URLs (prevents expiring links)
        try {
            const u = new URL(absolute);
            const host = u.hostname || '';
            if (host.includes('githubusercontent.com') || host.includes('raw.githubusercontent.com')) {
                u.search = ''; // drop ?token=... or other temp params
            }
            return u.toString();
        } catch (err) {
            return absolute;
        }
    }

    function escapeHtml(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Cho phép hiển thị thẻ định dạng cơ bản (<b><i><u><s>) do admin soạn bằng
    // rich editor, GỠ thẻ rỗng (<b></b>...) — dùng sau escapeHtml → an toàn XSS.
    function allowFormatting(escaped) {
        return String(escaped || '')
            .replace(/&lt;(\/?)(b|i|u|s|strong|em)&gt;/gi, '<$1$2>')
            .replace(/<(b|i|u|s|strong|em)>(?:\s|<br\s*\/?>)*<\/\1>/gi, '');
    }

    function resolveLogicalType(set) {
        const marker = set?.data?.__practice_type;
        if (typeof marker === 'string' && marker.trim()) {
            return marker.trim().toLowerCase();
        }
        return typeof set?.type === 'string' ? set.type.toLowerCase() : '';
    }

    function isKeyListeningSet() {
        const logicalType = resolveLogicalType(state.data);
        const title = String(state.data?.title || state.setTitle || '').trim().toLowerCase();
        return logicalType === 'key_listening' || title.includes('key listening');
    }

    function clearAudioSource(audio) {
        if (!audio) return;
        audio.pause();
        audio.currentTime = 0;
        audio.src = '';
    }

    function setAudioBarVisible(audioBar, visible) {
        if (!audioBar) return;
        audioBar.style.setProperty('display', visible ? 'flex' : 'none', 'important');
    }

    // Stop all audio players
    function stopAllAudio() {
        // Stop all audio elements on the page
        document.querySelectorAll('audio').forEach(audio => {
            if (!audio.paused) {
                audio.pause();
            }
            audio.currentTime = 0; // Reset to beginning
        });

        // Reset all play icons to play state
        document.querySelectorAll('i[id*="playIcon"], i[id*="playIcon"]').forEach(playIcon => {
            playIcon.classList.remove('bi-pause-fill');
            playIcon.classList.add('bi-play-fill');
        });

        // Also reset play icons by class or parent structure
        document.querySelectorAll('.bi-pause-fill').forEach(icon => {
            if (icon.id && icon.id.includes('playIcon')) {
                icon.classList.remove('bi-pause-fill');
                icon.classList.add('bi-play-fill');
            }
        });
    }

    function startCountdown(durationMinutes) {
        state.timeLeft = (durationMinutes || 35) * 60;
        refs.countdown.textContent = formatTime(state.timeLeft);
        state.timerInterval = setInterval(() => {
            if (state.timeLeft <= 0) {
                clearInterval(state.timerInterval);
                refs.countdown.textContent = '00:00';
                return;
            }
            state.timeLeft -= 1;
            refs.countdown.textContent = formatTime(state.timeLeft);
            if (state.timeLeft <= 60) {
                refs.countdown.classList.add('text-warning');
            }
        }, 1000);
    }

    function updateQuestionStep() {
        if (!refs.questionStep) return;
        const currentMapping = state.questionMapping[state.currentStep - 1] || null;
        const partLabelMap = {
            intro: 'Intro',
            part1: 'Part 1',
            part2: 'Part 2',
            part3: 'Part 3',
            part4: 'Part 4'
        };
        const partLabel = currentMapping ? (partLabelMap[currentMapping.part] || currentMapping.part) : 'Listening';
        const suffix = state.setTitle ? ` · ${state.setTitle}` : '';
        refs.questionStep.textContent = `${partLabel} (${state.currentStep}/${state.totalSteps})${suffix}`;
    }

    function showStep(step) {
        // Stop all audio when switching between parts
        stopAllAudio();
        
        state.currentStep = Math.min(Math.max(step, 1), state.totalSteps);
        
        // Get current question mapping
        const currentMapping = state.questionMapping[state.currentStep - 1];
        if (!currentMapping) return;

        // Hide all sections first
        sections.forEach((sectionConfig) => {
            const section = document.getElementById(sectionConfig.id);
            if (section) {
                section.classList.remove('active');
            }
        });

        // Show the appropriate section and render question based on mapping
        if (currentMapping.part === 'intro') {
            const introSection = document.getElementById('intro-section');
            if (introSection) {
                introSection.classList.add('active');
            }
        } else if (currentMapping.part === 'part1') {
            const part1Section = document.getElementById('part1-section');
            if (part1Section) {
                part1Section.classList.add('active');
            }
            // Render the specific question
            const questions = state.data?.data?.part1?.questions || [];
            if (questions[currentMapping.questionIndex]) {
                state.currentQuestionIndex = currentMapping.questionIndex;
                renderPart1Question(questions[currentMapping.questionIndex], currentMapping.questionIndex, questions.length);
            }
        } else if (currentMapping.part === 'part2') {
            const part2Section = document.getElementById('part2-section');
            if (part2Section) {
                part2Section.classList.add('active');
            }
        } else if (currentMapping.part === 'part3') {
            const part3Section = document.getElementById('part3-section');
            if (part3Section) {
                part3Section.classList.add('active');
            }
        } else if (currentMapping.part === 'part4') {
            const part4Section = document.getElementById('part4-section');
            if (part4Section) {
                part4Section.classList.add('active');
            }
            // Render the specific question for part4
            const questions = state.data?.data?.part4?.questions || [];
            if (questions[currentMapping.questionIndex]) {
                renderPart4Question(questions[currentMapping.questionIndex], currentMapping.questionIndex);
            }
        }

        updateQuestionStep();
        if (refs.backButton) {
            refs.backButton.disabled = state.currentStep === 1;
        }
        if (refs.nextButton) {
            refs.nextButton.textContent = state.currentStep === state.totalSteps ? 'Nộp bài' : 'Next';
        }
        if (refs.checkButton) {
            const canCheck = Boolean(currentMapping?.part && checkHandlers[currentMapping.part]);
            refs.checkButton.disabled = !canCheck;
            refs.checkButton.style.opacity = canCheck ? '1' : '0.55';
        }
    }

    function attachNavigation() {
        if (refs.backButton) {
            refs.backButton.addEventListener('click', () => {
                if (state.completed) {
                    return;
                }
                showStep(state.currentStep - 1);
            });
        }

        if (refs.nextButton) {
            refs.nextButton.addEventListener('click', () => {
                if (state.completed) {
                    return;
                }
                if (state.currentStep === state.totalSteps) {
                    if (!state.isSubmitting && !state.completed) {
                        const modal = new bootstrap.Modal(refs.submitModal);
                        modal.show();
                    }
                } else {
                    showStep(state.currentStep + 1);
                }
            });
        }

        if (refs.checkButton) {
            refs.checkButton.addEventListener('click', () => {
                if (state.completed) {
                    return;
                }
                const currentMapping = state.questionMapping[state.currentStep - 1];
                const handlerKey = currentMapping?.part || '';
                if (handlerKey && checkHandlers[handlerKey]) {
                    checkHandlers[handlerKey]();
                }
            });
        }

        const confirmSubmitBtn = document.getElementById('confirmSubmitBtn');
        if (confirmSubmitBtn) {
            confirmSubmitBtn.addEventListener('click', () => {
                if (state.isSubmitting || state.completed) {
                    return;
                }
                state.isSubmitting = true;
                const instance = bootstrap.Modal.getInstance(refs.submitModal);
                if (instance) {
                    instance.hide();
                }
                completePractice();
            });
        }

        // Result navigation buttons
        if (refs.navButtons && refs.navButtons.length) {
            refs.navButtons.forEach(btn => {
                btn.addEventListener('click', () => {
                    const targetId = btn.dataset.reviewTarget;
                    showComparisonSection(targetId);
                    refs.navButtons.forEach(b => b.classList.remove('btn-active'));
                    btn.classList.add('btn-active');
                });
            });
        }
    }

    function showComparisonSection(targetId) {
        if (!targetId || !refs.comparisonSections) return;
        refs.comparisonSections.forEach(section => {
            section.style.display = section.id === targetId ? 'block' : 'none';
        });
    }

    // Bài test: lượt nghe lưu lại theo từng câu để tải lại trang không được nghe thêm.
    function playCountStorageKey() {
        let userId = 'guest';
        try {
            userId = String((typeof getCurrentUser === 'function' ? getCurrentUser() : null)?.id || 'guest');
        } catch (_) { /* ignore */ }
        return `aptis_test_plays_${testId}_${TEST_SECTION}_${userId}`;
    }

    function restoreTestPlayCounts() {
        if (!TEST_MODE) return;
        try {
            const saved = JSON.parse(localStorage.getItem(playCountStorageKey()) || '{}');
            Object.keys(saved || {}).forEach((key) => {
                const count = Number(saved[key]?.count);
                const maxPlays = Number(saved[key]?.maxPlays) || 2;
                if (Number.isFinite(count) && count > 0) {
                    audioPlayCounts[key] = { count, maxPlays };
                }
            });
        } catch (_) { /* ignore */ }
    }

    function persistTestPlayCounts() {
        if (!TEST_MODE) return;
        try {
            localStorage.setItem(playCountStorageKey(), JSON.stringify(audioPlayCounts));
        } catch (_) { /* ignore */ }
    }

    // Audio player setup with play count limit.
    // countKey: khoá đếm lượt nghe (mặc định = audioId). Part 1 dùng chung 1 thẻ <audio>
    // cho 13 câu nên đếm theo từng câu (part1-q<index>) — Back/Next không reset lượt nghe.
    function setupAudioPlayer(audioId, playButtonId, playIconId, playCountLabelId, maxPlays = 2, countKey = audioId) {
        const audio = document.getElementById(audioId);
        const playBtn = document.getElementById(playButtonId);
        const playIcon = document.getElementById(playIconId);
        const playCountLabel = document.getElementById(playCountLabelId);

        if (!audio || !playBtn || !playIcon) return;

        // Stop audio first
        audio.pause();
        audio.currentTime = 0;
        playIcon.classList.remove('bi-pause-fill');
        playIcon.classList.add('bi-play-fill');

        if (!audioPlayCounts[countKey]) {
            audioPlayCounts[countKey] = { count: 0, maxPlays };
        }

        const updatePlayCount = () => {
            const remaining = Math.max(0, audioPlayCounts[countKey].maxPlays - audioPlayCounts[countKey].count);
            if (playCountLabel) {
                playCountLabel.textContent = `${remaining} of ${audioPlayCounts[countKey].maxPlays} plays remaining`;
            }
            if (remaining <= 0) {
                playBtn.disabled = true;
                playBtn.style.opacity = '0.5';
            } else {
                playBtn.disabled = false;
                playBtn.style.opacity = '1';
            }
        };

        updatePlayCount();

        // Remove existing click listener if exists
        if (playBtn._clickHandler) {
            playBtn.removeEventListener('click', playBtn._clickHandler);
        }

        // Create new click handler
        playBtn._clickHandler = () => {
            if (audioPlayCounts[countKey].count >= audioPlayCounts[countKey].maxPlays) {
                return;
            }

            if (audio.paused) {
                audioPlayCounts[countKey].count += 1;
                persistTestPlayCounts();
                updatePlayCount();
                audio.play().then(() => {
                    playIcon.classList.remove('bi-play-fill');
                    playIcon.classList.add('bi-pause-fill');
                }).catch(err => console.error('Audio play error:', err));
            } else {
                audio.pause();
                playIcon.classList.remove('bi-pause-fill');
                playIcon.classList.add('bi-play-fill');
            }
        };

        playBtn.addEventListener('click', playBtn._clickHandler);

        // Remove existing ended listener and add new one
        if (audio._endedHandler) {
            audio.removeEventListener('ended', audio._endedHandler);
        }
        audio._endedHandler = () => {
            playIcon.classList.remove('bi-pause-fill');
            playIcon.classList.add('bi-play-fill');
        };
        audio.addEventListener('ended', audio._endedHandler);

        // Audio range control
        const audioRange = document.getElementById(audioId.replace('Player', 'Range'));
        if (audioRange) {
            audioRange.addEventListener('input', (e) => {
                audio.volume = parseFloat(e.target.value);
            });
            audioRange.value = 1;
        }
    }

    function renderIntro(intro = {}) {
        const section = document.getElementById('intro-section');
        const titleEl = document.getElementById('intro-title');
        const contentEl = document.getElementById('intro-content');
        if (!section || !titleEl || !contentEl) return;

        const title = String(intro.title || 'Trang mở đầu').trim();
        const content = String(intro.content || '').trim();

        titleEl.textContent = title || 'Trang mở đầu';
        contentEl.innerHTML = content
            ? allowFormatting(escapeHtml(content)).replace(/\n/g, '<br>')
            : '<span class="text-muted">Chưa có nội dung.</span>';
    }

    // Part 1: Questions 1-13
    function renderPart1(part1 = {}) {
        const questions = part1.questions || [];
        if (questions.length === 0) return;

        const container = document.getElementById('part1-questions-container');
        const heading = document.getElementById('part1-heading');
        if (heading) {
            heading.textContent = `Question 1 of 4 (${questions.length} questions)`;
        }

        // Initialize user answers array
        state.userAnswers.part1 = new Array(questions.length).fill(null);
        state.currentQuestionIndex = 0;

        // Không render ngay - sẽ render khi showStep được gọi
        // Chỉ cần đảm bảo container sẵn sàng

        // Setup audio player
        setupAudioPlayer('part1-audioPlayer', 'part1-playButton', 'part1-playIcon', 'part1-playCountLabel');

        // Setup transcript toggle
        const showTranscriptBtn = document.getElementById('part1-showTranscriptButton');
        const transcriptBox = document.getElementById('part1-transcriptBox');
        if (showTranscriptBtn && transcriptBox) {
            showTranscriptBtn.addEventListener('click', () => {
                const isHidden = transcriptBox.style.display === 'none';
                transcriptBox.style.display = isHidden ? 'block' : 'none';
                showTranscriptBtn.textContent = isHidden ? 'Hide paragraph' : 'Show paragraph';
            });
        }

        const feedback = document.getElementById('part1-feedback');
        checkHandlers.part1 = () => {
            const correct = state.userAnswers.part1.filter((ans, idx) => 
                ans === questions[idx]?.correctAnswer
            ).length;
            feedback.textContent = `Bạn trả lời đúng ${correct}/${questions.length} câu.`;
            feedback.classList.remove('d-none');
        };
    }

    function renderPart1Question(question, index, total) {
        if (!question) return;

        // Stop audio from previous question
        const currentAudio = document.getElementById('part1-audioPlayer');
        if (currentAudio) {
            currentAudio.pause();
            currentAudio.currentTime = 0;
            const playIcon = document.getElementById('part1-playIcon');
            if (playIcon) {
                playIcon.classList.remove('bi-pause-fill');
                playIcon.classList.add('bi-play-fill');
            }
        }

        const container = document.getElementById('part1-questions-container');
        const questionNum = index + 1;
        const questions = state.data?.data?.part1?.questions || [];
        
        // Xáo trộn đáp án cho Question 1
        const shuffledOptions = question.options ? shuffleArray([...question.options]) : [];
        
        // Create question HTML
        const questionHTML = `
            <h5 class="mb-3">Question ${questionNum} of ${total}</h5>
            <p class="mb-4"><strong id="part1-questionText">${(question.question || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</strong></p>
            <div class="form-check mb-2">
                <input class="form-check-input" type="radio" name="part1-answer" id="part1-option0" value="${(shuffledOptions[0] || '').replace(/"/g, '&quot;')}">
                <label class="form-check-label" for="part1-option0">${(shuffledOptions[0] || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</label>
            </div>
            <div class="form-check mb-2">
                <input class="form-check-input" type="radio" name="part1-answer" id="part1-option1" value="${(shuffledOptions[1] || '').replace(/"/g, '&quot;')}">
                <label class="form-check-label" for="part1-option1">${(shuffledOptions[1] || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</label>
            </div>
            <div class="form-check mb-2">
                <input class="form-check-input" type="radio" name="part1-answer" id="part1-option2" value="${(shuffledOptions[2] || '').replace(/"/g, '&quot;')}">
                <label class="form-check-label" for="part1-option2">${(shuffledOptions[2] || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</label>
            </div>
        `;
        
        // Bỏ navigation buttons - mỗi câu hỏi là 1 trang riêng, dùng nút Next ở footer
        container.innerHTML = questionHTML;

        // Set audio source and setup player
        const audio = document.getElementById('part1-audioPlayer');
        const audioBar = document.querySelector('#part1-section .top-bar');
        
        // Key Listening không dùng audio, chỉ học key + làm lại câu hỏi.
        if (audioBar) {
            if (!TEST_MODE && isKeyListeningSet()) {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            } else if (question.audioUrl && question.audioUrl.trim()) {
                setAudioBarVisible(audioBar, true);
                if (audio) {
                    // Stop and reset audio first
                    audio.pause();
                    audio.currentTime = 0;
                    // Use audioUrl as-is (should be GitHub raw URL from admin)
                    const normalizedUrl = normalizeAudioUrl(question.audioUrl);
                    audio.src = normalizedUrl;
                    // Setup audio player again for new question (đếm lượt nghe riêng từng câu)
                    setupAudioPlayer('part1-audioPlayer', 'part1-playButton', 'part1-playIcon', 'part1-playCountLabel', 2, `part1-q${index}`);
                }
            } else {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            }
        }

        // Set transcript
        const transcriptContent = document.getElementById('part1-transcriptContent');
        if (transcriptContent) {
            // Preserve line breaks from admin textarea
            const formattedTranscript = (question.transcript || '').replace(/\n/g, '<br>');
            transcriptContent.innerHTML = TEST_MODE ? '' : formattedTranscript;
        }

        // Restore saved answer
        const savedAnswer = state.userAnswers.part1[index];
        if (savedAnswer) {
            const radio = container.querySelector(`input[value="${savedAnswer}"]`);
            if (radio) radio.checked = true;
        }

        // Store answer on change
        container.querySelectorAll('input[name="part1-answer"]').forEach(radio => {
            radio.addEventListener('change', () => {
                state.userAnswers.part1[index] = radio.value;
            });
        });

        // Lượt nghe Part 1 được đếm theo từng câu (khoá part1-q<index> trong setupAudioPlayer):
        // trước đây đoạn này đặt lại về 0 mỗi lần dựng lại câu → bấm Back/Next là nghe lại
        // được vô hạn. Câu mới vẫn bắt đầu với 2 lượt vì có khoá riêng.
    }

    function updatePart1NavButtons() {
        const questions = state.data?.data?.part1?.questions || [];
        const prevBtn = document.getElementById('part1-prevBtn');
        const nextBtn = document.getElementById('part1-nextBtn');
        if (prevBtn) prevBtn.disabled = state.currentQuestionIndex === 0;
        if (nextBtn) nextBtn.disabled = state.currentQuestionIndex === questions.length - 1;
    }

    // Part 2: Question 14
    function renderPart2(part2 = {}) {
        if (!part2.topic) return;

        const topicEl = document.getElementById('part2-topic');
        if (topicEl) {
            topicEl.textContent = part2.topic;
        }

        const container = document.getElementById('part2-matching-container');
        container.innerHTML = '';

        const options = part2.options || [];
        const correctAnswers = part2.correctAnswers || [];
        
        // Xáo trộn đáp án cho Question 2 (mỗi dropdown sẽ có thứ tự khác nhau)
        const shuffledOptionsForDropdowns = [];

        // Create 4 person selects
        for (let i = 0; i < 4; i++) {
            // Xáo trộn options cho mỗi dropdown
            const shuffledOptions = shuffleArray([...options]);
            shuffledOptionsForDropdowns.push(shuffledOptions);
            
            const row = document.createElement('div');
            row.className = 'd-flex align-items-center mb-3 gap-3';
            row.innerHTML = `
                <label for="part2-person${i + 1}" class="form-label mb-0" style="width: 80px;">Person ${i + 1}</label>
                <select id="part2-person${i + 1}" class="form-select part2-select" style="border: 1px solid #cccc99;">
                    <option value="">-- Select an answer --</option>
                    ${shuffledOptions.map(opt => `<option value="${opt}">${opt}</option>`).join('')}
                </select>
            `;
            container.appendChild(row);

            // Restore saved answer
            const select = row.querySelector('select');
            if (state.userAnswers.part2[i]) {
                select.value = state.userAnswers.part2[i];
            }

            // Store answer on change
            select.addEventListener('change', () => {
                state.userAnswers.part2[i] = select.value;
            });
        }

        // Set audio
        const audio = document.getElementById('part2-audioPlayer');
        const audioBar = document.querySelector('#part2-section .top-bar');
        
        // Key Listening không dùng audio, chỉ học key + làm lại câu hỏi.
        if (audioBar) {
            if (!TEST_MODE && isKeyListeningSet()) {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            } else if (part2.audioUrl && part2.audioUrl.trim()) {
                setAudioBarVisible(audioBar, true);
                if (audio) {
                    audio.src = normalizeAudioUrl(part2.audioUrl);
                    setupAudioPlayer('part2-audioPlayer', 'part2-playButton', 'part2-playIcon', 'part2-playCountLabel');
                }
            } else {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            }
        }

        // Set transcript
        const transcriptContent = document.getElementById('part2-transcriptContent');
        if (transcriptContent) {
            // Preserve line breaks from admin textarea
            const formattedTranscript = (part2.transcript || '').replace(/\n/g, '<br>');
            transcriptContent.innerHTML = TEST_MODE ? '' : formattedTranscript;
        }

        const showTranscriptBtn = document.getElementById('part2-showTranscriptButton');
        const transcriptBox = document.getElementById('part2-transcriptBox');
        if (showTranscriptBtn && transcriptBox) {
            showTranscriptBtn.addEventListener('click', () => {
                const isHidden = transcriptBox.style.display === 'none';
                transcriptBox.style.display = isHidden ? 'block' : 'none';
                showTranscriptBtn.textContent = isHidden ? 'Hide Paragraph' : 'Show Paragraph';
            });
        }

        const feedback = document.getElementById('part2-feedback');
        checkHandlers.part2 = () => {
            const correct = state.userAnswers.part2.filter((ans, idx) => 
                ans === correctAnswers[idx]
            ).length;
            feedback.textContent = `Bạn trả lời đúng ${correct}/4 câu.`;
            feedback.classList.remove('d-none');
        };
    }

    // Part 3: Question 15
    function renderPart3(part3 = {}) {
        if (!part3.topic) return;

        const topicEl = document.getElementById('part3-topic');
        if (topicEl) {
            topicEl.textContent = part3.topic;
        }

        const container = document.getElementById('part3-opinions-container');
        container.innerHTML = '';

        const questions = part3.questions || [];
        const correctAnswers = part3.correctAnswers || [];
        
        // Giữ nguyên thứ tự câu hỏi (không xáo trộn)
        const shuffledQuestions = [...questions];
        // Mapping giữ nguyên thứ tự gốc
        const questionMapping = shuffledQuestions.map((_, idx) => ({
            originalIndex: idx,
            shuffledIndex: idx
        }));
        state.part3QuestionMapping = questionMapping;

        shuffledQuestions.forEach((question, index) => {
            const row = document.createElement('div');
            row.className = 'd-flex align-items-center mb-3 gap-3';
            row.innerHTML = `
                <label for="part3-opinion${index + 1}" class="form-label mb-0" style="min-width: 200px;">${question}</label>
                <select id="part3-opinion${index + 1}" class="form-select part3-select" style="border: 1px solid #cccc99; max-width: 250px;">
                    <option value="">-- Select an answer --</option>
                    <option value="Man">Man</option>
                    <option value="Woman">Woman</option>
                    <option value="Both">Both</option>
                </select>
            `;
            container.appendChild(row);

            const select = row.querySelector('select');
            if (state.userAnswers.part3[index]) {
                select.value = state.userAnswers.part3[index];
            }

            select.addEventListener('change', () => {
                state.userAnswers.part3[index] = select.value;
            });
        });

        // Set audio
        const audio = document.getElementById('part3-audioPlayer');
        const audioBar = document.querySelector('#part3-section .top-bar');
        
        // Key Listening không dùng audio, chỉ học key + làm lại câu hỏi.
        if (audioBar) {
            if (!TEST_MODE && isKeyListeningSet()) {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            } else if (part3.audioUrl && part3.audioUrl.trim()) {
                setAudioBarVisible(audioBar, true);
                if (audio) {
                    audio.src = normalizeAudioUrl(part3.audioUrl);
                    setupAudioPlayer('part3-audioPlayer', 'part3-playButton', 'part3-playIcon', 'part3-playCountLabel');
                }
            } else {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            }
        }

        // Set transcript
        const transcriptContent = document.getElementById('part3-transcriptContent');
        if (transcriptContent) {
            // Preserve line breaks from admin textarea
            const formattedTranscript = (part3.transcript || '').replace(/\n/g, '<br>');
            transcriptContent.innerHTML = TEST_MODE ? '' : formattedTranscript;
        }

        const showTranscriptBtn = document.getElementById('part3-showTranscriptButton');
        const transcriptBox = document.getElementById('part3-transcriptBox');
        if (showTranscriptBtn && transcriptBox) {
            showTranscriptBtn.addEventListener('click', () => {
                const isHidden = transcriptBox.style.display === 'none';
                transcriptBox.style.display = isHidden ? 'block' : 'none';
                showTranscriptBtn.textContent = isHidden ? 'Hide Paragraph' : 'Show Paragraph';
            });
        }

        const feedback = document.getElementById('part3-feedback');
        checkHandlers.part3 = () => {
            // Sử dụng mapping để đánh giá đúng với thứ tự gốc
            const correct = state.userAnswers.part3.filter((ans, shuffledIdx) => {
                if (!state.part3QuestionMapping) return false;
                const mapping = state.part3QuestionMapping.find(m => m.shuffledIndex === shuffledIdx);
                if (!mapping) return false;
                return ans === correctAnswers[mapping.originalIndex];
            }).length;
            feedback.textContent = `Bạn trả lời đúng ${correct}/${shuffledQuestions.length} câu.`;
            feedback.classList.remove('d-none');
        };
    }

    // Part 4: Questions 16-17
    function renderPart4(part4 = {}) {
        const questions = part4.questions || [];
        if (questions.length === 0) return;

        // Initialize user answers array
        state.userAnswers.part4 = new Array(questions.length).fill(null).map(() => ({}));

        // Setup check handler
        const feedback = document.getElementById('part4-feedback');
        if (feedback) {
            checkHandlers.part4 = () => {
                let totalCorrect = 0;
                let totalQuestions = 0;
                questions.forEach((q, qIndex) => {
                    q.questions?.forEach((subQ, subIndex) => {
                        totalQuestions++;
                        const userAnswerText = state.userAnswers.part4[qIndex]?.[subIndex];
                        
                        // Xử lý tương thích với data cũ (A/B/C) và data mới (text)
                        let correctAnswerText = subQ.correctAnswer || '';
                        
                        // Nếu correctAnswer là A/B/C (data cũ), convert sang text
                        if (['A', 'B', 'C'].includes(correctAnswerText)) {
                            const optionIndex = correctAnswerText.charCodeAt(0) - 65; // A=0, B=1, C=2
                            const options = subQ.options || [];
                            if (options[optionIndex]) {
                                correctAnswerText = options[optionIndex];
                            }
                        }
                        
                        // Nếu userAnswer là A/B/C (data cũ), convert sang text
                        let userAnswerFinal = userAnswerText;
                        if (userAnswerText && ['A', 'B', 'C'].includes(userAnswerText)) {
                            const optionIndex = userAnswerText.charCodeAt(0) - 65;
                            const options = subQ.options || [];
                            if (options[optionIndex]) {
                                userAnswerFinal = options[optionIndex];
                            }
                        }
                        
                        // So sánh text với text
                        if (userAnswerFinal === correctAnswerText) {
                            totalCorrect++;
                        }
                    });
                });
                feedback.textContent = `Bạn trả lời đúng ${totalCorrect}/${totalQuestions} câu.`;
                feedback.classList.remove('d-none');
            };
        }

        // Không render ngay - sẽ render khi showStep được gọi
    }

    function renderPart4Question(question, qIndex) {
        if (!question) return;

        const container = document.getElementById('part4-questions-container');
        container.innerHTML = '';

        const questionNum = 16 + qIndex;
        const questionDiv = document.createElement('div');
        questionDiv.className = 'question-container mb-4';
        
        // Audio player bar
        const audioId = `part4-audio${questionNum}`;
        const playButtonId = `part4-playButton${questionNum}`;
        const playIconId = `part4-playIcon${questionNum}`;
        const playCountLabelId = `part4-playCountLabel${questionNum}`;
        
        questionDiv.innerHTML = `
            <h5 class="mb-3"><strong>Question ${questionNum}</strong></h5>
            <h6 class="mb-3"><strong id="part4-topic${questionNum}">${question.topic || ''}</strong></h6>
            
            <div class="top-bar d-flex justify-content-between align-items-center mb-3">
                <div class="d-flex align-items-center gap-3">
                    <button id="${playButtonId}" class="btn btn-link text-white p-0">
                        <i id="${playIconId}" class="bi bi-play-fill fs-4"></i>
                    </button>
                    <button class="btn btn-link text-white p-0">
                        <i class="bi bi-volume-up-fill fs-5"></i>
                    </button>
                    <input type="range" class="form-range" id="part4-audioRange${questionNum}" style="width: 200px;">
                </div>
                <div>
                    <small id="${playCountLabelId}">2 of 2 plays remaining</small>
                </div>
                <audio id="${audioId}" preload="none"></audio>
            </div>
            
            <div class="part4-subquestions${questionNum}"></div>
            
            <div class="mt-3">
                <button id="part4-showTranscript${questionNum}" class="btn btn-primary">Show Paragraph</button>
            </div>
            
            <div id="part4-transcriptBox${questionNum}" class="card mt-3" style="display: none;">
                <div class="card-body">
                    <p><strong>Paragraph:</strong></p>
                    <p id="part4-transcriptContent${questionNum}"></p>
                </div>
            </div>
        `;
        
        container.appendChild(questionDiv);

        // Render sub-questions
        const subQuestionsContainer = questionDiv.querySelector(`.part4-subquestions${questionNum}`);
        question.questions?.forEach((subQ, subIndex) => {
            // Xáo trộn đáp án cho Question 4
            const shuffledOptions = subQ.options ? shuffleArray([...subQ.options]) : [];
            
            const subQDiv = document.createElement('div');
            subQDiv.className = 'mb-4';
            subQDiv.innerHTML = `
                <label class="form-label mb-2 fw-bold">${subQ.id || `${questionNum}.${subIndex + 1}`} ${subQ.question || ''}</label>
                <div class="form-check">
                    <input class="form-check-input part4-radio" type="radio" name="part4-q${questionNum}-sub${subIndex}" id="part4-q${questionNum}-sub${subIndex}-A" value="${shuffledOptions[0] || ''}">
                    <label class="form-check-label" for="part4-q${questionNum}-sub${subIndex}-A">${shuffledOptions[0] || ''}</label>
                </div>
                <div class="form-check">
                    <input class="form-check-input part4-radio" type="radio" name="part4-q${questionNum}-sub${subIndex}" id="part4-q${questionNum}-sub${subIndex}-B" value="${shuffledOptions[1] || ''}">
                    <label class="form-check-label" for="part4-q${questionNum}-sub${subIndex}-B">${shuffledOptions[1] || ''}</label>
                </div>
                <div class="form-check">
                    <input class="form-check-input part4-radio" type="radio" name="part4-q${questionNum}-sub${subIndex}" id="part4-q${questionNum}-sub${subIndex}-C" value="${shuffledOptions[2] || ''}">
                    <label class="form-check-label" for="part4-q${questionNum}-sub${subIndex}-C">${shuffledOptions[2] || ''}</label>
                </div>
            `;
            subQuestionsContainer.appendChild(subQDiv);

            // Store answer (lưu text của option thay vì A/B/C)
            subQDiv.querySelectorAll('input[type="radio"]').forEach(radio => {
                radio.addEventListener('change', () => {
                    if (!state.userAnswers.part4[qIndex]) {
                        state.userAnswers.part4[qIndex] = {};
                    }
                    state.userAnswers.part4[qIndex][subIndex] = radio.value; // Lưu text của option
                });
            });

            // Restore saved answer (tương thích với data cũ A/B/C và data mới text)
            if (state.userAnswers.part4[qIndex] && state.userAnswers.part4[qIndex][subIndex]) {
                const savedValue = state.userAnswers.part4[qIndex][subIndex];
                // Nếu là A/B/C (data cũ), convert sang text của option
                if (['A', 'B', 'C'].includes(savedValue)) {
                    const optionIndex = savedValue.charCodeAt(0) - 65; // A=0, B=1, C=2
                    const originalOptions = subQ.options || [];
                    if (originalOptions[optionIndex]) {
                        const textValue = originalOptions[optionIndex];
                        const radio = subQDiv.querySelector(`input[value="${textValue}"]`);
                        if (radio) {
                            radio.checked = true;
                            // Cập nhật lại state với text
                            state.userAnswers.part4[qIndex][subIndex] = textValue;
                        }
                    }
                } else {
                    // Data mới: tìm theo text
                    const radio = subQDiv.querySelector(`input[value="${savedValue}"]`);
                    if (radio) radio.checked = true;
                }
            }
        });

        // Set audio
        const audio = document.getElementById(audioId);
        const audioBar = questionDiv.querySelector('.top-bar');
        
        // Key Listening không dùng audio, chỉ học key + làm lại câu hỏi.
        if (audioBar) {
            if (!TEST_MODE && isKeyListeningSet()) {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            } else if (question.audioUrl && question.audioUrl.trim()) {
                setAudioBarVisible(audioBar, true);
                if (audio) {
                    audio.src = normalizeAudioUrl(question.audioUrl);
                    // Setup audio player
                    setupAudioPlayer(audioId, playButtonId, playIconId, playCountLabelId);
                }
            } else {
                setAudioBarVisible(audioBar, false);
                clearAudioSource(audio);
            }
        }

        // Set transcript
        const transcriptContent = document.getElementById(`part4-transcriptContent${questionNum}`);
        if (transcriptContent) {
            // Preserve line breaks from admin textarea
            const formattedTranscript = (question.transcript || '').replace(/\n/g, '<br>');
            transcriptContent.innerHTML = TEST_MODE ? '' : formattedTranscript;
        }

        // Setup transcript toggle
        const showTranscriptBtn = document.getElementById(`part4-showTranscript${questionNum}`);
        const transcriptBox = document.getElementById(`part4-transcriptBox${questionNum}`);
        if (showTranscriptBtn && transcriptBox) {
            showTranscriptBtn.addEventListener('click', () => {
                const isHidden = transcriptBox.style.display === 'none';
                transcriptBox.style.display = isHidden ? 'block' : 'none';
                showTranscriptBtn.textContent = isHidden ? 'Hide Paragraph' : 'Show Paragraph';
            });
        }
    }

    // Evaluation functions
    function evaluatePart1(part1 = {}) {
        const questions = part1.questions || [];
        let score = 0;
        const rows = questions.map((question, index) => {
            const userAnswer = state.userAnswers.part1[index] || '(không chọn)';
            const isCorrect = userAnswer === question.correctAnswer;
            if (isCorrect) {
                score += 2; // Each question worth 2 points
            }
            return {
                question: index + 1,
                user: userAnswer,
                correct: question.correctAnswer || '',
                isCorrect
            };
        });
        return { score, total: questions.length * 2, rows };
    }

    function evaluatePart2(part2 = {}) {
        const correctAnswers = part2.correctAnswers || [];
        let score = 0;
        const rows = correctAnswers.map((correct, index) => {
            const userAnswer = state.userAnswers.part2[index] || '(không chọn)';
            const isCorrect = userAnswer === correct;
            if (isCorrect) {
                score += 2; // Each question worth 2 points
            }
            return {
                person: `Person ${index + 1}`,
                user: userAnswer,
                correct: correct || '',
                isCorrect
            };
        });
        return { score, total: correctAnswers.length * 2, rows };
    }

    function evaluatePart3(part3 = {}) {
        const questions = part3.questions || [];
        const correctAnswers = part3.correctAnswers || [];
        let score = 0;
        const rows = [];
        
        // Sử dụng mapping để đánh giá đúng với thứ tự gốc
        if (state.part3QuestionMapping) {
            state.part3QuestionMapping.forEach((mapping, shuffledIdx) => {
                const userAnswer = state.userAnswers.part3[shuffledIdx] || '(không chọn)';
                const isCorrect = userAnswer === correctAnswers[mapping.originalIndex];
                if (isCorrect) {
                    score += 2; // Each question worth 2 points
                }
                rows.push({
                    question: questions[mapping.originalIndex],
                    user: userAnswer,
                    correct: correctAnswers[mapping.originalIndex] || '',
                    isCorrect
                });
            });
        } else {
            // Fallback nếu không có mapping
            questions.forEach((question, index) => {
                const userAnswer = state.userAnswers.part3[index] || '(không chọn)';
                const isCorrect = userAnswer === correctAnswers[index];
                if (isCorrect) {
                    score += 2; // Each question worth 2 points
                }
                rows.push({
                    question: question,
                    user: userAnswer,
                    correct: correctAnswers[index] || '',
                    isCorrect
                });
            });
        }
        
        return { score, total: questions.length * 2, rows };
    }

    function evaluatePart4(part4 = {}) {
        const questions = part4.questions || [];
        let score = 0;
        const rows = [];
        questions.forEach((question, qIndex) => {
            question.questions?.forEach((subQ, subIndex) => {
                const userAnswerText = state.userAnswers.part4[qIndex]?.[subIndex] || '(không chọn)';
                
                // Xử lý tương thích với data cũ (A/B/C) và data mới (text)
                let correctAnswerText = subQ.correctAnswer || '';
                
                // Nếu correctAnswer là A/B/C (data cũ), convert sang text
                if (['A', 'B', 'C'].includes(correctAnswerText)) {
                    const optionIndex = correctAnswerText.charCodeAt(0) - 65; // A=0, B=1, C=2
                    const options = subQ.options || [];
                    if (options[optionIndex]) {
                        correctAnswerText = options[optionIndex];
                    }
                }
                
                // Nếu userAnswer là A/B/C (data cũ), convert sang text
                let userAnswerFinal = userAnswerText;
                if (['A', 'B', 'C'].includes(userAnswerText)) {
                    const optionIndex = userAnswerText.charCodeAt(0) - 65;
                    const options = subQ.options || [];
                    if (options[optionIndex]) {
                        userAnswerFinal = options[optionIndex];
                    }
                }
                
                // So sánh text với text
                const isCorrect = userAnswerFinal === correctAnswerText;
                if (isCorrect) {
                    score += 2; // Each question worth 2 points
                }
                rows.push({
                    question: subQ.id || `${16 + qIndex}.${subIndex + 1}`,
                    user: userAnswerFinal,
                    correct: correctAnswerText || '',
                    isCorrect
                });
            });
        });
        return { score, total: rows.length * 2, rows };
    }

    // Render comparison results
    function renderPart1Comparison(result) {
        const body = document.getElementById('comparisonBody_question1');
        const totalEl = document.getElementById('totalScore_question1');
        if (!body || !totalEl) return;
        body.innerHTML = '';
        result.rows.forEach(row => {
            const tr = document.createElement('tr');
            const qTd = document.createElement('td');
            qTd.textContent = row.question;
            const userTd = document.createElement('td');
            userTd.innerHTML = `<span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span>`;
            const correctTd = document.createElement('td');
            correctTd.innerHTML = `<span class="correct">${row.correct}</span>`;
            tr.appendChild(qTd);
            tr.appendChild(userTd);
            tr.appendChild(correctTd);
            body.appendChild(tr);
        });
        totalEl.innerHTML = `<strong>Your score: ${result.score} / ${result.total}</strong>`;
    }

    function renderPart2Comparison(result) {
        const body = document.getElementById('comparisonBody_question14');
        const totalEl = document.getElementById('totalScore_question14');
        if (!body || !totalEl) return;
        body.innerHTML = '';
        result.rows.forEach(row => {
            const tr = document.createElement('tr');
            const personTd = document.createElement('td');
            personTd.textContent = row.person;
            const userTd = document.createElement('td');
            userTd.innerHTML = `<span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span>`;
            const correctTd = document.createElement('td');
            correctTd.innerHTML = `<span class="correct">${row.correct}</span>`;
            tr.appendChild(personTd);
            tr.appendChild(userTd);
            tr.appendChild(correctTd);
            body.appendChild(tr);
        });
        totalEl.innerHTML = `<strong>Your score: ${result.score} / ${result.total}</strong>`;
    }

    function renderPart3Comparison(result) {
        const body = document.getElementById('comparisonBody_question15');
        const totalEl = document.getElementById('totalScore_question15');
        if (!body || !totalEl) return;
        body.innerHTML = '';
        result.rows.forEach(row => {
            const tr = document.createElement('tr');
            const qTd = document.createElement('td');
            qTd.textContent = row.question;
            const userTd = document.createElement('td');
            userTd.innerHTML = `<span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span>`;
            const correctTd = document.createElement('td');
            correctTd.innerHTML = `<span class="correct">${row.correct}</span>`;
            tr.appendChild(qTd);
            tr.appendChild(userTd);
            tr.appendChild(correctTd);
            body.appendChild(tr);
        });
        totalEl.innerHTML = `<strong>Your score: ${result.score} / ${result.total}</strong>`;
    }

    function renderPart4Comparison(result) {
        const body = document.getElementById('comparisonBody_question16');
        const totalEl = document.getElementById('totalScore_question16');
        if (!body || !totalEl) return;
        body.innerHTML = '';
        result.rows.forEach(row => {
            const tr = document.createElement('tr');
            const qTd = document.createElement('td');
            qTd.textContent = row.question;
            const userTd = document.createElement('td');
            userTd.innerHTML = `<span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span>`;
            const correctTd = document.createElement('td');
            correctTd.innerHTML = `<span class="correct">${row.correct}</span>`;
            tr.appendChild(qTd);
            tr.appendChild(userTd);
            tr.appendChild(correctTd);
            body.appendChild(tr);
        });
        totalEl.innerHTML = `<strong>Your score: ${result.score} / ${result.total}</strong>`;
    }

    // Chuẩn hoá dữ liệu chấm điểm từng câu để admin xem chi tiết bài Key.
    function normalizeKeyRow(r, i) {
        return {
            q: String(r.q ?? r.question ?? r.person ?? r.label ?? r.prompt ?? `Câu ${i + 1}`),
            user: String(r.user ?? ''),
            correct: String(r.correct ?? ''),
            ok: !!r.isCorrect
        };
    }

    function buildKeyReview(parts) {
        return parts.map(([label, result]) => {
            let rows = [];
            if (Array.isArray(result?.rows)) {
                rows = result.rows.map((r, i) => normalizeKeyRow(r, i));
            } else if (Array.isArray(result?.breakdown)) {
                result.breakdown.forEach((sec) => {
                    (sec.rows || []).forEach((r, i) => {
                        rows.push(normalizeKeyRow({ ...r, q: `${sec.label || ''} #${i + 1}` }, i));
                    });
                });
            }
            return { label, score: result?.score || 0, total: result?.total || 0, rows };
        }).filter((p) => p.rows.length || p.total);
    }

    function completePractice() {
        const data = state.data?.data || {};
        const part1Result = evaluatePart1(data.part1);
        const part2Result = evaluatePart2(data.part2);
        const part3Result = evaluatePart3(data.part3);
        const part4Result = evaluatePart4(data.part4);

        if (TEST_MODE) {
            finishAptisTest({
                totalScore: part1Result.score + part2Result.score + part3Result.score + part4Result.score,
                totalPossible: part1Result.total + part2Result.total + part3Result.total + part4Result.total,
                partScores: {
                    part1: { score: part1Result.score, total: part1Result.total },
                    part2: { score: part2Result.score, total: part2Result.total },
                    part3: { score: part3Result.score, total: part3Result.total },
                    part4: { score: part4Result.score, total: part4Result.total }
                },
                keyReview: buildKeyReview([
                    ['Part 1', part1Result],
                    ['Part 2', part2Result],
                    ['Part 3', part3Result],
                    ['Part 4', part4Result]
                ])
            });
            return;
        }

        renderPart1Comparison(part1Result);
        renderPart2Comparison(part2Result);
        renderPart3Comparison(part3Result);
        renderPart4Comparison(part4Result);

        const totalScore = part1Result.score + part2Result.score + part3Result.score + part4Result.score;
        const totalPossible = part1Result.total + part2Result.total + part3Result.total + part4Result.total;
        const durationSeconds = Math.max(
            0,
            (state.data?.duration_minutes || 35) * 60 - (state.timeLeft || 0)
        );

        if (refs.totalScore) {
            refs.totalScore.textContent = `Total Score: ${totalScore} / ${totalPossible}`;
        }
        if (refs.scoreClassification) {
            // Bỏ hiển thị "Your band" ở kết quả Key theo yêu cầu.
            refs.scoreClassification.textContent = '';
            refs.scoreClassification.style.display = 'none';
        }

        refs.content.style.display = 'none';
        refs.resultContainer.style.display = 'block';
        if (refs.backButton) {
            refs.backButton.style.display = 'none';
        }
        if (refs.checkButton) {
            refs.checkButton.style.display = 'none';
        }
        if (refs.nextButton) {
            refs.nextButton.textContent = 'The end';
            refs.nextButton.onclick = () => {
                window.location.href = returnPage;
            };
        }
        state.completed = true;

        if (typeof submitPracticeResult === 'function') {
            const submissionMetadata = { source: 'listening_bode_set' };
            // Lưu đáp án từng câu cho MỌI bài (không chỉ Key) → học viên xem lại được
            // trong Lịch sử bài học (modal "Chi tiết bài làm" đọc metadata.key_review).
            submissionMetadata.key_review = buildKeyReview([
                ['Part 1', part1Result],
                ['Part 2', part2Result],
                ['Part 3', part3Result],
                ['Part 4', part4Result]
            ]);
            // Bộ đề Key Listening (mở từ Lớp học): gắn cờ + lớp/band để kết quả
            // hiện nhãn riêng trong Lịch sử học viên và tổng hợp được ở trang admin Lớp học.
            if (isKeyListeningSet()) {
                const currentUser = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
                submissionMetadata.submission_kind = 'key_listening';
                submissionMetadata.set_kind = 'key_listening';
                if (fromSource) submissionMetadata.from = fromSource;
                if (currentUser?.band) submissionMetadata.band = currentUser.band;
                if (currentUser?.assignedClassId) {
                    submissionMetadata.class_id = String(currentUser.assignedClassId);
                }
                // Ngữ cảnh buổi (khi Key mở tuần tự từ 1 buổi): ưu tiên tham số URL.
                if (Number.isFinite(keySessionNumber) && keySessionNumber > 0) {
                    submissionMetadata.session_number = keySessionNumber;
                    submissionMetadata.session = keySessionNumber;
                }
                if (keyClassId) submissionMetadata.class_id = keyClassId;
                if (keyBand === 'B1' || keyBand === 'B2') submissionMetadata.band = keyBand;
            }
            submitPracticeResult({
                practiceType: 'listening',
                mode: 'set',
                setId: state.data?.id || setId,
                setTitle: state.setTitle,
                totalScore,
                maxScore: totalPossible,
                durationSeconds,
                partScores: {
                    part1: { score: part1Result.score, total: part1Result.total },
                    part2: { score: part2Result.score, total: part2Result.total },
                    part3: { score: part3Result.score, total: part3Result.total },
                    part4: { score: part4Result.score, total: part4Result.total }
                },
                metadata: submissionMetadata
            });
        }

        showComparisonSection('comparisonResult_question1');
        if (refs.navButtons && refs.navButtons.length) {
            refs.navButtons.forEach((btn, index) => {
                btn.classList.toggle('btn-active', index === 0);
            });
        }
    }

    function cachePracticeSet(set) {
        if (!cacheKey || !set) {
            return;
        }
        try {
            sessionStorage.setItem(cacheKey, JSON.stringify(set));
        } catch (error) {
            console.warn('Không thể lưu cache bộ đề nghe:', error);
        }
    }

    function getCachedPracticeSet() {
        if (!cacheKey) {
            return null;
        }
        try {
            const cached = sessionStorage.getItem(cacheKey);
            if (!cached) {
                return null;
            }
            const parsed = JSON.parse(cached);
            if (!parsed || !parsed.data) {
                sessionStorage.removeItem(cacheKey);
                return null;
            }
            return parsed;
        } catch (error) {
            console.warn('Không thể đọc cache bộ đề nghe:', error);
            sessionStorage.removeItem(cacheKey);
            return null;
        }
    }

    function buildQuestionMapping(set) {
        const mapping = [];

        const intro = set.data?.intro || {};
        const introContent = String(intro.content || '').trim();
        const introTitle = String(intro.title || '').trim();
        // Bài test: bỏ trang giới thiệu (trang học key), vào thẳng câu hỏi.
        if (!TEST_MODE && (introContent || introTitle)) {
            mapping.push({ part: 'intro', questionIndex: 0 });
        }
        
        // Part 1: Questions 1-13 (mỗi câu là 1 step)
        const part1Questions = set.data?.part1?.questions || [];
        part1Questions.forEach((_, index) => {
            mapping.push({ part: 'part1', questionIndex: index });
        });
        
        // Part 2: Question 14 (1 step)
        if (set.data?.part2?.topic) {
            mapping.push({ part: 'part2', questionIndex: 0 });
        }
        
        // Part 3: Question 15 (1 step)
        if (set.data?.part3?.topic) {
            mapping.push({ part: 'part3', questionIndex: 0 });
        }
        
        // Part 4: Questions 16-17 (mỗi câu là 1 step)
        const part4Questions = set.data?.part4?.questions || [];
        part4Questions.forEach((_, index) => {
            mapping.push({ part: 'part4', questionIndex: index });
        });
        
        return mapping;
    }

    function renderPractice(set) {
        hasRendered = true;
        if (refs.loading) {
            refs.loading.style.display = 'none';
        }
        refs.content.style.display = 'block';
        state.setTitle = set.title || '';
        document.title = `${set.title || 'Bộ đề Listening'} - Mini Hippo`;
        if (refs.resultTitle) {
            refs.resultTitle.textContent = state.setTitle ? `Test and Answer Review · ${state.setTitle}` : 'Test and Answer Review';
        }

        // Build question mapping and calculate total steps
        state.questionMapping = buildQuestionMapping(set);
        state.totalSteps = state.questionMapping.length;

        if (!TEST_MODE) {
            renderIntro(set.data?.intro);
        }
        renderPart1(set.data?.part1);
        renderPart2(set.data?.part2);
        renderPart3(set.data?.part3);
        renderPart4(set.data?.part4);

        if (!TEST_MODE) {
            startCountdown(set.duration_minutes);
        }
        attachNavigation();
        showStep(1);
        if (TEST_MODE) {
            startAptisTestTimer();
        }
    }

    // ===== Bài test Aptis (chỉ chạy khi URL có ?test=) =====
    function aptisTestSectionLabel() {
        return (aptisTest && aptisTest.SECTION_LABELS && aptisTest.SECTION_LABELS[TEST_SECTION]) || 'Listening';
    }

    function applyAptisTestUi() {
        // Ẩn mọi gợi ý: Check result + Show paragraph (transcript) — kể cả nút Part 4 dựng động.
        if (!document.getElementById('aptisTestHideHints')) {
            const style = document.createElement('style');
            style.id = 'aptisTestHideHints';
            style.textContent = '#checkResultButton, [id$="-showTranscriptButton"], [id^="part4-showTranscript"],'
                + ' [id*="-transcriptBox"], .practice-feedback { display: none !important; }';
            document.head.appendChild(style);
        }
        if (refs.checkButton) refs.checkButton.style.display = 'none';
    }

    function startAptisTestTimer() {
        if (testCtx.timer || !aptisTest) return;
        testCtx.timer = aptisTest.startTimer({
            testId,
            section: TEST_SECTION,
            minutes: Number(testCtx.section?.minutes) || state.data?.duration_minutes || 35,
            el: refs.countdown,
            onExpire: handleAptisTestExpired
        });
    }

    function handleAptisTestExpired() {
        if (state.completed || state.isSubmitting) return;
        testCtx.autoSubmitted = true;
        stopAllAudio();
        const instance = refs.submitModal && window.bootstrap ? bootstrap.Modal.getInstance(refs.submitModal) : null;
        if (instance) instance.hide();
        // Hết giờ → nộp tự động bằng đúng đường nộp bình thường (nút "Submit" trong modal).
        const confirmButton = document.getElementById('confirmSubmitBtn');
        if (confirmButton) {
            confirmButton.click();
        } else {
            state.isSubmitting = true;
            completePractice();
        }
    }

    function ensureAptisTestPanel() {
        let panel = document.getElementById('aptisTestResultPanel');
        if (!panel) {
            panel = document.createElement('div');
            panel.id = 'aptisTestResultPanel';
            panel.className = 'container my-5';
            const main = document.querySelector('main');
            if (main && main.parentNode) {
                main.parentNode.insertBefore(panel, main.nextSibling);
            } else {
                document.body.appendChild(panel);
            }
        }
        panel.style.display = 'block';
        return panel;
    }

    function renderAptisTestStatus(status, info = {}) {
        const panel = ensureAptisTestPanel();
        const label = aptisTestSectionLabel();
        const hub = escapeHtml(returnPage);
        const expiredNote = testCtx.autoSubmitted
            ? '<div class="alert alert-warning fw-semibold mb-3"><i class="bi bi-alarm me-2"></i>Hết giờ — bài được nộp tự động.</div>'
            : '';
        let body = '';
        if (status === 'sending') {
            body = `
                <div class="spinner-border text-primary mb-3" role="status"></div>
                <h4 class="mb-0">Đang nộp phần ${escapeHtml(label)}...</h4>`;
        } else if (status === 'done') {
            body = `
                <i class="bi bi-check-circle-fill text-success" style="font-size: 3rem;"></i>
                <h4 class="mt-3 mb-2">Đã nộp phần ${escapeHtml(label)}.</h4>
                <p class="text-muted mb-4">Kết quả sẽ được giáo viên thông báo.</p>
                <a class="btn btn-primary" id="aptisTestBackToHub" href="${hub}">Về danh sách phần thi</a>`;
        } else {
            body = `
                <i class="bi bi-exclamation-triangle-fill text-danger" style="font-size: 3rem;"></i>
                <h4 class="mt-3 mb-2">Nộp bài chưa thành công</h4>
                <p class="text-danger mb-1">${escapeHtml(info.message || 'Không kết nối được máy chủ.')}</p>
                <p class="text-muted mb-4">Bài làm vẫn được giữ trên trang này. Hãy kiểm tra mạng rồi bấm "Nộp lại".</p>
                <button type="button" class="btn btn-danger" id="aptisTestRetryBtn">Nộp lại</button>`;
        }
        panel.innerHTML = `
            ${expiredNote}
            <div class="card shadow-sm border-0">
                <div class="card-body text-center py-5">${body}</div>
            </div>`;
        const retry = panel.querySelector('#aptisTestRetryBtn');
        if (retry) {
            retry.addEventListener('click', () => sendAptisTestSubmission());
        }
        // Nút cuối "The end" chỉ hiện khi đã nộp xong (đưa về trang hub của bài test).
        if (refs.nextButton) {
            refs.nextButton.style.display = status === 'done' ? '' : 'none';
        }
    }

    async function postAptisTestPayload() {
        if (typeof window.ensureAuthToken === 'function') {
            try { await window.ensureAuthToken(); } catch (_) { /* ignore */ }
        }
        return fetch('/api/practice_results/submit', {
            method: 'POST',
            headers: aptisTest.authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(testCtx.payload)
        });
    }

    async function sendAptisTestSubmission() {
        if (!testCtx.payload || testCtx.sending) return;
        testCtx.sending = true;
        renderAptisTestStatus('sending');
        try {
            let response = await postAptisTestPayload();
            if (response.status === 401 && typeof window.showReLoginModal === 'function') {
                const relogged = await window.showReLoginModal('Phiên đăng nhập đã hết hạn. Đăng nhập lại để nộp bài — bài làm vẫn được giữ nguyên.');
                if (relogged) response = await postAptisTestPayload();
            }
            const data = await response.json().catch(() => ({}));
            // 409 = phần này đã được nộp trước đó (vd. nộp ở tab khác) → coi như đã nộp.
            if (response.ok || response.status === 409) {
                aptisTest.markSubmitted(testId, TEST_SECTION);
                try { localStorage.removeItem(playCountStorageKey()); } catch (_) { /* ignore */ }
                renderAptisTestStatus('done');
                return;
            }
            renderAptisTestStatus('error', { message: data.error || `Lỗi ${response.status}` });
        } catch (error) {
            console.error('Aptis test submit error:', error);
            renderAptisTestStatus('error', { message: 'Không kết nối được máy chủ.' });
        } finally {
            testCtx.sending = false;
        }
    }

    // Đóng hộp xác nhận nộp kể cả khi nó còn đang mở dở (Bootstrap bỏ qua hide() lúc đang chuyển cảnh).
    function forceHideSubmitModal() {
        if (!refs.submitModal || !window.bootstrap) return;
        const instance = bootstrap.Modal.getInstance(refs.submitModal);
        if (!instance) return;
        instance.hide();
        if (refs.submitModal.classList.contains('show')) {
            refs.submitModal.addEventListener('shown.bs.modal', () => instance.hide(), { once: true });
        }
    }

    function finishAptisTest({ totalScore, totalPossible, partScores, keyReview }) {
        state.completed = true;
        forceHideSubmitModal();
        if (testCtx.timer) testCtx.timer.stop();
        stopAllAudio();
        const totalSeconds = (Number(testCtx.section?.minutes) || state.data?.duration_minutes || 35) * 60;
        const remaining = testCtx.timer ? testCtx.timer.remaining() : 0;
        const durationSeconds = Math.max(0, totalSeconds - remaining);

        // Bài test: không hiện đáp án / bảng so sánh / điểm cho học viên.
        refs.content.style.display = 'none';
        refs.resultContainer.style.display = 'none';
        if (refs.backButton) refs.backButton.style.display = 'none';
        if (refs.checkButton) refs.checkButton.style.display = 'none';
        if (refs.nextButton) {
            refs.nextButton.textContent = 'The end';
            refs.nextButton.onclick = () => {
                window.location.href = returnPage;
            };
        }

        const unlock = testCtx.unlock;
        const metadata = {
            source: 'listening_bode_set',
            key_review: keyReview,
            practice_set_id: state.data?.id || setId,
            practice_set_title: state.setTitle,
            // submitMeta đặt sau cùng → submission_kind luôn là 'aptis_test'.
            ...aptisTest.submitMeta(unlock, TEST_SECTION)
        };
        testCtx.payload = {
            practiceType: 'listening',
            mode: 'test',
            setId: testId,
            setTitle: `${unlock?.test?.title || 'Bài test'} — ${aptisTestSectionLabel()}`,
            totalScore,
            maxScore: totalPossible,
            durationSeconds,
            partScores,
            metadata
        };
        // Giữ bài đã làm tới khi server nhận → tải lại trang không mất bài / không nộp bài trắng.
        aptisTest.savePending(testId, TEST_SECTION, testCtx.payload);
        sendAptisTestSubmission();
    }

    function showAptisTestAlreadySubmitted() {
        if (refs.loading) {
            refs.loading.style.display = 'block';
            refs.loading.innerHTML = `
                <div class="card shadow-sm border-0">
                    <div class="card-body text-center py-5">
                        <i class="bi bi-check-circle-fill text-success" style="font-size: 3rem;"></i>
                        <h4 class="mt-3 mb-2">Bạn đã nộp phần này</h4>
                        <p class="text-muted mb-4">Kết quả sẽ được giáo viên thông báo.</p>
                        <a class="btn btn-primary" href="${escapeHtml(returnPage)}">Về danh sách phần thi</a>
                    </div>
                </div>`;
        }
        // .footer có display:flex !important trong lesson-ui.css → phải ẩn bằng !important.
        const footer = document.querySelector('.footer');
        if (footer) footer.style.setProperty('display', 'none', 'important');
        if (refs.countdown) refs.countdown.textContent = '--:--';
    }

    // Kiểm tra mở khoá + đúng bộ đề của bài test. Trả về false nếu không được làm bài.
    function prepareAptisTestMode() {
        if (!aptisTest) {
            if (refs.loading) {
                refs.loading.innerHTML = '<div class="alert alert-danger">Không tải được thành phần bài test. Vui lòng tải lại trang.</div>';
            }
            return false;
        }
        const unlock = aptisTest.requireUnlock(testId);
        if (!unlock) return false; // đã chuyển về hub để nhập mật khẩu
        const section = aptisTest.sectionConfig(unlock, TEST_SECTION);
        if (!section || section.enabled === false || String(section.set_id || '') !== String(setId)) {
            window.location.replace(returnPage);
            return false;
        }
        testCtx.unlock = unlock;
        testCtx.section = section;
        aptisTest.showBanner(unlock, aptisTestSectionLabel());
        if (aptisTest.isSubmittedLocally(testId, TEST_SECTION)) {
            showAptisTestAlreadySubmitted();
            return false;
        }
        // Lần trước làm xong nhưng gửi chưa được → về hub để gửi lại bài đó.
        if (aptisTest.redirectIfPending && aptisTest.redirectIfPending(testId, TEST_SECTION)) return false;
        applyAptisTestUi();
        restoreTestPlayCounts();
        if (refs.countdown && Number(section.minutes) > 0) {
            refs.countdown.textContent = aptisTest.formatClock(Number(section.minutes) * 60);
        }
        const homeLink = document.getElementById('listening-set-home-link');
        if (homeLink) {
            homeLink.addEventListener('click', (event) => {
                if (state.completed) return;
                if (!window.confirm('Rời phần thi? Đồng hồ vẫn tiếp tục chạy, bài chưa nộp sẽ không được lưu.')) {
                    event.preventDefault();
                }
            });
        }
        return true;
    }

    async function loadPracticeSet(options = {}) {
        try {
            // Bài học thử (?demo=1): lấy đề qua API demo công khai, không cần
            // đăng nhập và chỉ đọc được các bộ đề nằm trong allowlist.
            const mhDemo = window.MiniHippoDemo;
            const response = mhDemo && mhDemo.active
                ? await fetch(mhDemo.setUrl(setId))
                : await fetch(`/api/practice_sets/get?id=${setId}`, {
                    headers: getAuthorizedHeaders()
                });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || 'Không tìm thấy bộ đề');
            }
            state.data = result.set;
            cachePracticeSet(result.set);
            if (!options.skipRenderIfLoaded || !hasRendered) {
                renderPractice(result.set);
            }
        } catch (error) {
            console.error(error);
            if (refs.loading) {
                refs.loading.innerHTML = `<div class="alert alert-danger">${error.message}</div>`;
            }
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const homeLink = document.getElementById('listening-set-home-link');
        if (homeLink) {
            homeLink.setAttribute('href', returnPage);
        }
        if (typeof requireAuth === 'function') {
            const ok = await requireAuth();
            if (!ok) {
                return;
            }
        }
        if (TEST_MODE && !prepareAptisTestMode()) {
            return;
        }
        if (!TEST_MODE && window.AptisTest?.activeTestForSet) {
            const activeTestId = window.AptisTest.activeTestForSet('listening', setId);
            if (activeTestId) {
                window.location.replace(`listening_bode_set.html?set=${encodeURIComponent(setId)}&test=${encodeURIComponent(activeTestId)}`);
                return;
            }
        }
        const cachedSet = getCachedPracticeSet();
        if (cachedSet) {
            state.data = cachedSet;
            renderPractice(cachedSet);
        }
        loadPracticeSet({ skipRenderIfLoaded: Boolean(cachedSet) });
    });
})();
