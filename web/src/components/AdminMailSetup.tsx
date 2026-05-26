"use client";

import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPost, apiPut } from "@/lib/api";

type MailStatus = {
  configured: boolean;
  source?: string;
  smtpUser?: string;
  smtpFrom?: string;
  hasSmtpPassword?: boolean;
  senderHint?: string | null;
};

export function AdminMailSetup({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpPass, setSmtpPass] = useState("");
  const [smtpFrom, setSmtpFrom] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<MailStatus>("/api/admin/mail");
      setStatus(res);
      setSmtpUser(res.smtpUser ?? "");
      setSmtpFrom(res.smtpFrom ?? res.smtpUser ?? "");
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = async () => {
    if (!smtpUser.trim()) {
      setError("Enter your Gmail address.");
      return;
    }
    if (!status?.hasSmtpPassword && !smtpPass.trim()) {
      setError("Enter your Google App Password (required the first time).");
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiPut<{
        ok: boolean;
        configured: boolean;
        hasSmtpPassword?: boolean;
      }>("/api/admin/mail", {
        smtpUser,
        smtpPass: smtpPass || undefined,
        smtpFrom: smtpFrom || smtpUser,
      });
      setMessage(
        res.configured
          ? "Email saved. Assign a task to notify users, or send a test email."
          : "Saved — enter Gmail address and App Password to finish setup.",
      );
      setSmtpPass("");
      await refresh();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to save email settings");
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiPost<{ ok: boolean; email?: { sent: boolean; to?: string } }>(
        "/api/admin/mail",
        {},
      );
      if (res.email?.sent && res.email.to) {
        setMessage(`Test email sent to ${res.email.to}. Check inbox and spam.`);
      } else {
        setMessage("Test email sent.");
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Test email failed");
    } finally {
      setTesting(false);
    }
  };

  if (loading && !status) {
    return (
      <p className={compact ? "text-xs text-white/50" : "text-sm text-white/50"}>
        Loading email settings…
      </p>
    );
  }

  const configured = Boolean(status?.configured);

  return (
    <div
      className={
        compact
          ? "rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-3"
          : "rounded-xl border border-white/10 bg-white/[0.03] p-5 space-y-4"
      }
    >
      <div>
        <h4 className={compact ? "text-sm font-semibold text-amber-200" : "text-base font-semibold text-white"}>
          Task assignment emails
        </h4>
        <p className={compact ? "text-xs text-white/55 mt-1" : "text-sm text-white/50 mt-1"}>
          When you assign a task, the assignee gets an email at their account address (e.g. Gmail).
          {configured ? (
            <span className="text-emerald-400"> Sending is enabled{status?.senderHint ? ` (${status.senderHint})` : ""}.</span>
          ) : (
            <span className="text-amber-300"> Not configured yet — save Gmail + App Password below, then use Send test.</span>
          )}
        </p>
        <p className={compact ? "text-[11px] text-white/45 mt-2" : "text-xs text-white/45 mt-2"}>
          Assignees receive mail at their profile email. You also get a copy in your Gmail inbox when you assign someone else.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="text-xs text-white/50">Gmail address (sender)</span>
          <input
            type="email"
            className="mt-1 w-full rounded-lg border border-white/15 bg-[#0d0d14] px-3 py-2 text-sm text-white"
            placeholder="admin@gmail.com"
            value={smtpUser}
            onChange={(e) => setSmtpUser(e.target.value)}
          />
        </label>
        <label className="block sm:col-span-2">
          <span className="text-xs text-white/50">
            Google App Password{" "}
            <a
              href="https://myaccount.google.com/apppasswords"
              target="_blank"
              rel="noreferrer"
              className="text-blue-400 hover:underline"
            >
              (create one)
            </a>
          </span>
          <input
            type="password"
            className="mt-1 w-full rounded-lg border border-white/15 bg-[#0d0d14] px-3 py-2 text-sm text-white"
            placeholder={status?.hasSmtpPassword ? "•••••••• (leave blank to keep)" : "16-character app password"}
            value={smtpPass}
            onChange={(e) => setSmtpPass(e.target.value)}
            autoComplete="new-password"
          />
        </label>
        <label className="block sm:col-span-2">
          <span className="text-xs text-white/50">From address (usually same as Gmail)</span>
          <input
            type="email"
            className="mt-1 w-full rounded-lg border border-white/15 bg-[#0d0d14] px-3 py-2 text-sm text-white"
            placeholder="admin@gmail.com"
            value={smtpFrom}
            onChange={(e) => setSmtpFrom(e.target.value)}
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !smtpUser.trim()}
          className="rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-sm font-medium text-white"
        >
          {saving ? "Saving…" : "Save email settings"}
        </button>
        <button
          type="button"
          onClick={() => void test()}
          disabled={testing || !configured}
          className="rounded-lg border border-white/20 bg-white/5 hover:bg-white/10 disabled:opacity-50 px-4 py-2 text-sm text-white/90"
        >
          {testing ? "Sending…" : "Send test to my email"}
        </button>
      </div>

      {message ? <p className="text-xs text-emerald-400">{message}</p> : null}
      {error ? <p className="text-xs text-red-400">{error}</p> : null}

      {!compact ? (
        <p className="text-[11px] text-white/40 leading-relaxed">
          Requires 2-Step Verification on the Google account. Use an App Password, not your normal login password.
          Assignees receive mail at the email on their user profile when you click Assign Task.
        </p>
      ) : null}
    </div>
  );
}
