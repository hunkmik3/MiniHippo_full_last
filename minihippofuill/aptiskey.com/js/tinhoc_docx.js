// Đọc bộ đề Tin học từ file Word (.docx): chương, câu hỏi, phương án, hình; đáp án đúng = phương án IN ĐẬM.
// Chạy được cả trên trình duyệt lẫn Node — test: server/api/tinhoc/_docx.test.js.
(function (scope) {
    const BOLD = 1;
    const UNDERLINE = 2;
    const COLOR = 4;
    const HIGHLIGHT = 8;
    const IMAGE = '\uFFFC'; // chỗ có hình trong dòng chữ

    // ---------- Giải nén file .docx (định dạng zip) ----------
    async function inflate(bytes) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    // Trả về hàm đọc 1 file bên trong: await read('word/document.xml') → Uint8Array | null
    function openZip(buffer) {
        const view = new DataView(buffer);
        const bytes = new Uint8Array(buffer);
        let end = buffer.byteLength - 22;
        while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
        if (end < 0) throw new Error('File này không phải Word (.docx). Trong Word chọn Lưu thành (Save As) rồi chọn .docx.');
        const entries = new Map();
        let at = view.getUint32(end + 16, true);
        for (let i = view.getUint16(end + 10, true); i > 0; i -= 1) {
            const nameLength = view.getUint16(at + 28, true);
            const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
            entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
            at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
        }
        return async (name) => {
            const entry = entries.get(name);
            if (!entry) return null;
            const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
            const data = bytes.subarray(start, start + entry.size);
            return entry.method === 0 ? data : inflate(data);
        };
    }

    // ---------- XML → cây { name, attrs, children } (chữ là chuỗi) ----------
    const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
    const decode = (text) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (
        hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITIES[name] ?? all));

    function parseXml(source) {
        const top = { name: '', attrs: {}, children: [] };
        const stack = [top];
        for (const [token] of source.matchAll(/<[^>]+>|[^<]+/g)) {
            const parent = stack.at(-1);
            if (token[0] !== '<') { parent.children.push(decode(token)); continue; }
            if (token[1] === '?' || token[1] === '!') continue;
            if (token[1] === '/') { if (stack.length > 1) stack.pop(); continue; }
            const node = { name: token.match(/^<([^\s/>]+)/)[1], attrs: {}, children: [] };
            for (const [, key, value] of token.matchAll(/([\w:]+)="([^"]*)"/g)) node.attrs[key] = decode(value);
            parent.children.push(node);
            if (!token.endsWith('/>')) stack.push(node);
        }
        return top;
    }
    const child = (node, name) => node?.children.find((item) => item.name === name);
    const all = (node, name, found = []) => {
        node?.children.forEach((item) => { if (item.name === name) found.push(item); if (item.name) all(item, name, found); });
        return found;
    };
    const val = (node, name) => child(node, name)?.attrs['w:val'];

    // ---------- Đoạn văn → dòng { text, marks (theo từng ký tự), images, heading, list } ----------
    function isVivid(hex) { // màu chữ nổi bật (đỏ, xanh lá...), không tính đen/xám/xanh link
        if (!/^[\da-f]{6}$/i.test(hex || '') || /^(1155cc|0563c1|0000ff)$/i.test(hex)) return false;
        const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
        return Math.max(...rgb) - Math.min(...rgb) > 80;
    }
    function runMarks(properties) {
        if (!properties) return 0;
        const on = (name) => { const node = child(properties, name); return Boolean(node) && !/^(0|false|none)$/.test(node.attrs['w:val'] || ''); };
        const highlight = val(properties, 'w:highlight');
        const fill = child(properties, 'w:shd')?.attrs['w:fill'];
        return (on('w:b') ? BOLD : 0) | (on('w:u') ? UNDERLINE : 0) | (isVivid(val(properties, 'w:color')) ? COLOR : 0)
            | ((highlight && !/^(white|none)$/.test(highlight)) || isVivid(fill) ? HIGHLIGHT : 0);
    }

    function paragraphLines(paragraph, lists) {
        const properties = child(paragraph, 'w:pPr');
        const numbering = child(properties, 'w:numPr');
        const style = val(properties, 'w:pStyle') || '';
        const blank = () => ({ text: '', marks: [], images: [], heading: /^(title|heading\s*[1-3])$/i.test(style), list: '' });
        const lines = [blank()];
        lines[0].list = numbering ? lists(val(numbering, 'w:numId'), val(numbering, 'w:ilvl') || '0') : '';
        const add = (text, mark) => { const line = lines.at(-1); line.text += text; for (let i = 0; i < text.length; i += 1) line.marks.push(mark); };
        (function walk(node, mark) {
            node.children.forEach((item) => {
                if (!item.name) return;
                if (item.name === 'w:r') walk(item, runMarks(child(item, 'w:rPr')));
                else if (item.name === 'w:t') add(item.children.filter((part) => typeof part === 'string').join(''), mark);
                else if (item.name === 'w:tab') { if (node.name === 'w:r') add('\t', mark); } // w:tab trong w:pPr là điểm dừng tab, không phải chữ
                else if (item.name === 'w:br' || item.name === 'w:cr') lines.push(blank());
                else if (item.name === 'w:drawing' || item.name === 'w:pict') {
                    const id = all(item, 'a:blip')[0]?.attrs['r:embed'] || all(item, 'v:imagedata')[0]?.attrs['r:id'];
                    if (id) { lines.at(-1).images.push(id); add(IMAGE, mark); }
                } else if (!/^(w:pPr|w:rPr|mc:Fallback|w:del)$/.test(item.name)) walk(item, mark);
            });
        })(paragraph, 0);
        return lines;
    }

    // ArrayBuffer của file .docx → { lines, image(rId) → { bytes, type } }
    async function readDocx(buffer) {
        const read = openZip(buffer);
        const xml = async (name) => { const data = await read(name); return data ? parseXml(new TextDecoder().decode(data)) : null; };
        const [document, numbering, relations] = await Promise.all([xml('word/document.xml'), xml('word/numbering.xml'), xml('word/_rels/document.xml.rels')]);
        if (!document) throw new Error('File Word này bị hỏng hoặc không có nội dung.');

        const abstracts = new Map(all(numbering, 'w:abstractNum').map((item) => [item.attrs['w:abstractNumId'],
            new Map(all(item, 'w:lvl').map((level) => [level.attrs['w:ilvl'], val(level, 'w:numFmt') || ''])) ]));
        const formats = new Map(all(numbering, 'w:num').map((item) => [item.attrs['w:numId'], abstracts.get(val(item, 'w:abstractNumId'))]));
        const lists = (id, level) => formats.get(id)?.get(level) || '';

        const lines = [];
        (function walk(node) {
            node.children.forEach((item) => {
                if (item.name === 'w:p') lines.push(...paragraphLines(item, lists));
                else if (item.name === 'w:tr') { // bảng: mỗi hàng 1 dòng, các ô cách nhau bằng " | "
                    const cells = all(item, 'w:tc').map((cell) => all(cell, 'w:p').flatMap((part) => paragraphLines(part, lists)));
                    const text = cells.map((cell) => cell.map((line) => line.text).join(' ').replaceAll(IMAGE, '').trim()).join(' | ');
                    lines.push({ text, marks: Array(text.length).fill(0), images: [], heading: false, list: '', table: true });
                } else if (item.name) walk(item);
            });
        })(all(document, 'w:body')[0] || document);

        const targets = new Map(all(relations, 'Relationship').map((item) => [item.attrs.Id, item.attrs.Target]));
        const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
        const image = async (id) => {
            const target = targets.get(id) || '';
            const type = TYPES[target.split('.').pop().toLowerCase()];
            const bytes = type ? await read(target.startsWith('/') ? target.slice(1) : `word/${target}`) : null;
            return bytes ? { bytes, type } : null;
        };
        return { lines, image };
    }

    // ---------- Dòng → câu hỏi ----------
    const tidy = (text) => text.replaceAll(IMAGE, ' ').replace(/\s+/g, ' ').replace(/ à (?=[A-Z])/g, ' → ').trim();
    const part = (line, from, to = line.text.length) => ({
        ...line, text: line.text.slice(from, to), marks: line.marks.slice(from, to),
        images: line.images.slice([...line.text.slice(0, from)].filter((c) => c === IMAGE).length, [...line.text.slice(0, to)].filter((c) => c === IMAGE).length)
    });
    const isCaps = (text) => (text.match(/\p{Lu}/gu) || []).length >= 10 && !/\p{Ll}/u.test(text);
    const askMany = (text) => /chọn nhiều|chọn\s+(\d+|hai|ba)\s*(đáp án|câu trả lời|lựa chọn|phương án|ý)|nhiều (đáp án|lựa chọn) đúng/i.test(text);

    // "A. x   B. y" trên cùng 1 dòng → cắt tại mỗi chữ cái đúng thứ tự tiếp theo.
    // bare: file viết "A Soạn thảo" không có dấu chấm → chỉ cắt khi chữ cái đứng sau dấu kết câu.
    function cutOptions(line, next, bare) {
        const cuts = [];
        let from = 0;
        for (let letter = next; letter < 6; letter += 1) {
            const mark = 'ABCDEF'[letter];
            const pattern = new RegExp(`(?:^|(?<![+(\\-–])[\\s.;?:])(${mark}\\s*[.)]\\s*)(?=$|[^\\s,.;)])${bare ? `|[.;:?"”]\\s+(${mark}\\s+)(?=\\p{Lu})` : ''}`, 'gu');
            pattern.lastIndex = from;
            const match = pattern.exec(line.text);
            if (!match) break;
            const start = match.index + match[0].length - (match[1] ?? match[2]).length;
            cuts.push({ start, body: match.index + match[0].length });
            from = match.index + match[0].length;
        }
        return cuts;
    }

    function newQuestion(number, chapter, line) {
        return { number, chapter, prompt: [line], options: [], body: [], key: '' };
    }

    function parseLines(lines) {
        const questions = [];
        const chapters = [];
        let group = '';   // "Bộ 1", "Bộ 2": tiêu đề lớn không có câu hỏi ngay bên dưới
        let chapter = '';
        let current = null;
        let notes = false; // đang ở phần ghi chú lý thuyết ("1/ RAM: ...") nằm giữa 2 chương
        let gap = false;   // vừa qua dòng trống
        let waiting = [];  // hình nằm cuối câu trước, thuộc về câu kế tiếp

        const start = (question) => {
            current = question;
            if (waiting.length) { current.prompt.push({ text: IMAGE.repeat(waiting.length), marks: [], images: waiting }); waiting = []; }
            questions.push(question);
        };
        const addOption = (line, letter) => current.options.push({ parts: [line], letter });
        const LIST = /upperLetter|lowerLetter|bullet/;
        // Trong phần ghi chú, dòng "1. ..." chỉ là câu hỏi khi ngay dưới nó có phương án A.
        function optionsBelow(index) {
            for (let i = index + 1, seen = 0; i < lines.length && seen < 5; i += 1) {
                const text = tidy(lines[i].text);
                if (!text) continue;
                seen += 1;
                if (/^A\s*[.):]/.test(text) || (LIST.test(lines[i].list) && !isCaps(text))) return true;
                if (/^(câu\s*)?\d+\s*[.:)\/]/i.test(text)) return false;
            }
            return false;
        }

        // Câu hỏi và phương án A nằm chung dòng: chắc chắn khi có cả B, hoặc dòng dưới bắt đầu bằng B.
        function startOptions(line, index) {
            const cuts = cutOptions(line, 0);
            const ahead = lines.slice(index + 1, index + 4).some((item) => /^\s*B\s*[.)]/.test(item.text));
            return cuts.length >= 2 || (cuts.length === 1 && ahead) ? cuts : [];
        }

        for (const [index, raw] of lines.entries()) {
            const lead = raw.text.length - raw.text.trimStart().length;
            const line = part(raw, lead);
            const text = line.text.trim();
            if (!text) { gap = true; continue; }
            const bare = tidy(text);

            // Tiêu đề chương / bộ
            const named = /^(modul|module|chương|phần\s+(\d|[IVX]+\b)|đề|tài liệu|bộ)(?![\p{L}])/iu.test(bare) && isCaps(bare.replace(/^module?/i, 'MODUL')) && !/\?/.test(bare);
            if (bare && !line.table && ((raw.heading && !/^(câu\s*)?\d+\s*[.:)]/i.test(bare)) || named)) {
                const title = bare.replace(/[:\s]+$/, '');
                if (/\bBỘ\s*\d+/iu.test(title) && !/ĐỀ\s*\d+/iu.test(title)) { group = title.match(/BỘ\s*\d+/iu)[0]; chapter = group; }
                else chapter = group ? `${group} - ${title}` : title;
                current = null; notes = false; gap = false;
                continue;
            }
            if (/^https?:\/\/\S+$/.test(bare)) continue;

            const numbered = bare && line.text.match(/^(?:(câu|question)\s*)?(\d{1,3})\s*([.:)]?)(?!\d)\s*/i);
            const hasOptions = current && current.options.length >= 2;
            // Dòng "3. ..." chỉ là câu mới khi có chữ "Câu", hoặc câu trước đã đủ phương án, hoặc đúng số kế tiếp.
            const isQuestion = numbered && !line.table && !/^\d+\s*\//.test(bare) && (numbered[1] || (numbered[3]
                && (notes ? optionsBelow(index) : !current || hasOptions || Number(numbered[2]) === current.number + 1 || Number(numbered[2]) === 1)));
            if (isQuestion) {
                let rest = part(line, numbered[0].length);
                const inline = startOptions(rest, index);
                start(newQuestion(Number(numbered[2]), chapter, inline.length ? part(rest, 0, inline[0].start) : rest));
                inline.forEach((cut, i) => addOption(part(rest, cut.body, inline[i + 1]?.start), part(rest, cut.start, cut.body)));
                if (!chapters.includes(chapter)) chapters.push(chapter);
                notes = false; gap = false;
                continue;
            }

            // Ghi chú lý thuyết giữa các chương: "1/ RAM: ..." → mục hỏi đáp riêng, chỉ dùng ở phần Học tập
            const full = !current || current.options.length >= 4;
            const caption = full ? bare.replace(/^[A-F]\s*[.)]\s*/, '') : bare; // tiêu đề nhỏ "D. CÁC THAO TÁC ..." sau khi câu đã đủ phương án
            if (isCaps(caption) && caption.length > 14 && (full || !LIST.test(line.list)) && !/^[A-F]\s*[.)]/.test(caption) && (!current || hasOptions || notes)) {
                current = null; notes = true; gap = false;
                continue;
            }
            const note = bare.match(/^(\d{1,2})\s*\/\s*(?=\D)/);
            if (note && (notes || hasOptions || !current)) {
                const rest = part(line, line.text.indexOf('/') + 1);
                let head = 0; // phần đầu in đậm/gạch chân là tiêu đề, phần sau là nội dung
                while (head < rest.text.length && (rest.marks[head] || !rest.text[head].trim())) head += 1;
                start(newQuestion(Number(note[1]), chapter, head ? part(rest, 0, head) : rest));
                current.note = true;
                if (head && tidy(rest.text.slice(head))) current.body.push(part(rest, head));
                if (!chapters.includes(chapter)) chapters.push(chapter);
                notes = true; gap = false;
                continue;
            }
            if (!current) continue;
            if (current.note) { current.body.push(line); gap = false; continue; }

            // "Đáp án: B", "Giải thích: ..."
            const key = bare.match(/^(?:đáp án(?: đúng)?|answer)\s*[:.]\s*([A-F](?:\s*[,;và&]*\s*[A-F])*)\s*\.?$/iu);
            if (key && hasOptions) { current.key = key[1].toUpperCase().replace(/[^A-F]/g, ''); continue; }
            const explain = bare.match(/^(?:giải thích|lời giải)\s*[:.]\s*(.+)$/iu);
            if (explain && hasOptions) { current.explain = explain[1]; continue; }

            // Phương án
            const count = current.options.length;
            const letter = line.text.match(/^([A-Fa-f])(?:\s*[.):]\s*|\s+(?=\S))/);
            if (letter && letter[1].toUpperCase() === 'ABCDEF'[count] && (/[.):]/.test(letter[0]) || letter[1] === letter[1].toUpperCase())) {
                const loose = !/[.):]/.test(letter[0]);
                const cuts = [{ start: 0, body: letter[0].length }, ...cutOptions(part(line, letter[0].length), count + 1, loose)
                    .map((cut) => ({ start: cut.start + letter[0].length, body: cut.body + letter[0].length }))];
                cuts.forEach((cut, i) => addOption(part(line, cut.body, cuts[i + 1]?.start), part(line, cut.start, cut.body)));
                gap = false;
                continue;
            }
            if (LIST.test(line.list) && count < 6 && (bare || line.images.length)) { addOption(line); gap = false; continue; }

            if (!bare && line.images.length) { // dòng chỉ có hình
                if (!count) current.prompt.push(line);
                else if (!current.options.at(-1).parts.some((item) => tidy(item.text) || item.images.length)) current.options.at(-1).parts.push(line);
                else waiting.push(...line.images);
                continue;
            }
            // Dòng viết tiếp của câu hỏi / phương án phía trên, có thể kẹp phương án kế tiếp ở giữa
            if (!count) {
                const isBold = (item) => item.marks.filter((mark) => mark & BOLD).length > item.marks.length / 2;
                if (current.body.length || (isBold(current.prompt[0]) && !isBold(line))) current.body.push(line);
                else {
                    const inline = startOptions(line, index);
                    current.prompt.push(part(line, 0, inline[0]?.start));
                    inline.forEach((cut, i) => addOption(part(line, cut.body, inline[i + 1]?.start), part(line, cut.start, cut.body)));
                }
            } else if (!gap || count < 4) {
                const cuts = cutOptions(line, count);
                current.options.at(-1).parts.push(part(line, 0, cuts[0]?.start));
                cuts.forEach((cut, i) => addOption(part(line, cut.body, cuts[i + 1]?.start), part(line, cut.start, cut.body)));
            }
            gap = false;
        }
        // Hình dính ở cuối phương án D thuộc về câu kế tiếp ("Vùng số 8 trong cửa sổ sau...")
        questions.forEach((question, index) => {
            const tail = question.options.length >= 4 ? question.options.at(-1).parts.at(-1) : null;
            const next = questions[index + 1];
            if (!tail?.images.length || !tidy(question.options.at(-1).parts.map((item) => item.text).join(''))) return;
            if (next && !next.prompt.some((item) => item.images.length)) next.prompt.push({ text: '', marks: [], images: tail.images });
            tail.images = [];
        });
        return { chapters, questions: markRepeats(questions.map(finish)) };
    }

    // ---------- Tìm đáp án đúng theo định dạng ----------
    const share = (parts, bit) => {
        let on = 0;
        let total = 0;
        parts.forEach((item) => [...item.text].forEach((char, i) => { if (/[\p{L}\p{N}\uFFFC]/u.test(char)) { total += 1; if (item.marks[i] & bit) on += 1; } }));
        return total ? on / total : 0;
    };
    // "Bitlocker => giải thích": chỉ xét phần trước mũi tên
    const beforeArrow = (parts) => {
        const at = parts.findIndex((item) => item.text.includes('=>'));
        return at < 0 ? parts : [...parts.slice(0, at), part(parts[at], 0, parts[at].text.indexOf('=>'))];
    };
    function findAnswers(question, many) {
        if (question.key) return [...question.key].map((letter) => letter.charCodeAt(0) - 65).filter((index) => index < question.options.length);
        const pick = (test) => question.options.map((option, index) => (test(option) ? index : -1)).filter((index) => index >= 0);
        const tries = [
            pick((option) => share(beforeArrow(option.parts), BOLD) > 0.5),
            pick((option) => option.letter && share([option.letter], BOLD) > 0.5),
            ...[UNDERLINE, COLOR, HIGHLIGHT].map((bit) => pick((option) => share(option.parts, bit) > 0.5)),
            pick((option) => /\S\s*\*\s*$/.test(option.parts.map((item) => item.text).join('')))
        ].filter((found) => found.length && (many || found.length < question.options.length));
        return tries.find((found) => found.length === 1) || tries[0] || [];
    }

    function finish(question) {
        const join = (parts) => tidy(parts.map((item) => item.text).join(' '));
        const images = (parts) => parts.flatMap((item) => item.images);
        const prompt = join(question.prompt);
        if (!question.options.length && (question.note || question.body.length)) {
            return {
                kind: 'essay', number: question.number, chapter: question.chapter, prompt, options: [], answers: [], image: images([...question.prompt, ...question.body])[0] || '',
                explain: question.body.map((item) => tidy(item.text)).filter(Boolean).join('\n'), problem: question.body.length ? '' : 'Chưa có nội dung trả lời'
            };
        }
        const explains = [question.explain || ''];
        const options = question.options.map((option) => {
            // "Bitlocker => là công cụ mã hoá": phần sau mũi tên là giải thích, để trong phương án sẽ lộ đáp án
            const whole = join(option.parts).replace(/(\S)\s*\*$/, '$1');
            const [, text, more] = whole.match(/^(.+?)\s*=>\s*(\S.*)$/) || [null, whole, ''];
            if (more) explains.push(`${text}: ${more}`);
            return { text, image: images(option.parts)[0] || '' };
        });
        const answers = findAnswers(question, askMany(prompt));
        const problem = options.length < 2 ? 'Chưa đủ phương án'
            : options.some((option) => !option.text && !option.image) ? 'Có phương án bị trống'
            : !answers.length ? 'Chưa biết đáp án đúng (không có phương án in đậm)'
            : answers.length > 1 && !askMany(prompt) ? `${answers.length} phương án cùng in đậm`
            : options.length !== 4 && !/^(đúng|sai)$/i.test(options[0].text) ? `Câu này có ${options.length} phương án, kiểm tra lại` : '';
        return { kind: 'choice', number: question.number, chapter: question.chapter, prompt, options, answers, image: images(question.prompt)[0] || '', explain: explains.filter(Boolean).join('\n'), problem };
    }

    // Câu lặp lại: giống hệt thì bỏ bớt (repeat), giống mà khác đáp án thì báo để giáo viên chọn.
    const plain = (text) => String(text).toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}<>=+\-*/%&$#@^.,]/gu, '').replace(/[.,]+$/, '');
    const fingerprint = (question) => [question.kind === 'essay' ? 'essay' : '', plain(question.prompt), question.image,
        ...question.options.map((option) => plain(option.text) + option.image).sort()].join('|');
    function markRepeats(questions) {
        const seen = new Map();
        questions.forEach((question) => {
            const key = fingerprint(question);
            const first = seen.get(key);
            if (!first) { seen.set(key, question); return; }
            question.repeat = true;
            const right = (item) => item.answers.map((index) => plain(item.options[index].text)).sort().join('|');
            if (right(first) !== right(question) && question.answers.length && first.answers.length) {
                first.problem = `Câu này có 2 lần trong file nhưng đáp án khác nhau (câu ${first.number} "${first.chapter}" và câu ${question.number} "${question.chapter}")`;
            }
        });
        return questions;
    }

    scope.TinhocDocx = { readDocx, parseLines, fingerprint };
})(typeof window === 'undefined' ? globalThis : window);
