import nodemailer from 'nodemailer';
import { env } from '../config/env';
const configured = env.EMAIL_DELIVERY_ENABLED && !!(env.SMTP_HOST && env.SMTP_FROM);
const transporter = configured ? nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
}) : null;

export async function sendEmail(to: string, subject: string, text: string) {
  if (!transporter) return false;
  try {
    await transporter.sendMail({ from: env.SMTP_FROM, to, subject, text: text.slice(0, 6000) });
    return true;
  } catch (error) {
    console.error('Email delivery failed', { name: error instanceof Error ? error.name : 'UnknownError' });
    return false;
  }
}

export const emailAvailable = () => configured;
