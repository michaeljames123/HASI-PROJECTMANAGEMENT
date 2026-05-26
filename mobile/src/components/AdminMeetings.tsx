import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Modal,
  TextInput,
  Alert,
  StyleSheet,
  SafeAreaView,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

type Project = {
  id: string | number;
  name: string;
};

type Meeting = {
  id: string;
  title: string;
  startsAt: number; // ms
  durationMin: number;
  location: string;
  project: string;
  projectId?: string;
  attendees: string; // comma-separated names/emails for sync with web
  agenda: string;
  reminderMin?: number;
  done?: boolean;
  likedBy?: number[];
  isLiked?: boolean;
  likeCount?: number;
};

const STORAGE_KEY = "tm_admin_meetings_v1";

interface AdminMeetingsProps {
  allUsers?: Array<{ id: string | number; email: string; name?: string | null }>;
  projects?: Project[];
}

export function AdminMeetings({ allUsers = [], projects = [] }: AdminMeetingsProps) {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [modalOpen, setModalOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [durationMin, setDurationMin] = useState(30);
  const [projectId, setProjectId] = useState<string>("");
  const [location, setLocation] = useState("Online");
  const [attendees, setAttendees] = useState<string[]>([]);
  const [agenda, setAgenda] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  // Load meetings from storage on mount
  useEffect(() => {
    const loadMeetings = async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            setMeetings(parsed);
          }
        }
      } catch (e) {
        console.log("Failed to load meetings", e);
      }
    };
    loadMeetings();
  }, []);

  // Save meetings when changed
  useEffect(() => {
    const saveMeetings = async () => {
      try {
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(meetings));
      } catch (e) {
        console.log("Failed to save meetings", e);
      }
    };
    if (meetings.length > 0) saveMeetings();
  }, [meetings]);

  const upcoming = useMemo(() => {
    return meetings
      .filter((m) => !m.done)
      .sort((a, b) => a.startsAt - b.startsAt);
  }, [meetings]);

  const nextMeeting = useMemo(() => {
    const now = Date.now();
    return (
      upcoming.find(
        (m) => m.startsAt + (m.durationMin || 30) * 60_000 >= now
      ) ?? upcoming[0] ?? null
    );
  }, [upcoming]);

  const formatDate = (ms: number) => {
    const d = new Date(ms);
    return d.toLocaleString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatShortDate = (ms: number) => {
    const d = new Date(ms);
    const month = d.toLocaleString(undefined, { month: "short" });
    return { month, day: d.getDate() };
  };

  const createMeeting = () => {
    const safeTitle = title.trim();
    if (!safeTitle) {
      showToast("Meeting title is required");
      return;
    }

    const startMs = startsAt ? new Date(startsAt).getTime() : Date.now();
    if (isNaN(startMs)) {
      showToast("Invalid date/time");
      return;
    }

    const selectedProjectName =
      projects.find((p) => String(p.id) === projectId)?.name || "General";

    // Format attendees as comma-separated string matching web format
    const attendeesStr = attendees.map(id => {
      const u = allUsers.find(user => String(user.id) === id);
      return u ? (u.name || u.email) : id;
    }).join(", ");

    const m: Meeting = {
      id: `${Date.now()}_${Math.random().toString(16).slice(2)}`,
      title: safeTitle,
      startsAt: startMs,
      durationMin: Math.max(10, durationMin),
      location: location.trim() || "Online",
      project: selectedProjectName,
      projectId: projectId,
      attendees: attendeesStr,
      agenda: agenda.trim(),
      reminderMin: 15,
      done: false,
    };

    setMeetings((prev) => [m, ...prev]);
    resetForm();
    setModalOpen(false);
    showToast("Meeting scheduled");
  };

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 2500);
  };

  const resetForm = () => {
    setTitle("");
    setStartsAt("");
    setDurationMin(30);
    setProjectId("");
    setLocation("Online");
    setAttendees([]);
    setAgenda("");
  };

  const toggleDone = (id: string) => {
    setMeetings((prev) =>
      prev.map((m) => (m.id === id ? { ...m, done: !m.done } : m))
    );
  };

  const toggleLike = async (id: string) => {
    const current = meetings.find(m => m.id === id);
    if (!current) return;

    // Update UI optimistically
    setMeetings((prev) =>
      prev.map((m) => {
        if (m.id === id) {
          const newIsLiked = !m.isLiked;
          const newLikeCount = newIsLiked ? (m.likeCount || 0) + 1 : Math.max(0, (m.likeCount || 0) - 1);
          return { ...m, isLiked: newIsLiked, likeCount: newLikeCount };
        }
        return m;
      })
    );

    // Try to sync with API
    try {
      const action = current.isLiked ? "unlike" : "like";
      const res = await fetch(`http://localhost:3000/api/meetings/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error("Failed to update like");
      const data = await res.json();
      // Update with server response
      setMeetings((prev) =>
        prev.map((m) =>
          m.id === id ? { ...m, isLiked: data.isLiked, likeCount: data.likeCount } : m
        )
      );
    } catch (e) {
      console.log("Failed to sync like with server:", e);
      // Revert optimistic update if API fails
      setMeetings((prev) =>
        prev.map((m) => {
          if (m.id === id) {
            const wasLiked = !current.isLiked;
            const wasLikeCount = wasLiked ? (current.likeCount || 0) - 1 : (current.likeCount || 0) + 1;
            return { ...m, isLiked: wasLiked, likeCount: wasLikeCount };
          }
          return m;
        })
      );
    }
  };

  const removeMeeting = (id: string) => {
    Alert.alert(
      "Delete Meeting",
      "Are you sure you want to delete this meeting?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            setMeetings((prev) => prev.filter((m) => m.id !== id));
            showToast("Meeting deleted");
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Header */}
        <View style={styles.headerWrapper}>
          <View style={styles.header}>
            <Text style={styles.title}>Admin Meetings</Text>
            <Text style={styles.subtitle}>
              Schedule and manage project synchronization meetings.
            </Text>
          </View>
          <Pressable
            onPress={() => setModalOpen(true)}
            style={({ pressed }) => [
              styles.newMeetingBtn,
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text style={styles.newMeetingBtnText}>+ New Meeting</Text>
          </Pressable>
        </View>

        {/* Toast */}
        {toast && (
          <View style={styles.toast}>
            <Text style={styles.toastText}>✓ {toast}</Text>
          </View>
        )}

        {/* Focus Meeting Card */}
        <View style={styles.focusCard}>
          <View style={styles.focusHeader}>
            <View style={styles.focusDot} />
            <Text style={styles.focusLabel}>FOCUS MEETING</Text>
          </View>

          {nextMeeting ? (
            <View style={styles.focusContent}>
              <Text style={styles.focusTitle}>{nextMeeting.title}</Text>

              <View style={styles.focusMeta}>
                <Text style={styles.focusDate}>{formatDate(nextMeeting.startsAt)}</Text>
                <Text style={styles.focusSeparator}>•</Text>
                <Text style={styles.focusDuration}>{nextMeeting.durationMin} min</Text>
              </View>

              <View style={styles.focusTags}>
                <View style={styles.tag}>
                  <Text style={styles.tagIcon}>#</Text>
                  <Text style={styles.tagText}>{nextMeeting.project || "General"}</Text>
                </View>
                <View style={styles.tag}>
                  <Text style={styles.tagIcon}>📍</Text>
                  <Text style={styles.tagText}>{nextMeeting.location || "Online"}</Text>
                </View>
              </View>

              {nextMeeting.agenda ? (
                <View style={styles.agendaBox}>
                  <Text style={styles.agendaText}>"{nextMeeting.agenda}"</Text>
                </View>
              ) : (
                <View style={styles.agendaBoxEmpty} />
              )}

              <View style={styles.focusActionRow}>
                <Pressable
                  onPress={() => toggleLike(nextMeeting.id)}
                  style={({ pressed }) => [
                    styles.focusLikeBtn,
                    nextMeeting.isLiked && styles.focusLikeBtnActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text style={styles.focusLikeBtnText}>❤️ {nextMeeting.likeCount || 0}</Text>
                </Pressable>
                <Pressable
                  onPress={() => toggleDone(nextMeeting.id)}
                  style={({ pressed }) => [
                    styles.markDoneBtn,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text style={styles.markDoneBtnText}>Mark as Completed</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.emptyFocus}>
              <View style={styles.emptyFocusIcon}>
                <View style={styles.calendarGrid}>
                  <View style={styles.calendarGridRow}>
                    <View style={styles.calendarCell} />
                    <View style={styles.calendarCell} />
                    <View style={styles.calendarCell} />
                  </View>
                  <View style={styles.calendarGridRow}>
                    <View style={styles.calendarCell} />
                    <View style={styles.calendarCellHighlight} />
                    <View style={styles.calendarCell} />
                  </View>
                  <View style={styles.calendarGridRow}>
                    <View style={styles.calendarCell} />
                    <View style={styles.calendarCell} />
                    <View style={styles.calendarCell} />
                  </View>
                </View>
              </View>
              <Text style={styles.emptyFocusText}>No active meetings</Text>
            </View>
          )}
        </View>

        {/* Timeline Card */}
        <View style={styles.timelineCard}>
          <View style={styles.timelineHeader}>
            <Text style={styles.timelineLabel}>STRATEGIC TIMELINE</Text>
            <View style={styles.upcomingBadge}>
              <Text style={styles.upcomingBadgeText}>
                {upcoming.length} Upcoming
              </Text>
            </View>
          </View>

          <ScrollView style={styles.timelineList} showsVerticalScrollIndicator={false}>
            {upcoming.length === 0 ? (
              <View style={styles.emptyTimeline}>
                <View style={styles.emptyTimelineIcon}>
                  <View style={styles.calendarGrid}>
                    <View style={styles.calendarGridRow}>
                      <View style={styles.calendarCell} />
                      <View style={styles.calendarCell} />
                      <View style={styles.calendarCell} />
                    </View>
                    <View style={styles.calendarGridRow}>
                      <View style={styles.calendarCell} />
                      <View style={styles.calendarCellHighlight} />
                      <View style={styles.calendarCell} />
                    </View>
                    <View style={styles.calendarGridRow}>
                      <View style={styles.calendarCell} />
                      <View style={styles.calendarCell} />
                      <View style={styles.calendarCell} />
                    </View>
                  </View>
                </View>
                <Text style={styles.emptyTimelineText}>Quiet schedule</Text>
              </View>
            ) : (
              upcoming.map((m) => {
                const { month, day } = formatShortDate(m.startsAt);
                return (
                  <View key={m.id} style={styles.timelineItem}>
                    <View style={styles.timelineDateBox}>
                      <Text style={styles.timelineMonth}>{month}</Text>
                      <Text style={styles.timelineDay}>{day}</Text>
                    </View>

                    <View style={styles.timelineContent}>
                      <Text style={styles.timelineTitle}>{m.title}</Text>
                      <Text style={styles.timelineMeta}>
                        {m.project || "General"} • {m.durationMin}m • {m.location || "Online"}
                      </Text>
                    </View>

                    <View style={styles.timelineActions}>
                      <Pressable
                        onPress={() => toggleLike(m.id)}
                        style={({ pressed }) => [
                          styles.timelineActionBtn,
                          m.isLiked ? styles.timelineLikeBtnActive : styles.timelineLikeBtn,
                          pressed && { opacity: 0.8 },
                        ]}
                      >
                        <Text style={styles.timelineLikeBtnText}>❤️</Text>
                      </Pressable>
                      {m.likeCount ? (
                        <Text style={styles.likeCount}>{m.likeCount}</Text>
                      ) : null}
                      <Pressable
                        onPress={() => toggleDone(m.id)}
                        style={({ pressed }) => [
                          styles.timelineActionBtn,
                          styles.timelineDoneBtn,
                          pressed && { opacity: 0.8 },
                        ]}
                      >
                        <Text style={styles.timelineDoneBtnText}>✓</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => removeMeeting(m.id)}
                        style={({ pressed }) => [
                          styles.timelineActionBtn,
                          styles.timelineDeleteBtn,
                          pressed && { opacity: 0.8 },
                        ]}
                      >
                        <Text style={styles.timelineDeleteBtnText}>🗑</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </ScrollView>

      {/* Schedule Meeting Modal */}
      <Modal
        visible={modalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setModalOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setModalOpen(false)}
        >
          <Pressable
            style={styles.modalCard}
            onPress={() => {}}
          >
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderContent}>
                <Text style={styles.modalTitle}>Schedule Meeting</Text>
                <Text style={styles.modalSubtitle}>
                  Fill in the details for the new meeting sync.
                </Text>
              </View>
              <Pressable
                onPress={() => setModalOpen(false)}
                style={styles.closeBtn}
              >
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={styles.modalBody}
              showsVerticalScrollIndicator={false}
            >
              {/* Meeting Title */}
              <View style={styles.field}>
                <Text style={styles.label}>Meeting Title *</Text>
                <TextInput
                  value={title}
                  onChangeText={setTitle}
                  placeholder="e.g. Q3 Roadmap Deep-Dive"
                  placeholderTextColor="rgba(255,255,255,0.3)"
                  style={styles.input}
                />
              </View>

              {/* Date/Time & Duration */}
              <View style={styles.row}>
                <View style={[styles.field, { flex: 1 }]}>
                  <Text style={styles.label}>Start Date/Time</Text>
                  <View style={{ justifyContent: 'center' }}>
                    <TextInput
                      value={startsAt}
                      onChangeText={setStartsAt}
                      placeholder="YYYY-MM-DD HH:mm"
                      placeholderTextColor="rgba(255,255,255,0.3)"
                      style={[styles.input, { paddingRight: 40 }]}
                    />
                    <Text style={{ position: 'absolute', right: 14, color: 'rgba(255,255,255,0.5)', fontSize: 16 }}>🗓</Text>
                  </View>
                </View>
                <View style={[styles.field, { flex: 1 }]}>
                  <Text style={styles.label}>Duration (Min)</Text>
                  <TextInput
                    value={String(durationMin)}
                    onChangeText={(v) => setDurationMin(parseInt(v) || 30)}
                    keyboardType="numeric"
                    style={styles.input}
                  />
                </View>
              </View>

              {/* Project & Location */}
              <View style={styles.row}>
                <View style={[styles.field, { flex: 1 }]}>
                  <Text style={styles.label}>Strategic Project</Text>
                  <Pressable
                    style={styles.selectBtn}
                    onPress={() => {
                      const options = [
                        {
                          text: "General / None",
                          onPress: () => setProjectId(""),
                        },
                        ...projects.map((p) => ({
                          text: p.name,
                          onPress: () => setProjectId(String(p.id)),
                        })),
                      ];
                      Alert.alert("Select Project", "", options);
                    }}
                  >
                    <Text style={styles.selectBtnText}>
                      {projects.find((p) => String(p.id) === projectId)?.name ||
                        "General / None"}
                    </Text>
                    <Text style={{ color: "#fff", fontSize: 12 }}>▼</Text>
                  </Pressable>
                </View>
                <View style={[styles.field, { flex: 1 }]}>
                  <Text style={styles.label}>Venue / Platform</Text>
                  <TextInput
                    value={location}
                    onChangeText={setLocation}
                    placeholder="Online / Room 4"
                    placeholderTextColor="rgba(255,255,255,0.3)"
                    style={styles.input}
                  />
                </View>
              </View>

              {/* Participants */}
              <View style={styles.field}>
                <Text style={styles.label}>Participants ({attendees.length})</Text>
                <View style={styles.participantsBox}>
                  {allUsers.length === 0 ? (
                    <Text style={styles.noUsersText}>No users available</Text>
                  ) : (
                    allUsers.map((u) => {
                      const isSelected = attendees.includes(String(u.id));
                      return (
                        <Pressable
                          key={u.id}
                          onPress={() => {
                            if (isSelected) {
                              setAttendees(
                                attendees.filter((id) => id !== String(u.id))
                              );
                            } else {
                              setAttendees([...attendees, String(u.id)]);
                            }
                          }}
                          style={[
                            styles.participantChip,
                            isSelected && styles.participantChipSelected,
                          ]}
                        >
                          <View style={styles.participantAvatar}>
                            <Text style={styles.participantAvatarText}>
                              {(u.name || u.email || "?")[0].toUpperCase()}
                            </Text>
                          </View>
                          <Text
                            style={[
                              styles.participantName,
                              isSelected && styles.participantNameSelected,
                            ]}
                            numberOfLines={1}
                          >
                            {u.name || u.email.split("@")[0]}
                          </Text>
                        </Pressable>
                      );
                    })
                  )}
                </View>
              </View>

              {/* Agenda */}
              <View style={styles.field}>
                <Text style={styles.label}>Agenda / Context</Text>
                <TextInput
                  value={agenda}
                  onChangeText={setAgenda}
                  placeholder="Meeting objectives..."
                  placeholderTextColor="rgba(255,255,255,0.3)"
                  multiline
                  numberOfLines={4}
                  style={[styles.input, { height: 100, textAlignVertical: "top" }]}
                />
              </View>

              {/* Padding */}
              <View style={{ height: 20 }} />
            </ScrollView>

            {/* Footer */}
            <View style={styles.modalFooter}>
              <Pressable onPress={() => setModalOpen(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={createMeeting}
                style={({ pressed }) => [
                  styles.scheduleBtn,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Text style={styles.scheduleBtnText}>Schedule Sync</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f0f14",
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  headerWrapper: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 24,
    gap: 12,
  },
  header: {
    flex: 1,
    flexShrink: 1,
  },
  title: {
    color: "#fff",
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  subtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    marginTop: 6,
  },
  newMeetingBtn: {
    backgroundColor: "#2563eb",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    shadowColor: "#2563eb",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  newMeetingBtnText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  toast: {
    backgroundColor: "rgba(37,99,235,0.2)",
    borderWidth: 1,
    borderColor: "rgba(37,99,235,0.4)",
    borderRadius: 12,
    padding: 14,
    marginBottom: 20,
    alignItems: "center",
    flexDirection: "row",
  },
  toastText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  // Focus Card
  focusCard: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    padding: 20,
    marginBottom: 20,
    minHeight: 300,
  },
  focusHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 16,
  },
  focusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#3b82f6",
  },
  focusLabel: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  focusContent: {
    flex: 1,
  },
  focusTitle: {
    color: "#fff",
    fontSize: 20,
    fontWeight: "700",
    marginBottom: 12,
    lineHeight: 26,
  },
  focusMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 16,
  },
  focusDate: {
    color: "#60a5fa",
    fontSize: 13,
    fontWeight: "500",
  },
  focusSeparator: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 11,
  },
  focusDuration: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  focusTags: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 16,
    flexWrap: "wrap",
  },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  tagIcon: {
    color: "#60a5fa",
    fontSize: 12,
    fontWeight: "500",
  },
  tagText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
  },
  agendaBox: {
    backgroundColor: "rgba(0,0,0,0.2)",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    marginBottom: 20,
    minHeight: 60,
  },
  agendaBoxEmpty: {
    marginBottom: 20,
  },
  agendaText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    fontStyle: "italic",
    lineHeight: 18,
  },
  markDoneBtn: {
    backgroundColor: "#2563eb",
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginTop: "auto",
    flex: 1,
  },
  markDoneBtnText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "700",
  },
  focusActionRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: "auto",
  },
  focusLikeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  focusLikeBtnActive: {
    backgroundColor: "rgba(236,72,153,0.2)",
    borderColor: "rgba(236,72,153,0.4)",
  },
  focusLikeBtnText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  emptyFocus: {
    paddingVertical: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyFocusIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.1)",
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  emptyFocusText: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 15,
    fontStyle: "italic",
    fontWeight: "500",
  },
  calendarGrid: {
    width: 40,
    height: 40,
    flexDirection: "column",
    gap: 3,
  },
  calendarGridRow: {
    flexDirection: "row",
    gap: 3,
    flex: 1,
  },
  calendarCell: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.15)",
    borderRadius: 3,
  },
  calendarCellHighlight: {
    flex: 1,
    backgroundColor: "rgba(37,99,235,0.6)",
    borderRadius: 3,
  },
  // Timeline Card
  timelineCard: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    padding: 20,
    minHeight: 300,
  },
  timelineHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 18,
  },
  timelineLabel: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  upcomingBadge: {
    backgroundColor: "rgba(37,99,235,0.2)",
    borderWidth: 1,
    borderColor: "rgba(37,99,235,0.4)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  upcomingBadgeText: {
    color: "#60a5fa",
    fontSize: 11,
    fontWeight: "700",
  },
  timelineList: {
    maxHeight: 400,
  },
  emptyTimeline: {
    paddingVertical: 60,
    alignItems: "center",
  },
  emptyTimelineIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.1)",
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  emptyTimelineText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
    fontWeight: "500",
  },
  timelineItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  timelineDateBox: {
    width: 54,
    height: 54,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  timelineMonth: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  timelineDay: {
    color: "#fff",
    fontSize: 19,
    fontWeight: "700",
    lineHeight: 20,
  },
  timelineContent: {
    flex: 1,
    marginRight: 8,
  },
  timelineTitle: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 4,
    lineHeight: 20,
  },
  timelineMeta: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    lineHeight: 16,
  },
  timelineActions: {
    flexDirection: "row",
    gap: 8,
  },
  timelineActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  timelineDoneBtn: {
    backgroundColor: "rgba(16,185,129,0.2)",
    borderWidth: 1,
    borderColor: "rgba(16,185,129,0.4)",
  },
  timelineDoneBtnText: {
    color: "#10b981",
    fontSize: 16,
    fontWeight: "600",
  },
  timelineDeleteBtn: {
    backgroundColor: "rgba(239,68,68,0.2)",
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.4)",
  },
  timelineDeleteBtnText: {
    color: "#ef4444",
    fontSize: 14,
    fontWeight: "600",
  },
  timelineLikeBtn: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  timelineLikeBtnActive: {
    backgroundColor: "rgba(236,72,153,0.2)",
    borderWidth: 1,
    borderColor: "rgba(236,72,153,0.4)",
  },
  timelineLikeBtnText: {
    fontSize: 16,
    fontWeight: "600",
  },
  likeCount: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
    fontWeight: "600",
    marginLeft: -4,
  },
  // Modal Styles
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.8)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  modalCard: {
    width: "100%",
    maxHeight: "90%",
    backgroundColor: "#1a1a24",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    overflow: "hidden",
    flexDirection: "column",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    padding: 24,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    backgroundColor: "#0f0f14",
  },
  modalHeaderContent: {
    flex: 1,
  },
  modalTitle: {
    color: "#fff",
    fontSize: 22,
    fontWeight: "700",
    lineHeight: 28,
  },
  modalSubtitle: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 13,
    marginTop: 6,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 16,
  },
  closeText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 18,
    fontWeight: "600",
  },
  modalBody: {
    paddingHorizontal: 24,
    paddingVertical: 24,
    flex: 1,
  },
  field: {
    marginBottom: 22,
  },
  label: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 10,
    letterSpacing: 0.2,
  },
  input: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: "#fff",
    fontSize: 15,
  },
  row: {
    flexDirection: "row",
    gap: 14,
    marginBottom: 0,
  },
  selectBtn: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  selectBtnText: {
    color: "#fff",
    fontSize: 15,
  },
  participantsBox: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    maxHeight: 160,
    backgroundColor: "rgba(0,0,0,0.2)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
  },
  participantChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  participantChipSelected: {
    backgroundColor: "rgba(37,99,235,0.2)",
    borderColor: "rgba(37,99,235,0.5)",
  },
  participantAvatar: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  participantAvatarText: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "700",
  },
  participantName: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    fontWeight: "400",
  },
  participantNameSelected: {
    color: "#fff",
    fontWeight: "500",
  },
  noUsersText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
  },
  modalFooter: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 16,
    paddingHorizontal: 24,
    paddingVertical: 18,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(0,0,0,0.3)",
  },
  cancelText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 15,
    fontWeight: "600",
  },
  scheduleBtn: {
    backgroundColor: "#2563eb",
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 12,
    shadowColor: "#2563eb",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 4,
  },
  scheduleBtnText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "700",
  },
});
