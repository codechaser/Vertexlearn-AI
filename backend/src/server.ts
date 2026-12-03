import mongoose from 'mongoose';
import { app } from './app';
import { env } from './config/env';
import { startReminderScheduler } from './services/reminders';
import { Certificate } from './models/Certificate';
import { Notification } from './models/Community';
import { Badge, CourseStudentReview, CourseStudentReviewReport, DailyActiveUser, LearningDay, LearningStreak, UserActivityEvent, UserBadge } from './models/LearnerSignals';
import { ensureBadgeDefinitions } from './services/learnerSignals';
import { CodeSubmission, CodingProblem, PasswordResetToken, TopicMastery } from './models/Milestone6';

mongoose.connect(env.MONGODB_URI)
  .then(async () => {
    await Promise.all([Certificate.init(), Notification.init(), LearningDay.init(), Badge.init(), UserBadge.init(), LearningStreak.init(), CourseStudentReview.init(), CourseStudentReviewReport.init(), UserActivityEvent.init(), DailyActiveUser.init(), CodeSubmission.init(), CodingProblem.init(), PasswordResetToken.init(), TopicMastery.init()]);
    await ensureBadgeDefinitions();
    startReminderScheduler();
    app.listen(env.PORT, () => console.log(`VertexLearn API listening on ${env.PORT}`));
  })
  .catch(error => {
    if (env.NODE_ENV === 'production') console.error('Could not connect to MongoDB', { name: error instanceof Error ? error.name : 'UnknownError' });
    else console.error('Could not connect to MongoDB:', error);
    process.exit(1);
  });
