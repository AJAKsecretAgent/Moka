// Outgoing email, used only for map invites (lib/prospects.ts). Plain SMTP,
// so it works with a Gmail account and an app password today and with any
// provider later: only the SMTP_* env vars change.
//
// Off the server (dev, tests) nothing is sent: the email is printed to the
// log and reported as `logged`, so the claim flow can still be tried with
// the code from the log. In production a missing setting means no email.

import nodemailer from "nodemailer";
import { config } from "./config";

export type Email = { to: string; subject: string; text: string; html: string; unsubscribe: string };
export type SendOutcome = "sent" | "logged" | "off";

export function mailConfigured(): boolean {
  return Boolean(config.smtpUser && config.smtpPass && config.postalAddress);
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

export async function sendEmail(email: Email): Promise<SendOutcome> {
  if (!mailConfigured()) {
    if (process.env.NODE_ENV === "production") {
      console.warn("[mail] SMTP_USER, SMTP_PASS and MOKA_POSTAL_ADDRESS are needed to send invites; nothing sent");
      return "off";
    }
    console.info(`[mail] (dev, not sent) to ${email.to}: ${email.subject}\n${email.text}`);
    return "logged";
  }
  transport ??= nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    auth: { user: config.smtpUser, pass: config.smtpPass },
  });
  await transport.sendMail({
    from: { name: "Moka", address: config.smtpUser! },
    to: email.to,
    subject: email.subject,
    text: email.text,
    html: email.html,
    // One-click unsubscribe in mail apps goes to the same page as the link in the body.
    list: { unsubscribe: email.unsubscribe },
  });
  return "sent";
}
