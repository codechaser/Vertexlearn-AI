import { Router } from 'express';
import { authenticate, allowRoles } from '../middleware/auth';
import { Certificate } from '../models/Certificate';
import { issueCertificate } from '../services/certificates';
import { storage } from '../services/storage';
import { asyncHandler, HttpError, ok } from '../utils/http';

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  if (req.user!.role === 'INSTRUCTOR') throw new HttpError(403, 'Certificate access is restricted to students and admins.');
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const filter = req.user!.role === 'ADMIN' ? {} : { student: req.user!.id };
  const [certificates, total] = await Promise.all([
    Certificate.find(filter).populate('course', 'title').populate('student', 'name email').populate('instructor', 'name').sort({ issuedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Certificate.countDocuments(filter),
  ]);
  ok(res, { certificates, total, page, limit });
}));

router.post('/courses/:courseId/retry', allowRoles('STUDENT'), asyncHandler(async (req, res) => {
  const certificate = await issueCertificate(req.user!.id, String(req.params.courseId));
  if (!certificate) throw new HttpError(422, 'Complete every course lecture before requesting a certificate.');
  ok(res, { certificate });
}));

router.get('/:id/download', asyncHandler(async (req, res) => {
  const certificate = await Certificate.findById(req.params.id);
  if (!certificate) throw new HttpError(404, 'Certificate not found.');
  if (req.user!.role !== 'ADMIN' && String(certificate.student) !== req.user!.id) throw new HttpError(403, 'You cannot access this certificate.');
  if (certificate.status !== 'READY') throw new HttpError(409, 'Certificate PDF is not ready. Retry generation from your certificates page.');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${certificate.certificateId}.pdf"`);
  const stream = await storage.openReadStream(certificate.fileKey);
  stream.on('error', () => { if (!res.headersSent) res.status(404).json({ success: false, error: 'Certificate PDF is unavailable.' }); else res.destroy(); });
  stream.pipe(res);
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const certificate = await Certificate.findById(req.params.id).populate('course', 'title').populate('student', 'name email').populate('instructor', 'name').lean();
  if (!certificate) throw new HttpError(404, 'Certificate not found.');
  if (req.user!.role !== 'ADMIN' && String((certificate.student as any)?._id || certificate.student) !== req.user!.id) throw new HttpError(403, 'You cannot access this certificate.');
  ok(res, { certificate });
}));
export default router;
