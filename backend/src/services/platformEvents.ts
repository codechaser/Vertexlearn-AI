import { AuditLog, Notification, NotificationPreference, PlatformActivity } from '../models/Community';
import { User } from '../models/User';
import { emailAvailable, sendEmail } from './email';

export type Notice = { type: 'ASSIGNMENT'|'QUIZ_AVAILABLE'|'QUIZ_RESULT'|'FEEDBACK'|'ANNOUNCEMENT'|'COURSE_REVIEW'|'CERTIFICATE'|'STUDY_REMINDER'|'PLATFORM'|'DISCUSSION'; title: string; body: string; url?: string; metadata?: Record<string, unknown>; dedupeKey?: string };

export async function notifyUsers(userIds: string[], notice: Notice) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return;
  const prefs = await NotificationPreference.find({ user: { $in: ids } }).lean();
  const byUser = new Map(prefs.map(p => [String(p.user), p]));
  for (const id of ids) {
    const preference = byUser.get(id);
    const accepts = !preference?.types?.length || preference.types.includes(notice.type);
    const inApp = preference?.inApp !== false && accepts;
    const email = emailAvailable() && preference?.email === true && accepts;
    if (!inApp && !email) continue;
    const notification = {
      ...notice,
      user: id,
      dedupeKey: notice.dedupeKey ? `${notice.dedupeKey}:${id}` : undefined,
      inAppEnabled: inApp,
      emailRequested: email,
      emailStatus: email ? 'PENDING' : 'NOT_REQUESTED',
    };
    let created;
    try {
      created = await Notification.create(notification);
    } catch (error) {
      if (notice.dedupeKey && error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        created = await Notification.findOne({ dedupeKey: `${notice.dedupeKey}:${id}` });
      } else throw error;
    }
    if (email && created) await dispatchNotificationEmail(String(created._id));
  }
}

export async function dispatchNotificationEmail(notificationId: string, now = new Date(), sender = sendEmail, available = emailAvailable) {
  if (!available()) return false;
  const notification = await Notification.findById(notificationId);
  if (!notification?.emailRequested || notification.emailStatus === 'SENT' || notification.emailAttempts >= 5) return false;
  const preferences = await NotificationPreference.findOne({ user: notification.user }).lean();
  const accepts = !preferences?.types?.length || preferences.types.includes(notification.type);
  if (preferences?.email !== true || !accepts) {
    await Notification.updateOne({ _id: notification._id }, { $set: { emailRequested: false, emailStatus: 'NOT_REQUESTED' }, $unset: { emailLeaseUntil: 1 } });
    return false;
  }
  const claimed = await Notification.findOneAndUpdate({
    _id: notification._id,
    emailRequested: true,
    emailAttempts: { $lt: 5 },
    $or: [
      { emailStatus: 'PENDING' },
      { emailStatus: 'FAILED', $or: [{ emailNextAttemptAt: null }, { emailNextAttemptAt: { $lte: now } }] },
      { emailStatus: 'SENDING', emailLeaseUntil: { $lte: now } },
    ],
  }, { $set: { emailStatus: 'SENDING', emailLeaseUntil: new Date(now.getTime() + 120_000) }, $inc: { emailAttempts: 1 } }, { new: true });
  if (!claimed) return false;
  const user = await User.findOne({ _id: claimed.user, active: true }).select('email').lean();
  if (!user) {
    await Notification.updateOne({ _id: claimed._id }, { $set: { emailRequested: false, emailStatus: 'NOT_REQUESTED' }, $unset: { emailLeaseUntil: 1 } });
    return false;
  }
  const sent = await sender(user.email, claimed.title, `${claimed.body}${claimed.url ? `\n\nOpen: ${claimed.url}` : ''}`);
  if (sent) {
    await Notification.updateOne({ _id: claimed._id }, { $set: { emailStatus: 'SENT' }, $unset: { emailLeaseUntil: 1, emailNextAttemptAt: 1, emailError: 1 } });
    return true;
  }
  const delayMinutes = Math.min(60, 2 ** claimed.emailAttempts);
  await Notification.updateOne({ _id: claimed._id }, { $set: { emailStatus: 'FAILED', emailNextAttemptAt: new Date(now.getTime() + delayMinutes * 60_000), emailError: 'Delivery failed; will retry.' }, $unset: { emailLeaseUntil: 1 } });
  return false;
}

export async function activity(user: string|undefined, action: string, entity?: string, entityId?: string, course?: string, metadata?: Record<string, unknown>) {
  await PlatformActivity.create({ user, action, entity, entityId, course, metadata });
}

export async function audit(req: any, actor: string, action: string, entity: string, entityId: string, metadata?: Record<string, unknown>) {
  await AuditLog.create({ actor, action, entity, entityId, metadata, ip: req.ip, userAgent: String(req.headers['user-agent'] || '').slice(0, 300) });
}
