import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Modal,
  StyleSheet,
  ActivityIndicator,
  Dimensions,
} from "react-native";
import { apiGet, apiPost, getToken, isApiUnauthorized } from "../lib/api";

const SCREEN_WIDTH = Dimensions.get("window").width;

type TaskLike = {
  id: string;
  title: string;
  startDate: number | null;
  dueDate: number | null;
  status?: string;
  description?: string;
};

type MeetingLike = {
  id: string;
  title: string;
  startsAt: number;
  durationMin: number;
  location?: string;
  done?: boolean;
  likedBy?: number[];
  isLiked?: boolean;
  likeCount?: number;
  agenda?: string;
};

type AnnouncementLike = {
  id: string;
  title: string;
  event_start: number | null;
  body?: string;
};

type CalendarEvent = {
  id: string;
  kind: "task" | "meeting" | "announcement";
  title: string;
  when: number;
  durationMin?: number;
  location?: string;
  meta?: string;
  raw?: any;
};

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

interface UserCalendarProps {
  tasks?: TaskLike[];
  userId?: number;
}

export function UserCalendar({ tasks = [], userId }: UserCalendarProps) {
  const [meetings, setMeetings] = useState<MeetingLike[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementLike[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);

  // Filtering states
  const [showTasks, setShowTasks] = useState(true);
  const [showMeetings, setShowMeetings] = useState(true);
  const [showAnnouncements, setShowAnnouncements] = useState(true);

  const toggleLike = async (meetingId: string) => {
    try {
      const current = meetings.find(m => m.id === meetingId);
      if (!current) return;
      const action = current.isLiked ? "unlike" : "like";
      const data = await apiPost<{
        isLiked: boolean;
        likeCount: number;
        likedBy: number[];
      }>(`/api/meetings/${meetingId}`, { action });
      setMeetings(meetings.map(m =>
        m.id === meetingId
          ? { ...m, isLiked: data.isLiked, likeCount: data.likeCount, likedBy: data.likedBy }
          : m
      ));
      if (selected && selected.kind === "meeting" && selected.raw.id === meetingId) {
        setSelected({
          ...selected,
          raw: { ...selected.raw, isLiked: data.isLiked, likeCount: data.likeCount }
        });
      }
    } catch {
      // ignore — optimistic UI already updated in callers if needed
    }
  };

  useEffect(() => {
    let cancelled = false;
    const loadAll = async () => {
      setLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) {
          setMeetings([]);
          setAnnouncements([]);
          return;
        }
        // Fetch meetings from API
        const meetingsRes = await apiGet<{ items: any[] }>("/api/meetings");
        const mtgs: MeetingLike[] = (meetingsRes.items || []).map((m: any) => ({
          id: String(m.id ?? ""),
          title: String(m.title ?? ""),
          startsAt: Number(m.startsAt ?? m.starts_at ?? 0),
          durationMin: Number(m.durationMin ?? m.duration_min ?? 30),
          location: m.location ? String(m.location) : "",
          done: Boolean(m.done ?? false),
          likedBy: m.likedBy || [],
          isLiked: m.isLiked || false,
          likeCount: m.likeCount || 0,
          agenda: m.agenda || "",
        }));
        if (cancelled) return;
        setMeetings(mtgs);

        // Fetch announcements/events
        try {
          const res = await apiGet<{ items: any[] }>("/api/bulletin?type=EVENT");
          if (cancelled) return;
          const anns: AnnouncementLike[] = (res.items || []).map((a: any) => ({
            id: String(a.id ?? ""),
            title: String(a.title ?? ""),
            event_start: a.event_start == null ? null : Number(a.event_start),
            body: a.body ? String(a.body) : undefined,
          }));
          setAnnouncements(anns);
        } catch (e) {
          console.log("Failed to load announcements (this is ok):", e);
          setAnnouncements([]);
        }
      } catch (e: unknown) {
        if (cancelled) return;
        if (isApiUnauthorized(e)) {
          setMeetings([]);
          setAnnouncements([]);
          setError(null);
          return;
        }
        const msg = e instanceof Error ? e.message : "Failed to load calendar data";
        setError(msg);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadAll();
    return () => { cancelled = true; };
  }, []);

  const allEvents = useMemo<CalendarEvent[]>(() => {
    const out: CalendarEvent[] = [];

    // Add tasks
    tasks.forEach(t => {
      const when = t.dueDate ?? t.startDate;
      if (when) {
        out.push({
          id: `task_${t.id}`,
          kind: "task",
          title: t.title,
          when,
          raw: t,
        });
      }
    });

    // Add meetings (only if NOT done)
    meetings.filter(m => !m.done).forEach(m => {
      out.push({
        id: `meeting_${m.id}`,
        kind: "meeting",
        title: m.title || "Meeting",
        when: m.startsAt,
        durationMin: m.durationMin,
        location: m.location,
        meta: `${m.durationMin || 30} min${m.location ? ` • ${m.location}` : ""}`,
        raw: m,
      });
    });

    // Add announcements
    announcements.forEach(a => {
      if (a.event_start) {
        out.push({
          id: `ann_${a.id}`,
          kind: "announcement",
          title: a.title,
          when: a.event_start,
          raw: a,
        });
      }
    });

    return out.sort((a, b) => a.when - b.when);
  }, [tasks, meetings, announcements]);

  const filteredEvents = useMemo(() => {
    return allEvents.filter(ev => {
      if (ev.kind === "task") return showTasks;
      if (ev.kind === "meeting") return showMeetings;
      if (ev.kind === "announcement") return showAnnouncements;
      return true;
    });
  }, [allEvents, showTasks, showMeetings, showAnnouncements]);

  const days = useMemo(() => {
    const today = startOfDay(Date.now());
    // Show 14 days
    return Array.from({ length: 14 }).map((_, i) => {
      const dayMs = today + i * 24 * 60 * 60 * 1000;
      const dayEvents = filteredEvents.filter((ev) => startOfDay(ev.when) === dayMs);
      return { dayMs, events: dayEvents };
    });
  }, [filteredEvents]);

  const formatDate = (ms: number) => {
    const d = new Date(ms);
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  };

  const formatTime = (ms: number) => {
    const d = new Date(ms);
    return d.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  const formatDayHeader = (ms: number) => {
    const d = new Date(ms);
    const dayName = d.toLocaleDateString(undefined, { weekday: 'long' }).toUpperCase();
    return dayName;
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color="#3b82f6" style={{ marginTop: 40 }} />
      </View>
    );
  }

  // 4-column card width: (screenWidth - 16*2 padding - 10*3 gaps) / 4
  const CARD_WIDTH = (SCREEN_WIDTH - 32 - 30) / 4;

  return (
    <View style={styles.container}>
      {/* Header row: title left, filters right */}
      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={styles.title}>Personalized Timeline</Text>
          <Text style={styles.subtitle}>Your unified view of work, meetings, and events.</Text>
        </View>
        <View style={styles.filterRow}>
          <Pressable
            style={[styles.filterBtn, showTasks && styles.filterBtnTask]}
            onPress={() => setShowTasks(!showTasks)}
          >
            <Text style={[styles.filterBtnText, showTasks && styles.filterBtnTextActive]}>TASKS</Text>
          </Pressable>
          <Pressable
            style={[styles.filterBtn, showMeetings && styles.filterBtnMeeting]}
            onPress={() => setShowMeetings(!showMeetings)}
          >
            <Text style={[styles.filterBtnText, showMeetings && styles.filterBtnTextActive]}>MEETINGS</Text>
          </Pressable>
          <Pressable
            style={[styles.filterBtn, showAnnouncements && styles.filterBtnEvent]}
            onPress={() => setShowAnnouncements(!showAnnouncements)}
          >
            <Text style={[styles.filterBtnText, showAnnouncements && styles.filterBtnTextActive]}>EVENTS</Text>
          </Pressable>
        </View>
      </View>

      {error && (
        <View style={styles.errorBox}>
          <View style={styles.errorDot} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {/* 4-column calendar grid */}
      <ScrollView showsVerticalScrollIndicator={false} style={styles.scrollView}>
        <View style={styles.grid}>
          {days.map(({ dayMs, events: dayEvents }) => {
            const isToday = dayMs === startOfDay(Date.now());
            const d = new Date(dayMs);
            const dayName = d.toLocaleDateString(undefined, { weekday: "long" }).toUpperCase();
            const dateStr = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });

            return (
              <View
                key={dayMs}
                style={[
                  styles.dayCard,
                  { width: CARD_WIDTH },
                  isToday && styles.dayCardToday,
                ]}
              >
                {/* Day header */}
                <View style={styles.dayHeader}>
                  <Text style={[styles.dayName, isToday && styles.dayNameToday]}>{dayName}</Text>
                  <View style={styles.dayDateRow}>
                    <Text style={styles.dayDate}>{dateStr}</Text>
                    {isToday && (
                      <View style={styles.currentBadge}>
                        <Text style={styles.currentBadgeText}>CURRENT</Text>
                      </View>
                    )}
                  </View>
                </View>

                {/* Divider */}
                <View style={styles.dayDivider} />

                {/* Events */}
                <View style={styles.eventsArea}>
                  {dayEvents.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Text style={styles.emptyIcon}>✦</Text>
                      <Text style={styles.emptyText}>CLEAR</Text>
                    </View>
                  ) : (
                    dayEvents.map((ev) => {
                      const time = new Date(ev.when).toLocaleTimeString(undefined, {
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      });
                      const isTask = ev.kind === "task";
                      const isMeeting = ev.kind === "meeting";
                      const cardBg = isTask
                        ? "rgba(59,130,246,0.12)"
                        : isMeeting
                        ? "rgba(34,197,94,0.12)"
                        : "rgba(245,158,11,0.12)";
                      const cardBorder = isTask
                        ? "rgba(59,130,246,0.35)"
                        : isMeeting
                        ? "rgba(34,197,94,0.35)"
                        : "rgba(245,158,11,0.35)";
                      const timeColor = isTask ? "#60a5fa" : isMeeting ? "#4ade80" : "#fbbf24";
                      const icon = isTask ? "📋" : isMeeting ? "🗓️" : "📣";

                      return (
                        <Pressable
                          key={ev.id}
                          onPress={() => setSelected(ev)}
                          style={({ pressed }) => [
                            styles.eventCard,
                            {
                              backgroundColor: cardBg,
                              borderColor: cardBorder,
                              opacity: pressed ? 0.75 : 1,
                            },
                          ]}
                        >
                          {/* Time + icon row */}
                          <View style={styles.eventCardTop}>
                            <Text style={[styles.eventTime, { color: timeColor }]}>{time}</Text>
                            <Text style={styles.eventIcon}>{icon}</Text>
                          </View>
                          {/* Title */}
                          <Text style={styles.eventTitle} numberOfLines={2}>{ev.title}</Text>
                          {/* Location */}
                          {ev.location ? (
                            <Text style={[styles.eventLocation, { color: timeColor }]} numberOfLines={1}>
                              📍 {ev.location}
                            </Text>
                          ) : null}
                          {/* Like count on card */}
                          {isMeeting && (ev.raw?.likeCount ?? 0) > 0 && (
                            <Text style={styles.eventLikes}>❤️ {ev.raw.likeCount}</Text>
                          )}
                        </Pressable>
                      );
                    })
                  )}
                </View>
              </View>
            );
          })}
        </View>
        <View style={{ height: 32 }} />
      </ScrollView>

      {/* ── Detail Modal ── */}
      {selected && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setSelected(null)}
        >
          <Pressable style={styles.backdrop} onPress={() => setSelected(null)}>
            <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>

              {/* Modal Header */}
              <View style={[
                styles.modalHeader,
                selected.kind === "task" && { backgroundColor: "rgba(59,130,246,0.12)" },
                selected.kind === "meeting" && { backgroundColor: "rgba(16,185,129,0.12)" },
                selected.kind === "announcement" && { backgroundColor: "rgba(245,158,11,0.12)" },
              ]}>
                <View style={{ flex: 1 }}>
                  <Text style={[
                    styles.modalKindLabel,
                    selected.kind === "task" && { color: "#3b82f6" },
                    selected.kind === "meeting" && { color: "#10b981" },
                    selected.kind === "announcement" && { color: "#f59e0b" },
                  ]}>
                    {selected.kind === "task" ? "TASK" : selected.kind === "meeting" ? "MEETING" : "EVENT"} DETAILS
                  </Text>
                  <Text style={styles.modalTitle}>{selected.title}</Text>
                </View>
                <Pressable
                  onPress={() => setSelected(null)}
                  style={styles.modalCloseBtn}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                >
                  <Text style={styles.modalCloseBtnText}>✕</Text>
                </Pressable>
              </View>

              {/* Modal Body */}
              <ScrollView
                style={styles.modalBody}
                contentContainerStyle={styles.modalBodyContent}
                showsVerticalScrollIndicator={false}
              >
                {/* Scheduled + Reference row */}
                <View style={styles.infoRow}>
                  <View style={styles.infoBox}>
                    <Text style={styles.infoLabel}>SCHEDULED</Text>
                    <Text style={styles.infoValue}>
                      {new Date(selected.when).toLocaleDateString(undefined, {
                        month: "long",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </Text>
                    <Text style={styles.infoSub}>
                      {new Date(selected.when).toLocaleTimeString(undefined, {
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: true,
                      })}
                    </Text>
                  </View>
                  <View style={styles.infoBox}>
                    <Text style={styles.infoLabel}>REFERENCE</Text>
                    <Text style={styles.infoValue} numberOfLines={1}>
                      #{selected.id.split("_")[1] || selected.id}
                    </Text>
                    <Text style={styles.infoSub}>SYSTEM ID</Text>
                  </View>
                </View>

                {/* Meeting details */}
                {selected.kind === "meeting" && (
                  <>
                    {/* Location */}
                    <View style={styles.detailRow}>
                      <View style={styles.detailIconWrap}>
                        <Text style={styles.detailIconEmoji}>📍</Text>
                      </View>
                      <View style={styles.detailText}>
                        <Text style={styles.detailLabel}>LOCATION</Text>
                        <Text style={styles.detailValue}>{selected.location || "Unspecified"}</Text>
                      </View>
                    </View>

                    {/* Duration */}
                    <View style={styles.detailRow}>
                      <View style={styles.detailIconWrap}>
                        <Text style={styles.detailIconEmoji}>⌛</Text>
                      </View>
                      <View style={styles.detailText}>
                        <Text style={styles.detailLabel}>DURATION</Text>
                        <Text style={styles.detailValue}>{selected.durationMin || 30} Minutes</Text>
                      </View>
                    </View>

                    {/* Agenda */}
                    {selected.raw?.agenda ? (
                      <View style={styles.detailRow}>
                        <View style={styles.detailIconWrap}>
                          <Text style={styles.detailIconEmoji}>📝</Text>
                        </View>
                        <View style={styles.detailText}>
                          <Text style={styles.detailLabel}>AGENDA</Text>
                          <Text style={styles.detailValue}>{selected.raw.agenda}</Text>
                        </View>
                      </View>
                    ) : null}

                    {/* Like button */}
                    <Pressable
                      style={({ pressed }) => [
                        styles.likeRow,
                        selected.raw?.isLiked && styles.likeRowActive,
                        pressed && { opacity: 0.75 },
                      ]}
                      onPress={() => toggleLike(selected.raw.id)}
                    >
                      <Text style={styles.likeHeart}>
                        {selected.raw?.isLiked ? "❤️" : "🤍"}
                      </Text>
                      <Text style={[styles.likeText, selected.raw?.isLiked && styles.likeTextActive]}>
                        {selected.raw?.likeCount ?? 0} likes
                      </Text>
                    </Pressable>
                  </>
                )}

                {/* Task scope */}
                {selected.kind === "task" && (
                  <View style={styles.scopeBox}>
                    <Text style={styles.detailLabel}>SCOPE</Text>
                    <Text style={styles.scopeText}>
                      {selected.raw?.description ||
                        "This is a production work package assigned to your profile. Please refer to the Work Overview tab for full documentation."}
                    </Text>
                  </View>
                )}

                {/* Event content */}
                {selected.kind === "announcement" && selected.raw?.body && (
                  <View style={styles.scopeBox}>
                    <Text style={styles.detailLabel}>CONTENT</Text>
                    <Text style={styles.scopeText}>{selected.raw.body}</Text>
                  </View>
                )}
              </ScrollView>

              {/* Modal Footer */}
              <View style={styles.modalFooter}>
                <Pressable
                  style={({ pressed }) => [styles.closeViewBtn, pressed && { opacity: 0.85 }]}
                  onPress={() => setSelected(null)}
                >
                  <Text style={styles.closeViewBtnText}>CLOSE VIEW</Text>
                </Pressable>
              </View>

            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // ── Layout ──────────────────────────────────────────────
  container: {
    flex: 1,
    backgroundColor: "#111118",
  },

  // ── Header row ──────────────────────────────────────────
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 14,
    gap: 12,
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 18,
    fontWeight: "800",
    color: "#fff",
    letterSpacing: -0.3,
    marginBottom: 2,
  },
  subtitle: {
    fontSize: 12,
    color: "rgba(255,255,255,0.45)",
  },

  // ── Filter buttons ───────────────────────────────────────
  filterRow: {
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
  },
  filterBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.07)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  filterBtnTask: {
    backgroundColor: "#2563eb",
    borderColor: "#3b82f6",
  },
  filterBtnMeeting: {
    backgroundColor: "#059669",
    borderColor: "#10b981",
  },
  filterBtnEvent: {
    backgroundColor: "#b45309",
    borderColor: "#f59e0b",
  },
  filterBtnText: {
    fontSize: 9,
    fontWeight: "800",
    color: "rgba(255,255,255,0.4)",
    letterSpacing: 0.8,
  },
  filterBtnTextActive: {
    color: "#fff",
  },

  // ── Error ────────────────────────────────────────────────
  errorBox: {
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(239,68,68,0.1)",
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.25)",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  errorDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "#ef4444",
  },
  errorText: {
    fontSize: 12,
    color: "#fca5a5",
    flex: 1,
  },

  // ── Grid ─────────────────────────────────────────────────
  scrollView: {
    flex: 1,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 16,
    gap: 10,
    paddingTop: 4,
  },

  // ── Day card ─────────────────────────────────────────────
  dayCard: {
    minHeight: 220,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.07)",
    backgroundColor: "rgba(255,255,255,0.025)",
    padding: 12,
    overflow: "hidden",
  },
  dayCardToday: {
    backgroundColor: "rgba(37,99,235,0.13)",
    borderColor: "rgba(59,130,246,0.45)",
    shadowColor: "#3b82f6",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 5,
  },

  // Day header
  dayHeader: {
    marginBottom: 8,
  },
  dayName: {
    fontSize: 9,
    fontWeight: "900",
    color: "rgba(255,255,255,0.28)",
    letterSpacing: 1.5,
    textTransform: "uppercase",
    marginBottom: 2,
  },
  dayNameToday: {
    color: "#60a5fa",
  },
  dayDateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  dayDate: {
    fontSize: 15,
    fontWeight: "800",
    color: "#fff",
  },
  currentBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "#3b82f6",
  },
  currentBadgeText: {
    fontSize: 8,
    fontWeight: "900",
    color: "#fff",
    letterSpacing: 1,
  },

  // Divider
  dayDivider: {
    height: 1,
    backgroundColor: "rgba(255,255,255,0.06)",
    marginBottom: 8,
  },

  // Events area
  eventsArea: {
    gap: 6,
    flex: 1,
  },

  // Empty state
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
    opacity: 0.25,
  },
  emptyIcon: {
    fontSize: 18,
    color: "#b45309",
    marginBottom: 4,
  },
  emptyText: {
    fontSize: 9,
    fontWeight: "800",
    color: "#b45309",
    letterSpacing: 2,
  },

  // Event card
  eventCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 10,
  },
  eventCardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 3,
  },
  eventTime: {
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 1,
    opacity: 0.85,
  },
  eventIcon: {
    fontSize: 11,
  },
  eventTitle: {
    fontSize: 11,
    fontWeight: "700",
    color: "#fff",
    lineHeight: 15,
    marginBottom: 2,
  },
  eventLocation: {
    fontSize: 9,
    fontWeight: "500",
    marginTop: 2,
    opacity: 0.8,
  },
  eventLikes: {
    fontSize: 8,
    fontWeight: "700",
    color: "rgba(255,255,255,0.55)",
    marginTop: 4,
  },

  // ── Modal ────────────────────────────────────────────────
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(8,8,20,0.82)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 480,
    maxHeight: "88%",
    borderRadius: 28,
    backgroundColor: "#13131f",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 24 },
    shadowOpacity: 0.55,
    shadowRadius: 40,
    elevation: 20,
  },

  // Modal header
  modalHeader: {
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 20,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.07)",
  },
  modalKindLabel: {
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 2,
    marginBottom: 6,
    textTransform: "uppercase",
  },
  modalTitle: {
    fontSize: 26,
    fontWeight: "900",
    color: "#fff",
    letterSpacing: -0.5,
    lineHeight: 30,
  },
  modalCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.07)",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 12,
    marginTop: 2,
  },
  modalCloseBtnText: {
    fontSize: 16,
    color: "rgba(255,255,255,0.5)",
    fontWeight: "700",
  },

  // Modal body
  modalBody: {
    maxHeight: 440,
  },
  modalBodyContent: {
    paddingHorizontal: 20,
    paddingVertical: 20,
    gap: 12,
  },

  // Scheduled / Reference row
  infoRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 4,
  },
  infoBox: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.07)",
    padding: 14,
  },
  infoLabel: {
    fontSize: 9,
    fontWeight: "900",
    color: "rgba(255,255,255,0.3)",
    letterSpacing: 1.5,
    marginBottom: 5,
    textTransform: "uppercase",
  },
  infoValue: {
    fontSize: 13,
    fontWeight: "800",
    color: "#fff",
    marginBottom: 3,
  },
  infoSub: {
    fontSize: 10,
    fontWeight: "500",
    color: "rgba(255,255,255,0.45)",
  },

  // Detail rows (location, duration, agenda)
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: "rgba(0,0,0,0.3)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.07)",
    padding: 14,
  },
  detailIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: "rgba(16,185,129,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  detailIconEmoji: {
    fontSize: 20,
  },
  detailText: {
    flex: 1,
  },
  detailLabel: {
    fontSize: 9,
    fontWeight: "900",
    color: "rgba(255,255,255,0.3)",
    letterSpacing: 1.5,
    marginBottom: 4,
    textTransform: "uppercase",
  },
  detailValue: {
    fontSize: 14,
    fontWeight: "700",
    color: "#fff",
  },

  // Like row
  likeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "rgba(0,0,0,0.3)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.07)",
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  likeRowActive: {
    backgroundColor: "rgba(236,72,153,0.18)",
    borderColor: "rgba(236,72,153,0.4)",
  },
  likeHeart: {
    fontSize: 22,
  },
  likeText: {
    fontSize: 15,
    fontWeight: "700",
    color: "rgba(255,255,255,0.6)",
  },
  likeTextActive: {
    color: "#f9a8d4",
  },

  // Scope / content box
  scopeBox: {
    backgroundColor: "rgba(0,0,0,0.3)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.07)",
    padding: 14,
  },
  scopeText: {
    fontSize: 12,
    color: "rgba(255,255,255,0.65)",
    lineHeight: 18,
    fontStyle: "italic",
    marginTop: 4,
  },

  // Modal footer
  modalFooter: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.07)",
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "flex-end",
  },
  closeViewBtn: {
    paddingVertical: 13,
    paddingHorizontal: 36,
    borderRadius: 999,
    backgroundColor: "#fff",
  },
  closeViewBtnText: {
    fontSize: 11,
    fontWeight: "900",
    color: "#0b0b1a",
    letterSpacing: 1.5,
  },
});
