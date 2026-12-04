import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { app } from './app';
import { env } from './config/env';
import { envSchema } from './config/env';
import { User } from './models/User';
import { Course } from './models/Course';
import { Enrollment } from './models/Enrollment';
import { Assignment, AssignmentSubmission, LectureProgress } from './models/Learning';
import { Certificate } from './models/Certificate';
import { Notification, NotificationPreference, PlatformActivity } from './models/Community';
import { StudyPlan } from './models/AI';
import { storage } from './services/storage';
import { runReminderCycle } from './services/reminders';
import { dispatchNotificationEmail, notifyUsers } from './services/platformEvents';

async function main() {
  const productionEnv = { ...process.env, NODE_ENV: 'production', AI_CHAT_PROVIDER: 'gemini', MONGODB_URI: 'mongodb+srv://cluster.example/vertexlearn', CLIENT_URL: 'https://learn.example', JWT_ACCESS_SECRET: 'production-access-secret-at-least-32-characters', JWT_REFRESH_SECRET: 'production-refresh-secret-at-least-32-characters', STORAGE_DRIVER: 's3', S3_BUCKET: 'private-test-bucket', S3_REGION: 'auto', S3_ENDPOINT: '', SMTP_HOST: 'smtp.example', SMTP_FROM: 'VertexLearn <noreply@example.test>', SMTP_USER: '', SMTP_PASSWORD: '', EMAIL_DELIVERY_ENABLED: 'true', CODE_EXECUTION_ENABLED: 'true', GEMINI_API_KEY: 'test-gemini-key', CODE_RUNNER_URL: 'https://runner.internal.example', CODE_RUNNER_AUTH_TOKEN: 'test-runner-token', CODE_RUNNER_AUTH_USER: 'vertexlearn' };
  assert.equal(envSchema.safeParse({ ...productionEnv, JWT_ACCESS_SECRET: 'short' }).success, false, 'production rejects short JWT secrets');
  assert.equal(envSchema.safeParse({ ...productionEnv, JWT_REFRESH_SECRET: productionEnv.JWT_ACCESS_SECRET }).success, false, 'production requires distinct JWT secrets');
  assert.equal(envSchema.safeParse({ ...productionEnv, CLIENT_URL: 'http://localhost:5173' }).success, false, 'production rejects local origins');
  assert.equal(envSchema.safeParse({ ...productionEnv, CLIENT_URL: 'https://learn.example/path' }).success, false, 'production rejects non-origin CORS entries');
  assert.equal(envSchema.parse({}).AI_CHAT_PROVIDER, 'gemini', 'Gemini is the default provider');
  assert.equal(envSchema.parse({}).EMAIL_DELIVERY_ENABLED, false, 'optional email delivery defaults off');
  assert.equal(envSchema.parse({}).CODE_EXECUTION_ENABLED, false, 'code execution defaults off');
  assert.equal(envSchema.safeParse({ ...productionEnv, GEMINI_API_KEY: '' }).success, false, 'enabled production AI requires Gemini credentials for chat and embeddings');
  assert.equal(envSchema.safeParse({ ...productionEnv, AI_CHAT_PROVIDER: 'openai' }).success, false, 'other cloud providers are not accepted');
  assert.equal(envSchema.safeParse({ ...productionEnv, MONGODB_URI: 'mongodb://localhost/vertexlearn' }).success, false, 'production requires Atlas SRV');
  assert.equal(envSchema.safeParse({ ...productionEnv, STORAGE_DRIVER: 's3', S3_BUCKET: '' }).success, false, 'S3 requires a bucket');
  assert.equal(envSchema.safeParse({ ...productionEnv, SMTP_HOST: '' }).success, false, 'production requires SMTP when email delivery is enabled');
  assert.equal(envSchema.safeParse({ ...productionEnv, CODE_RUNNER_URL: 'http://runner.example' }).success, false, 'production requires an authenticated HTTPS runner');
  assert.equal(envSchema.safeParse({ ...productionEnv, CODE_RUNNER_AUTH_TOKEN: '' }).success, false, 'production requires runner authentication');
  assert.equal(envSchema.safeParse(productionEnv).success, true, 'valid production configuration is accepted');
  const phasedProduction = { ...productionEnv, EMAIL_DELIVERY_ENABLED: 'false', SMTP_HOST: '', SMTP_FROM: '', SMTP_USER: '', SMTP_PASSWORD: '', CODE_EXECUTION_ENABLED: 'false', CODE_RUNNER_URL: '', CODE_RUNNER_AUTH_TOKEN: '', CODE_RUNNER_AUTH_USER: '' };
  assert.equal(envSchema.safeParse(phasedProduction).success, true, 'production can start before SMTP and code runner are deployed');
  assert.equal(envSchema.safeParse({ ...productionEnv, S3_ENDPOINT: 'http://objects.example' }).success, false, 'production rejects insecure S3 endpoints');
  assert.equal(envSchema.safeParse({ ...productionEnv, S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com' }).success, true, 'Cloudflare R2 HTTPS endpoint is accepted by the S3 configuration');
  await mongoose.connect(env.MONGODB_URI);
  await Promise.all([Certificate.init(), Notification.init()]);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const request = (path: string, method = 'GET', token = '', body?: unknown) => fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = async (response: Response) => response.json() as Promise<any>;
  const stamp = randomUUID().slice(0, 8);
  const users: string[] = []; const courseIds: string[] = []; const assignmentIds: string[] = []; const keys: string[] = [];
  const originalPut = storage.putBuffer;
  let studentId = ''; let studentToken = ''; let otherToken = ''; let adminToken = '';
  try {
    const health = await request('/health');
    assert.equal(health.status, 200); assert.equal((await json(health)).data.database, 'connected');
    const [instructorLogin, adminLogin] = await Promise.all([
      request('/auth/login', 'POST', '', { email: 'maya@vertexlearn.local', password: 'Learn123!' }),
      request('/auth/login', 'POST', '', { email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD }),
    ]);
    assert.equal(instructorLogin.status, 200); assert.equal(adminLogin.status, 200);
    const instructorToken = (await json(instructorLogin)).data.accessToken;
    adminToken = (await json(adminLogin)).data.accessToken;
    for (const name of ['Certificate Owner', 'Certificate Other']) {
      const res = await request('/auth/register', 'POST', '', { name: `${name} ${stamp}`, email: `${name.toLowerCase().replaceAll(' ', '-')}-${stamp}@vertexlearn.local`, password: 'Testing123!' });
      assert.equal(res.status, 201);
      const data = (await json(res)).data; users.push(data.user.id);
      if (name === 'Certificate Owner') { studentId = data.user.id; studentToken = data.accessToken; }
      else otherToken = data.accessToken;
    }
    async function makeCourse(title: string, lectureTitles: string[]) {
      const course = await Course.create({ title: `${title} ${stamp}`, description: 'A temporary completion verification course for integration tests.', category: 'Testing', instructor: (await User.findOne({ email: 'maya@vertexlearn.local' }))!._id, status: 'PUBLISHED', modules: [{ title: 'Completion module', lectures: lectureTitles.map(title => ({ title, duration: 1 })) }] });
      courseIds.push(String(course._id));
      await Enrollment.create({ student: studentId, course: course._id });
      return course;
    }
    async function completeLecture(course: any, lectureIndex: number, token = studentToken) {
      const lecture = course.modules[0].lectures[lectureIndex];
      return request(`/lectures/${lecture._id}/progress`, 'PUT', token, { positionSeconds: 60, durationSeconds: 60, completed: true });
    }

    const incompleteCourse = await makeCourse('Incomplete Certificate Course', ['First lesson', 'Second lesson']);
    let response = await completeLecture(incompleteCourse, 0);
    assert.equal(response.status, 200);
    assert.equal(await Certificate.countDocuments({ student: studentId, course: incompleteCourse._id }), 0, 'incomplete courses must not receive certificates');

    const completeCourse = await makeCourse('Completed Certificate Course', ['Only lesson']);
    response = await completeLecture(completeCourse, 0);
    assert.equal(response.status, 200);
    const completedData = await json(response);
    assert.equal(completedData.data.certificate.status, 'READY');
    const certificate = await Certificate.findOne({ student: studentId, course: completeCourse._id });
    assert(certificate); keys.push(certificate.fileKey);
    assert.match(certificate.certificateId, /^VTX-\d{4}-[A-F0-9]{12}$/);
    assert.equal(await Certificate.countDocuments({ student: studentId, course: completeCourse._id }), 1);
    response = await completeLecture(completeCourse, 0);
    assert.equal(response.status, 200);
    assert.equal(await Certificate.countDocuments({ student: studentId, course: completeCourse._id }), 1, 'repeat completion must remain idempotent');

    response = await request(`/certificates/${certificate._id}/download`, 'GET', studentToken);
    assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'application/pdf');
    const pdf = Buffer.from(await response.arrayBuffer()); assert(pdf.subarray(0, 5).toString() === '%PDF-');
    response = await request(`/certificates/${certificate._id}/download`, 'GET', otherToken);
    assert.equal(response.status, 403, 'other students cannot download the PDF');
    response = await request(`/certificates/${certificate._id}/download`, 'GET', adminToken);
    assert.equal(response.status, 200, 'admins are permitted to download the PDF');
    response = await request('/certificates', 'GET', studentToken);
    assert.equal(response.status, 200); assert.equal((await json(response)).data.certificates.length, 1);
    assert(await Notification.exists({ user: studentId, type: 'CERTIFICATE', inAppEnabled: true }));

    const retryCourse = await makeCourse('Retry Certificate Course', ['Only lesson']);
    storage.putBuffer = async () => { throw new Error('Injected local storage failure'); };
    response = await completeLecture(retryCourse, 0);
    assert.equal(response.status, 200, 'progress persistence should survive PDF storage failure');
    const failedCertificate = await Certificate.findOne({ student: studentId, course: retryCourse._id });
    assert(failedCertificate); assert.equal(failedCertificate.status, 'FAILED'); keys.push(failedCertificate.fileKey);
    storage.putBuffer = originalPut;
    response = await request(`/certificates/courses/${retryCourse._id}/retry`, 'POST', studentToken, {});
    assert.equal(response.status, 200); assert.equal((await json(response)).data.certificate.status, 'READY');
    assert.equal(await Certificate.countDocuments({ student: studentId, course: retryCourse._id }), 1);

    const now = new Date('2026-01-03T13:30:00.000Z');
    const assignment24 = await Assignment.create({ course: completeCourse._id, instructor: (await User.findOne({ email: 'maya@vertexlearn.local' }))!._id, title: `24h Reminder ${stamp}`, instructions: 'Complete this reminder test assignment.', deadline: new Date(now.getTime() + 23 * 60 * 60_000) });
    const assignment1 = await Assignment.create({ course: completeCourse._id, instructor: (await User.findOne({ email: 'maya@vertexlearn.local' }))!._id, title: `1h Reminder ${stamp}`, instructions: 'Complete this near deadline test assignment.', deadline: new Date(now.getTime() + 30 * 60_000) });
    assignmentIds.push(String(assignment24._id), String(assignment1._id));
    await Enrollment.create({ student: users[1], course: completeCourse._id });
    await AssignmentSubmission.create({ assignment: assignment1._id, course: completeCourse._id, student: users[1], text: 'Already submitted' });
    response = await request('/notifications/preferences', 'PUT', studentToken, { inApp: true, email: false, types: [], studyReminders: true, studyReminderTime: '18:00', timezone: 'Asia/Kolkata' });
    assert.equal(response.status, 200);
    response = await request('/notifications/preferences', 'PUT', studentToken, { inApp: true, email: false, types: [], studyReminders: true, studyReminderTime: '18:00', timezone: 'Not/AZone' });
    assert.equal(response.status, 400, 'unknown time zones must be rejected');
    const plan = await StudyPlan.create({ user: studentId, goal: 'Reminder integration plan', tasks: [
      { day: new Date('2026-01-03T08:00:00.000Z'), title: 'Pending course review', type: 'revision', durationMinutes: 20 },
      { day: new Date('2026-01-03T08:00:00.000Z'), title: 'Already finished task', type: 'practice', durationMinutes: 15, completedAt: now },
    ] });
    const cycle = await runReminderCycle(now); assert(cycle.created >= 2);
    const assignmentNotice = await Notification.findOne({ user: studentId, dedupeKey: `assignment:${assignment24._id}:24h:${studentId}` });
    assert(assignmentNotice); assert.equal(assignmentNotice.type, 'ASSIGNMENT');
    assert(await Notification.exists({ user: studentId, dedupeKey: `assignment:${assignment1._id}:1h:${studentId}` }));
    assert.equal(await Notification.exists({ user: users[1], dedupeKey: `assignment:${assignment1._id}:1h:${users[1]}` }), null, 'submitted assignments must not be reminded');
    const studyKey = `study:2026-01-03:${studentId}`;
    const studyNotice = await Notification.findOne({ user: studentId, dedupeKey: studyKey });
    assert(studyNotice); assert.equal(studyNotice.metadata?.pendingTasks, 1); assert.equal(studyNotice.metadata?.timezone, 'Asia/Kolkata');
    await runReminderCycle(now);
    assert.equal(await Notification.countDocuments({ user: studentId, dedupeKey: studyKey }), 1, 'daily study reminders are deduplicated');

    await NotificationPreference.updateOne({ user: users[1] }, { $set: { inApp: false, email: false, studyReminders: false, types: [] } }, { upsert: true });
    const countBeforeDisabled = await Notification.countDocuments({ user: users[1] });
    await runReminderCycle(now);
    assert.equal(await Notification.countDocuments({ user: users[1] }), countBeforeDisabled, 'disabled notification channels must suppress scheduled reminders');
    await StudyPlan.updateOne({ user: studentId }, { $set: { 'tasks.$[task].completedAt': now } }, { arrayFilters: [{ 'task.completedAt': { $exists: false } }] });
    await Notification.deleteOne({ user: studentId, dedupeKey: studyKey });
    await runReminderCycle(now);
    assert.equal(await Notification.countDocuments({ user: studentId, type: 'STUDY_REMINDER' }), 0, 'completed study tasks are not reminded');

    await NotificationPreference.updateOne({ user: studentId }, { $set: { email: true } });
    await notifyUsers([studentId], { type: 'PLATFORM', title: 'Retryable test email', body: 'Exercise the durable email retry path.', dedupeKey: `email-retry:${stamp}` });
    const emailNotice = await Notification.findOne({ user: studentId, dedupeKey: `email-retry:${stamp}:${studentId}` });
    assert(emailNotice); assert.equal(emailNotice.inAppEnabled, true, 'in-app notification remains active while email is disabled'); assert.equal(emailNotice.emailRequested, false, 'disabled email delivery does not enqueue an email');
    await Notification.updateOne({ _id: emailNotice._id }, { $set: { emailRequested: true, emailStatus: 'PENDING' } });
    await dispatchNotificationEmail(String(emailNotice._id), now, async () => false, () => true);
    const failedEmail = await Notification.findById(emailNotice._id);
    assert.equal(failedEmail?.emailStatus, 'FAILED'); assert.equal(failedEmail?.emailAttempts, 1);
    await dispatchNotificationEmail(String(emailNotice._id), new Date(now.getTime() + 3 * 60_000), async () => true, () => true);
    const sentEmail = await Notification.findById(emailNotice._id);
    assert.equal(sentEmail?.emailStatus, 'SENT'); assert.equal(sentEmail?.emailAttempts, 2);
    console.log('Certificate/reminder integration passed: completion PDF, retry/idempotency, owner/admin download, assignment due windows, submission suppression, opt-in timezone-aware study reminders, duplicate suppression and disabled preferences.');
  } finally {
    storage.putBuffer = originalPut;
    await Promise.all(keys.map(key => storage.delete(key).catch(() => {})));
    await Promise.all([
      Certificate.deleteMany({ student: { $in: users }, course: { $in: courseIds } }),
      Notification.deleteMany({ user: { $in: users } }), NotificationPreference.deleteMany({ user: { $in: users } }),
      StudyPlan.deleteMany({ user: { $in: users } }), Assignment.deleteMany({ _id: { $in: assignmentIds } }),
      AssignmentSubmission.deleteMany({ student: { $in: users } }), LectureProgress.deleteMany({ student: { $in: users } }),
      Enrollment.deleteMany({ student: { $in: users }, course: { $in: courseIds } }), Course.deleteMany({ _id: { $in: courseIds } }),
      User.deleteMany({ _id: { $in: users } }), PlatformActivity.deleteMany({ user: { $in: users } }),
    ]);
    server.close(); await mongoose.disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
