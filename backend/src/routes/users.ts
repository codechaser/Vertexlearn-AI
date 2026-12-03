import { Router } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import path from 'node:path';
import { z } from 'zod';
import { authenticate } from '../middleware/auth';
import { User } from '../models/User';
import { storage } from '../services/storage';
import { fileInfo } from '../middleware/uploads';
import { asyncHandler, HttpError, ok } from '../utils/http';

const router = Router();
const avatarUpload = multer({ storage: storage as any, limits: { fileSize: 5 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, cb) => ['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype) && ['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(file.originalname).toLowerCase()) ? cb(null, true) : cb(new HttpError(415, 'Profile picture must be a PNG, JPEG, or WebP image.')) });

router.get('/me', authenticate, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user!.id).select('name email role avatar createdAt').lean();
  if (!user) throw new HttpError(404, 'Profile not found');
  ok(res, { user });
}));

router.patch('/me', authenticate, asyncHandler(async (req, res) => {
  const data = z.object({ name: z.string().trim().min(2).max(80) }).strict().parse(req.body);
  const user = await User.findByIdAndUpdate(req.user!.id, { $set: data }, { new: true, runValidators: true }).select('name email role avatar createdAt');
  if (!user) throw new HttpError(404, 'Profile not found');
  ok(res, { user });
}));

router.put('/me/password', authenticate, asyncHandler(async (req, res) => {
  const data = z.object({ currentPassword: z.string().min(1).max(100), newPassword: z.string().min(8).max(100) }).parse(req.body);
  const user = await User.findById(req.user!.id).select('+password');
  if (!user || !await bcrypt.compare(data.currentPassword, user.password)) throw new HttpError(400, 'Current password is incorrect');
  user.password = await bcrypt.hash(data.newPassword, 12);
  user.refreshTokenHash = undefined;
  await user.save();
  ok(res, { message: 'Password changed. Please sign in again on your other devices.' });
}));

router.post('/me/avatar', authenticate, avatarUpload.single('avatar'), asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose a profile picture to upload');
  const user = await User.findById(req.user!.id);
  if (!user) throw new HttpError(404, 'Profile not found');
  const previous = user.avatar;
  user.avatar = fileInfo(req.file).url;
  await user.save();
  if (previous?.startsWith('/api/v1/files/')) await storage.delete(previous.split('/').pop()!).catch(error => console.warn('Old profile image cleanup failed', error instanceof Error ? error.message : 'UnknownError'));
  ok(res, { user: { id: user.id, name: user.name, email: user.email, role: user.role, avatar: user.avatar } }, 200);
}));

export default router;
