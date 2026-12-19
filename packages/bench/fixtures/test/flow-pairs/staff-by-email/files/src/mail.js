import { createTransport } from 'nodemailer';

const transport = createTransport(process.env.SMTP_URL);

export const send = (to, subject, text) =>
  transport.sendMail({ from: 'desk@library.example.org', to, subject, text });
