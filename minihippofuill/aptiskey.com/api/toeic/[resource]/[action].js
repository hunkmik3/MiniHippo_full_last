import { deleteClass, listClasses, saveClass } from '../../../server/api/toeic/classes.js';
import { deleteStudent, listStudents, saveStudent } from '../../../server/api/toeic/students.js';
import { deleteContent, getContent, listContents, saveContent } from '../../../server/api/toeic/contents.js';
import { classProgress, deleteAssignment, saveAssignments } from '../../../server/api/toeic/assignments.js';
import {
  home, openExercise, openVocab, reviewResult, saveGame, submitExercise
} from '../../../server/api/toeic/learn.js';

const handlers = {
  classes: { list: listClasses, save: saveClass, delete: deleteClass, progress: classProgress },
  students: { list: listStudents, save: saveStudent, delete: deleteStudent },
  contents: { list: listContents, get: getContent, save: saveContent, delete: deleteContent },
  assignments: { save: saveAssignments, delete: deleteAssignment },
  learn: { home, exercise: openExercise, submit: submitExercise, review: reviewResult, vocab: openVocab, game: saveGame }
};

export default async function handler(req, res) {
  const resource = String(req.query?.resource || '').toLowerCase();
  const action = String(req.query?.action || '').toLowerCase();
  const group = Object.hasOwn(handlers, resource) ? handlers[resource] : {};
  if (!Object.hasOwn(group, action)) return res.status(404).json({ error: 'Không tìm thấy API TOEIC' });
  return group[action](req, res);
}
