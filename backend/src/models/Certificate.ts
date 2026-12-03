import mongoose, { Schema } from 'mongoose';

const certificateSchema = new Schema({
  student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
  instructor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  certificateId: { type: String, required: true, unique: true },
  fileKey: { type: String, required: true, unique: true },
  status: { type: String, enum: ['PENDING', 'READY', 'FAILED'], default: 'PENDING', index: true },
  issuedAt: { type: Date, required: true },
  error: { type: String, maxlength: 300 },
}, { timestamps: true });
certificateSchema.index({ student: 1, course: 1 }, { unique: true });
certificateSchema.index({ status: 1, updatedAt: 1 });

export const Certificate = mongoose.model('Certificate', certificateSchema);
