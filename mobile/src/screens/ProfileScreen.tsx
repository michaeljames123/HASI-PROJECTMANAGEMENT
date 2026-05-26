import { useState, useEffect, useMemo, useRef } from "react";
import { Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, ActivityIndicator, SafeAreaView, Platform, LayoutAnimation, UIManager, Animated, TouchableOpacity, StatusBar, Linking, PanResponder, Dimensions } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { apiDelete, apiGet, apiPatch, apiPost, requestMultipart, setToken, apiBaseUrl, getToken, isApiUnauthorized } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import type { TaskItem, TaskPriority, TaskStatus } from "../lib/types";
import { TaskConversation } from "../components/TaskConversation";
import { TaskInlineReports } from "../components/TaskInlineReports";
import { DarkSelectModal } from "../components/DarkSelectModal";
import { UserCalendar } from "../components/UserCalendar";
import { BulletinBoardScreen } from "./BulletinBoardScreen";
import { ConfessionChatScreen } from "./ConfessionChatScreen";
import { CommunityPollsScreen } from "./CommunityPollsScreen";

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const PRIORITY_COLORS: Record<string, string> = {
  easy: "#1a73e8",
  medium: "#188038",
  high: "#e37400",
  very_high: "#c5221f",
  critical: "#a50e0e",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Assigned",
  not_started: "Not Started",
  in_process: "In Progress",
  blocked: "Blocked",
  complete: "Turned In",
  failed: "Missing",
};

const STATUS_COLORS: Record<string, string> = {
  pending: "#1a73e8",
  not_started: "#5f6368",
  in_process: "#e37400",
  blocked: "#d93025",
  complete: "#188038",
  failed: "#c5221f",
};

function pad2(n: number) {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

function formatHms(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

type Tab =
  | "dashboard"
  | "profile"
  | "tasks"
  | "calendar"
  | "bulletin"
  | "confessions"
  | "community_polls"
  | "notifications"
  | "settings";

type NotificationItem = {
  id: string;
  title: string;
  message: string;
  createdAtMs: number;
  taskId: string | null;
  read: boolean;
};

type TaskChecklistViewItem = {
  id: string;
  text: string;
  done: boolean;
};

type TaskAttachmentViewItem = {
  id: number;
  name: string;
  url: string;
  contentType: string;
  size: number;
  createdAt: number;
  uploadedBy: number;
  checklistItemId?: number | null;
};

function mapNotificationRow(row: Record<string, unknown>): NotificationItem {
  return {
    id: String(row.id),
    title: String(row.title ?? "New notification"),
    message: String(row.message ?? ""),
    createdAtMs: Number(row.created_at ?? Date.now()),
    taskId: row.task_id ? String(row.task_id) : null,
    read: Boolean(row.read),
  };
}

function mapTaskRow(row: Record<string, unknown>): TaskItem {
  const startDate = row.start_date == null ? null : Number(row.start_date);
  const dueDate = row.due_date == null ? null : Number(row.due_date);
  const rawProgress = Number(row.progress);
  const progress = Number.isFinite(rawProgress) ? Math.max(0, Math.min(100, rawProgress)) : 0;

  const comments = Array.isArray(row.comments)
    ? row.comments
      .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
      .map((c) => ({
        id: String(c.id ?? ""),
        taskId: String(c.task_id ?? c.taskId ?? ""),
        text: String(c.text ?? ""),
        createdAt: Number(c.created_at ?? c.createdAt ?? Date.now()),
        createdBy: String(c.user_id ?? c.createdBy ?? ""),
        createdByEmail: c.created_by_email == null ? undefined : String(c.created_by_email ?? c.createdByEmail ?? ""),
      }))
      .filter((c) => c.id && c.text)
    : [];

  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    assignedTo: String(row.assigned_to ?? ""),
    assignedBy: String(row.assigned_by ?? ""),
    status: (row.status as any) ?? "in_process",
    progress,
    priority: (row.priority as any) ?? "medium",
    startDate,
    dueDate,
    createdAt: Number(row.created_at ?? Date.now()),
    updatedAt: Number(row.updated_at ?? Date.now()),
    type: (row.type as any) ?? "project",
    department: (row.department as any) ?? "other",
    tags: Array.isArray(row.tags)
      ? (row.tags as unknown[]).map(String)
      : typeof row.tags === "string"
        ? String(row.tags)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
        : [],
    timerRunning: Boolean(row.timerRunning ?? row.timer_running),
    elapsedSeconds: Number(row.elapsedSeconds ?? row.elapsed_seconds) || 0,
    adminApproved: Boolean(row.admin_approved),
    projectName: row.project_name ? String(row.project_name) : null,
    approvalStatus: "none" as any,
    checklist: Array.isArray(row.checklist) ? (row.checklist as any) : [],
    attachments: Array.isArray(row.attachments) ? (row.attachments as any) : [],
    comments,
  };
}

export function ProfileScreen() {
  const { refreshSession } = useAuth();
  const [tab, setTab] = useState<Tab>("dashboard");
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [notifs, setNotifs] = useState<NotificationItem[]>([]);
  const [unreadDot, setUnreadDot] = useState(false);

  // Drawer / sidebar navigation
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const drawerAnim = useRef(new Animated.Value(-270)).current;

  // Calendar state
  const [calendarFilter, setCalendarFilter] = useState<"tasks" | "meetings" | "events">("tasks");
  const [meetings, setMeetings] = useState<any[]>([]);
  const [email, setEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<number | null>(null);
  const [name, setName] = useState<string>("");
  const [age, setAge] = useState<string>("");
  const [bio, setBio] = useState<string>("");
  const [savedName, setSavedName] = useState<string>("");
  const [savedAge, setSavedAge] = useState<string>("");
  const [savedBio, setSavedBio] = useState<string>("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // -- REPORT STATE --
  const [reportTitle, setReportTitle] = useState("");
  const [reportDesc, setReportDesc] = useState("");
  const [reportFileName, setReportFileName] = useState("");
  const [reportFileData, setReportFileData] = useState("");
  const [reportSaving, setReportSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [openingAttachmentId, setOpeningAttachmentId] = useState<number | null>(null);
  const [uploadingWork, setUploadingWork] = useState(false);

  // Work Timer state
  const [localTimerState, setLocalTimerState] = useState<Record<string, { startedAt: number; baseElapsed: number }>>({});
  const [nowTick, setNowTick] = useState(0);

  // Stop report modal state (shown when timer is stopped)
  type StopReportModal = { taskId: string; elapsed: number };
  const [stopReportModalMobile, setStopReportModalMobile] = useState<StopReportModal | null>(null);
  const [stopReportNoteMobile, setStopReportNoteMobile] = useState("");
  const [stopReportSavingMobile, setStopReportSavingMobile] = useState(false);

  // Reports view modal - support both camelCase and snake_case from API
  type TimerReport = {
    id: number;
    taskId?: string;
    task_id?: string;
    userId?: number;
    user_id?: number;
    elapsedSeconds?: number;
    elapsed_seconds?: number;
    stopNote?: string | null;
    stop_note?: string | null;
    createdAt?: number;
    created_at?: number;
    userEmail?: string;
    user_email?: string;
    userName?: string | null;
    user_name?: string | null;
  };
  const [reportsModalMobile, setReportsModalMobile] = useState<{ taskId: string; taskTitle: string } | null>(null);
  const [reportsDataMobile, setReportsDataMobile] = useState<TimerReport[]>([]);
  const [reportsLoadingMobile, setReportsLoadingMobile] = useState(false);

  // Status modal tracking active task
  const [statusModalTask, setStatusModalTask] = useState<{ id: string; currentStatus: string; currentProgress: number } | null>(null);
  // Progress modal tracking active task
  const [progressModalTask, setProgressModalTask] = useState<{ id: string; currentProgress: number } | null>(null);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<string>>(new Set());

  const listOpacity = useState(new Animated.Value(0))[0];
  const listTranslateY = useState(new Animated.Value(20))[0];

  useEffect(() => {
    if (tab === "tasks" && tasks.length > 0) {
      Animated.parallel([
        Animated.timing(listOpacity, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.spring(listTranslateY, { toValue: 0, friction: 8, tension: 40, useNativeDriver: true }),
      ]).start();
    }
  }, [tab, tasks.length]);

  const toggleTaskExpansion = (taskId: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedTaskIds((prev: Set<string>) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  // Track which tasks are in "stopped" state locally (timer was running, now stopped, but not done)
  // This is needed because the backend timerRunning=false doesn't distinguish never-started vs stopped
  const [stoppedTaskIds, setStoppedTaskIds] = useState<Set<string>>(new Set());

  // Tick every second to update live timer display
  useEffect(() => {
    const id = setInterval(() => setNowTick((x: number) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const getDisplayElapsed = (task: TaskItem) => {
    void nowTick; // consumed to trigger re-render every second
    const base = Number(task.elapsedSeconds) || 0;
    const local = localTimerState[task.id];
    if (task.timerRunning && local) {
      const delta = Math.floor((Date.now() - local.startedAt) / 1000);
      return base + delta;
    }
    return base;
  };

  const handleStartTimer = async (task: TaskItem) => {
    const elapsed = Number(task.elapsedSeconds) || 0;
    try {
      await apiPatch(`/api/tasks/${task.id}`, {
        timerRunning: true,
        elapsedSeconds: elapsed,
        status: "in_process",
      });
      setLocalTimerState((prev: any) => ({
        ...prev,
        [task.id]: { startedAt: Date.now(), baseElapsed: elapsed },
      }));
      // Remove from stopped set when resuming
      setStoppedTaskIds((prev: Set<string>) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
      setTasks((prev: any[]) =>
        prev.map((x: any) => (x.id === task.id ? { ...x, timerRunning: true, elapsedSeconds: elapsed, status: "in_process" } : x))
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to start timer";
      Alert.alert("Error", msg);
    }
  };

  // handleStopTimer: stops the timer but does NOT mark the task as done.
  // Opens the stop report modal for the user to write a note.
  const handleStopTimer = async (task: TaskItem) => {
    const local = localTimerState[task.id];
    const base = Number(task.elapsedSeconds) || 0;
    let finalElapsed = base;
    if (local) {
      const delta = Math.floor((Date.now() - local.startedAt) / 1000);
      finalElapsed = base + delta;
    }
    try {
      await apiPatch(`/api/tasks/${task.id}`, {
        timerRunning: false,
        elapsedSeconds: finalElapsed,
        status: "in_process", // Keep in_process - NOT setting to complete
      });
      setLocalTimerState((prev: any) => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      // Mark as stopped so we know Resume vs Start
      setStoppedTaskIds((prev: Set<string>) => new Set([...prev, task.id]));
      setTasks((prev: any[]) =>
        prev.map((x: any) => (x.id === task.id ? { ...x, timerRunning: false, elapsedSeconds: finalElapsed, status: "in_process" } : x))
      );
      // Open stop report modal
      setStopReportNoteMobile("");
      setStopReportModalMobile({ taskId: task.id, elapsed: finalElapsed });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to stop timer";
      Alert.alert("Error", msg);
    }
  };

  const submitStopReportMobile = async () => {
    if (!stopReportModalMobile) return;
    setStopReportSavingMobile(true);
    try {
      await apiPost(`/api/tasks/${stopReportModalMobile.taskId}/reports`, {
        elapsed_seconds: stopReportModalMobile.elapsed,
        stop_note: stopReportNoteMobile.trim() || null,
      });
    } catch {
      // Ignore - note is optional
    } finally {
      setStopReportSavingMobile(false);
      setStopReportModalMobile(null);
      setStopReportNoteMobile("");
    }
  };

  const openReportsMobile = async (taskId: string, taskTitle: string) => {
    setReportsLoadingMobile(true);
    setReportsDataMobile([]); // Clear old data first
    setReportsModalMobile({ taskId, taskTitle }); // Show modal
    try {
      const data = await apiGet<{ items: TimerReport[] } | any>(`/api/tasks/${taskId}/reports`);
      console.log("[Reports] Raw response:", JSON.stringify(data, null, 2));

      // Handle both { items: [...] } and direct array responses
      let items: TimerReport[] = [];
      if (data && typeof data === "object") {
        if (Array.isArray(data.items)) {
          items = data.items;
        } else if (Array.isArray(data)) {
          items = data;
        }
      }
      console.log("[Reports] Parsed items:", items.length, items);
      setReportsDataMobile(items);
    } catch (err: unknown) {
      console.error("[Reports] Error:", err);
      Alert.alert("Reports Error", err instanceof Error ? err.message : "Failed to load reports");
      setReportsDataMobile([]);
    } finally {
      setReportsLoadingMobile(false);
    }
  };


  const refreshTasksOnce = async () => {
    const tRes = await apiGet<{ items: unknown[] }>("/api/tasks");
    const nextTasks = tRes.items
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
      .map(mapTaskRow)
      .sort((a, b) => b.createdAt - a.createdAt);
    setTasks(nextTasks);
    setSelectedTask((prev: any) => {
      if (!prev) return prev;
      const updated = nextTasks.find((t) => String(t.id) === String(prev.id));
      return updated ?? prev;
    });
  };

  const updateTaskStatus = async (taskId: string, newStatus: string, currentProgress: number) => {
    try {
      const newProgress = newStatus === "complete" ? 100 : currentProgress;
      await apiPatch(`/api/tasks/${taskId}`, { status: newStatus, progress: newProgress });
      await refreshTasksOnce();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to update status";
      Alert.alert("Error", msg);
    }
  };

  const pickAndUploadWork = async (taskId: string, checklistItemId?: string) => {
    setUploadingWork(true);
    try {
      const res = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
      if (res.canceled) {
        setUploadingWork(false);
        return;
      }
      const asset = res.assets[0];
      if (!asset?.uri) {
        Alert.alert("Error", "No file selected");
        setUploadingWork(false);
        return;
      }

      // Create file object for React Native FormData
      const fileObj = {
        uri: asset.uri,
        name: asset.name || "upload",
        type: asset.mimeType || "application/octet-stream",
      };

      const fd = new FormData();
      fd.append("taskId", String(taskId));
      if (checklistItemId) fd.append("checklistItemId", String(checklistItemId));
      fd.append("file", fileObj as any);

      console.log("ProfileScreen uploading:", taskId, checklistItemId, asset.name);
      await requestMultipart<{ id: number }>("/api/files", fd);
      await refreshTasksOnce();
      Alert.alert("Success", "File uploaded successfully");
    } catch (e: unknown) {
      console.error("Task upload error:", e);
      const msg = e instanceof Error ? e.message : "Upload failed";
      if (msg === "OFFLINE_NO_MULTIPART") {
        Alert.alert("Offline", "File uploads can't be queued. Please try again when you're back online.");
      } else {
        Alert.alert("Error", msg);
      }
    } finally {
      setUploadingWork(false);
    }
  };

  const toggleChecklistDone = async (taskId: string, itemId: string) => {
    const current = selectedTask;
    const checklist = ((current?.checklist ?? []) as unknown as TaskChecklistViewItem[]).map((c) => ({
      id: String(c.id),
      text: String(c.text),
      done: Boolean(c.done),
    }));
    const next = checklist.map((c) => (String(c.id) === String(itemId) ? { ...c, done: !c.done } : c));

    try {
      await apiPatch(`/api/tasks/${taskId}`, { checklist: next });
      setSelectedTask((prev: any) => {
        if (!prev) return prev;
        return { ...prev, checklist: next as any };
      });
      setTasks((prev) => prev.map((t) => (String(t.id) === String(taskId) ? ({ ...t, checklist: next as any } as any) : t)));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to update subtask";
      if (msg === "OFFLINE_QUEUED") {
        // Update local state optimistically
        setSelectedTask((prev: any) => {
          if (!prev) return prev;
          return { ...prev, checklist: next as any };
        });
        setTasks((prev: any[]) => prev.map((t: any) => (String(t.id) === String(taskId) ? ({ ...t, checklist: next as any } as any) : t)));
        Alert.alert("Offline", "Changes saved locally and will sync when you're back online.");
      } else {
        Alert.alert("Error", msg);
      }
    }
  };

  const removeAttachment = async (attachmentId: string | number) => {
    Alert.alert("Remove attachment", "Remove this file?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          try {
            await apiDelete(`/api/files/${attachmentId}`);
            await refreshTasksOnce();
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : "Failed to remove file";
            if (msg === "OFFLINE_QUEUED") {
              Alert.alert("Offline", "Delete queued and will sync when you're back online.");
            } else {
              Alert.alert("Error", msg);
            }
          }
        },
      },
    ]);
  };

  const canRemoveAttachment = (a: TaskAttachmentViewItem) => {
    if (!userId) return false;
    return Number(a.uploadedBy) === Number(userId);
  };

  useEffect(() => {
    let cancelled = false;
    let first = true;
    const tick = async () => {
      try {
        const [me, tRes, nRes] = await Promise.all([
          apiGet<{ user: { id: number; email: string; name?: string | null; age?: number | null; bio?: string | null; avatarUrl?: string | null; avatar_url?: string | null } | null }>("/api/auth/me"),
          apiGet<{ items: unknown[] }>("/api/tasks"),
          apiGet<{ items: unknown[] }>("/api/notifications"),
        ]);
        if (cancelled) return;
        setEmail(me.user?.email ?? null);
        setUserId(me.user?.id ?? null);
        const userName = me.user?.name ?? "";
        const userAge = me.user?.age?.toString() ?? "";
        const userBio = me.user?.bio ?? "";
        // Only set input values on first load to avoid overwriting while typing
        if (first) {
          setName(userName);
          setAge(userAge);
          setBio(userBio);
        }
        setSavedName(userName);
        setSavedAge(userAge);
        setSavedBio(userBio);
        setAvatarUrl(me.user?.avatarUrl ?? me.user?.avatar_url ?? null);

        const nextTasks = tRes.items
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
          .map(mapTaskRow)
          .sort((a, b) => b.createdAt - a.createdAt);
        setTasks(nextTasks);

        const nextNotifs = nRes.items
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
          .map(mapNotificationRow)
          .sort((a, b) => b.createdAtMs - a.createdAtMs)
          .slice(0, 20);
        setNotifs(nextNotifs);
        if (!first) {
          setUnreadDot((prev: boolean) => prev || nextNotifs.length > 0);
        }
        first = false;
      } catch {
        // Silent refresh
      }
    };

    void tick();
    const id = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const getFullAvatarUrl = (url: string | null) => {
    if (!url) return null;
    return url.startsWith("http") ? url : `${apiBaseUrl()}${url}`;
  };

  // Drawer animation
  useEffect(() => {
    Animated.timing(drawerAnim, {
      toValue: drawerOpen ? 0 : -270,
      duration: 240,
      useNativeDriver: true,
    }).start();
  }, [drawerOpen]);

  // Fetch meetings for calendar
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await getToken();
      if (!token || cancelled) {
        if (!cancelled) setMeetings([]);
        return;
      }
      try {
        const res = await apiGet<{ items: any[] }>("/api/meetings");
        if (!cancelled) setMeetings(res.items || []);
      } catch (e) {
        if (!cancelled) {
          setMeetings([]);
          if (isApiUnauthorized(e)) refreshSession();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshSession]);

  const getTabTitle = (t: Tab): string => {
    const titles: Record<Tab, string> = {
      dashboard: "Dashboard",
      profile: "My Profile",
      tasks: "My Tasks",
      calendar: "Calendar",
      bulletin: "Announcements",
      confessions: "Anonymous Wall",
      community_polls: "Polls & Feedback",
      notifications: "Notifications",
      settings: "Settings",
    };
    return titles[t] || t;
  };


  const formatDue = (dueDate: number | null) => {
    if (!dueDate) return "No due date";
    const d = new Date(dueDate);
    const month = d.toLocaleString("en-US", { month: "short" });
    const day = d.getDate();
    const hour = d.toLocaleString("en-US", { hour: "numeric" });
    const minute = d.toLocaleString("en-US", { minute: "2-digit" });
    return `Due ${month} ${day}, ${hour}:${minute}`;
  };

  const openAttachment = async (a: TaskAttachmentViewItem) => {
    setOpeningAttachmentId(a.id);
    try {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");

      const remoteUrl = a.url.startsWith("http") ? a.url : `${apiBaseUrl()}${a.url}`;
      const safeName = (a.name || `file_${a.id}`)
        .replace(/[^a-zA-Z0-9._-]+/g, "_")
        .slice(0, 80);
      const localUri = `${FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? ""}${Date.now()}_${safeName}`;
      if (!localUri) throw new Error("No local storage available");

      const result = await FileSystem.downloadAsync(remoteUrl, localUri, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!result?.uri) throw new Error("Download failed");
      if (result.status && result.status >= 400) {
        throw new Error(`Download failed (${result.status})`);
      }

      const uri = Platform.OS === "android" ? await FileSystem.getContentUriAsync(result.uri) : result.uri;

      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        Alert.alert("Downloaded", uri);
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: a.contentType || undefined,
        dialogTitle: a.name || "Open attachment",
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to open file";
      Alert.alert("Error", msg);
    } finally {
      setOpeningAttachmentId(null);
    }
  };

  const handleSaveProfile = async () => {
    setSavingProfile(true);
    try {
      const ageNum = age ? Number(age) : null;
      await apiPatch("/api/auth/profile", {
        name: name.trim() || null,
        age: ageNum && ageNum > 0 ? ageNum : null,
        bio: bio.trim() || null,
      });
      setSavedName(name);
      setSavedAge(age);
      setSavedBio(bio);
      Alert.alert("PROTOCOL UPDATED", "Parameters successfully committed to the mainframe.");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to update profile";
      Alert.alert("SYNC ERROR", msg);
    } finally {
      setSavingProfile(false);
    }
  };

  const pickReportFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: "*/*" });
      if (!res.canceled && res.assets?.[0]) {
        setReportFileName(res.assets[0].name);
        setReportFileData(res.assets[0].uri);
      }
    } catch {
      Alert.alert("Error", "Failed to pick file");
    }
  };

  const handleUploadReport = async () => {
    if (!reportTitle.trim()) return Alert.alert("Required", "Please enter a report title.");
    setReportSaving(true);
    try {
      const formData = new FormData();
      formData.append("title", reportTitle);
      formData.append("note", reportDesc);
      if (reportFileData) {
        formData.append("file", {
          uri: reportFileData,
          name: reportFileName || "report.file",
          type: "application/octet-stream"
        } as any);
      }
      await requestMultipart("/api/reports", formData);
      Alert.alert("SUCCESS", "Report transmitted successfully.");
      setReportTitle("");
      setReportDesc("");
      setReportFileName("");
      setReportFileData("");
    } catch (e: any) {
      Alert.alert("UPLOAD FAILED", e.message || "Could not transmit report.");
    } finally {
      setReportSaving(false);
    }
  };

  const handleExportData = () => {
    Alert.alert("EXPORT INITIATED", "Compiling your operational data... You will receive an encrypted archive via email shortly.");
  };

  const renderProfile = () => (
    <ScrollView style={styles.tabContent} showsVerticalScrollIndicator={false}>
      <View style={{ height: 20 }} />
      <View style={ps.profileCard}>
        <View style={ps.avatarSection}>
          <Pressable onPress={() => Alert.alert("Edit Photo", "Use the avatar picker in the header or profile edit mode.")}>
            {avatarUrl ? (
              <Image source={{ uri: getFullAvatarUrl(avatarUrl) || undefined }} style={ps.avatarLarge} />
            ) : (
              <View style={ps.avatarPlaceholderLarge}>
                <Text style={ps.avatarTextLarge}>{(name || email || "U")[0].toUpperCase()}</Text>
              </View>
            )}
            <View style={ps.avatarEditBadge}>
              <Text style={{ fontSize: 10, color: "white" }}>✎</Text>
            </View>
          </Pressable>
          <Text style={ps.profileName}>{savedName || "Clearance Name"}</Text>
          <Text style={ps.profileEmail}>{email}</Text>
        </View>

        <View style={ps.divider} />

        <View style={ps.inputGroup}>
          <Text style={ps.inputLabel}>CLEARANCE NAME</Text>
          <TextInput
            style={ps.textInput}
            value={name}
            onChangeText={setName}
            placeholder="Identification..."
            placeholderTextColor="rgba(255,255,255,0.3)"
          />
        </View>

        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={[ps.inputGroup, { flex: 1 }]}>
            <Text style={ps.inputLabel}>CYCLES (AGE)</Text>
            <TextInput
              style={ps.textInput}
              value={age}
              onChangeText={setAge}
              keyboardType="numeric"
              placeholder="0"
              placeholderTextColor="rgba(255,255,255,0.3)"
            />
          </View>
          <View style={[ps.inputGroup, { flex: 1 }]}>
            <Text style={ps.inputLabel}>ROLE</Text>
            <View style={ps.roleBadge}>
              <Text style={ps.roleText}>PERSONNEL</Text>
              <View style={ps.roleIndicator} />
            </View>
          </View>
        </View>

        <View style={ps.inputGroup}>
          <Text style={ps.inputLabel}>OPERATIONAL BIO</Text>
          <TextInput
            style={[ps.textInput, { height: 100, textAlignVertical: "top" }]}
            value={bio}
            onChangeText={setBio}
            multiline
            placeholder="Strategy and protocols..."
            placeholderTextColor="rgba(255,255,255,0.3)"
          />
        </View>

        <TouchableOpacity
          style={[ps.saveBtn, savingProfile && { opacity: 0.5 }]}
          disabled={savingProfile}
          onPress={handleSaveProfile}
        >
          <Text style={ps.saveBtnText}>{savingProfile ? "WRITING PARAMETERS..." : "COMMIT PROTOCOL"}</Text>
        </TouchableOpacity>
      </View>
      <View style={{ height: 100 }} />
    </ScrollView>
  );

  const renderTasks = () => {
    const dashStats = (() => {
      let inProcess = 0, complete = 0, failed = 0, activeSum = 0, activeCount = 0;
      for (const t of tasks) {
        const s = String(t.status);
        if (s === "in_process" || s === "pending" || s === "not_started") {
          if (t.dueDate && Date.now() > t.dueDate) failed++; else inProcess++;
        } else if (s === "complete") complete++;
        else if (s === "failed" || s === "blocked") failed++;
        if (s !== "complete" && s !== "failed") { activeSum += (t.progress || 0); activeCount++; }
      }
      return {
        inProcess, complete, failed,
        avgProgress: activeCount ? Math.round(activeSum / activeCount) : 0
      };
    })();

    const dueSoonCount = tasks.filter((t: any) => t.dueDate && t.dueDate <= Date.now() + 7 * 24 * 3600 * 1000 && t.status !== "complete").length;

    return (
      <ScrollView style={styles.tabContent} showsVerticalScrollIndicator={false}>
        {/* Banner */}
        <View style={cs.dueSoonBanner}>
          <View style={cs.dueSoonLeft}>
            <Text style={cs.dueSoonTitle}>Due soon</Text>
            <Text style={cs.dueSoonSub}>
              {dueSoonCount > 0 ? `${dueSoonCount} task${dueSoonCount !== 1 ? "s" : ""} due this week` : "No work coming up immediately"}
            </Text>
          </View>
          <Text style={cs.dueSoonLink}>📋</Text>
        </View>

        {/* Stats */}
        <View style={cs.statsStrip}>
          {[
            { label: "Assigned", value: dashStats.inProcess, color: "#1a73e8" },
            { label: "Turned In", value: dashStats.complete, color: "#188038" },
            { label: "Missing", value: dashStats.failed, color: "#c5221f" },
            { label: "Avg %", value: `${dashStats.avgProgress}%`, color: "#e37400" },
          ].map((s) => (
            <View key={s.label} style={cs.statCard}>
              <Text style={[cs.statValue, { color: s.color }]}>{s.value}</Text>
              <Text style={cs.statLabel}>{s.label}</Text>
            </View>
          ))}
        </View>

        <Text style={cs.taskCount}>{tasks.length} assignment{tasks.length !== 1 ? "s" : ""}</Text>

        <Animated.View style={{ opacity: listOpacity, transform: [{ translateY: listTranslateY }] }}>
          {tasks.length ? (
            tasks.map((t: any) => {
              const isComplete = t.status === "complete";
              const isApproved = Boolean(t.adminApproved);
              const isRunning = Boolean(t.timerRunning);
              const isExpanded = expandedTaskIds.has(t.id);
              const accentColor = PRIORITY_COLORS[t.priority] ?? "#1a73e8";

              // New Approval Logic Display
              let statusLabel = STATUS_LABELS[t.status] ?? t.status;
              let statusColor = STATUS_COLORS[t.status] ?? "#5f6368";

              if (isComplete && !isApproved) {
                statusLabel = "Pending Review";
                statusColor = "#e37400"; // Amber
              } else if (isComplete && isApproved) {
                statusLabel = "Approved";
                statusColor = "#188038"; // Green
              }

              const isLate = t.dueDate && Date.now() > t.dueDate && !isComplete;
              const checklist = (t.checklist || []) as any[];
              const doneCount = checklist.filter(c => c.done).length;
              const totalChecklist = checklist.length;
              const displayElapsed = getDisplayElapsed(t);

              return (
                <View key={t.id} style={[cs.classCard, { borderTopColor: accentColor }]}>
                  <View style={[cs.classCardHeader, { backgroundColor: accentColor + "15" }]}>
                    <View style={cs.classCardHeaderLeft}>
                      <View style={[cs.classIcon, { backgroundColor: accentColor }]}>
                        <Text style={cs.classIconText}>{(t.title || "?")[0].toUpperCase()}</Text>
                      </View>
                      <View style={cs.classHeaderMeta}>
                        <Text style={cs.classTitle} numberOfLines={isExpanded ? 0 : 1}>{t.title}</Text>
                        <Text style={cs.classSub}>{t.projectName || String(t.department ?? "Other").replace("_", " ")}</Text>
                      </View>
                    </View>
                    <View style={[cs.statusChip, { backgroundColor: statusColor + "20", borderColor: statusColor + "40" }]}>
                      <Text style={[cs.statusChipText, { color: statusColor }]}>{statusLabel}</Text>
                    </View>
                  </View>

                  <View style={cs.classCardBody}>
                    <View style={cs.dueDateRow}>
                      <Text style={cs.dueIcon}>{isLate ? "⚠️" : "🗓️"}</Text>
                      <Text style={[cs.dueText, isLate ? { color: "#c5221f" } : null]}>
                        {formatDue(t.dueDate)}
                      </Text>
                      {isLate && <Text style={cs.lateBadge}>LATE</Text>}
                    </View>

                    <View style={cs.chipRow}>
                      {totalChecklist > 0 && <View style={cs.chip}><Text style={cs.chipText}>☑ {doneCount}/{totalChecklist}</Text></View>}
                      {t.attachments.length > 0 && <View style={cs.chip}><Text style={cs.chipText}>📎 {t.attachments.length}</Text></View>}
                      {t.comments.length > 0 && <View style={cs.chip}><Text style={cs.chipText}>💬 {t.comments.length}</Text></View>}
                      {isRunning && (
                        <View style={[cs.chip, { backgroundColor: "rgba(34,197,94,0.15)", borderColor: "rgba(34,197,94,0.3)" }]}>
                          <Text style={[cs.chipText, { color: "#22c55e" }]}>⏱ {formatHms(displayElapsed)}</Text>
                        </View>
                      )}
                    </View>

                    <TouchableOpacity style={cs.expandBtn} onPress={() => toggleTaskExpansion(t.id)}>
                      <Text style={cs.expandBtnText}>{isExpanded ? "▲ Show less" : "▼ View assignment"}</Text>
                    </TouchableOpacity>

                    {isExpanded && (
                      <View style={cs.expandedContent}>
                        {/* Description Section */}
                        {t.description ? (
                          <View style={tds.sectionCard}>
                            <Text style={tds.sectionLabel}>Description</Text>
                            <Text style={tds.descriptionText}>{t.description}</Text>
                          </View>
                        ) : null}

                        {/* Completion Progress - User Adjustable */}
                        <View style={tds.sectionCard}>
                          <View style={tds.progressHeader}>
                            <Text style={tds.sectionLabel}>Completion Progress</Text>
                            <Text style={tds.progressPercent}>{t.progress}%</Text>
                          </View>
                          <Pressable
                            style={tds.sliderContainer}
                            onPress={() => !isComplete && setProgressModalTask({ id: t.id, currentProgress: t.progress })}
                            disabled={isComplete}
                          >
                            <View style={[tds.sliderTrack, { width: `${t.progress}%` }]} />
                            <View style={tds.sliderBg} />
                          </Pressable>
                          {!isComplete && (
                            <View style={tds.sliderLabels}>
                              <Text style={tds.sliderLabel}>0%</Text>
                              <Text style={tds.sliderLabel}>50%</Text>
                              <Text style={tds.sliderLabel}>100%</Text>
                            </View>
                          )}
                          {!isComplete && (
                            <Text style={tds.tapToEdit}>Tap slider to adjust progress</Text>
                          )}
                        </View>

                        {/* Assigned To + Due Date Cards */}
                        <View style={tds.cardsRow}>
                          {/* Assigned To Card */}
                          <View style={tds.infoCard}>
                            <Text style={tds.infoCardLabel}>Assigned To</Text>
                            <View style={tds.assigneeRow}>
                              <View style={tds.assigneeAvatar}>
                                <Text style={tds.assigneeAvatarText}>
                                  {(t.assignedToName || "U").slice(0, 2).toUpperCase()}
                                </Text>
                              </View>
                              <View style={tds.assigneeInfo}>
                                <Text style={tds.assigneeName} numberOfLines={1}>
                                  {t.assignedToName || "Unassigned"}
                                </Text>
                                <Text style={tds.assigneeEmail} numberOfLines={1}>
                                  {t.assignedToEmail || ""}
                                </Text>
                              </View>
                            </View>
                          </View>

                          {/* Due Date Card */}
                          <View style={tds.infoCard}>
                            <Text style={tds.infoCardLabel}>Due Date</Text>
                            <View style={tds.dueDateRowCard}>
                              <Text style={tds.dueDateIcon}>🗓️</Text>
                              <Text style={[tds.dueDateText, isLate && !isComplete && { color: "#ef4444" }]}>
                                {t.dueDate ? new Date(t.dueDate).toLocaleString() : "No deadline"}
                              </Text>
                            </View>
                            {isLate && !isComplete && (
                              <Text style={tds.lateText}>Late</Text>
                            )}
                          </View>
                        </View>

                        {/* Change Status Dropdown */}
                        <View style={tds.sectionCard}>
                          <Text style={tds.sectionLabel}>Change Status</Text>
                          <Pressable
                            style={[tds.statusDropdown, isComplete && tds.statusDropdownDisabled]}
                            onPress={() => {
                              if (isComplete) return;
                              setStatusModalTask({ id: t.id, currentStatus: t.status, currentProgress: t.progress });
                            }}
                            disabled={isComplete}
                          >
                            <Text style={tds.statusDropdownText}>
                              {isComplete ? "Complete (Turned In)" : STATUS_LABELS[t.status] || t.status}
                            </Text>
                            {!isComplete && <Text style={tds.dropdownArrow}>▼</Text>}
                          </Pressable>
                        </View>

                        {/* Work Timer Section */}
                        {t.status !== "complete" && (
                          <View style={tds.timerSection}>
                            <View style={tds.timerHeader}>
                              <Text style={tds.sectionLabel}>Work Timer</Text>
                              <Text style={tds.timerDisplay}>{formatHms(displayElapsed)}</Text>
                            </View>

                            {/* Timer Status Badge */}
                            <View style={tds.timerStatusContainer}>
                              {isRunning ? (
                                <View style={tds.timerStatusBadgeRunning}>
                                  <View style={tds.pulseDot} />
                                  <Text style={tds.timerStatusTextRunning}>IN PROGRESS</Text>
                                </View>
                              ) : displayElapsed > 0 ? (
                                <View style={tds.timerStatusBadgeStopped}>
                                  <View style={tds.stoppedDot} />
                                  <Text style={tds.timerStatusTextStopped}>STOPPED — Click Start or Mark as Done</Text>
                                </View>
                              ) : (
                                <View style={tds.timerStatusBadgePending}>
                                  <View style={tds.pendingDot} />
                                  <Text style={tds.timerStatusTextPending}>PENDING — Click Start to begin</Text>
                                </View>
                              )}
                            </View>

                            {/* Timer Controls */}
                            <View style={tds.timerControls}>
                              {!isRunning && displayElapsed === 0 && (
                                <Pressable
                                  style={tds.startTimerBtn}
                                  onPress={() => handleStartTimer(t)}
                                >
                                  <Text style={tds.startTimerBtnText}>▶ Start Timer</Text>
                                </Pressable>
                              )}
                              {isRunning && (
                                <Pressable
                                  style={tds.stopTimerBtn}
                                  onPress={() => handleStopTimer(t)}
                                >
                                  <Text style={tds.stopTimerBtnText}>⏹ Stop Timer</Text>
                                </Pressable>
                              )}
                              {!isRunning && displayElapsed > 0 && (
                                <Pressable
                                  style={tds.resumeTimerBtn}
                                  onPress={() => handleStartTimer(t)}
                                >
                                  <Text style={tds.resumeTimerBtnText}>▶ Resume Work</Text>
                                </Pressable>
                              )}
                              <Pressable
                                style={tds.reportsBtn}
                                onPress={() => void openReportsMobile(t.id, t.title)}
                              >
                                <Text style={tds.reportsBtnText}>📊 Reports</Text>
                              </Pressable>
                            </View>
                          </View>
                        )}

                        {/* Subtasks Section */}
                        {totalChecklist > 0 && (
                          <View style={tds.sectionCard}>
                            <View style={tds.subtaskHeader}>
                              <Text style={tds.sectionLabel}>Subtasks</Text>
                              <Text style={tds.subtaskCount}>
                                {doneCount}/{totalChecklist} Complete
                              </Text>
                            </View>
                            {checklist.map((item) => (
                              <Pressable
                                key={item.id}
                                style={tds.subtaskItem}
                                onPress={() => !isComplete && toggleChecklistDone(t.id, item.id)}
                                disabled={isComplete}
                              >
                                <View style={[tds.subtaskCheckbox, item.done && tds.subtaskCheckboxDone]}>
                                  {item.done && <Text style={tds.subtaskCheck}>✓</Text>}
                                </View>
                                <Text style={[tds.subtaskText, item.done && tds.subtaskTextDone]}>
                                  {item.text}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        )}

                        {/* Task Attachments Section */}
                        <View style={tds.sectionCard}>
                          <Text style={tds.sectionLabel}>Task Attachments</Text>
                          <Text style={tds.attachmentsSubtext}>
                            Open files from your team or admin below. You can add your own files anytime the task is open for editing.
                          </Text>

                          {/* Attachment List */}
                          <View style={tds.attachmentsList}>
                            {t.attachments?.filter((a: any) => !a.checklistItemId).map((att: any) => (
                              <Pressable
                                key={att.id}
                                style={[
                                  tds.attachmentItem,
                                  openingAttachmentId === att.id && tds.attachmentItemLoading
                                ]}
                                onPress={() => openAttachment(att as TaskAttachmentViewItem)}
                                disabled={openingAttachmentId === att.id}
                              >
                                <View style={tds.attachmentIcon}>
                                  {openingAttachmentId === att.id ? (
                                    <ActivityIndicator size="small" color="#3b82f6" />
                                  ) : (
                                    <Text style={tds.attachmentIconText}>📎</Text>
                                  )}
                                </View>
                                <View style={tds.attachmentInfo}>
                                  <Text style={tds.attachmentName} numberOfLines={1}>{att.name}</Text>
                                  <Text style={tds.attachmentType}>ATTACHMENT</Text>
                                </View>
                                {canRemoveAttachment(att as TaskAttachmentViewItem) && (
                                  <Pressable
                                    style={tds.attachmentDelete}
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      removeAttachment(String(att.id));
                                    }}
                                  >
                                    <Text style={tds.attachmentDeleteText}>✕</Text>
                                  </Pressable>
                                )}
                              </Pressable>
                            ))}
                          </View>

                          {/* Upload Area */}
                          {!isComplete && (
                            <Pressable
                              style={tds.uploadArea}
                              onPress={() => !isComplete && pickAndUploadWork(t.id)}
                            >
                              <View style={tds.uploadIconCircle}>
                                <Text style={tds.uploadIcon}>+</Text>
                              </View>
                              <Text style={tds.uploadText}>Click to upload work</Text>
                              <Text style={tds.uploadSubtext}>Adds to this task (visible to your team)</Text>
                            </Pressable>
                          )}

                          {/* Task Complete Notice */}
                          {isComplete && (
                            <View style={tds.taskCompleteNotice}>
                              <View style={tds.completeIconCircle}>
                                <Text style={tds.completeIcon}>✓</Text>
                              </View>
                              <View>
                                <Text style={tds.completeTitle}>Task Turned In</Text>
                                <Text style={tds.completeSubtext}>Attachments are read-only until you unsubmit.</Text>
                              </View>
                            </View>
                          )}
                        </View>

                        {/* Mark As Done Button */}
                        <Pressable
                          style={[tds.markDoneBtn, isComplete && tds.markDoneBtnComplete]}
                          onPress={async () => {
                            try {
                              if (isComplete && isApproved) {
                                Alert.alert("Approved", "This task has already been approved and cannot be unmarked.");
                                return;
                              }
                              if (!isComplete) {
                                Alert.alert(
                                  "Turn in assignment?",
                                  "This will send your work for review. You won't be able to edit or comment until reviewed.",
                                  [
                                    { text: "Cancel", style: "cancel" },
                                    {
                                      text: "Turn In",
                                      onPress: async () => {
                                        await apiPatch(`/api/tasks/${t.id}`, { status: "complete", progress: 100, timerRunning: false });
                                        await refreshTasksOnce();
                                      }
                                    }
                                  ]
                                );
                              } else {
                                // Unmark
                                await apiPatch(`/api/tasks/${t.id}`, { status: "in_process", progress: 0 });
                                await refreshTasksOnce();
                              }
                            } catch (e) { Alert.alert("Error", "Update failed"); }
                          }}
                        >
                          <Text style={tds.markDoneBtnText}>
                            {isComplete ? "↩ Reopen Task" : "✓ Mark As Done"}
                          </Text>
                        </Pressable>

                        {/* Team Conversation */}
                        <View style={{ marginTop: 16 }}>
                          {(isComplete && !isApproved) ? (
                            <View style={tds.reviewNotice}>
                              <Text style={tds.reviewNoticeText}>
                                Comments are disabled while pending review.
                              </Text>
                            </View>
                          ) : (
                            <TaskConversation
                              taskId={String(t.id)}
                              comments={(t.comments ?? []) as any}
                              currentUserId={String(userId ?? "")}
                              currentUserEmail={String(email ?? "")}
                              onCommentsChange={refreshTasksOnce}
                            />
                          )}
                        </View>
                      </View>
                    )}
                  </View>
                </View>
              );
            })
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyEmoji}>📋</Text>
              <Text style={styles.emptyTitle}>No tasks yet</Text>
              <Text style={styles.emptySubtitle}>Check back later for new assignments</Text>
            </View>
          )}
        </Animated.View>

        <View style={{ height: 100 }} />
      </ScrollView>
    );
  };

  const renderNotifications = () => (
    <ScrollView style={styles.tabContent} showsVerticalScrollIndicator={false}>
      <Text style={styles.pageTitle}>Notifications</Text>
      {notifs.length ? (
        notifs.map((n: any) => (
          <Pressable
            key={n.id}
            style={({ pressed }) => [
              styles.notifCard,
              pressed && { opacity: 0.85 },
              !n.read ? { borderColor: "rgba(59,130,246,0.5)", backgroundColor: "rgba(59,130,246,0.15)" } : {},
            ]}
            onPress={async () => {
              setUnreadDot(false);
              if (!n.read) {
                try {
                  await apiPatch(`/api/notifications/${n.id}`, { read: true });
                  setNotifs((prev: any[]) => prev.map((x: any) => x.id === n.id ? { ...x, read: true } : x));
                } catch (e) { /* ignore */ }
              }
              if (n.taskId) {
                setTab("tasks");
              }
            }}
          >
            <View style={styles.notifHeader}>
              {!n.read ? <View style={[styles.notifDot, { backgroundColor: "#3b82f6" }]} /> : <View style={styles.notifDot} />}
              <Text style={[styles.notifTitle, !n.read && { fontWeight: "bold" }]}>{n.title}</Text>
            </View>
            {n.message ? <Text style={styles.notifMessage}>{n.message}</Text> : null}
            {n.taskId ? (
              <Text style={{ color: "#60a5fa", fontSize: 11, marginTop: 4 }}>📋 Tap to view task</Text>
            ) : null}
            <Text style={styles.notifTime}>{new Date(n.createdAtMs).toLocaleString()}</Text>
            <Pressable
              style={({ pressed }) => [styles.dismissBtn, pressed && styles.dismissBtnPressed]}
              onPress={async (e) => {
                e.stopPropagation?.();
                try {
                  await apiDelete(`/api/notifications/${n.id}`);
                  setNotifs((prev: any[]) => prev.filter((x: any) => x.id !== n.id));
                } catch {
                  // ignore
                }
              }}
            >
              <Text style={styles.dismissText}>Dismiss</Text>
            </Pressable>
          </Pressable>
        ))
      ) : (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyEmoji}>🔔</Text>
          <Text style={styles.emptyTitle}>No notifications</Text>
          <Text style={styles.emptySubtitle}>You're all caught up!</Text>
        </View>
      )}
      <View style={{ height: 100 }} />
    </ScrollView>
  );

  // ═══════════════════════════════
  // DASHBOARD TAB (matches web)
  // ═══════════════════════════════
  const renderDashboard = () => {
    const inProcess = tasks.filter(t => ["in_process", "pending", "not_started"].includes(String(t.status))).length;
    const complete = tasks.filter(t => t.status === "complete").length;
    const pending = tasks.filter(t => t.status === "failed" || t.status === "blocked").length;
    const activeArr = tasks.filter(t => t.status !== "complete" && t.status !== "failed");
    const avgProgress = activeArr.length ? Math.round(activeArr.reduce((s, t) => s + (t.progress || 0), 0) / activeArr.length) : 0;
    const openCount = tasks.filter(t => t.status !== "complete").length;
    const dueSoon = tasks.filter(t => t.status !== "complete").sort((a, b) => (a.dueDate ?? Infinity) - (b.dueDate ?? Infinity)).slice(0, 5);
    const total = tasks.length;
    const priCounts: Record<string, number> = { easy: 0, medium: 0, high: 0, very_high: 0, critical: 0 };
    tasks.forEach(t => { priCounts[t.priority] = (priCounts[t.priority] || 0) + 1; });

    return (
      <ScrollView style={styles.tabContent} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={ds.header}>
          <View style={{ flex: 1 }}>
            <Text style={ds.headerTitle}>Dashboard</Text>
            <Text style={ds.headerSub}>Your workload, progress, and what needs attention.</Text>
          </View>
          <Pressable style={ds.viewBtn} onPress={() => setTab("tasks")}>
            <Text style={ds.viewBtnText}>View my tasks →</Text>
          </Pressable>
        </View>

        {/* 4 Stat Cards */}
        <View style={ds.statsGrid}>
          {[
            { label: "IN PROCESS", value: inProcess, bg: "rgba(56,189,248,0.15)", border: "rgba(56,189,248,0.3)", col: "#38bdf8" },
            { label: "COMPLETE", value: complete, bg: "rgba(52,211,153,0.15)", border: "rgba(52,211,153,0.3)", col: "#34d399" },
            { label: "PENDING", value: pending, bg: "rgba(245,158,11,0.15)", border: "rgba(245,158,11,0.3)", col: "#f59e0b" },
            { label: "AVG PROGRESS", value: `${avgProgress}%`, bg: "rgba(167,139,250,0.15)", border: "rgba(167,139,250,0.3)", col: "#a78bfa" },
          ].map(s => (
            <View key={s.label} style={[ds.statCard, { backgroundColor: s.bg, borderColor: s.border }]}>
              <Text style={[ds.statLabel, { color: s.col }]}>{s.label}</Text>
              <Text style={ds.statValue}>{s.value}</Text>
            </View>
          ))}
        </View>

        {/* Due Soon */}
        <View style={ds.card}>
          <View style={ds.cardHeader}>
            <Text style={ds.cardTitle}>Due soon</Text>
            <Text style={ds.cardBadge}>{openCount} open</Text>
          </View>
          {dueSoon.length > 0 ? dueSoon.map(t => (
            <Pressable key={t.id} style={ds.dueItem} onPress={() => setTab("tasks")}>
              <View style={{ flex: 1 }}>
                <Text style={ds.dueItemTitle} numberOfLines={1}>{t.title}</Text>
                <Text style={ds.dueItemDate}>{t.dueDate ? `Due ${new Date(t.dueDate).toLocaleDateString()}` : "No due date"}</Text>
              </View>
              <Text style={ds.dueItemPct}>{t.progress}%</Text>
            </Pressable>
          )) : (
            <View style={ds.emptyBox}>
              <Text style={ds.emptyText}>No tasks assigned.</Text>
            </View>
          )}
        </View>

        {/* By Priority */}
        <View style={ds.card}>
          <Text style={ds.cardTitle}>By priority</Text>
          {[
            { label: "Easy", key: "easy", color: "#34d399" },
            { label: "Medium", key: "medium", color: "#38bdf8" },
            { label: "High", key: "high", color: "#f59e0b" },
            { label: "Very High", key: "very_high", color: "#f97316" },
            { label: "Critical", key: "critical", color: "#f43f5e" },
          ].map(p => (
            <View key={p.key} style={ds.priRow}>
              <View style={ds.priLabelRow}>
                <Text style={ds.priLabel}>{p.label}</Text>
                <Text style={ds.priCount}>{priCounts[p.key] || 0}</Text>
              </View>
              <View style={ds.priTrack}>
                <View style={[ds.priFill, { width: `${total ? Math.round(((priCounts[p.key] || 0) / total) * 100) : 0}%` as any, backgroundColor: p.color }]} />
              </View>
            </View>
          ))}
        </View>
        <View style={{ height: 40 }} />
      </ScrollView>
    );
  };

  // ═══════════════════════════════
  // CALENDAR TAB (matches web)
  // ═══════════════════════════════
  const renderCalendar = () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Array.from({ length: 8 }, (_, i) => {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      return d;
    });
    const dayNames = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const getItemsForDay = (day: Date) => {
      const start = day.getTime();
      const end = start + 86400000;
      if (calendarFilter === "tasks") {
        return tasks.filter(t => t.dueDate && t.dueDate >= start && t.dueDate < end);
      } else if (calendarFilter === "meetings") {
        return meetings.filter((m: any) => {
          const ms = m.startsAt || m.starts_at || m.scheduledAt || m.date;
          return ms && ms >= start && ms < end;
        });
      }
      return [];
    };

    return (
      <ScrollView style={styles.tabContent} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={cal.header}>
          <View>
            <Text style={cal.title}>Personalized Timeline</Text>
            <Text style={cal.sub}>Your unified view of work, meetings, and events.</Text>
          </View>
          <View style={cal.filterRow}>
            {(["tasks", "meetings", "events"] as const).map(f => (
              <Pressable
                key={f}
                style={[cal.filterChip, calendarFilter === f && cal.filterChipActive,
                f === "tasks" && calendarFilter === f && { backgroundColor: "#3b82f6" },
                f === "meetings" && calendarFilter === f && { backgroundColor: "#22c55e" },
                f === "events" && calendarFilter === f && { backgroundColor: "#f59e0b" },
                ]}
                onPress={() => setCalendarFilter(f)}
              >
                <Text style={[cal.filterChipText, calendarFilter === f && { color: "#fff", fontWeight: "700" }]}>
                  {f.toUpperCase()}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Week Grid */}
        <View style={cal.grid}>
          {days.map((day, idx) => {
            const isToday = idx === 0;
            const items = getItemsForDay(day);
            return (
              <View key={idx} style={[cal.dayCard, isToday && cal.dayCardToday]}>
                <View style={cal.dayTop}>
                  <Text style={[cal.dayName, isToday && { color: "#60a5fa" }]}>
                    {dayNames[day.getDay()]}
                  </Text>
                  <Text style={[cal.dayNum, isToday && { color: "#fff", fontWeight: "700" }]}>
                    {monthNames[day.getMonth()]} {day.getDate()}
                  </Text>
                  {isToday && <View style={cal.currentBadge}><Text style={cal.currentBadgeText}>CURRENT</Text></View>}
                </View>
                {items.length > 0 ? (
                  items.slice(0, 3).map((item: any) => (
                    <View key={item.id} style={cal.calItem}>
                      <Text style={cal.calItemText} numberOfLines={1}>{item.title}</Text>
                    </View>
                  ))
                ) : (
                  <View style={cal.clearBox}>
                    <Text style={cal.clearIcon}>+</Text>
                    <Text style={cal.clearText}>CLEAR</Text>
                  </View>
                )}
              </View>
            );
          })}
        </View>
        <View style={{ height: 40 }} />
      </ScrollView>
    );
  };

  // ═══════════════════════════════
  // BULLETIN (simplified wrapper)
  // ═══════════════════════════════
  const renderBulletin = () => <BulletinBoardScreen isAdmin={false} />;

  // ═══════════════════════════════
  // CONFESSIONS (simplified wrapper)
  // ═══════════════════════════════
  const renderConfessions = () => (
    <ConfessionChatScreen isAdmin={false} userId={userId || undefined} />
  );

  const renderSettings = () => (
    <ScrollView style={styles.tabContent} showsVerticalScrollIndicator={false}>
      <View style={{ height: 20 }} />

      {/* EXPORT DATA CARD */}
      <View style={ss.card}>
        <View style={ss.itemRow}>
          <View style={{ flex: 1 }}>
            <Text style={ss.itemTitle}>Export My Data</Text>
            <Text style={ss.itemSub}>Download a full archive of your tasks, reports, and logs.</Text>
          </View>
          <TouchableOpacity style={ss.actionBtn} onPress={handleExportData}>
            <Text style={ss.actionBtnText}>EXPORT</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* UPLOAD REPORT CARD */}
      <View style={ss.card}>
        <Text style={ss.sectionTitle}>Upload Report</Text>
        <View style={ss.reportBox}>
          <Text style={ps.inputLabel}>REPORT TITLE</Text>
          <TextInput
            style={ss.reportInput}
            value={reportTitle}
            onChangeText={setReportTitle}
            placeholder="Brief subject..."
            placeholderTextColor="rgba(255,255,255,0.3)"
          />
          <Text style={ps.inputLabel}>DETAILED NOTE</Text>
          <TextInput
            style={[ss.reportInput, { height: 100, textAlignVertical: "top" }]}
            value={reportDesc}
            onChangeText={setReportDesc}
            multiline
            placeholder="Explain the operational details..."
            placeholderTextColor="rgba(255,255,255,0.3)"
          />

          <View style={ss.filePicker}>
            <TouchableOpacity style={ss.filePickerBtn} onPress={pickReportFile}>
              <Text style={ss.filePickerText}>ATTACH FILE</Text>
            </TouchableOpacity>
            <Text style={ss.fileName} numberOfLines={1}>
              {reportFileName || "No file selected"}
            </Text>
          </View>

          <TouchableOpacity
            style={[ss.uploadBtn, reportSaving && { opacity: 0.5 }]}
            onPress={handleUploadReport}
            disabled={reportSaving}
          >
            <Text style={ss.uploadBtnText}>{reportSaving ? "TRANSMITTING..." : "UPLOAD REPORT"}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* SECURITY CARD */}
      <View style={ss.card}>
        <View style={ss.itemRow}>
          <View style={{ flex: 1 }}>
            <Text style={ss.itemTitle}>Security</Text>
            <Text style={ss.itemSub}>Update your password and operational credentials.</Text>
          </View>
          <TouchableOpacity style={ss.securityBtn} onPress={() => Alert.alert("SECURITY", "Password change protocol is handled via the secure auth gateway.")}>
            <Text style={ss.securityBtnText}>CHANGE</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* LOGOUT BUTTON */}
      <TouchableOpacity
        style={styles.logoutBtn}
        onPress={async () => {
          try { await apiPost("/api/auth/logout"); } catch { }
          await setToken(null);
          refreshSession();
        }}
      >
        <Text style={styles.logoutBtnText}>TERMINATE SESSION</Text>
      </TouchableOpacity>

      <View style={{ height: 100 }} />
    </ScrollView>
  );

  // Sidebar nav items
  const sidebarNav = [
    {
      section: "USER PROFILE", items: [
        { key: "dashboard" as Tab, icon: "⬛", label: "Dashboard" },
        { key: "tasks" as Tab, icon: "📋", label: "My Tasks" },
        { key: "calendar" as Tab, icon: "📅", label: "Calendar" },
      ]
    },
    {
      section: "Community", items: [
        { key: "bulletin" as Tab, icon: "📣", label: "Announcements" },
        { key: "confessions" as Tab, icon: "👤", label: "Anonymous Wall" },
        { key: "community_polls" as Tab, icon: "📊", label: "Polls & Feedback" },
      ]
    },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#121220" translucent={false} />
      {/* ── TOP HEADER ── */}
      <View style={ls.topBar}>
        <Pressable style={ls.menuBtn} onPress={() => { setDrawerOpen(v => !v); setUserMenuOpen(false); }}>
          <Text style={ls.menuIcon}>☰</Text>
        </Pressable>
        <View style={ls.headerBrand}>
          <Image
            source={require("../../assets/hasi.jpg")}
            style={ls.topLogo}
          />
          <Text style={ls.topTitle} numberOfLines={2}>
            Hyperaccess Project{"\n"}Management
          </Text>
        </View>
        <View style={ls.topRight}>
          <Pressable style={ls.bellBtn} onPress={() => { setTab("notifications"); setUnreadDot(false); setDrawerOpen(false); }}>
            <Text style={ls.bellIcon}>🔔</Text>
            {unreadDot && <View style={ls.bellBadge} />}
          </Pressable>
          <Pressable style={ls.avatarBtn} onPress={() => { setUserMenuOpen(v => !v); setDrawerOpen(false); }}>
            {avatarUrl ? (
              <Image source={{ uri: getFullAvatarUrl(avatarUrl) || undefined }} style={ls.avatarImg} />
            ) : (
              <View style={ls.avatarCircle}>
                <Text style={ls.avatarInitial}>{(name || email || "U")[0].toUpperCase()}</Text>
              </View>
            )}
          </Pressable>
          {userMenuOpen && (
            <View style={ls.userMenu}>
              <Pressable style={ls.userMenuItem} onPress={() => { setUserMenuOpen(false); setTab("profile"); }}>
                <Text style={ls.userMenuText}>👤  My Profile</Text>
              </Pressable>
              <Pressable style={ls.userMenuItem} onPress={() => { setUserMenuOpen(false); setTab("settings"); }}>
                <Text style={ls.userMenuText}>⚙️  Settings</Text>
              </Pressable>
              <View style={ls.userMenuDivider} />
              <Pressable style={ls.userMenuItem} onPress={async () => {
                setUserMenuOpen(false);
                try { await apiPost("/api/auth/logout"); } catch { }
                await setToken(null);
                refreshSession();
              }}>
                <Text style={[ls.userMenuText, { color: "#ef4444" }]}>🚪  Logout</Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>

      {/* ── MAIN CONTENT ── */}
      <View style={styles.content}>
        {tab === "dashboard" && renderDashboard()}
        {tab === "profile" && renderProfile()}
        {tab === "tasks" && renderTasks()}
        {tab === "calendar" && renderCalendar()}
        {tab === "bulletin" && renderBulletin()}
        {tab === "confessions" && renderConfessions()}
        {tab === "community_polls" && <CommunityPollsScreen isAdmin={false} />}
        {tab === "notifications" && renderNotifications()}
        {tab === "settings" && renderSettings()}
      </View>

      {/* ── DRAWER OVERLAY ── */}
      {drawerOpen && (
        <Pressable style={ls.drawerOverlay} onPress={() => setDrawerOpen(false)} />
      )}

      {/* ── SIDEBAR DRAWER ── */}
      <Animated.View style={[ls.drawer, { transform: [{ translateX: drawerAnim }] }]}>
        {/* User info */}
        <View style={ls.drawerUserBox}>
          <View style={ls.drawerAvatar}>
            {avatarUrl ? (
              <Image source={{ uri: getFullAvatarUrl(avatarUrl) || undefined }} style={{ width: 40, height: 40, borderRadius: 20 }} />
            ) : (
              <Text style={{ color: "#fff", fontSize: 16, fontWeight: "700" }}>{(name || email || "U")[0].toUpperCase()}</Text>
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={ls.drawerUserName} numberOfLines={1}>{name || "User"}</Text>
            <Text style={ls.drawerUserEmail} numberOfLines={1}>{email || ""}</Text>
          </View>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} style={{ flex: 1 }}>
          {sidebarNav.map(group => (
            <View key={group.section}>
              <Text style={ls.drawerSection}>{group.section}</Text>
              {group.items.map(item => (
                <Pressable
                  key={item.key}
                  style={[ls.drawerItem, tab === item.key && ls.drawerItemActive]}
                  onPress={() => { setTab(item.key); setDrawerOpen(false); }}
                >
                  <Text style={ls.drawerItemIcon}>{item.icon}</Text>
                  <Text style={[ls.drawerItemText, tab === item.key && ls.drawerItemTextActive]}>{item.label}</Text>
                  {item.key === "notifications" && unreadDot && <View style={ls.drawerBadge} />}
                </Pressable>
              ))}
            </View>
          ))}
          <View style={ls.drawerDivider} />
          <Pressable style={ls.drawerItem} onPress={() => { setTab("profile"); setDrawerOpen(false); }}>
            <Text style={ls.drawerItemIcon}>👤</Text>
            <Text style={ls.drawerItemText}>My Profile</Text>
          </Pressable>
          <Pressable style={ls.drawerItem} onPress={() => { setTab("notifications"); setUnreadDot(false); setDrawerOpen(false); }}>
            <Text style={ls.drawerItemIcon}>🔔</Text>
            <Text style={ls.drawerItemText}>Notifications</Text>
            {unreadDot && <View style={ls.drawerBadge} />}
          </Pressable>
          <Pressable style={ls.drawerItem} onPress={async () => {
            setDrawerOpen(false);
            try { await apiPost("/api/auth/logout"); } catch { }
            await setToken(null);
            refreshSession();
          }}>
            <Text style={ls.drawerItemIcon}>🚪</Text>
            <Text style={[ls.drawerItemText, { color: "#ef4444" }]}>Logout</Text>
          </Pressable>
        </ScrollView>
      </Animated.View>

      {/* ===== STOP REPORT MODAL ===== */}
      <Modal
        visible={!!stopReportModalMobile}
        transparent
        animationType="slide"
        onRequestClose={() => { setStopReportModalMobile(null); setStopReportNoteMobile(""); }}
      >
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "center", alignItems: "center", padding: 20 }}>
          <View style={{ width: "100%", backgroundColor: "#0f0f1a", borderRadius: 20, padding: 24, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" }}>
            <Text style={{ fontSize: 18, fontWeight: "700", color: "white", marginBottom: 4 }}>⏹ Timer Stopped</Text>
            <Text style={{ fontSize: 13, color: "rgba(255,255,255,0.55)", marginBottom: 16 }}>
              Time recorded:{" "}
              <Text style={{ fontFamily: "monospace", fontWeight: "600", color: "white" }}>
                {stopReportModalMobile ? formatHms(stopReportModalMobile.elapsed) : ""}
              </Text>
              {"\n"}Write a note about where you left off (optional).
            </Text>
            <TextInput
              style={{
                backgroundColor: "rgba(255,255,255,0.07)",
                borderRadius: 12,
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.12)",
                color: "white",
                padding: 14,
                fontSize: 14,
                minHeight: 90,
                textAlignVertical: "top",
                marginBottom: 16,
              }}
              value={stopReportNoteMobile}
              onChangeText={setStopReportNoteMobile}
              placeholder="e.g. Finished the login form, still need to connect to the API..."
              placeholderTextColor="rgba(255,255,255,0.3)"
              multiline
              numberOfLines={4}
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Pressable
                style={({ pressed }) => [{ flex: 1, backgroundColor: "#2563eb", borderRadius: 12, paddingVertical: 14, alignItems: "center", opacity: stopReportSavingMobile ? 0.6 : pressed ? 0.85 : 1 }]}
                onPress={() => void submitStopReportMobile()}
                disabled={stopReportSavingMobile}
              >
                <Text style={{ color: "white", fontWeight: "700", fontSize: 15 }}>{stopReportSavingMobile ? "Saving..." : "Save & Close"}</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [{ backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 12, paddingVertical: 14, paddingHorizontal: 20, alignItems: "center", opacity: pressed ? 0.75 : 1 }]}
                onPress={() => { setStopReportModalMobile(null); setStopReportNoteMobile(""); }}
              >
                <Text style={{ color: "rgba(255,255,255,0.65)", fontWeight: "600", fontSize: 15 }}>Skip</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* ===== VIEW REPORTS MODAL (CENTERED) ===== */}
      <Modal
        visible={!!reportsModalMobile}
        transparent
        animationType="fade"
        onRequestClose={() => setReportsModalMobile(null)}
      >
        <View style={modalStyles.overlay}>
          <View style={modalStyles.centeredContainer}>
            {/* Header */}
            <View style={modalStyles.header}>
              <View>
                <Text style={modalStyles.headerTitle}>📊 Timer Reports</Text>
                <Text style={modalStyles.headerSubtitle} numberOfLines={1}>
                  {reportsModalMobile?.taskTitle}
                </Text>
              </View>
              <Pressable
                style={modalStyles.closeBtn}
                onPress={() => setReportsModalMobile(null)}
              >
                <Text style={modalStyles.closeBtnText}>✕</Text>
              </Pressable>
            </View>

            {/* Content */}
            <ScrollView style={modalStyles.scrollView} contentContainerStyle={modalStyles.scrollContent}>
              {reportsLoadingMobile ? (
                <View style={modalStyles.loadingContainer}>
                  <ActivityIndicator color="#3b82f6" size="large" />
                  <Text style={modalStyles.loadingText}>Loading reports...</Text>
                </View>
              ) : (
                <>
                  {reportsDataMobile.length === 0 ? (
                    <View style={modalStyles.emptyContainer}>
                      <View style={modalStyles.emptyIconCircle}>
                        <Text style={modalStyles.emptyIcon}>📊</Text>
                      </View>
                      <Text style={modalStyles.emptyTitle}>No reports yet</Text>
                      <Text style={modalStyles.emptySubtitle}>Timer reports will appear here when you stop the timer</Text>
                    </View>
                  ) : (
                    <View style={modalStyles.reportsList}>
                      {reportsDataMobile.map((r: any, idx: number) => (
                        <View key={String(r.id) || idx} style={modalStyles.reportCard}>
                          <View style={modalStyles.reportHeader}>
                            <View style={modalStyles.reportUser}>
                              <View style={modalStyles.reportAvatar}>
                                <Text style={modalStyles.reportAvatarIcon}>⏱</Text>
                              </View>
                              <View>
                                <Text style={modalStyles.reportTime}>
                                  {formatHms(r.elapsedSeconds || r.elapsed_seconds || 0)}
                                </Text>
                                <Text style={modalStyles.reportUserName}>
                                  {r.userName || r.user_name || r.userEmail || r.user_email || "You"}
                                </Text>
                              </View>
                            </View>
                            <Text style={modalStyles.reportDate}>
                              {(r.createdAt || r.created_at) ? new Date(r.createdAt || r.created_at || 0).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "-"}
                            </Text>
                          </View>
                          {(r.stopNote || r.stop_note) ? (
                            <View style={modalStyles.noteBox}>
                              <Text style={modalStyles.noteLabel}>Stop note:</Text>
                              <Text style={modalStyles.noteText}>{r.stopNote || r.stop_note}</Text>
                            </View>
                          ) : null}
                        </View>
                      ))}
                    </View>
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ===== PROGRESS MODAL ===== */}
      <Modal
        visible={!!progressModalTask}
        transparent
        animationType="fade"
        onRequestClose={() => setProgressModalTask(null)}
      >
        <View style={modalStyles.overlay}>
          <View style={modalStyles.centeredContainer}>
            <View style={modalStyles.header}>
              <View>
                <Text style={modalStyles.headerTitle}>Adjust Progress</Text>
                <Text style={modalStyles.headerSubtitle}>Drag slider to update completion</Text>
              </View>
              <Pressable style={modalStyles.closeBtn} onPress={() => setProgressModalTask(null)}>
                <Text style={modalStyles.closeBtnText}>✕</Text>
              </Pressable>
            </View>

            <View style={modalStyles.modalBody}>
              {(() => {
                const [localProgress, setLocalProgress] = useState(progressModalTask?.currentProgress || 0);
                const taskId = progressModalTask?.id;

                return (
                  <>
                    <View style={modalStyles.progressDisplay}>
                      <Text style={modalStyles.progressPercentLarge}>{localProgress}%</Text>
                      <Text style={modalStyles.progressLabel}>Complete</Text>
                    </View>

                    {/* Interactive Slider */}
                    <View style={modalStyles.sliderWrapper}>
                      <Pressable
                        style={modalStyles.interactiveSliderTrack}
                        onPress={(e) => {
                          const { locationX } = e.nativeEvent;
                          const width = 300; // approximate slider width
                          const newProgress = Math.round((locationX / width) * 100);
                          setLocalProgress(Math.max(0, Math.min(100, newProgress)));
                        }}
                      >
                        <View style={[modalStyles.interactiveSliderFill, { width: `${localProgress}%` }]} />
                        <View style={modalStyles.sliderThumb} />
                      </Pressable>
                      <View style={modalStyles.sliderScale}>
                        <Text style={modalStyles.scaleLabel}>0%</Text>
                        <Text style={modalStyles.scaleLabel}>25%</Text>
                        <Text style={modalStyles.scaleLabel}>50%</Text>
                        <Text style={modalStyles.scaleLabel}>75%</Text>
                        <Text style={modalStyles.scaleLabel}>100%</Text>
                      </View>
                    </View>

                    {/* Quick Select Buttons */}
                    <View style={modalStyles.quickButtons}>
                      {[0, 25, 50, 75, 100].map((pct) => (
                        <Pressable
                          key={pct}
                          style={[modalStyles.quickBtn, localProgress === pct && modalStyles.quickBtnActive]}
                          onPress={() => setLocalProgress(pct)}
                        >
                          <Text style={[modalStyles.quickBtnText, localProgress === pct && modalStyles.quickBtnTextActive]}>
                            {pct}%
                          </Text>
                        </Pressable>
                      ))}
                    </View>

                    {/* Save Button */}
                    <Pressable
                      style={modalStyles.saveBtn}
                      onPress={async () => {
                        if (taskId) {
                          try {
                            await apiPatch(`/api/tasks/${taskId}`, { progress: localProgress });
                            await refreshTasksOnce();
                            setProgressModalTask(null);
                          } catch (e) {
                            Alert.alert("Error", "Failed to update progress");
                          }
                        }
                      }}
                    >
                      <Text style={modalStyles.saveBtnText}>Save Progress</Text>
                    </Pressable>
                  </>
                );
              })()}
            </View>
          </View>
        </View>
      </Modal>

      {/* ===== CHANGE STATUS MODAL ===== */}
      <Modal
        visible={!!statusModalTask}
        transparent
        animationType="fade"
        onRequestClose={() => setStatusModalTask(null)}
      >
        <View style={modalStyles.overlay}>
          <View style={modalStyles.centeredContainer}>
            <View style={modalStyles.header}>
              <View>
                <Text style={modalStyles.headerTitle}>Change Status</Text>
                <Text style={modalStyles.headerSubtitle}>Select task status</Text>
              </View>
              <Pressable style={modalStyles.closeBtn} onPress={() => setStatusModalTask(null)}>
                <Text style={modalStyles.closeBtnText}>✕</Text>
              </Pressable>
            </View>

            <View style={modalStyles.modalBody}>
              {[
                { key: "not_started", label: "Pending (Not started)", color: "#64748b", icon: "⏸️" },
                { key: "in_process", label: "In Progress", color: "#3b82f6", icon: "▶️" },
                { key: "complete", label: "Complete (Turn In)", color: "#22c55e", icon: "✓" },
              ].map((status) => (
                <Pressable
                  key={status.key}
                  style={[
                    modalStyles.statusOption,
                    statusModalTask?.currentStatus === status.key && modalStyles.statusOptionActive,
                    { borderLeftColor: status.color, borderLeftWidth: 4 }
                  ]}
                  onPress={async () => {
                    if (!statusModalTask) return;
                    if (status.key === "complete") {
                      setStatusModalTask(null);
                      setTimeout(() => {
                        Alert.alert(
                          "Turn in assignment?",
                          "This will send your work for review. You won't be able to edit until reviewed.",
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Turn In",
                              onPress: async () => {
                                await apiPatch(`/api/tasks/${statusModalTask.id}`, { status: "complete", progress: 100 });
                                await refreshTasksOnce();
                              }
                            }
                          ]
                        );
                      }, 300);
                    } else {
                      await updateTaskStatus(statusModalTask.id, status.key, statusModalTask.currentProgress);
                      setStatusModalTask(null);
                    }
                  }}
                >
                  <View style={[modalStyles.statusIconCircle, { backgroundColor: `${status.color}20` }]}>
                    <Text style={[modalStyles.statusIcon, { color: status.color }]}>{status.icon}</Text>
                  </View>
                  <View style={modalStyles.statusTextContainer}>
                    <Text style={modalStyles.statusLabel}>{status.label}</Text>
                    <Text style={modalStyles.statusDescription}>
                      {status.key === "not_started" && "Task hasn't been started yet"}
                      {status.key === "in_process" && "Actively working on this task"}
                      {status.key === "complete" && "Submit for admin review"}
                    </Text>
                  </View>
                  {statusModalTask?.currentStatus === status.key && (
                    <View style={[modalStyles.currentBadge, { backgroundColor: status.color }]}>
                      <Text style={modalStyles.currentBadgeText}>Current</Text>
                    </View>
                  )}
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0b0b10" },
  content: { flex: 1 },
  tabContent: { flex: 1, paddingHorizontal: 16 },

  // Header Card
  headerCard: {
    alignItems: "center",
    paddingVertical: 24,
    marginTop: 8,
  },
  avatarContainer: {
    alignItems: "center",
  },
  avatar: {
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 4,
    borderColor: "rgba(255,255,255,0.15)",
  },
  avatarPlaceholder: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 4,
    borderColor: "rgba(255,255,255,0.15)",
  },
  avatarEmoji: {
    fontSize: 50,
  },
  avatarOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  changePhotoBtn: {
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  changePhotoBtnPressed: {
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  changePhotoText: {
    color: "white",
    fontWeight: "600",
    fontSize: 14,
  },
  userName: {
    color: "white",
    fontSize: 24,
    fontWeight: "700",
    marginTop: 16,
  },
  userEmail: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
    marginTop: 4,
  },

  // Cards
  card: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 20,
    padding: 20,
    marginBottom: 12,
  },
  cardTitle: {
    color: "white",
    fontSize: 18,
    fontWeight: "700",
    marginBottom: 16,
  },
  pageTitle: {
    color: "white",
    fontSize: 28,
    fontWeight: "700",
    marginTop: 16,
    marginBottom: 20,
  },
  pageHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 16,
    marginBottom: 20,
  },
  assignedCount: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
    fontWeight: "600",
  },

  // Form Fields
  field: {
    marginBottom: 16,
  },
  label: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
    fontWeight: "500",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  input: {
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: "white",
    fontSize: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  bioInput: {
    height: 100,
    textAlignVertical: "top",
    paddingTop: 14,
  },

  // Info Rows
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  infoLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
  },
  infoValue: {
    color: "white",
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
    textAlign: "right",
    marginLeft: 16,
  },

  // Buttons
  saveBtn: {
    backgroundColor: "#3b82f6",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 8,
  },
  saveBtnPressed: {
    backgroundColor: "#2563eb",
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveBtnText: {
    color: "white",
    fontSize: 16,
    fontWeight: "600",
  },
  logoutBtn: {
    backgroundColor: "#ef4444",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
  },
  logoutBtnPressed: {
    backgroundColor: "#dc2626",
  },
  logoutBtnText: {
    color: "white",
    fontSize: 16,
    fontWeight: "600",
  },

  // Task Cards
  taskCardWrap: {
    position: "relative",
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
  },
  taskLeftBar: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 6,
  },
  taskInner: {
    padding: 16,
    paddingLeft: 18,
  },
  taskTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 10,
  },
  deptText: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    flex: 1,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: "800",
  },
  statusBadge: {
    alignSelf: "flex-start",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 10,
  },
  statusText: {
    color: "white",
    fontSize: 11,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  taskTitle: {
    color: "white",
    fontSize: 17,
    fontWeight: "600",
    marginBottom: 6,
  },
  taskDesc: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 14,
    marginBottom: 12,
  },
  dueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10,
  },
  dueIcon: {
    fontSize: 14,
    opacity: 0.7,
  },
  dueText: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 13,
    fontWeight: "600",
    flex: 1,
  },
  dueTextLate: {
    color: "#fca5a5",
    fontWeight: "800",
  },
  lateText: {
    color: "#f87171",
    fontSize: 12,
    fontWeight: "700",
  },
  subtasksBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
    marginBottom: 10,
  },
  subtasksHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  subtasksTitle: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  subtasksCount: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 11,
    fontWeight: "700",
  },
  subtaskRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 3,
  },
  subtaskMark: {
    fontSize: 14,
    opacity: 0.9,
  },
  subtaskText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 13,
    fontWeight: "600",
    flex: 1,
  },
  subtaskTextDone: {
    color: "rgba(255,255,255,0.40)",
    textDecorationLine: "line-through",
  },
  moreSubtasksText: {
    marginTop: 6,
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
    fontWeight: "600",
  },
  attachmentsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  sectionLabel: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  attachmentChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 320,
  },
  attachmentChipPress: {
    minWidth: 60,
    flexShrink: 1,
  },
  attachmentChipText: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 12,
    fontWeight: "700",
    flexShrink: 1,
  },
  attachmentRemoveBtn: {
    marginLeft: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(239,68,68,0.18)",
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.25)",
  },
  attachmentRemoveText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
    fontWeight: "900",
  },
  addWorkBtnCard: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  addWorkBtnCardDisabled: {
    opacity: 0.6,
  },
  addWorkBtnCardText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
    fontWeight: "800",
  },
  cardActionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.10)",
  },
  markDoneBtnCard: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: "#3b82f6",
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  markDoneBtnCardDone: {
    backgroundColor: "rgba(34,197,94,0.25)",
    borderWidth: 1,
    borderColor: "rgba(34,197,94,0.35)",
  },
  markDoneBtnCardText: {
    color: "white",
    fontSize: 13,
    fontWeight: "900",
  },
  subtaskAddWorkPill: {
    marginLeft: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  subtaskAddWorkPillText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
    fontWeight: "900",
  },
  progressBar: {
    height: 6,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 3,
    marginBottom: 6,
  },
  progressFill: {
    height: 6,
    borderRadius: 3,
  },
  progressText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },

  // Notification Cards
  notifCard: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  notifHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  notifDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#3b82f6",
    marginRight: 10,
  },
  notifTitle: {
    color: "white",
    fontSize: 16,
    fontWeight: "600",
  },
  notifMessage: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    marginBottom: 8,
  },
  notifTime: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
    marginBottom: 12,
  },
  dismissBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  dismissBtnPressed: {
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  dismissText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    fontWeight: "500",
  },
  cardDivider: {
    height: 1,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginVertical: 4,
  },

  // Empty State
  emptyCard: {
    alignItems: "center",
    paddingVertical: 60,
  },
  emptyEmoji: {
    fontSize: 48,
    marginBottom: 16,
  },
  emptyTitle: {
    color: "white",
    fontSize: 18,
    fontWeight: "600",
    marginBottom: 8,
  },
  emptySubtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
  },

  // Bottom Tab Bar
  tabBar: {
    flexDirection: "row",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.1)",
    paddingBottom: 20,
    paddingTop: 12,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  tabItemActive: {
    // Active styling
  },
  tabItemPressed: {
    opacity: 0.7,
  },
  tabIcon: {
    fontSize: 22,
    marginBottom: 4,
    opacity: 0.5,
  },
  tabIconActive: {
    opacity: 1,
  },
  tabLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
    fontWeight: "500",
  },
  tabLabelActive: {
    color: "white",
  },
  tabBadge: {
    position: "absolute",
    top: 0,
    right: "25%",
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#ef4444",
  },

  // Task Modal
  modalOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalContent: {
    backgroundColor: "#0f1117",
    borderRadius: 20,
    padding: 20,
    width: "100%",
    maxHeight: "80%",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: {
    color: "white",
    fontSize: 20,
    fontWeight: "700",
  },
  modalClose: {
    padding: 8,
  },
  modalFieldTitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    marginTop: 12,
    marginBottom: 4,
  },
  modalFieldValue: {
    color: "white",
    fontSize: 16,
    fontWeight: "500",
  },
  modalMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  modalMetaIcon: {
    fontSize: 14,
  },
  modalMetaText: {
    color: "rgba(255,255,255,0.60)",
    fontSize: 13,
    fontWeight: "600",
    flex: 1,
  },
  modalCloseBtn: {
    backgroundColor: "#3b82f6",
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 24,
  },
  modalCloseBtnText: {
    color: "white",
    fontSize: 16,
    fontWeight: "600",
  },
  modalSubtaskRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 4,
  },
  modalSubtaskMark: {
    fontSize: 16,
    marginTop: 1,
  },
  modalSubtaskText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 14,
    fontWeight: "600",
    flex: 1,
  },
  modalSubtaskTextDone: {
    color: "rgba(255,255,255,0.40)",
    textDecorationLine: "line-through",
  },
  subtaskToggle: {
    paddingRight: 2,
    paddingVertical: 2,
  },
  subtaskTextPress: {
    flex: 1,
    paddingVertical: 2,
  },
  modalActionsRow: {
    marginTop: 18,
  },
  modalActionBtn: {
    backgroundColor: "#3b82f6",
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
  },
  modalActionBtnText: {
    color: "white",
    fontSize: 15,
    fontWeight: "800",
  },
  workLink: {
    alignSelf: "flex-start",
    paddingVertical: 8,
  },
  workLinkDisabled: {
    opacity: 0.6,
  },
  workLinkText: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 12,
    fontWeight: "700",
  },
});

const detailStyles = StyleSheet.create({
  sectionBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 14,
    marginBottom: 12,
  },
  sectionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  sectionLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  statusValue: {
    fontSize: 12,
    fontWeight: "700",
  },
  statusDropdown: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  statusDropdownText: {
    color: "white",
    fontSize: 14,
    fontWeight: "600",
    flex: 1,
  },
  timerDisplay: {
    color: "white",
    fontSize: 18,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
    letterSpacing: 1,
  },
  timerBtns: {
    flexDirection: "row",
    gap: 10,
  },
  timerStartBtn: {
    flex: 1,
    borderRadius: 10,
    backgroundColor: "#16a34a",
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  timerStopBtn: {
    flex: 1,
    borderRadius: 10,
    backgroundColor: "#dc2626",
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  timerBtnDisabled: {
    opacity: 0.35,
  },
  timerBtnText: {
    color: "white",
    fontWeight: "700",
    fontSize: 14,
  },
  markDoneBtnDone: {
    backgroundColor: "#16a34a",
  },
});

const cs = StyleSheet.create({
  dueSoonBanner: {
    backgroundColor: "#0d1b36",
    marginHorizontal: 16,
    marginTop: 16,
    borderRadius: 14,
    padding: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(26,115,232,0.2)"
  },
  dueSoonLeft: { flex: 1 },
  dueSoonTitle: { color: "#fff", fontSize: 15, fontWeight: "700" },
  dueSoonSub: { color: "rgba(255,255,255,0.55)", fontSize: 12, marginTop: 2 },
  dueSoonLink: { color: "#1a73e8", fontSize: 18, fontWeight: "600", marginLeft: 8 },

  statsStrip: { flexDirection: "row", paddingHorizontal: 16, marginTop: 12, gap: 8 },
  statCard: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    padding: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.07)"
  },
  statValue: { fontSize: 18, fontWeight: "800" },
  statLabel: { color: "rgba(255,255,255,0.45)", fontSize: 9, marginTop: 2, textTransform: "uppercase", textAlign: "center" },

  taskCount: { color: "rgba(255,255,255,0.35)", fontSize: 11, marginHorizontal: 20, marginTop: 16, marginBottom: 8, textTransform: "uppercase" },

  classCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 12,
    borderTopWidth: 4,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "#191922",
    overflow: "hidden",
  },
  classCardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14 },
  classCardHeaderLeft: { flexDirection: "row", alignItems: "center", flex: 1, gap: 10 },
  classIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  classIconText: { color: "#fff", fontWeight: "800", fontSize: 14 },
  classHeaderMeta: { flex: 1 },
  classTitle: { color: "#fff", fontSize: 15, fontWeight: "700" },
  classSub: { color: "rgba(255,255,255,0.5)", fontSize: 11, marginTop: 1 },
  statusChip: { borderRadius: 20, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
  statusChipText: { fontSize: 10, fontWeight: "700", textTransform: "uppercase" },

  classCardBody: { paddingHorizontal: 14, paddingBottom: 14 },
  dueDateRow: { flexDirection: "row", alignItems: "center", marginBottom: 8, gap: 6 },
  dueIcon: { fontSize: 13 },
  dueText: { color: "rgba(255,255,255,0.6)", fontSize: 12, flex: 1 },
  lateBadge: {
    backgroundColor: "#c5221f",
    color: "#fff",
    fontSize: 9,
    fontWeight: "800",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    textTransform: "uppercase"
  },

  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 },
  chip: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  chipText: { color: "rgba(255,255,255,0.65)", fontSize: 11 },

  expandBtn: { alignItems: "center", paddingVertical: 8 },
  expandBtnText: { color: "#1a73e8", fontSize: 12, fontWeight: "600" },

  expandedContent: {
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
    paddingTop: 12
  },
  descText: { color: "rgba(255,255,255,0.7)", fontSize: 13, lineHeight: 20, marginBottom: 12 },
  sectionBox: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 12,
    padding: 12,
    marginBottom: 12
  },
  sectionTitle: { color: "rgba(255,255,255,0.4)", fontSize: 10, fontWeight: "700", textTransform: "uppercase", marginBottom: 8 },
  checkItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.04)"
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.3)",
    alignItems: "center",
    justifyContent: "center"
  },
  checkboxDone: { backgroundColor: "#188038", borderColor: "#188038" },
  checkboxCheck: { color: "#fff", fontSize: 11, fontWeight: "800" },
  checkItemText: { color: "rgba(255,255,255,0.85)", fontSize: 14, flex: 1 },
  checkItemDone: { color: "rgba(255,255,255,0.35)", textDecorationLine: "line-through" },

  timerBox: {
    backgroundColor: "rgba(0,0,0,0.2)",
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)"
  },
  timerTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  timerLabel: { color: "rgba(255,255,255,0.4)", fontSize: 12 },
  timerTime: { color: "#fff", fontSize: 22, fontWeight: "600" },
  timerBtns: { flexDirection: "row", gap: 8 },
  timerBtn: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 8, borderRadius: 8, borderWidth: 1 },
  timerBtnStart: { backgroundColor: "rgba(24,128,56,0.1)", borderColor: "rgba(24,128,56,0.3)" },
  timerBtnStop: { backgroundColor: "rgba(217,48,37,0.1)", borderColor: "rgba(217,48,37,0.3)" },
  timerBtnText: { color: "#188038", fontSize: 13, fontWeight: "600" },

  actionBar: { flexDirection: "row", gap: 10, marginBottom: 16 },
  actionBtnSecondary: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#1a73e8",
    backgroundColor: "rgba(26,115,232,0.05)"
  },
  actionBtnSecondaryText: { color: "#1a73e8", fontSize: 13, fontWeight: "600" },
  actionBtnPrimary: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    paddingVertical: 12,
    backgroundColor: "#1a73e8"
  },
  actionBtnPrimaryText: { color: "#fff", fontSize: 13, fontWeight: "700" },
});

// ── Task Detail Styles (matching web design) ──
const tds = StyleSheet.create({
  sectionCard: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 16,
    marginBottom: 12,
  },
  sectionLabel: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  descriptionText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 14,
    lineHeight: 22,
  },

  // Progress Section
  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  progressPercent: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
  sliderContainer: {
    height: 8,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 4,
    overflow: "hidden",
    position: "relative",
  },
  sliderTrack: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "#3b82f6",
    borderRadius: 4,
  },
  sliderBg: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  sliderLabels: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
  sliderLabel: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 10,
  },
  tapToEdit: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 11,
    textAlign: "center",
    marginTop: 8,
    fontStyle: "italic",
  },

  // Cards Row (Assigned To + Due Date)
  cardsRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 12,
  },
  infoCard: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 12,
  },
  infoCardLabel: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  assigneeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  assigneeAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#3b82f6",
    alignItems: "center",
    justifyContent: "center",
  },
  assigneeAvatarText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  assigneeInfo: {
    flex: 1,
  },
  assigneeName: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "600",
  },
  assigneeEmail: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  dueDateRowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dueDateIcon: {
    fontSize: 16,
  },
  dueDateText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 12,
    flex: 1,
  },
  lateText: {
    color: "#ef4444",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 4,
  },

  // Status Dropdown
  statusDropdown: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  statusDropdownDisabled: {
    opacity: 0.6,
  },
  statusDropdownText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
  },
  dropdownArrow: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },

  // Timer Section
  timerSection: {
    backgroundColor: "rgba(255,255,255,0.02)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 16,
    marginBottom: 12,
  },
  timerHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  timerDisplay: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  timerStatusContainer: {
    marginBottom: 16,
  },
  timerStatusBadgeRunning: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(59,130,246,0.15)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    alignSelf: "flex-start",
  },
  timerStatusBadgeStopped: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(245,158,11,0.15)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    alignSelf: "flex-start",
  },
  timerStatusBadgePending: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    alignSelf: "flex-start",
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#3b82f6",
  },
  stoppedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#f59e0b",
  },
  pendingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "rgba(255,255,255,0.3)",
  },
  timerStatusTextRunning: {
    color: "#3b82f6",
    fontSize: 11,
    fontWeight: "700",
  },
  timerStatusTextStopped: {
    color: "#f59e0b",
    fontSize: 11,
    fontWeight: "700",
  },
  timerStatusTextPending: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
    fontWeight: "700",
  },
  timerControls: {
    flexDirection: "row",
    gap: 10,
  },
  startTimerBtn: {
    flex: 1,
    backgroundColor: "#22c55e",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#22c55e",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  startTimerBtnText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  stopTimerBtn: {
    flex: 1,
    backgroundColor: "#ef4444",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#ef4444",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  stopTimerBtnText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  resumeTimerBtn: {
    flex: 1,
    backgroundColor: "#3b82f6",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#3b82f6",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  resumeTimerBtnText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  reportsBtn: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  reportsBtnText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    fontWeight: "600",
  },

  // Subtasks
  subtaskHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  subtaskCount: {
    color: "#3b82f6",
    fontSize: 12,
    fontWeight: "600",
  },
  subtaskItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.05)",
  },
  subtaskCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.3)",
    alignItems: "center",
    justifyContent: "center",
  },
  subtaskCheckboxDone: {
    backgroundColor: "#22c55e",
    borderColor: "#22c55e",
  },
  subtaskCheck: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  subtaskText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 14,
    flex: 1,
  },
  subtaskTextDone: {
    color: "rgba(255,255,255,0.4)",
    textDecorationLine: "line-through",
  },

  // Attachments
  attachmentsSubtext: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 11,
    marginBottom: 12,
    lineHeight: 16,
  },
  attachmentsList: {
    marginBottom: 8,
  },
  attachmentItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
  },
  attachmentItemLoading: {
    opacity: 0.7,
  },
  attachmentIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(59,130,246,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  attachmentIconText: {
    fontSize: 18,
  },
  attachmentInfo: {
    flex: 1,
  },
  attachmentName: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 13,
    fontWeight: "500",
  },
  attachmentType: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 9,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: 2,
  },
  attachmentDelete: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "rgba(239,68,68,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  attachmentDeleteText: {
    color: "#ef4444",
    fontSize: 14,
    fontWeight: "700",
  },
  uploadArea: {
    borderWidth: 2,
    borderStyle: "dashed",
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 16,
    padding: 24,
    alignItems: "center",
    marginTop: 8,
  },
  uploadIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(59,130,246,0.1)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  uploadIcon: {
    color: "#3b82f6",
    fontSize: 24,
    fontWeight: "300",
  },
  uploadText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 4,
  },
  uploadSubtext: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
  },

  // Task Complete Notice
  taskCompleteNotice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "rgba(34,197,94,0.1)",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "rgba(34,197,94,0.2)",
    marginTop: 8,
  },
  completeIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(34,197,94,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  completeIcon: {
    color: "#22c55e",
    fontSize: 24,
    fontWeight: "700",
  },
  completeTitle: {
    color: "#22c55e",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 2,
  },
  completeSubtext: {
    color: "rgba(34,197,94,0.6)",
    fontSize: 11,
  },

  // Mark Done Button
  markDoneBtn: {
    backgroundColor: "#22c55e",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
    shadowColor: "#22c55e",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  markDoneBtnComplete: {
    backgroundColor: "rgba(245,158,11,0.15)",
    shadowColor: "#f59e0b",
  },
  markDoneBtnText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 0.5,
  },

  // Review Notice
  reviewNotice: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    padding: 16,
    alignItems: "center",
  },
  reviewNoticeText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    textAlign: "center",
  },
});

// ── Layout styles: top header + sidebar drawer ──
const ls = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0,
    height: 64 + (Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0),
    paddingHorizontal: 12,
    backgroundColor: "#121220",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.07)",
    zIndex: 60,
  },
  menuBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  menuIcon: { fontSize: 22, color: "rgba(255,255,255,0.8)" },
  headerBrand: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 8,
    gap: 8,
  },
  topLogo: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: "transparent",
  },
  topTitle: {
    flex: 1,
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 16,
    letterSpacing: 0.1,
  },
  topRight: { flexDirection: "row", alignItems: "center", gap: 8, position: "relative" },
  bellBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: "rgba(255,255,255,0.06)", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" },
  bellIcon: { fontSize: 16 },
  bellBadge: { position: "absolute", top: 6, right: 6, width: 8, height: 8, borderRadius: 4, backgroundColor: "#ef4444" },
  avatarBtn: { width: 36, height: 36, borderRadius: 18, overflow: "hidden", backgroundColor: "#2563eb", alignItems: "center", justifyContent: "center" },
  avatarImg: { width: 36, height: 36, borderRadius: 18 },
  avatarCircle: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#2563eb", alignItems: "center", justifyContent: "center" },
  avatarInitial: { color: "#fff", fontWeight: "700", fontSize: 15 },
  userMenu: {
    position: "absolute",
    top: 44,
    right: 0,
    width: 185,
    backgroundColor: "#14141c",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    shadowColor: "#000",
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 30,
    zIndex: 300,
    paddingVertical: 4,
  },
  userMenuItem: { paddingHorizontal: 16, paddingVertical: 12 },
  userMenuText: { color: "rgba(255,255,255,0.8)", fontSize: 13, fontWeight: "500" },
  userMenuDivider: { height: 1, backgroundColor: "rgba(255,255,255,0.08)", marginVertical: 4 },
  drawerOverlay: {
    position: "absolute",
    top: 56 + (Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0),
    left: 0, right: 0, bottom: 0,
    backgroundColor: "rgba(0,0,0,0.5)",
    zIndex: 40,
  },
  drawer: {
    position: "absolute",
    top: 56 + (Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0),
    left: 0, bottom: 0,
    width: 265,
    backgroundColor: "#14141c",
    borderRightWidth: 1,
    borderRightColor: "rgba(255,255,255,0.07)",
    zIndex: 50,
    paddingTop: 8,
  },
  drawerUserBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 16,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.07)",
  },
  drawerAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#2563eb",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  drawerUserName: { color: "#fff", fontSize: 14, fontWeight: "700" },
  drawerUserEmail: { color: "rgba(255,255,255,0.5)", fontSize: 11, marginTop: 1 },
  drawerSection: {
    color: "rgba(255,255,255,0.35)",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.5,
    textTransform: "uppercase",
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
  },
  drawerItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 11,
    marginHorizontal: 8,
    borderRadius: 10,
  },
  drawerItemActive: {
    backgroundColor: "rgba(59,130,246,0.15)",
    borderLeftWidth: 2,
    borderLeftColor: "#3b82f6",
  },
  drawerItemIcon: { fontSize: 16, width: 22, textAlign: "center" },
  drawerItemText: { color: "rgba(255,255,255,0.75)", fontSize: 13, fontWeight: "500", flex: 1 },
  drawerItemTextActive: { color: "#60a5fa", fontWeight: "700" },
  drawerBadge: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#ef4444" },
  drawerDivider: { height: 1, backgroundColor: "rgba(255,255,255,0.07)", marginHorizontal: 16, marginVertical: 8 },
});

// ── Dashboard styles ──
const ds = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingTop: 20,
    paddingBottom: 16,
  },
  headerTitle: { color: "#fff", fontSize: 24, fontWeight: "700" },
  headerSub: { color: "rgba(255,255,255,0.5)", fontSize: 13, marginTop: 2 },
  viewBtn: {
    backgroundColor: "rgba(255,255,255,0.07)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    marginTop: 4,
  },
  viewBtnText: { color: "rgba(255,255,255,0.75)", fontSize: 12, fontWeight: "600" },
  statsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
  statCard: {
    width: "47%",
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  statLabel: { fontSize: 10, fontWeight: "800", letterSpacing: 1, textTransform: "uppercase" },
  statValue: { color: "#fff", fontSize: 32, fontWeight: "300", marginTop: 8 },
  card: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 16,
    marginBottom: 14,
  },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  cardTitle: { color: "#fff", fontSize: 15, fontWeight: "600" },
  cardBadge: { color: "rgba(255,255,255,0.4)", fontSize: 12 },
  dueItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
    gap: 12,
  },
  dueItemTitle: { color: "#fff", fontSize: 14, fontWeight: "600" },
  dueItemDate: { color: "rgba(255,255,255,0.4)", fontSize: 12, marginTop: 2 },
  dueItemPct: { color: "rgba(255,255,255,0.55)", fontSize: 13, fontWeight: "600", flexShrink: 0 },
  emptyBox: { paddingVertical: 24, alignItems: "center" },
  emptyText: { color: "rgba(255,255,255,0.3)", fontSize: 14, fontStyle: "italic" },
  priRow: { marginBottom: 12 },
  priLabelRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 6 },
  priLabel: { color: "rgba(255,255,255,0.8)", fontSize: 13 },
  priCount: { color: "rgba(255,255,255,0.5)", fontSize: 13 },
  priTrack: { height: 6, backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 3, overflow: "hidden" },
  priFill: { height: 6, borderRadius: 3 },
});

// ── Calendar styles ──
const cal = StyleSheet.create({
  header: { paddingTop: 20, paddingBottom: 16 },
  title: { color: "#fff", fontSize: 22, fontWeight: "700" },
  sub: { color: "rgba(255,255,255,0.5)", fontSize: 13, marginTop: 2 },
  filterRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.07)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  filterChipActive: { borderColor: "transparent" },
  filterChipText: { color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "600" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  dayCard: {
    width: "47%",
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    minHeight: 120,
  },
  dayCardToday: {
    backgroundColor: "rgba(59,130,246,0.12)",
    borderColor: "rgba(59,130,246,0.35)",
  },
  dayTop: { marginBottom: 10 },
  dayName: { color: "rgba(255,255,255,0.4)", fontSize: 9, fontWeight: "700", letterSpacing: 1.5, textTransform: "uppercase" },
  dayNum: { color: "rgba(255,255,255,0.85)", fontSize: 16, fontWeight: "500", marginTop: 2 },
  currentBadge: { backgroundColor: "#3b82f6", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, alignSelf: "flex-start", marginTop: 4 },
  currentBadgeText: { color: "#fff", fontSize: 8, fontWeight: "800", letterSpacing: 1 },
  calItem: { backgroundColor: "rgba(59,130,246,0.2)", borderRadius: 6, padding: 6, marginBottom: 4 },
  calItemText: { color: "#60a5fa", fontSize: 11, fontWeight: "600" },
  clearBox: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 16 },
  clearIcon: { color: "rgba(255,255,255,0.15)", fontSize: 24, fontWeight: "300" },
  clearText: { color: "rgba(255,255,255,0.2)", fontSize: 9, fontWeight: "700", letterSpacing: 2, marginTop: 4 },
});

// ── Profile Tab Styles (ps) ──
const ps = StyleSheet.create({
  profileCard: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 24,
    marginBottom: 20,
  },
  avatarSection: {
    alignItems: "center",
    marginBottom: 24,
  },
  avatarLarge: {
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 3,
    borderColor: "rgba(255,255,255,0.15)",
  },
  avatarPlaceholderLarge: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: "#2563eb",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarTextLarge: {
    color: "#fff",
    fontSize: 32,
    fontWeight: "700",
  },
  avatarEditBadge: {
    position: "absolute",
    bottom: 0,
    right: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#14141c",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  profileName: {
    color: "#fff",
    fontSize: 22,
    fontWeight: "700",
    marginTop: 16,
  },
  profileEmail: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
    marginTop: 4,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginVertical: 24,
  },
  inputGroup: {
    marginBottom: 20,
  },
  inputLabel: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.5,
    textTransform: "uppercase",
    marginBottom: 8,
    paddingLeft: 4,
  },
  textInput: {
    backgroundColor: "rgba(0,0,0,0.2)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    color: "#fff",
    paddingHorizontal: 20,
    paddingVertical: 14,
    fontSize: 14,
  },
  roleBadge: {
    backgroundColor: "rgba(255,255,255,0.02)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 20,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  roleText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 1,
  },
  roleIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#60a5fa",
    shadowColor: "#3b82f6",
    shadowRadius: 4,
    elevation: 4,
  },
  saveBtn: {
    backgroundColor: "#2563eb",
    borderRadius: 24,
    paddingVertical: 18,
    alignItems: "center",
    marginTop: 12,
    shadowColor: "#2563eb",
    shadowOpacity: 0.4,
    shadowRadius: 15,
    elevation: 10,
  },
  saveBtnText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 2,
  },
});

// ── Settings Tab Styles (ss) ──
const ss = StyleSheet.create({
  card: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 24,
    marginBottom: 20,
  },
  sectionTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    marginBottom: 24,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 20,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    marginBottom: 20,
  },
  itemTitle: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  itemSub: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginTop: 4,
  },
  actionBtn: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  actionBtnText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  reportBox: {
    paddingBottom: 4,
  },
  reportInput: {
    backgroundColor: "#101014",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    color: "#fff",
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 14,
    marginBottom: 12,
  },
  filePicker: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 20,
  },
  filePickerBtn: {
    backgroundColor: "rgba(59,130,246,0.15)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  filePickerText: {
    color: "#93c5fd",
    fontSize: 11,
    fontWeight: "700",
  },
  fileName: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
    flex: 1,
  },
  uploadBtn: {
    backgroundColor: "#2563eb",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  uploadBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
  },
  securityBtn: {
    backgroundColor: "#fff",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  securityBtnText: {
    color: "#000",
    fontSize: 12,
    fontWeight: "700",
  },
});

// ── Modal Styles (Centered, Professional) ──
const modalStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  centeredContainer: {
    width: "100%",
    maxWidth: 380,
    maxHeight: "85%",
    backgroundColor: "#16161f",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 20 },
    shadowOpacity: 0.5,
    shadowRadius: 40,
    elevation: 20,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#fff",
  },
  headerSubtitle: {
    fontSize: 12,
    color: "rgba(255,255,255,0.45)",
    marginTop: 2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  closeBtnText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 16,
    fontWeight: "700",
  },
  scrollView: {
    maxHeight: 400,
  },
  scrollContent: {
    padding: 16,
  },
  modalBody: {
    padding: 20,
  },

  // Loading State
  loadingContainer: {
    alignItems: "center",
    paddingVertical: 40,
  },
  loadingText: {
    color: "rgba(255,255,255,0.5)",
    marginTop: 16,
    fontSize: 14,
  },

  // Empty State
  emptyContainer: {
    alignItems: "center",
    paddingVertical: 30,
  },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "rgba(59,130,246,0.15)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  emptyIcon: {
    fontSize: 36,
  },
  emptyTitle: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 6,
  },
  emptySubtitle: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 13,
    textAlign: "center",
    paddingHorizontal: 20,
  },

  // Reports List
  reportsList: {
    gap: 12,
  },
  reportCard: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  reportHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  reportUser: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  reportAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(59,130,246,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  reportAvatarIcon: {
    fontSize: 20,
  },
  reportTime: {
    fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    fontSize: 18,
    fontWeight: "700",
    color: "#fff",
  },
  reportUserName: {
    fontSize: 12,
    color: "rgba(255,255,255,0.5)",
    marginTop: 2,
  },
  reportDate: {
    fontSize: 11,
    color: "rgba(255,255,255,0.35)",
  },
  noteBox: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    padding: 14,
    marginTop: 12,
    borderLeftWidth: 3,
    borderLeftColor: "#3b82f6",
  },
  noteLabel: {
    fontSize: 11,
    color: "rgba(255,255,255,0.4)",
    marginBottom: 6,
    fontWeight: "600",
  },
  noteText: {
    fontSize: 13,
    color: "rgba(255,255,255,0.8)",
    lineHeight: 18,
  },

  // Progress Modal
  progressDisplay: {
    alignItems: "center",
    marginBottom: 24,
  },
  progressPercentLarge: {
    fontSize: 56,
    fontWeight: "800",
    color: "#3b82f6",
    fontVariant: ["tabular-nums"],
  },
  progressLabel: {
    fontSize: 14,
    color: "rgba(255,255,255,0.5)",
    marginTop: 4,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  sliderWrapper: {
    marginBottom: 24,
  },
  interactiveSliderTrack: {
    height: 12,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 6,
    overflow: "hidden",
    position: "relative",
  },
  interactiveSliderFill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "#3b82f6",
    borderRadius: 6,
  },
  sliderThumb: {
    position: "absolute",
    right: -8,
    top: -4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#fff",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
  sliderScale: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
  },
  scaleLabel: {
    fontSize: 11,
    color: "rgba(255,255,255,0.3)",
  },
  quickButtons: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 24,
    gap: 8,
  },
  quickBtn: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  quickBtnActive: {
    backgroundColor: "#3b82f6",
    borderColor: "#3b82f6",
  },
  quickBtnText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    fontWeight: "600",
  },
  quickBtnTextActive: {
    color: "#fff",
  },
  saveBtn: {
    backgroundColor: "#22c55e",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    shadowColor: "#22c55e",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  saveBtnText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },

  // Status Modal
  statusOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
  },
  statusOptionActive: {
    backgroundColor: "rgba(255,255,255,0.08)",
    borderColor: "rgba(255,255,255,0.15)",
  },
  statusIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  statusIcon: {
    fontSize: 20,
    fontWeight: "700",
  },
  statusTextContainer: {
    flex: 1,
  },
  statusLabel: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 3,
  },
  statusDescription: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
  },
  currentBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  currentBadgeText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
  },
});

