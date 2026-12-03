import mongoose from 'mongoose';
import { Badge, LearningDay, LearningStreak, UserBadge } from '../models/LearnerSignals';
import { NotificationPreference } from '../models/Community';

export const BADGE_DEFINITIONS = [
  { key: 'first-course-completed', title: 'Course Finisher', description: 'Completed your first course.', icon: '🎓' },
  { key: 'seven-day-streak', title: 'Seven Day Streak', description: 'Learned on seven consecutive local calendar days.', icon: '🔥' },
  { key: 'perfect-quiz', title: 'Perfect Score', description: 'Earned 100% on a quiz.', icon: '💯' },
];

export async function ensureBadgeDefinitions() {
  await Promise.all(BADGE_DEFINITIONS.map(b => Badge.updateOne({ key: b.key }, { $set: b }, { upsert: true })));
}

function dateInZone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type: string) => parts.find(p => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
const dayNumber = (s: string) => Math.floor(Date.parse(`${s}T00:00:00Z`) / 86400000);

export async function recalculateStreak(userId: string, now = new Date()) {
  const pref = await NotificationPreference.findOne({ user: userId }).select('timezone').lean();
  const timezone = pref?.timezone || 'UTC';
  const today = dateInZone(now, timezone);
  const days = await LearningDay.find({ user: userId }).sort({ localDate: 1 }).select('localDate').lean();
  const dates = [...new Set(days.map(d => d.localDate))];
  let longest = 0, run = 0, previous = -2;
  for (const date of dates) {
    const n = dayNumber(date);
    run = n === previous + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = n;
  }
  let current = 0;
  const todayNo = dayNumber(today), last = dates.at(-1);
  if (last && todayNo - dayNumber(last) <= 1) {
    current = 1;
    for (let i = dates.length - 1; i > 0 && dayNumber(dates[i]) - dayNumber(dates[i - 1]) === 1; i--) current++;
  }
  const streak = await LearningStreak.findOneAndUpdate({ user: userId }, { $set: { user: userId, currentDays: current, longestDays: longest, lastActiveDate: last, calculatedAt: now } }, { upsert: true, new: true });
  if (longest >= 7) await awardBadge(userId, 'seven-day-streak');
  return streak;
}

export async function awardBadge(userId: string, key: string, context?: unknown) {
  const badge = await Badge.findOne({ key });
  if (!badge) return null;
  try { return await UserBadge.create({ user: userId, badge: badge._id, context }); }
  catch (error) { if ((error as { code?: number }).code === 11000) return UserBadge.findOne({ user: userId, badge: badge._id }); throw error; }
}

export async function recordLearningActivity(userId: string, source: string, occurredAt = new Date()) {
  const pref = await NotificationPreference.findOne({ user: userId }).select('timezone').lean();
  const timezone = pref?.timezone || 'UTC';
  const localDate = dateInZone(occurredAt, timezone);
  try { await LearningDay.updateOne({ user: userId, localDate }, { $setOnInsert: { user: userId, localDate, timezone }, $addToSet: { sources: source } }, { upsert: true }); }
  catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  return recalculateStreak(userId, occurredAt);
}

export async function studentLearningSummary(userId: string) {
  await recalculateStreak(userId);
  const [streak, badges] = await Promise.all([
    LearningStreak.findOne({ user: userId }).lean(),
    UserBadge.find({ user: userId }).populate('badge', 'key title description icon').sort({ earnedAt: -1 }).lean(),
  ]);
  return { currentStreak: streak?.currentDays || 0, longestStreak: streak?.longestDays || 0, badges: badges.map(b => ({ ...((b.badge as unknown as Record<string, unknown>) || {}), earnedAt: b.earnedAt })) };
}

export async function awardCourseCompletion(userId: string, courseId: string) {
  const count = await mongoose.model('Enrollment').countDocuments({ student: userId, completedAt: { $ne: null } });
  if (count > 0) await awardBadge(userId, 'first-course-completed', { courseId });
}

export async function awardPerfectQuiz(userId: string, quizId: string) {
  await awardBadge(userId, 'perfect-quiz', { quizId });
}
