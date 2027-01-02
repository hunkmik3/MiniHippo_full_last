// Đọc câu hỏi / từ vựng dán từ Word, Excel. Hàm thuần — test: server/api/toeic/_parse.test.js.
(function (scope) {
    const LETTERS = 'ABCDEF';
    const clean = (value) => String(value ?? '').replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').replace(/[\u200b\ufeff]/g, '').replace(/©/g, '(C)'); // Word tự đổi (C) thành ©
    const squeeze = (value) => value.replace(/\s+/g, ' ').trim();

    // "(A) drop  (B) to drop" → { before, options }. Chỉ nhận các chữ cái đúng thứ tự, bắt đầu từ `from`.
    function splitOptions(line, from) {
        const found = [];
        let position = 0;
        for (let index = from; index < LETTERS.length; index += 1) {
            const pattern = new RegExp(`(^|\\s)\\*?\\s*(?:\\(${LETTERS[index]}\\)|${LETTERS[index]}[.)])(?=\\s|$|[^\\s.])`, 'g');
            pattern.lastIndex = position;
            const match = pattern.exec(line);
            if (!match) break;
            found.push({ start: match.index, end: pattern.lastIndex, star: match[0].includes('*') });
            position = pattern.lastIndex;
        }
        return {
            before: found.length ? line.slice(0, found[0].start) : line,
            options: found.map((item, i) => {
                const raw = squeeze(line.slice(item.end, found[i + 1]?.start ?? line.length));
                const star = item.star || /\*$/.test(raw);
                return { text: raw.replace(/\s*\*$/, ''), star };
            })
        };
    }

    // "1B 2C", "1. B", "1-B; 2-C", mỗi dòng "1. Did" → { 1: 'B', 2: 'C' }
    function parseKey(text) {
        const key = {};
        for (const raw of clean(text).split('\n')) {
            const line = raw.replace(/(\d\s*[.):\-–]?\s*)\(([A-F])\)/gi, '$1$2'); // "1. (B)" → "1. B"
            const letters = [...line.matchAll(/(\d{1,3})\s*[.):\-–]?\s*([A-F])(?![\p{L}\p{N}'])/giu)];
            const rest = line.replace(/(\d{1,3})\s*[.):\-–]?\s*([A-F])(?![\p{L}\p{N}'])/giu, '').replace(/[\s,;|.]+/g, '');
            if (letters.length && !rest) {
                letters.forEach(([, number, letter]) => { key[number] = letter.toUpperCase(); });
                continue;
            }
            for (const part of line.split(/;|\t| {2,}/)) {
                const match = part.match(/^\s*(\d{1,3})\s*[.):\-–]?\s+(.+?)\s*$/) || part.match(/^\s*(\d{1,3})\s*[.):\-–]\s*(.+?)\s*$/);
                if (match) key[match[1]] = match[2];
            }
        }
        return key;
    }

    const letterIndex = (value) => (/^[A-F]$/i.test(String(value || '').trim()) ? LETTERS.indexOf(String(value).trim().toUpperCase()) : -1);

    // Gắn đáp án theo thứ tự câu. Trả về các câu không gắn được.
    function applyKey(questions, key, type) {
        const missing = [];
        questions.forEach((question, index) => {
            const value = key[index + 1];
            if (value === undefined) { missing.push(index + 1); return; }
            if (type === 'fill') { question.answer = String(value).trim(); return; }
            const position = letterIndex(value);
            if (position >= 0 && position < question.options.length) question.answer = position;
            else missing.push(index + 1);
        });
        return missing;
    }

    // Trả về { type, questions, skipped (dòng không nhận ra), missing (số thứ tự câu chưa có đáp án) }
    function parseQuestions(text) {
        const questions = [];
        const skipped = [];
        const keyLines = [];
        let inKey = false;
        let last = 0;
        const current = () => questions.at(-1);
        const addOptions = (options) => options.forEach(({ text: value, star }) => {
            if (star) current().answer = current().options.length;
            current().options.push(value);
        });

        for (const raw of clean(text).split('\n')) {
            const line = raw.trim();
            if (!line) continue;
            if (inKey) { keyLines.push(line); continue; }

            const answerLine = line.match(/^(?:đáp án(?: đúng)?|answers?(?: key)?|keys?)\s*[:.\-–]?\s*(.*)$/iu);
            if (answerLine) {
                const value = answerLine[1].trim();
                if (value && !/^\d/.test(value) && current()) { current().rawAnswer = value.replace(/^\(?([A-F])[).]?$/i, '$1'); continue; }
                inKey = true;
                if (value) keyLines.push(value);
                continue;
            }
            const explain = line.match(/^(?:giải thích|explanation)\s*[:.\-–]\s*(.*)$/iu);
            if (explain && current()) { current().explain = explain[1].trim(); continue; }

            const start = line.match(/^(?:câu|question)?\s*(\d{1,3})\s*[.):](?!\d)\s*(.*)$/iu);
            if (start && (Number(start[1]) > last || Number(start[1]) === 1)) {
                last = Number(start[1]);
                const { before, options } = splitOptions(start[2], 0);
                const inline = options.length >= 2;
                questions.push({ prompt: squeeze(inline ? before : start[2]), options: [], answer: null, explain: '' });
                if (inline) addOptions(options);
                continue;
            }
            if (!current()) { skipped.push(line); continue; }
            const { before, options } = splitOptions(line, current().options.length);
            if (options.length && !before.trim()) { addOptions(options); continue; }
            if (current().options.length) { skipped.push(line); continue; }
            current().prompt += `\n${squeeze(line)}`; // câu hỏi dài nhiều dòng
        }

        const type = questions.some((question) => question.options.length) ? 'choice' : 'fill';
        const key = parseKey(keyLines.join('\n'));
        const missing = [];
        questions.forEach((question, index) => {
            const value = question.rawAnswer ?? key[index + 1];
            delete question.rawAnswer;
            if (type === 'fill') {
                delete question.options;
                question.answer = value ? String(value).trim() : '';
                if (!question.answer) missing.push(index + 1);
                return;
            }
            const position = letterIndex(value);
            if (position >= 0 && position < question.options.length) question.answer = position;
            if (question.answer === null) missing.push(index + 1);
        });
        return { type, questions, skipped, missing };
    }

    // ---------- Từ vựng ----------
    const IPA = /^(?:\/[^/]+\/|\[[^\]]+\])$/;
    const WORD_TYPE = /^\(?(?:n|v|adj|adv|prep|conj|pron|phr|phrase|idiom|noun|verb|adjective|adverb|phrasal verb)\.?\)?$/i;

    // Mỗi dòng 1 từ: các cột từ Excel/Word (từ, phiên âm, nghĩa, ví dụ) hoặc "invoice /ˈɪnvɔɪs/: hoá đơn".
    function parseWords(text) {
        const words = [];
        const skipped = [];
        for (const raw of clean(text).split('\n')) {
            const line = raw.trim();
            if (!line) continue;
            let cells;
            if (raw.includes('\t')) {
                cells = raw.split('\t').map(squeeze);
                if (/^(stt|#|no\.?|\d{1,3}[.)]?)$/i.test(cells[0])) cells.shift();
                if (!cells.some(Boolean)) continue; // dòng bảng chưa điền
            } else {
                const plain = line.replace(/^(?:\d{1,3}[.)]|[-•*])\s+/, '');
                const ipa = plain.match(/\/[^/]+\/|\[[^\]]+\]/);
                if (ipa) {
                    cells = [plain.slice(0, ipa.index), ipa[0], plain.slice(ipa.index + ipa[0].length).replace(/^[\s:=–-]+/, '')];
                } else {
                    const split = plain.match(/^(.+?)(?:\s+[-–=|]\s+|\s*:\s+)(.+)$/);
                    cells = split ? [split[1], split[2]] : [plain];
                }
                cells = cells.map(squeeze);
            }
            const [first, ...others] = cells;
            if (/^(từ|từ vựng|từ mới|words?|vocabulary|vocab)$/iu.test(first)) continue; // dòng tiêu đề
            // Loại từ dính vào cột từ: "invoice (n)" → chuyển sang nghĩa.
            const attached = first.match(/^(.+?)\s+(\((?:n|v|adj|adv|prep|conj|phr)\.?\))$/i);
            let word = attached ? attached[1] : first;
            let kind = attached ? attached[2] : '';
            let ipa = '';
            const rest = [];
            for (const cell of others) {
                if (!ipa && IPA.test(cell)) ipa = cell;
                else if (!kind && WORD_TYPE.test(cell)) kind = `(${cell.replace(/[()]/g, '')})`;
                else rest.push(cell);
            }
            // Đủ 4 cột mà phiên âm viết không có dấu gạch: cột 2 vẫn là phiên âm.
            if (!ipa && rest.length >= 3 && /[ˈˌəɪʊɔæʌθðʃʒŋɑɜ]/.test(rest[0])) ipa = rest.shift();
            const [meaning = '', example = ''] = rest.filter(Boolean);
            word = word.replace(/[:\-–]$/, '').trim();
            if (!word || !meaning) { skipped.push(line); continue; }
            words.push({ word, ipa, meaning: kind && !meaning.startsWith('(') ? `${kind} ${meaning}` : meaning, example });
        }
        return { words, skipped };
    }

    // "TO001⇥Nguyễn Văn A⇥0901234567⇥email" → danh sách học viên
    function parseStudents(text) {
        const students = [];
        const skipped = [];
        for (const raw of clean(text).split('\n')) {
            if (!raw.trim()) continue;
            const cells = raw.split(/\t|;|,/).map(squeeze);
            if (/^(mã|mã hv|mã học viên|code|stt)$/iu.test(cells[0])) continue;
            const email = cells.find((cell) => /^\S+@\S+\.\S+$/.test(cell)) || '';
            const phone = cells.find((cell, i) => i > 0 && /^\+?[\d .]{8,15}$/.test(cell)) || '';
            const [accountCode, fullName = ''] = cells.filter((cell) => cell !== email && cell !== phone);
            if (!accountCode || !fullName || /\s/.test(accountCode)) { skipped.push(raw.trim()); continue; }
            students.push({ accountCode, fullName, phone: phone.replace(/[ .]/g, ''), email });
        }
        return { students, skipped };
    }

    scope.ToeicParse = { parseQuestions, parseKey, applyKey, parseWords, parseStudents };
})(typeof window === 'undefined' ? globalThis : window);
