import {
  deleteBank, deleteQuestion, importQuestions, listBanks, listQuestions, saveBank, saveChapter, saveQuestion
} from '../../../server/api/tinhoc/banks.js';
import { deleteStudent, listStudents, saveStudent } from '../../../server/api/tinhoc/students.js';
import { chapter, history, home, ranking, reviewAttempt, start, submit } from '../../../server/api/tinhoc/learn.js';

const handlers = {
  banks: { list: listBanks, save: saveBank, delete: deleteBank },
  questions: { list: listQuestions, save: saveQuestion, delete: deleteQuestion, import: importQuestions, chapter: saveChapter },
  students: { list: listStudents, save: saveStudent, delete: deleteStudent },
  learn: { home, chapter, start, submit, review: reviewAttempt, history, ranking }
};

export default async function handler(req, res) {
  const resource = String(req.query?.resource || '').toLowerCase();
  const action = String(req.query?.action || '').toLowerCase();
  const group = Object.hasOwn(handlers, resource) ? handlers[resource] : {};
  if (!Object.hasOwn(group, action)) return res.status(404).json({ error: 'Không tìm thấy API Tin học' });
  return group[action](req, res);
}
