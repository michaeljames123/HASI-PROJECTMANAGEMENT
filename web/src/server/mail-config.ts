import { getDb, initDb } from "@/server/db";

const MAIL_SETTINGS_KEY = "assignment_mail";

/** Ensures mail settings can be stored (runs on every mail read/write). */
export function ensureAppSettingsTable(): void {
  initDb();
  getDb().exec(`
    create table if not exists app_settings (
      key text primary key,
      value text not null,
      updated_at integer not null
    )
  `);
}

export type StoredMailConfig = {
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom?: string;
  smtpHost?: string;
  smtpPort?: number;
  resendApiKey?: string;
  resendFrom?: string;
};

export type EffectiveMailConfig = {
  resendApiKey?: string;
  resendFrom?: string;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom?: string;
  smtpHost?: string;
  smtpPort?: number;
  source: "database" | "environment" | "none";
};

export function loadStoredMailConfig(): StoredMailConfig | null {
  ensureAppSettingsTable();
  try {
    const row = getDb()
      .prepare("select value from app_settings where key = ?")
      .get(MAIL_SETTINGS_KEY) as { value: string } | undefined;
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as StoredMailConfig;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredMailConfig(patch: StoredMailConfig): StoredMailConfig {
  ensureAppSettingsTable();
  const db = getDb();
  const prev = loadStoredMailConfig() ?? {};
  const next: StoredMailConfig = { ...prev };

  if (patch.smtpUser !== undefined) next.smtpUser = patch.smtpUser.trim();
  if (patch.smtpPass !== undefined && patch.smtpPass.trim()) {
    next.smtpPass = patch.smtpPass.replace(/\s+/g, "");
  }
  if (patch.smtpFrom !== undefined) next.smtpFrom = patch.smtpFrom.trim();
  if (patch.smtpHost !== undefined) next.smtpHost = patch.smtpHost.trim() || "smtp.gmail.com";
  if (patch.smtpPort !== undefined) next.smtpPort = patch.smtpPort;
  if (patch.resendApiKey !== undefined && patch.resendApiKey.trim()) {
    next.resendApiKey = patch.resendApiKey.trim();
  }
  if (patch.resendFrom !== undefined) next.resendFrom = patch.resendFrom.trim();

  const now = Date.now();
  db.prepare(
    "insert into app_settings (key, value, updated_at) values (?, ?, ?) on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at",
  ).run(MAIL_SETTINGS_KEY, JSON.stringify(next), now);

  return next;
}

export function getEffectiveMailConfig(): EffectiveMailConfig {
  const stored = loadStoredMailConfig();
  const envResend = process.env.RESEND_API_KEY?.trim();
  const envSmtpUser = process.env.SMTP_USER?.trim();
  const envSmtpPass = process.env.SMTP_PASS?.trim();

  if (stored?.resendApiKey?.trim()) {
    return {
      source: "database",
      resendApiKey: stored.resendApiKey.trim(),
      resendFrom:
        stored.resendFrom?.trim() ||
        process.env.RESEND_FROM?.trim() ||
        "Task Management <onboarding@resend.dev>",
    };
  }

  if (stored?.smtpUser?.trim() && stored?.smtpPass?.trim()) {
    return {
      source: "database",
      smtpUser: stored.smtpUser.trim(),
      smtpPass: stored.smtpPass,
      smtpFrom: stored.smtpFrom?.trim() || stored.smtpUser.trim(),
      smtpHost: stored.smtpHost?.trim() || process.env.SMTP_HOST?.trim() || "smtp.gmail.com",
      smtpPort: stored.smtpPort ?? Number(process.env.SMTP_PORT || 587),
    };
  }

  if (envResend) {
    return {
      source: "environment",
      resendApiKey: envResend,
      resendFrom:
        process.env.RESEND_FROM?.trim() ||
        process.env.SMTP_FROM?.trim() ||
        "Task Management <onboarding@resend.dev>",
    };
  }

  if (envSmtpUser && envSmtpPass) {
    return {
      source: "environment",
      smtpUser: envSmtpUser,
      smtpPass: envSmtpPass.replace(/\s+/g, ""),
      smtpFrom: process.env.SMTP_FROM?.trim() || envSmtpUser,
      smtpHost: process.env.SMTP_HOST?.trim() || "smtp.gmail.com",
      smtpPort: Number(process.env.SMTP_PORT || 587),
    };
  }

  return { source: "none" };
}

export function isMailConfigured(config: EffectiveMailConfig = getEffectiveMailConfig()): boolean {
  if (config.resendApiKey) return true;
  return Boolean(config.smtpUser && config.smtpPass);
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return email;
  if (local.length <= 2) return `**@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}
