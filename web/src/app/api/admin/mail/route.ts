import { NextResponse, type NextRequest } from "next/server";
import { initDb } from "@/server/db";
import { requireUser, unauthorized, forbidden } from "@/server/http";
import {
  getEffectiveMailConfig,
  isMailConfigured,
  loadStoredMailConfig,
  maskEmail,
  saveStoredMailConfig,
} from "@/server/mail-config";
import { sendTestEmail } from "@/server/mail";

function requireAdminOrManager(req: NextRequest) {
  const user = requireUser(req);
  if (!user) return { user: null, error: unauthorized() };
  if (user.role !== "admin" && user.role !== "manager") {
    return { user: null, error: forbidden("Admin or manager access required") };
  }
  return { user, error: null };
}

export async function GET(req: NextRequest) {
  initDb();
  const { user, error } = requireAdminOrManager(req);
  if (error || !user) return error ?? unauthorized();

  const stored = loadStoredMailConfig();
  const effective = getEffectiveMailConfig();
  const configured = isMailConfigured(effective);

  return NextResponse.json({
    configured,
    source: effective.source,
    smtpUser: stored?.smtpUser || process.env.SMTP_USER?.trim() || "",
    smtpFrom: stored?.smtpFrom || process.env.SMTP_FROM?.trim() || stored?.smtpUser || "",
    hasSmtpPassword: Boolean(stored?.smtpPass?.trim() || process.env.SMTP_PASS?.trim()),
    hasResendKey: Boolean(stored?.resendApiKey?.trim() || process.env.RESEND_API_KEY?.trim()),
    senderHint: effective.smtpUser
      ? maskEmail(effective.smtpUser)
      : effective.resendApiKey
        ? "Resend"
        : null,
  });
}

export async function PUT(req: NextRequest) {
  initDb();
  const { user, error } = requireAdminOrManager(req);
  if (error || !user) return error ?? unauthorized();

  const body = (await req.json().catch(() => null)) as {
    smtpUser?: unknown;
    smtpPass?: unknown;
    smtpFrom?: unknown;
    resendApiKey?: unknown;
    resendFrom?: unknown;
  } | null;

  const patch: Parameters<typeof saveStoredMailConfig>[0] = {};

  if (body?.smtpUser !== undefined) {
    patch.smtpUser = String(body.smtpUser).trim().toLowerCase();
  }
  if (body?.smtpPass !== undefined) {
    const pass = String(body.smtpPass).trim();
    if (pass) patch.smtpPass = pass;
  }
  if (body?.smtpFrom !== undefined) {
    patch.smtpFrom = String(body.smtpFrom).trim().toLowerCase();
  }
  if (body?.resendApiKey !== undefined) {
    const key = String(body.resendApiKey).trim();
    if (key) patch.resendApiKey = key;
  }
  if (body?.resendFrom !== undefined) {
    patch.resendFrom = String(body.resendFrom).trim();
  }

  patch.smtpHost = "smtp.gmail.com";
  patch.smtpPort = 587;

  const saved = saveStoredMailConfig(patch);
  const configured = isMailConfigured();

  return NextResponse.json({
    ok: true,
    configured,
    smtpUser: saved.smtpUser ?? "",
    smtpFrom: saved.smtpFrom ?? saved.smtpUser ?? "",
    hasSmtpPassword: Boolean(saved.smtpPass?.trim()),
    hasResendKey: Boolean(saved.resendApiKey?.trim()),
  });
}

export async function POST(req: NextRequest) {
  initDb();
  const { user, error } = requireAdminOrManager(req);
  if (error || !user) return error ?? unauthorized();

  if (!isMailConfigured()) {
    return NextResponse.json(
      {
        error: "Email is not configured. Save Gmail SMTP settings below first.",
        configured: false,
      },
      { status: 400 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as { to?: unknown };
  const to = String(body?.to ?? user.email).trim().toLowerCase();
  if (!to.includes("@")) {
    return NextResponse.json({ error: "Invalid test email address" }, { status: 400 });
  }

  const result = await sendTestEmail(to);
  if (!result.sent) {
    return NextResponse.json(
      { error: result.error ?? result.reason, email: result },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, email: result });
}
