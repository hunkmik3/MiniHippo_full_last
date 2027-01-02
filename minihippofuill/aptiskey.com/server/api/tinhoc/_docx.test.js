import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import '../../../js/tinhoc_docx.js';

const { readDocx, parseLines } = globalThis.TinhocDocx;

// Dựng 1 file .docx tối thiểu. Mỗi dòng là chuỗi; **chữ** = in đậm, __chữ__ = gạch chân, [hình] = ảnh.
function docx(lines) {
  const run = (text, props) => (text ? `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</w:t></w:r>` : '');
  const paragraph = (line) => `<w:p>${line.split(/(\*\*.+?\*\*|__.+?__|\[hình\])/).map((piece) => (
    piece === '[hình]' ? '<w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r>'
      : piece.startsWith('**') ? run(piece.slice(2, -2), '<w:b/>') : piece.startsWith('__') ? run(piece.slice(2, -2), '<w:u w:val="single"/>') : run(piece))).join('')}</w:p>`;
  const files = {
    'word/document.xml': `<?xml version="1.0"?><w:document><w:body>${lines.map(paragraph).join('')}</w:body></w:document>`,
    'word/_rels/document.xml.rels': '<Relationships><Relationship Id="rId5" Target="media/image1.png"/></Relationships>',
    'word/media/image1.png': 'PNG'
  };
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    parts.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(3, 10); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...parts, ...central, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}
const read = async (...lines) => parseLines((await readDocx(docx(lines))).lines);
const brief = (question) => [question.number, question.prompt, question.options.map((option) => option.text), question.answers.join()];

test('đáp án in đậm, mỗi phương án 1 dòng hoặc nằm chung dòng', async () => {
  const { chapters, questions } = await read(
    'CHƯƠNG 1: PHẦN CỨNG MÁY TÍNH',
    'Câu 1: RAM là gì?', 'A. Bộ nhớ ngoài', '**B. Bộ nhớ trong**', 'C. Màn hình', 'D. Chuột',
    'Câu 2. Phím tắt lưu file?', 'A. Ctrl + C   B. Ctrl + V   **C. Ctrl + S**   D. Ctrl + X',
    '3. Chọn câu đúng', 'A. a & b < c', 'B. b', 'C. c', 'D. __d__'
  );
  assert.deepEqual(chapters, ['CHƯƠNG 1: PHẦN CỨNG MÁY TÍNH']);
  assert.deepEqual(questions.map(brief), [
    [1, 'RAM là gì?', ['Bộ nhớ ngoài', 'Bộ nhớ trong', 'Màn hình', 'Chuột'], '1'],
    [2, 'Phím tắt lưu file?', ['Ctrl + C', 'Ctrl + V', 'Ctrl + S', 'Ctrl + X'], '2'],
    [3, 'Chọn câu đúng', ['a & b < c', 'b', 'c', 'd'], '3']
  ]);
  assert(questions.every((question) => !question.problem && question.chapter === chapters[0]));
});

test('câu thiếu đáp án, 2 đáp án, thiếu phương án đều được báo để giáo viên sửa', async () => {
  const { questions } = await read(
    'Câu 1: Không đậm câu nào?', 'A. a', 'B. b', 'C. c', 'D. d',
    'Câu 2: Đậm 2 câu?', '**A. a**', '**B. b**', 'C. c', 'D. d',
    'Câu 3: Chỉ có 3 phương án?', 'A. a', '**B. b**', 'C. c',
    'Câu 4: (Chọn nhiều đáp án) Hệ điều hành là?', '**A. Windows**', 'B. Word', '**C. Linux**', 'D. Excel'
  );
  assert.match(questions[0].problem, /Chưa biết đáp án/);
  assert.match(questions[1].problem, /2 phương án cùng in đậm/);
  assert.match(questions[2].problem, /có 3 phương án/);
  assert.equal(questions[3].problem, '');
  assert.deepEqual(questions[3].answers, [0, 2]);
});

test('"Đáp án: B" và phần giải thích sau dấu => được tách ra, không lộ trong phương án', async () => {
  const { questions } = await read(
    'Câu 1: Công cụ mã hoá ổ đĩa?', 'A. Defender', '**B. Bitlocker** => mã hoá toàn bộ ổ đĩa', 'C. Word', 'D. Excel',
    'Câu 2: Thủ đô?', 'A. Huế', 'B. Hà Nội', 'C. Vinh', 'D. Đà Lạt', 'Đáp án: B', 'Giải thích: học lại Địa lý'
  );
  assert.deepEqual(questions.map((question) => [question.options[1].text, question.answers.join(), question.explain]),
    [['Bitlocker', '1', 'Bitlocker: mã hoá toàn bộ ổ đĩa'], ['Hà Nội', '1', 'học lại Địa lý']]);
});

test('hình trong câu hỏi, câu lặp lại', async () => {
  const file = await readDocx(docx(['Câu 1: Biểu tượng này là gì? [hình]', '**A. Word**', 'B. Excel', 'C. Paint', 'D. Zalo', 'Câu 2: Giống nhau?', 'A. x', '**B. y**', 'C. z', 'D. t', 'Câu 3: GIỐNG NHAU ?', '**A. y**', 'B. x', 'C. z', 'D. t']));
  const { questions } = parseLines(file.lines);
  assert.equal(questions[0].image, 'rId5');
  const image = await file.image('rId5');
  assert.deepEqual([Buffer.from(image.bytes).toString(), image.type], ['PNG', 'image/png']);
  assert.deepEqual(questions.map((question) => Boolean(question.repeat)), [false, false, true]);
  assert(!questions[1].problem);
});

test('file không phải Word thì báo dễ hiểu', async () => {
  await assert.rejects(readDocx(new TextEncoder().encode('không phải word, chỉ là chữ thường').buffer), /không phải Word/);
});
