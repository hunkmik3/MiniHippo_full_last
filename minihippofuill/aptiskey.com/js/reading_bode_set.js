(function () {
    const query = new URLSearchParams(window.location.search);
    const setId = query.get('set');
    const fromSource = (query.get('from') || '').toLowerCase();
    // Bài test Aptis (TEST CUỐI KHÓA / TEST KHÓA ÔN — docs/APTIS_TEST_SPEC.md §4): chỉ bật
    // khi URL có ?test=<testId>. Không có tham số này thì trang chạy y như cũ.
    const aptisTest = window.AptisTest || null;
    const TEST_MODE = Boolean(String(query.get('test') || '').trim());
    const testId = TEST_MODE ? String(query.get('test') || '').trim() : '';
    const TEST_SECTION = 'reading';
    const testCtx = { unlock: null, section: null, timer: null, payload: null, autoSubmitted: false };
    const returnPage = TEST_MODE && aptisTest
        ? aptisTest.hubUrl(testId)
        : (fromSource === 'lop_hoc' ? 'lop_hoc.html' : 'reading_bode.html');
    // Ngữ cảnh buổi khi Key mở từ 1 buổi (tuần tự sau BTVN) — để tổng hợp kết quả theo buổi.
    const keySessionNumber = parseInt(query.get('session'), 10);
    const keyClassId = (query.get('classId') || '').trim();
    const keyBand = (query.get('band') || '').trim().toUpperCase();

    const sections = [
        { id: 'intro-section', label: 'Intro', key: 'intro' },
        { id: 'part1-section', label: 'Reading Question 1', key: 'part1' },
        { id: 'part2-section', label: 'Reading Question 2 & 3', key: 'part2' },
        { id: 'part4-section', label: 'Reading Question 4', key: 'part4' },
        { id: 'part5-section', label: 'Reading Question 5', key: 'part5' }
    ];
    const CACHE_PREFIX = 'practice_set_cache_reading_';
    const cacheKey = setId ? `${CACHE_PREFIX}${setId}` : null;

    const refs = {
        loading: document.getElementById('loadingState'),
        content: document.getElementById('practiceContent'),
        navigator: document.getElementById('navigator'),
        countdown: document.getElementById('countdownTimer'),
        questionStep: document.getElementById('question_step'),
        backButton: document.getElementById('backButton'),
        nextButton: document.getElementById('nextButton'),
        checkButton: document.getElementById('checkResultButton'),
        submitModal: document.getElementById('submitModal'),
        submitConfirmButton: document.getElementById('confirmSubmitBtn'),
        part5Toggle: document.getElementById('togglePart5ContentBtn'),
        part5TipsBtn: document.getElementById('showPart5TipsBtn'),
        part5Content: document.getElementById('part5-paragraph-container'),
        part5TipsModal: document.getElementById('part5TipsModal'),
        tipsKeyword: document.getElementById('part5-keyword'),
        tipsMemo: document.getElementById('part5-meo'),
        resultContainer: document.getElementById('result_navigation'),
        comparisonSections: document.querySelectorAll('[id^="comparisonResult_question"]'),
        totalScore: document.getElementById('totalScore'),
        scoreClassification: document.getElementById('scoreClassification'),
        resultTitle: document.getElementById('resultTitle'),
        navButtons: document.querySelectorAll('[data-review-target]')
    };

    const checkHandlers = {};
    let part5ControlsBound = false;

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

    const state = {
        data: null,
        currentStep: 1,
        totalSteps: 1,
        activeSections: [],
        timeLeft: 35 * 60,
        timerInterval: null,
        setTitle: '',
        completed: false,
        isSubmitting: false,
        part2OrderData: {
            question2: [],
            question3: []
        },
        // Part 2 chỉ được dựng 1 lần: render lại sẽ shuffle mới và xoá thứ tự
        // học viên đã sắp.
        part2Rendered: false,
        part4ShuffledQuestions: []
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

    function getSubmitModal() {
        if (!refs.submitModal || !window.bootstrap) {
            return null;
        }
        return bootstrap.Modal.getInstance(refs.submitModal) || new bootstrap.Modal(refs.submitModal);
    }

    function formatTime(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
        const currentSection = state.activeSections[state.currentStep - 1];
        const label = currentSection?.label || 'Reading Practice Set';
        const suffix = state.setTitle ? ` · ${state.setTitle}` : '';
        refs.questionStep.textContent = `${label} (${state.currentStep}/${state.totalSteps})${suffix}`;
    }

    function showStep(step) {
        state.currentStep = Math.min(Math.max(step, 1), state.totalSteps);
        const currentSection = state.activeSections[state.currentStep - 1];
        if (!currentSection) return;

        sections.forEach((sectionConfig) => {
            const section = document.getElementById(sectionConfig.id);
            if (!section) {
                return;
            }
            section.classList.toggle('active', sectionConfig.id === currentSection.id);
        });

        updateQuestionStep();
        refs.backButton.disabled = state.currentStep === 1;
        refs.nextButton.textContent = state.currentStep === state.totalSteps ? 'Nộp bài' : 'Next';
        
        // Part 2 (sắp xếp câu) chỉ dựng MỘT lần. Trước đây render lại mỗi lần hiện
        // section -> renderOrderingQuestion shuffle mới và dựng lại toàn bộ card,
        // nên học viên sắp xong, sang part khác rồi bấm Back là mất sạch thứ tự đã
        // sắp (và bài chấm theo DOM nên cũng mất điểm). Các part khác chỉ ẩn/hiện
        // bằng class nên vẫn giữ nguyên lựa chọn.
        if (currentSection.key === 'part2' && state.data?.data?.part2 && !state.part2Rendered) {
            renderPart2(state.data.data.part2);
        }
    }

    function attachNavigation() {
        refs.backButton.addEventListener('click', () => {
            if (state.completed) {
                return;
            }
            showStep(state.currentStep - 1);
        });

        refs.nextButton.addEventListener('click', () => {
            if (state.completed) {
                // Khi đã hoàn thành bài và bấm "The end" -> quay về trang nguồn
                window.location.href = returnPage;
                return;
            }

            if (state.currentStep === state.totalSteps) {
                if (!state.isSubmitting && !state.completed) {
                    const modal = getSubmitModal();
                    if (modal) {
                        modal.show();
                    }
                }
            } else {
                showStep(state.currentStep + 1);
            }
        });

        if (refs.checkButton) {
            refs.checkButton.addEventListener('click', () => {
                const current = state.activeSections[state.currentStep - 1];
                if (current && typeof checkHandlers[current.key] === 'function') {
                    checkHandlers[current.key]();
                }
            });
        }

        const confirmSubmitButton = refs.submitConfirmButton || document.getElementById('confirmSubmitBtn');
        confirmSubmitButton.addEventListener('click', () => {
            if (state.isSubmitting || state.completed) {
                return;
            }
            state.isSubmitting = true;
            confirmSubmitButton.disabled = true;
            confirmSubmitButton.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Đang xử lý...';

            const instance = getSubmitModal();
            if (instance) {
                instance.hide();
            }

            try {
                completePractice();
            } catch (error) {
                state.isSubmitting = false;
                confirmSubmitButton.disabled = false;
                confirmSubmitButton.textContent = 'Kết thúc';
                throw error;
            }
        });

        if (refs.navButtons && refs.navButtons.length) {
            refs.navButtons.forEach(button => {
                button.addEventListener('click', () => {
                    const target = button.dataset.reviewTarget;
                    if (!target) return;
                    showComparisonSection(target);
                    refs.navButtons.forEach(btn => btn.classList.remove('btn-active'));
                    button.classList.add('btn-active');
                });
            });
        }
    }

    function renderPart1(part1 = {}) {
        document.getElementById('part1-intro').textContent = part1.intro || 'Choose the word that fits in the gap. The first one is done for you.';
        const container = document.getElementById('part1-questions');
        container.innerHTML = '';
        (part1.questions || []).forEach((q, idx) => {
            // Xáo trộn thứ tự các đáp án
            const shuffledOptions = q.options ? shuffleArray([...q.options]) : [];
            const row = document.createElement('div');
            row.className = 'border rounded-3 p-3 mb-3 bg-white shadow-sm';
            row.innerHTML = `
                <div class="d-flex flex-column flex-md-row gap-3 align-items-md-center">
                    <div class="flex-grow-1">
                        <span>${q.start || ''}</span>
                        <select class="form-select d-inline-block w-auto mx-2 part1-select" data-answer="${q.answer || ''}">
                            <option value="">-- Chọn --</option>
                            ${shuffledOptions.map(opt => `<option value="${opt}">${opt}</option>`).join('')}
                        </select>
                        <span>${q.end || ''}</span>
                    </div>
                </div>
            `;
            container.appendChild(row);
        });
        const feedback = document.getElementById('part1-feedback');
        checkHandlers.part1 = () => {
            const selects = container.querySelectorAll('.part1-select');
            let correct = 0;
            selects.forEach(select => {
                if (select.value && select.value === select.dataset.answer) {
                    correct += 1;
                }
            });
            feedback.textContent = `Kết quả: ${correct}/${selects.length} câu đúng.`;
            feedback.classList.remove('d-none');
        };
    }

    // Fisher-Yates shuffle function
    function shuffleArray(array) {
        const shuffled = [...array];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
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

    function normalizePart2Question(part2 = {}, key) {
        if (!part2) {
            return null;
        }

        const data = part2[key];
        if (data && Array.isArray(data.sentences)) {
            return {
                topic: data.topic || '',
                sentences: [...data.sentences]
            };
        }

        if (key === 'question2') {
            const fallbackSentences = Array.isArray(part2.sentences) ? part2.sentences : [];
            if (fallbackSentences.length) {
                return {
                    topic: part2.topic || '',
                    sentences: [...fallbackSentences]
                };
            }
        }

        return null;
    }

    function getOrderingCards(container) {
        return Array.from(container?.querySelectorAll('.reading-order-card[data-correct-index]') || []);
    }

    function syncOrderingButtons(container) {
        const cards = getOrderingCards(container);
        cards.forEach((card, index) => {
            card.dataset.orderIndex = String(index);
            const up = card.querySelector('[data-order-action="up"]');
            const down = card.querySelector('[data-order-action="down"]');
            if (up) up.disabled = index === 0;
            if (down) down.disabled = index === cards.length - 1;
        });
    }

    function moveOrderingCard(containerId, index, delta) {
        const container = document.getElementById(containerId);
        if (!container) return;
        const cards = getOrderingCards(container);
        const from = Number(index);
        const to = from + Number(delta);
        if (!Number.isInteger(from) || !Number.isInteger(to) || to < 0 || to >= cards.length) return;

        const moving = cards[from];
        const target = cards[to];
        if (!moving || !target) return;
        if (delta < 0) {
            container.insertBefore(moving, target);
        } else {
            container.insertBefore(target, moving);
        }
        syncOrderingButtons(container);
    }
    window.moveReadingSetOrderingCard = moveOrderingCard;

    function renderOrderingQuestion(containerId, topicId, questionData) {
        const container = document.getElementById(containerId);
        const topicEl = document.getElementById(topicId);
        const wrapper = container ? container.closest('.card') : null;

        if (!container) {
            return false;
        }

        container.innerHTML = '';

        if (!questionData || !Array.isArray(questionData.sentences) || !questionData.sentences.length) {
            if (topicEl) {
                topicEl.textContent = '';
            }
            if (wrapper) {
                wrapper.style.display = '';
            }
            container.innerHTML = '<div class="alert alert-warning mb-0">Chưa có dữ liệu cho câu hỏi này.</div>';
            return false;
        }

        if (wrapper) {
            wrapper.style.display = '';
        }
        if (topicEl) {
            topicEl.innerHTML = questionData.topic ? `<strong>Topic: ${questionData.topic}</strong>` : '';
        }

        const sentences = questionData.sentences.map(sentence => (typeof sentence === 'string' ? sentence.trim() : sentence));
        const sentencesWithIndex = sentences.map((sentence, index) => ({ text: sentence, originalIndex: index }));
        const firstSentence = sentencesWithIndex[0];
        const restSentences = sentencesWithIndex.slice(1);
        const shuffledRest = shuffleArray(restSentences);
        const shuffledSentences = [firstSentence, ...shuffledRest];

        shuffledSentences.forEach((item, displayIndex) => {
            const sentence = typeof item === 'string' ? item : item.text;
            const safeSentence = escapeHtml(sentence);
            const originalIndex = typeof item === 'string' ? sentences.indexOf(item) : item.originalIndex;
            const card = document.createElement('div');
            card.dataset.correctIndex = originalIndex;

            if (displayIndex === 0) {
                card.className = 'card mb-2';
                card.style.backgroundColor = '#e3f2fd';
                card.style.border = '2px solid #1976d2';
                card.style.cursor = 'default';
                card.innerHTML = `
                    <div class="card-body d-flex align-items-center">
                        <i class="bi bi-check-circle-fill text-success me-2" style="font-size: 1.2rem;"></i>
                        <span>${safeSentence}</span>
                    </div>
                `;
            } else {
                card.className = 'reading-order-card';
                const movableIndex = displayIndex - 1;
                card.innerHTML = `
                    <div class="reading-order-card-body">
                        <span class="reading-order-text">${safeSentence}</span>
                        <div class="reading-order-actions" aria-label="Đổi vị trí câu">
                            <button type="button" class="btn btn-sm btn-outline-primary reading-order-move-btn"
                                    data-order-action="up"
                                    onclick="moveReadingSetOrderingCard('${containerId}', Number(this.closest('.reading-order-card').dataset.orderIndex), -1)"
                                    ${movableIndex === 0 ? 'disabled' : ''} title="Chuyển lên">
                                <i class="bi bi-arrow-up"></i>
                            </button>
                            <button type="button" class="btn btn-sm btn-outline-primary reading-order-move-btn"
                                    data-order-action="down"
                                    onclick="moveReadingSetOrderingCard('${containerId}', Number(this.closest('.reading-order-card').dataset.orderIndex), 1)"
                                    ${movableIndex === shuffledRest.length - 1 ? 'disabled' : ''} title="Chuyển xuống">
                                <i class="bi bi-arrow-down"></i>
                            </button>
                        </div>
                    </div>
                `;
            }

            container.appendChild(card);
        });

        syncOrderingButtons(container);

        return true;
    }

    function renderPart2(part2 = {}) {
        const question2Data = normalizePart2Question(part2, 'question2');
        const question3Data = normalizePart2Question(part2, 'question3');
        const hasQuestion2 = renderOrderingQuestion('cardsContainerQ2', 'part2-topic', question2Data);
        const hasQuestion3 = renderOrderingQuestion('cardsContainerQ3', 'part3-topic', question3Data);

        state.part2OrderData = {
            question2: hasQuestion2 && question2Data ? [...question2Data.sentences] : [],
            question3: hasQuestion3 && question3Data ? [...question3Data.sentences] : []
        };
        // Đánh dấu đã dựng để showStep không render lại (giữ thứ tự HV đã sắp).
        state.part2Rendered = true;

        const feedback = document.getElementById('part2-feedback');
        checkHandlers.part2 = () => {
            const result = evaluatePart2();
            if (!result.breakdown.length) {
                feedback.textContent = 'Chưa có dữ liệu để kiểm tra.';
            } else {
                const detail = result.breakdown
                    .map(section => `${section.label}: ${section.score}/${section.total}`)
                    .join(' · ');
                feedback.textContent = detail;
            }
            feedback.classList.remove('d-none');
        };
    }

    function renderPart4(part4 = {}) {
        document.getElementById('part4-topic').innerHTML = part4.topic ? `<strong>Topic: ${part4.topic}</strong>` : '';
        document.getElementById('part4-intro').innerHTML = part4.intro || '';
        const paragraphs = document.getElementById('part4-paragraphs');
        paragraphs.innerHTML = '';
        ['A', 'B', 'C', 'D'].forEach(letter => {
            const text = part4.paragraphs?.[letter] || '';
            const box = document.createElement('div');
            box.className = 'mb-3';
            box.innerHTML = `<p><strong>${letter}.</strong> ${text}</p>`;
            paragraphs.appendChild(box);
        });

        const form = document.getElementById('part4-form');
        form.innerHTML = '';
        // Xáo trộn thứ tự các câu hỏi, nhưng giữ nguyên thứ tự A, B, C, D trong dropdown
        const shuffledQuestions = shuffleArray([...(part4.questions || [])]);
        // Lưu thứ tự đã xáo trộn vào state để dùng khi đánh giá
        state.part4ShuffledQuestions = shuffledQuestions;
        shuffledQuestions.forEach((q, idx) => {
            const group = document.createElement('div');
            group.className = 'mb-3 card card-body';
            group.innerHTML = `
                <label class="fw-semibold mb-2">Câu ${idx + 1}: ${q.prompt || ''}</label>
                <select class="form-select part4-select option-select" data-answer="${q.answer || ''}">
                    <option value="">-- Chọn --</option>
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value="C">C</option>
                    <option value="D">D</option>
                </select>
            `;
            form.appendChild(group);
        });

        const feedback = document.getElementById('part4-feedback');
        checkHandlers.part4 = () => {
            const selects = form.querySelectorAll('.part4-select');
            let correct = 0;
            selects.forEach(select => {
                if (select.value && select.value === select.dataset.answer) {
                    correct += 1;
                }
            });
            feedback.textContent = `Bạn trả lời đúng ${correct}/${selects.length} câu.`;
            feedback.classList.remove('d-none');
        };
    }

    function renderPart5(part5 = {}) {
        const topicEl = document.getElementById('part5-topic');
        topicEl.innerHTML = part5.topic ? `<strong>Topic: ${part5.topic}</strong>` : '';
        refs.tipsKeyword.textContent = part5.tips?.keyword || 'Chưa có dữ liệu.';
        refs.tipsMemo.textContent = part5.tips?.meo || 'Chưa có dữ liệu.';

        // Filter out empty, null, undefined values from options và xáo trộn chúng
        const rawOptions = Array.isArray(part5.options) && part5.options.length 
            ? part5.options.filter(opt => opt && opt.trim && opt.trim() !== '' && opt !== null && opt !== undefined)
            : [];
        // Đảm bảo placeholder ở đầu, phần còn lại được xáo trộn
        const shuffledOptions = rawOptions.length > 0 ? shuffleArray(rawOptions) : [];
        const normalizedOptions = shuffledOptions.length > 0 && shuffledOptions[0] !== '-- Chọn --' 
            ? ['-- Chọn --', ...shuffledOptions] 
            : (shuffledOptions.length > 0 ? shuffledOptions : ['-- Chọn --']);
        const container = document.getElementById('part5-paragraphs');
        container.innerHTML = '';
        
        // Ensure container is visible (remove collapsed class if exists)
        if (refs.part5Content) {
            refs.part5Content.classList.remove('collapsed');
        }

        // Reset button text to "Xem nội dung" when rendering
        if (refs.part5Toggle) {
            refs.part5Toggle.textContent = 'Xem nội dung';
        }
        // Bài test: không có "Xem mẹo" / "Xem nội dung" — đoạn văn hiện sẵn để đọc.
        if (TEST_MODE) {
            if (refs.part5Toggle) refs.part5Toggle.style.display = 'none';
            if (refs.part5TipsBtn) refs.part5TipsBtn.style.display = 'none';
            refs.tipsKeyword.textContent = '';
            refs.tipsMemo.textContent = '';
        }

        (part5.paragraphs || []).forEach((paragraph, idx) => {
            const col = document.createElement('div');
            col.className = 'col-12';
            const card = document.createElement('div');
            card.className = 'border rounded-3 p-3 bg-white shadow-sm mb-3';
            
            // Create row with number label and select dropdown
            const selectRow = document.createElement('div');
            selectRow.className = 'd-flex flex-column flex-md-row align-items-md-center gap-3 mb-2';
            
            // Create number label
            const label = document.createElement('label');
            label.className = 'mb-0 fw-semibold';
            label.textContent = `${idx + 1}.`;
            label.style.minWidth = '30px';
            
            // Create select dropdown
            const select = document.createElement('select');
            select.className = 'form-select part5-select option-select';
            select.setAttribute('data-answer', paragraph.answer || '');
            normalizedOptions.forEach(opt => {
                // Skip empty, null, undefined values
                if (!opt || (typeof opt === 'string' && opt.trim() === '')) {
                    return;
                }
                const option = document.createElement('option');
                            const value = opt === '-- Chọn --' ? '' : opt;
                option.value = value;
                option.textContent = opt;
                select.appendChild(option);
            });
            
            selectRow.appendChild(label);
            selectRow.appendChild(select);
            
            // Create paragraph (hidden by default)
            const paragraphEl = document.createElement('p');
            paragraphEl.className = 'mb-0 part5-paragraph-text mt-2';
            paragraphEl.style.display = 'none'; // Hidden by default
            paragraphEl.textContent = paragraph.text || '';

            card.appendChild(selectRow);
            if (TEST_MODE) {
                // Bài test: hiện luôn đoạn văn (bỏ qua chữ giữ chỗ "No paragraph" của bộ Key).
                if (isRealPart5Text(paragraph.text)) {
                    paragraphEl.style.display = 'block';
                    card.appendChild(paragraphEl);
                }
            } else {
                card.appendChild(paragraphEl);
            }
            col.appendChild(card);
            container.appendChild(col);
        });

        const feedback = document.getElementById('part5-feedback');
        checkHandlers.part5 = () => {
            const selects = container.querySelectorAll('.part5-select');
            let correct = 0;
            selects.forEach(select => {
                if (select.value && select.value === select.dataset.answer) {
                    correct += 1;
                }
            });
            feedback.textContent = `Bạn chọn đúng ${correct}/${selects.length} đoạn.`;
            feedback.classList.remove('d-none');
        };

        setupPart5Buttons();
    }

    function setupPart5Buttons() {
        if (part5ControlsBound) return;

        if (refs.part5Toggle) {
            refs.part5Toggle.addEventListener('click', () => {
                // Toggle visibility of all paragraph texts
                const paragraphTexts = document.querySelectorAll('.part5-paragraph-text');
                if (paragraphTexts.length === 0) return;
                
                // Check current state - if first paragraph is visible, hide all; otherwise show all
                const firstParagraph = paragraphTexts[0];
                const computedStyle = window.getComputedStyle(firstParagraph);
                const isCurrentlyVisible = firstParagraph && 
                    (firstParagraph.style.display !== 'none' && 
                     computedStyle.display !== 'none');
                
                // Toggle visibility
                paragraphTexts.forEach(p => {
                    if (isCurrentlyVisible) {
                        // Hide paragraphs
                        p.style.display = 'none';
                    } else {
                        // Show paragraphs
                        p.style.display = 'block';
                    }
                });
                
                // Update button text
                refs.part5Toggle.textContent = isCurrentlyVisible ? 'Xem nội dung' : 'Ẩn nội dung';
            });
        }

        if (refs.part5TipsBtn && refs.part5TipsModal) {
            const modal = new bootstrap.Modal(refs.part5TipsModal);
            refs.part5TipsBtn.addEventListener('click', () => modal.show());
        }

        part5ControlsBound = true;
    }

    function formatAnswer(value) {
        if (!value || !value.trim()) {
            return '(không chọn)';
        }
        return value.trim();
    }

    function evaluatePart1(part1 = {}) {
        const questions = part1.questions || [];
        const selects = document.querySelectorAll('#part1-questions .part1-select');
        let score = 0;
        const rows = questions.map((question, index) => {
            const select = selects[index];
            const rawValue = select ? select.value : '';
            const isCorrect = rawValue && rawValue === question.answer;
            if (isCorrect) {
                score += 2; // Each question worth 2 points
            }
            return {
                start: question.start || '',
                end: question.end || '',
                user: formatAnswer(rawValue),
                correct: question.answer || '',
                isCorrect
            };
        });
        return { score, total: (questions.length || 0) * 2, rows };
    }

    function evaluateOrderingQuestion(label, containerId, correctOrder = []) {
        const container = document.getElementById(containerId);
        if (!container || !correctOrder.length) {
            return { label, score: 0, total: 0, rows: [] };
        }

        const cards = container.querySelectorAll('[data-correct-index]');
        const rows = [];
        let allCorrect = true;

        cards.forEach((card, displayIndex) => {
            const span = card.querySelector('span');
            const userText = span ? span.textContent.trim() : card.textContent.trim();
            const correctSentence = correctOrder[displayIndex] || '';
            const normalizedUserText = userText.trim();
            const normalizedCorrectText = correctSentence.trim();
            const isCorrect = normalizedUserText === normalizedCorrectText;
            if (!isCorrect) {
                allCorrect = false;
            }
            rows.push({
                user: formatAnswer(userText),
                correct: correctSentence,
                isCorrect
            });
        });

        // Nếu đúng hết cả 5 câu thì được 5 điểm, nếu sai 1 câu bất kỳ thì mất điểm toàn bộ topic
        const score = allCorrect ? 5 : 0;

        return { label, score, total: 5, rows };
    }

    function evaluatePart2() {
        const breakdown = [];
        const question2Result = evaluateOrderingQuestion('Question 2', 'cardsContainerQ2', state.part2OrderData.question2);
        if (question2Result.total) {
            breakdown.push(question2Result);
        }
        const question3Result = evaluateOrderingQuestion('Question 3', 'cardsContainerQ3', state.part2OrderData.question3);
        if (question3Result.total) {
            breakdown.push(question3Result);
        }

        const score = breakdown.reduce((sum, section) => sum + section.score, 0);
        const total = breakdown.reduce((sum, section) => sum + section.total, 0); // Should be 10 (5 + 5)

        return {
            score,
            total,
            rows: breakdown.flatMap(section => section.rows),
            breakdown
        };
    }

    function evaluatePart4(part4 = {}) {
        // Sử dụng thứ tự đã xáo trộn từ state thay vì thứ tự gốc
        const questions = state.part4ShuffledQuestions.length > 0 
            ? state.part4ShuffledQuestions 
            : (part4.questions || []);
        const selects = document.querySelectorAll('#part4-form .part4-select');
        
        // Nhóm các câu hỏi theo đáp án đúng (A, B, C, D)
        const questionsByParagraph = { A: [], B: [], C: [], D: [] };
        const rows = questions.map((question, index) => {
            const select = selects[index];
            const rawValue = select ? select.value : '';
            const isCorrect = rawValue && rawValue === question.answer;
            
            // Nhóm câu hỏi theo đáp án đúng
            const correctAnswer = question.answer || '';
            if (correctAnswer && ['A', 'B', 'C', 'D'].includes(correctAnswer)) {
                questionsByParagraph[correctAnswer].push({
                    index,
                    isCorrect
                });
            }
            
            return {
                prompt: question.prompt || '',
                user: formatAnswer(rawValue),
                correct: question.answer || '',
                isCorrect
            };
        });
        
        // Tính điểm cho mỗi đoạn văn
        // Mỗi đoạn (A/B/C/D) có tổng 4 điểm, chia đều cho số câu thuộc đoạn đó
        let score = 0;
        ['A', 'B', 'C', 'D'].forEach(paragraph => {
            const paragraphQuestions = questionsByParagraph[paragraph];
            if (paragraphQuestions.length === 0) return;

            const pointsPerQuestion = 4 / paragraphQuestions.length;
            paragraphQuestions.forEach(q => {
                if (q.isCorrect) {
                    score += pointsPerQuestion;
                }
            });
        });
        
        return { score, total: 16, rows }; // Tổng part 3 là 16 điểm
    }

    function evaluatePart5(part5 = {}) {
        const paragraphs = part5.paragraphs || [];
        const selects = document.querySelectorAll('#part5-paragraphs .part5-select');
        let score = 0;
        const rows = paragraphs.map((paragraph, index) => {
            const select = selects[index];
            const rawValue = select ? select.value : '';
            const correctAnswer = paragraph.answer || '';
            const isCorrect = rawValue && rawValue === correctAnswer;
            if (isCorrect) {
                score += 2; // Each answer worth 2 points
            }
            return {
                label: `Đoạn ${index + 1}`,
                user: formatAnswer(rawValue),
                correct: correctAnswer,
                isCorrect
            };
        });
        return { score, total: (paragraphs.length || 0) * 2, rows };
    }

    function renderPart1Comparison(result) {
        const body = document.getElementById('comparisonBody_question1');
        const totalEl = document.getElementById('totalScore_question1');
        if (!body || !totalEl) return;
        body.innerHTML = '';
        result.rows.forEach(row => {
            const tr = document.createElement('tr');
            const userTd = document.createElement('td');
            userTd.innerHTML = `${row.start} <span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span> ${row.end}`;
            const correctTd = document.createElement('td');
            correctTd.innerHTML = `${row.start} <span class="correct">${row.correct}</span> ${row.end}`;
            tr.appendChild(userTd);
            tr.appendChild(correctTd);
            body.appendChild(tr);
        });
        totalEl.innerHTML = `<strong>Your score: ${result.score} / ${result.total || result.rows.length}</strong>`;
    }

    function renderPart2Comparison(result) {
        const container = document.getElementById('comparisonBody_question2');
        const totalEl = document.getElementById('totalScore_question2');
        if (!container || !totalEl) return;

        container.innerHTML = '';

        if (!result.breakdown || !result.breakdown.length) {
            totalEl.innerHTML = '<strong>Chưa có dữ liệu cho Question 2 &amp; 3.</strong>';
            return;
        }

        const summaryText = result.breakdown
            .map(section => `${section.label}: ${section.score}/${section.total}`)
            .join(' · ');
        totalEl.innerHTML = `<strong>${summaryText} (Tổng: ${result.score}/${result.total})</strong>`;

        result.breakdown.forEach(section => {
            const card = document.createElement('div');
            card.className = 'card shadow-sm border-0';
            card.innerHTML = `
                <div class="card-body">
                    <h5 class="card-title mb-3">${section.label}</h5>
                    <div class="table-responsive">
                        <table class="table table-striped mb-0">
                            <thead>
                                <tr>
                                    <th>Your Order</th>
                                    <th>Correct Order</th>
                                </tr>
                            </thead>
                            <tbody></tbody>
                        </table>
                    </div>
                </div>
            `;

            const tbody = card.querySelector('tbody');
            section.rows.forEach(row => {
                const tr = document.createElement('tr');
                const userTd = document.createElement('td');
                userTd.innerHTML = `<span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span>`;
                const correctTd = document.createElement('td');
                correctTd.innerHTML = `<span class="correct">${row.correct}</span>`;
                tr.appendChild(userTd);
                tr.appendChild(correctTd);
                tbody.appendChild(tr);
            });

            container.appendChild(card);
        });
    }

    function renderPart4Comparison(result) {
        const body = document.getElementById('comparisonBody_question3');
        const totalEl = document.getElementById('totalScore_question3');
        if (!body || !totalEl) return;
        body.innerHTML = '';
        result.rows.forEach((row, index) => {
            const tr = document.createElement('tr');
            const questionTd = document.createElement('td');
            questionTd.textContent = `Câu ${index + 1}: ${row.prompt}`;
            const userTd = document.createElement('td');
            userTd.innerHTML = `<span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span>`;
            const correctTd = document.createElement('td');
            correctTd.innerHTML = `<span class="correct">${row.correct}</span>`;
            tr.appendChild(questionTd);
            tr.appendChild(userTd);
            tr.appendChild(correctTd);
            body.appendChild(tr);
        });
        totalEl.innerHTML = `<strong>Your score: ${result.score} / ${result.total || result.rows.length}</strong>`;
    }

    function renderPart5Comparison(result) {
        const body = document.getElementById('comparisonBody_question4');
        const totalEl = document.getElementById('totalScore_question4');
        if (!body || !totalEl) return;
        body.innerHTML = '';
        result.rows.forEach(row => {
            const tr = document.createElement('tr');
            const labelTd = document.createElement('td');
            labelTd.textContent = row.label;
            const userTd = document.createElement('td');
            userTd.innerHTML = `<span class="${row.isCorrect ? 'correct' : 'incorrect'}">${row.user}</span>`;
            const correctTd = document.createElement('td');
            correctTd.innerHTML = `<span class="correct">${row.correct}</span>`;
            tr.appendChild(labelTd);
            tr.appendChild(userTd);
            tr.appendChild(correctTd);
            body.appendChild(tr);
        });
        totalEl.innerHTML = `<strong>Your score: ${result.score} / ${result.total || result.rows.length}</strong>`;
    }

    // Reading band thresholds (absolute score)
    // A2: >=16, B1: >=26, B2: >=38, C: >=46, below 16: below A2
    function determineGrade(score) {
        if (score >= 46) return 'C';
        if (score >= 38) return 'B2';
        if (score >= 26) return 'B1';
        if (score >= 16) return 'A2';
        return 'Below A2';
    }

    function showComparisonSection(targetId) {
        if (!targetId || !refs.comparisonSections) return;
        refs.comparisonSections.forEach(section => {
            section.style.display = section.id === targetId ? 'block' : 'none';
        });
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
        const part2Result = evaluatePart2();
        const part4Result = evaluatePart4(data.part4);
        const part5Result = evaluatePart5(data.part5);

        if (TEST_MODE) {
            finishAptisTest({
                totalScore: part1Result.score + part2Result.score + part4Result.score + part5Result.score,
                totalPossible: part1Result.total + part2Result.total + part4Result.total + part5Result.total,
                partScores: {
                    part1: { score: part1Result.score, total: part1Result.total },
                    part2: { score: part2Result.score, total: part2Result.total },
                    part4: { score: part4Result.score, total: part4Result.total },
                    part5: { score: part5Result.score, total: part5Result.total }
                },
                keyReview: buildKeyReview([
                    ['Part 1', part1Result],
                    ['Part 2 & 3', part2Result],
                    ['Part 4', part4Result],
                    ['Part 5', part5Result]
                ])
            });
            return;
        }

        renderPart1Comparison(part1Result);
        renderPart2Comparison(part2Result);
        renderPart4Comparison(part4Result);
        renderPart5Comparison(part5Result);

        const totalScore = part1Result.score + part2Result.score + part4Result.score + part5Result.score;
        const totalPossible = part1Result.total + part2Result.total + part4Result.total + part5Result.total;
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
        refs.navigator.style.display = 'block';
        refs.backButton.style.display = 'none';
        if (refs.checkButton) {
            refs.checkButton.style.display = 'none';
        }
        refs.nextButton.textContent = 'The end';
        state.completed = true;

        if (typeof submitPracticeResult === 'function') {
            const submissionMetadata = { source: 'reading_bode_set' };
            // Lưu đáp án từng câu cho MỌI bài (không chỉ Key) → học viên xem lại được
            // trong Lịch sử bài học (modal "Chi tiết bài làm" đọc metadata.key_review).
            submissionMetadata.key_review = buildKeyReview([
                ['Part 1', part1Result],
                ['Part 2 & 3', part2Result],
                ['Part 4', part4Result],
                ['Part 5', part5Result]
            ]);
            // Bộ đề Key Reading (mở từ Lớp học): gắn cờ + lớp/band để kết quả
            // hiện nhãn riêng trong Lịch sử học viên và tổng hợp được ở trang admin Lớp học.
            if (isKeyReadingSet()) {
                const currentUser = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
                submissionMetadata.submission_kind = 'key_reading';
                submissionMetadata.set_kind = 'key_reading';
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
                practiceType: 'reading',
                mode: 'set',
                setId: state.data?.id || setId,
                setTitle: state.setTitle,
                totalScore,
                maxScore: totalPossible,
                durationSeconds,
                partScores: {
                    part1: { score: part1Result.score, total: part1Result.total },
                    part2: { score: part2Result.score, total: part2Result.total },
                    part4: { score: part4Result.score, total: part4Result.total },
                    part5: { score: part5Result.score, total: part5Result.total }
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
            console.warn('Không thể lưu cache bộ đề đọc:', error);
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
            console.warn('Không thể đọc cache bộ đề đọc:', error);
            sessionStorage.removeItem(cacheKey);
            return null;
        }
    }

    function resolveLogicalType(set) {
        const marker = set?.data?.__practice_type;
        if (typeof marker === 'string' && marker.trim()) {
            return marker.trim().toLowerCase();
        }
        return typeof set?.type === 'string' ? set.type.toLowerCase() : '';
    }

    function isKeyReadingSet() {
        const logicalType = resolveLogicalType(state.data);
        const title = String(state.data?.title || state.setTitle || '').trim().toLowerCase();
        return logicalType === 'key_reading' || title.includes('key reading');
    }

    function buildActiveSections(set) {
        const flow = [];
        const byKey = Object.fromEntries(sections.map((item) => [item.key, item]));
        const logicalType = resolveLogicalType(set);
        const introTitle = String(set?.data?.intro?.title || '').trim();
        const introContent = String(set?.data?.intro?.content || '').trim();
        // Bài test: bỏ trang giới thiệu (trang học key), vào thẳng câu hỏi.
        const showIntro = !TEST_MODE && (logicalType === 'key_reading' || Boolean(introTitle || introContent));

        if (showIntro && byKey.intro) {
            flow.push(byKey.intro);
        }
        if (set?.data?.part1 && byKey.part1) {
            flow.push(byKey.part1);
        }
        if (set?.data?.part2 && byKey.part2) {
            flow.push(byKey.part2);
        }
        if (set?.data?.part4 && byKey.part4) {
            flow.push(byKey.part4);
        }
        if (set?.data?.part5 && byKey.part5) {
            flow.push(byKey.part5);
        }

        if (!flow.length && byKey.part1) {
            flow.push(byKey.part1);
        }
        return flow;
    }

    function renderPractice(set) {
        hasRendered = true;
        if (refs.loading) {
            refs.loading.style.display = 'none';
        }
        refs.content.style.display = 'block';
        refs.navigator.style.display = 'block';
        state.setTitle = set.title || '';
        document.title = `${set.title || 'Bộ đề Reading'} - Mini Hippo`;
        if (refs.resultTitle) {
            refs.resultTitle.textContent = state.setTitle ? `Test and Answer Review · ${state.setTitle}` : 'Test and Answer Review';
        }
        state.activeSections = buildActiveSections(set);
        state.totalSteps = state.activeSections.length;

        const safeRender = (label, renderer, payload) => {
            try {
                renderer(payload);
            } catch (error) {
                console.error(`Không thể render ${label}:`, error);
            }
        };

        if (!TEST_MODE) {
            safeRender('Intro', renderIntro, set.data?.intro);
        }
        safeRender('Reading Part 1', renderPart1, set.data?.part1);
        safeRender('Reading Part 2', renderPart2, set.data?.part2);
        safeRender('Reading Part 4', renderPart4, set.data?.part4);
        safeRender('Reading Part 5', renderPart5, set.data?.part5);

        if (TEST_MODE) {
            // Không để đáp án nằm sẵn trong DOM của bài test (chấm điểm dùng dữ liệu bộ đề).
            document.querySelectorAll('#practiceContent [data-answer]').forEach((el) => el.removeAttribute('data-answer'));
        } else {
            startCountdown(set.duration_minutes);
        }
        attachNavigation();
        showStep(1);
        if (TEST_MODE) {
            startAptisTestTimer();
        }
    }

    // ===== Bài test Aptis (chỉ chạy khi URL có ?test=) =====
    function isRealPart5Text(text) {
        const value = String(text || '').trim();
        // Bộ Key Reading để chữ giữ chỗ "No paragraph" / "No paraphraph" thay cho đoạn văn.
        return Boolean(value) && !/^no\s+para\w*[.!]?$/i.test(value);
    }

    function aptisTestSectionLabel() {
        return (aptisTest && aptisTest.SECTION_LABELS && aptisTest.SECTION_LABELS[TEST_SECTION]) || 'Reading';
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
        const modal = getSubmitModal();
        if (modal) modal.hide();
        // Hết giờ → nộp tự động bằng đúng đường nộp bình thường (nút "Kết thúc").
        const confirmButton = refs.submitConfirmButton || document.getElementById('confirmSubmitBtn');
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
        const totalSeconds = (Number(testCtx.section?.minutes) || state.data?.duration_minutes || 35) * 60;
        const remaining = testCtx.timer ? testCtx.timer.remaining() : 0;
        const durationSeconds = Math.max(0, totalSeconds - remaining);

        // Bài test: không hiện đáp án / bảng so sánh / điểm cho học viên.
        refs.content.style.display = 'none';
        refs.resultContainer.style.display = 'none';
        if (refs.comparisonSections) {
            refs.comparisonSections.forEach((section) => { section.style.display = 'none'; });
        }
        refs.navigator.style.display = 'block';
        refs.backButton.style.display = 'none';
        refs.nextButton.textContent = 'The end';

        const unlock = testCtx.unlock;
        const metadata = {
            source: 'reading_bode_set',
            key_review: keyReview,
            practice_set_id: state.data?.id || setId,
            practice_set_title: state.setTitle,
            // submitMeta đặt sau cùng → submission_kind luôn là 'aptis_test'.
            ...aptisTest.submitMeta(unlock, TEST_SECTION)
        };
        testCtx.payload = {
            practiceType: 'reading',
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
        if (refs.navigator) refs.navigator.style.setProperty('display', 'none', 'important');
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
        if (refs.countdown && Number(section.minutes) > 0) {
            refs.countdown.textContent = aptisTest.formatClock(Number(section.minutes) * 60);
        }
        const homeLink = document.getElementById('reading-set-home-link');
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
            if (!hasRendered && refs.loading) {
                refs.loading.innerHTML = `<div class="alert alert-danger">${error.message}</div>`;
            }
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const homeLink = document.getElementById('reading-set-home-link');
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
            const activeTestId = window.AptisTest.activeTestForSet('reading', setId);
            if (activeTestId) {
                window.location.replace(`reading_bode_set.html?set=${encodeURIComponent(setId)}&test=${encodeURIComponent(activeTestId)}`);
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
