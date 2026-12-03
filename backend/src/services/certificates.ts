import PDFDocument from 'pdfkit';
import { randomUUID } from 'node:crypto';
import { Certificate } from '../models/Certificate';
import { Course } from '../models/Course';
import { Enrollment } from '../models/Enrollment';
import { LectureProgress } from '../models/Learning';
import { User } from '../models/User';
import { storage } from './storage';
import { notifyUsers } from './platformEvents';

const allLectures = (course: any) => (course.modules || []).flatMap((module: any) => module.lectures || []);

function renderPdf(input: { student: string; course: string; instructor: string; date: Date; certificateId: string }) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: `Certificate of Completion: ${input.course}`, Author: 'VertexLearn AI' } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    const navy = '#191735'; const violet = '#7145ed'; const gold = '#c89435';
    doc.rect(0, 0, 842, 595).fill('#fbfaff');
    doc.roundedRect(27, 27, 788, 541, 20).lineWidth(2).stroke(violet);
    doc.roundedRect(40, 40, 762, 515, 15).lineWidth(0.7).stroke('#d6c8ff');
    doc.fillColor(violet).font('Helvetica-Bold').fontSize(13).text('VERTEXLEARN AI', 0, 84, { align: 'center', characterSpacing: 3 });
    doc.fillColor(gold).fontSize(11).text('—  •  —', 0, 125, { align: 'center' });
    doc.fillColor(navy).font('Times-Bold').fontSize(36).text('Certificate of Completion', 65, 158, { align: 'center', width: 712 });
    doc.fillColor('#6f6b83').font('Helvetica').fontSize(15).text('This certificate is proudly presented to', 0, 222, { align: 'center' });
    doc.fillColor(violet).font('Times-BoldItalic').fontSize(32).text(input.student, 80, 254, { align: 'center', width: 682 });
    doc.moveTo(190, 300).lineTo(652, 300).lineWidth(1).stroke('#c9b9f6');
    doc.fillColor('#6f6b83').font('Helvetica').fontSize(14).text('for successfully completing the course', 0, 318, { align: 'center' });
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(23).text(input.course, 75, 349, { align: 'center', width: 692, height: 56, ellipsis: true });
    doc.fillColor('#68647b').font('Helvetica').fontSize(12).text(`Completed on ${input.date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}`, 0, 418, { align: 'center' });
    doc.moveTo(155, 486).lineTo(350, 486).lineWidth(0.8).stroke('#aaa4ba');
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(12).text(input.instructor, 115, 493, { align: 'center', width: 275 });
    doc.fillColor('#777187').font('Helvetica').fontSize(10).text('Course Instructor', 115, 511, { align: 'center', width: 275 });
    doc.circle(686, 485, 43).lineWidth(2).stroke(gold);
    doc.circle(686, 485, 36).lineWidth(0.7).stroke(gold);
    doc.fillColor(gold).font('Helvetica-Bold').fontSize(8).text('VERIFIED', 651, 472, { align: 'center', width: 70 });
    doc.fontSize(7).text('VERTEXLEARN', 651, 486, { align: 'center', width: 70 });
    doc.fillColor('#858096').font('Helvetica').fontSize(8).text(`Certificate ID: ${input.certificateId}`, 0, 545, { align: 'center' });
    doc.end();
  });
}

export async function completionPercent(studentId: string, courseId: string) {
  const course = await Course.findById(courseId).select('modules instructor title');
  if (!course) return { course: null, total: 0, completed: 0, percent: 0 };
  const total = allLectures(course).length;
  const completed = total ? await LectureProgress.countDocuments({ student: studentId, course: course._id, completed: true }) : 0;
  return { course, total, completed, percent: total ? Math.floor(completed * 100 / total) : 0 };
}

export async function issueCertificate(studentId: string, courseId: string, write = storage.putBuffer.bind(storage)) {
  const progress = await completionPercent(studentId, courseId);
  if (!progress.course || !progress.total || progress.percent < 100) return null;
  const enrollment = await Enrollment.findOne({ student: studentId, course: progress.course._id });
  if (!enrollment) return null;
  const [student, instructor] = await Promise.all([
    User.findById(studentId).select('name'),
    User.findById(progress.course.instructor).select('name'),
  ]);
  if (!student || !instructor) throw new Error('Certificate participant record is unavailable.');
  const issuedAt = enrollment.completedAt || new Date();
  let certificate = await Certificate.findOne({ student: studentId, course: courseId });
  if (!certificate) {
    const id = `VTX-${issuedAt.getUTCFullYear()}-${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
    const key = `certificate-${randomUUID()}.pdf`;
    try {
      certificate = await Certificate.create({ student: studentId, course: courseId, instructor: progress.course.instructor, certificateId: id, fileKey: key, status: 'PENDING', issuedAt });
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 11000)) throw error;
      certificate = await Certificate.findOne({ student: studentId, course: courseId });
    }
  }
  if (!certificate) return null;
  const sendCertificateNotice = () => notifyUsers([studentId], {
    type: 'CERTIFICATE',
    title: 'Course certificate ready',
    body: `Your certificate for ${progress.course!.title} is ready to download.`,
    url: '/certificates',
    metadata: { certificateId: String(certificate!._id) },
    dedupeKey: `certificate:${String(certificate!._id)}`,
  });
  if (certificate.status === 'READY') { await sendCertificateNotice(); return certificate; }
  try {
    const pdf = await renderPdf({ student: student.name, course: progress.course.title, instructor: instructor.name, date: certificate.issuedAt, certificateId: certificate.certificateId });
    await write(certificate.fileKey, pdf, 'application/pdf');
    certificate.status = 'READY';
    certificate.error = undefined;
    await certificate.save();
    await sendCertificateNotice();
    return certificate;
  } catch (error) {
    certificate.status = 'FAILED';
    certificate.error = error instanceof Error ? error.message.slice(0, 300) : 'Certificate generation failed.';
    await certificate.save();
    return certificate;
  }
}
