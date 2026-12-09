/*
 * docx_writer.js — tạo file Word (.docx) ngay trên trình duyệt, không cần thư viện ngoài.
 *
 *   const blob = DocxWriter.build(blocks);   // blocks: mảng khối nội dung (xem dưới)
 *   DocxWriter.download(blob, 'Ten file.docx');
 *
 * Khối:
 *   { type: 'heading', level: 1|2, text }            Heading 1/2 (hiện trong Navigation Pane của Word)
 *   { type: 'para', runs: [{ text, bold, italic, color, size }], align, spacingAfter, indent }
 *       text có '\n' → xuống dòng trong cùng đoạn; size tính bằng pt; color dạng 'RRGGBB'
 *   { type: 'pagebreak' }
 *
 * File .docx = zip (lưu thẳng, không nén) gồm [Content_Types].xml, _rels/.rels,
 * word/document.xml, word/styles.xml, word/_rels/document.xml.rels. Khổ A4, font Times New Roman 12.
 */
(function () {
    'use strict';

    const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

    /* ── Zip (store) ── */
    const CRC_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n += 1) {
            let c = n;
            for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c >>> 0;
        }
        return table;
    })();

    function crc32(bytes) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }

    function dosDateTime(date) {
        const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
        const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
        return { time: time & 0xFFFF, day: day & 0xFFFF };
    }

    function zipStore(files, mime = DOCX_MIME) {
        const encoder = new TextEncoder();
        const { time, day } = dosDateTime(new Date());
        const parts = [];
        const central = [];
        let offset = 0;
        files.forEach((file) => {
            const name = encoder.encode(file.name);
            const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
            const crc = crc32(data);

            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true);
            local.setUint16(4, 20, true);
            local.setUint16(6, 0x0800, true);      // tên file UTF-8
            local.setUint16(8, 0, true);           // không nén
            local.setUint16(10, time, true);
            local.setUint16(12, day, true);
            local.setUint32(14, crc, true);
            local.setUint32(18, data.length, true);
            local.setUint32(22, data.length, true);
            local.setUint16(26, name.length, true);
            local.setUint16(28, 0, true);
            parts.push(new Uint8Array(local.buffer), name, data);

            const entry = new DataView(new ArrayBuffer(46));
            entry.setUint32(0, 0x02014b50, true);
            entry.setUint16(4, 20, true);
            entry.setUint16(6, 20, true);
            entry.setUint16(8, 0x0800, true);
            entry.setUint16(10, 0, true);
            entry.setUint16(12, time, true);
            entry.setUint16(14, day, true);
            entry.setUint32(16, crc, true);
            entry.setUint32(20, data.length, true);
            entry.setUint32(24, data.length, true);
            entry.setUint16(28, name.length, true);
            entry.setUint16(30, 0, true);
            entry.setUint16(32, 0, true);
            entry.setUint16(34, 0, true);
            entry.setUint16(36, 0, true);
            entry.setUint32(38, 0, true);
            entry.setUint32(42, offset, true);
            central.push(new Uint8Array(entry.buffer), name);

            offset += 30 + name.length + data.length;
        });
        const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, centralSize, true);
        end.setUint32(16, offset, true);
        return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: mime });
    }

    /* ── XML ── */
    // Bỏ ký tự điều khiển mà XML không cho phép (dán từ nơi khác có thể lẫn vào).
    function xmlText(value) {
        return String(value ?? '')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function runXml(run) {
        const props = [];
        if (run.bold) props.push('<w:b/><w:bCs/>');
        if (run.italic) props.push('<w:i/><w:iCs/>');
        if (run.color && /^[0-9A-Fa-f]{6}$/.test(run.color)) props.push(`<w:color w:val="${run.color.toUpperCase()}"/>`);
        if (Number(run.size) > 0) {
            const half = Math.round(Number(run.size) * 2);
            props.push(`<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`);
        }
        const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
        const lines = String(run.text ?? '').replace(/\r\n?/g, '\n').split('\n');
        const body = lines.map((line, i) => `${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlText(line)}</w:t>`).join('');
        return `<w:r>${rPr}${body}</w:r>`;
    }

    function paragraphXml(block) {
        const pPr = [];
        if (block.style) pPr.push(`<w:pStyle w:val="${block.style}"/>`);
        if (block.keepNext) pPr.push('<w:keepNext/>');
        if (block.pageBreakBefore) pPr.push('<w:pageBreakBefore/>');
        if (block.spacingAfter !== undefined || block.spacingBefore !== undefined) {
            const after = Math.round((Number(block.spacingAfter) || 0) * 20);
            const before = Math.round((Number(block.spacingBefore) || 0) * 20);
            pPr.push(`<w:spacing w:before="${before}" w:after="${after}"/>`);
        }
        if (Number(block.indent) > 0) pPr.push(`<w:ind w:left="${Math.round(Number(block.indent) * 20)}"/>`);
        if (block.align && ['left', 'center', 'right', 'both'].includes(block.align)) pPr.push(`<w:jc w:val="${block.align}"/>`);
        const runs = (Array.isArray(block.runs) ? block.runs : [{ text: block.text || '' }])
            .filter((r) => r && r.text !== undefined && r.text !== null)
            .map(runXml)
            .join('');
        return `<w:p>${pPr.length ? `<w:pPr>${pPr.join('')}</w:pPr>` : ''}${runs}</w:p>`;
    }

    function blockXml(block, pageBreakBefore) {
        if (!block) return '';
        if (block.type === 'heading') {
            const level = block.level === 2 ? 2 : 1;
            return paragraphXml({ style: `Heading${level}`, pageBreakBefore, runs: [{ text: block.text || '' }] });
        }
        return paragraphXml({ ...block, pageBreakBefore });
    }

    function documentXml(blocks) {
        // { type: 'pagebreak' } = đoạn kế tiếp sang trang mới (pageBreakBefore: Word,
        // Google Docs, Pages đều hiểu; không để lại đoạn trống như <w:br w:type="page"/>).
        let breakNext = false;
        const body = (Array.isArray(blocks) ? blocks : []).map((block) => {
            if (block?.type === 'pagebreak') {
                breakNext = true;
                return '';
            }
            const xml = blockXml(block, breakNext);
            if (xml) breakNext = false;
            return xml;
        }).join('');
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            + `<w:document xmlns:w="${W_NS}"><w:body>${body || '<w:p/>'}`
            + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
            + '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/>'
            + '</w:sectPr></w:body></w:document>';
    }

    const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + `<w:styles xmlns:w="${W_NS}">`
        + '<w:docDefaults><w:rPrDefault><w:rPr>'
        + '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>'
        + '<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="vi-VN" w:eastAsia="en-US" w:bidi="ar-SA"/>'
        + '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
        + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
        + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
        + '<w:pPr><w:keepNext/><w:spacing w:before="0" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr>'
        + '<w:rPr><w:b/><w:bCs/><w:color w:val="1F3864"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>'
        + '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
        + '<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr>'
        + '<w:rPr><w:b/><w:bCs/><w:color w:val="2F5496"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>'
        + '</w:styles>';

    const CONTENT_TYPES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        + '</Types>';

    const ROOT_RELS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        + '</Relationships>';

    const DOC_RELS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        + '</Relationships>';

    function build(blocks) {
        return zipStore([
            { name: '[Content_Types].xml', data: CONTENT_TYPES_XML },
            { name: '_rels/.rels', data: ROOT_RELS_XML },
            { name: 'word/document.xml', data: documentXml(blocks) },
            { name: 'word/styles.xml', data: STYLES_XML },
            { name: 'word/_rels/document.xml.rels', data: DOC_RELS_XML }
        ]);
    }

    // Tên file an toàn cho Windows/macOS (giữ dấu tiếng Việt).
    function safeFileName(name, fallback = 'tai-lieu') {
        const cleaned = String(name || '')
            .replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 150);
        return cleaned || fallback;
    }

    // Tên file trong .zip: bỏ dấu tiếng Việt. Nhiều trình giải nén (unzip trên macOS, WinRAR/7-Zip
    // bản cũ, Windows 7) không đọc cờ UTF-8 của zip → tên có dấu thành ký tự lạ hoặc báo lỗi.
    function asciiName(name) {
        return String(name || '')
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/đ/g, 'd')
            .replace(/Đ/g, 'D')
            .replace(/[^\x20-\x7E]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    // Nén nhiều file (VD mỗi học viên 1 file .docx) vào 1 file .zip.
    //   files: [{ name: 'Tên file.docx', blob }] — tên được bỏ dấu; trùng tên thì tự thêm " (2)", " (3)"...
    async function zip(files) {
        const used = new Map();
        const entries = [];
        for (const file of files) {
            const raw = asciiName(file.name) || 'file';
            const dot = raw.lastIndexOf('.');
            const base = safeFileName(dot > 0 ? raw.slice(0, dot) : raw, 'file');
            const ext = dot > 0 ? raw.slice(dot) : '';
            const key = (base + ext).toLowerCase();
            const n = (used.get(key) || 0) + 1;
            used.set(key, n);
            const name = n > 1 ? `${base} (${n})${ext}` : `${base}${ext}`;
            const data = file.blob ? new Uint8Array(await file.blob.arrayBuffer()) : file.data;
            entries.push({ name, data });
        }
        return zipStore(entries, 'application/zip');
    }

    // Trang Word cho 1 bài Writing (dùng chung trang Bài test Aptis + BTVN Lớp học).
    //   opts: { heading, info: [[nhãn, giá trị], ...], score: [[nhãn, giá trị], ...],
    //           items: [{ part, prompt, answer, wc }], note }
    function writingBlocks(opts = {}) {
        const label = (text) => ({ text, bold: true });
        const items = Array.isArray(opts.items) ? opts.items : [];
        const totalWords = items.reduce((sum, it) => sum + (Number(it.wc) || 0), 0);
        const blocks = [{ type: 'heading', level: 1, text: opts.heading || 'Bài Writing' }];
        (opts.info || []).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '').forEach(([k, v]) => {
            blocks.push({ type: 'para', spacingAfter: 2, runs: [label(`${k}: `), { text: String(v) }] });
        });
        blocks.push({ type: 'para', spacingAfter: 2, runs: [label('Tổng số từ: '), { text: String(totalWords) }] });
        const score = Array.isArray(opts.score) ? opts.score : [];
        if (score.length) {
            const runs = [];
            score.forEach(([k, v], i) => {
                if (i) runs.push({ text: '      ' });
                runs.push(label(`${k}: `), { text: String(v || '..........') });
            });
            blocks.push({ type: 'para', spacingAfter: 6, runs });
        }
        if (!items.length) blocks.push({ type: 'para', runs: [{ text: '(Bài nộp không có dữ liệu bài viết.)', italic: true, color: '777777' }] });
        let lastPart = null;
        items.forEach((it) => {
            if (it.part !== lastPart) {
                const m = String(it.part || '').match(/(\d+)/);
                blocks.push({ type: 'heading', level: 2, text: m ? `Part ${m[1]}` : String(it.part || 'Bài viết').toUpperCase() });
                lastPart = it.part;
            }
            if (it.prompt) blocks.push({ type: 'para', spacingBefore: 4, spacingAfter: 2, runs: [{ text: String(it.prompt), italic: true, color: '555555', size: 11 }] });
            const answer = String(it.answer || '');
            blocks.push({
                type: 'para',
                spacingAfter: 8,
                runs: [
                    answer.trim() ? { text: answer } : { text: '(Không trả lời)', italic: true, color: '999999' },
                    { text: `  (${Number(it.wc) || 0} từ)`, color: '888888', size: 10 }
                ]
            });
        });
        blocks.push({ type: 'para', spacingBefore: 12, spacingAfter: 4, runs: [label('Nhận xét của giáo viên:')] });
        blocks.push({ type: 'para', runs: [{ text: opts.note ? String(opts.note) : '\n\n' }] });
        return blocks;
    }

    function download(blob, fileName) {
        // Giữ đuôi .docx / .zip / .csv nếu có; không có thì mặc định .docx.
        const raw = String(fileName || '');
        const extMatch = raw.match(/\.(docx|zip|csv)$/i);
        const ext = extMatch ? extMatch[0].toLowerCase() : '.docx';
        const name = safeFileName(extMatch ? raw.slice(0, -ext.length) : raw, 'tai-lieu') + ext;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
            URL.revokeObjectURL(url);
            link.remove();
        }, 4000);
        return name;
    }

    window.DocxWriter = { build, zip, writingBlocks, download, safeFileName, documentXml };
})();
