import createAssignment from '../../../server/api/vstep/assignments/create.js';
import listAssignments from '../../../server/api/vstep/assignments/list.js';
import assignClass from '../../../server/api/vstep/classes/assign.js';
import createClass from '../../../server/api/vstep/classes/create.js';
import deleteClass from '../../../server/api/vstep/classes/delete.js';
import listClasses from '../../../server/api/vstep/classes/list.js';
import myClasses from '../../../server/api/vstep/classes/my.js';
import syncClassAssignments from '../../../server/api/vstep/classes/sync-assignments.js';
import updateClass from '../../../server/api/vstep/classes/update.js';
import createContent from '../../../server/api/vstep/contents/create.js';
import removeContent from '../../../server/api/vstep/contents/delete.js';
import getContent from '../../../server/api/vstep/contents/get.js';
import listContents from '../../../server/api/vstep/contents/list.js';
import updateContent from '../../../server/api/vstep/contents/update.js';
import createResource from '../../../server/api/vstep/resources/create.js';
import listResources from '../../../server/api/vstep/resources/list.js';
import removeResult from '../../../server/api/vstep/results/delete.js';
import listResults from '../../../server/api/vstep/results/list.js';
import listMyResults from '../../../server/api/vstep/results/my-list.js';
import submitResult from '../../../server/api/vstep/results/submit.js';
import updateResult from '../../../server/api/vstep/results/update.js';
import gradeWriting from '../../../server/api/vstep/ai/grade-writing.js';
import gradeSpeaking from '../../../server/api/vstep/ai/grade-speaking.js';
import createStudent from '../../../server/api/vstep/students/create.js';
import listStudents from '../../../server/api/vstep/students/list.js';
import bulkImportStudents from '../../../server/api/vstep/students/bulk-import.js';
import updateStudent from '../../../server/api/vstep/students/update.js';
import deleteStudent from '../../../server/api/vstep/students/delete.js';
// Nhóm ôn khu Ôn thi: giao bộ đề + deadline theo từng nhóm.
import {
  listGroups, saveGroup, deleteGroup, updateMembers, assignContents, unassignContent, groupProgress
} from '../../../server/api/vstep/groups.js';
// API HỌC THỬ VSTEP cho web bán khoá (chỉ đọc, chặn bằng API key).
import demoVstepCatalog from '../../../server/api/demo/vstep_catalog.js';
import demoVstepContent from '../../../server/api/demo/vstep_content.js';

// Chấm AI (Grok reasoning + Whisper) có thể mất 60-120s/bài → nới maxDuration.
// Cần Vercel Pro để >60s; Hobby cap 60s.
export const config = { maxDuration: 300 };

const handlers = {
  demo: {
    catalog: demoVstepCatalog,
    content: demoVstepContent
  },
  ai: {
    'grade-writing': gradeWriting,
    grade_writing: gradeWriting,
    'grade-speaking': gradeSpeaking,
    grade_speaking: gradeSpeaking
  },
  assignments: {
    create: createAssignment,
    list: listAssignments
  },
  classes: {
    assign: assignClass,
    create: createClass,
    delete: deleteClass,
    list: listClasses,
    my: myClasses,
    'sync-assignments': syncClassAssignments,
    sync_assignments: syncClassAssignments,
    update: updateClass
  },
  groups: {
    list: listGroups,
    save: saveGroup,
    delete: deleteGroup,
    members: updateMembers,
    assign: assignContents,
    unassign: unassignContent,
    progress: groupProgress
  },
  contents: {
    create: createContent,
    delete: removeContent,
    get: getContent,
    list: listContents,
    update: updateContent
  },
  resources: {
    create: createResource,
    list: listResources
  },
  results: {
    delete: removeResult,
    list: listResults,
    'my-list': listMyResults,
    my_list: listMyResults,
    submit: submitResult,
    update: updateResult
  },
  students: {
    'bulk-import': bulkImportStudents,
    bulk_import: bulkImportStudents,
    create: createStudent,
    delete: deleteStudent,
    list: listStudents,
    update: updateStudent
  }
};

export default async function handler(req, res) {
  const resource = String(req.query?.resource || '').toLowerCase();
  const action = String(req.query?.action || '').toLowerCase();
  const resourceHandlers = handlers[resource];
  const fn = resourceHandlers && resourceHandlers[action];
  if (!fn) {
    return res.status(404).json({ error: 'Unknown vstep action' });
  }
  return fn(req, res);
}
