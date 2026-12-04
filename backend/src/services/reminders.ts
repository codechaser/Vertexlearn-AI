import { Assignment, AssignmentSubmission } from '../models/Learning';
import { Enrollment } from '../models/Enrollment';
import { Notification, NotificationPreference } from '../models/Community';
import { StudyPlan } from '../models/AI';
import { User } from '../models/User';
import { dispatchNotificationEmail, notifyUsers } from './platformEvents';
import { emailAvailable } from './email';

const localParts = (date: Date, timezone: string) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).formatToParts(date).filter(x => x.type !== 'literal').map(x => [x.type, x.value]));
const localDateKey = (date: Date, timezone: string) => {
  const p = localParts(date, timezone);
  return `${p.year}-${p.month}-${p.day}`;
};
const dueLabel = (date: Date, timezone: string) => {
  try { return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(date); }
  catch { return date.toISOString(); }
};

export async function runReminderCycle(now = new Date()) {
  let created = 0;
  const dueBefore = new Date(now.getTime() + 24 * 60 * 60_000);
  const baseFilter = { deadline: { $gt: now, $lte: dueBefore } };
  let cursor: { deadline: Date; id: unknown } | undefined;
  while (true) {
    const filter = cursor ? { $and: [baseFilter, { $or: [{ deadline: { $gt: cursor.deadline } }, { deadline: cursor.deadline, _id: { $gt: cursor.id } }] }] } : baseFilter;
    const assignments = await Assignment.find(filter).sort({ deadline: 1, _id: 1 }).limit(100).populate('course', 'title').lean();
    if (!assignments.length) break;
    const assignmentIds = assignments.map(a => a._id);
    const courseIds = [...new Set(assignments.map(a => String(a.course?._id)).filter(Boolean))];
    const [enrollments, submissions] = await Promise.all([
      courseIds.length ? Enrollment.find({ course: { $in: courseIds } }).select('student course').lean() : [],
      AssignmentSubmission.find({ assignment: { $in: assignmentIds } }).select('assignment student').lean(),
    ]);
    const submitted = new Set(submissions.map(s => `${s.assignment}:${s.student}`));
    const enrollmentMap = new Map<string, string[]>();
    for (const enrollment of enrollments) {
      const key = String(enrollment.course);
      enrollmentMap.set(key, [...(enrollmentMap.get(key) || []), String(enrollment.student)]);
    }
    const studentIds = [...new Set(enrollments.map(e => String(e.student)))];
    const [activeUsers, userPreferences] = await Promise.all([
      studentIds.length ? User.find({ _id: { $in: studentIds }, active: true, role: 'STUDENT' }).select('_id').lean() : [],
      studentIds.length ? NotificationPreference.find({ user: { $in: studentIds } }).select('user timezone').lean() : [],
    ]);
    const activeStudents = new Set(activeUsers.map(u => String(u._id)));
    const timezoneByUser = new Map(userPreferences.map(p => [String(p.user), p.timezone || 'UTC']));
    for (const assignment of assignments) {
      const course = assignment.course as any;
      if (!course?._id) continue;
      const remaining = assignment.deadline.getTime() - now.getTime();
      const reminderKind = remaining <= 60 * 60_000 ? '1h' : '24h';
      for (const studentId of enrollmentMap.get(String(course._id)) || []) {
        if (assignment.assignedStudents?.length && !assignment.assignedStudents.some(id => String(id) === studentId)) continue;
        if (!activeStudents.has(studentId) || submitted.has(`${assignment._id}:${studentId}`)) continue;
        const notificationKey = `assignment:${assignment._id}:${reminderKind}:${studentId}`;
        const before = await Notification.exists({ dedupeKey: notificationKey });
        await notifyUsers([studentId], {
          type: 'ASSIGNMENT',
          title: `Assignment due ${reminderKind === '1h' ? 'soon' : 'within 24 hours'}: ${assignment.title}`,
          body: `Your assignment for ${course.title} is due ${dueLabel(assignment.deadline, timezoneByUser.get(studentId) || 'UTC')} (${timezoneByUser.get(studentId) || 'UTC'}). Submit your work before the deadline.`,
          url: `/courses/${course._id}/work`,
          metadata: { assignmentId: String(assignment._id), courseId: String(course._id), deadline: assignment.deadline.toISOString(), reminderKind },
          dedupeKey: `assignment:${assignment._id}:${reminderKind}`,
        });
        if (!before && await Notification.exists({ dedupeKey: notificationKey })) created++;
      }
    }
    const last = assignments[assignments.length - 1];
    cursor = { deadline: last.deadline, id: last._id };
    if (assignments.length < 100) break;
  }

  const reminderPrefs = await NotificationPreference.find({ studyReminders: true }).lean();
  const studyUsers = [...new Set(reminderPrefs.map(p => String(p.user)))];
  const [active, plans] = await Promise.all([
    studyUsers.length ? User.find({ _id: { $in: studyUsers }, active: true, role: 'STUDENT' }).select('_id') : [],
    studyUsers.length ? StudyPlan.find({ user: { $in: studyUsers }, tasks: { $elemMatch: { completedAt: { $exists: false } } } }).lean() : [],
  ]);
  const activeIds = new Set(active.map(u => String(u._id)));
  const plansByUser = new Map(plans.map(p => [String(p.user), p]));
  for (const preference of reminderPrefs) {
    const userId = String(preference.user);
    if (!activeIds.has(userId) || (preference.types?.length && !preference.types.includes('STUDY_REMINDER'))) continue;
    let parts: Record<string, string>;
    try { parts = localParts(now, preference.timezone || 'UTC'); } catch { continue; }
    const currentClock = `${parts.hour}:${parts.minute}`;
    if (currentClock < preference.studyReminderTime) continue;
    const day = `${parts.year}-${parts.month}-${parts.day}`;
    const plan = plansByUser.get(userId);
    const tasks = (plan?.tasks || []).filter((task: any) => !task.completedAt && localDateKey(new Date(task.day), preference.timezone || 'UTC') === day);
    if (!tasks.length) continue;
    const dedupeKey = `study:${day}`;
    const before = await Notification.exists({ dedupeKey: `${dedupeKey}:${userId}` });
    await notifyUsers([userId], {
      type: 'STUDY_REMINDER',
      title: 'Your study plan is ready for today',
      body: `You have ${tasks.length} incomplete study task${tasks.length === 1 ? '' : 's'} today. Start with: ${tasks[0].title}`,
      url: '/study-plan',
      metadata: { day, pendingTasks: tasks.length, timezone: preference.timezone || 'UTC' },
      dedupeKey,
    });
    if (!before && await Notification.exists({ dedupeKey: `${dedupeKey}:${userId}` })) created++;
  }

  const pendingEmails = emailAvailable() ? await Notification.find({
    emailRequested: true,
    emailAttempts: { $lt: 5 },
    $or: [
      { emailStatus: 'PENDING' },
      { emailStatus: 'FAILED', $or: [{ emailNextAttemptAt: null }, { emailNextAttemptAt: { $lte: now } }] },
      { emailStatus: 'SENDING', emailLeaseUntil: { $lte: now } },
    ],
  }).sort({ createdAt: 1 }).limit(100).select('_id').lean() : [];
  for (const item of pendingEmails) await dispatchNotificationEmail(String(item._id), now);
  return { created, pendingEmails: pendingEmails.length };
}

let scheduler: NodeJS.Timeout | undefined;
export function startReminderScheduler(intervalMs = 60_000) {
  if (scheduler) return scheduler;
  const run = () => {
    void runReminderCycle().catch(error => console.error('Reminder scheduler cycle failed', { name: error instanceof Error ? error.name : 'UnknownError' }));
    void import('./analyticsActivity').then(({ rollupDailyActiveUsers }) => rollupDailyActiveUsers(new Date(Date.now() - 2 * 86400000))).catch(error => console.error('DAU rollup failed', { name: error instanceof Error ? error.name : 'UnknownError' }));
  };
  run();
  scheduler = setInterval(run, intervalMs);
  scheduler.unref?.();
  return scheduler;
}
export function stopReminderScheduler() {
  if (scheduler) clearInterval(scheduler);
  scheduler = undefined;
}
