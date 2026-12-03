import { DailyActiveUser, UserActivityEvent } from '../models/LearnerSignals';

export async function recordAuthenticatedAction(userId: string, method: string, rawPath: string, occurredAt = new Date()) {
  const path = rawPath.split('?')[0].replace(/[a-f\d]{24}/gi, ':id');
  const day = new Date(Date.UTC(occurredAt.getUTCFullYear(), occurredAt.getUTCMonth(), occurredAt.getUTCDate()));
  const action = `${method.toUpperCase()} ${path}`;
  try { await UserActivityEvent.create({ user: userId, action, method: method.toUpperCase(), path, day, occurredAt }); }
  catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
}

export async function rollupDailyActiveUsers(from?: Date) {
  const match = from ? { day: { $gte: from } } : {};
  const grouped = await UserActivityEvent.aggregate([
    { $match: match },
    { $group: { _id: '$day', users: { $addToSet: '$user' }, eventCount: { $sum: 1 } } },
    { $project: { activeUsers: { $size: '$users' }, eventCount: 1 } },
  ]);
  const now = new Date();
  if (grouped.length) await DailyActiveUser.bulkWrite(grouped.map(row => ({ updateOne: { filter: { day: row._id }, update: { $set: { activeUsers: row.activeUsers, eventCount: row.eventCount, rolledUpAt: now } }, upsert: true } })), { ordered: false });
}

export async function historicalDau(days: number) {
  await rollupDailyActiveUsers(new Date(Date.now() - 90 * 86400000));
  const [first, rows] = await Promise.all([
    DailyActiveUser.findOne().sort({ day: 1 }).select('day').lean(),
    DailyActiveUser.find({ day: { $gte: new Date(Date.now() - days * 86400000) } }).sort({ day: 1 }).lean(),
  ]);
  const earliestAvailableDate = first?.day.toISOString().slice(0, 10) || null;
  const values = new Map(rows.map(row => [row.day.toISOString().slice(0, 10), row.activeUsers]));
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - (days - 1) * 86400000);
  const dailyActiveUsers = Array.from({ length: days }, (_, i) => {
    const day = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);
    return { _id: day, users: earliestAvailableDate && day >= earliestAvailableDate ? values.get(day) || 0 : null };
  });
  return { dailyActiveUsers, earliestAvailableDate, historicalDataAvailable: Boolean(first) };
}
