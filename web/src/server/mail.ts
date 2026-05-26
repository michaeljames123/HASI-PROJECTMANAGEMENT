import nodemailer from "nodemailer";
import {
  getEffectiveMailConfig,
  isMailConfigured,
  type EffectiveMailConfig,
} from "@/server/mail-config";

export type TaskAssignedEmailParams = {
  to: string;
  assigneeName?: string | null;
  assignerLabel: string;
  assignerEmail?: string | null;
  taskTitle: string;
  taskDescription?: string;
  taskId: number;
};

export type EmailSendResult =
  | { sent: true; to: string; provider: "resend" | "smtp" }
  | {
      sent: false;
      to?: string;
      reason: "email_not_configured" | "no_recipient" | "invalid_recipient" | "send_failed";
      error?: string;
    };

export function normalizeRecipientEmail(value: unknown): string | null {
  const e = String(value ?? "").trim().toLowerCase();
  return e.includes("@") ? e : null;
}

export { isMailConfigured as isEmailConfigured };

function buildAssignmentContent(params: TaskAssignedEmailParams, to: string) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "").replace(/\/$/, "");
  const taskLink = appUrl ? `${appUrl}/app/tasks/${params.taskId}` : "";
  const greeting = params.assigneeName?.trim() || to.split("@")[0];
  const desc = params.taskDescription?.trim();
  const subject = `New task assigned: ${params.taskTitle}`;

  const textLines = [
    `Hi ${greeting},`,
    "",
    `${params.assignerLabel} assigned you a new task: "${params.taskTitle}".`,
    desc ? "" : undefined,
    desc ? `Description: ${desc}` : undefined,
    taskLink ? "" : undefined,
    taskLink ? `View task: ${taskLink}` : undefined,
    "",
    "— Task Management",
  ].filter((line) => line !== undefined) as string[];

  const htmlDesc = desc
    ? `<p style="margin:0 0 12px;color:#444;">${escapeHtml(desc)}</p>`
    : "";
  const htmlLink = taskLink
    ? `<p style="margin:16px 0 0;"><a href="${escapeHtml(taskLink)}" style="color:#4f46e5;">View task in app</a></p>`
    : "";

  const html = `
    <div style="font-family:system-ui,sans-serif;max-width:520px;color:#111;">
      <p>Hi ${escapeHtml(greeting)},</p>
      <p><strong>${escapeHtml(params.assignerLabel)}</strong> assigned you a new task:</p>
      <p style="font-size:18px;font-weight:600;margin:12px 0;">${escapeHtml(params.taskTitle)}</p>
      ${htmlDesc}
      ${htmlLink}
      <p style="margin-top:24px;font-size:12px;color:#888;">Task Management</p>
    </div>
  `.trim();

  return { subject, text: textLines.join("\n"), html };
}

function getSmtpTransporter(config: EffectiveMailConfig) {
  const user = config.smtpUser!.trim();
  const pass = config.smtpPass!;
  const port = config.smtpPort ?? 587;
  const secure = process.env.SMTP_SECURE === "true" || port === 465;

  return nodemailer.createTransport({
    host: config.smtpHost?.trim() || "smtp.gmail.com",
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
  });
}

async function sendViaResend(
  to: string,
  content: ReturnType<typeof buildAssignmentContent>,
  config: EffectiveMailConfig,
  bcc?: string,
): Promise<void> {
  const payload: Record<string, unknown> = {
    from: config.resendFrom || "Task Management <onboarding@resend.dev>",
    to: [to],
    subject: content.subject,
    text: content.text,
    html: content.html,
  };
  if (bcc && bcc !== to) payload.bcc = [bcc];

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(body || `Resend HTTP ${res.status}`);
  }
}

async function sendViaSmtp(
  to: string,
  content: ReturnType<typeof buildAssignmentContent>,
  config: EffectiveMailConfig,
  bcc?: string,
): Promise<void> {
  const from = config.smtpFrom || config.smtpUser || "noreply@taskmanagement.local";
  const transporter = getSmtpTransporter(config);
  await transporter.verify().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Gmail SMTP login failed. Use a Google App Password (not your normal password). Details: ${msg}`,
    );
  });
  await transporter.sendMail({
    from: `"Task Management" <${from}>`,
    to,
    bcc: bcc && bcc !== to ? bcc : undefined,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
}

async function deliverEmail(
  to: string,
  content: ReturnType<typeof buildAssignmentContent>,
  config: EffectiveMailConfig,
  bcc?: string,
): Promise<"resend" | "smtp"> {
  if (config.resendApiKey) {
    await sendViaResend(to, content, config, bcc);
    return "resend";
  }
  await sendViaSmtp(to, content, config, bcc);
  return "smtp";
}

/** Sends assignment notification to the assignee's inbox (e.g. Gmail). */
export async function sendTaskAssignedEmail(params: TaskAssignedEmailParams): Promise<EmailSendResult> {
  const to = normalizeRecipientEmail(params.to);
  if (!to) return { sent: false, reason: "no_recipient" };

  const config = getEffectiveMailConfig();
  if (!isMailConfigured(config)) {
    console.warn(
      "[mail] Email not configured — admin: Settings → System Preferences → Task assignment emails",
    );
    return { sent: false, to, reason: "email_not_configured" };
  }

  const content = buildAssignmentContent(params, to);
  const bcc = normalizeRecipientEmail(params.assignerEmail) ?? undefined;

  try {
    const provider = await deliverEmail(to, content, config, bcc);
    console.info(
      `[mail] assignment email sent via ${provider} to ${to}${bcc && bcc !== to ? ` (bcc ${bcc})` : ""}`,
    );
    return { sent: true, to, provider };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[mail] assignment email to ${to} failed:`, message);
    return { sent: false, to, reason: "send_failed", error: message };
  }
}

/** Test message (admin setup). */
export async function sendTestEmail(to: string): Promise<EmailSendResult> {
  return sendTaskAssignedEmail({
    to,
    assigneeName: to.split("@")[0],
    assignerLabel: "Task Management (test)",
    taskTitle: "Test assignment notification",
    taskDescription: "If you received this, task assignment emails are working.",
    taskId: 0,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
