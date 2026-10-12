import nodemailer from 'nodemailer';
import { config } from './config.js';

export const mailEnabled = () => Boolean(config.smtp.host && config.smtp.from);

let transport;
export async function sendMail({ to, subject, text }) {
  if (!mailEnabled()) return { sent: false, reason: 'SMTP未設定' };
  transport ??= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  try {
    await transport.sendMail({ from: config.smtp.from, to, subject, text });
    return { sent: true };
  } catch (e) {
    console.error('[mail] send failed:', e.message);
    return { sent: false, reason: 'メール送信に失敗しました（SMTP設定を確認してください）' };
  }
}
