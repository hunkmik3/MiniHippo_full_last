// GET /api/lessons/demo-catalog?key=...            → toàn bộ cây nội dung Aptis
// GET /api/lessons/demo-catalog?key=...&skill=reading → chỉ 1 kỹ năng
//
// Web bán khoá cần 1 lần gọi là có đủ cây như menu trên Mini Hippo, thay vì gọi
// riêng từng part (part 1, 2, 4, 5...):
//
//   kỹ năng -> chế độ học (câu hỏi / bộ đề) -> nhóm (Part 1, Part 2 & 3...) -> bài
//
// Catalog chỉ chứa METADATA (id, tên, số bộ...) để dựng menu cho nhẹ. Mỗi bài có
// detailUrl -> gọi tiếp để lấy NỘI DUNG ĐẦY ĐỦ của bài đó.
//
// Chỉ chọn cột nhẹ, KHÔNG lấy cột `data` (chứa nguyên đề thi) để tiết kiệm băng
// thông Supabase.

import { selectFrom } from '../_utils/supabase.js';
import { loadAllClassItems } from '../_utils/classSessions.js';
import { demoGuard, cached, byTitle, logicalSetType } from './_shared.js';

// Cấu trúc bám đúng menu + nhãn cột đang hiển thị trên Mini Hippo
// (reading_question.html, listening_question.html, *_bode.html).
// source 'lesson' = bảng lessons (lọc theo part)
// source 'set'    = bảng practice_sets (lọc theo loại logic)
// page = trang giao diện thật tương ứng trong bộ demo_export/ -> embedUrl
const CATALOG = [
  {
    skill: 'reading',
    label: 'Reading',
    modes: [
      {
        mode: 'by_question',
        label: 'Học theo câu hỏi',
        groups: [
          { key: '1', label: 'Part 1', source: 'lesson', part: '1', page: 'reading_part1.html' },
          { key: '2', label: 'Part 2 & 3', source: 'lesson', part: '2', page: 'reading_part2.html' },
          { key: '4', label: 'Part 4', source: 'lesson', part: '4', page: 'reading_part4.html' },
          { key: '5', label: 'Part 5', source: 'lesson', part: '5', page: 'reading_part5.html' }
        ]
      },
      {
        mode: 'by_set',
        label: 'Học theo bộ đề',
        groups: [{ key: 'reading', label: 'Bộ đề Reading', source: 'set', type: 'reading', page: 'reading.html' }]
      }
    ]
  },
  {
    skill: 'listening',
    label: 'Listening',
    modes: [
      {
        mode: 'by_question',
        label: 'Học theo câu hỏi',
        groups: [
          { key: 'listening_1_13', label: 'Question 1 - 13', source: 'lesson', part: 'listening_1_13', page: 'listening_q1_13.html' },
          { key: 'listening_14', label: 'Question 14', source: 'lesson', part: 'listening_14', page: 'listening_q14.html' },
          { key: 'listening_15', label: 'Question 15', source: 'lesson', part: 'listening_15', page: 'listening_q15.html' },
          { key: 'listening_16_17', label: 'Question 16 & 17', source: 'lesson', part: 'listening_16_17', page: 'listening_q16_17.html' }
        ]
      },
      {
        mode: 'by_set',
        label: 'Học theo bộ đề',
        groups: [{ key: 'listening', label: 'Bộ đề Listening', source: 'set', type: 'listening', page: 'listening.html' }]
      }
    ]
  },
  {
    skill: 'writing',
    label: 'Writing',
    // Writing trên Mini Hippo chỉ có "học theo bộ đề", nội dung nằm ở bảng lessons.
    modes: [
      {
        mode: 'by_set',
        label: 'Học theo bộ đề',
        groups: [{ key: 'writing', label: 'Bộ đề Writing', source: 'lesson', part: 'writing', page: 'writing.html', param: 'file' }]
      }
    ]
  },
  {
    skill: 'speaking',
    label: 'Speaking',
    modes: [
      {
        mode: 'by_question',
        label: 'Học theo câu hỏi',
        groups: [{ key: 'speaking_cauhoi', label: 'Câu hỏi Speaking', source: 'set', type: 'speaking_cauhoi', page: 'speaking_part.html' }]
      },
      {
        mode: 'by_set',
        label: 'Học theo bộ đề',
        groups: [{ key: 'speaking', label: 'Bộ đề Speaking', source: 'set', type: 'speaking', page: 'speaking.html' }]
      }
    ]
  }
];

async function loadSources() {
  const [lessons, sets] = await Promise.all([
    selectFrom('lessons', {
      // file_path chỉ để dựng embedUrl của Writing (trang Writing mở theo tên file).
      columns: 'id,part,title,topic,num_sets,file_path,created_at',
      order: { column: 'created_at', asc: false }
    }),
    selectFrom('practice_sets', {
      // logical:data->>__practice_type chỉ bóc đúng 1 trường nhỏ, không kéo cả data.
      columns: 'id,title,type,description,duration_minutes,created_at,logical:data->>__practice_type',
      order: { column: 'created_at', asc: false }
    })
  ]);
  return {
    lessons: Array.isArray(lessons) ? lessons : [],
    sets: Array.isArray(sets) ? sets : []
  };
}

// Đường dẫn mở bài bằng giao diện thật, TƯƠNG ĐỐI so với thư mục demo_export/
// (vd <iframe src="/demo_export/{embedUrl}">). Writing mở theo tên file
// (js/writing/writingkey001.js -> writingkey001), các trang còn lại theo id.
function embedUrl(group, row) {
  if (group.param === 'file') {
    const fileKey = String(row.file_path || '').split('/').pop().replace(/\.js$/i, '');
    return fileKey ? `${group.page}?lesson=${encodeURIComponent(fileKey)}` : null;
  }
  return `${group.page}?${group.source === 'lesson' ? 'lesson' : 'set'}=${row.id}`;
}

function lessonItem(row, group) {
  return {
    id: row.id,
    title: row.title,
    topic: row.topic || null,
    numSets: row.num_sets || null,
    source: 'lesson',
    detailUrl: `/api/lessons/demo-lesson?id=${row.id}`,
    embedUrl: embedUrl(group, row)
  };
}

function setItem(row, group) {
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    durationMinutes: row.duration_minutes || null,
    source: 'set',
    detailUrl: `/api/practice_sets/demo-set?id=${row.id}`,
    embedUrl: embedUrl(group, row)
  };
}

// Bài Writing/Speaking buổi 4–7 của Lớp Học: hệ thống chấm AI của đối tác chỉ nhận đề có
// trong danh mục này. Không phải bài học thử → purpose 'grading' để web bán khoá bỏ qua.
async function classGroup(skill) {
  const items = [...(await loadAllClassItems()).values()].flat().filter((item) => item.skill === skill)
    .map((item) => ({
      id: item.id,
      title: item.title,
      ...(skill === 'writing'
        ? { topic: item.data.club_name, numSets: null, source: 'lesson', detailUrl: `/api/lessons/demo-lesson?id=${item.id}` }
        : { description: '', durationMinutes: null, source: 'set', detailUrl: `/api/practice_sets/demo-set?id=${item.id}` }),
      embedUrl: null
    }))
    .sort(byTitle);
  return { key: `lop_hoc_${skill}`, label: 'Lớp học (chỉ dùng để chấm AI)', purpose: 'grading', count: items.length, items };
}

// Lớp Học lỗi thì vẫn trả danh mục bài học như thường.
async function addClassGroups(skills) {
  await Promise.all(skills.filter((item) => ['writing', 'speaking'].includes(item.skill)).map(async (item) => {
    try {
      const group = await classGroup(item.skill);
      if (group.count) item.modes[0].groups.push(group);
    } catch (error) {
      console.error('demo catalog: không tải được đề Lớp Học', error);
    }
  }));
}

export default async function handler(req, res) {
  if (demoGuard(req, res).done) return;

  const skillFilter = String(req.query?.skill || '').trim().toLowerCase();

  try {
    const { lessons, sets } = await cached('aptis-catalog', 60 * 1000, loadSources);

    const skills = CATALOG
      .filter((skill) => !skillFilter || skill.skill === skillFilter)
      .map((skill) => ({
        skill: skill.skill,
        label: skill.label,
        modes: skill.modes.map((mode) => ({
          mode: mode.mode,
          label: mode.label,
          groups: mode.groups.map((group) => {
            // Bài học theo câu hỏi giữ thứ tự như lessons/list (mới nhất trước);
            // bộ đề xếp theo tên giống trang *_bode.html.
            const items = group.source === 'lesson'
              ? lessons
                .filter((row) => String(row.part) === group.part)
                .map((row) => lessonItem(row, group))
              : sets
                .filter((row) => logicalSetType(row) === group.type)
                .map((row) => setItem(row, group))
                .sort(byTitle);
            return {
              key: group.key,
              label: group.label,
              count: items.length,
              items
            };
          })
        }))
      }));

    await addClassGroups(skills);
    return res.status(200).json({ skills, generatedAt: new Date().toISOString() });
  } catch (error) {
    console.error('demo catalog error:', error);
    return res.status(500).json({ error: 'Không tải được danh mục bài học.' });
  }
}
