// ===================================================================
// Bài Writing/Speaking của Lớp Học (buổi 4–7) ở dạng "đề" mà API chấm của đối tác đọc được.
//
// Nội dung buổi nằm ở practice_sets (session_content) dạng nhiều trang, còn đối tác chỉ
// hiểu đề Aptis (questions1..4 / pages[]). File này đổi 1 buổi thành 1 hoặc nhiều đề:
//   - Writing: mỗi đề đúng khuôn chuẩn (Part 1 = 5 câu, Part 2 = 1, Part 3 = 3, 1 cặp email).
//     Buổi có nhiều câu hơn thì tách thành nhiều đề; gộp vào 1 đề là đối tác báo thiếu ngữ cảnh.
//   - Speaking: mỗi Part 1 đề.
// Đối tác lấy đề qua /api/lessons/demo-catalog + demo-lesson + demo-set (server/api/demo),
// aiGradingJobs.js dùng cùng hàm này để ghép câu trả lời với mã câu → hai bên luôn khớp.
// ===================================================================
import { selectFrom } from './supabase.js';

export const AI_SESSION_NUMBERS = [4, 5, 6, 7];
const BANDS = ['B1', 'B2'];
const CONTENT_TTL_MS = 60 * 1000;
const PLACEHOLDER_TOPICS = new Set(['', 'TOPIC']);

// Đề không ghi chủ đề câu lạc bộ thì dùng tên này (đối tác cần có chủ đề mới nhận xét Part 1–3).
const DEFAULT_CLUB = 'MINI HIPPO CLUB';
// Lời hướng dẫn từng Part, giống các đề Writing ôn thi. Thiếu phần này đối tác báo
// "ngữ cảnh chưa đầy đủ" và không nhận xét Part 1–3.
const WRITING_RULES = {
  1: (count) => `Hãy nhận xét ${count} câu trả lời ngắn sau theo khung Aptis, yêu cầu mỗi câu trả lời 1-10 từ, đơn giản, viết hoa chữ đầu và có dấu chấm cuối câu. Mỗi câu hỏi là một câu hỏi độc lập, đề đã đầy đủ.`,
  2: (count) => `Hãy nhận xét ${count} câu trả lời sau theo khung Aptis, độ dài mỗi câu 20-45 từ. Mỗi câu hỏi là một câu hỏi độc lập, đề đã đầy đủ.`,
  3: (count) => `Hãy nhận xét ${count} câu trả lời sau trong phòng chat của câu lạc bộ theo khung Aptis, độ dài mỗi câu 30-60 từ. Mỗi câu hỏi là một câu hỏi độc lập, đề đã đầy đủ.`,
  4: () => 'Hãy nhận xét 2 email sau theo khung Aptis, độ dài 50-75 từ cho email 1 và 120-225 từ cho email 2.'
};

const DEFAULT_INTROS = {
  1: "Part One. In this part, I'm going to ask you some short questions about yourself and your interests. You will have 30 seconds to reply to each question.",
  2: "Part Two. In this part I'm going to ask you to describe a picture. Then I will ask you some questions about it. You will have 45 seconds for each response.",
  3: "Part Three. In this part I'm going to ask you to compare two pictures and I will then ask you some questions about them. You will have 45 seconds for each response.",
  4: "Part Four. In this part I'm going to show you a picture and ask you three questions. You will have two minutes to answer."
};

export function isAiSession(band, sessionNumber) {
  return BANDS.includes(String(band || '').toUpperCase()) && AI_SESSION_NUMBERS.includes(Number(sessionNumber));
}

// Mã đề cố định theo band + buổi + kỹ năng + thứ tự (dạng UUID như các đề khác).
function itemId(band, sessionNumber, skill, index) {
  const session = String(sessionNumber).padStart(3, '0');
  return `c1a55000-00${band.toLowerCase()}-4${session}-8${skill === 'speaking' ? '1' : '0'}${String(index).padStart(2, '0')}-000000000000`;
}

export function parseClassItemId(id) {
  const match = String(id || '').match(/^c1a55000-00(b[12])-4(\d{3})-8([01])(\d{2})-000000000000$/);
  if (!match) return null;
  const [, band, session, skill, index] = match;
  const parsed = {
    band: band.toUpperCase(), sessionNumber: Number(session),
    skill: skill === '1' ? 'speaking' : 'writing', index: Number(index)
  };
  return isAiSession(parsed.band, parsed.sessionNumber) ? parsed : null;
}

// ---------- Khoá câu trả lời: PHẢI giống js/buoi_hoc.js ----------

// normalizeAnswerKeySegment + buildCustomAnswerKey
function segment(value, fallback) {
  const clean = String(value || fallback || 'answer').trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return clean || String(fallback || 'answer');
}

function scopedKey(type, pageIndex, rawKey, fallback) {
  const scope = `${segment(type, 'page')}-${pageIndex}`;
  const raw = String(rawKey || '').trim();
  return raw.startsWith(`${scope}__`) ? raw : `${scope}__${segment(raw, fallback)}`;
}

const SPEAKING_TYPES = ['speaking-intro', 'speaking-audio-q', 'speaking-q', 'speaking-image'];

// getSpeakingRecordingKey
function speakingKeys(pages) {
  const speaking = pages.map((page, pageIndex) => ({ page, pageIndex }))
    .filter(({ page }) => SPEAKING_TYPES.includes(page?.type));
  const raw = speaking.map(({ page, pageIndex }) => (page.type === 'speaking-audio-q'
    ? scopedKey(page.type, pageIndex, page.data?.key, `sp_${pageIndex + 1}`)
    : String(page.data?.key || '').trim()));
  return new Map(speaking.map(({ page, pageIndex }, order) => {
    if (!raw[order]) return [pageIndex, `sp-${pageIndex}`];
    const duplicated = raw.filter((key) => key === raw[order]).length > 1;
    return [pageIndex, duplicated ? `${raw[order]}-${page.displayIdx ?? order}` : raw[order]];
  }));
}

// ---------- Trang của buổi → đề ----------

function plain(value) {
  return String(value || '').replace(/<\/?[a-z][^>]*>/gi, '').replace(/\u00a0/g, ' ').trim();
}

function topicOf(page) {
  const topic = plain(page?.data?.topic);
  return PLACEHOLDER_TOPICS.has(topic.toUpperCase()) ? '' : topic;
}

function emailPair(page, pageIndex) {
  const emails = (Array.isArray(page.data?.emails) ? page.data.emails : []).filter((item) => item && typeof item === 'object');
  const used = new Set();
  return emails.slice(0, 2).map((email, index) => {
    // Email ngắn (≤ 75 từ) là question4_1, email dài là question4_2: đối tác giới hạn số từ theo mã này.
    let code = Number(email.maxWords) > 75 ? 'question4_2' : 'question4_1';
    if (used.has(code)) code = code === 'question4_1' ? 'question4_2' : 'question4_1';
    used.add(code);
    return {
      code, label: `Email ${index + 1}`, prompt: String(email.label || ''),
      key: scopedKey(page.type, pageIndex, email.key, `q4_${index + 1}`)
    };
  });
}

// Số câu mỗi Part trong một đề chuẩn.
const PART_SIZE = { 1: 5, 2: 1, 3: 3 };

// 9 câu Part 1 → [câu 1–5], [câu 5–9]: nhóm cuối mượn câu của nhóm trước cho đủ số câu chuẩn.
// Câu mượn (borrowed) chỉ để đề đủ khuôn, không lấy nhận xét lần hai.
function splitPart(part, list) {
  const size = PART_SIZE[part];
  const groups = [];
  for (let start = 0; start < list.length; start += size) {
    const from = Math.max(0, Math.min(start, list.length - size));
    const own = [start + 1, Math.min(start + size, list.length)];
    groups.push({
      range: list.length > size ? `câu ${own[0] === own[1] ? own[0] : own.join('–')}` : '',
      questions: list.slice(from, from + size).map((item, offset) => ({
        ...item,
        label: `Part ${part} câu ${from + offset + 1}`,
        code: part === 2 ? 'question2' : `question${part}_${offset + 1}`,
        ...(from + offset < start ? { borrowed: true } : {})
      }))
    });
  }
  return groups;
}

function buildWritingItems(pages) {
  const lists = { part1: [], part2: [], part3: [] };
  const emails = [];
  const PART_OF = {
    'writing-short': ['part1', 'q'], 'writing-sentences': ['part2', 'q2_'], 'writing-chat': ['part3', 'q3_']
  };
  pages.forEach((page, pageIndex) => {
    const [part, fallback] = PART_OF[page?.type] || [];
    if (part) {
      (Array.isArray(page.data?.questions) ? page.data.questions : []).forEach((question, index) => {
        if (!question || typeof question !== 'object') return;
        lists[part].push({
          prompt: String(question.prompt || ''),
          key: scopedKey(page.type, pageIndex, question.key, `${fallback}${index + 1}`)
        });
      });
    } else if (page?.type === 'writing-email') {
      const pair = emailPair(page, pageIndex);
      if (pair.length) emails.push({ page, pair });
    }
  });

  const groups = [1, 2, 3].map((part) => splitPart(part, lists[`part${part}`]));
  const firstTopic = topicOf(pages.find((page) => String(page?.type || '').startsWith('writing-') && topicOf(page)));

  const toItem = (index) => {
    const email = emails[index];
    const questions = [...groups.flatMap((list) => list[index]?.questions || []), ...(email?.pair || [])];
    const dict = (pattern) => Object.fromEntries(questions.filter((item) => pattern.test(item.code))
      .map((item) => [item.code, plain(item.prompt)]));
    const club = (email && topicOf(email.page)) || firstTopic || DEFAULT_CLUB;
    const blanks = (pattern) => Object.fromEntries(questions.filter((item) => pattern.test(item.code))
      .map((item) => [item.code === 'question2' ? item.code : `${item.code}_answer`, '']));
    const rules = Object.fromEntries([1, 2, 3, 4].map((part) => {
      const count = questions.filter((item) => item.code.startsWith(`question${part}`)).length;
      return [`promptText_question${part}`, count
        ? `Người này đang là thành viên của câu lạc bộ ${club}. ${WRITING_RULES[part](count)}\n\n` : ''];
    }));
    const emailPrompt = (code) => plain(questions.find((item) => item.code === code)?.prompt);
    return {
      skill: 'writing',
      questions,
      // Part bị tách ra nhiều đề → ghi rõ đề này nhận xét câu nào.
      partLabels: Object.fromEntries(groups.flatMap((list, at) => (list[index]?.range ? [[at + 1, list[index].range]] : []))),
      data: {
        club_name: club,
        questions1: dict(/^question1_/),
        questions1_answer: blanks(/^question1_/),
        questions2: dict(/^question2/),
        questions2_answer: blanks(/^question2/),
        questions3: dict(/^question3_/),
        questions3_answer: blanks(/^question3_/),
        questions4_main: email
          ? [email.page.data.topicInstruction, email.page.data.contextText].map(plain).filter(Boolean).join('\n\n') : '',
        question4_1_text: emailPrompt('question4_1'),
        question4_2_text: emailPrompt('question4_2'),
        question4_1_text_answer: '',
        question4_2_text_answer: '',
        ...rules
      }
    };
  };
  const count = Math.max(emails.length, ...groups.map((list) => list.length));
  const items = Array.from({ length: count }, (_, index) => toItem(index));
  // Bài gửi AI trước 2/1/2027 gộp mọi câu vào đề đầu tiên. Giữ mã câu kiểu đó để vẫn đọc được
  // kết quả của các bài học viên chưa mở lại (đối tác lưu 90 ngày → bỏ được từ tháng 4/2027).
  if (items.length) {
    const codes = new Set(items[0].questions.map((item) => item.code));
    items[0].mergedQuestions = [1, 2, 3].flatMap((part) => lists[`part${part}`].map((item, index, list) => ({
      ...item, label: `Part ${part} câu ${index + 1}`, code: part === 2 && list.length === 1 ? 'question2' : `question${part}_${index + 1}`
    }))).filter((item) => !codes.has(item.code));
  }
  return items;
}

function partNumber(...labels) {
  for (const label of labels) {
    const match = String(label || '').match(/\bpart\s*([1-4])\b/i);
    if (match) return Number(match[1]);
  }
  return null;
}

// Ảnh mẫu của trình soạn (placeholder) không phải ảnh đề. Đường dẫn tương đối → URL đầy đủ.
function realImages(...lists) {
  const { GITHUB_OWNER: owner, GITHUB_REPO: repo, GITHUB_BRANCH: branch } = process.env;
  const urls = lists.flat().map((url) => String(url || '').trim())
    .filter((url) => url && !/placeholder/i.test(url))
    .map((url) => (/^https?:\/\//i.test(url) ? url
      : `https://raw.githubusercontent.com/${owner}/${repo}/${branch || 'main'}/minihippofuill/aptiskey.com/${url.replace(/^\/+/, '')}`));
  return [...new Set(urls)];
}

function buildSpeakingItems(pages) {
  const keys = speakingKeys(pages);
  const groups = [];
  pages.forEach((page, pageIndex) => {
    if (!keys.has(pageIndex)) return;
    if (page.type === 'speaking-intro' || !groups.length) {
      groups.push({ intro: null, questions: [] });
    }
    const group = groups.at(-1);
    if (page.type === 'speaking-intro') group.intro = { page, key: keys.get(pageIndex) };
    else group.questions.push({ page, key: keys.get(pageIndex) });
  });

  const byPart = new Map();
  groups.filter((group) => group.questions.length).forEach((group) => {
    const intro = group.intro?.page;
    // Nhãn ở câu hỏi đáng tin hơn nhãn trang giới thiệu (trang mẫu hay để "Part 1").
    const part = partNumber(...group.questions.map(({ page }) => page.partLabel || page.data?.partLabel),
      intro?.partLabel, intro?.data?.partLabel) || 1;
    if (!byPart.has(part)) byPart.set(part, []);
    byPart.get(part).push(group);
  });

  return [...byPart].map(([part, list]) => {
    const questions = [];
    const itemPages = list.map((group, pageNumber) => {
      const intro = group.intro?.page;
      const images = realImages(intro?.data?.images || [], ...group.questions.map(({ page }) => page.data?.images || []));
      const introText = plain(intro?.data?.introText);
      if (group.intro && images.length && part > 1) {
        questions.push({
          code: `pages.${pageNumber}.picture`, key: group.intro.key, label: 'Mô tả tranh',
          prompt: String(intro.data?.introText || '')
        });
      }
      group.questions.forEach(({ page, key }, index) => questions.push({
        code: `pages.${pageNumber}.${index}`, key, label: `Câu ${index + 1}`, prompt: String(page.data?.prompt || '')
      }));
      return {
        introText: introText.length > 40 ? introText : DEFAULT_INTROS[part],
        questions: group.questions.map(({ page }) => ({ prompt: plain(page.data?.prompt) })),
        ...(part === 3 && images.length ? { leftImageUrl: images[0], rightImageUrl: images[1] || images[0] } : {}),
        ...(part !== 3 && images.length ? { imageUrl: images[0] } : {})
      };
    });
    return { skill: 'speaking', part, questions, data: { part, pages: itemPages, __practice_type: 'speaking_cauhoi' } };
  });
}

// → [{ id, slot, skill, title, questions: [{ code, key, prompt, label }], data }]
export function buildClassItems(band, sessionNumber, pages) {
  const list = Array.isArray(pages) ? pages : [];
  return [buildWritingItems(list), buildSpeakingItems(list)].flatMap((items) => items.map((item, index) => ({
    ...item,
    id: itemId(band, sessionNumber, item.skill, index + 1),
    slot: index ? `${item.skill}_${index + 1}` : item.skill,
    title: `Lớp học ${band} - Buổi ${sessionNumber} - ${item.skill === 'writing' ? 'Writing' : 'Speaking'}${item.part ? ` Part ${item.part}` : ''}${!item.part && index ? ` (${index + 1})` : ''}`
  })));
}

// ---------- Đọc từ database ----------

const SESSION_KEYS = BANDS.flatMap((band) => AI_SESSION_NUMBERS.map((number) => `${band}-${number}`));
let cache = { expiresAt: 0, value: null };

// Mọi đề của buổi 4–7, theo khoá 'B1-4'. Một buổi có nhiều bản ghi thì lấy bản sửa gần nhất
// (giống loadCustomSessionConfig ở js/buoi_hoc.js).
export async function loadAllClassItems() {
  if (cache.value && cache.expiresAt > Date.now()) return cache.value;
  const rows = await selectFrom('practice_sets', {
    columns: 'id,updated_at,created_at,session_key:data->>session_key,pages:data->session_config->pages',
    filters: [
      { column: 'data->>__practice_type', value: 'session_content' },
      { column: 'data->>session_key', operator: 'in', value: `(${SESSION_KEYS.join(',')})` }
    ]
  });
  const time = (row) => Date.parse(row.updated_at || row.created_at || 0) || 0;
  const value = new Map();
  (Array.isArray(rows) ? rows : []).sort((a, b) => time(b) - time(a)).forEach((row) => {
    const key = String(row.session_key || '').toUpperCase();
    if (value.has(key) || !SESSION_KEYS.includes(key)) return;
    const [band, number] = key.split('-');
    value.set(key, buildClassItems(band, Number(number), row.pages));
  });
  cache = { value, expiresAt: Date.now() + CONTENT_TTL_MS };
  return value;
}

export function clearClassItemsCache() {
  cache = { expiresAt: 0, value: null };
}

export async function loadClassItems(band, sessionNumber) {
  if (!isAiSession(band, sessionNumber)) return [];
  return (await loadAllClassItems()).get(`${String(band).toUpperCase()}-${Number(sessionNumber)}`) || [];
}

export async function findClassItem(id, skill) {
  const parsed = parseClassItemId(id);
  if (!parsed || parsed.skill !== skill) return null;
  return (await loadClassItems(parsed.band, parsed.sessionNumber)).find((item) => item.id === id) || null;
}
