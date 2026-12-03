import { Enrollment } from '../models/Enrollment';
import { User } from '../models/User';
import { HttpError } from '../utils/http';

export async function validateCourseTargets(courseId: string, studentIds: string[]) {
  const uniqueIds = [...new Set(studentIds)];
  if (!uniqueIds.length) return [];
  const [enrolled, activeStudents] = await Promise.all([
    Enrollment.distinct('student', { course: courseId, student: { $in: uniqueIds } }),
    User.distinct('_id', { _id: { $in: uniqueIds }, active: true, role: 'STUDENT' }),
  ]);
  const enrolledIds = new Set(enrolled.map(String));
  const activeIds = new Set(activeStudents.map(String));
  if (uniqueIds.some(id => !enrolledIds.has(id) || !activeIds.has(id))) {
    throw new HttpError(400, 'Choose only active students enrolled in this course.');
  }
  return uniqueIds;
}

export async function enrolledCourseStudents(courseId: string) {
  const ids = await Enrollment.distinct('student', { course: courseId });
  return User.find({ _id: { $in: ids }, active: true, role: 'STUDENT' }).select('_id name email').sort({ name: 1 }).lean();
}

export async function targetRecipients(courseId: string, assignedStudents: unknown[] | undefined) {
  if (assignedStudents?.length) return assignedStudents.map(String);
  return (await Enrollment.distinct('student', { course: courseId })).map(String);
}

export function isTargetedToStudent(assignedStudents: unknown[] | undefined, studentId: string) {
  return !assignedStudents?.length || assignedStudents.some(id => String(id) === studentId);
}
