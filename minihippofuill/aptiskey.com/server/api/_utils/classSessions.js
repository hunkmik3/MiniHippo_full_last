// ===================================================================
// Bài Writing/Speaking của Lớp Học (buổi 4–7) ở dạng "đề" mà API chấm của đối tác đọc được.
//
// Nội dung buổi nằm ở practice_sets (session_content) dạng nhiều trang, còn đối tác chỉ
// hiểu đề Aptis (questions1..4 / pages[]). File này đổi 1 buổi thành 1 hoặc nhiều đề:
//   - Writing: 1 đề; có 2 chủ đề email thì thêm 1 đề nữa (mỗi đề chỉ chứa được 1 cặp email).
//   - Speaking: mỗi Part 1 đề.
// Đối tác lấy đề qua /api/lessons/demo-catalog + demo-lesson + demo-set (server/api/demo),
// aiGradingJobs.js dùng cùng hàm này để ghép câu trả lời với mã câu → hai bên luôn khớp.
// ===================================================================
import { selectFrom } from './supabase.js';

export const AI_SESSION_NUMBERS = [4, 5, 6, 7];
const BANDS = ['B1', 'B2'];
const CONTENT_TTL_MS = 60 * 1000;
const PLACEHOLDER_TOPICS = new Set(['', 'TOPIC']);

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
  return `c1a55000-00${band.toLowerCase()}-4${session}-8${skill === 'speaking' ? '1' : '0'}0${index}-000000000000`;
}

export function parseClassItemId(id) {
  const match = String(id || '').match(/^c1a55000-00(b[12])-4(\d{3})-8([01])0([1-9])-000000000000$/);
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

  const numbered = (part, list) => list.map((item, index) => ({
    ...item,
    label: `Part ${part} câu ${index + 1}`,
    code: part === 2 && list.length === 1 ? 'question2' : `question${part}_${index + 1}`
  }));
  const first = [...numbered(1, lists.part1), ...numbered(2, lists.part2), ...numbered(3, lists.part3)];
  const firstTopic = topicOf(pages.find((page) => String(page?.type || '').startsWith('writing-') && topicOf(page)));

  const toItem = (questions, email) => {
    const dict = (pattern) => Object.fromEntries(questions.filter((item) => pattern.test(item.code))
      .map((item) => [item.code, plain(item.prompt)]));
    const emailPrompt = (code) => plain(questions.find((item) => item.code === code)?.prompt);
    return {
      skill: 'writing',
      questions,
      data: {
        club_name: (email && topicOf(email.page)) || firstTopic || 'CLUB',
        questions1: dict(/^question1_/),
        questions2: dict(/^question2/),
        questions3: dict(/^question3_/),
        questions4_main: email
          ? [email.page.data.topicInstruction, email.page.data.contextText].map(plain).filter(Boolean).join('\n\n') : '',
        question4_1_text: emailPrompt('question4_1'),
        question4_2_text: emailPrompt('question4_2')
      }
    };
  };
  if (!first.length && !emails.length) return [];
  return [
    toItem([...first, ...(emails[0]?.pair || [])], emails[0]),
    ...emails.slice(1).map((email) => toItem(email.pair, email))
  ];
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
