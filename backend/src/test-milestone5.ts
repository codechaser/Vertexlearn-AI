import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { app } from './app';
import { env } from './config/env';
import { User } from './models/User';
import { Course } from './models/Course';
import { Enrollment } from './models/Enrollment';
import { NotificationPreference } from './models/Community';
import { Badge, CourseStudentReview, CourseStudentReviewReport, DailyActiveUser, LearningDay, LearningStreak, UserActivityEvent, UserBadge } from './models/LearnerSignals';
import { awardBadge, awardCourseCompletion, ensureBadgeDefinitions, recordLearningActivity, recalculateStreak } from './services/learnerSignals';
import { historicalDau, recordAuthenticatedAction, rollupDailyActiveUsers } from './services/analyticsActivity';

async function main() {
  await mongoose.connect(env.MONGODB_URI);
  await Promise.all([Badge.init(), CourseStudentReview.init(), CourseStudentReviewReport.init(), UserActivityEvent.init(), DailyActiveUser.init(), LearningDay.init(), LearningStreak.init(), UserBadge.init()]);
  await ensureBadgeDefinitions();
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const request = (path: string, method = 'GET', token = '', body?: unknown) => fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = async (response: Response) => response.json() as Promise<any>;
  const stamp = randomUUID().slice(0, 9), users: string[] = [], courses: string[] = [], reports: string[] = [];
  let studentId = '', studentToken = '', otherToken = '', instructorId = '';
  try {
    async function register(prefix: string) {
      const response = await request('/auth/register', 'POST', '', { name: `${prefix} ${stamp}`, email: `${prefix.toLowerCase().replaceAll(' ', '-')}-${stamp}@example.test`, password: 'Milestone5Test123!' });
      assert.equal(response.status, 201);
      const data = (await json(response)).data; users.push(data.user.id); return data;
    }
    const student = await register('Signal Student'); studentId = student.user.id; studentToken = student.accessToken;
    const other = await register('Signal Other'); otherToken = other.accessToken;
    const instructorLogin = await request('/auth/login', 'POST', '', { email: 'maya@vertexlearn.local', password: 'Learn123!' });
    assert.equal(instructorLogin.status, 200); const instructor = (await json(instructorLogin)).data; instructorId = instructor.user.id;

    await NotificationPreference.updateOne({ user: studentId }, { $set: { user: studentId, timezone: 'America/New_York' } }, { upsert: true });
    // Dates straddle the 2026 spring DST change. Local dates remain consecutive despite the 23-hour day.
    for (let day = 5; day <= 14; day++) {
      const instant = new Date(Date.UTC(2026, 2, day, 16));
      await recordLearningActivity(studentId, 'completed-lecture', instant);
      if (day === 8) await recordLearningActivity(studentId, 'quiz-submitted', new Date(Date.UTC(2026, 2, 8, 4, 30))); await recordLearningActivity(studentId, 'quiz-submitted', new Date(Date.UTC(2026, 2, 8, 7, 30)));
    }
    const localDays = await LearningDay.find({ user: studentId }).sort({ localDate: 1 }).lean();
    assert.equal(localDays.length, 10, 'multiple qualifying actions on one local day produce one learning day');
    assert(localDays.some(x => x.localDate === '2026-03-07') && localDays.some(x => x.localDate === '2026-03-08'), 'timezone conversion crosses the DST boundary by local date');
    const streak = await recalculateStreak(studentId, new Date('2026-03-14T16:00:00.000Z'));
    assert.equal(streak.currentDays, 10); assert.equal(streak.longestDays, 10);
    const seven = await Badge.findOne({ key: 'seven-day-streak' }); assert(seven);
    await awardBadge(studentId, 'seven-day-streak'); await awardBadge(studentId, 'seven-day-streak');
    assert.equal(await UserBadge.countDocuments({ user: studentId, badge: seven._id }), 1, 'badge awards are unique');
    await awardBadge(studentId, 'perfect-quiz'); await awardBadge(studentId, 'first-course-completed');
    const missed = await recalculateStreak(studentId, new Date('2026-03-16T16:00:00.000Z'));
    assert.equal(missed.currentDays, 0, 'a missed local day ends the current streak'); assert.equal(missed.longestDays, 10);
    await NotificationPreference.updateOne({ user: studentId }, { $set: { timezone: 'Asia/Kolkata' } });
    await recordLearningActivity(studentId, 'lecture-completed', new Date('2026-03-15T00:30:00.000Z'));
    const changedZoneDay = await LearningDay.findOne({ user: studentId, localDate: '2026-03-15' }).lean();
    assert.equal(changedZoneDay?.timezone, 'Asia/Kolkata', 'a timezone change affects new dates without rewriting prior day records');

    const course = await Course.create({ title: `Review course ${stamp}`, description: 'A long enough description for a review workflow test.', category: 'Testing', instructor: instructorId, status: 'PUBLISHED', modules: [{ title: 'Basics', lectures: [{ title: 'Lesson', duration: 1 }] }] }); courses.push(String(course._id));
    await Enrollment.create({ student: studentId, course: course._id });
    await Enrollment.updateOne({ student: studentId, course: course._id }, { $set: { completedAt: new Date() } });
    await awardCourseCompletion(studentId, String(course._id)); await awardCourseCompletion(studentId, String(course._id));
    const firstCourseBadge = await Badge.findOne({ key: 'first-course-completed' }); assert(firstCourseBadge);
    assert.equal(await UserBadge.countDocuments({ user: studentId, badge: firstCourseBadge._id }), 1, 'first-course badge is awarded once for completed enrollment');
    assert.equal((await request(`/courses/${course._id}/reviews`, 'POST', '', { rating: 5, body: 'A good course' })).status, 401, 'review writes require authentication');
    let response = await request(`/courses/${course._id}/reviews`, 'POST', studentToken, { rating: 4, body: 'Clear and useful material.' });
    assert.equal(response.status, 201); const reviewId = (await json(response)).data.review._id;
    response = await request(`/courses/${course._id}/reviews`, 'POST', studentToken, { rating: 5, body: 'Duplicate review' }); assert.equal(response.status, 409);
    response = await request(`/courses/${course._id}/reviews/mine`, 'PUT', studentToken, { rating: 5, body: 'Edited after completing the lesson.' }); assert.equal(response.status, 200);
    const listing = await json(await request(`/courses/${course._id}/reviews`)); assert.equal(listing.data.reviewCount, 1); assert.equal(listing.data.rating, 5);
    const ownerAnalytics = await json(await request(`/instructor/courses/${course._id}/analytics`, 'GET', instructor.accessToken)); assert.equal(ownerAnalytics.data.rating, 5); assert.equal(ownerAnalytics.data.reviewCount, 1);
    assert.equal((await request(`/instructor/courses/${course._id}/analytics`, 'GET', studentToken)).status, 403, 'course rating analytics remain role protected');
    const catalog = await json(await request('/courses?minRating=4.5&search=' + encodeURIComponent(`Review course ${stamp}`))); const catalogCourse = catalog.data.courses.find((item: any) => String(item._id) === String(course._id)); assert(catalogCourse, 'catalog returns the rated test course alongside any prior test records'); assert.equal(catalogCourse.reviewCount, 1);
    response = await request(`/courses/${course._id}/reviews`, 'POST', instructor.accessToken, { rating: 5, body: 'I own this course.' }); assert.equal(response.status, 403, 'instructors cannot review their own course');
    const reportResponse = await request(`/courses/${course._id}/reviews/${reviewId}/report`, 'POST', otherToken, { reason: 'Please check this language.' }); assert.equal(reportResponse.status, 201);
    const adminLogin = await request('/auth/login', 'POST', '', { email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD }); assert.equal(adminLogin.status, 200); const adminToken = (await json(adminLogin)).data.accessToken;
    const reportList = await json(await request('/admin/course-review-reports', 'GET', adminToken)); const report = reportList.data.reports.find((x: any) => String(x.review?._id) === reviewId); assert(report); reports.push(String(report._id));
    assert.equal((await request(`/admin/course-review-reports/${report._id}`, 'PATCH', adminToken, { decision: 'RESOLVED', hideReview: true })).status, 200);
    const hiddenStats = await json(await request(`/courses/${course._id}/reviews`)); assert.equal(hiddenStats.data.reviewCount, 0, 'moderated reviews are excluded from aggregate ratings');

    const today = new Date(), day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    await recordAuthenticatedAction(studentId, 'POST', `/api/v1/courses/${course._id}/enroll`, today);
    await recordAuthenticatedAction(studentId, 'POST', `/api/v1/courses/${course._id}/enroll`, today);
    await recordAuthenticatedAction(other.user.id, 'PATCH', `/api/v1/notifications/preferences`, today);
    await recordAuthenticatedAction(studentId, 'PUT', `/api/v1/courses/${course._id}/enroll`, new Date(today.getTime() - 86400000));
    await rollupDailyActiveUsers(day);
    const row = await DailyActiveUser.findOne({ day }).lean(); assert(row);
    const expected = await UserActivityEvent.distinct('user', { day }); assert.equal(row.activeUsers, expected.length, 'multiple actions by a user count once per UTC day');
    await rollupDailyActiveUsers(day);
    assert.equal((await DailyActiveUser.findOne({ day }))?.activeUsers, expected.length, 'rollup is idempotent');
    const analytics = await historicalDau(7); assert.equal(analytics.dailyActiveUsers.length, 7); assert(analytics.earliestAvailableDate); assert(analytics.dailyActiveUsers.some(d => d._id === day.toISOString().slice(0, 10) && d.users === expected.length));
    console.log('Milestone 5 integration passed: timezone/DST learning days, streak expiry, badge uniqueness, review eligibility/edit/aggregation/moderation, and idempotent UTC DAU rollups.');
  } finally {
    await Promise.all([
      CourseStudentReview.deleteMany({ course: { $in: courses } }), CourseStudentReviewReport.deleteMany({ _id: { $in: reports } }),
      Enrollment.deleteMany({ student: { $in: users }, course: { $in: courses } }), Course.deleteMany({ _id: { $in: courses } }),
      LearningDay.deleteMany({ user: { $in: users } }), LearningStreak.deleteMany({ user: { $in: users } }), UserBadge.deleteMany({ user: { $in: users } }),
      UserActivityEvent.deleteMany({ user: { $in: users } }), NotificationPreference.deleteMany({ user: { $in: users } }), User.deleteMany({ _id: { $in: users } }),
    ]);
    server.close(); await mongoose.disconnect();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
