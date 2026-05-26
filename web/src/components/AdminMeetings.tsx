"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { Project } from "@/lib/types";
import { Card } from "./Card";
import { useRef } from "react";
import { apiGet } from "@/lib/api";

type Meeting = {
  id: string;
  title: string;
  startsAt: number;
  durationMin: number;
  location: string;
  agenda: string;
  attendees: string;
  project: string;
  projectId?: string;
  reminderMin: number;
  done?: boolean;
  likedBy?: number[];
  isLiked?: boolean;
  likeCount?: number;
};

function nowMs() {
  return Date.now();
}

function toLocalInputValue(ms: number) {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

function fmtWhen(ms: number) {
  const d = new Date(ms);
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AdminMeetings({
  allUsers = [],
  projects = []
}: {
  allUsers?: Array<{ id: string | number; email: string; name?: string | null; avatarUrl?: string | null }>;
  projects?: Project[];
}) {
  // Debug log to see what projects are being received
  useEffect(() => {
    console.log("AdminMeetings received projects:", projects?.length || 0, projects);
  }, [projects]);

  const [items, setItems] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMeetingId, setEditingMeetingId] = useState<string | null>(null);
  const [view, setView] = useState<"upcoming" | "archive">("upcoming");

  // Local projects state with fallback fetch when prop is empty
  const [localProjects, setLocalProjects] = useState<Project[]>([]);
  const effectiveProjects = projects?.length ? projects : localProjects;

  // Fetch projects on component mount if prop is empty
  useEffect(() => {
    if (!projects?.length && !localProjects.length) {
      apiGet<{ items: Project[] }>("/api/projects")
        .then((data) => {
          console.log("Fetched projects on mount:", data.items?.length, data.items);
          setLocalProjects(data.items || []);
        })
        .catch((err) => console.error("Failed to fetch projects:", err));
    }
  }, [projects, localProjects.length]);

  // Also fetch when modal opens (in case projects were added)
  useEffect(() => {
    if (modalOpen) {
      apiGet<{ items: Project[] }>("/api/projects")
        .then((data) => {
          console.log("Refreshed projects on modal open:", data.items?.length);
          setLocalProjects(data.items || []);
        })
        .catch((err) => console.error("Failed to refresh projects:", err));
    }
  }, [modalOpen]);

  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState(() =>
    toLocalInputValue(nowMs() + 60 * 60 * 1000),
  );
  const [durationMin, setDurationMin] = useState(30);
  const [projectId, setProjectId] = useState<string>("");
  const [location, setLocation] = useState("Online");
  const [attendees, setAttendees] = useState<string[]>([]);
  const [agenda, setAgenda] = useState("");
  const [reminderMin, setReminderMin] = useState(15);
  const [toast, setToast] = useState<string | null>(null);

  // New-meeting extras
  const [archiveOnCreate, setArchiveOnCreate] = useState(false);
  const [createAttachFile, setCreateAttachFile] = useState<File | null>(null);

  const [attachTargetMeetingId, setAttachTargetMeetingId] = useState<string | null>(null);
  const attachFileInputRef = useRef<HTMLInputElement | null>(null);

  const openMeetingProject = (meeting: Meeting) => {
    const pid = meeting.projectId ? String(meeting.projectId) : "";
    const project = pid ? effectiveProjects.find((p) => String(p.id) === pid) : undefined;
    if (!project) {
      setToast("Project not found for this meeting");
      setTimeout(() => setToast(null), 2500);
      return;
    }

    if (project.linkUrl && String(project.linkUrl).trim()) {
      const raw = String(project.linkUrl).trim();
      const href = raw.startsWith("http://") || raw.startsWith("https://") ? raw : `https://${raw}`;
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }

    if (Number(project.hasFile)) {
      const href = `/api/projects/${encodeURIComponent(String(project.id))}/file`;
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }

    setToast("This project has no viewable link or file yet");
    setTimeout(() => setToast(null), 2500);
  };

  const attachFile = async (meetingId: string, file: File) => {
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}/attachments`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) throw new Error("Failed to upload attachment");
      const data = await res.json().catch(() => null) as { createdAt?: number; name?: string } | null;
      const createdAt = data?.createdAt ? new Date(data.createdAt) : null;
      const timeStr = createdAt ? createdAt.toLocaleString() : "";
      setToast(`Attached ${data?.name ?? file.name}${timeStr ? ` at ${timeStr}` : ""}`);
      setTimeout(() => setToast(null), 3000);
    } catch (e) {
      console.error("Failed to attach file:", e);
      setToast("Failed to attach file");
      setTimeout(() => setToast(null), 3000);
    }
  };

  // Fetch meetings from API
  const fetchMeetings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/meetings");
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      const mapped = (data.items || []).map((m: any) => ({
        id: m.id,
        title: m.title,
        startsAt: m.startsAt,
        durationMin: m.durationMin,
        location: m.location,
        agenda: m.agenda,
        attendees: m.attendees,
        project: m.project,
        projectId: m.projectId,
        reminderMin: m.reminderMin,
        done: m.done,
        likedBy: m.likedBy || [],
        isLiked: m.isLiked || false,
        likeCount: m.likeCount || 0,
      })) as Meeting[];
      setItems(mapped);
    } catch (e) {
      console.error("Failed to load meetings:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  const upcoming = useMemo(() => {
    return items.filter((m) => !m.done).sort((a, b) => a.startsAt - b.startsAt);
  }, [items]);

  const archived = useMemo(() => {
    return items.filter((m) => Boolean(m.done)).sort((a, b) => b.startsAt - a.startsAt);
  }, [items]);

  const overdue = useMemo(() => {
    const n = nowMs();
    return items
      .filter((m) => !m.done)
      .filter((m) => m.startsAt + (m.durationMin || 30) * 60_000 < n)
      .sort((a, b) => b.startsAt - a.startsAt);
  }, [items]);

  const nextMeeting =
    upcoming.find(
      (m) => m.startsAt + (m.durationMin || 30) * 60_000 >= nowMs(),
    ) ??
    upcoming[0] ??
    null;

  const createMeeting = async () => {
    const safeTitle = title.trim();
    if (!safeTitle) {
      setToast("Meeting title is required");
      setTimeout(() => setToast(null), 2500);
      return;
    }
    const startMs = new Date(startsAt).getTime();
    if (!Number.isFinite(startMs)) {
      setToast("Invalid date/time");
      setTimeout(() => setToast(null), 2500);
      return;
    }

    const selectedProjectName = projects.find(p => String(p.id) === projectId)?.name || "General";
    const attendeeNames = attendees.map(id => {
      const u = allUsers.find(user => String(user.id) === id);
      return u ? (u.name || u.email) : id;
    }).join(", ");

    const payload = {
      title: safeTitle,
      startsAt: startMs,
      durationMin: Math.max(1, Math.min(480, Number(durationMin) || 30)),
      project: selectedProjectName,
      projectId: projectId || undefined,
      location: location.trim(),
      attendees: attendeeNames,
      agenda: agenda.trim(),
      reminderMin: Math.max(0, Math.min(240, Number(reminderMin) || 15)),
    };

    try {
      let affectedId: string | null = editingMeetingId;

      if (editingMeetingId) {
        const res = await fetch("/api/meetings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: editingMeetingId,
            title: payload.title,
            startsAt: payload.startsAt,
            durationMin: payload.durationMin,
            project: payload.project,
            projectId: payload.projectId,
            location: payload.location,
            attendees: payload.attendees,
            agenda: payload.agenda,
          }),
        });
        if (!res.ok) throw new Error("Failed to update");
      } else {
        const res = await fetch("/api/meetings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error("Failed to create");

        const data = (await res.json().catch(() => null)) as { id?: string } | null;
        affectedId = data?.id ? String(data.id) : null;

        if (archiveOnCreate && affectedId) {
          await fetch("/api/meetings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: affectedId, done: true }),
          }).catch(() => null);
        }
      }

      const fileToAttach = createAttachFile;
      if (fileToAttach && affectedId) {
        await attachFile(affectedId, fileToAttach);
      }

      await fetchMeetings();

      setModalOpen(false);
      setEditingMeetingId(null);
      setTitle("");
      setAgenda("");
      setAttendees([]);
      setProjectId("");
      setArchiveOnCreate(false);
      setCreateAttachFile(null);
      setToast(editingMeetingId ? "Meeting updated" : "Meeting added");
      setTimeout(() => setToast(null), 2500);
    } catch (e) {
      setToast("Failed to save meeting");
      setTimeout(() => setToast(null), 2500);
    }
  };

  const toggleDone = async (id: string) => {
    const current = items.find(m => m.id === id);
    if (!current) return;
    try {
      await fetch("/api/meetings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, done: !current.done }),
      });
      await fetchMeetings();
    } catch (e) {
      console.error("Failed to update meeting:", e);
    }
  };

  const archiveMeeting = async (id: string) => {
    // Archive means done=1 (so it disappears from upcoming and shows only overdue)
    try {
      await fetch("/api/meetings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, done: true }),
      });
      await fetchMeetings();
    } catch (e) {
      console.error("Failed to archive meeting:", e);
    }
  };

  const unarchiveMeeting = async (id: string) => {
    try {
      await fetch("/api/meetings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, done: false }),
      });
      await fetchMeetings();
    } catch (e) {
      console.error("Failed to unarchive meeting:", e);
    }
  };

  const openEditMeeting = (meeting: Meeting) => {
    setEditingMeetingId(meeting.id);
    setTitle(meeting.title || "");
    setStartsAt(toLocalInputValue(meeting.startsAt));
    setDurationMin(meeting.durationMin || 30);
    setProjectId(meeting.projectId ? String(meeting.projectId) : "");
    setLocation(meeting.location || "Online");
    setAgenda(meeting.agenda || "");
    setReminderMin(meeting.reminderMin || 15);
    setAttendees([]);
    setArchiveOnCreate(false);
    setCreateAttachFile(null);
    setModalOpen(true);
  };

  const removeMeeting = async (id: string) => {
    try {
      await fetch(`/api/meetings?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await fetchMeetings();
    } catch (e) {
      console.error("Failed to delete meeting:", e);
    }
  };

  return (
    <div className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-6 mb-8">
        <div>
          <h2 className="text-xl font-bold text-white">Admin Meetings</h2>
          <p className="mt-1 text-sm text-white/50">
            Schedule and manage project synchronization meetings.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-1 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setView("upcoming")}
              className={
                "rounded-xl px-4 py-2 text-sm font-semibold transition-all " +
                (view === "upcoming"
                  ? "bg-blue-600 text-white shadow"
                  : "text-white/60 hover:text-white hover:bg-white/5")
              }
            >
              Upcoming
            </button>
            <button
              type="button"
              onClick={() => setView("archive")}
              className={
                "rounded-xl px-4 py-2 text-sm font-semibold transition-all " +
                (view === "archive"
                  ? "bg-blue-600 text-white shadow"
                  : "text-white/60 hover:text-white hover:bg-white/5")
              }
            >
              Archive
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingMeetingId(null);
              setTitle("");
              setStartsAt(toLocalInputValue(nowMs() + 60 * 60 * 1000));
              setDurationMin(30);
              setProjectId("");
              setLocation("Online");
              setAttendees([]);
              setAgenda("");
              setReminderMin(15);
              setArchiveOnCreate(false);
              setCreateAttachFile(null);
              setModalOpen(true);
            }}
            className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition-all hover:bg-blue-500 active:scale-95"
          >
            <span className="text-lg">+</span>
            New Meeting
          </button>
        </div>
      </div>

      {toast ? (
        <div className="mb-6 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-400 flex items-center gap-2 font-medium">
          <span className="text-emerald-400">✓</span> {toast}
        </div>
      ) : null}

      {view === "archive" ? (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="text-xs font-bold uppercase tracking-wider text-white/30">
              Archived Meetings
            </div>
            <div className="px-2 py-1 rounded-lg bg-white/5 border border-white/10 text-white/60 text-[10px] font-bold">
              {archived.length} Total
            </div>
          </div>

          {archived.length ? (
            <div className="space-y-3">
              {archived.map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 flex items-center gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="text-sm font-semibold text-white">{m.title}</div>
                      <span className="px-1.5 py-0.5 rounded-md bg-white/5 text-white/60 text-[9px] font-bold uppercase border border-white/10">
                        {m.project || "General"}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-white/45">
                      <span className="text-white/60 font-semibold">Time:</span>{" "}
                      {fmtWhen(m.startsAt)} • {m.durationMin}m • {m.location || "Online"}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => unarchiveMeeting(m.id)}
                      className="h-8 px-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 hover:bg-emerald-500 hover:text-white transition-all text-xs font-semibold"
                      title="Unarchive meeting"
                    >
                      ↩ Unarchive
                    </button>
                    <button
                      onClick={() => removeMeeting(m.id)}
                      className="h-8 w-8 rounded-lg flex items-center justify-center bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500 hover:text-white transition-all"
                      title="Delete"
                    >
                      🗑
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-16 text-center text-white/40 text-sm">
              No archived meetings yet.
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
        {/* Sidebar: Next up and Overdue */}
        <div className="lg:col-span-4 space-y-6">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6 flex flex-col">
            <div className="text-xs font-bold uppercase tracking-wider text-white/30 mb-4 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              Focus Meeting
            </div>
            {nextMeeting ? (
              <div className="flex-1 flex flex-col">
                <div className="text-lg font-bold text-white mb-2 leading-tight">
                  {nextMeeting.title}
                </div>
                <div className="flex items-center gap-2 text-sm text-white/50 mb-3">
                  <span className="text-blue-400 font-semibold">Time:</span>
                  <span className="text-blue-400">{fmtWhen(nextMeeting.startsAt)}</span>
                  <span className="w-1 h-1 rounded-full bg-white/20" />
                  <span>{nextMeeting.durationMin} min</span>
                </div>

                <div className="flex flex-wrap gap-2 mb-6">
                  <div className="flex items-center gap-2 text-xs text-white/60 bg-white/5 px-2 py-1 rounded-lg border border-white/5">
                    <span className="text-emerald-400">📍</span> {nextMeeting.location || "Online"}
                  </div>
                </div>

                {nextMeeting.agenda ? (
                  <div className="text-sm text-white/40 bg-black/20 p-4 rounded-xl border border-white/5 italic flex-1 min-h-[80px]">
                    "{nextMeeting.agenda}"
                  </div>
                ) : <div className="flex-1" />}

                <div className="flex items-center gap-3 mt-6">
                  <button
                    type="button"
                    onClick={() => openEditMeeting(nextMeeting)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-blue-500/30 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20 transition-all text-sm font-semibold"
                  >
                    ✏ Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachTargetMeetingId(nextMeeting.id);
                      attachFileInputRef.current?.click();
                    }}
                    className="flex-1 rounded-xl bg-white/5 border border-white/10 py-2.5 text-sm font-semibold text-white/80 hover:bg-blue-500/20 hover:border-blue-500/40 hover:text-blue-200 transition-all active:scale-[0.98]"
                    title="Attach file"
                  >
                    📎 Attach File
                  </button>
                  <button
                    type="button"
                    onClick={() => archiveMeeting(nextMeeting.id)}
                    className="flex-1 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 transition-all active:scale-[0.98]"
                  >
                    ⏱ Archive
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center">
                <p className="text-sm text-white/30 italic font-medium">No active meetings</p>
                <div className="mt-3 flex items-center justify-center gap-4 text-[10px] font-bold uppercase tracking-wider text-white/20">
                  <span>Time</span>
                  <span>Archive</span>
                  <span>Attach File</span>
                </div>
              </div>
            )}
          </div>

          {overdue.length > 0 && (
            <div className="rounded-2xl border border-amber-500/20 bg-gradient-to-b from-amber-500/10 to-amber-500/[0.02] p-6 overflow-hidden">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-500/70">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  Overdue Meetings
                </div>
                <div className="text-[10px] font-bold text-amber-500/60 bg-amber-500/10 border border-amber-500/20 px-2 py-1 rounded-full">
                  {overdue.length} total
                </div>
              </div>
              <div className="space-y-2">
                {overdue.slice(0, 3).map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-2xl bg-black/20 border border-white/5 flex items-center justify-between gap-3 hover:border-amber-500/20 hover:bg-black/30 transition-all"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-white/90 truncate">
                        {m.title}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-white/40">
                        <span className="text-amber-400/70 font-semibold">
                          Time: {fmtWhen(m.startsAt)}
                        </span>
                      </div>
                    </div>

                    {/* Attendees Display */}
                    <div className="flex-shrink-0 px-2">
                      <div className="flex flex-col items-center">
                        <span className="text-[8px] text-white/30 uppercase font-bold tracking-wider mb-0.5">Attendees</span>
                        <div className="flex items-center -space-x-1">
                          {(() => {
                            const attendeeIds = m.attendees ? m.attendees.split(',').filter(id => id.trim()) : [];
                            const attendeeUsers = attendeeIds.map(id => allUsers.find(u => String(u.id) === id.trim())).filter(Boolean);
                            if (attendeeUsers.length === 0) {
                              return <span className="text-[9px] text-white/40">-</span>;
                            }
                            return (
                              <>
                                {attendeeUsers.slice(0, 2).map((u) => (
                                  <div
                                    key={String(u!.id)}
                                    className="w-5 h-5 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-[8px] font-bold text-emerald-300"
                                    title={u!.name || u!.email}
                                  >
                                    {u!.name ? u!.name[0].toUpperCase() : u!.email[0].toUpperCase()}
                                  </div>
                                ))}
                                {attendeeUsers.length > 2 && (
                                  <div className="w-5 h-5 rounded-full bg-white/10 border border-white/20 flex items-center justify-center text-[7px] font-bold text-white/60">
                                    +{attendeeUsers.length - 2}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => archiveMeeting(m.id)}
                        className="h-8 px-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-500 hover:bg-amber-500 hover:text-white transition-all text-xs flex items-center justify-center gap-1.5"
                        title="Archive meeting"
                      >
                        ⏱
                        <span className="text-[10px] font-semibold">Archive</span>
                      </button>
                      <button
                        onClick={() => {
                          setAttachTargetMeetingId(m.id);
                          attachFileInputRef.current?.click();
                        }}
                        className="h-8 px-2 rounded-xl bg-white/5 border border-white/10 text-white/40 hover:bg-blue-500/20 hover:border-blue-500/40 hover:text-blue-300 transition-all flex items-center justify-center gap-1.5"
                        title="Attach file"
                      >
                        📎
                        <span className="text-[10px] font-semibold">Attach File</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Main Content: Schedule List */}
        <div className="lg:col-span-8">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6 min-h-[500px] flex flex-col">
            <div className="flex items-center justify-between mb-6">
              <div className="text-xs font-bold uppercase tracking-wider text-white/30">
                Strategic Timeline
              </div>
              <div className="px-2 py-1 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[10px] font-bold">
                {upcoming.length} Upcoming
              </div>
            </div>

            {/* Column hints (visible even when there are no meetings) */}
            <div className="mb-3 flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-wider text-white/25">
              <span>Time</span>
              <span className="flex items-center gap-3">
                <span>Archive</span>
                <span>Attach File</span>
              </span>
            </div>

            <div className="space-y-3 overflow-y-auto max-h-[600px] pr-2 scrollbar-thin">
              {upcoming.map((m) => (
                <div
                  key={m.id}
                  className="group rounded-2xl border border-white/5 bg-white/[0.02] p-4 flex items-center gap-4 transition-all hover:bg-white/[0.05] hover:border-white/10"
                >
                  <div className="w-12 h-12 rounded-xl bg-white/5 flex flex-col items-center justify-center border border-white/5 flex-shrink-0">
                    <span className="text-[10px] text-white/30 font-bold uppercase">
                      {new Date(m.startsAt).toLocaleDateString(undefined, { month: 'short' })}
                    </span>
                    <span className="text-base font-bold text-white leading-none">
                      {new Date(m.startsAt).getDate()}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                      <h4 className="text-sm font-semibold text-white">
                        {m.title}
                      </h4>
                    </div>
                      <div className="flex items-center gap-3 text-[11px] text-white/40 font-medium whitespace-nowrap overflow-hidden">
                        <span>
                          <span className="text-white/60 font-semibold">Time:</span>{" "}
                          {new Date(m.startsAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                        </span>
                        <span>•</span>
                        <span>{m.durationMin}m</span>
                        <span>•</span>
                        <span className="truncate">{m.location || "Online"}</span>
                      </div>
                  </div>

                  <div className="flex items-center gap-2 opacity-100 transition-all">
                    <button
                      onClick={() => openEditMeeting(m)}
                      className="h-8 px-2 rounded-lg flex items-center justify-center text-xs font-semibold transition-all bg-blue-500/10 border border-blue-500/30 text-blue-300 hover:bg-blue-500/20"
                      title="Edit meeting"
                    >
                      ✏ Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => openMeetingProject(m)}
                      className="h-8 px-2 rounded-lg flex items-center justify-center bg-white/5 border border-white/10 text-white/70 hover:bg-white/10 transition-all gap-1.5"
                      title="View project"
                    >
                      📁
                      <span className="text-[10px] font-semibold">View Project</span>
                    </button>
                    <button
                        onClick={() => archiveMeeting(m.id)}
                        className="h-8 px-2 rounded-lg flex items-center justify-center bg-amber-500/10 border border-amber-500/20 text-amber-400 hover:bg-amber-500 hover:text-white transition-all gap-1.5"
                        title="Archive meeting"
                    >
                        ⏱
                        <span className="text-[10px] font-semibold">Archive</span>
                    </button>
                      <button
                        onClick={() => {
                          setAttachTargetMeetingId(m.id);
                          attachFileInputRef.current?.click();
                        }}
                        className="h-8 px-2 rounded-lg flex items-center justify-center bg-white/5 border border-white/10 text-white/40 hover:bg-blue-500/20 hover:border-blue-500/40 hover:text-blue-300 transition-all gap-1.5"
                        title="Attach file"
                      >
                        📎
                        <span className="text-[10px] font-semibold">Attach File</span>
                      </button>
                    <button
                      onClick={() => removeMeeting(m.id)}
                      className="h-8 w-8 rounded-lg flex items-center justify-center bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500 hover:text-white transition-all"
                    >
                      🗑
                    </button>
                  </div>
                </div>
              ))}

              {upcoming.length === 0 && (
                <div className="py-20 text-center flex flex-col items-center gap-3 grayscale opacity-30">
                  <div className="w-16 h-16 rounded-full border-2 border-dashed border-white/20 flex items-center justify-center text-2xl">
                    🗓️
                  </div>
                  <p className="text-sm font-semibold text-white">Quiet schedule</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      )}

      {modalOpen && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 backdrop-blur-sm px-4 p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setModalOpen(false);
              setEditingMeetingId(null);
              setArchiveOnCreate(false);
              setCreateAttachFile(null);
            }
          }}
        >
          <div className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#191922] overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-white/5 flex items-center justify-between">
              <div>
                <h3 className="text-xl font-bold text-white">{editingMeetingId ? "Edit Meeting" : "Schedule Meeting"}</h3>
                <p className="text-xs text-white/40 mt-1">
                  {editingMeetingId ? "Update the meeting details." : "Fill in the details for the new meeting sync."}
                </p>
              </div>
              <button
                onClick={() => {
                  setModalOpen(false);
                  setEditingMeetingId(null);
                  setArchiveOnCreate(false);
                  setCreateAttachFile(null);
                }}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/40 hover:bg-white/10 hover:text-white transition-all"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-thin">
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <label className="text-xs font-semibold text-white/50 ml-1">Meeting Title</label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white outline-none focus:border-blue-500/50 transition-all font-medium"
                    placeholder="e.g. Q3 Roadmap Deep-Dive"
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="grid gap-1.5">
                      <label className="text-xs font-semibold text-white/50 ml-1">Time</label>
                    <input
                      type="datetime-local"
                      value={startsAt}
                      onChange={(e) => setStartsAt(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white outline-none focus:border-blue-500/50 [color-scheme:dark]"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <label className="text-xs font-semibold text-white/50 ml-1">Duration (Min)</label>
                    <input
                      type="number"
                      value={durationMin}
                      onChange={(e) => setDurationMin(Number(e.target.value))}
                      className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white outline-none focus:border-blue-500/50"
                      min={10}
                    />
                  </div>
                </div>

                  {!editingMeetingId ? (
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="grid gap-1.5">
                      <label className="text-xs font-semibold text-white/50 ml-1">Archive</label>
                      <label className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white/80 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={archiveOnCreate}
                          onChange={(e) => setArchiveOnCreate(e.target.checked)}
                          className="h-4 w-4"
                        />
                        Archive meeting immediately
                      </label>
                    </div>

                    <div className="grid gap-1.5">
                      <label className="text-xs font-semibold text-white/50 ml-1">Attach File</label>
                      <input
                        type="file"
                        className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white outline-none focus:border-blue-500/50"
                        onChange={(e) => {
                          const file = e.target.files?.[0] ?? null;
                          setCreateAttachFile(file);
                        }}
                      />
                      {createAttachFile ? (
                        <div className="flex items-center justify-between gap-3 text-xs text-white/60">
                          <span className="truncate">{createAttachFile.name}</span>
                          <button
                            type="button"
                            onClick={() => setCreateAttachFile(null)}
                            className="rounded-lg border border-white/10 bg-white/5 px-3 py-1 text-white/70 hover:bg-white/10"
                          >
                            Remove
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                  ) : null}

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="grid gap-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-white/50 ml-1">Strategic Project</label>
                      <button
                        type="button"
                        onClick={() => {
                          apiGet<{ items: Project[] }>("/api/projects")
                            .then((data) => {
                              setLocalProjects(data.items || []);
                            })
                            .catch((err) => console.error("Failed to refresh projects:", err));
                        }}
                        className="text-[10px] text-blue-400 hover:text-blue-300 underline"
                      >
                        Refresh list
                      </button>
                    </div>
                    <select
                      value={projectId}
                      onChange={(e) => setProjectId(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white outline-none focus:border-blue-500/50 appearance-none transition-all font-medium"
                    >
                      <option value="" className="bg-[#191922]">General / None</option>
                      {effectiveProjects.length === 0 && (
                        <option disabled className="bg-[#191922] text-white/40">Loading projects...</option>
                      )}
                      {effectiveProjects.map((p) => (
                        <option key={p.id} value={p.id} className="bg-[#191922]">{p.name}</option>
                      ))}
                    </select>
                    {effectiveProjects.length === 0 && (
                      <p className="text-[10px] text-amber-400/80">No projects found. Click "Refresh list" or add projects first.</p>
                    )}
                  </div>
                  <div className="grid gap-1.5">
                    <label className="text-xs font-semibold text-white/50 ml-1">Venue / Platform</label>
                    <select
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white outline-none focus:border-blue-500/50 appearance-none transition-all font-medium"
                    >
                      <option value="Online" className="bg-[#191922]">Online</option>
                      <option value="Onsite" className="bg-[#191922]">Onsite</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <label className="text-xs font-semibold text-white/50 ml-1">Participants ({attendees.length})</label>
                  <div className="flex flex-wrap gap-2 max-h-[150px] overflow-y-auto rounded-xl border border-white/10 bg-black/20 p-3 scrollbar-thin">
                    {allUsers.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          if (attendees.includes(String(u.id))) setAttendees(attendees.filter(id => id !== String(u.id)));
                          else setAttendees([...attendees, String(u.id)]);
                        }}
                        className={`flex items-center gap-2 p-1.5 rounded-lg border transition-all ${attendees.includes(String(u.id))
                          ? "bg-blue-600/20 border-blue-500/40 text-white"
                          : "bg-white/5 border-white/5 text-white/50 hover:border-white/20"
                          }`}
                      >
                        <div className="w-5 h-5 rounded-md overflow-hidden bg-white/10 flex items-center justify-center text-[10px]">
                          {u.avatarUrl ? <img src={u.avatarUrl} alt="" className="w-full h-full object-cover" /> : (u.name || u.email)[0].toUpperCase()}
                        </div>
                        <span className="text-[10px] whitespace-nowrap">{u.name || u.email.split('@')[0]}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <label className="text-xs font-semibold text-white/50 ml-1">Agenda / Context</label>
                  <textarea
                    value={agenda}
                    onChange={(e) => setAgenda(e.target.value)}
                    className="w-full min-h-[100px] rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none focus:border-blue-500/50 transition-all font-medium resize-none"
                    placeholder="Meeting objectives..."
                  />
                </div>
              </div>
            </div>

            <div className="p-6 border-t border-white/5 bg-black/10 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingMeetingId(null);
                  setArchiveOnCreate(false);
                  setCreateAttachFile(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white/40 hover:text-white transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createMeeting}
                className="rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-bold text-white transition-all hover:bg-blue-500 active:scale-95"
              >
                {editingMeetingId ? "Save Changes" : "Schedule Sync"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Hidden file input used by the "Attach File" meeting button */}
      <input
        ref={attachFileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file || !attachTargetMeetingId) return;
          void attachFile(attachTargetMeetingId, file);
          e.target.value = "";
          setAttachTargetMeetingId(null);
        }}
      />
    </div>
  );
}
