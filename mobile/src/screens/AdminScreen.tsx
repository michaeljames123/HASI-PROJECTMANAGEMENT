import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  apiBaseUrl,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  requestMultipart,
  setToken,
  getToken,
  isApiUnauthorized,
} from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { TaskConversation } from "../components/TaskConversation";
import * as DocumentPicker from "expo-document-picker";
import * as Linking from "expo-linking";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import type {
  Department,
  TaskChecklistItem,
  TaskItem,
  TaskPriority,
  TaskStatus,
} from "../lib/types";
import {
  DarkSelectModal,
  type DarkSelectOption,
} from "../components/DarkSelectModal";
import { DarkMultiUserModal } from "../components/DarkMultiUserModal";
import { DateTimePickerModal } from "../components/DateTimePickerModal";
import { TaskDetailModal } from "../components/TaskDetailModal";
import {
  MobileAdminDrawer,
  type AdminTab,
} from "../components/MobileAdminDrawer";
import { AdminSettingsPanel } from "../components/AdminSettingsPanel";
import { AdminProfile } from "../components/AdminProfile";
import { BulletinBoardScreen } from "./BulletinBoardScreen";
import { ConfessionChatScreen } from "./ConfessionChatScreen";
import { CommunityPollsScreen } from "./CommunityPollsScreen";

type SimpleUser = {
  id: string;
  email: string;
  role?: string;
  department?: Department;
  status?: string;
  name?: string | null;
  age?: number | null;
  bio?: string | null;
  avatarUrl?: string | null;
  lastSeenAt?: number | null;
  isOnline?: boolean;
};

type Meeting = {
  id: string;
  title: string;
  startsAt: number; // ms
  durationMin: number;
  location: string;
  project: string;
  projectId: string;
  attendees: string[]; // user ids
  agenda: string;
  reminderMin?: number;
  done?: boolean;
  likedBy?: number[];
  isLiked?: boolean;
  likeCount?: number;
};

type AnnouncementType = "ANNOUNCEMENT" | "EVENT" | "DEADLINE" | "HOLIDAY" | "URGENT";

type Announcement = {
  id: string;
  title: string;
  body: string;
  type: AnnouncementType;
  is_pinned: boolean;
  is_published: boolean;
  cover_image?: string | null;
  event_start?: number | null;
  event_end?: number | null;
  author_id: number;
  author_name: string;
  created_at: number;
  updated_at: number;
};

type CompanyDepartment =
  | "mobile_development"
  | "web_development"
  | "pos"
  | "hardware"
  | "erp_system"
  | "hyper_access"
  | "aln_navarro"
  | "other";

type TaskAttachmentView = {
  id: string;
  name: string;
  url: string;
  size?: number;
  contentType?: string;
  createdAt?: number;
  uploadedBy?: number;
};

type QueuedAssignment = {
  id: string;
  createdAt: number;
  payload: {
    title: string;
    description: string;
    assigned_to: number;
    priority: TaskPriority;
    progress: number;
    start_date: number | null;
    due_date: number | null;
    department: CompanyDepartment;
    project_id?: number;
    shared_with?: number[];
    checklist: Array<{ text: string; done: boolean }>;
  };
};

const ASSIGN_QUEUE_KEY = "hyperaccess_admin_assign_queue_v1";
const LAST_ASSIGN_KEY = "hyperaccess_last_assign_template_v1";

function isLikelyOfflineError(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  if (
    e instanceof Error &&
    /network request failed|failed to fetch|network/i.test(e.message)
  )
    return true;
  return false;
}

function progressColor(pct: number): string {
  if (pct >= 80) return "#22c55e";
  if (pct >= 40) return "#f59e0b";
  return "#ef4444";
}

function barColor(kind: "status" | "priority", key: string): string {
  if (kind === "status") {
    if (key === "complete") return "#22c55e";
    if (key === "failed") return "#ef4444";
    return "#38bdf8";
  }
  if (key === "easy") return "#22c55e";
  if (key === "medium") return "#38bdf8";
  if (key === "high") return "#f59e0b";
  if (key === "very_high") return "#f97316";
  return "#ef4444";
}

function toDateInputValue(ms: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function parseDateInputValue(s: string): number | null {
  const v = s.trim();
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

function getAvatarColor(index: number): string {
  const colors = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316"];
  return colors[index % colors.length];
}

async function downloadProjectFile(projectId: string, fileName?: string): Promise<void> {
  try {
    const token = await getToken();
    if (!token) throw new Error("Not authenticated");

    const remoteUrl = `${apiBaseUrl()}/api/projects/${projectId}/file?download=1`;
    const safeName = (fileName || `project_${projectId}_file`).replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
    const localUri = `${FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? ""}${Date.now()}_${safeName}`;

    if (!localUri) throw new Error("No local storage available");

    const result = await FileSystem.downloadAsync(remoteUrl, localUri, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!result?.uri) throw new Error("Download failed");
    if (result.status && result.status >= 400) throw new Error(`Download failed (${result.status})`);

    const canShare = await Sharing.isAvailableAsync();

    if (!canShare) {
      Alert.alert("Downloaded", `File saved to: ${result.uri}`);
      return;
    }

    // Detect mime type from file extension
    const ext = safeName.split(".").pop()?.toLowerCase();
    const mimeTypeMap: Record<string, string> = {
      pdf: "application/pdf",
      doc: "application/msword",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xls: "application/vnd.ms-excel",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ppt: "application/vnd.ms-powerpoint",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      txt: "text/plain",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      mp4: "video/mp4",
      mp3: "audio/mpeg",
    };

    const mimeType = mimeTypeMap[ext || ""] || result.headers?.["content-type"] || "application/octet-stream";

    // Share with UTI for iOS to support more apps like WPS Office
    await Sharing.shareAsync(result.uri, {
      mimeType,
      dialogTitle: fileName || "Open with...",
      UTI: mimeType,
    });
  } catch (e: unknown) {
    Alert.alert("Error", e instanceof Error ? e.message : "Failed to download file");
  }
}

async function downloadTaskAttachment(url: string, fileName?: string): Promise<void> {
  try {
    const token = await getToken();
    if (!token) throw new Error("Not authenticated");

    const fullUrl = url.startsWith("http") ? url : `${apiBaseUrl()}${url}`;
    const safeName = (fileName || "download").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
    const localUri = `${FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? ""}${Date.now()}_${safeName}`;

    if (!localUri) throw new Error("No local storage available");

    const result = await FileSystem.downloadAsync(fullUrl, localUri, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!result?.uri) throw new Error("Download failed");
    if (result.status && result.status >= 400) throw new Error(`Download failed (${result.status})`);

    const canShare = await Sharing.isAvailableAsync();

    if (!canShare) {
      Alert.alert("Downloaded", `File saved to: ${result.uri}`);
      return;
    }

    // Detect mime type from file extension
    const ext = safeName.split(".").pop()?.toLowerCase();
    const mimeTypeMap: Record<string, string> = {
      pdf: "application/pdf",
      doc: "application/msword",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xls: "application/vnd.ms-excel",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ppt: "application/vnd.ms-powerpoint",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      txt: "text/plain",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      mp4: "video/mp4",
      mp3: "audio/mpeg",
    };

    const mimeType = mimeTypeMap[ext || ""] || result.headers?.["content-type"] || "application/octet-stream";

    await Sharing.shareAsync(result.uri, {
      mimeType,
      dialogTitle: fileName || "Open with...",
      UTI: mimeType,
    });
  } catch (e: unknown) {
    Alert.alert("Error", e instanceof Error ? e.message : "Failed to download file");
  }
}

const PRIORITY_COLORS: Record<string, string> = {
  easy: "#1a73e8",
  medium: "#188038",
  high: "#e37400",
  very_high: "#c5221f",
  critical: "#a50e0e",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  not_started: "Not Started",
  in_process: "In Progress",
  blocked: "Blocked",
  complete: "Complete",
  failed: "Failed",
};

const STATUS_COLORS: Record<string, string> = {
  pending: "#EAB308", // Yellow
  not_started: "#5f6368",
  in_process: "#3B82F6", // Blue
  blocked: "#F97316", // Orange
  complete: "#22C55E", // Green
  failed: "#EF4444", // Red
};

type TimerReportRow = {
  id: number;
  elapsedSeconds: number;
  stopNote: string | null;
  createdAt: number;
  userEmail: string;
  userName: string | null;
};

function normalizeTimerReportsPayload(payload: unknown): TimerReportRow[] {
  const source = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? Array.isArray((payload as { items?: unknown }).items)
        ? (payload as { items: unknown[] }).items
        : Array.isArray((payload as { reports?: unknown }).reports)
          ? (payload as { reports: unknown[] }).reports
          : []
      : [];

  return source
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
    .map((r, idx) => {
      const rawCreatedAt = Number(r.createdAt ?? r.created_at ?? Date.now());
      const createdAt = rawCreatedAt < 1_000_000_000_000 ? rawCreatedAt * 1000 : rawCreatedAt;
      const rawId = Number(r.id);
      return {
        id: Number.isFinite(rawId) && rawId > 0 ? rawId : createdAt + idx,
        elapsedSeconds: Number(r.elapsedSeconds ?? r.elapsed_seconds ?? 0),
        stopNote: r.stopNote == null ? (r.stop_note == null ? null : String(r.stop_note)) : String(r.stopNote),
        createdAt,
        userEmail: String(r.userEmail ?? r.user_email ?? ""),
        userName: r.userName == null ? (r.user_name == null ? null : String(r.user_name)) : String(r.userName),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

function formatElapsedHoursMinutes(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

function toCompanyDepartment(value: unknown): CompanyDepartment {
  const v = String(value ?? "other");
  if (
    v === "mobile_development" ||
    v === "web_development" ||
    v === "pos" ||
    v === "hardware" ||
    v === "erp_system" ||
    v === "hyper_access" ||
    v === "aln_navarro" ||
    v === "other"
  )
    return v;
  return "other";
}

function mapTaskRow(row: Record<string, unknown>): TaskItem {
  // Helper to parse dates (handles both timestamps and ISO strings)
  const parseDate = (val: unknown): number | null => {
    if (val == null) return null;
    if (typeof val === "number") return val;
    if (typeof val === "string") {
      // Try parsing as ISO string first
      const parsed = new Date(val).getTime();
      return isNaN(parsed) ? null : parsed;
    }
    return null;
  };

  const startDate = parseDate(row.start_date);
  const dueDate = parseDate(row.due_date);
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
        attachments: Array.isArray(c.attachments)
          ? c.attachments.map((a: any) => ({
            id: String(a.id ?? ""),
            name: String(a.name ?? ""),
            url: String(a.url ?? ""),
            size: a.size == null ? 0 : Number(a.size),
            contentType: a.contentType == null ? "" : String(a.contentType),
            uploadedAt:
              a.createdAt == null ? Date.now() : Number(a.createdAt),
            uploadedBy: String(a.uploadedBy ?? ""),
          }))
          : [],
      }))
      .filter((c) => c.id)
    : [];

  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    assignedTo: String(row.assigned_to ?? row.assignedTo ?? ""),
    assignedBy: String(row.assigned_by ?? row.assignedBy ?? ""),
    status: (row.status as any) ?? "pending",
    progress,
    priority: (row.priority as any) ?? "medium",
    startDate,
    dueDate,
    createdAt: Number(row.created_at ?? Date.now()),
    updatedAt: Number(row.updated_at ?? Date.now()),
    type: (row.type as any) ?? "project",
    department: (row.department as any) ?? "other",
    tags: Array.isArray(row.tags) ? (row.tags as unknown[]).map(String) : [],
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

// Task Detail Modal Styles
const taskDetailModalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.8)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxHeight: "90%",
    backgroundColor: "#1a1a24",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.1)",
  },
  headerLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginBottom: 4,
  },
  headerTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 16,
    fontWeight: "600",
  },
  body: {
    padding: 20,
  },
  projectText: {
    color: "#60a5fa",
    fontSize: 14,
    marginBottom: 16,
  },
  cardsRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 20,
  },
  infoCard: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  cardLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  cardValue: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  fileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    marginBottom: 8,
  },
  fileName: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "500",
    marginBottom: 4,
  },
  fileAction: {
    color: "#60a5fa",
    fontSize: 12,
  },
  emptyText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
    textAlign: "center",
    paddingVertical: 20,
  },
  // Assignee section styles
  assigneeSection: {
    marginBottom: 20,
  },
  assigneeLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  assigneeCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  assigneeAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#3b82f6",
    alignItems: "center",
    justifyContent: "center",
  },
  assigneeAvatarText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
  assigneeInfo: {
    flex: 1,
  },
  assigneeName: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 4,
  },
  assigneeEmail: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  // File download styles
  fileCardLoading: {
    opacity: 0.7,
  },
  fileInfo: {
    flex: 1,
  },
  fileActionLoading: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
  },
  fileIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: "rgba(59,130,246,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  fileIconText: {
    fontSize: 20,
  },
});

// Timer Reports Modal Styles
const timerReportsModalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.8)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxHeight: "80%",
    backgroundColor: "#1a1a24",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.1)",
  },
  headerLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginBottom: 4,
  },
  headerTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 16,
    fontWeight: "600",
  },
  body: {
    padding: 16,
    minHeight: 220,
  },
  stateWrap: {
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  loadingText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  emptyText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
  },
  list: {
    width: "100%",
  },
  listContent: {
    gap: 12,
    paddingBottom: 8,
  },
  reportCard: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  reportTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  reportDate: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
  },
  reportDuration: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 13,
    fontWeight: "700",
  },
  reportUser: {
    marginTop: 8,
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  reportNote: {
    marginTop: 8,
    color: "rgba(255,255,255,0.75)",
    fontSize: 14,
  },
});

export function AdminScreen() {
  const { refreshSession } = useAuth();
  const { width: screenWidth } = useWindowDimensions();
  const isWideMeetings = screenWidth >= 980;

  const [me, setMe] = useState<{
    id: number;
    email: string;
    role: "admin" | "manager" | "user";
    department: string;
    avatarUrl?: string | null;
    avatar_url?: string | null;
  } | null>(null);
  const [users, setUsers] = useState<SimpleUser[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [taskDetailOpen, setTaskDetailOpen] = useState(false);
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<string | null>(null);
  const [timerReportsOpen, setTimerReportsOpen] = useState(false);
  const [timerReportsLoading, setTimerReportsLoading] = useState(false);
  const [timerReportsData, setTimerReportsData] = useState<TimerReportRow[]>([]);
  // Admin Meetings states (must be declared before meeting memos/functions).
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [meetingsModalOpen, setMeetingsModalOpen] = useState(false);
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingStartsAt, setMeetingStartsAt] = useState<string>("");
  const [meetingDuration, setMeetingDuration] = useState<number>(30);
  const [meetingProjectId, setMeetingProjectId] = useState<string>("");
  const [meetingLocation, setMeetingLocation] = useState<string>("Online");
  const [meetingAttendees, setMeetingAttendees] = useState<string[]>([]);
  const [meetingAgenda, setMeetingAgenda] = useState<string>("");
  const [meetingToast, setMeetingToast] = useState<string | null>(null);
  const [meetingDeleteTarget, setMeetingDeleteTarget] = useState<Meeting | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [tasksPriorityFilter, setTasksPriorityFilter] = useState<
    "all" | TaskPriority
  >("all");

  // Notifications & User Menu state
  const [notifs, setNotifs] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [tasksPriorityFilterOpen, setTasksPriorityFilterOpen] = useState(false);
  // Track which tasks are expanded (to show full details)
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set());

  const toggleTaskExpansion = (taskId: string) => {
    setExpandedTasks((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const getFullAvatarUrl = (url: string | null | undefined) => {
    if (!url) return null;
    const u = String(url);
    return u.startsWith("http") ? u : `${apiBaseUrl()}${u}`;
  };

  const openTimerReports = async (task: TaskItem) => {
    setSelectedTask(task);
    setTimerReportsOpen(true);
    setTimerReportsLoading(true);
    setTimerReportsData([]);
    try {
      const payload = await apiGet<unknown>(`/api/tasks/${task.id}/reports`);
      setTimerReportsData(normalizeTimerReportsPayload(payload));
    } catch {
      setTimerReportsData([]);
    } finally {
      setTimerReportsLoading(false);
    }
  };

  // Meetings helper functions
  const nowMs = () => Date.now();

  const fetchMeetings = useCallback(async () => {
    const token = await getToken();
    if (!token) {
      setMeetings([]);
      return;
    }
    try {
      const res = await apiGet<any>("/api/meetings");
      const source = Array.isArray(res)
        ? res
        : Array.isArray(res?.items)
          ? res.items
          : Array.isArray(res?.meetings)
            ? res.meetings
          : Array.isArray(res?.data)
            ? res.data
            : res && typeof res === "object"
              ? Object.values(res).find((v) => Array.isArray(v)) ?? []
            : [];
      const items = (Array.isArray(source) ? source : [])
        .filter((m: any) => m && typeof m === "object")
        .map((m: any) => ({
        id: m.id,
        title: m.title,
        startsAt: (() => {
          const raw = Number(m.startsAt ?? m.starts_at ?? Date.now());
          return raw < 1_000_000_000_000 ? raw * 1000 : raw;
        })(),
        durationMin: Number(m.durationMin) || 30,
        location: m.location,
        project: m.project,
        projectId: m.projectId || "",
        attendees: Array.isArray(m.attendees)
          ? m.attendees.map(String)
          : m.attendees
            ? String(m.attendees).split(",").map((x: string) => x.trim()).filter(Boolean)
            : [],
        agenda: m.agenda,
        reminderMin: Number(m.reminderMin) || 15,
        done: m.done === true || m.done === 1 || m.done === "1",
        likedBy: Array.isArray(m.likedBy) ? m.likedBy : [],
        isLiked: Boolean(m.isLiked),
        likeCount: Number(m.likeCount) || 0,
      })) as Meeting[];
      setMeetings(items);
    } catch (e) {
      if (isApiUnauthorized(e)) {
        setMeetings([]);
        refreshSession();
        return;
      }
      setMeetings([]);
    }
  }, [refreshSession]);

  const createMeeting = async () => {
    const safeTitle = meetingTitle.trim();
    if (!safeTitle) {
      setMeetingToast("Meeting title is required");
      setTimeout(() => setMeetingToast(null), 2500);
      return;
    }

    const safeStartsAt = meetingStartsAt ? meetingStartsAt.replace(" ", "T") : "";
    const startMs = safeStartsAt ? new Date(safeStartsAt).getTime() : nowMs();
    if (isNaN(startMs)) {
      setMeetingToast("Invalid date/time");
      setTimeout(() => setMeetingToast(null), 2500);
      return;
    }

    const selectedProjectName = projects.find(p => String(p.id) === meetingProjectId)?.name || "General";
    const attendeeNames = meetingAttendees.map(id => {
      const u = users.find((user: SimpleUser) => String(user.id) === id);
      return u ? (u.name || u.email) : id;
    }).join(", ");

    const payload = {
      title: safeTitle,
      startsAt: startMs,
      durationMin: Math.max(10, meetingDuration),
      location: meetingLocation.trim() || "Online",
      project: selectedProjectName,
      projectId: meetingProjectId || undefined,
      attendees: attendeeNames,
      agenda: meetingAgenda.trim(),
      reminderMin: 15,
    };

    try {
      const created = await apiPost<{ id?: string }>("/api/meetings", payload);
      const optimistic: Meeting = {
        id: String(created?.id || `${Date.now()}`),
        title: payload.title,
        startsAt: payload.startsAt,
        durationMin: payload.durationMin,
        location: payload.location,
        project: payload.project,
        projectId: payload.projectId || "",
        attendees: payload.attendees
          ? String(payload.attendees).split(",").map((x) => x.trim()).filter(Boolean)
          : [],
        agenda: payload.agenda,
        reminderMin: payload.reminderMin,
        done: false,
        likedBy: [],
        isLiked: false,
        likeCount: 0,
      };
      setMeetings((prev) => [optimistic, ...(Array.isArray(prev) ? prev : [])]);
      // Keep mobile and web synchronized with backend truth.
      await fetchMeetings();
      setMeetingsModalOpen(false);
      setMeetingTitle("");
      setMeetingStartsAt("");
      setMeetingDuration(30);
      setMeetingProjectId("");
      setMeetingLocation("Online");
      setMeetingAttendees([]);
      setMeetingAgenda("");
      setMeetingToast("Meeting added");
      setTimeout(() => setMeetingToast(null), 2500);
    } catch (e) {
      setMeetingToast("Failed to save meeting");
      setTimeout(() => setMeetingToast(null), 2500);
    }
  };

  const toggleMeetingDone = async (id: string) => {
    const current = meetings.find(m => m.id === id);
    if (!current) return;
    try {
      await apiPatch("/api/meetings", { id, done: !current.done });
      await fetchMeetings();
    } catch (e) {
      console.error("Failed to update meeting:", e);
    }
  };

  const toggleMeetingLike = async (id: string) => {
    const current = meetings.find((m) => m.id === id);
    if (!current) return;
    const action = current.isLiked ? "unlike" : "like";
    try {
      const res = await apiPost<{ isLiked: boolean; likeCount: number; likedBy: number[] }>(
        `/api/meetings/${id}`,
        { action }
      );
      setMeetings((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                isLiked: Boolean(res?.isLiked),
                likeCount: Number(res?.likeCount) || 0,
                likedBy: Array.isArray(res?.likedBy) ? res.likedBy : [],
              }
            : m
        )
      );
    } catch (e) {
      console.error("Failed to toggle meeting like:", e);
    }
  };

  const removeMeeting = (id: string) => {
    const target = meetings.find((m) => m.id === id) ?? null;
    setMeetingDeleteTarget(target);
  };

  const confirmDeleteMeeting = async () => {
    if (!meetingDeleteTarget) return;
    try {
      await apiDelete(`/api/meetings?id=${encodeURIComponent(meetingDeleteTarget.id)}`);
      await fetchMeetings();
      setMeetingDeleteTarget(null);
      setMeetingToast("Meeting deleted");
      setTimeout(() => setMeetingToast(null), 2000);
    } catch (e) {
      console.error("Failed to delete meeting:", e);
      setMeetingToast("Failed to delete meeting");
      setTimeout(() => setMeetingToast(null), 2500);
    }
  };

  const formatMeetingDate = (ms: number) => {
    const d = new Date(ms);
    return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  const formatMeetingShortDate = (ms: number) => {
    const d = new Date(ms);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }).toUpperCase();
  };

  const formatMeetingTime = (ms: number) => {
    const d = new Date(ms);
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  };

  const upcomingMeetings = useMemo(() => {
    return (Array.isArray(meetings) ? meetings : []).filter((m) => !m.done).sort((a, b) => a.startsAt - b.startsAt);
  }, [meetings]);

  const overdueMeetings = useMemo(() => {
    const n = nowMs();
    return (Array.isArray(meetings) ? meetings : [])
      .filter((m) => !m.done)
      .filter((m) => m.startsAt + (m.durationMin || 30) * 60_000 < n)
      .sort((a, b) => b.startsAt - a.startsAt);
  }, [meetings]);

  const nextMeeting = useMemo(() => {
    const n = nowMs();
    return (
      upcomingMeetings.find((m) => m.startsAt + (m.durationMin || 30) * 60_000 >= n) ??
      upcomingMeetings[0] ??
      null
    );
  }, [upcomingMeetings]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tab, setTab] = useState<AdminTab>("dashboard");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // Assign to multiple users - first is primary, rest are shared (matches web)
  const [assignSelectedUserIds, setAssignSelectedUserIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [startPickerOpen, setStartPickerOpen] = useState(false);
  const [duePickerOpen, setDuePickerOpen] = useState(false);
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [progress] = useState(0);
  const [department, setDepartment] = useState<CompanyDepartment>("other");
  const [tagsRaw, setTagsRaw] = useState("");
  const [checklistRaw, setChecklistRaw] = useState("");
  const [loading, setLoading] = useState(false);
  const [pickedFiles, setPickedFiles] = useState<
    Array<{ name: string; uri: string; mimeType?: string; size?: number }>
  >([]);
  const [uploading, setUploading] = useState(false);

  const loadAssignQueue = async (): Promise<QueuedAssignment[]> => {
    try {
      const raw = await AsyncStorage.getItem(ASSIGN_QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? (parsed as QueuedAssignment[]).slice(0, 50)
        : [];
    } catch {
      return [];
    }
  };

  const saveAssignQueue = async (next: QueuedAssignment[]) => {
    await AsyncStorage.setItem(
      ASSIGN_QUEUE_KEY,
      JSON.stringify(next.slice(0, 50)),
    );
    setQueuedCount(next.length);
  };

  const processAssignQueueOnce = async () => {
    const q = await loadAssignQueue();
    if (!q.length) {
      setQueuedCount(0);
      return;
    }
    const head = q[0];
    try {
      await apiPost<{ id: number }>("/api/tasks", head.payload);
      const remaining = q.slice(1);
      await saveAssignQueue(remaining);
    } catch {
      // keep queued
      setQueuedCount(q.length);
    }
  };

  const [assignToOpen, setAssignToOpen] = useState(false);
  const [assignProjectOpen, setAssignProjectOpen] = useState(false);
  const [assignProjectId, setAssignProjectId] = useState<string>("");
  // Project type definition
  interface ProjectMember {
    id: string;
    email: string;
    name?: string | null;
    avatarUrl?: string | null;
  }
  interface Project {
    id: string;
    name: string;
    description?: string | null;
    linkUrl?: string | null;
    hasFile?: number;
    fileName?: string | null;
    createdAt?: number;
    assignees?: ProjectMember[];
  }
  const [projects, setProjects] = useState<Project[]>([]);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [departmentOpen, setDepartmentOpen] = useState(false);

  const [editTaskId, setEditTaskId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPriority, setEditPriority] = useState<TaskPriority>("medium");
  const [editProgress, setEditProgress] = useState(0);
  const [editStart, setEditStart] = useState<Date | null>(null);
  const [editDue, setEditDue] = useState<Date | null>(null);
  const [editDepartment, setEditDepartment] =
    useState<CompanyDepartment>("other");
  const [editStartPickerOpen, setEditStartPickerOpen] = useState(false);
  const [editDuePickerOpen, setEditDuePickerOpen] = useState(false);

  const [editPriorityOpen, setEditPriorityOpen] = useState(false);
  const [editDepartmentOpen, setEditDepartmentOpen] = useState(false);
  const [editStatus, setEditStatus] = useState<TaskStatus>("pending");
  const [editAssignedTo, setEditAssignedTo] = useState<string>("");
  const [editSharedWithIds, setEditSharedWithIds] = useState<string[]>([]);
  const [editTaskModalOpen, setEditTaskModalOpen] = useState(false);
  const [editTaskSaving, setEditTaskSaving] = useState(false);
  const [editStatusOpen, setEditStatusOpen] = useState(false);
  const [editAssigneeOpen, setEditAssigneeOpen] = useState(false);
  const [editAssigneeSearch, setEditAssigneeSearch] = useState("");
  const [viewUserProfile, setViewUserProfile] = useState<SimpleUser | null>(
    null,
  );

  // Dashboard filter states
  const [dashboardDateRange, setDashboardDateRange] = useState<"7days" | "30days" | "90days" | "all">("30days");
  const [dashboardProjectFilter, setDashboardProjectFilter] = useState<string>("all");
  const [userSearchQuery, setUserSearchQuery] = useState<string>("");
  const [dateRangeModalOpen, setDateRangeModalOpen] = useState(false);
  const [projectFilterModalOpen, setProjectFilterModalOpen] = useState(false);

  // Projects page states
  const [projectSearchQuery, setProjectSearchQuery] = useState<string>("");
  const [createProjectModalOpen, setCreateProjectModalOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectDescription, setNewProjectDescription] = useState("");
  const [newProjectLink, setNewProjectLink] = useState("");
  const [newProjectFile, setNewProjectFile] = useState<
    { name: string; uri: string; mimeType?: string; size?: number } | null
  >(null);
  const [creatingProject, setCreatingProject] = useState(false);
  // Edit project modal states
  const [editProjectModalOpen, setEditProjectModalOpen] = useState(false);
  const [editProjectId, setEditProjectId] = useState<string>("");
  const [editProjectName, setEditProjectName] = useState("");
  const [editProjectLink, setEditProjectLink] = useState("");
  const [editProjectDescription, setEditProjectDescription] = useState("");
  const [editingProject, setEditingProject] = useState(false);
  const [editProjectFile, setEditProjectFile] = useState<{ name: string; uri: string; mimeType?: string; size?: number } | null>(null);
  const [editProjectRemoveFile, setEditProjectRemoveFile] = useState(false);

  // View Project People modal
  const [viewProjectPeople, setViewProjectPeople] = useState<Project | null>(null);

  // Work Overview states
  const [workOverviewFilterOpen, setWorkOverviewFilterOpen] = useState(false);
  const [workOverviewSearch, setWorkOverviewSearch] = useState("");
  const [workOverviewProjectFilter, setWorkOverviewProjectFilter] = useState<string>("all");
  const [workOverviewStatusFilter, setWorkOverviewStatusFilter] = useState<string>("all");
  const [workOverviewProjectModalOpen, setWorkOverviewProjectModalOpen] = useState(false);
  const [workOverviewStatusModalOpen, setWorkOverviewStatusModalOpen] = useState(false);
  const [baselineModalOpen, setBaselineModalOpen] = useState(false);
  const [workOverviewAdvancedFilterOpen, setWorkOverviewAdvancedFilterOpen] = useState(false);
  const [workOverviewPriorityFilter, setWorkOverviewPriorityFilter] = useState<string>("all");
  const [workOverviewAssigneeFilter, setWorkOverviewAssigneeFilter] = useState<string>("all");

  // Users Tasks states
  const [usersTasksSearch, setUsersTasksSearch] = useState("");
  const [usersTasksStatusFilter, setUsersTasksStatusFilter] = useState<string>("all");
  const [usersTasksAssigneeFilter, setUsersTasksAssigneeFilter] = useState<string>("all");
  const [usersTasksStatusModalOpen, setUsersTasksStatusModalOpen] = useState(false);
  const [usersTasksAssigneeModalOpen, setUsersTasksAssigneeModalOpen] = useState(false);

  // Accounts states
  const [accountsFilter, setAccountsFilter] = useState<string>("all"); // Status filter: all, approved, pending, rejected, deleted
  const [accountsPresenceFilter, setAccountsPresenceFilter] = useState<string>("all");
  // Legacy compatibility state to prevent stale bundle crashes during fast refresh.
  const [accountsStatusFilter, setAccountsStatusFilter] = useState<string>("all");
  const [accountsStatusModalOpen, setAccountsStatusModalOpen] = useState(false);
  const [accountsFilterModalOpen, setAccountsFilterModalOpen] = useState(false);
  const [accountsPresenceModalOpen, setAccountsPresenceModalOpen] = useState(false);
  const [allUsers, setAllUsers] = useState<SimpleUser[]>([]); // Includes pending/rejected/deleted

  // Date/time picker state
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [pickerDate, setPickerDate] = useState(new Date());
  // Custom picker modal state (project / venue)
  const [pickerModalType, setPickerModalType] = useState<null | "project" | "venue">(null);

  const getParsedDate = () => {
    const safe = meetingStartsAt ? meetingStartsAt.replace(" ", "T") : "";
    const d = safe ? new Date(safe) : new Date();
    return isNaN(d.getTime()) ? new Date() : d;
  };

  const formatDateOnly = (d: Date) => {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  };

  const formatTimeOnly = (d: Date) => {
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${min}`;
  };

  const updateMeetingDateTime = (d: Date) => {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    // Keep a single canonical format for reliable parsing across platforms.
    setMeetingStartsAt(`${yyyy}-${mm}-${dd}T${hh}:${min}`);
  };

  const applyMeetingDatePart = (selectedDate: Date) => {
    const base = getParsedDate();
    const merged = new Date(base);
    merged.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
    updateMeetingDateTime(merged);
    setPickerDate(merged);
  };

  const applyMeetingTimePart = (selectedTime: Date) => {
    const base = getParsedDate();
    const merged = new Date(base);
    merged.setHours(selectedTime.getHours(), selectedTime.getMinutes(), 0, 0);
    updateMeetingDateTime(merged);
    setPickerDate(merged);
  };

  // Fetch meetings from API when tab is active
  useEffect(() => {
    if (tab === "meetings") {
      void fetchMeetings();
    }
  }, [tab, fetchMeetings]);

  // Keep web/mobile meeting lists synchronized while on Meetings tab.
  useEffect(() => {
    if (tab !== "meetings") return;
    const intervalId = setInterval(() => {
      void fetchMeetings();
    }, 8000);
    return () => clearInterval(intervalId);
  }, [tab, fetchMeetings]);

  // Fetch bulletin announcements is handled inside BulletinBoardScreen component

  useEffect(() => {
    let cancelled = false;
    let id: ReturnType<typeof setInterval> | null = null;

    // Update presence - mark user as online
    const updatePresence = async () => {
      try {
        await apiPost("/api/auth/presence", {});
      } catch (e) {
        console.log("Presence update failed:", e);
      }
    };

    const tick = async () => {
      try {
        // Update presence on each tick
        await updatePresence();

        const [meRes, tasksRes, usersRes, projectsRes, notificationsRes] = await Promise.all([
          apiGet<{
            user: {
              id: number;
              email: string;
              role: "admin" | "manager" | "user";
              department: string;
              avatarUrl?: string | null;
              avatar_url?: string | null;
            } | null;
          }>("/api/auth/me"),
          apiGet<{ items: unknown[] }>("/api/tasks"),
          apiGet<{ items: unknown[] }>("/api/admin/users"),
          apiGet<{
            items: Array<{
              id: number;
              name: string;
              description?: string | null;
              linkUrl?: string | null;
              hasFile?: number;
              fileName?: string | null;
              createdAt?: number;
              assignees?: ProjectMember[];
            }>;
          }>("/api/projects").catch(() => ({ items: [] })),
          apiGet<{ items: any[] }>("/api/notifications").catch(() => ({ items: [] })),
        ]);
        if (cancelled) return;

        setMe(meRes.user);

        setProjects(
          (projectsRes.items ?? []).map((p) => ({
            id: String(p.id),
            name: p.name,
            description: p.description ?? null,
            linkUrl: p.linkUrl ?? null,
            hasFile: p.hasFile,
            fileName: p.fileName ?? null,
            createdAt: p.createdAt ?? Date.now(),
            assignees: p.assignees ?? [],
          })),
        );

        const nextTasks = tasksRes.items
          .filter(
            (x): x is Record<string, unknown> =>
              Boolean(x) && typeof x === "object",
          )
          .map(mapTaskRow)
          .sort((a, b) => b.createdAt - a.createdAt);
        setTasks(nextTasks);

        const nextNotifs = (notificationsRes.items || [])
          .map((n: any) => ({
            id: String(n.id),
            title: n.title || "New notification",
            message: n.message || "",
            read: Boolean(n.read),
            createdAtMs: n.created_at || Date.now(),
            taskId: n.taskId || n.task_id || null,
          }))
          .sort((a: any, b: any) => b.createdAtMs - a.createdAtMs);
        setNotifs(nextNotifs);
        setUnreadCount(nextNotifs.filter((n: any) => !n.read).length);

        const myId =
          meRes.user?.id != null ? String(meRes.user.id) : null;

        const nextUsers = usersRes.items
          .filter(
            (x): x is Record<string, unknown> =>
              Boolean(x) && typeof x === "object",
          )
          .map((u) => ({
            id: String(u.id ?? ""),
            email: String(u.email ?? ""),
            role: typeof u.role === "string" ? u.role : undefined,
            status: u.status == null ? undefined : String(u.status),
            department:
              (typeof u.department === "string"
                ? (u.department as Department)
                : undefined) ?? "other",
            name: u.name == null ? null : String(u.name),
            age: u.age == null ? null : Number(u.age),
            bio: u.bio == null ? null : String(u.bio),
            avatarUrl:
              u.avatarUrl != null
                ? String(u.avatarUrl)
                : u.avatar_url == null
                  ? null
                  : String(u.avatar_url),
            lastSeenAt: u.last_seen_at != null ? Number(u.last_seen_at) : null,
            isOnline: u.is_online === true || u.isOnline === true,
          }))
          .filter((u) => u.id);

        // All users including pending/rejected for accounts view
        const allUsersList = nextUsers.sort((a, b) => a.email.localeCompare(b.email));
        setAllUsers(allUsersList);

        // Filtered users for task assignment (only approved)
        const assignableUsers = nextUsers
          .filter((u) => u.status !== "pending" && u.status !== "rejected")
          .sort((a, b) => a.email.localeCompare(b.email));

        setUsers(assignableUsers);
      } catch {
        // ignore
      }
    };

    void tick();
    id = setInterval(tick, 2500);
    return () => {
      cancelled = true;
      if (id) clearInterval(id);
    };
  }, []);

  // Mobile presence: update when app comes to foreground
  useEffect(() => {
    const handleAppStateChange = (nextAppState: string) => {
      if (nextAppState === "active") {
        // Update presence immediately when app becomes active
        apiPost("/api/auth/presence", {}).catch(() => { });
      }
    };

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const q = await loadAssignQueue();
      if (!mounted) return;
      setQueuedCount(q.length);
      await processAssignQueueOnce();
    })();

    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void processAssignQueueOnce();
    });
    const id = setInterval(() => void processAssignQueueOnce(), 5000);
    return () => {
      mounted = false;
      sub.remove();
      clearInterval(id);
    };
  }, []);

  // Helper to get primary assignee and shared users from selected IDs (matches web splitPrimaryAndShared)
  const { primaryAssignee, sharedUsers } = useMemo(() => {
    if (assignSelectedUserIds.length === 0) {
      return { primaryAssignee: null as SimpleUser | null, sharedUsers: [] as SimpleUser[] };
    }
    const firstId = assignSelectedUserIds[0];
    const restIds = assignSelectedUserIds.slice(1);
    const primary = users.find((u) => u.id === firstId) || null;
    const shared = users.filter((u) => restIds.includes(u.id));
    return { primaryAssignee: primary, sharedUsers: shared };
  }, [assignSelectedUserIds, users]);

  const assignOptions = useMemo(
    () =>
      users.map((u) => ({
        id: u.id,
        label: (u.name?.trim() || u.email) as string,
        subtitle: u.name?.trim() ? u.email : undefined,
        avatarUrl: u.avatarUrl || undefined,
      })),
    [users],
  );

  const projectSelectOptions: DarkSelectOption[] = useMemo(
    () => [
      { label: "No project", value: "" },
      ...projects.map((p) => ({ label: p.name, value: p.id })),
    ],
    [projects],
  );

  const priorityOptions: DarkSelectOption[] = useMemo(
    () => [
      { label: "Easy", value: "easy" },
      { label: "Medium", value: "medium" },
      { label: "High", value: "high" },
      { label: "Very high", value: "very_high" },
      { label: "Critical", value: "critical" },
    ],
    [],
  );

  const tasksPriorityFilterOptions: DarkSelectOption[] = useMemo(
    () => [{ label: "All", value: "all" }, ...priorityOptions],
    [priorityOptions],
  );

  const departmentOptions: DarkSelectOption[] = useMemo(
    () => [
      { label: "No project type", value: "other" },
      { label: "Mobile Development", value: "mobile_development" },
      { label: "Web Development", value: "web_development" },
      { label: "POS", value: "pos" },
      { label: "Hardware", value: "hardware" },
      { label: "ERP System", value: "erp_system" },
    ],
    [],
  );

  const totals = useMemo(() => {
    // Filter tasks based on dashboard settings
    const filtered = tasks.filter((t) => {
      // Project filter
      if (dashboardProjectFilter !== "all" && t.projectName !== projects.find(p => p.id === dashboardProjectFilter)?.name) {
        return false;
      }

      // Date range filter
      if (dashboardDateRange !== "all") {
        const now = Date.now();
        const days = dashboardDateRange === "7days" ? 7 : dashboardDateRange === "30days" ? 30 : 90;
        const threshold = now - days * 24 * 60 * 60 * 1000;
        if (t.createdAt < threshold) return false;
      }

      return true;
    });

    const status: { in_process: number; complete: number; failed: number } = {
      in_process: 0,
      complete: 0,
      failed: 0,
    };
    const priorityCounts: Record<TaskPriority, number> = {
      easy: 0,
      medium: 0,
      high: 0,
      very_high: 0,
      critical: 0,
    };

    let sum = 0;
    for (const t of filtered) {
      if (t.status === "in_process" || t.status === "pending") status.in_process += 1;
      if (t.status === "complete") status.complete += 1;
      if (t.status === "failed") status.failed += 1;
      priorityCounts[t.priority] = (priorityCounts[t.priority] ?? 0) + 1;
      sum += t.progress;
    }

    const avgProgress = filtered.length ? Math.round(sum / filtered.length) : 0;
    return { status, priorityCounts, avgProgress, total: filtered.length };
  }, [tasks, dashboardDateRange, dashboardProjectFilter, projects]);

  const accounts = useMemo(() => allUsers, [allUsers]);

  const accountableUser = useMemo(() => {
    return (
      users.find((u) => u.role === "admin") ??
      users.find((u) => (u.role ?? "").toLowerCase().includes("admin")) ??
      null
    );
  }, [users]);

  const userLabel = (u: { email: string; name?: string | null }) => {
    const name = (u.name ?? "").trim();
    if (name) return name;
    const email = (u.email ?? "").trim();
    if (!email) return "Unknown";
    return email.split("@")[0] || email;
  };

  const userEmailByUid = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of users) m.set(u.id, u.email);
    return m;
  }, [users]);

  // Check if user is online - use API isOnline field or fall back to lastSeenAt check
  const isUserOnline = (user: SimpleUser): boolean => {
    // If API provided isOnline, use it
    if (user.isOnline !== undefined) return user.isOnline;
    // Otherwise check lastSeenAt (within 2 minutes)
    if (!user.lastSeenAt) return false;
    const ONLINE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes
    return Date.now() - user.lastSeenAt < ONLINE_THRESHOLD_MS;
  };

  const getUserStatus = (user: SimpleUser): "approved" | "pending" | "rejected" | "deleted" => {
    const raw = String(user.status ?? "approved").toLowerCase();
    if (raw === "pending" || raw === "rejected" || raw === "deleted") return raw;
    return "approved";
  };

  const filteredAccounts = useMemo(() => {
    return accounts.filter((u) => {
      if (accountsFilter !== "all" && getUserStatus(u) !== accountsFilter) return false;
      if (accountsPresenceFilter === "online" && !isUserOnline(u)) return false;
      if (accountsPresenceFilter === "offline" && isUserOnline(u)) return false;
      return true;
    });
  }, [accounts, accountsFilter, accountsPresenceFilter]);

  const userTotals = useMemo(() => {
    // 1. Get tasks in scope (matches totals calculation)
    const filteredTasks = tasks.filter((t) => {
      if (dashboardProjectFilter !== "all" && t.projectName !== projects.find(p => p.id === dashboardProjectFilter)?.name) {
        return false;
      }
      if (dashboardDateRange !== "all") {
        const now = Date.now();
        const days = dashboardDateRange === "7days" ? 7 : dashboardDateRange === "30days" ? 30 : 90;
        const threshold = now - days * 24 * 60 * 60 * 1000;
        if (t.createdAt < threshold) return false;
      }
      return true;
    });

    // 2. Aggregate counts per user
    const statsMap = new Map<string, { in_process: number; complete: number; failed: number }>();

    // Initialize stats for all relevant users
    users.forEach(u => {
      statsMap.set(u.id, { in_process: 0, complete: 0, failed: 0 });
    });

    // Count tasks for each user
    filteredTasks.forEach(t => {
      if (!t.assignedTo) return;
      const current = statsMap.get(t.assignedTo);
      if (current) {
        if (t.status === "in_process" || t.status === "pending") current.in_process += 1;
        else if (t.status === "complete") current.complete += 1;
        else if (t.status === "failed") current.failed += 1;
      }
    });

    // 3. Convert to array and filter by search
    return users
      .map(u => ({
        ...u,
        stats: statsMap.get(u.id) || { in_process: 0, complete: 0, failed: 0 }
      }))
      .filter(u => {
        if (!userSearchQuery) return true;
        const q = userSearchQuery.toLowerCase();
        return (u.name?.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
      })
      .sort((a, b) => a.email.localeCompare(b.email));
  }, [tasks, users, dashboardDateRange, dashboardProjectFilter, projects, userSearchQuery]);

  const renderProfile = () => (
    <View style={{ marginTop: 12 }}>
      <AdminProfile me={me} />
    </View>
  );

  const renderNotifications = () => (
    <ScrollView style={{ flex: 1, paddingHorizontal: 16 }} showsVerticalScrollIndicator={false}>
      <Text style={{ color: "white", fontSize: 24, fontWeight: "700", marginTop: 20, marginBottom: 20 }}>
        Notifications
      </Text>
      {notifs.length ? (
        notifs.map((n: any) => (
          <Pressable
            key={n.id}
            style={({ pressed }) => [
              {
                backgroundColor: "rgba(255,255,255,0.06)",
                borderRadius: 16,
                padding: 16,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: n.read ? "rgba(255,255,255,0.08)" : "rgba(59,130,246,0.3)",
              },
              pressed && { opacity: 0.85 },
              !n.read && { backgroundColor: "rgba(59,130,246,0.12)" },
            ]}
            onPress={async () => {
              if (!n.read) {
                try {
                  await apiPatch(`/api/notifications/${n.id}`, { read: true });
                  setNotifs((prev) => prev.map((x) => x.id === n.id ? { ...x, read: true } : x));
                  setUnreadCount(prev => Math.max(0, prev - 1));
                } catch { }
              }
              if (n.taskId) {
                // Navigate to tasks or show detail
                const task = tasks.find(t => String(t.id) === String(n.taskId));
                if (task) {
                  setSelectedTask(task);
                  setTaskDetailOpen(true);
                }
              }
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 8 }}>
              {!n.read && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: "#3b82f6", marginRight: 10 }} />}
              <Text style={{ color: "white", fontSize: 16, fontWeight: n.read ? "600" : "700" }}>{n.title}</Text>
            </View>
            <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 14, marginBottom: 8 }}>{n.message}</Text>
            <Text style={{ color: "rgba(255,255,255,0.4)", fontSize: 12, marginBottom: 12 }}>
              {new Date(n.createdAtMs).toLocaleString()}
            </Text>
            <Pressable
              style={({ pressed }) => [
                { alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: "rgba(255,255,255,0.1)" },
                pressed && { backgroundColor: "rgba(255,255,255,0.15)" }
              ]}
              onPress={async () => {
                try {
                  await apiDelete(`/api/notifications/${n.id}`);
                  setNotifs((prev) => prev.filter((x) => x.id !== n.id));
                  if (!n.read) setUnreadCount(prev => Math.max(0, prev - 1));
                } catch { }
              }}
            >
              <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 13, fontWeight: "500" }}>Dismiss</Text>
            </Pressable>
          </Pressable>
        ))
      ) : (
        <View style={{ alignItems: "center", paddingVertical: 80 }}>
          <Text style={{ fontSize: 48, marginBottom: 16 }}>🔔</Text>
          <Text style={{ color: "white", fontSize: 18, fontWeight: "600", marginBottom: 8 }}>No notifications</Text>
          <Text style={{ color: "rgba(255,255,255,0.5)", fontSize: 14 }}>You're all caught up!</Text>
        </View>
      )}
      <View style={{ height: 100 }} />
    </ScrollView>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <StatusBar barStyle="light-content" />

      {/* Premium Header */}
      <View style={ls.topBar}>
        <TouchableOpacity style={ls.menuBtn} onPress={() => setDrawerOpen(true)}>
          <Text style={ls.menuIcon}>☰</Text>
        </TouchableOpacity>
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
          <TouchableOpacity
            style={ls.bellBtn}
            onPress={() => setTab("notifications")}
          >
            <Text style={ls.bellIcon}>🔔</Text>
            {unreadCount > 0 && <View style={ls.bellBadge} />}
          </TouchableOpacity>
          <TouchableOpacity
            style={ls.avatarBtn}
            onPress={() => setUserMenuOpen(!userMenuOpen)}
          >
            {me?.avatarUrl || me?.avatar_url ? (
              <Image
                source={{ uri: getFullAvatarUrl(me?.avatarUrl || me?.avatar_url) || undefined }}
                style={ls.avatarImg}
              />
            ) : (
              <View style={ls.avatarCircle}>
                <Text style={ls.avatarInitial}>
                  {(me?.email || "A")[0].toUpperCase()}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          {userMenuOpen && (
            <View style={ls.userMenu}>
              <TouchableOpacity
                style={ls.userMenuItem}
                onPress={() => { setUserMenuOpen(false); setTab("profile"); }}
              >
                <Text style={ls.userMenuText}>Personnel Profile</Text>
              </TouchableOpacity>
              <View style={ls.userMenuDivider} />
              <TouchableOpacity
                style={ls.userMenuItem}
                onPress={async () => {
                  try { await apiPost("/api/auth/logout"); } catch { }
                  await setToken(null);
                  refreshSession();
                }}
              >
                <Text style={[ls.userMenuText, { color: "#ef4444" }]}>Terminate Session</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>

      <MobileAdminDrawer
        open={drawerOpen}
        active={tab}
        onClose={() => setDrawerOpen(false)}
        onSelect={(t) => {
          setTab(t);
          setDrawerOpen(false);
          setUserMenuOpen(false);
        }}
        unreadCount={unreadCount}
      />

      <View
        style={styles.container}
      >
        {/* Assign To - Multi-user select like web */}
        <DarkMultiUserModal
          visible={assignToOpen}
          title="Assign to"
          options={assignOptions}
          selectedIds={assignSelectedUserIds}
          onClose={() => setAssignToOpen(false)}
          onToggle={(id) => {
            setAssignSelectedUserIds((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
            );
          }}
          resolveAvatarUrl={getFullAvatarUrl}
        />

        <DarkSelectModal
          visible={assignProjectOpen}
          title="Project"
          options={projectSelectOptions}
          selectedValue={assignProjectId}
          onClose={() => setAssignProjectOpen(false)}
          onSelect={(v) => setAssignProjectId(v)}
        />

        <DarkSelectModal
          visible={priorityOpen}
          title="Priority"
          options={priorityOptions}
          selectedValue={priority}
          onClose={() => setPriorityOpen(false)}
          onSelect={(v) => setPriority(v as TaskPriority)}
        />

        <DarkSelectModal
          visible={departmentOpen}
          title="Department"
          options={departmentOptions}
          selectedValue={department}
          onClose={() => setDepartmentOpen(false)}
          onSelect={(v) => setDepartment(v as CompanyDepartment)}
        />

        <DarkSelectModal
          visible={editPriorityOpen}
          title="Edit priority"
          options={priorityOptions}
          selectedValue={editPriority}
          onClose={() => setEditPriorityOpen(false)}
          onSelect={(v) => setEditPriority(v as TaskPriority)}
        />

        <DarkSelectModal
          visible={editDepartmentOpen}
          title="Edit department"
          options={departmentOptions}
          selectedValue={editDepartment}
          onClose={() => setEditDepartmentOpen(false)}
          onSelect={(v) => setEditDepartment(v as CompanyDepartment)}
        />

        <DateTimePickerModal
          visible={startPickerOpen}
          value={startDate}
          onClose={() => setStartPickerOpen(false)}
          onSelect={(d) => setStartDate(d)}
          title="Select start date & time"
        />

        <DateTimePickerModal
          visible={duePickerOpen}
          value={dueDate}
          onClose={() => setDuePickerOpen(false)}
          onSelect={(d) => setDueDate(d)}
          title="Select due date & time"
        />

        <DateTimePickerModal
          visible={editStartPickerOpen}
          value={editStart}
          onClose={() => setEditStartPickerOpen(false)}
          onSelect={(d) => setEditStart(d)}
          title="Edit start date & time"
        />

        <DateTimePickerModal
          visible={editDuePickerOpen}
          value={editDue}
          onClose={() => setEditDuePickerOpen(false)}
          onSelect={(d) => setEditDue(d)}
          title="Edit due date & time"
        />

        {/* Full Edit Task - Status & Assignee Select Modals */}
        <DarkSelectModal
          visible={editStatusOpen}
          title="Select Status"
          options={[
            { value: "pending", label: "Pending" },
            { value: "not_started", label: "Not Started" },
            { value: "in_process", label: "In Progress" },
            { value: "blocked", label: "Blocked" },
            { value: "complete", label: "Complete" },
            { value: "failed", label: "Failed" },
          ]}
          selectedValue={editStatus}
          onClose={() => setEditStatusOpen(false)}
          onSelect={(v) => setEditStatus(v as TaskStatus)}
        />

        {editAssigneeOpen ? (
          <Modal
            visible={editAssigneeOpen}
            transparent
            animationType="fade"
            onRequestClose={() => setEditAssigneeOpen(false)}
          >
            <Pressable
              style={editAssigneeModalStyles.backdrop}
              onPress={() => setEditAssigneeOpen(false)}
            >
              <Pressable style={editAssigneeModalStyles.card} onPress={() => { }}>
                <View style={editAssigneeModalStyles.header}>
                  <Text style={editAssigneeModalStyles.title}>Assignee</Text>
                  <Pressable
                    onPress={() => setEditAssigneeOpen(false)}
                    style={({ pressed }) => [editAssigneeModalStyles.closeBtn, pressed && { opacity: 0.85 }]}
                  >
                    <Text style={editAssigneeModalStyles.closeText}>✕</Text>
                  </Pressable>
                </View>

                <View style={editAssigneeModalStyles.searchWrap}>
                  <TextInput
                    style={editAssigneeModalStyles.searchInput}
                    value={editAssigneeSearch}
                    onChangeText={setEditAssigneeSearch}
                    placeholder="Search username or email"
                    placeholderTextColor="rgba(255,255,255,0.35)"
                    autoCapitalize="none"
                  />
                </View>

                <ScrollView style={editAssigneeModalStyles.list} showsVerticalScrollIndicator={false}>
                  <Pressable
                    style={({ pressed }) => [editAssigneeModalStyles.row, pressed && { opacity: 0.9 }]}
                    onPress={() => {
                      setEditAssignedTo("");
                      setEditAssigneeOpen(false);
                    }}
                  >
                    <View style={editAssigneeModalStyles.avatarEmpty}>
                      <Text style={editAssigneeModalStyles.avatarEmptyText}>—</Text>
                    </View>
                    <View style={editAssigneeModalStyles.rowMain}>
                      <Text style={editAssigneeModalStyles.rowTitle}>No assigned yet</Text>
                    </View>
                  </Pressable>

                  {users
                    .filter((u) => {
                      const q = editAssigneeSearch.trim().toLowerCase();
                      if (!q) return true;
                      const email = (u.email ?? "").toLowerCase();
                      const name = (u.name ?? "").toLowerCase();
                      return email.includes(q) || name.includes(q);
                    })
                    .map((u) => {
                      const initials = ((u.name?.trim()?.[0] ?? u.email?.[0] ?? "?") + (u.name?.trim()?.split(" ")?.[1]?.[0] ?? "")).toUpperCase();
                      return (
                        <View key={String(u.id)} style={editAssigneeModalStyles.row}>
                          <View style={editAssigneeModalStyles.avatar}>
                            <Text style={editAssigneeModalStyles.avatarText}>{initials.slice(0, 2)}</Text>
                          </View>
                          <View style={editAssigneeModalStyles.rowMain}>
                            <Text style={editAssigneeModalStyles.rowTitle} numberOfLines={1}>
                              {u.name || u.email}
                            </Text>
                            {u.name ? (
                              <Text style={editAssigneeModalStyles.rowSub} numberOfLines={1}>
                                {u.email}
                              </Text>
                            ) : null}
                          </View>
                          <Pressable
                            style={({ pressed }) => [editAssigneeModalStyles.addBtn, pressed && { opacity: 0.9 }]}
                            onPress={() => {
                              const uid = String(u.id);
                              if (editAssignedTo === uid) {
                                setEditAssignedTo("");
                              } else if (editSharedWithIds.includes(uid)) {
                                setEditSharedWithIds(prev => prev.filter(id => id !== uid));
                              } else {
                                setEditSharedWithIds(prev => [...prev, uid]);
                              }
                            }}
                          >
                            <Text style={editAssigneeModalStyles.addText}>
                              {editAssignedTo === String(u.id) || editSharedWithIds.includes(String(u.id)) ? "Shared" : "Add"}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                </ScrollView>
              </Pressable>
            </Pressable>
          </Modal>
        ) : null}

        {/* Dashboard Filter Modals */}
        <DarkSelectModal
          visible={dateRangeModalOpen}
          title="Select Date Range"
          options={[
            { value: "7days", label: "Last 7 days" },
            { value: "30days", label: "Last 30 days" },
            { value: "90days", label: "Last 90 days" },
            { value: "all", label: "All time" },
          ]}
          selectedValue={dashboardDateRange}
          onClose={() => setDateRangeModalOpen(false)}
          onSelect={(v) => setDashboardDateRange(v as any)}
        />

        <DarkSelectModal
          visible={projectFilterModalOpen}
          title="Select Project"
          options={[
            { value: "all", label: "All projects" },
            ...projects.map((p) => ({ value: p.id, label: p.name })),
          ]}
          selectedValue={dashboardProjectFilter}
          onClose={() => setProjectFilterModalOpen(false)}
          onSelect={(v) => setDashboardProjectFilter(v)}
        />

        {/* Create Project Modal */}
        {createProjectModalOpen && (
          <Modal
            visible={createProjectModalOpen}
            transparent
            animationType="fade"
            onRequestClose={() => setCreateProjectModalOpen(false)}
          >
            <Pressable
              style={createProjectModalStyles.overlay}
              onPress={() => setCreateProjectModalOpen(false)}
            >
              <Pressable style={createProjectModalStyles.modal} onPress={() => { }}>
                <View style={createProjectModalStyles.header}>
                  <Text style={createProjectModalStyles.title}>Create New Project</Text>
                  <Pressable onPress={() => setCreateProjectModalOpen(false)}>
                    <Text style={createProjectModalStyles.closeBtn}>✕</Text>
                  </Pressable>
                </View>
                <Text style={createProjectModalStyles.label}>Project Name</Text>
                <TextInput
                  style={createProjectModalStyles.input}
                  placeholder="Enter project name"
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={newProjectName}
                  onChangeText={setNewProjectName}
                />
                <Text style={createProjectModalStyles.label}>Description</Text>
                <TextInput
                  style={[createProjectModalStyles.input, { height: 80, textAlignVertical: "top" }]}
                  placeholder="What is this project about?"
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={newProjectDescription}
                  onChangeText={setNewProjectDescription}
                  multiline
                />
                <Text style={createProjectModalStyles.label}>Project Link (optional)</Text>
                <TextInput
                  style={createProjectModalStyles.input}
                  placeholder="https://..."
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={newProjectLink}
                  onChangeText={setNewProjectLink}
                  autoCapitalize="none"
                />
                <Text style={createProjectModalStyles.label}>Project file (optional)</Text>
                <Pressable
                  style={({ pressed }) => [
                    createProjectModalStyles.filePicker,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={async () => {
                    const res = await DocumentPicker.getDocumentAsync({
                      type: "*/*",
                      copyToCacheDirectory: true,
                    });
                    const asset = res.assets?.[0];
                    if (asset) {
                      setNewProjectFile({
                        uri: asset.uri,
                        name: asset.name || "file",
                        mimeType: asset.mimeType,
                        size: asset.size,
                      });
                    }
                  }}
                >
                  <Text style={createProjectModalStyles.filePickerText}>Choose File</Text>
                  <Text style={createProjectModalStyles.filePickerSubtext}>
                    {newProjectFile ? newProjectFile.name : "No file chosen"}
                  </Text>
                </Pressable>
                <View style={createProjectModalStyles.buttons}>
                  <Pressable
                    style={({ pressed }) => [
                      createProjectModalStyles.cancelBtn,
                      pressed && { opacity: 0.9 },
                    ]}
                    onPress={() => {
                      setCreateProjectModalOpen(false);
                      setNewProjectName("");
                      setNewProjectDescription("");
                      setNewProjectLink("");
                      setNewProjectFile(null);
                    }}
                  >
                    <Text style={createProjectModalStyles.cancelText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      createProjectModalStyles.createBtn,
                      (!newProjectName.trim() || creatingProject) && { opacity: 0.5 },
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={async () => {
                      if (!newProjectName.trim() || creatingProject) return;
                      setCreatingProject(true);
                      try {
                        const created = await apiPost<{ id: number }>("/api/projects", {
                          name: newProjectName.trim(),
                          description: newProjectDescription.trim(),
                          linkUrl: newProjectLink.trim(),
                        });
                        const pid = String(created.id);
                        if (newProjectFile) {
                          const fd = new FormData();
                          fd.append("file", {
                            uri: newProjectFile.uri,
                            name: newProjectFile.name,
                            type: newProjectFile.mimeType || "application/octet-stream",
                          } as any);
                          await requestMultipart(`/api/projects/${pid}/file`, fd);
                        }
                        setNewProjectName("");
                        setNewProjectDescription("");
                        setNewProjectLink("");
                        setNewProjectFile(null);
                        setCreateProjectModalOpen(false);
                        Alert.alert("Success", "Project created successfully.");
                      } catch (e) {
                        Alert.alert(
                          "Error",
                          e instanceof Error
                            ? e.message
                            : "Failed to create project",
                        );
                      } finally {
                        setCreatingProject(false);
                      }
                    }}
                  >
                    <Text style={createProjectModalStyles.createText}>
                      {creatingProject ? "Creating..." : "Create Project"}
                    </Text>
                  </Pressable>
                </View>
              </Pressable>
            </Pressable>
          </Modal>
        )}

        {/* Edit Project Modal */}
        {editProjectModalOpen && (
          <Modal
            visible={editProjectModalOpen}
            transparent
            animationType="fade"
            onRequestClose={() => setEditProjectModalOpen(false)}
          >
            <Pressable
              style={createProjectModalStyles.overlay}
              onPress={() => setEditProjectModalOpen(false)}
            >
              <Pressable style={createProjectModalStyles.modal} onPress={() => { }}>
                <View style={createProjectModalStyles.header}>
                  <Text style={createProjectModalStyles.title}>Edit Project</Text>
                  <Pressable onPress={() => setEditProjectModalOpen(false)}>
                    <Text style={createProjectModalStyles.closeBtn}>✕</Text>
                  </Pressable>
                </View>
                <Text style={createProjectModalStyles.label}>Project Name</Text>
                <TextInput
                  style={createProjectModalStyles.input}
                  placeholder="Enter project name"
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={editProjectName}
                  onChangeText={setEditProjectName}
                />
                <Text style={createProjectModalStyles.label}>Description</Text>
                <TextInput
                  style={[createProjectModalStyles.input, { height: 80, textAlignVertical: "top" }]}
                  placeholder="Enter project description..."
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={editProjectDescription}
                  onChangeText={setEditProjectDescription}
                  multiline
                />
                <Text style={createProjectModalStyles.label}>Project Link (optional)</Text>
                <TextInput
                  style={createProjectModalStyles.input}
                  placeholder="https://..."
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={editProjectLink}
                  onChangeText={setEditProjectLink}
                  autoCapitalize="none"
                />

                {/* Project File Upload */}
                <Text style={createProjectModalStyles.label}>Project File (optional)</Text>
                {editProjectFile ? (
                  <View style={createProjectModalStyles.fileSelectedBox}>
                    <Text style={createProjectModalStyles.fileSelectedText}>📎 {editProjectFile.name}</Text>
                    <Pressable
                      style={createProjectModalStyles.removeFileBtn}
                      onPress={() => setEditProjectFile(null)}
                    >
                      <Text style={createProjectModalStyles.removeFileText}>✕</Text>
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    style={createProjectModalStyles.filePicker}
                    onPress={async () => {
                      try {
                        const res = await DocumentPicker.getDocumentAsync({
                          copyToCacheDirectory: true,
                        });
                        if (!res.canceled && res.assets && res.assets[0]) {
                          const asset = res.assets[0];
                          setEditProjectFile({
                            name: asset.name,
                            uri: asset.uri,
                            mimeType: asset.mimeType,
                            size: asset.size,
                          });
                        }
                      } catch (e) {
                        console.error("File pick error:", e);
                      }
                    }}
                  >
                    <Text style={createProjectModalStyles.filePickerText}>Choose File</Text>
                  </Pressable>
                )}

                {/* Remove current file option if project has file */}
                {Number(projects.find(p => p.id === editProjectId)?.hasFile) > 0 && !editProjectFile && (
                  <Pressable
                    style={createProjectModalStyles.removeCurrentFileRow}
                    onPress={() => setEditProjectRemoveFile(!editProjectRemoveFile)}
                  >
                    <View style={[
                      createProjectModalStyles.checkbox,
                      editProjectRemoveFile && createProjectModalStyles.checkboxChecked
                    ]}>
                      {editProjectRemoveFile && <Text style={createProjectModalStyles.checkmark}>✓</Text>}
                    </View>
                    <Text style={createProjectModalStyles.removeCurrentFileText}>Remove current attachment</Text>
                  </Pressable>
                )}

                <View style={createProjectModalStyles.buttons}>
                  <Pressable
                    style={({ pressed }) => [
                      createProjectModalStyles.cancelBtn,
                      pressed && { opacity: 0.9 },
                    ]}
                    onPress={() => {
                      setEditProjectModalOpen(false);
                      setEditProjectId("");
                      setEditProjectName("");
                      setEditProjectLink("");
                      setEditProjectDescription("");
                      setEditProjectFile(null);
                      setEditProjectRemoveFile(false);
                    }}
                  >
                    <Text style={createProjectModalStyles.cancelText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      createProjectModalStyles.createBtn,
                      (!editProjectName.trim() || editingProject) && { opacity: 0.5 },
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={async () => {
                      if (!editProjectName.trim() || editingProject) return;
                      setEditingProject(true);
                      try {
                        // If there's a new file, upload with multipart
                        if (editProjectFile) {
                          const fd = new FormData();
                          fd.append("name", editProjectName.trim());
                          fd.append("description", editProjectDescription.trim() || "");
                          fd.append("linkUrl", editProjectLink.trim());
                          fd.append("file", {
                            uri: editProjectFile.uri,
                            name: editProjectFile.name,
                            type: editProjectFile.mimeType || "application/octet-stream",
                          } as any);
                          await requestMultipart(`/api/projects/${editProjectId}`, fd);
                        } else if (editProjectRemoveFile) {
                          // Remove file if requested
                          await apiPatch(`/api/projects/${editProjectId}`, {
                            name: editProjectName.trim(),
                            description: editProjectDescription.trim() || null,
                            linkUrl: editProjectLink.trim(),
                            clearFile: true,
                          });
                        } else {
                          // Just update fields
                          await apiPatch(`/api/projects/${editProjectId}`, {
                            name: editProjectName.trim(),
                            description: editProjectDescription.trim() || null,
                            linkUrl: editProjectLink.trim(),
                          });
                        }
                        setEditProjectId("");
                        setEditProjectName("");
                        setEditProjectLink("");
                        setEditProjectDescription("");
                        setEditProjectFile(null);
                        setEditProjectRemoveFile(false);
                        setEditProjectModalOpen(false);
                        Alert.alert("Success", "Project updated successfully.");
                      } catch (e) {
                        Alert.alert(
                          "Error",
                          e instanceof Error ? e.message : "Failed to update project",
                        );
                      } finally {
                        setEditingProject(false);
                      }
                    }}
                  >
                    <Text style={createProjectModalStyles.createText}>
                      {editingProject ? "Saving..." : "Save Changes"}
                    </Text>
                  </Pressable>
                </View>
              </Pressable>
            </Pressable>
          </Modal>
        )}

        {/* View Project People Modal */}
        {viewProjectPeople && (
          <Modal
            visible={!!viewProjectPeople}
            transparent
            animationType="fade"
            onRequestClose={() => setViewProjectPeople(null)}
          >
            <Pressable
              style={createProjectModalStyles.overlay}
              onPress={() => setViewProjectPeople(null)}
            >
              <Pressable style={createProjectModalStyles.modal} onPress={() => { }}>
                <View style={createProjectModalStyles.header}>
                  <View>
                    <Text style={createProjectModalStyles.title}>People on this project</Text>
                    <Text style={createProjectModalStyles.subtitle}>{viewProjectPeople.name}</Text>
                  </View>
                  <Pressable onPress={() => setViewProjectPeople(null)}>
                    <Text style={createProjectModalStyles.closeBtn}>✕</Text>
                  </Pressable>
                </View>
                <ScrollView style={{ maxHeight: 300 }}>
                  {viewProjectPeople.assignees?.map((member) => (
                    <View key={member.id} style={projectsStyles.peopleListItem}>
                      <View style={[projectsStyles.avatarCircle, { backgroundColor: getAvatarColor(Number(member.id) || 0) }]}>
                        {member.avatarUrl ? (
                          <Image source={{ uri: member.avatarUrl }} style={projectsStyles.avatarImage} />
                        ) : (
                          <Text style={projectsStyles.avatarText}>
                            {(member.name || member.email).slice(0, 2).toUpperCase()}
                          </Text>
                        )}
                      </View>
                      <View style={projectsStyles.peopleInfo}>
                        <Text style={projectsStyles.peopleName}>{member.name || "Unnamed User"}</Text>
                        <Text style={projectsStyles.peopleEmail}>{member.email}</Text>
                      </View>
                    </View>
                  ))}
                  {(!viewProjectPeople.assignees || viewProjectPeople.assignees.length === 0) && (
                    <View style={{ padding: 20, alignItems: "center" }}>
                      <Text style={{ color: "rgba(255,255,255,0.5)" }}>No people assigned to this project</Text>
                    </View>
                  )}
                </ScrollView>
              </Pressable>
            </Pressable>
          </Modal>
        )}

        {/* Work Overview Filter Modals */}
        <DarkSelectModal
          visible={workOverviewFilterOpen}
          title="Select Filter"
          options={[
            { value: "all_open", label: "☰ All open" },
            { value: "recently_created", label: "⏱️ Recently Created" },
            { value: "latest_activity", label: "⚡ Latest Activity" },
            { value: "overdue", label: "⚠️ Overdue" },
            { value: "shared_with_users", label: "👥 Shared with Users" },
            { value: "shared_with_me", label: "👤 Shared with Me" },
          ]}
          selectedValue={tab}
          onClose={() => setWorkOverviewFilterOpen(false)}
          onSelect={(v) => setTab(v as AdminTab)}
        />

        <DarkSelectModal
          visible={workOverviewProjectModalOpen}
          title="Select Project"
          options={[
            { value: "all", label: "All projects" },
            ...projects.map((p) => ({ value: p.id, label: p.name })),
          ]}
          selectedValue={workOverviewProjectFilter}
          onClose={() => setWorkOverviewProjectModalOpen(false)}
          onSelect={(v) => setWorkOverviewProjectFilter(v)}
        />

        <DarkSelectModal
          visible={workOverviewStatusModalOpen}
          title="Select Status"
          options={[
            { value: "all", label: "All" },
            { value: "in_process", label: "In Progress" },
            { value: "complete", label: "Complete" },
            { value: "failed", label: "Pending" },
          ]}
          selectedValue={workOverviewStatusFilter}
          onClose={() => setWorkOverviewStatusModalOpen(false)}
          onSelect={(v) => setWorkOverviewStatusFilter(v)}
        />

        {/* Baseline Modal */}
        <DarkSelectModal
          visible={baselineModalOpen}
          title="Select Baseline"
          options={[
            { value: "none", label: "None" },
            { value: "save_current", label: "+ Save current as baseline" },
          ]}
          selectedValue="none"
          onClose={() => setBaselineModalOpen(false)}
          onSelect={(v) => {
            if (v === "save_current") {
              Alert.alert("Baseline", "Current view saved as baseline.");
            }
            setBaselineModalOpen(false);
          }}
        />

        {/* Full Edit Task Modal */}
        {editTaskModalOpen && editTaskId ? (
          <Modal
            visible={editTaskModalOpen}
            transparent
            animationType="fade"
            onRequestClose={() => {
              if (!editTaskSaving) setEditTaskModalOpen(false);
            }}
          >
            <Pressable
              style={editTaskModalStyles.backdrop}
              onPress={() => {
                if (!editTaskSaving) setEditTaskModalOpen(false);
              }}
            >
              <Pressable style={editTaskModalStyles.card} onPress={() => { }}>
                <View style={editTaskModalStyles.header}>
                  <View style={{ flex: 1 }}>
                    <Text style={editTaskModalStyles.title}>Edit Task</Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      if (!editTaskSaving) setEditTaskModalOpen(false);
                    }}
                    style={({ pressed }) => [editTaskModalStyles.closeBtn, pressed && { opacity: 0.85 }]}
                  >
                    <Text style={editTaskModalStyles.closeText}>✕</Text>
                  </Pressable>
                </View>

                <ScrollView style={editTaskModalStyles.body} showsVerticalScrollIndicator={false}>
                  {/* Title */}
                  <View style={editTaskModalStyles.fieldGroup}>
                    <Text style={editTaskModalStyles.label}>Title</Text>
                    <TextInput
                      style={editTaskModalStyles.input}
                      value={editTitle}
                      onChangeText={setEditTitle}
                      placeholder="Enter task title"
                      placeholderTextColor="rgba(255,255,255,0.4)"
                    />
                  </View>

                  {/* Description */}
                  <View style={editTaskModalStyles.fieldGroup}>
                    <Text style={editTaskModalStyles.label}>Description</Text>
                    <TextInput
                      style={[editTaskModalStyles.input, editTaskModalStyles.textArea]}
                      value={editDescription}
                      onChangeText={setEditDescription}
                      placeholder="Enter task description"
                      placeholderTextColor="rgba(255,255,255,0.4)"
                      multiline
                      numberOfLines={3}
                      textAlignVertical="top"
                    />
                  </View>

                  {/* Start Date & Due Date Row */}
                  <View style={editTaskModalStyles.dateRow}>
                    <View style={editTaskModalStyles.dateField}>
                      <Text style={editTaskModalStyles.label}>Start Date</Text>
                      <Pressable
                        style={editTaskModalStyles.dateInput}
                        onPress={() => setEditStartPickerOpen(true)}
                      >
                        <Text style={editTaskModalStyles.dateText}>
                          {editStart ? editStart.toLocaleString() : "Select date"}
                        </Text>
                        <Text style={editTaskModalStyles.calendarIcon}>📅</Text>
                      </Pressable>
                    </View>
                    <View style={editTaskModalStyles.dateField}>
                      <Text style={editTaskModalStyles.label}>Due Date</Text>
                      <Pressable
                        style={editTaskModalStyles.dateInput}
                        onPress={() => setEditDuePickerOpen(true)}
                      >
                        <Text style={editTaskModalStyles.dateText}>
                          {editDue ? editDue.toLocaleString() : "Select date"}
                        </Text>
                        <Text style={editTaskModalStyles.calendarIcon}>📅</Text>
                      </Pressable>
                    </View>
                  </View>

                  {/* Status */}
                  <View style={editTaskModalStyles.fieldGroup}>
                    <Text style={editTaskModalStyles.label}>Status</Text>
                    <Pressable
                      style={editTaskModalStyles.selectButton}
                      onPress={() => setEditStatusOpen(true)}
                    >
                      <Text style={editTaskModalStyles.selectText}>
                        {editStatus === "pending" && "Pending"}
                        {editStatus === "not_started" && "Not Started"}
                        {editStatus === "in_process" && "In Progress"}
                        {editStatus === "blocked" && "Blocked"}
                        {editStatus === "complete" && "Complete"}
                        {editStatus === "failed" && "Failed"}
                      </Text>
                      <Text style={editTaskModalStyles.chevron}>▼</Text>
                    </Pressable>
                  </View>

                  {/* Assignee */}
                  <View style={editTaskModalStyles.fieldGroup}>
                    <Text style={editTaskModalStyles.label}>Assignee</Text>
                    <View style={{ gap: 8 }}>
                      {users.filter(u => String(u.id) !== editAssignedTo).map((u) => {
                        const isShared = editSharedWithIds.includes(String(u.id));
                        return (
                          <View key={u.id} style={{
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: 10,
                            backgroundColor: "rgba(255,255,255,0.05)",
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: "rgba(255,255,255,0.1)",
                          }}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                              <View style={{
                                width: 28,
                                height: 28,
                                borderRadius: 14,
                                backgroundColor: "rgba(255,255,255,0.1)",
                                alignItems: "center",
                                justifyContent: "center",
                              }}>
                                <Text style={{ color: "white", fontSize: 10, fontWeight: "bold" }}>
                                  {u.email.slice(0, 2).toUpperCase()}
                                </Text>
                              </View>
                              <Text style={{ color: "rgba(255,255,255,0.85)", fontSize: 13 }}>
                                {u.name || u.email}
                              </Text>
                            </View>
                            <Pressable
                              onPress={() => {
                                if (isShared) {
                                  setEditSharedWithIds(prev => prev.filter(id => id !== String(u.id)));
                                } else {
                                  setEditSharedWithIds(prev => [...prev, String(u.id)]);
                                }
                              }}
                              style={{
                                paddingHorizontal: 12,
                                paddingVertical: 6,
                                borderRadius: 6,
                                backgroundColor: isShared ? "rgba(34,197,94,0.2)" : "rgba(255,255,255,0.1)",
                                borderWidth: 1,
                                borderColor: isShared ? "rgba(34,197,94,0.3)" : "rgba(255,255,255,0.15)",
                              }}
                            >
                              <Text style={{
                                color: isShared ? "#22C55E" : "rgba(255,255,255,0.7)",
                                fontSize: 11,
                                fontWeight: "600",
                              }}>
                                {isShared ? "Shared" : "Add"}
                              </Text>
                            </Pressable>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                </ScrollView>

                <View style={editTaskModalStyles.footer}>
                  <Pressable
                    style={({ pressed }) => [editTaskModalStyles.cancelBtn, pressed && { opacity: 0.9 }]}
                    onPress={() => {
                      if (!editTaskSaving) setEditTaskModalOpen(false);
                    }}
                  >
                    <Text style={editTaskModalStyles.cancelText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      editTaskModalStyles.saveBtn,
                      (editTaskSaving || !editTitle.trim()) && { opacity: 0.6 },
                      pressed && { opacity: 0.9 },
                    ]}
                    disabled={editTaskSaving || !editTitle.trim()}
                    onPress={async () => {
                      if (!editTaskId || editTaskSaving || !editTitle.trim()) return;
                      try {
                        setEditTaskSaving(true);
                        await apiPatch(`/api/tasks/${editTaskId}`, {
                          title: editTitle.trim(),
                          description: editDescription.trim() || null,
                          start_date: editStart ? Math.floor(editStart.getTime() / 1000) : null,
                          due_date: editDue ? Math.floor(editDue.getTime() / 1000) : null,
                          priority: editPriority,
                          department: editDepartment,
                          assignedTo: editAssignedTo,
                          shared_with: editSharedWithIds.map(id => Number(id)).filter(n => !isNaN(n) && n > 0),
                          status: editStatus,
                        });

                        // Update local state with new sharedWith data
                        const newSharedWith = editSharedWithIds.map(id => {
                          const user = users.find(u => String(u.id) === String(id));
                          return {
                            id: String(id),
                            email: user?.email || "",
                            avatarUrl: user?.avatarUrl || undefined,
                          };
                        });

                        setTasks((prev) =>
                          prev.map((t) =>
                            t.id === editTaskId
                              ? {
                                ...t,
                                title: editTitle.trim(),
                                description: editDescription.trim(),
                                startDate: editStart ? editStart.getTime() : t.startDate,
                                dueDate: editDue ? editDue.getTime() : t.dueDate,
                                status: editStatus,
                                priority: editPriority,
                                department: editDepartment as any,
                                assignedTo: editAssignedTo || t.assignedTo,
                                sharedWith: newSharedWith,
                                updatedAt: Date.now(),
                              }
                              : t,
                          ),
                        );

                        // Refetch tasks to ensure data consistency
                        const refreshTasks = async () => {
                          try {
                            const res = await apiGet<{ items: unknown[] }>("/api/tasks");
                            if (res && Array.isArray(res.items)) {
                              const next = res.items
                                .filter((x) => Boolean(x) && typeof x === "object")
                                .map((x) => mapTaskRow(x as Record<string, unknown>));
                              setTasks(next);
                            }
                          } catch {
                            // Silent fail - local state already updated optimistically
                          }
                        };
                        refreshTasks();

                        setEditTaskModalOpen(false);
                        Alert.alert("Success", "Task updated successfully");
                      } catch (e) {
                        Alert.alert("Update failed", e instanceof Error ? e.message : "Unknown error");
                      } finally {
                        setEditTaskSaving(false);
                      }
                    }}
                  >
                    <Text style={editTaskModalStyles.saveText}>
                      {editTaskSaving ? "Saving..." : "Save Changes"}
                    </Text>
                  </Pressable>
                </View>
              </Pressable>
            </Pressable>
          </Modal >
        ) : null
        }

        {/* Advanced Filter Modal */}
        <DarkSelectModal
          visible={workOverviewAdvancedFilterOpen}
          title="Filter Tasks"
          options={[
            { value: "status_all", label: "━━ STATUS ━━" },
            { value: "status_in_process", label: "  In Progress" },
            { value: "status_complete", label: "  Complete" },
            { value: "status_pending", label: "  Pending" },
            { value: "priority_all", label: "━━ PRIORITY ━━" },
            { value: "priority_high", label: "  High" },
            { value: "priority_normal", label: "  Normal" },
            { value: "priority_low", label: "  Low" },
            { value: "assignee_all", label: "━━ ASSIGNEE ━━" },
            ...users.map((u) => ({ value: `assignee_${u.id}`, label: `  ${u.name || u.email}` })),
          ]}
          selectedValue="status_all"
          onClose={() => setWorkOverviewAdvancedFilterOpen(false)}
          onSelect={(v) => {
            if (v.startsWith("status_")) {
              const status = v.replace("status_", "");
              setWorkOverviewStatusFilter(status === "all" ? "all" : status);
            } else if (v.startsWith("priority_")) {
              const priority = v.replace("priority_", "");
              setWorkOverviewPriorityFilter(priority);
            } else if (v.startsWith("assignee_")) {
              const assignee = v.replace("assignee_", "");
              setWorkOverviewAssigneeFilter(assignee);
            }
            setWorkOverviewAdvancedFilterOpen(false);
          }}
        />

        {/* Users Tasks Filter Modals */}
        <DarkSelectModal
          visible={usersTasksStatusModalOpen}
          title="Select Status"
          options={[
            { value: "all", label: "All statuses" },
            { value: "pending", label: "Pending" },
            { value: "not_started", label: "Not started" },
            { value: "in_process", label: "In process" },
            { value: "blocked", label: "Blocked" },
            { value: "complete", label: "Done / Complete" },
            { value: "failed", label: "Failed" },
          ]}
          selectedValue={usersTasksStatusFilter}
          onClose={() => setUsersTasksStatusModalOpen(false)}
          onSelect={(v) => setUsersTasksStatusFilter(v)}
        />

        <DarkSelectModal
          visible={usersTasksAssigneeModalOpen}
          title="Select Assignee"
          options={[
            { value: "all", label: "All users" },
            ...users.map((u) => ({ value: u.id, label: u.name || u.email })),
          ]}
          selectedValue={usersTasksAssigneeFilter}
          onClose={() => setUsersTasksAssigneeModalOpen(false)}
          onSelect={(v) => setUsersTasksAssigneeFilter(v)}
          searchable
        />

        {/* Task Detail Modal */}
        <Modal
          visible={taskDetailOpen && selectedTask !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setTaskDetailOpen(false)}
        >
          <Pressable
            style={taskDetailModalStyles.backdrop}
            onPress={() => setTaskDetailOpen(false)}
          >
            <Pressable style={taskDetailModalStyles.card} onPress={() => { }}>
              <View style={taskDetailModalStyles.header}>
                <View>
                  <Text style={taskDetailModalStyles.headerLabel}>Task #{selectedTask?.id}</Text>
                  <Text style={taskDetailModalStyles.headerTitle}>{selectedTask?.title || "Untitled"}</Text>
                </View>
                <Pressable onPress={() => setTaskDetailOpen(false)} style={taskDetailModalStyles.closeBtn}>
                  <Text style={taskDetailModalStyles.closeText}>✕</Text>
                </Pressable>
              </View>

              <ScrollView style={taskDetailModalStyles.body} showsVerticalScrollIndicator={false}>
                {/* Project */}
                {selectedTask?.projectName && (
                  <Text style={taskDetailModalStyles.projectText}>Project: {selectedTask.projectName}</Text>
                )}

                {/* Status and Progress Cards */}
                <View style={taskDetailModalStyles.cardsRow}>
                  <View style={taskDetailModalStyles.infoCard}>
                    <Text style={taskDetailModalStyles.cardLabel}>STATUS</Text>
                    <Text style={taskDetailModalStyles.cardValue}>
                      {STATUS_LABELS[selectedTask?.status as TaskStatus] || selectedTask?.status}
                    </Text>
                  </View>
                  <View style={taskDetailModalStyles.infoCard}>
                    <Text style={taskDetailModalStyles.cardLabel}>PROGRESS</Text>
                    <Text style={taskDetailModalStyles.cardValue}>{selectedTask?.progress || 0}%</Text>
                  </View>
                </View>

                {/* Assignee - Full width for better visibility */}
                <View style={taskDetailModalStyles.assigneeSection}>
                  <Text style={taskDetailModalStyles.assigneeLabel}>ASSIGNEE</Text>
                  <View style={taskDetailModalStyles.assigneeCard}>
                    <View style={taskDetailModalStyles.assigneeAvatar}>
                      <Text style={taskDetailModalStyles.assigneeAvatarText}>
                        {(users.find(u => String(u.id) === String(selectedTask?.assignedTo))?.name ||
                          users.find(u => String(u.id) === String(selectedTask?.assignedTo))?.email ||
                          "?").slice(0, 2).toUpperCase()}
                      </Text>
                    </View>
                    <View style={taskDetailModalStyles.assigneeInfo}>
                      <Text style={taskDetailModalStyles.assigneeName}>
                        {users.find(u => String(u.id) === String(selectedTask?.assignedTo))?.name || "Unnamed User"}
                      </Text>
                      <Text style={taskDetailModalStyles.assigneeEmail}>
                        {users.find(u => String(u.id) === String(selectedTask?.assignedTo))?.email || "Unknown"}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Files Submitted */}
                <View style={taskDetailModalStyles.section}>
                  <Text style={taskDetailModalStyles.sectionTitle}>FILES SUBMITTED</Text>
                  {selectedTask?.attachments && selectedTask.attachments.length > 0 ? (
                    selectedTask.attachments.map((att) => (
                      <Pressable
                        key={att.id}
                        style={[
                          taskDetailModalStyles.fileCard,
                          downloadingAttachmentId === String(att.id) && taskDetailModalStyles.fileCardLoading
                        ]}
                        onPress={() => {
                          if (att.url && !downloadingAttachmentId) {
                            setDownloadingAttachmentId(String(att.id));
                            downloadTaskAttachment(att.url, att.name).finally(() => {
                              setDownloadingAttachmentId(null);
                            });
                          }
                        }}
                        disabled={downloadingAttachmentId === String(att.id)}
                      >
                        <View style={taskDetailModalStyles.fileInfo}>
                          <Text style={taskDetailModalStyles.fileName} numberOfLines={1}>{att.name}</Text>
                          {downloadingAttachmentId === String(att.id) ? (
                            <Text style={taskDetailModalStyles.fileActionLoading}>Downloading...</Text>
                          ) : (
                            <Text style={taskDetailModalStyles.fileAction}>Tap to open / download</Text>
                          )}
                        </View>
                        <View style={taskDetailModalStyles.fileIcon}>
                          {downloadingAttachmentId === String(att.id) ? (
                            <ActivityIndicator size="small" color="#3b82f6" />
                          ) : (
                            <Text style={taskDetailModalStyles.fileIconText}>📎</Text>
                          )}
                        </View>
                      </Pressable>
                    ))
                  ) : (
                    <Text style={taskDetailModalStyles.emptyText}>No files submitted.</Text>
                  )}
                </View>

                {/* Task Conversation */}
                <View style={taskDetailModalStyles.section}>
                  <Text style={taskDetailModalStyles.sectionTitle}>TASK CONVERSATION</Text>
                  {selectedTask && me && (
                    <TaskConversation
                      taskId={selectedTask.id}
                      currentUserId={String(me.id)}
                      currentUserEmail={me.email}
                      comments={selectedTask.comments || []}
                      onCommentsChange={async () => {
                        try {
                          // Refresh tasks
                          const tasksRes = await apiGet<{ items: unknown[] }>("/api/tasks");
                          if (tasksRes && Array.isArray(tasksRes.items)) {
                            const next = tasksRes.items
                              .filter((x) => Boolean(x) && typeof x === "object")
                              .map((x) => mapTaskRow(x as Record<string, unknown>));
                            setTasks(next);
                            // Update selected task
                            const updated = next.find(t => t.id === selectedTask.id);
                            if (updated) setSelectedTask(updated);
                          }
                        } catch (e) {
                          console.error("Failed to refresh tasks", e);
                        }
                      }}
                    />
                  )}
                </View>
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>

        {/* Timer Reports Modal */}
        <Modal
          visible={timerReportsOpen && selectedTask !== null}
          transparent
          animationType="fade"
          onRequestClose={() => {
            setTimerReportsOpen(false);
            setTimerReportsData([]);
          }}
        >
          <Pressable
            style={timerReportsModalStyles.backdrop}
            onPress={() => {
              setTimerReportsOpen(false);
              setTimerReportsData([]);
            }}
          >
            <Pressable style={timerReportsModalStyles.card} onPress={() => { }}>
              <View style={timerReportsModalStyles.header}>
                <View>
                  <Text style={timerReportsModalStyles.headerLabel}>Timer reports</Text>
                  <Text style={timerReportsModalStyles.headerTitle}>{selectedTask?.title || "Untitled"}</Text>
                </View>
                <Pressable
                  onPress={() => {
                    setTimerReportsOpen(false);
                    setTimerReportsData([]);
                  }}
                  style={timerReportsModalStyles.closeBtn}
                >
                  <Text style={timerReportsModalStyles.closeText}>✕</Text>
                </Pressable>
              </View>

              <View style={timerReportsModalStyles.body}>
                {timerReportsLoading ? (
                  <View style={timerReportsModalStyles.stateWrap}>
                    <ActivityIndicator size="small" color="#60a5fa" />
                    <Text style={timerReportsModalStyles.loadingText}>Loading reports...</Text>
                  </View>
                ) : timerReportsData.length === 0 ? (
                  <View style={timerReportsModalStyles.stateWrap}>
                    <Text style={timerReportsModalStyles.emptyText}>No reports yet for this task.</Text>
                  </View>
                ) : (
                  <ScrollView style={timerReportsModalStyles.list} contentContainerStyle={timerReportsModalStyles.listContent}>
                    {timerReportsData.map((r) => (
                      <View key={String(r.id)} style={timerReportsModalStyles.reportCard}>
                        <View style={timerReportsModalStyles.reportTopRow}>
                          <Text style={timerReportsModalStyles.reportDate}>{new Date(r.createdAt).toLocaleString()}</Text>
                          <Text style={timerReportsModalStyles.reportDuration}>
                            {formatElapsedHoursMinutes(r.elapsedSeconds)}
                          </Text>
                        </View>
                        <Text style={timerReportsModalStyles.reportUser}>{r.userName?.trim() || r.userEmail}</Text>
                        {r.stopNote ? <Text style={timerReportsModalStyles.reportNote}>{r.stopNote}</Text> : null}
                      </View>
                    ))}
                  </ScrollView>
                )}
              </View>
            </Pressable>
          </Pressable>
        </Modal>

        {/* Schedule Meeting Modal */}
        <Modal
          visible={meetingsModalOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setMeetingsModalOpen(false)}
        >
          <View style={scheduleMeetingStyles.backdrop}>
            {/* Backdrop dismiss layer — sits behind the card */}
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setMeetingsModalOpen(false)}
            />
            <View style={scheduleMeetingStyles.card}>
              {/* Header */}
              <View style={scheduleMeetingStyles.header}>
                <View style={{ flex: 1 }}>
                  <Text style={scheduleMeetingStyles.headerTitle}>Schedule Meeting</Text>
                  <Text style={scheduleMeetingStyles.headerSubtitle}>Fill in the details for the new meeting sync.</Text>
                </View>
                <Pressable onPress={() => setMeetingsModalOpen(false)} style={scheduleMeetingStyles.closeBtn}>
                  <Text style={scheduleMeetingStyles.closeText}>✕</Text>
                </Pressable>
              </View>

              {/* Scrollable Form */}
              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={scheduleMeetingStyles.body}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {/* Meeting Title */}
                <View style={scheduleMeetingStyles.field}>
                  <Text style={scheduleMeetingStyles.label}>Meeting Title</Text>
                  <TextInput
                    value={meetingTitle}
                    onChangeText={setMeetingTitle}
                    placeholder="e.g. Q3 Roadmap Deep-Dive"
                    placeholderTextColor="rgba(255,255,255,0.35)"
                    style={scheduleMeetingStyles.input}
                  />
                </View>

                {/* Date, Time and Duration Row */}
                <View style={scheduleMeetingStyles.row}>
                  <View style={[scheduleMeetingStyles.field, { flex: 2.2 }]}>
                    <Text style={scheduleMeetingStyles.label}>Date</Text>
                    <Pressable
                      style={scheduleMeetingStyles.dateTimeBtn}
                      onPress={() => {
                        setPickerDate(getParsedDate());
                        setShowDatePicker(true);
                      }}
                    >
                      <Text style={scheduleMeetingStyles.dateTimeBtnText}>
                        {meetingStartsAt ? formatDateOnly(getParsedDate()) : "Select date"}
                      </Text>
                      <Text style={scheduleMeetingStyles.dateTimeIcon}>📅</Text>
                    </Pressable>
                  </View>
                  <View style={[scheduleMeetingStyles.field, { flex: 1.4 }]}>
                    <Text style={scheduleMeetingStyles.label}>Time</Text>
                    <Pressable
                      style={scheduleMeetingStyles.dateTimeBtn}
                      onPress={() => {
                        setPickerDate(getParsedDate());
                        setShowTimePicker(true);
                      }}
                    >
                      <Text style={scheduleMeetingStyles.dateTimeBtnText}>
                        {meetingStartsAt ? formatTimeOnly(getParsedDate()) : "--:--"}
                      </Text>
                      <Text style={scheduleMeetingStyles.dateTimeIcon}>🕐</Text>
                    </Pressable>
                  </View>
                  <View style={[scheduleMeetingStyles.field, { flex: 1.2 }]}>
                    <Text style={scheduleMeetingStyles.label}>Duration</Text>
                    <TextInput
                      value={String(meetingDuration)}
                      onChangeText={(v) => setMeetingDuration(parseInt(v) || 30)}
                      keyboardType="numeric"
                      style={[scheduleMeetingStyles.input, { textAlign: "center" }]}
                    />
                  </View>
                </View>

                {/* iOS Date Picker */}
                {showDatePicker && Platform.OS === "ios" && (
                  <View style={{ marginTop: -12, marginBottom: 12, paddingHorizontal: 20 }}>
                    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 16, marginBottom: 6 }}>
                      <Pressable onPress={() => setShowDatePicker(false)}>
                        <Text style={{ color: "#ef4444", fontWeight: "600", fontSize: 13 }}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          applyMeetingDatePart(pickerDate);
                          setShowDatePicker(false);
                        }}
                      >
                        <Text style={{ color: "#2563eb", fontWeight: "700", fontSize: 13 }}>Done</Text>
                      </Pressable>
                    </View>
                    <DateTimePicker
                      value={pickerDate}
                      mode="date"
                      display="spinner"
                      onChange={(event, selectedDate) => {
                        if (selectedDate) setPickerDate(selectedDate);
                      }}
                    />
                  </View>
                )}

                {/* Android Date Picker */}
                {showDatePicker && Platform.OS === "android" && (
                  <DateTimePicker
                    value={pickerDate}
                    mode="date"
                    display="default"
                    onChange={(event, selectedDate) => {
                      setShowDatePicker(false);
                      if (event.type === "dismissed" || !selectedDate) return;
                      applyMeetingDatePart(selectedDate);
                    }}
                  />
                )}

                {/* iOS Time Picker */}
                {showTimePicker && Platform.OS === "ios" && (
                  <View style={{ marginTop: -12, marginBottom: 12, paddingHorizontal: 20 }}>
                    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 16, marginBottom: 6 }}>
                      <Pressable onPress={() => setShowTimePicker(false)}>
                        <Text style={{ color: "#ef4444", fontWeight: "600", fontSize: 13 }}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          applyMeetingTimePart(pickerDate);
                          setShowTimePicker(false);
                        }}
                      >
                        <Text style={{ color: "#2563eb", fontWeight: "700", fontSize: 13 }}>Done</Text>
                      </Pressable>
                    </View>
                    <DateTimePicker
                      value={pickerDate}
                      mode="time"
                      display="spinner"
                      onChange={(event, selectedDate) => {
                        if (selectedDate) setPickerDate(selectedDate);
                      }}
                    />
                  </View>
                )}

                {/* Android Time Picker */}
                {showTimePicker && Platform.OS === "android" && (
                  <DateTimePicker
                    value={pickerDate}
                    mode="time"
                    display="default"
                    onChange={(event, selectedDate) => {
                      setShowTimePicker(false);
                      if (event.type === "dismissed" || !selectedDate) return;
                      applyMeetingTimePart(selectedDate);
                    }}
                  />
                )}

                {/* Project and Venue Row */}
                <View style={scheduleMeetingStyles.row}>
                  <View style={[scheduleMeetingStyles.field, { flex: 1 }]}>
                    <Text style={scheduleMeetingStyles.label}>Strategic Project</Text>
                    <Pressable
                      style={scheduleMeetingStyles.selectBtn}
                      onPress={() => setPickerModalType("project")}
                    >
                      <Text style={scheduleMeetingStyles.selectBtnText}>
                        {projects.find(p => String(p.id) === meetingProjectId)?.name || "General / None"}
                      </Text>
                      <Text style={{ color: "rgba(255,255,255,0.5)", fontSize: 10 }}>▼</Text>
                    </Pressable>
                  </View>
                  <View style={[scheduleMeetingStyles.field, { flex: 1 }]}>
                    <Text style={scheduleMeetingStyles.label}>Venue / Platform</Text>
                    <Pressable
                      style={scheduleMeetingStyles.selectBtn}
                      onPress={() => setPickerModalType("venue")}
                    >
                      <Text style={scheduleMeetingStyles.selectBtnText}>
                        {meetingLocation || "Online"}
                      </Text>
                      <Text style={{ color: "rgba(255,255,255,0.5)", fontSize: 10 }}>▼</Text>
                    </Pressable>
                  </View>
                </View>

                {/* Participants */}
                <View style={scheduleMeetingStyles.field}>
                  <Text style={scheduleMeetingStyles.label}>Participants ({meetingAttendees.length})</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={scheduleMeetingStyles.participantsBox}
                  >
                    {users.length === 0 ? (
                      <Text style={{ color: "rgba(255,255,255,0.4)", fontSize: 12 }}>No users available</Text>
                    ) : (
                      users.map((u) => {
                        const isSelected = meetingAttendees.includes(String(u.id));
                        return (
                          <Pressable
                            key={u.id}
                            onPress={() => {
                              if (isSelected) {
                                setMeetingAttendees(meetingAttendees.filter(id => id !== String(u.id)));
                              } else {
                                setMeetingAttendees([...meetingAttendees, String(u.id)]);
                              }
                            }}
                            style={[
                              scheduleMeetingStyles.participantChip,
                              isSelected && scheduleMeetingStyles.participantChipSelected,
                            ]}
                          >
                            <View style={scheduleMeetingStyles.participantAvatar}>
                              <Text style={scheduleMeetingStyles.participantAvatarText}>
                                {(u.name || u.email || "?")[0].toUpperCase()}
                              </Text>
                            </View>
                            <Text
                              style={[
                                scheduleMeetingStyles.participantName,
                                isSelected && scheduleMeetingStyles.participantNameSelected,
                              ]}
                              numberOfLines={1}
                            >
                              {u.name || u.email.split("@")[0]}
                            </Text>
                          </Pressable>
                        );
                      })
                    )}
                  </ScrollView>
                </View>

                {/* Agenda */}
                <View style={scheduleMeetingStyles.field}>
                  <Text style={scheduleMeetingStyles.label}>Agenda / Context</Text>
                  <TextInput
                    value={meetingAgenda}
                    onChangeText={setMeetingAgenda}
                    placeholder="Meeting objectives..."
                    placeholderTextColor="rgba(255,255,255,0.35)"
                    multiline
                    numberOfLines={4}
                    style={[scheduleMeetingStyles.input, scheduleMeetingStyles.textarea]}
                  />
                </View>

                <View style={{ height: 12 }} />
              </ScrollView>

              {/* Footer */}
              <View style={scheduleMeetingStyles.footer}>
                <Pressable onPress={() => setMeetingsModalOpen(false)}>
                  <Text style={scheduleMeetingStyles.cancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={createMeeting}
                  style={({ pressed }) => [scheduleMeetingStyles.scheduleBtn, pressed && { opacity: 0.8 }]}
                >
                  <Text style={scheduleMeetingStyles.scheduleBtnText}>Schedule Sync</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        {/* Delete Meeting Confirm Modal */}
        <Modal
          visible={meetingDeleteTarget !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setMeetingDeleteTarget(null)}
        >
          <View style={meetingsStyles.deleteModalBackdrop}>
            <View style={meetingsStyles.deleteModalCard}>
              <Text style={meetingsStyles.deleteModalTitle}>Delete Meeting</Text>
              <Text style={meetingsStyles.deleteModalMessage}>
                Are you sure you want to delete this meeting?
              </Text>
              {meetingDeleteTarget?.title ? (
                <Text style={meetingsStyles.deleteModalMeetingName} numberOfLines={1}>
                  {meetingDeleteTarget.title}
                </Text>
              ) : null}
              <View style={meetingsStyles.deleteModalActions}>
                <Pressable
                  onPress={() => setMeetingDeleteTarget(null)}
                  style={({ pressed }) => [meetingsStyles.deleteModalCancelBtn, pressed && { opacity: 0.8 }]}
                >
                  <Text style={meetingsStyles.deleteModalCancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={() => void confirmDeleteMeeting()}
                  style={({ pressed }) => [meetingsStyles.deleteModalDeleteBtn, pressed && { opacity: 0.8 }]}
                >
                  <Text style={meetingsStyles.deleteModalDeleteText}>Delete</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        {/* Project / Venue Picker Modal */}
        <Modal
          visible={pickerModalType !== null}
          transparent
          animationType="slide"
          onRequestClose={() => setPickerModalType(null)}
        >
          <View style={pickerModalStyles.overlay}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setPickerModalType(null)} />
            <View style={pickerModalStyles.sheet}>
              <View style={pickerModalStyles.handleRow}>
                <View style={pickerModalStyles.handle} />
              </View>
              <Text style={pickerModalStyles.sheetTitle}>
                {pickerModalType === "project" ? "Select Project" : "Select Venue"}
              </Text>
              <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 320 }}>
                {pickerModalType === "project" && (
                  <>
                    <Pressable
                      style={[
                        pickerModalStyles.optionRow,
                        meetingProjectId === "" && pickerModalStyles.optionRowSelected,
                      ]}
                      onPress={() => { setMeetingProjectId(""); setPickerModalType(null); }}
                    >
                      <View style={[
                        pickerModalStyles.optionDot,
                        meetingProjectId === "" && pickerModalStyles.optionDotSelected,
                      ]} />
                      <Text style={[
                        pickerModalStyles.optionText,
                        meetingProjectId === "" && pickerModalStyles.optionTextSelected,
                      ]}>
                        General / None
                      </Text>
                      {meetingProjectId === "" && <Text style={pickerModalStyles.checkMark}>✓</Text>}
                    </Pressable>
                    {projects.map((p) => {
                      const isSelected = String(p.id) === meetingProjectId;
                      return (
                        <Pressable
                          key={p.id}
                          style={[
                            pickerModalStyles.optionRow,
                            isSelected && pickerModalStyles.optionRowSelected,
                          ]}
                          onPress={() => { setMeetingProjectId(String(p.id)); setPickerModalType(null); }}
                        >
                          <View style={[
                            pickerModalStyles.optionDot,
                            isSelected && pickerModalStyles.optionDotSelected,
                          ]} />
                          <Text style={[
                            pickerModalStyles.optionText,
                            isSelected && pickerModalStyles.optionTextSelected,
                          ]}>
                            {p.name}
                          </Text>
                          {isSelected && <Text style={pickerModalStyles.checkMark}>✓</Text>}
                        </Pressable>
                      );
                    })}
                  </>
                )}
                {pickerModalType === "venue" && (
                  <>
                    {["Online", "Onsite"].map((v) => {
                      const isSelected = meetingLocation === v;
                      return (
                        <Pressable
                          key={v}
                          style={[
                            pickerModalStyles.optionRow,
                            isSelected && pickerModalStyles.optionRowSelected,
                          ]}
                          onPress={() => { setMeetingLocation(v); setPickerModalType(null); }}
                        >
                          <View style={[
                            pickerModalStyles.optionDot,
                            isSelected && pickerModalStyles.optionDotSelected,
                          ]} />
                          <Text style={[
                            pickerModalStyles.optionText,
                            isSelected && pickerModalStyles.optionTextSelected,
                          ]}>
                            {v}
                          </Text>
                          {isSelected && <Text style={pickerModalStyles.checkMark}>✓</Text>}
                        </Pressable>
                      );
                    })}
                  </>
                )}
              </ScrollView>
              <Pressable
                style={pickerModalStyles.closeSheetBtn}
                onPress={() => setPickerModalType(null)}
              >
                <Text style={pickerModalStyles.closeSheetBtnText}>Close</Text>
              </Pressable>
            </View>
          </View>
        </Modal>

        {/* Legacy Bulletin Modal Removed */}

        {/* Accounts Filter Modals */}
        <DarkSelectModal
          visible={accountsFilterModalOpen}
          title="Filter Users"
          options={[
            { value: "all", label: "All Users" },
            { value: "approved", label: "Approved" },
            { value: "pending", label: "Pending" },
            { value: "rejected", label: "Rejected" },
            { value: "deleted", label: "Deleted" },
          ]}
          selectedValue={accountsFilter}
          onClose={() => setAccountsFilterModalOpen(false)}
          onSelect={(v) => setAccountsFilter(v)}
        />

        <DarkSelectModal
          visible={accountsPresenceModalOpen}
          title="Presence"
          options={[
            { value: "all", label: "All presence" },
            { value: "online", label: "Online" },
            { value: "offline", label: "Offline" },
          ]}
          selectedValue={accountsPresenceFilter}
          onClose={() => setAccountsPresenceModalOpen(false)}
          onSelect={(v) => setAccountsPresenceFilter(v)}
        />


        {
          tab === "dashboard" ? (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={dashboardStyles.container}
              showsVerticalScrollIndicator={false}
            >
              {/* Dashboard Filters Header */}
              <View style={dashboardStyles.filtersCard}>
                <Text style={dashboardStyles.filtersTitle}>Dashboard filters</Text>
                <Text style={dashboardStyles.filtersSubtitle}>Scope insights by date range and project.</Text>
                <Text style={dashboardStyles.filtersScope}>Showing {totals.total} tasks in scope.</Text>

                <View style={dashboardStyles.filterButtonsRow}>
                  <Pressable style={dashboardStyles.filterBtn} onPress={() => setDateRangeModalOpen(true)}>
                    <Text style={dashboardStyles.filterBtnLabel}>DATE RANGE</Text>
                    <View style={dashboardStyles.filterBtnContent}>
                      <Text style={dashboardStyles.filterBtnText}>
                        {dashboardDateRange === "7days" ? "Last 7 days" :
                          dashboardDateRange === "30days" ? "Last 30 days" :
                            dashboardDateRange === "90days" ? "Last 90 days" : "All time"}
                      </Text>
                      <Text style={dashboardStyles.filterBtnIcon}>▼</Text>
                    </View>
                  </Pressable>
                  <Pressable style={dashboardStyles.filterBtn} onPress={() => setProjectFilterModalOpen(true)}>
                    <Text style={dashboardStyles.filterBtnLabel}>PROJECT</Text>
                    <View style={dashboardStyles.filterBtnContent}>
                      <Text style={dashboardStyles.filterBtnText} numberOfLines={1}>
                        {dashboardProjectFilter === "all" ? "All projects" : projects.find(p => p.id === dashboardProjectFilter)?.name || "Project"}
                      </Text>
                      <Text style={dashboardStyles.filterBtnIcon}>▼</Text>
                    </View>
                  </Pressable>
                </View>
              </View>

              {/* Summary Cards - Horizontal Scroll */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={dashboardStyles.summaryScroll}
              >
                <View style={dashboardStyles.summaryCard}>
                  <View style={[dashboardStyles.summaryCardBg, { backgroundColor: "rgba(56,189,248,0.12)", borderColor: "rgba(56,189,248,0.4)" }]}>
                    <Text style={[dashboardStyles.summaryLabel, { color: "#38bdf8" }]}>IN PROCESS</Text>
                    <Text style={dashboardStyles.summaryValue}>{totals.status.in_process}</Text>
                  </View>
                </View>
                <View style={dashboardStyles.summaryCard}>
                  <View style={[dashboardStyles.summaryCardBg, { backgroundColor: "rgba(34,197,94,0.12)", borderColor: "rgba(34,197,94,0.4)" }]}>
                    <Text style={[dashboardStyles.summaryLabel, { color: "#22c55e" }]}>COMPLETE</Text>
                    <Text style={dashboardStyles.summaryValue}>{totals.status.complete}</Text>
                  </View>
                </View>
                <View style={dashboardStyles.summaryCard}>
                  <View style={[dashboardStyles.summaryCardBg, { backgroundColor: "rgba(245,158,11,0.12)", borderColor: "rgba(245,158,11,0.4)" }]}>
                    <Text style={[dashboardStyles.summaryLabel, { color: "#f59e0b" }]}>PENDING</Text>
                    <Text style={dashboardStyles.summaryValue}>{totals.status.failed}</Text>
                  </View>
                </View>
                <View style={dashboardStyles.summaryCard}>
                  <View style={[dashboardStyles.summaryCardBg, { backgroundColor: "rgba(168,85,247,0.12)", borderColor: "rgba(168,85,247,0.4)" }]}>
                    <Text style={[dashboardStyles.summaryLabel, { color: "#a855f7" }]}>AVG PROGRESS</Text>
                    <Text style={dashboardStyles.summaryValue}>{totals.avgProgress}%</Text>
                  </View>
                </View>
              </ScrollView>

              {/* Stats Section - Stacked Cards */}
              <View style={dashboardStyles.statsStack}>
                {/* Tasks by Status */}
                <View style={dashboardStyles.statCardFull}>
                  <Text style={dashboardStyles.statCardTitle}>Tasks by status</Text>
                  {(
                    [
                      ["In Process", totals.status.in_process, "in_process", "#38bdf8"],
                      ["Complete", totals.status.complete, "complete", "#22c55e"],
                      ["Pending", totals.status.failed, "failed", "#ef4444"],
                    ] as const
                  ).map(([label, value, key, color]) => {
                    const pct = totals.total ? Math.round((value / totals.total) * 100) : 0;
                    return (
                      <View key={label} style={dashboardStyles.barRow}>
                        <View style={dashboardStyles.barHeader}>
                          <Text style={dashboardStyles.barLabel}>{label}</Text>
                          <Text style={dashboardStyles.barValue}>{value}</Text>
                        </View>
                        <View style={dashboardStyles.barTrack}>
                          <View style={[dashboardStyles.barFill, { width: `${pct}%`, backgroundColor: color }]} />
                        </View>
                      </View>
                    );
                  })}
                </View>

                {/* Tasks by Priority */}
                <View style={dashboardStyles.statCardFull}>
                  <Text style={dashboardStyles.statCardTitle}>Tasks by priority</Text>
                  {(
                    [
                      ["Easy", totals.priorityCounts.easy, "#22c55e"],
                      ["Medium", totals.priorityCounts.medium, "#38bdf8"],
                      ["High", totals.priorityCounts.high, "#f59e0b"],
                      ["Very High", totals.priorityCounts.very_high, "#f97316"],
                      ["Critical", totals.priorityCounts.critical, "#ef4444"],
                    ] as const
                  ).map(([label, value, color]) => {
                    const pct = totals.total ? Math.round((value / totals.total) * 100) : 0;
                    return (
                      <View key={label} style={dashboardStyles.barRow}>
                        <View style={dashboardStyles.barHeader}>
                          <Text style={dashboardStyles.barLabel}>{label}</Text>
                          <Text style={dashboardStyles.barValue}>{value}</Text>
                        </View>
                        <View style={dashboardStyles.barTrack}>
                          <View style={[dashboardStyles.barFill, { width: `${pct}%`, backgroundColor: color }]} />
                        </View>
                      </View>
                    );
                  })}
                </View>

                {/* Health Section */}
                <View style={dashboardStyles.statCardFull}>
                  <View style={dashboardStyles.healthHeaderRow}>
                    <Text style={dashboardStyles.statCardTitle}>Health</Text>
                    <Text style={dashboardStyles.quickInsights}>quick insights</Text>
                  </View>

                  <View style={dashboardStyles.healthBoxesRow}>
                    <View style={dashboardStyles.healthBoxHalf}>
                      <Text style={dashboardStyles.healthLabel}>Open tasks</Text>
                      <Text style={dashboardStyles.healthValue}>{totals.status.in_process + totals.status.failed}</Text>
                      <View style={dashboardStyles.healthBar}>
                        <View style={[dashboardStyles.healthBarFill, { width: `${totals.total ? Math.round(((totals.status.in_process + totals.status.failed) / totals.total) * 100) : 0}%` }]} />
                      </View>
                    </View>

                    <View style={dashboardStyles.healthBoxHalf}>
                      <Text style={dashboardStyles.healthLabel}>Pending</Text>
                      <Text style={[dashboardStyles.healthValue, { color: "#ef4444" }]}>{totals.status.failed}</Text>
                      <Text style={dashboardStyles.healthSubtext}>Needs attention</Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* Users Overview */}
              <View style={dashboardStyles.usersCard}>
                <View style={dashboardStyles.usersHeaderRow}>
                  <View style={dashboardStyles.usersTitleSection}>
                    <Text style={dashboardStyles.usersTitle}>Users Overview</Text>
                    <Text style={dashboardStyles.usersSubtitle}>Task totals within current dashboard scope.</Text>
                  </View>
                  <View style={dashboardStyles.searchSection}>
                    <Text style={dashboardStyles.filterLabel}>FILTER USERS</Text>
                    <TextInput
                      style={dashboardStyles.searchInput}
                      placeholder="Search user..."
                      placeholderTextColor="rgba(255,255,255,0.4)"
                      value={userSearchQuery}
                      onChangeText={setUserSearchQuery}
                    />
                  </View>
                </View>

                <View style={dashboardStyles.userCardRow}>
                  {userTotals.map((u) => (
                    <View key={u.id} style={dashboardStyles.userCard}>
                      <Text style={dashboardStyles.userEmail} numberOfLines={1}>{u.name || u.email}</Text>
                      <View style={dashboardStyles.userStats}>
                        <Text style={dashboardStyles.userStatText}>
                          <Text style={{ color: "#38bdf8" }}>{u.stats.in_process} In process</Text>
                          {"  "}
                          <Text style={{ color: "#22c55e" }}>{u.stats.complete} Complete</Text>
                          {"  "}
                          <Text style={{ color: "#ef4444" }}>{u.stats.failed} Pending</Text>
                        </Text>
                      </View>
                    </View>
                  ))}
                  {userTotals.length === 0 && (
                    <Text style={dashboardStyles.emptyText}>No users found matching search.</Text>
                  )}
                </View>
              </View>
            </ScrollView>
          ) : null
        }

        {
          tab === "projects" ? (
            <ScrollView style={projectsStyles.container} showsVerticalScrollIndicator={false}>
              {/* Header Section */}
              <View style={projectsStyles.headerRow}>
                <View style={projectsStyles.titleSection}>
                  <Text style={projectsStyles.title}>Projects</Text>
                  <Text style={projectsStyles.subtitle}>Manage your company's projects and high-level initiatives.</Text>
                </View>
                <Pressable
                  style={({ pressed }) => [
                    projectsStyles.newProjectBtn,
                    pressed && { opacity: 0.9 },
                  ]}
                  onPress={() => setCreateProjectModalOpen(true)}
                >
                  <Text style={projectsStyles.newProjectIcon}>+</Text>
                  <Text style={projectsStyles.newProjectText}>New Project</Text>
                </Pressable>
              </View>

              {/* Search Filter - Full Width */}
              <View style={projectsStyles.searchRow}>
                <View style={projectsStyles.searchBox}>
                  <Text style={projectsStyles.searchIcon}>🔍</Text>
                  <TextInput
                    style={projectsStyles.searchInput}
                    placeholder="Filter by name..."
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    value={projectSearchQuery}
                    onChangeText={setProjectSearchQuery}
                  />
                </View>
              </View>

              {/* Pagination Info */}
              <View style={projectsStyles.paginationRow}>
                <Text style={projectsStyles.paginationText}>
                  Showing 1–{Math.min(1, projects.filter(p => p.name.toLowerCase().includes(projectSearchQuery.toLowerCase())).length)} of {projects.filter(p => p.name.toLowerCase().includes(projectSearchQuery.toLowerCase())).length}
                </Text>
                <View style={projectsStyles.paginationControls}>
                  <Pressable style={projectsStyles.pageBtn}>
                    <Text style={projectsStyles.pageBtnIcon}>‹</Text>
                  </Pressable>
                  <Text style={projectsStyles.pageInfo}>Page 1 / 1</Text>
                  <Pressable style={projectsStyles.pageBtn}>
                    <Text style={projectsStyles.pageBtnIcon}>›</Text>
                  </Pressable>
                </View>
              </View>

              {/* Projects Cards Grid */}
              <View style={projectsStyles.cardsContainer}>
                {projects.filter(p => p.name.toLowerCase().includes(projectSearchQuery.toLowerCase())).length === 0 ? (
                  <View style={projectsStyles.emptyState}>
                    <Text style={projectsStyles.emptyText}>No projects found. Create one to get started.</Text>
                  </View>
                ) : (
                  projects
                    .filter(p => p.name.toLowerCase().includes(projectSearchQuery.toLowerCase()))
                    .map((p) => (
                      <View key={p.id} style={projectsStyles.projectCard}>
                        {/* Card Header */}
                        <View style={projectsStyles.cardHeader}>
                          <View style={projectsStyles.cardTitleRow}>
                            <View style={projectsStyles.folderIconBox}>
                              <Text style={projectsStyles.folderIcon}>📂</Text>
                            </View>
                            <Text style={projectsStyles.projectName}>{p.name}</Text>
                          </View>
                          <View style={projectsStyles.cardActions}>
                            <Pressable
                              style={projectsStyles.iconBtn}
                              onPress={() => {
                                setEditProjectId(p.id);
                                setEditProjectName(p.name);
                                setEditProjectLink(p.linkUrl || "");
                                setEditProjectDescription(p.description || "");
                                setEditProjectModalOpen(true);
                              }}
                            >
                              <Text style={projectsStyles.iconBtnText}>✏️</Text>
                            </Pressable>
                            <Pressable
                              style={[projectsStyles.iconBtn, projectsStyles.iconBtnDanger]}
                              onPress={() => {
                                Alert.alert(
                                  "Delete Project",
                                  `Are you sure you want to delete "${p.name}"? This action cannot be undone.`,
                                  [
                                    { text: "Cancel", style: "cancel" },
                                    {
                                      text: "Delete",
                                      style: "destructive",
                                      onPress: async () => {
                                        try {
                                          await apiDelete(`/api/projects/${p.id}`);
                                          Alert.alert("Success", "Project deleted successfully.");
                                        } catch (e) {
                                          Alert.alert("Error", "Failed to delete project.");
                                        }
                                      }
                                    }
                                  ]
                                );
                              }}
                            >
                              <Text style={projectsStyles.iconBtnText}>🗑️</Text>
                            </Pressable>
                          </View>
                        </View>

                        {/* Description */}
                        <Text style={projectsStyles.projectDescription} numberOfLines={2}>
                          {p.description || "No description"}
                        </Text>

                        {/* Attachment Link */}
                        {p.linkUrl ? (
                          <Pressable
                            style={projectsStyles.attachmentLink}
                            onPress={() => {
                              const u = String(p.linkUrl);
                              void Linking.openURL(u.startsWith("http") ? u : `https://${u}`);
                            }}
                          >
                            <Text style={projectsStyles.attachmentIcon}>🔗</Text>
                            <Text style={projectsStyles.attachmentText} numberOfLines={1}>
                              {p.linkUrl.replace(/^https?:\/\//, "").substring(0, 30)}
                            </Text>
                          </Pressable>
                        ) : Number(p.hasFile) ? (
                          <Pressable
                            style={projectsStyles.attachmentLink}
                            onPress={() => void downloadProjectFile(p.id, p.fileName || `${p.name}_file`)}
                          >
                            <Text style={projectsStyles.attachmentIcon}>📎</Text>
                            <Text style={projectsStyles.attachmentText} numberOfLines={1}>
                              {p.fileName || "Download attachment"}
                            </Text>
                          </Pressable>
                        ) : null}

                        {/* People on this project */}
                        <View style={projectsStyles.peopleSection}>
                          <View style={projectsStyles.peopleHeader}>
                            <Text style={projectsStyles.peopleTitle}>People on this project</Text>
                            {p.assignees && p.assignees.length > 0 && (
                              <Pressable onPress={() => setViewProjectPeople(p)}>
                                <Text style={projectsStyles.viewAllLink}>View all</Text>
                              </Pressable>
                            )}
                          </View>
                          {p.assignees && p.assignees.length > 0 ? (
                            <View style={projectsStyles.avatarsRow}>
                              {p.assignees.slice(0, 5).map((member, idx) => (
                                <View
                                  key={member.id}
                                  style={[
                                    projectsStyles.avatarCircle,
                                    { backgroundColor: getAvatarColor(idx), marginLeft: idx > 0 ? -10 : 0, zIndex: 5 - idx },
                                  ]}
                                >
                                  {member.avatarUrl ? (
                                    <Image source={{ uri: member.avatarUrl }} style={projectsStyles.avatarImage} />
                                  ) : (
                                    <Text style={projectsStyles.avatarText}>
                                      {(member.name || member.email).slice(0, 2).toUpperCase()}
                                    </Text>
                                  )}
                                </View>
                              ))}
                              {p.assignees.length > 5 && (
                                <View style={[projectsStyles.avatarCircle, { backgroundColor: "#374151", marginLeft: -10 }]}>
                                  <Text style={projectsStyles.avatarText}>+{p.assignees.length - 5}</Text>
                                </View>
                              )}
                            </View>
                          ) : (
                            <Text style={projectsStyles.noPeopleText}>No people assigned yet</Text>
                          )}
                        </View>

                        {/* Card Footer */}
                        <View style={projectsStyles.cardFooter}>
                          <Text style={projectsStyles.createdDate}>Created {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : new Date().toLocaleDateString()}</Text>
                          <View style={projectsStyles.statusBadge}>
                            <Text style={projectsStyles.statusBadgeText}>ACTIVE</Text>
                          </View>
                        </View>
                      </View>
                    ))
                )}
              </View>

              <View style={{ height: 40 }} />
            </ScrollView>
          ) : null
        }

        {
          tab === "assign" ? (
            <ScrollView style={assignStyles.container} showsVerticalScrollIndicator={false}>
              {/* Header */}
              <View style={assignStyles.header}>
                <View style={assignStyles.headerIcon}>
                  <Text style={assignStyles.headerIconText}>+</Text>
                </View>
                <View style={assignStyles.headerText}>
                  <Text style={assignStyles.headerTitle}>Assign a Task</Text>
                  <Text style={assignStyles.headerSubtitle}>Create and assign tasks to team members</Text>
                </View>
              </View>

              {/* Task Details Section */}
              <View style={assignStyles.section}>
                <View style={assignStyles.sectionHeader}>
                  <Text style={assignStyles.sectionIcon}>📝</Text>
                  <Text style={assignStyles.sectionTitle}>Task Details</Text>
                </View>

                <View style={assignStyles.inputGroup}>
                  <TextInput
                    style={assignStyles.input}
                    value={title}
                    onChangeText={setTitle}
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    placeholder="Task title"
                  />
                </View>

                <View style={assignStyles.inputGroup}>
                  <TextInput
                    style={[assignStyles.input, assignStyles.textArea]}
                    value={description}
                    onChangeText={setDescription}
                    multiline
                    numberOfLines={4}
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    placeholder="Task details (optional)"
                  />
                </View>
              </View>

              {/* Assignment Section */}
              <View style={assignStyles.section}>
                <View style={assignStyles.sectionHeader}>
                  <Text style={assignStyles.sectionIcon}>👥</Text>
                  <Text style={assignStyles.sectionTitle}>Assignment</Text>
                </View>

                <View style={assignStyles.rowInputs}>
                  <View style={assignStyles.halfInput}>
                    <Text style={assignStyles.inputLabel}>Primary Assignee</Text>
                    <Pressable
                      style={({ pressed }) => [
                        assignStyles.selectBtn,
                        pressed && { opacity: 0.8 },
                      ]}
                      onPress={() => setAssignToOpen(true)}
                    >
                      <Text style={assignStyles.selectText} numberOfLines={1}>
                        {assignSelectedUserIds.length === 0
                          ? "Choose user..."
                          : primaryAssignee?.name || primaryAssignee?.email || "1 user"}
                      </Text>
                      <Text style={assignStyles.selectChevron}>▼</Text>
                    </Pressable>
                  </View>

                  <View style={assignStyles.halfInput}>
                    <Text style={assignStyles.inputLabel}>Shared With</Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable
                        style={({ pressed }) => [
                          assignStyles.selectBtn,
                          { flex: 1 },
                          pressed && { opacity: 0.8 },
                        ]}
                        onPress={() => setAssignToOpen(true)}
                      >
                        <Text style={assignStyles.selectText} numberOfLines={1}>
                          {assignSelectedUserIds.length <= 1
                            ? "Add users..."
                            : `${assignSelectedUserIds.length - 1} shared`}
                        </Text>
                        <Text style={assignStyles.selectChevron}>▼</Text>
                      </Pressable>

                      <TouchableOpacity
                        style={{
                          backgroundColor: '#3B82F6',
                          paddingHorizontal: 12,
                          borderRadius: 12,
                          justifyContent: 'center'
                        }}
                        onPress={() => {
                          if (me?.id && !assignSelectedUserIds.includes(String(me.id))) {
                            setAssignSelectedUserIds(prev => [...prev, String(me.id)]);
                          }
                        }}
                      >
                        <Text style={{ color: 'white', fontWeight: 'bold' }}>Add</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>

                <View style={[assignStyles.inputGroup, { marginTop: 16 }]}>
                  <Text style={assignStyles.inputLabel}>Projects</Text>
                  <Pressable
                    style={({ pressed }) => [
                      assignStyles.selectBtn,
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={() => setAssignProjectOpen(true)}
                  >
                    <Text style={assignStyles.selectText} numberOfLines={1}>
                      {assignProjectId
                        ? projects.find((p) => p.id === assignProjectId)?.name ?? "Project"
                        : "No project"}
                    </Text>
                    <Text style={assignStyles.selectChevron}>▼</Text>
                  </Pressable>
                </View>

                {assignSelectedUserIds.length === 0 && users.length === 0 && (
                  <Text style={assignStyles.helperText}>No users loaded. Check Accounts / API access.</Text>
                )}
              </View>

              {/* Schedule & Priority Section */}
              <View style={assignStyles.section}>
                <View style={assignStyles.sectionHeader}>
                  <Text style={assignStyles.sectionIcon}>⏰</Text>
                  <Text style={assignStyles.sectionTitle}>Schedule & Priority</Text>
                </View>
                {startDate && dueDate && startDate > dueDate && (
                  <Text style={{ color: "#ef4444", fontSize: 12, marginBottom: 8 }}>
                    Start date must be before due date
                  </Text>
                )}

                <View style={assignStyles.rowInputs}>
                  <View style={assignStyles.thirdInput}>
                    <Pressable
                      style={({ pressed }) => [
                        assignStyles.dateBtn,
                        pressed && { opacity: 0.8 },
                      ]}
                      onPress={() => setStartPickerOpen(true)}
                    >
                      <Text style={assignStyles.dateIcon}>📅</Text>
                      <Text style={assignStyles.dateText} numberOfLines={1}>
                        {startDate ? startDate.toLocaleDateString() : "mm/dd/yyyy"}
                      </Text>
                    </Pressable>
                  </View>

                  <View style={assignStyles.thirdInput}>
                    <Pressable
                      style={({ pressed }) => [
                        assignStyles.dateBtn,
                        pressed && { opacity: 0.8 },
                      ]}
                      onPress={() => setDuePickerOpen(true)}
                    >
                      <Text style={assignStyles.dateIcon}>⏰</Text>
                      <Text style={assignStyles.dateText} numberOfLines={1}>
                        {dueDate ? dueDate.toLocaleDateString() : "mm/dd/yyyy"}
                      </Text>
                    </Pressable>
                  </View>

                  <View style={assignStyles.thirdInput}>
                    <Pressable
                      style={({ pressed }) => [
                        assignStyles.selectBtn,
                        pressed && { opacity: 0.8 },
                      ]}
                      onPress={() => setPriorityOpen(true)}
                    >
                      <Text style={assignStyles.selectIcon}>⚡</Text>
                      <Text style={assignStyles.selectText} numberOfLines={1}>
                        {priority.charAt(0).toUpperCase() + priority.slice(1).replace("_", " ")}
                      </Text>
                      <Text style={assignStyles.selectChevron}>▼</Text>
                    </Pressable>
                  </View>
                </View>
              </View>

              {/* Subtasks / Checklist Section */}
              <View style={assignStyles.section}>
                <View style={assignStyles.sectionHeader}>
                  <Text style={assignStyles.sectionIcon}>☑️</Text>
                  <Text style={assignStyles.sectionTitle}>Subtasks / Checklist</Text>
                </View>
                <TextInput
                  style={[assignStyles.input, assignStyles.textArea]}
                  value={checklistRaw}
                  onChangeText={setChecklistRaw}
                  multiline
                  numberOfLines={5}
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  placeholder="Enter subtasks, one per line: - Prepare report - Submit to manager - Review feedback"
                />
              </View>

              {/* Attachments Section */}
              <View style={assignStyles.section}>
                <View style={assignStyles.sectionHeader}>
                  <Text style={assignStyles.sectionIcon}>📎</Text>
                  <Text style={assignStyles.sectionTitle}>Attachments</Text>
                </View>

                <View style={assignStyles.attachmentBox}>
                  <Text style={assignStyles.attachmentLabel}>Main task attachments</Text>
                  <Pressable
                    style={({ pressed }) => [
                      assignStyles.filePickerBtn,
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={async () => {
                      const res = await DocumentPicker.getDocumentAsync({
                        multiple: true,
                        type: "*/*",
                        copyToCacheDirectory: true,
                      });
                      if (res.canceled) return;
                      const next = res.assets.map((a) => ({
                        name: a.name,
                        uri: a.uri,
                        mimeType: a.mimeType,
                        size: a.size,
                      }));
                      setPickedFiles((prev) => [...prev, ...next].slice(0, 5));
                    }}
                  >
                    <Text style={assignStyles.filePickerText}>Choose Files</Text>
                    <Text style={assignStyles.filePickerSubtext}>
                      {pickedFiles.length ? `${pickedFiles.length} file(s) selected` : "No file chosen"}
                    </Text>
                  </Pressable>
                  <Text style={assignStyles.attachmentHint}>Max 5 files for main task</Text>
                </View>

                {pickedFiles.length > 0 && (
                  <View style={assignStyles.fileChips}>
                    {pickedFiles.map((f, idx) => (
                      <View key={idx} style={assignStyles.fileChip}>
                        <Text style={assignStyles.fileChipText} numberOfLines={1}>
                          📎 {f.name}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>

              {/* Main Action Button */}
              <Pressable
                style={({ pressed }) => [
                  assignStyles.mainBtn,
                  pressed && { opacity: 0.9 },
                  (loading || uploading) && { opacity: 0.5 },
                ]}
                disabled={loading || uploading}
                onPress={async () => {
                  if (!title.trim())
                    return Alert.alert("Missing title", "Please enter a task title.");
                  if (assignSelectedUserIds.length === 0)
                    return Alert.alert("Missing user", "Please select at least one user.");

                  try {
                    setLoading(true);
                    setUploading(true);
                    const startMs = startDate ? startDate.getTime() : null;
                    const dueMs = dueDate ? dueDate.getTime() : null;
                    const checklist = checklistRaw
                      .split(/\r?\n/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .slice(0, 50)
                      .map((text) => ({ text, done: false }));

                    const payload = {
                      title: title.trim(),
                      description: description.trim(),
                      assigned_to: primaryAssignee ? Number(primaryAssignee.id) : 0,
                      status: "pending",
                      priority,
                      progress: Math.max(0, Math.min(100, progress)),
                      start_date: startMs,
                      due_date: dueMs,
                      department,
                      ...(assignProjectId
                        ? { project_id: Number(assignProjectId) }
                        : {}),
                      shared_with: sharedUsers
                        .map((u) => Number(u.id))
                        .filter((n) => Number.isFinite(n) && n > 0),
                      checklist,
                    };

                    const created = await apiPost<{ id: number }>(
                      "/api/tasks",
                      payload,
                    );

                    if (pickedFiles.length) {
                      for (const f of pickedFiles.slice(0, 5)) {
                        const fd = new FormData();
                        fd.append("taskId", String(created.id));
                        fd.append("file", {
                          uri: f.uri,
                          name: f.name,
                          type: f.mimeType || "application/octet-stream",
                        } as any);
                        await requestMultipart<{ id: number }>("/api/files", fd);
                      }
                    }
                    await AsyncStorage.setItem(
                      LAST_ASSIGN_KEY,
                      JSON.stringify({
                        assignSelectedUserIds,
                        projectId:
                          assignProjectId === "" ? "" : Number(assignProjectId),
                        priority,
                        startDate: startDate ? startDate.toISOString() : "",
                        dueDate: dueDate ? dueDate.toISOString() : "",
                        department,
                      }),
                    );
                    setTitle("");
                    setDescription("");
                    setStartDate(null);
                    setDueDate(null);
                    setPriority("medium");
                    setDepartment("hyper_access");
                    setChecklistRaw("");
                    setPickedFiles([]);
                    setAssignSelectedUserIds([]);
                    setAssignProjectId("");
                    Alert.alert("Success", "Task assigned.");
                  } catch (e) {
                    if (isLikelyOfflineError(e)) {
                      const startMs = startDate ? startDate.getTime() : null;
                      const dueMs = dueDate ? dueDate.getTime() : null;
                      const checklist = checklistRaw
                        .split(/\r?\n/)
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .slice(0, 50)
                        .map((text) => ({ text, done: false }));

                      const payload = {
                        title: title.trim(),
                        description: description.trim(),
                        assigned_to: primaryAssignee ? Number(primaryAssignee.id) : 0,
                        status: "pending",
                        priority,
                        progress: Math.max(0, Math.min(100, progress)),
                        start_date: startMs,
                        due_date: dueMs,
                        department,
                        ...(assignProjectId
                          ? { project_id: Number(assignProjectId) }
                          : {}),
                        shared_with: sharedUsers
                          .map((u) => Number(u.id))
                          .filter((n) => Number.isFinite(n) && n > 0),
                        checklist,
                      };

                      const q = await loadAssignQueue();
                      q.push({
                        id: `${Date.now()}_${Math.random().toString(16).slice(2)}`,
                        createdAt: Date.now(),
                        payload,
                      });
                      await saveAssignQueue(q);

                      // Attachments cannot be queued reliably offline
                      setPickedFiles([]);
                      setTitle("");
                      setDescription("");
                      setStartDate(null);
                      setDueDate(null);
                      setPriority("medium");
                      setDepartment("hyper_access");
                      setChecklistRaw("");

                      Alert.alert(
                        "Offline",
                        "Task queued and will be sent when you're back online. Re-attach files after it syncs.",
                      );
                      return;
                    }

                    Alert.alert(
                      "Assign failed",
                      e instanceof Error ? e.message : "Unknown error",
                    );
                  } finally {
                    setUploading(false);
                    setLoading(false);
                  }
                }}
              >
                <Text style={assignStyles.mainBtnIcon}>+</Text>
                <Text style={assignStyles.mainBtnText}>
                  {loading || uploading ? "Uploading..." : "Assign Task"}
                </Text>
              </Pressable>

              {/* Secondary Buttons */}
              <View style={assignStyles.secondaryButtons}>
                <Pressable
                  style={({ pressed }) => [
                    assignStyles.secondaryBtn,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={async () => {
                    // Save current assignment as template and reset form
                    if (primaryAssignee) {
                      await AsyncStorage.setItem(
                        LAST_ASSIGN_KEY,
                        JSON.stringify({
                          assignSelectedUserIds,
                          projectId:
                            assignProjectId === "" ? "" : Number(assignProjectId),
                          priority,
                          startDate: startDate ? startDate.toISOString() : "",
                          dueDate: dueDate ? dueDate.toISOString() : "",
                          department,
                        }),
                      );
                    }
                    // Reset form
                    setTitle("");
                    setDescription("");
                    setStartDate(null);
                    setDueDate(null);
                    setPriority("medium");
                    setDepartment("hyper_access");
                    setChecklistRaw("");
                    setPickedFiles([]);
                    setAssignSelectedUserIds([]);
                    setAssignProjectId("");
                    // Reset all fields including assign selection
                  }}
                >
                  <Text style={assignStyles.secondaryBtnText}>Assign Another</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    assignStyles.secondaryBtn,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => {
                    setTitle("");
                    setDescription("");
                    setAssignSelectedUserIds([]);
                    setStartDate(null);
                    setDueDate(null);
                    setPriority("medium");
                    setDepartment("hyper_access");
                    setChecklistRaw("");
                    setPickedFiles([]);
                    setAssignProjectId("");
                  }}
                >
                  <Text style={assignStyles.secondaryBtnText}>Reset form</Text>
                </Pressable>
              </View>

              {/* Preview Section */}
              <View style={assignStyles.section}>
                <Text style={assignStyles.previewLabel}>Preview (how users will see this task)</Text>
                {(() => {
                  const previewSubtasks = checklistRaw
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .slice(0, 50);
                  const hasContent = title.trim() || description.trim() || previewSubtasks.length > 0;
                  if (!hasContent) {
                    return (
                      <View style={assignStyles.previewEmpty}>
                        <Text style={assignStyles.previewEmptyText}>
                          Fill in the form above to see a preview
                        </Text>
                      </View>
                    );
                  }
                  return (
                    <View style={assignStyles.previewCard}>
                      <View style={assignStyles.previewHeader}>
                        <Text style={assignStyles.previewDept}>{department.replace("_", " ")}</Text>
                        <View style={assignStyles.previewBadge}>
                          <Text style={assignStyles.previewBadgeText}>Assigned</Text>
                        </View>
                      </View>
                      <Text style={assignStyles.previewTitle}>{title.trim() || "Untitled Task"}</Text>
                      {description.trim() ? (
                        <Text style={assignStyles.previewDesc} numberOfLines={2}>
                          {description}
                        </Text>
                      ) : null}
                      {dueDate ? (
                        <Text style={assignStyles.previewDue}>
                          📅 Due {dueDate.toLocaleDateString()}
                        </Text>
                      ) : null}
                      <View style={assignStyles.previewProgressTrack}>
                        <View style={[assignStyles.previewProgressFill, { width: "0%" }]} />
                      </View>
                      <Text style={assignStyles.previewProgressText}>Progress 0%</Text>
                      {previewSubtasks.length > 0 && (
                        <View style={assignStyles.previewSubtasks}>
                          <Text style={assignStyles.previewSubtasksTitle}>Subtasks</Text>
                          {previewSubtasks.map((text, idx) => (
                            <View key={idx} style={assignStyles.previewSubtaskItem}>
                              <Text style={assignStyles.previewCheckbox}>☐</Text>
                              <Text style={assignStyles.previewSubtaskText}>{text}</Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  );
                })()}
              </View>

              <View style={{ height: 40 }} />
            </ScrollView>
          ) : null
        }

        <DarkSelectModal
          visible={tasksPriorityFilterOpen}
          title="Priority"
          options={tasksPriorityFilterOptions}
          selectedValue={tasksPriorityFilter}
          onClose={() => setTasksPriorityFilterOpen(false)}
          onSelect={(v) => {
            setTasksPriorityFilter(v as any);
            setTasksPriorityFilterOpen(false);
          }}
        />

        {
          tab === "users" ? (
            <ScrollView style={accountsStyles.container} showsVerticalScrollIndicator={false}>
              {/* Header */}
              <View style={accountsStyles.header}>
                <View>
                  <Text style={accountsStyles.title}>Accounts</Text>
                  <Text style={accountsStyles.subtitle}>Manage user access, approvals, and account status.</Text>
                </View>
              </View>

              {/* Filters Row */}
              <View style={accountsStyles.filtersRow}>
                <Pressable
                  style={({ pressed }) => [
                    accountsStyles.filterBtn,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => setAccountsFilterModalOpen(true)}
                >
                  <Text style={accountsStyles.filterBtnText}>
                    {accountsFilter === "all" ? "All Users" :
                      accountsFilter === "approved" ? "Approved" :
                        accountsFilter === "pending" ? "Pending" :
                          accountsFilter === "rejected" ? "Rejected" : "Deleted"}
                  </Text>
                  <Text style={accountsStyles.filterBtnIcon}>▼</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    accountsStyles.filterBtn,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => setAccountsPresenceModalOpen(true)}
                >
                  <Text style={accountsStyles.filterBtnText}>
                    {accountsPresenceFilter === "all" ? "All presence" :
                      accountsPresenceFilter === "online" ? "Online" : "Offline"}
                  </Text>
                  <Text style={accountsStyles.filterBtnIcon}>▼</Text>
                </Pressable>
                <View style={accountsStyles.countBadge}>
                  <Text style={accountsStyles.countText}>{filteredAccounts.length} users</Text>
                </View>
              </View>

              {/* User Cards */}
              <View style={accountsStyles.cardsContainer}>
                {filteredAccounts.length > 0 ? (
                  filteredAccounts.map((u) => {
                    // Determine status badge styles
                    const getStatusBadge = () => {
                      if (u.status === "pending") return { style: accountsStyles.pendingBadge, textStyle: accountsStyles.pendingText, text: "PENDING" };
                      if (u.status === "rejected") return { style: accountsStyles.rejectedBadge, textStyle: accountsStyles.rejectedText, text: "REJECTED" };
                      if (u.status === "deleted") return { style: accountsStyles.deletedBadge, textStyle: accountsStyles.deletedText, text: "DELETED" };
                      return { style: accountsStyles.approvedBadge, textStyle: accountsStyles.approvedText, text: "APPROVED" };
                    };
                    const statusBadge = getStatusBadge();
                    const isDeleted = u.status === "deleted";

                    return (
                      <View key={u.id} style={[accountsStyles.userCard, isDeleted && accountsStyles.deletedCard]}>
                        <View style={accountsStyles.userCardLeft}>
                          {/* Avatar */}
                          <View style={[accountsStyles.avatarContainer, isDeleted && accountsStyles.deletedAvatar]}>
                            {u.avatarUrl ? (
                              <Image
                                source={{ uri: getFullAvatarUrl(u.avatarUrl) || undefined }}
                                style={[accountsStyles.avatar, isDeleted && { opacity: 0.4 }]}
                              />
                            ) : (
                              <View style={[accountsStyles.avatarPlaceholder, isDeleted && accountsStyles.deletedAvatarPlaceholder]}>
                                <Text style={[accountsStyles.avatarLetter, isDeleted && { opacity: 0.4 }]}>
                                  {(u.name || u.email || "?").charAt(0).toUpperCase()}
                                </Text>
                              </View>
                            )}
                          </View>

                          {/* User Info */}
                          <View style={accountsStyles.userInfo}>
                            <View style={accountsStyles.userNameRow}>
                              <Text style={[accountsStyles.userEmail, isDeleted && accountsStyles.cardDeletedText]}>{u.email}</Text>
                              {/* Status Badges */}
                              <View style={accountsStyles.badgesRow}>
                                <View style={[accountsStyles.badge, statusBadge.style]}>
                                  <Text style={[accountsStyles.badgeText, statusBadge.textStyle]}>{statusBadge.text}</Text>
                                </View>
                                {u.status !== "deleted" && (
                                  isUserOnline(u) ? (
                                    <View style={[accountsStyles.badge, accountsStyles.onlineBadge]}>
                                      <Text style={[accountsStyles.badgeText, accountsStyles.onlineText]}>ONLINE</Text>
                                    </View>
                                  ) : (
                                    <View style={[accountsStyles.badge, accountsStyles.offlineBadge]}>
                                      <Text style={[accountsStyles.badgeText, accountsStyles.offlineText]}>OFFLINE</Text>
                                    </View>
                                  )
                                )}
                                {u.role === "admin" && (
                                  <View style={[accountsStyles.badge, accountsStyles.adminBadge]}>
                                    <Text style={[accountsStyles.badgeText, accountsStyles.adminText]}>ADMIN</Text>
                                  </View>
                                )}
                                {u.role === "manager" && (
                                  <View style={[accountsStyles.badge, accountsStyles.managerBadge]}>
                                    <Text style={[accountsStyles.badgeText, accountsStyles.managerText]}>MANAGER</Text>
                                  </View>
                                )}
                                {u.role === "user" && (
                                  <View style={[accountsStyles.badge, accountsStyles.userBadge]}>
                                    <Text style={[accountsStyles.badgeText, accountsStyles.userText]}>USER</Text>
                                  </View>
                                )}
                              </View>
                            </View>
                            <Text style={[accountsStyles.userMeta, isDeleted && accountsStyles.deletedMeta]}>
                              {u.email} • ID: {u.id}
                            </Text>
                          </View>
                        </View>

                        {/* Actions - Different based on status */}
                        <View style={accountsStyles.actionsRow}>
                          {u.status === "pending" ? (
                            <>
                              {/* Approve Button */}
                              <Pressable
                                style={({ pressed }) => [
                                  accountsStyles.actionBtn,
                                  accountsStyles.approveBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                                onPress={async () => {
                                  try {
                                    await apiPatch(`/api/admin/users/${u.id}`, { action: "approve" });
                                    Alert.alert("Success", "User approved successfully.");
                                  } catch (e) {
                                    const msg = e instanceof Error ? e.message : "Unknown error";
                                    if (msg === "OFFLINE_QUEUED") {
                                      Alert.alert("Offline", "Approve queued and will sync when you're back online.");
                                    } else {
                                      Alert.alert("Approve failed", msg);
                                    }
                                  }
                                }}
                              >
                                <Text style={accountsStyles.approveBtnText}>✓ Approve</Text>
                              </Pressable>
                              {/* Reject Button */}
                              <Pressable
                                style={({ pressed }) => [
                                  accountsStyles.actionBtn,
                                  accountsStyles.rejectBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                                onPress={async () => {
                                  Alert.alert("Reject User", "Reject this user? They will not be able to log in.", [
                                    { text: "Cancel", style: "cancel" },
                                    {
                                      text: "Reject",
                                      style: "destructive",
                                      onPress: async () => {
                                        try {
                                          await apiPatch(`/api/admin/users/${u.id}`, { action: "reject" });
                                          Alert.alert("Success", "User rejected.");
                                        } catch (e) {
                                          const msg = e instanceof Error ? e.message : "Unknown error";
                                          if (msg === "OFFLINE_QUEUED") {
                                            Alert.alert("Offline", "Reject queued and will sync when you're back online.");
                                          } else {
                                            Alert.alert("Reject failed", msg);
                                          }
                                        }
                                      },
                                    },
                                  ]);
                                }}
                              >
                                <Text style={accountsStyles.rejectBtnText}>✕ Reject</Text>
                              </Pressable>
                              <Pressable
                                style={({ pressed }) => [
                                  accountsStyles.actionBtn,
                                  accountsStyles.viewBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                                onPress={() => setViewUserProfile(u)}
                              >
                                <Text style={accountsStyles.viewBtnText}>View Profile</Text>
                              </Pressable>
                            </>
                          ) : u.status === "deleted" ? (
                            <>
                              {/* Restore Button for deleted users */}
                              <Pressable
                                style={({ pressed }) => [
                                  accountsStyles.actionBtn,
                                  accountsStyles.restoreBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                                onPress={async () => {
                                  Alert.alert("Restore User", "Restore this user account? They will be able to log in again.", [
                                    { text: "Cancel", style: "cancel" },
                                    {
                                      text: "Restore",
                                      style: "default",
                                      onPress: async () => {
                                        try {
                                          await apiPatch(`/api/admin/users/${u.id}`, { action: "restore" });
                                          Alert.alert("Success", "User account restored.");
                                        } catch (e) {
                                          const msg = e instanceof Error ? e.message : "Unknown error";
                                          if (msg === "OFFLINE_QUEUED") {
                                            Alert.alert("Offline", "Restore queued and will sync when you're back online.");
                                          } else {
                                            Alert.alert("Restore failed", msg);
                                          }
                                        }
                                      },
                                    },
                                  ]);
                                }}
                              >
                                <Text style={accountsStyles.restoreBtnText}>↻ Restore</Text>
                              </Pressable>
                              <Pressable
                                style={({ pressed }) => [
                                  accountsStyles.actionBtn,
                                  accountsStyles.viewBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                                onPress={() => setViewUserProfile(u)}
                              >
                                <Text style={accountsStyles.viewBtnText}>View Profile</Text>
                              </Pressable>
                            </>
                          ) : (
                            <>
                              <Pressable
                                style={({ pressed }) => [
                                  accountsStyles.actionBtn,
                                  accountsStyles.viewBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                                onPress={() => setViewUserProfile(u)}
                              >
                                <Text style={accountsStyles.viewBtnText}>View Profile</Text>
                              </Pressable>
                              <Pressable
                                style={({ pressed }) => [
                                  accountsStyles.actionBtn,
                                  accountsStyles.deleteBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                                onPress={async () => {
                                  Alert.alert("Delete User", "Soft-delete this user? You can restore them later.", [
                                    { text: "Cancel", style: "cancel" },
                                    {
                                      text: "Delete",
                                      style: "destructive",
                                      onPress: async () => {
                                        try {
                                          await apiDelete(`/api/admin/users/${u.id}`);
                                          Alert.alert("Success", "User removed.");
                                        } catch (e) {
                                          const msg = e instanceof Error ? e.message : "Unknown error";
                                          if (msg === "OFFLINE_QUEUED") {
                                            Alert.alert("Offline", "Delete queued and will sync when you're back online.");
                                          } else {
                                            Alert.alert("Delete failed", msg);
                                          }
                                        }
                                      },
                                    },
                                  ]);
                                }}
                              >
                                <Text style={accountsStyles.deleteBtnText}>Delete</Text>
                              </Pressable>
                            </>
                          )}
                        </View>
                      </View>
                    );
                  })
                ) : (
                  <View style={accountsStyles.emptyState}>
                    <Text style={accountsStyles.emptyText}>No users found.</Text>
                    <Text style={accountsStyles.emptySubtext}>
                      {accounts.length === 0 ? "Loading users..." : "Try adjusting your filters."}
                    </Text>
                  </View>
                )}
              </View>
            </ScrollView>
          ) : null
        }

        {/* User Profile Modal */}
        {
          viewUserProfile && (
            <View style={styles.modalBackdrop}>
              <View style={styles.modalCard}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 12,
                  }}
                >
                  <Text style={{ color: "white", fontSize: 16, fontWeight: "800" }}>
                    User Profile
                  </Text>
                  <Pressable
                    style={({ pressed }) => [
                      styles.pill,
                      pressed && { opacity: 0.9 },
                    ]}
                    onPress={() => setViewUserProfile(null)}
                  >
                    <Text style={styles.pillText}>Close</Text>
                  </Pressable>
                </View>

                {/* Profile Picture */}
                <View style={{ alignItems: "center", marginBottom: 16 }}>
                  {viewUserProfile.avatarUrl ? (
                    <Image
                      source={{
                        uri:
                          getFullAvatarUrl(viewUserProfile.avatarUrl) || undefined,
                      }}
                      style={{
                        width: 80,
                        height: 80,
                        borderRadius: 40,
                        borderWidth: 2,
                        borderColor: "rgba(255,255,255,0.2)",
                      }}
                    />
                  ) : (
                    <View
                      style={{
                        width: 80,
                        height: 80,
                        borderRadius: 40,
                        backgroundColor: "rgba(255,255,255,0.1)",
                        alignItems: "center",
                        justifyContent: "center",
                        borderWidth: 2,
                        borderColor: "rgba(255,255,255,0.2)",
                      }}
                    >
                      <Text style={{ fontSize: 32 }}>👤</Text>
                    </View>
                  )}
                </View>

                <View style={{ gap: 10 }}>
                  <View>
                    <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                      Email
                    </Text>
                    <Text style={{ color: "white", fontWeight: "700" }}>
                      {viewUserProfile.email}
                    </Text>
                  </View>
                  <View>
                    <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                      Role
                    </Text>
                    <Text style={{ color: "white", fontWeight: "700" }}>
                      {viewUserProfile.role || "—"}
                    </Text>
                  </View>
                  <View>
                    <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                      Department
                    </Text>
                    <Text style={{ color: "white", fontWeight: "700" }}>
                      {viewUserProfile.department || "—"}
                    </Text>
                  </View>
                  <View>
                    <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                      Name
                    </Text>
                    <Text style={{ color: "white", fontWeight: "700" }}>
                      {viewUserProfile.name || "—"}
                    </Text>
                  </View>
                  <View>
                    <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                      Age
                    </Text>
                    <Text style={{ color: "white", fontWeight: "700" }}>
                      {viewUserProfile.age || "—"}
                    </Text>
                  </View>
                  <View>
                    <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                      Bio
                    </Text>
                    <Text style={{ color: "white", fontWeight: "700" }}>
                      {viewUserProfile.bio || "—"}
                    </Text>
                  </View>
                  <View>
                    <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                      User ID
                    </Text>
                    <Text style={{ color: "white", fontWeight: "700" }}>
                      {viewUserProfile.id}
                    </Text>
                  </View>
                </View>
              </View>
            </View>
          )
        }

        {
          (tab === "notifications" || tab === "settings" || tab === "profile") ? (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={styles.containerContent}
              keyboardShouldPersistTaps="handled"
            >
              {tab === "notifications" && renderNotifications()}
              {tab === "settings" ? <AdminSettingsPanel /> : null}
              {tab === "profile" && renderProfile()}
            </ScrollView>
          ) : null
        }

        {tab === "bulletin" ? <BulletinBoardScreen isAdmin={true} /> : null}

        {
          tab === "confessions" ? (
            <ConfessionChatScreen isAdmin={true} userId={me?.id} />
          ) : null
        }

        {tab === "community_polls" ? <CommunityPollsScreen isAdmin={true} /> : null}

        {/* Work Overview - Full Web-Style Mobile View */}
        {
          ["all_open", "recently_created", "latest_activity", "overdue", "shared_with_users", "shared_with_me"].includes(tab) ? (
            <View style={workOverviewStyles.container}>
              {/* Header with Breadcrumb */}
              <View style={workOverviewStyles.headerRow}>
                <View>
                  <View style={workOverviewStyles.breadcrumb}>
                    <Text style={workOverviewStyles.breadcrumbMain}>Work Overview</Text>
                    <Text style={workOverviewStyles.breadcrumbDivider}>›</Text>
                    <Text style={workOverviewStyles.breadcrumbSub}>
                      {tab === "all_open" ? "All Open" :
                        tab === "recently_created" ? "Recently Created" :
                          tab === "latest_activity" ? "Latest Activity" :
                            tab === "overdue" ? "Overdue" :
                              tab === "shared_with_users" ? "Shared with Users" : "Shared with Me"}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Top Actions - Baseline and Filter */}
              <View style={workOverviewStyles.topActionsRow}>
                <Pressable style={workOverviewStyles.baselineBtn} onPress={() => setBaselineModalOpen(true)}>
                  <Text style={workOverviewStyles.baselineIcon}>⏱️</Text>
                  <Text style={workOverviewStyles.baselineText}>Baseline: None</Text>
                  <Text style={workOverviewStyles.baselineIcon}>▼</Text>
                </Pressable>
                <Pressable style={workOverviewStyles.filterActionBtn} onPress={() => setWorkOverviewAdvancedFilterOpen(true)}>
                  <Text style={workOverviewStyles.filterActionIcon}>🔽</Text>
                  <Text style={workOverviewStyles.filterActionText}>Filter</Text>
                </Pressable>
              </View>

              {/* Search Row - Full Width */}
              <View style={workOverviewStyles.searchRow}>
                <View style={workOverviewStyles.searchBoxFull}>
                  <TextInput
                    style={workOverviewStyles.searchInputFull}
                    placeholder="Filter by text"
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    value={workOverviewSearch}
                    onChangeText={setWorkOverviewSearch}
                  />
                  <Text style={workOverviewStyles.searchIconRight}>🔍</Text>
                </View>
              </View>

              {/* Filter Row - Project and Status */}
              <View style={workOverviewStyles.filterRow}>
                <Pressable
                  style={({ pressed }) => [
                    workOverviewStyles.filterBtn,
                    workOverviewStyles.filterBtnFlex,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => setWorkOverviewProjectModalOpen(true)}
                >
                  <Text style={workOverviewStyles.filterBtnLabel}>Project Filter:</Text>
                  <Text style={workOverviewStyles.filterBtnValue} numberOfLines={1}>
                    {workOverviewProjectFilter === "all" ? "All projects" : projects.find(p => p.id === workOverviewProjectFilter)?.name || "Project"}
                  </Text>
                  <Text style={workOverviewStyles.filterBtnIcon}>▼</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    workOverviewStyles.filterBtn,
                    workOverviewStyles.filterBtnFlex,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => setWorkOverviewStatusModalOpen(true)}
                >
                  <Text style={workOverviewStyles.filterBtnLabel}>Status:</Text>
                  <Text style={workOverviewStyles.filterBtnValue} numberOfLines={1}>
                    {workOverviewStatusFilter === "all" ? "All" : workOverviewStatusFilter}
                  </Text>
                  <Text style={workOverviewStyles.filterBtnIcon}>▼</Text>
                </Pressable>
              </View>

              {/* Table Header - All Columns */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={workOverviewStyles.tableContainer}>
                  <View style={workOverviewStyles.tableHeader}>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 50 }]}>ID</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 120 }]}>SUBJECT</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 100 }]}>PROJECT</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 90 }]}>STATUS</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 100 }]}>ASSIGNEE</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 100 }]}>ACCOUNTABLE</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 80 }]}>PRIORITY</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 90 }]}>START DATE</Text>
                    <Text style={[workOverviewStyles.tableHeaderCell, { width: 90 }]}>FINISH DATE</Text>
                  </View>

                  {/* Tasks Table Body */}
                  <ScrollView style={workOverviewStyles.tableBody} showsVerticalScrollIndicator={false}>
                    {(() => {
                      // Filter tasks based on selected tab and filters
                      let filteredTasks = tasks;
                      const now = Date.now();

                      // Apply tab filter
                      switch (tab) {
                        case "all_open":
                          filteredTasks = tasks.filter(t => t.status !== "complete");
                          break;
                        case "recently_created":
                          filteredTasks = tasks.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
                          break;
                        case "latest_activity":
                          filteredTasks = tasks.slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20);
                          break;
                        case "overdue":
                          filteredTasks = tasks.filter(t => t.dueDate && t.dueDate < now && t.status !== "complete");
                          break;
                        case "shared_with_users":
                          filteredTasks = tasks.filter(t => assignSelectedUserIds.some(id => String(t.assignedTo) === String(id)));
                          break;
                        case "shared_with_me":
                          // Match web behavior: admin/manager sees all tasks, regular users see only tasks assigned to or shared with them
                          if (me?.role === "admin" || me?.role === "manager") {
                            filteredTasks = tasks;
                          } else {
                            filteredTasks = tasks.filter(t =>
                              String(t.assignedTo) === String(me?.id) ||
                              (t.sharedWith && t.sharedWith.some(s => String(s.id) === String(me?.id)))
                            );
                          }
                          break;
                      }

                      // Apply search filter
                      if (workOverviewSearch.trim()) {
                        const searchLower = workOverviewSearch.toLowerCase();
                        filteredTasks = filteredTasks.filter(t =>
                          t.title?.toLowerCase().includes(searchLower) ||
                          t.description?.toLowerCase().includes(searchLower)
                        );
                      }

                      // Apply project filter
                      if (workOverviewProjectFilter !== "all") {
                        filteredTasks = filteredTasks.filter(t =>
                          String(t.projectName) === String(workOverviewProjectFilter) ||
                          String(t.department) === String(workOverviewProjectFilter)
                        );
                      }

                      // Apply status filter
                      if (workOverviewStatusFilter !== "all") {
                        filteredTasks = filteredTasks.filter(t => t.status === workOverviewStatusFilter);
                      }

                      if (filteredTasks.length === 0) {
                        return (
                          <View style={workOverviewStyles.emptyRow}>
                            <Text style={workOverviewStyles.emptyText}>No tasks found matching filters.</Text>
                          </View>
                        );
                      }

                      return filteredTasks.map((t, index) => {
                        const isComplete = t.status === "complete";
                        const isApproved = Boolean(t.adminApproved);
                        const accentColor = (PRIORITY_COLORS as any)[t.priority] ?? "#1a73e8";

                        let statusLabel = (STATUS_LABELS as any)[t.status] ?? t.status;
                        let statusColor = (STATUS_COLORS as any)[t.status] ?? "#5f6368";

                        if (isComplete && !isApproved) {
                          statusLabel = "Pending Review";
                          statusColor = "#EAB308"; // Yellow
                        } else if (isComplete && isApproved) {
                          statusLabel = "Complete";
                          statusColor = "#22C55E"; // Green
                        }

                        const assignee = users.find(u => String(u.id) === String(t.assignedTo));
                        const assigneeName = assignee?.email?.split("@")[0] || assignee?.name || "Unassigned";

                        const accName = accountableUser ? userLabel(accountableUser) : "Admin";

                        const projectName = t.projectName || projects.find(p => String(p.id) === String(t.department))?.name || "—";
                        const startDate = t.startDate ? new Date(t.startDate).toLocaleDateString() : "—";
                        const finishDate = t.dueDate ? new Date(t.dueDate).toLocaleDateString() : "—";

                        return (
                          <View
                            key={t.id}
                            style={[
                              workOverviewStyles.tableRow,
                              index % 2 === 0 ? workOverviewStyles.tableRowEven : null,
                            ]}
                          >
                            <View style={[workOverviewStyles.tableCell, { width: 50 }]}>
                              <View style={[workOverviewStyles.idBadge, { backgroundColor: accentColor }]}>
                                <Text style={workOverviewStyles.idText}>{t.id.slice(0, 4)}</Text>
                              </View>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 120 }]}>
                              <View style={workOverviewStyles.cellWithIcon}>
                                <Text style={workOverviewStyles.subjectText} numberOfLines={1}>
                                  {t.title || "Untitled"}
                                </Text>
                                <Pressable
                                  onPress={() => {
                                    // Open full Edit Task modal
                                    setEditTaskId(t.id);
                                    setEditTitle(t.title || "");
                                    setEditDescription(t.description || "");
                                    setEditStatus(t.status);
                                    setEditAssignedTo(String(t.assignedTo ?? ""));
                                    setEditSharedWithIds(t.sharedWith?.map(s => String(s.id)) || []);
                                    setEditStart(t.startDate ? new Date(t.startDate) : null);
                                    setEditDue(t.dueDate ? new Date(t.dueDate) : null);
                                    setEditTaskModalOpen(true);
                                  }}
                                  style={({ pressed }) => [workOverviewStyles.editIconBtn, pressed && { opacity: 0.85 }]}
                                >
                                  <Text style={workOverviewStyles.editIcon}>✎</Text>
                                </Pressable>
                              </View>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 100 }]}>
                              <Text style={workOverviewStyles.projectText} numberOfLines={1}>
                                {projectName}
                              </Text>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 90 }]}>
                              <View style={[workOverviewStyles.statusBadge, { backgroundColor: `${statusColor}20` }]}>
                                <Text style={[workOverviewStyles.statusText, { color: statusColor }]}>
                                  {statusLabel}
                                </Text>
                              </View>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 100 }]}>
                              <Text style={workOverviewStyles.assigneeText} numberOfLines={1}>
                                {assigneeName}
                              </Text>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 100 }]}>
                              <Text style={workOverviewStyles.assigneeText} numberOfLines={1}>
                                {accName}
                              </Text>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 80 }]}>
                              <Text style={[workOverviewStyles.priorityText, { color: accentColor }]} numberOfLines={1}>
                                {t.priority}
                              </Text>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 90 }]}>
                              <Text style={workOverviewStyles.dateText} numberOfLines={1}>
                                {startDate}
                              </Text>
                            </View>
                            <View style={[workOverviewStyles.tableCell, { width: 90 }]}>
                              <Text style={workOverviewStyles.dateText} numberOfLines={1}>
                                {finishDate}
                              </Text>
                            </View>
                          </View>
                        );
                      });
                    })()}
                  </ScrollView>
                </View>
              </ScrollView>

              {/* Pagination Footer */}
              <View style={workOverviewStyles.paginationRow}>
                <Text style={workOverviewStyles.paginationText}>
                  Showing 1 to {Math.min(20, tasks.length)} of {tasks.length} items
                </Text>
                <View style={workOverviewStyles.paginationControls}>
                  <Text style={[workOverviewStyles.paginationBtn, { opacity: 0.5 }]}>Previous</Text>
                  <View style={workOverviewStyles.pageNumber}>
                    <Text style={workOverviewStyles.pageNumberText}>1</Text>
                  </View>
                  <Text style={workOverviewStyles.paginationBtn}>Next</Text>
                </View>
              </View>

            </View>
          ) : null
        }

        {
          tab === "users_tasks" ? (
            <View style={usersTasksStyles.container}>
              {/* Header */}
              <View style={usersTasksStyles.header}>
                <Text style={usersTasksStyles.title}>Users Tasks</Text>
                <Text style={usersTasksStyles.subtitle}>Every assignee's workload: status, progress, files, and timer reports.</Text>
              </View>

              {/* Filters Row */}
              <View style={usersTasksStyles.filterRow}>
                <View style={usersTasksStyles.searchBox}>
                  <Text style={usersTasksStyles.searchIcon}>🔍</Text>
                  <TextInput
                    style={usersTasksStyles.searchInput}
                    placeholder="Filter by task, project, assignee..."
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    value={usersTasksSearch}
                    onChangeText={setUsersTasksSearch}
                  />
                </View>
              </View>

              {/* Filter Dropdowns Row */}
              <View style={usersTasksStyles.dropdownsRow}>
                <Pressable
                  style={({ pressed }) => [
                    usersTasksStyles.filterBtn,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => setUsersTasksStatusModalOpen(true)}
                >
                  <View style={usersTasksStyles.filterBtnContent}>
                    <Text style={usersTasksStyles.filterBtnLabel}>STATUS</Text>
                    <Text style={usersTasksStyles.filterBtnValue}>
                      {usersTasksStatusFilter === "all" ? "All statuses" : usersTasksStatusFilter.replace("_", " ")}
                    </Text>
                  </View>
                  <Text style={usersTasksStyles.filterBtnIcon}>▼</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    usersTasksStyles.filterBtn,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => setUsersTasksAssigneeModalOpen(true)}
                >
                  <View style={usersTasksStyles.filterBtnContent}>
                    <Text style={usersTasksStyles.filterBtnLabel}>ASSIGNEE</Text>
                    <Text style={usersTasksStyles.filterBtnValue}>
                      {usersTasksAssigneeFilter === "all" ? "All users" : users.find(u => u.id === usersTasksAssigneeFilter)?.name || "User"}
                    </Text>
                  </View>
                  <Text style={usersTasksStyles.filterBtnIcon}>▼</Text>
                </Pressable>
              </View>

              {/* Results Count */}
              {(() => {
                // Filter tasks based on search, status, and assignee
                const filteredTasks = tasks.filter(t => {
                  // Search filter
                  if (usersTasksSearch.trim()) {
                    const searchLower = usersTasksSearch.toLowerCase();
                    const matchesSearch =
                      t.title?.toLowerCase().includes(searchLower) ||
                      t.description?.toLowerCase().includes(searchLower) ||
                      t.projectName?.toLowerCase().includes(searchLower) ||
                      t.assignedToName?.toLowerCase().includes(searchLower) ||
                      t.assignedToEmail?.toLowerCase().includes(searchLower);
                    if (!matchesSearch) return false;
                  }
                  // Status filter
                  if (usersTasksStatusFilter !== "all" && t.status !== usersTasksStatusFilter) {
                    return false;
                  }
                  // Assignee filter
                  if (usersTasksAssigneeFilter !== "all" && String(t.assignedTo) !== usersTasksAssigneeFilter) {
                    return false;
                  }
                  return true;
                });

                return (
                  <>
                    <Text style={usersTasksStyles.resultsText}>
                      Showing {filteredTasks.length} of {tasks.length} tasks
                    </Text>

                    {/* Task Cards */}
                    <ScrollView style={usersTasksStyles.taskList} showsVerticalScrollIndicator={false}>
                      {filteredTasks.length === 0 ? (
                        <View style={usersTasksStyles.emptyState}>
                          <Text style={usersTasksStyles.emptyText}>No tasks match your filters.</Text>
                        </View>
                      ) : (
                        filteredTasks.map((t, index) => {
                          const assignee = users.find(u => String(u.id) === String(t.assignedTo));
                          const statusColor = STATUS_COLORS[t.status as TaskStatus] || "#666";
                          const statusLabel = STATUS_LABELS[t.status as TaskStatus] || t.status;

                          return (
                            <View key={t.id} style={usersTasksStyles.taskCard}>
                              {/* Card Header */}
                              <View style={usersTasksStyles.cardHeader}>
                                <Text style={usersTasksStyles.taskNumber}>#{index + 1}</Text>
                                <View style={[usersTasksStyles.statusBadge, { backgroundColor: `${statusColor}20`, borderColor: `${statusColor}40` }]}>
                                  <Text style={[usersTasksStyles.statusText, { color: statusColor }]}>{statusLabel.toUpperCase()}</Text>
                                </View>
                              </View>

                              {/* Task Title */}
                              <Text style={usersTasksStyles.taskTitle}>{t.title || "Untitled"}</Text>

                              {/* Project */}
                              {t.projectName && (
                                <Text style={usersTasksStyles.projectText}>Project: {t.projectName}</Text>
                              )}

                              {/* Assignee */}
                              <View style={usersTasksStyles.assigneeRow}>
                                <View style={usersTasksStyles.avatar}>
                                  <Text style={usersTasksStyles.avatarText}>
                                    {(assignee?.name || assignee?.email || "?").slice(0, 2).toUpperCase()}
                                  </Text>
                                </View>
                                <View>
                                  <Text style={usersTasksStyles.assigneeName}>{assignee?.name || assignee?.email || "Unknown"}</Text>
                                  <Text style={usersTasksStyles.assigneeEmail}>{assignee?.email || ""}</Text>
                                </View>
                              </View>

                              {/* Progress */}
                              <View style={usersTasksStyles.progressSection}>
                                <View style={usersTasksStyles.progressHeader}>
                                  <Text style={usersTasksStyles.progressLabel}>PROGRESS</Text>
                                  <Text style={usersTasksStyles.progressValue}>{t.progress || 0}%</Text>
                                </View>
                                <View style={usersTasksStyles.progressBarBg}>
                                  <View style={[usersTasksStyles.progressBarFill, { width: `${t.progress || 0}%`, backgroundColor: progressColor(t.progress || 0) }]} />
                                </View>
                              </View>

                              {/* Files and Timer Info */}
                              <View style={usersTasksStyles.infoRow}>
                                <Text style={usersTasksStyles.infoText}>
                                  {t.attachments?.length ? `📎 ${t.attachments.length} file${t.attachments.length > 1 ? "s" : ""}` : "📎 0 files"}
                                </Text>
                                <Text style={usersTasksStyles.infoText}>
                                  {t.timerRunning ? "⏱️ Timer on" : "⏱️ Timer off"}
                                </Text>
                              </View>

                              {/* Action Buttons */}
                              <View style={usersTasksStyles.actionRow}>
                                <Pressable
                                  style={({ pressed }) => [usersTasksStyles.actionBtn, pressed && { opacity: 0.8 }]}
                                  onPress={() => {
                                    // Open task detail modal
                                    setSelectedTask(t);
                                    setTaskDetailOpen(true);
                                  }}
                                >
                                  <Text style={usersTasksStyles.actionBtnText}>View details</Text>
                                </Pressable>
                                <Pressable
                                  style={({ pressed }) => [usersTasksStyles.actionBtn, pressed && { opacity: 0.8 }]}
                                  onPress={() => {
                                    void openTimerReports(t);
                                  }}
                                >
                                  <Text style={usersTasksStyles.actionBtnText}>Timer reports</Text>
                                </Pressable>
                              </View>
                            </View>
                          );
                        })
                      )}
                    </ScrollView>
                  </>
                );
              })()}
            </View>
          ) : null
        }

        {
          tab === "meetings" ? (
            <ScrollView
              style={meetingsStyles.container}
              contentContainerStyle={meetingsStyles.containerContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Header */}
              <View style={meetingsStyles.header}>
                <Text style={meetingsStyles.title}>Admin Meetings</Text>
                <View style={meetingsStyles.headerRight}>
                  <Pressable
                    onPress={() => void fetchMeetings()}
                    style={({ pressed }) => [meetingsStyles.refreshBtn, pressed && { opacity: 0.8 }]}
                  >
                    <Text style={meetingsStyles.refreshBtnText}>Refresh</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      // Set default date/time to now
                      const now = new Date();
                      const isoLocal = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                      setMeetingStartsAt(isoLocal);
                      setMeetingsModalOpen(true);
                    }}
                    style={({ pressed }) => [meetingsStyles.newMeetingBtn, pressed && { opacity: 0.8 }]}
                  >
                    <Text style={meetingsStyles.newMeetingBtnText}>+ New Meeting</Text>
                  </Pressable>
                </View>
              </View>
              <Text style={meetingsStyles.subtitle}>Schedule and manage project synchronization meetings.</Text>

              {/* Toast */}
              {meetingToast && (
                <View style={meetingsStyles.toast}>
                  <Text style={meetingsStyles.toastText}>{meetingToast}</Text>
                </View>
              )}

              {/* Content Grid */}
              <View style={[meetingsStyles.contentGrid, isWideMeetings && meetingsStyles.contentGridDesktop]}>
                <View style={[meetingsStyles.leftColumn, isWideMeetings && meetingsStyles.leftColumnDesktop]}>
                  {/* Focus Meeting */}
                  <View style={meetingsStyles.focusCard}>
                  <View style={meetingsStyles.focusHeader}>
                    <View style={meetingsStyles.focusDot} />
                    <Text style={meetingsStyles.focusLabel}>FOCUS MEETING</Text>
                  </View>
                  {nextMeeting ? (
                    <View style={{ flex: 1 }}>
                      <Text style={meetingsStyles.focusTitle}>{nextMeeting.title}</Text>
                      <View style={meetingsStyles.focusMeta}>
                        <Text style={meetingsStyles.focusDate}>{formatMeetingDate(nextMeeting.startsAt)}</Text>
                        <Text style={meetingsStyles.focusDotSeparator}>•</Text>
                        <Text style={meetingsStyles.focusDuration}>{nextMeeting.durationMin} min</Text>
                      </View>
                      <View style={meetingsStyles.focusTags}>
                        <View style={meetingsStyles.tag}>
                          <Text style={meetingsStyles.tagIcon}>#</Text>
                          <Text style={meetingsStyles.tagText}>{nextMeeting.project || "General"}</Text>
                        </View>
                        <View style={meetingsStyles.tag}>
                          <Text style={meetingsStyles.tagIcon}>📍</Text>
                          <Text style={meetingsStyles.tagText}>{nextMeeting.location || "Online"}</Text>
                        </View>
                      </View>
                      {nextMeeting.agenda ? (
                        <View style={meetingsStyles.agendaBox}>
                          <Text style={meetingsStyles.agendaText}>"{nextMeeting.agenda}"</Text>
                        </View>
                      ) : <View style={{ flex: 1 }} />}
                      <View style={meetingsStyles.focusActionsRow}>
                        <Pressable
                          onPress={() => toggleMeetingLike(nextMeeting.id)}
                          style={({ pressed }) => [
                            meetingsStyles.focusLikeBtn,
                            Boolean(nextMeeting.isLiked) && meetingsStyles.focusLikeBtnActive,
                            pressed && { opacity: 0.8 },
                          ]}
                        >
                          <Text style={[meetingsStyles.focusLikeText, Boolean(nextMeeting.isLiked) && meetingsStyles.focusLikeTextActive]}>
                            ❤️ {nextMeeting.likeCount || 0}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => toggleMeetingDone(nextMeeting.id)}
                          style={({ pressed }) => [meetingsStyles.markDoneBtn, pressed && { opacity: 0.8 }]}
                        >
                          <Text style={meetingsStyles.markDoneBtnText}>Mark as Completed</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <View style={meetingsStyles.emptyFocus}>
                      <Text style={meetingsStyles.emptyFocusText}>No active meetings</Text>
                    </View>
                  )}
                  </View>

                  {overdueMeetings.length > 0 && (
                    <View style={meetingsStyles.overdueCard}>
                      <View style={meetingsStyles.overdueHeader}>
                        <Text style={meetingsStyles.overdueTitle}>OVERDUE MEETINGS</Text>
                        <Text style={meetingsStyles.overdueCount}>{overdueMeetings.length} total</Text>
                      </View>
                      <View style={meetingsStyles.overdueList}>
                        {overdueMeetings.slice(0, 3).map((m) => (
                          <View key={m.id} style={meetingsStyles.overdueItem}>
                            <View style={{ flex: 1 }}>
                              <Text style={meetingsStyles.overdueItemTitle}>{m.title}</Text>
                              <Text style={meetingsStyles.overdueItemMeta}>
                                {formatMeetingDate(m.startsAt)} • {m.project || "General"}
                              </Text>
                            </View>
                            <Pressable
                              onPress={() => toggleMeetingDone(m.id)}
                              style={({ pressed }) => [meetingsStyles.overdueDoneBtn, pressed && { opacity: 0.8 }]}
                            >
                              <Text style={meetingsStyles.overdueDoneBtnText}>✓</Text>
                            </Pressable>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}
                </View>

                {/* Strategic Timeline */}
                <View style={[meetingsStyles.timelineCard, isWideMeetings && meetingsStyles.timelineCardDesktop]}>
                  <View style={meetingsStyles.timelineHeader}>
                    <Text style={meetingsStyles.timelineLabel}>STRATEGIC TIMELINE</Text>
                    <View style={meetingsStyles.upcomingBadge}>
                      <Text style={meetingsStyles.upcomingBadgeText}>
                        {upcomingMeetings.length} Upcoming
                      </Text>
                    </View>
                  </View>

                  <View style={meetingsStyles.timelineList}>
                    {(() => {
                      if (upcomingMeetings.length === 0) {
                        return (
                          <View style={meetingsStyles.emptyTimeline}>
                            <View style={meetingsStyles.emptyTimelineIcon}>
                              <Text style={{ fontSize: 24 }}>📅</Text>
                            </View>
                            <Text style={meetingsStyles.emptyTimelineText}>Quiet schedule</Text>
                          </View>
                        );
                      }

                      return upcomingMeetings.map((m) => {
                        const date = new Date(m.startsAt);
                        const day = date.getDate();
                        const month = formatMeetingShortDate(m.startsAt).split(" ")[0];
                        const time = formatMeetingTime(m.startsAt);

                        return (
                          <View key={m.id} style={meetingsStyles.timelineItem}>
                            <View style={meetingsStyles.timelineDateBox}>
                              <Text style={meetingsStyles.timelineMonth}>{month}</Text>
                              <Text style={meetingsStyles.timelineDay}>{day}</Text>
                            </View>
                            <View style={meetingsStyles.timelineContent}>
                              <Text style={meetingsStyles.timelineTitle}>{m.title}</Text>
                              <View style={meetingsStyles.timelineMetaRow}>
                                <Text style={meetingsStyles.timelineProjectBadge}>{m.project || "GENERAL"}</Text>
                              </View>
                              <Text style={meetingsStyles.timelineMeta}>{time} • {m.durationMin}m • {m.location || "Online"}</Text>
                            </View>
                            <View style={meetingsStyles.timelineActions}>
                              <Pressable
                                onPress={() => toggleMeetingLike(m.id)}
                                style={({ pressed }) => [
                                  meetingsStyles.timelineActionBtn,
                                  meetingsStyles.timelineLikeBtn,
                                  Boolean(m.isLiked) && meetingsStyles.timelineLikeBtnActive,
                                  pressed && { opacity: 0.8 },
                                ]}
                              >
                                <Text style={[meetingsStyles.timelineLikeBtnText, Boolean(m.isLiked) && meetingsStyles.timelineLikeBtnTextActive]}>
                                  ❤️
                                </Text>
                              </Pressable>
                              <Pressable
                                onPress={() => toggleMeetingDone(m.id)}
                                style={({ pressed }) => [meetingsStyles.timelineActionBtn, meetingsStyles.timelineDoneBtn, pressed && { opacity: 0.8 }]}
                              >
                                <Text style={meetingsStyles.timelineDoneBtnText}>✓</Text>
                              </Pressable>
                              <Pressable
                                onPress={() => removeMeeting(m.id)}
                                style={({ pressed }) => [meetingsStyles.timelineActionBtn, meetingsStyles.timelineDeleteBtn, pressed && { opacity: 0.8 }]}
                              >
                                <Text style={meetingsStyles.timelineDeleteBtnText}>🗑</Text>
                              </Pressable>
                            </View>
                          </View>
                        );
                      });
                    })()}
                  </View>
                </View>
              </View>
            </ScrollView>
          ) : null
        }

        {/* Redundant Community tab renders removed (Handled in tab switcher above) */}

        {tab === "profile" ? (
          <View style={{ marginTop: 12 }}>
            <AdminProfile me={me} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

// BulletinCard component removed

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0b0b10" },
  containerContent: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 28,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  brand: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, marginRight: 8 },
  logo: { width: 32, height: 32, borderRadius: 6 },
  brandTitle: { color: "white", fontSize: 15, fontWeight: "700", letterSpacing: 0.3, flexShrink: 1 },
  menu: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: "white", fontSize: 22, fontWeight: "800" },
  subtitle: { marginTop: 4, color: "rgba(255,255,255,0.65)" },
  logout: {
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    padding: 14,
  },
  cardTitle: {
    color: "white",
    fontSize: 16,
    fontWeight: "800",
    marginBottom: 10,
  },
  projectRow: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    gap: 6,
  },
  projectRowTitle: {
    color: "white",
    fontWeight: "800",
    fontSize: 15,
  },
  projectLink: {
    color: "#60a5fa",
    fontWeight: "700",
    fontSize: 13,
    textDecorationLine: "underline",
  },
  analyticsMetricsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  metricCard: {
    flexGrow: 1,
    minWidth: 110,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    padding: 12,
  },
  metricLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "700",
  },
  metricValue: {
    marginTop: 6,
    color: "white",
    fontSize: 20,
    fontWeight: "900",
  },
  analyticsSectionTitle: {
    color: "rgba(255,255,255,0.70)",
    fontSize: 12,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  distCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
    marginBottom: 10,
  },
  distHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  distLabel: { color: "rgba(255,255,255,0.85)", fontWeight: "800" },
  distValue: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    fontWeight: "700",
  },
  meterTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.10)",
    overflow: "hidden",
    marginTop: 10,
  },
  meterFill: {
    height: 8,
    borderRadius: 999,
  },
  sectionTitle: { color: "white", fontSize: 14, fontWeight: "800" },
  statsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  statBox: {
    flexGrow: 1,
    minWidth: 140,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
  },
  statLabel: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 12,
    fontWeight: "700",
  },
  statValue: { marginTop: 6, color: "white", fontSize: 18, fontWeight: "900" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rowLabel: { color: "rgba(255,255,255,0.8)", fontWeight: "700" },
  rowValue: { color: "rgba(255,255,255,0.7)", fontWeight: "700" },
  label: { marginTop: 10, color: "rgba(255,255,255,0.85)", fontWeight: "600" },
  helper: { marginTop: 8, color: "rgba(255,255,255,0.7)" },
  input: {
    marginTop: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "white",
  },
  button: {
    marginTop: 14,
    borderRadius: 14,
    backgroundColor: "white",
    paddingVertical: 12,
    alignItems: "center",
  },
  buttonText: { color: "black", fontWeight: "700" },
  selectBtn: {
    marginTop: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  selectBtnText: { flex: 1, color: "white", fontWeight: "700" },
  selectBtnChevron: { color: "rgba(255,255,255,0.8)", fontWeight: "900" },
  taskTitleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  badge: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 12,
    fontWeight: "700",
  },
  progressTrack: {
    marginTop: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  progressFill: { height: 10, borderRadius: 999 },
  progressControls: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  progressBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  progressBtnActive: {
    backgroundColor: "white",
  },
  progressBtnText: {
    color: "rgba(255,255,255,0.85)",
    fontWeight: "700",
    fontSize: 12,
  },
  progressBtnTextActive: { color: "black" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  modalCard: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(20,20,26,0.96)",
    borderRadius: 16,
    padding: 12,
    overflow: "hidden",
  },
  pill: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  pillText: {
    color: "rgba(255,255,255,0.92)",
    fontSize: 12,
    fontWeight: "700",
  },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
    marginBottom: 10,
    gap: 10,
  },
  accountEmail: { color: "white", fontWeight: "800" },
  accountUid: { marginTop: 4, color: "rgba(255,255,255,0.55)", fontSize: 12 },
  taskRow: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "rgba(255,255,255,0.06)",
    padding: 12,
    marginBottom: 10,
  },
  taskCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "rgba(255,255,255,0.06)",
    padding: 12,
    marginBottom: 12,
    borderLeftWidth: 4,
  },
  accountAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  accountAvatarPlaceholder: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  taskHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  taskDepartment: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusText: {
    fontSize: 11,
    fontWeight: "700",
  },
  taskCardTitle: {
    color: "white",
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 4,
  },
  taskCardDesc: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    marginBottom: 10,
  },
  dueRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
    gap: 6,
  },
  dueIcon: {
    fontSize: 14,
  },
  dueText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
  },
  lateText: {
    color: "#ef4444",
    fontSize: 12,
  },
  progressRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 4,
  },
  progressLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  progressValue: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  subtasksBox: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.03)",
    padding: 10,
  },
  subtasksHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  subtasksTitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "700",
  },
  subtasksCount: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  subtaskItem: {
    marginBottom: 8,
  },
  subtaskRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  checkbox: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 16,
    lineHeight: 20,
  },
  subtaskText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
    flex: 1,
    lineHeight: 18,
  },
  subtaskAttachments: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 6,
    marginLeft: 24,
  },
  attachmentsSection: {
    marginTop: 12,
  },
  attachmentsTitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
  },
  attachmentsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  attachmentChip: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  attachmentChipText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 11,
    maxWidth: 200,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 12,
    gap: 10,
  },
  statusLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
  },
  statusButtons: {
    flexDirection: "row",
    gap: 8,
  },
  statusBtn: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusBtnActive: {
    backgroundColor: "rgba(255,255,255,0.20)",
    borderColor: "rgba(255,255,255,0.30)",
  },
  statusBtnText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 11,
    fontWeight: "600",
  },
  statusBtnTextActive: {
    color: "white",
    fontWeight: "700",
  },
  adminActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  actionBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  actionBtnText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
    fontWeight: "700",
  },
  deleteBtn: {
    borderColor: "rgba(239,68,68,0.30)",
    backgroundColor: "rgba(239,68,68,0.10)",
  },
  deleteBtnText: {
    color: "#ef4444",
    fontSize: 12,
    fontWeight: "700",
  },
  // Assigned user styles
  assignedRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
    gap: 6,
  },
  assignedIcon: {
    fontSize: 14,
  },
  assignedText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
  },
  assignedEmail: {
    color: "rgba(255,255,255,0.85)",
    fontWeight: "700",
  },
  // Subtask attachments with labels
  subtaskAttachmentsContainer: {
    marginLeft: 24,
    marginTop: 8,
  },
  subtaskAttachmentsLabel: {
    fontSize: 10,
    color: "rgba(255,255,255,0.4)",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  noAttachmentsText: {
    fontSize: 10,
    color: "rgba(255,255,255,0.3)",
    fontStyle: "italic",
    marginLeft: 24,
    marginTop: 4,
  },
  // Main task attachments box
  mainAttachmentsBox: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.03)",
    padding: 10,
  },
  mainAttachmentsTitle: {
    fontSize: 11,
    color: "rgba(255,255,255,0.6)",
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  // User attachment styles (green/emerald theme)
  userAttachmentChip: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(16,185,129,0.30)",
    backgroundColor: "rgba(16,185,129,0.10)",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  userAttachmentChipText: {
    color: "rgba(110,231,183,0.9)",
    fontSize: 11,
    maxWidth: 200,
  },
  // User subtask attachments per subtask
  userSubtaskAttachmentsContainer: {
    marginLeft: 24,
    marginTop: 8,
  },
  userSubtaskAttachmentsLabel: {
    fontSize: 10,
    color: "rgba(110,231,183,0.7)",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  userSubtaskAttachments: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  // User subtask attachments (all section)
  userSubtaskAttachmentsBoxAll: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(16,185,129,0.20)",
    backgroundColor: "rgba(16,185,129,0.05)",
    padding: 10,
  },
  userSubtaskAttachmentsTitleAll: {
    fontSize: 11,
    color: "rgba(110,231,183,0.8)",
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  // Admin subtask attachments (all section)
  adminSubtaskAttachmentsBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.03)",
    padding: 10,
  },
  adminSubtaskAttachmentsTitle: {
    fontSize: 11,
    color: "rgba(255,255,255,0.6)",
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  // User main task attachments
  userMainAttachmentsBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(16,185,129,0.20)",
    backgroundColor: "rgba(16,185,129,0.05)",
    padding: 10,
  },
  userMainAttachmentsTitle: {
    fontSize: 11,
    color: "rgba(110,231,183,0.8)",
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  // Assign task form - file chips for main task attachments
  fileChipsContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  fileChip: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fileChipText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 11,
  },
  // Subtask attachments in assign form
  subtaskAttachmentsBox: {
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.03)",
    padding: 12,
    gap: 12,
  },
  subtaskAttachmentItem: {
    gap: 8,
  },
  subtaskAttachmentLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
  },
  subtaskSelectBtn: {
    marginTop: 0,
  },
  // Preview card styles
  previewEmptyBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.03)",
    padding: 20,
    alignItems: "center",
  },
  previewEmptyText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  previewCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.05)",
    overflow: "hidden",
    flexDirection: "row",
  },
  previewLeftBorder: {
    width: 4,
    backgroundColor: "#3b82f6",
  },
  previewContent: {
    flex: 1,
    padding: 14,
    paddingLeft: 12,
  },
  previewHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  previewDepartment: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  previewStatusBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: "rgba(59,130,246,0.12)",
  },
  previewStatusText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#60a5fa",
  },
  previewTitle: {
    color: "white",
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 4,
  },
  previewDescription: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    marginBottom: 10,
  },
  previewDueRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
    gap: 6,
  },
  previewDueIcon: {
    fontSize: 14,
  },
  previewDueText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
  },
  previewProgressTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  previewProgressFill: {
    height: 6,
    borderRadius: 999,
    backgroundColor: "#3b82f6",
  },
  previewProgressRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 4,
  },
  previewProgressLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  previewProgressValue: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  previewSubtasksBox: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.03)",
    padding: 10,
  },
  previewSubtasksHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  previewSubtasksTitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "700",
  },
  previewSubtasksCount: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  previewSubtaskItem: {
    marginBottom: 8,
  },
  previewSubtaskRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  previewCheckbox: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 16,
  },
  previewSubtaskText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
    flex: 1,
  },
  addWorkRow: {
    marginTop: 8,
    marginLeft: 24,
  },
  addWorkText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
  },
  previewAttachmentsBox: {
    marginTop: 12,
  },
  previewAttachmentsTitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
  },
  previewAttachmentsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  previewAttachmentChip: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  previewAttachmentChipText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 11,
  },
  previewActionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  markDoneBtn: {
    borderRadius: 8,
    backgroundColor: "rgba(59,130,246,0.3)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  markDoneText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontWeight: "700",
  },
  addWorkMainBtn: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  addWorkMainText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  // Dashboard alert styles for Failed/Missing tasks
  dashboardAlertHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  dashboardAlertTitle: {
    color: "white",
    fontSize: 14,
    fontWeight: "800",
  },
  dashboardAlertBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: "rgba(239,68,68,0.20)",
  },
  dashboardAlertBadgeText: {
    color: "#ef4444",
    fontSize: 12,
    fontWeight: "800",
  },
  dashboardAlertSubtitle: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    marginBottom: 10,
  },
  failedTaskCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.20)",
    backgroundColor: "rgba(239,68,68,0.05)",
    padding: 12,
    marginBottom: 8,
  },
  lateTaskCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.20)",
    backgroundColor: "rgba(245,158,11,0.05)",
    padding: 12,
    marginBottom: 8,
  },
  failedTaskHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  failedTaskTitle: {
    color: "white",
    fontSize: 14,
    fontWeight: "700",
    flex: 1,
  },
  failedBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: "rgba(239,68,68,0.20)",
  },
  failedBadgeText: {
    color: "#ef4444",
    fontSize: 10,
    fontWeight: "700",
  },
  failedTaskAssignee: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    marginBottom: 4,
  },
  failedTaskMeta: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 11,
  },
  moreTasksText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
    textAlign: "center",
    marginTop: 6,
  },
  // Assign Task form - improved styles
  reuseLastBtn: {
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.45)",
    backgroundColor: "rgba(59,130,246,0.15)",
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: "center",
  },
  reuseLastBtnText: {
    color: "#93c5fd",
    fontWeight: "800",
    fontSize: 13,
  },
  assignHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 20,
    gap: 12,
  },
  assignHeaderIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#3b82f6",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#3b82f6",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  assignHeaderIconText: {
    fontSize: 24,
    color: "white",
    fontWeight: "bold",
  },
  assignHeaderText: {
    flex: 1,
  },
  assignSubtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginTop: 2,
  },
  queuedBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245,158,11,0.15)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 4,
  },
  queuedBadgeText: {
    color: "#f59e0b",
    fontSize: 12,
    fontWeight: "600",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 16,
    marginBottom: 10,
    gap: 8,
  },
  sectionWithBorder: {
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    paddingTop: 16,
  },
  sectionIcon: {
    fontSize: 16,
  },
  inputWithIcon: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    height: 48,
    marginBottom: 16,
  },
  inputIconLeft: {
    fontSize: 18,
    marginRight: 10,
    opacity: 0.6,
  },
  inputWithLeftIcon: {
    flex: 1,
    borderWidth: 0,
    backgroundColor: "transparent",
    paddingHorizontal: 0,
    paddingVertical: 0,
    marginBottom: 0,
    height: "100%",
  },
  selectBtnIcon: {
    fontSize: 16,
    marginRight: 10,
    opacity: 0.7,
  },
  fileChipIcon: {
    fontSize: 12,
    marginRight: 4,
  },
  assignButton: {
    marginTop: 24,
    borderRadius: 14,
    backgroundColor: "#3b82f6",
    paddingVertical: 14,
    alignItems: "center",
    shadowColor: "#3b82f6",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  assignButtonPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
  assignButtonDisabled: {
    opacity: 0.6,
  },
  assignButtonContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  assignButtonIcon: {
    fontSize: 20,
    color: "white",
    fontWeight: "bold",
  },
  assignButtonText: {
    color: "white",
    fontWeight: "700",
    fontSize: 15,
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

  actionBar: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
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

// Dashboard Styles - Mobile Friendly
const dashboardStyles = StyleSheet.create({
  container: {
    padding: 12,
    gap: 12,
  },
  // Filters Card - Vertical stack on mobile
  filtersCard: {
    backgroundColor: "#1a1a23",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 16,
  },
  filtersTitle: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 4,
  },
  filtersSubtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    marginBottom: 6,
  },
  filtersScope: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
    marginBottom: 16,
  },
  filterButtonsRow: {
    flexDirection: "row",
    gap: 10,
  },
  filterBtn: {
    flex: 1,
    backgroundColor: "#252532",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  filterBtnLabel: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  filterBtnContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  filterBtnText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 13,
    fontWeight: "600",
  },
  filterBtnIcon: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
  },
  // Summary Cards - Horizontal scroll
  summaryScroll: {
    paddingRight: 12,
    gap: 10,
  },
  summaryCard: {
    width: 120,
  },
  summaryCardBg: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    justifyContent: "center",
    height: 85,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  summaryValue: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "700",
  },
  // Stats Stack - Full width cards
  statsStack: {
    gap: 12,
  },
  statCardFull: {
    backgroundColor: "#1a1a23",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 16,
  },
  statCardTitle: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 14,
  },
  // Bar charts
  barRow: {
    marginBottom: 12,
  },
  barHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  barLabel: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
    fontWeight: "500",
  },
  barValue: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 13,
    fontWeight: "600",
  },
  barTrack: {
    height: 8,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 4,
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    borderRadius: 4,
  },
  // Health section - Side by side boxes
  healthHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  quickInsights: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
  },
  healthBoxesRow: {
    flexDirection: "row",
    gap: 12,
  },
  healthBoxHalf: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)",
  },
  healthLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    marginBottom: 6,
  },
  healthValue: {
    color: "#fff",
    fontSize: 28,
    fontWeight: "700",
    marginBottom: 8,
  },
  healthBar: {
    height: 4,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 2,
    overflow: "hidden",
  },
  healthBarFill: {
    height: "100%",
    backgroundColor: "rgba(255,255,255,0.3)",
    borderRadius: 2,
  },
  healthSubtext: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
    marginTop: 6,
  },
  // Users Overview
  usersCard: {
    backgroundColor: "#1a1a23",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 16,
  },
  usersHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  usersTitleSection: {
    flex: 1,
  },
  usersTitle: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 4,
  },
  usersSubtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  searchSection: {
    alignItems: "flex-end",
  },
  filterLabel: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  searchBox: {
    backgroundColor: "#252532",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    minWidth: 130,
  },
  searchInput: {
    backgroundColor: "#252532",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    minWidth: 130,
    color: "#fff",
    fontSize: 13,
  },
  searchPlaceholder: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 13,
  },
  userCardRow: {
    marginTop: 16,
    gap: 12,
  },
  userCard: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)",
  },
  userEmail: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 4,
  },
  userStats: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  userStatText: {
    fontSize: 11,
    fontWeight: "500",
  },
  emptyText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 13,
    textAlign: "center",
    marginTop: 20,
  },
});

// Projects Page Styles
const projectsStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0d0d12",
    padding: 16,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 16,
  },
  titleSection: {
    flex: 1,
  },
  title: {
    color: "#fff",
    fontSize: 20,
    fontWeight: "700",
    marginBottom: 4,
  },
  subtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    lineHeight: 18,
  },
  newProjectBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1a73e8",
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 6,
  },
  newProjectIcon: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
  newProjectText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "600",
  },
  searchRow: {
    flexDirection: "row",
    width: "100%",
    marginBottom: 16,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1a1a23",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    flex: 1,
    width: "100%",
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 8,
    color: "rgba(255,255,255,0.5)",
  },
  searchInput: {
    flex: 1,
    color: "#fff",
    fontSize: 14,
    paddingVertical: 10,
  },
  paginationRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  paginationText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  paginationControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  pageBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "#1a1a23",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    justifyContent: "center",
    alignItems: "center",
  },
  pageBtnIcon: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 14,
  },
  pageInfo: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
  },
  cardsContainer: {
    gap: 12,
  },
  emptyState: {
    padding: 40,
    alignItems: "center",
  },
  emptyText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
  },
  projectCard: {
    backgroundColor: "#1a1a23",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 16,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  folderIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "rgba(26,115,232,0.1)",
    justifyContent: "center",
    alignItems: "center",
  },
  folderIcon: {
    fontSize: 16,
  },
  projectName: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
  cardActions: {
    flexDirection: "row",
    gap: 8,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.05)",
    justifyContent: "center",
    alignItems: "center",
  },
  iconBtnDanger: {
    backgroundColor: "rgba(239,68,68,0.1)",
  },
  iconBtnText: {
    fontSize: 14,
  },
  projectDescription: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    marginBottom: 12,
    lineHeight: 20,
  },
  attachmentLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 12,
  },
  attachmentIcon: {
    fontSize: 12,
    color: "#1a73e8",
  },
  attachmentText: {
    color: "#1a73e8",
    fontSize: 12,
    flex: 1,
  },
  assigneesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 16,
  },
  assigneesIcon: {
    fontSize: 12,
    color: "rgba(255,255,255,0.4)",
  },
  assigneesText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
  },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
  },
  createdDate: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
  },
  statusBadge: {
    backgroundColor: "rgba(26,115,232,0.15)",
    borderRadius: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusBadgeText: {
    color: "#1a73e8",
    fontSize: 11,
    fontWeight: "700",
  },
  // People on this project styles
  peopleSection: {
    marginTop: 12,
    marginBottom: 8,
  },
  peopleHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  peopleTitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  viewAllLink: {
    color: "#3b82f6",
    fontSize: 12,
    fontWeight: "600",
  },
  avatarsRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  avatarCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#3b82f6",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "#1a1a23",
  },
  avatarImage: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  avatarText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  noPeopleText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 13,
    fontStyle: "italic",
  },
  // People list modal styles
  peopleListItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  peopleInfo: {
    flex: 1,
  },
  peopleName: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  peopleEmail: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginTop: 2,
  },
});

// Create Project Modal Styles
const createProjectModalStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modal: {
    backgroundColor: "#1a1a23",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    padding: 20,
    width: "100%",
    maxWidth: 420,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
  },
  title: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
  },
  closeBtn: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 20,
    padding: 4,
  },
  label: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    fontWeight: "500",
    marginBottom: 8,
  },
  input: {
    backgroundColor: "#252532",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: "#fff",
    fontSize: 14,
    marginBottom: 16,
  },
  buttons: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    marginTop: 8,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  cancelText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 14,
    fontWeight: "600",
  },
  createBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#1a73e8",
  },
  createText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  filePicker: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#252532",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 16,
  },
  filePickerText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  filePickerSubtext: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    marginLeft: 8,
  },
  // File selected box styles
  fileSelectedBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(59,130,246,0.1)",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.3)",
  },
  fileSelectedText: {
    color: "#3b82f6",
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
  },
  removeFileBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(239,68,68,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  removeFileText: {
    color: "#ef4444",
    fontSize: 14,
    fontWeight: "700",
  },
  // Checkbox for remove current file
  removeCurrentFileRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    gap: 10,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.3)",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxChecked: {
    backgroundColor: "#3b82f6",
    borderColor: "#3b82f6",
  },
  checkmark: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  removeCurrentFileText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
  },
  subtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    marginTop: 2,
  },
});

// Assign Task Page Styles
const assignStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0d0d12",
    padding: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 20,
  },
  headerIcon: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: "#1a73e8",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  headerIconText: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "300",
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    marginBottom: 2,
  },
  headerSubtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  section: {
    marginBottom: 20,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  sectionIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  sectionTitle: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 13,
    fontWeight: "600",
  },
  inputGroup: {
    marginBottom: 10,
  },
  input: {
    backgroundColor: "#1a1a23",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: "#fff",
    fontSize: 14,
  },
  textArea: {
    height: 80,
    textAlignVertical: "top",
  },
  rowInputs: {
    flexDirection: "row",
    gap: 10,
  },
  halfInput: {
    flex: 1,
  },
  thirdInput: {
    flex: 1,
  },
  inputLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    marginBottom: 6,
  },
  selectBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1a1a23",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  selectText: {
    flex: 1,
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
  },
  selectIcon: {
    fontSize: 12,
    marginRight: 6,
  },
  selectChevron: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
    marginLeft: 4,
  },
  dateBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1a1a23",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  dateIcon: {
    fontSize: 12,
    marginRight: 6,
  },
  dateText: {
    flex: 1,
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
  },
  helperText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
    marginTop: 8,
  },
  attachmentBox: {
    backgroundColor: "#1a1a23",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 14,
  },
  attachmentLabel: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
    fontWeight: "500",
    marginBottom: 10,
  },
  filePickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#252532",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  filePickerText: {
    color: "#1a73e8",
    fontSize: 12,
    fontWeight: "600",
    marginRight: 12,
  },
  filePickerSubtext: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  attachmentHint: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 11,
    marginTop: 8,
  },
  fileChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  fileChip: {
    backgroundColor: "rgba(26,115,232,0.15)",
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fileChipText: {
    color: "#1a73e8",
    fontSize: 12,
  },
  mainBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1a73e8",
    borderRadius: 10,
    paddingVertical: 14,
    marginTop: 10,
  },
  mainBtnIcon: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "300",
    marginRight: 8,
  },
  mainBtnText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
  secondaryButtons: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: "center",
  },
  secondaryBtnText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
    fontWeight: "500",
  },
  previewLabel: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    fontWeight: "500",
    marginBottom: 10,
  },
  previewEmpty: {
    backgroundColor: "#1a1a23",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    padding: 20,
    alignItems: "center",
  },
  previewEmptyText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 13,
  },
  previewCard: {
    backgroundColor: "#1a1a23",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    borderLeftWidth: 3,
    borderLeftColor: "#3b82f6",
  },
  previewHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  previewDept: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
    textTransform: "capitalize",
  },
  previewBadge: {
    backgroundColor: "rgba(26,115,232,0.2)",
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  previewBadgeText: {
    color: "#1a73e8",
    fontSize: 10,
    fontWeight: "600",
  },
  previewTitle: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 4,
  },
  previewDesc: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    marginBottom: 8,
  },
  previewDue: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginBottom: 8,
  },
  previewProgressTrack: {
    height: 4,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 2,
    overflow: "hidden",
    marginBottom: 4,
  },
  previewProgressFill: {
    height: "100%",
    backgroundColor: "#3b82f6",
    borderRadius: 2,
  },
  previewProgressText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
    marginBottom: 10,
  },
  previewSubtasks: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
  },
  previewSubtasksTitle: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
  },
  previewSubtaskItem: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 6,
  },
  previewCheckbox: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
    marginRight: 8,
  },
  previewSubtaskText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    flex: 1,
  },
});

// Work Overview Styles - Professional Table-like Mobile View
const workOverviewStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0d0d12",
    padding: 16,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  topActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
    width: "100%",
  },
  baselineBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#16161d",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  baselineIcon: {
    fontSize: 14,
    color: "rgba(255,255,255,0.7)",
  },
  baselineText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "500",
  },
  filterActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#3b82f6",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 6,
    shadowColor: "#3b82f6",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  filterActionIcon: {
    fontSize: 12,
    color: "#fff",
  },
  filterActionText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "600",
  },
  tableContainer: {
    minWidth: 800,
  },
  breadcrumb: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
  },
  breadcrumbMain: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  breadcrumbDivider: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 14,
    marginHorizontal: 6,
  },
  breadcrumbSub: {
    color: "#3b82f6",
    fontSize: 14,
    fontWeight: "600",
  },
  searchRow: {
    marginBottom: 12,
  },
  searchBoxFull: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#16161d",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 16,
    paddingVertical: 14,
    width: "100%",
    minHeight: 48,
  },
  searchInputFull: {
    flex: 1,
    color: "#fff",
    fontSize: 14,
    paddingVertical: 0,
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
    width: "100%",
  },
  searchBox: {
    flex: 1.5,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1a1a23",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 8,
    color: "rgba(255,255,255,0.6)",
  },
  searchIconRight: {
    fontSize: 14,
    marginLeft: 8,
    color: "rgba(255,255,255,0.5)",
  },
  searchInput: {
    flex: 1,
    color: "#fff",
    fontSize: 14,
    paddingVertical: 0,
  },
  filterBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#16161d",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingVertical: 10,
  },
  filterBtnLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
    marginRight: 4,
  },
  filterBtnValue: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "500",
    maxWidth: 80,
  },
  filterBtnIcon: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 10,
    marginLeft: 4,
  },
  filterBtnFlex: {
    flex: 1,
    justifyContent: "center",
    minHeight: 42,
    paddingHorizontal: 12,
  },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: "#0a0a0f",
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  tableHeaderCell: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  tableBody: {
    flex: 1,
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 4,
  },
  tableRowEven: {
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  tableCell: {
    justifyContent: "center",
  },
  idBadge: {
    width: 40,
    height: 24,
    borderRadius: 4,
    justifyContent: "center",
    alignItems: "center",
  },
  idText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "600",
  },
  subjectText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  projectText: {
    color: "#fff",
    fontSize: 12,
  },
  cellWithIcon: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  editIconBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  editIcon: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    fontWeight: "700",
  },
  statusBadge: {
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    alignSelf: "flex-start",
  },
  statusText: {
    fontSize: 10,
    fontWeight: "600",
  },
  assigneeText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
  },
  priorityText: {
    fontSize: 11,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  dateText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
  },
  emptyRow: {
    padding: 40,
    alignItems: "center",
  },
  emptyText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  paginationRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 12,
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
  },
  paginationText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  paginationControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  paginationBtn: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
  },
  pageNumber: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: "#1a1a23",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    justifyContent: "center",
    alignItems: "center",
  },
  pageNumberText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "600",
  },
});

// Full Edit Task Modal Styles
const editAssigneeModalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.8)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    maxHeight: "80%",
    borderRadius: 16,
    backgroundColor: "#0f0f14",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  title: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  closeText: {
    color: "rgba(255,255,255,0.75)",
    fontSize: 14,
    fontWeight: "700",
  },
  searchWrap: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  searchInput: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: "#fff",
    fontSize: 13,
  },
  list: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    marginBottom: 10,
  },
  avatarEmpty: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    marginRight: 10,
  },
  avatarEmptyText: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 14,
    fontWeight: "700",
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(26,115,232,0.18)",
    borderWidth: 1,
    borderColor: "rgba(26,115,232,0.35)",
    marginRight: 10,
  },
  avatarText: {
    color: "#cfe3ff",
    fontSize: 12,
    fontWeight: "800",
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
  },
  rowSub: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 11,
    marginTop: 2,
  },
  addBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  addText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
});

const editTaskModalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.8)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxWidth: 460,
    maxHeight: "90%",
    borderRadius: 16,
    backgroundColor: "#0f0f14",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 18,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  title: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  closeText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 16,
    fontWeight: "600",
  },
  body: {
    padding: 18,
  },
  fieldGroup: {
    marginBottom: 18,
  },
  label: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  input: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: "#fff",
    fontSize: 14,
  },
  textArea: {
    height: 80,
    textAlignVertical: "top",
    paddingTop: 12,
  },
  dateRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 18,
  },
  dateField: {
    flex: 1,
  },
  dateInput: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  dateText: {
    color: "#fff",
    fontSize: 13,
  },
  calendarIcon: {
    fontSize: 16,
  },
  selectButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  selectText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "500",
  },
  chevron: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 12,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    padding: 18,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  cancelBtn: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  cancelText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 14,
    fontWeight: "600",
  },
  saveBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "#1a73e8",
  },
  saveText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
});

// Users Tasks Styles - Professional Mobile View
const usersTasksStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0d0d12",
    padding: 16,
  },
  header: {
    marginBottom: 20,
  },
  title: {
    color: "#fff",
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 6,
  },
  subtitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
    lineHeight: 18,
  },
  filterRow: {
    marginBottom: 12,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#16161d",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  searchIcon: {
    fontSize: 14,
    color: "rgba(255,255,255,0.5)",
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    color: "#fff",
    fontSize: 14,
    paddingVertical: 0,
  },
  dropdownsRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 16,
  },
  filterBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#16161d",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  filterBtnContent: {
    flex: 1,
  },
  filterBtnLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 4,
    textTransform: "uppercase",
  },
  filterBtnValue: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  filterBtnIcon: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
    marginLeft: 8,
  },
  resultsText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginBottom: 20,
  },
  emptyState: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 60,
  },
  emptyText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
  },
  taskList: {
    flex: 1,
    paddingHorizontal: 16,
  },
  taskCard: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 16,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  taskNumber: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    fontWeight: "500",
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  statusText: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  taskTitle: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 4,
  },
  projectText: {
    color: "#60a5fa",
    fontSize: 13,
    marginBottom: 12,
  },
  assigneeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 12,
    padding: 10,
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 8,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(59,130,246,0.3)",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  assigneeName: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  assigneeEmail: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  progressSection: {
    marginBottom: 12,
  },
  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  progressLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.5,
  },
  progressValue: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "600",
  },
  progressBarBg: {
    height: 6,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 3,
    overflow: "hidden",
  },
  progressBarFill: {
    height: "100%",
    borderRadius: 3,
  },
  infoRow: {
    flexDirection: "row",
    gap: 16,
    marginBottom: 12,
  },
  infoText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
  },
  actionBtnText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 13,
    fontWeight: "500",
  },
});

// Accounts Styles - Professional Mobile View
const accountsStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0d0d12",
    padding: 16,
    paddingBottom: 100,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 20,
  },
  title: {
    color: "#fff",
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 4,
  },
  subtitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
  },
  filtersRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 20,
  },
  filterBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1a1a23",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  filterBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  filterBtnIcon: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 10,
  },
  countBadge: {
    backgroundColor: "#1a1a23",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginLeft: "auto",
  },
  countText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
    fontWeight: "500",
  },
  cardsContainer: {
    gap: 12,
  },
  userCard: {
    backgroundColor: "#16161d",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 16,
    gap: 12,
  },
  userCardLeft: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  avatarContainer: {
    width: 44,
    height: 44,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "#252532",
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  avatarPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: "#252532",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarLetter: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "600",
  },
  userInfo: {
    flex: 1,
    gap: 4,
  },
  userNameRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  userEmail: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
  badgesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  badge: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  approvedBadge: {
    backgroundColor: "#10b981",
  },
  approvedText: {
    color: "#fff",
  },
  offlineBadge: {
    backgroundColor: "#374151",
  },
  offlineText: {
    color: "rgba(255,255,255,0.7)",
  },
  onlineBadge: {
    backgroundColor: "#10b981",
  },
  onlineText: {
    color: "#fff",
  },
  adminBadge: {
    backgroundColor: "#2563eb",
  },
  adminText: {
    color: "#fff",
  },
  managerBadge: {
    backgroundColor: "#7c3aed",
  },
  managerText: {
    color: "#fff",
  },
  userBadge: {
    backgroundColor: "#3b82f6",
  },
  userText: {
    color: "#fff",
  },
  pendingBadge: {
    backgroundColor: "#f59e0b",
  },
  pendingText: {
    color: "#fff",
  },
  rejectedBadge: {
    backgroundColor: "#ef4444",
  },
  rejectedText: {
    color: "#fff",
  },
  deletedBadge: {
    backgroundColor: "#6b7280",
  },
  deletedText: {
    color: "#fff",
  },
  // Deleted user card styles
  deletedCard: {
    opacity: 0.6,
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  deletedAvatar: {
    backgroundColor: "#1a1a23",
  },
  deletedAvatarPlaceholder: {
    backgroundColor: "#1a1a23",
  },
  cardDeletedText: {
    color: "rgba(255,255,255,0.5)",
  },
  deletedMeta: {
    color: "rgba(255,255,255,0.3)",
  },
  userMeta: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  viewBtn: {
    backgroundColor: "#252532",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  viewBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  deleteBtn: {
    backgroundColor: "#1a1a23",
    borderWidth: 1,
    borderColor: "#ef4444",
  },
  deleteBtnText: {
    color: "#ef4444",
    fontSize: 13,
    fontWeight: "500",
  },
  approveBtn: {
    backgroundColor: "#059669",
    borderWidth: 1,
    borderColor: "#10b981",
  },
  approveBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  rejectBtn: {
    backgroundColor: "#991b1b",
    borderWidth: 1,
    borderColor: "#ef4444",
  },
  rejectBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  restoreBtn: {
    backgroundColor: "#2563eb",
    borderWidth: 1,
    borderColor: "#3b82f6",
  },
  restoreBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  emptyState: {
    padding: 40,
    alignItems: "center",
  },
  emptyText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
  },
  emptySubtext: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 12,
    marginTop: 8,
  },
});

// Admin Meetings Styles
const meetingsStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f0f14",
  },
  containerContent: {
    padding: 16,
    paddingBottom: 120,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 24,
    gap: 12,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  subtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    marginBottom: 16,
    letterSpacing: -0.3,
  },
  newMeetingBtn: {
    backgroundColor: "#2563eb",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    shadowColor: "#2563eb",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 3,
    minWidth: 0,
    flexShrink: 1,
  },
  refreshBtn: {
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  refreshBtnText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 12,
    fontWeight: "600",
  },
  newMeetingBtnText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "600",
  },
  toast: {
    backgroundColor: "rgba(37,99,235,0.2)",
    borderWidth: 1,
    borderColor: "rgba(37,99,235,0.4)",
    padding: 14,
    borderRadius: 12,
    marginBottom: 20,
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  toastText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  contentGrid: {
    flexDirection: "column",
    gap: 20,
  },
  contentGridDesktop: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  leftColumn: {
    gap: 14,
  },
  leftColumnDesktop: {
    width: "33%",
    minWidth: 290,
  },
  focusCard: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    padding: 20,
    minHeight: 280,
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
  focusDotSeparator: {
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
    fontWeight: "400",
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
  agendaText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    fontStyle: "italic",
    lineHeight: 18,
  },
  markDoneBtn: {
    backgroundColor: "#2563eb",
    paddingVertical: 14,
    paddingHorizontal: 16,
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
  focusActionsRow: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  focusLikeBtn: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  focusLikeBtnActive: {
    borderColor: "rgba(236,72,153,0.45)",
    backgroundColor: "rgba(236,72,153,0.15)",
  },
  focusLikeText: {
    color: "rgba(255,255,255,0.75)",
    fontSize: 13,
    fontWeight: "700",
  },
  focusLikeTextActive: {
    color: "#f472b6",
  },
  emptyFocus: {
    paddingVertical: 48,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 280,
  },
  emptyFocusText: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 15,
    fontStyle: "italic",
    fontWeight: "500",
  },
  timelineCard: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    padding: 20,
    minHeight: 300,
  },
  timelineCardDesktop: {
    flex: 1,
    minHeight: 520,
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
    flex: 1,
    gap: 12,
  },
  emptyTimeline: {
    paddingVertical: 60,
    alignItems: "center",
    justifyContent: "center",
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
  overdueCard: {
    backgroundColor: "rgba(245,158,11,0.09)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.25)",
    padding: 16,
  },
  overdueHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  overdueTitle: {
    color: "rgba(245,158,11,0.9)",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  overdueCount: {
    color: "rgba(245,158,11,0.75)",
    fontSize: 10,
    fontWeight: "700",
  },
  overdueList: {
    gap: 8,
  },
  overdueItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(0,0,0,0.2)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  overdueItemTitle: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
  },
  overdueItemMeta: {
    marginTop: 3,
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  overdueDoneBtn: {
    width: 28,
    height: 28,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.3)",
    backgroundColor: "rgba(245,158,11,0.12)",
  },
  overdueDoneBtnText: {
    color: "#f59e0b",
    fontSize: 14,
    fontWeight: "800",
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
  timelineMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 4,
  },
  timelineProjectBadge: {
    color: "#60a5fa",
    backgroundColor: "rgba(37,99,235,0.18)",
    borderWidth: 1,
    borderColor: "rgba(37,99,235,0.35)",
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 9,
    fontWeight: "800",
    overflow: "hidden",
    textTransform: "uppercase",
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
  timelineLikeBtn: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  timelineLikeBtnActive: {
    backgroundColor: "rgba(236,72,153,0.18)",
    borderColor: "rgba(236,72,153,0.45)",
  },
  timelineLikeBtnText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
    fontWeight: "700",
  },
  timelineLikeBtnTextActive: {
    color: "#f472b6",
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
  deleteModalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  deleteModalCard: {
    width: "100%",
    maxWidth: 420,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    backgroundColor: "#1a1a24",
    padding: 18,
  },
  deleteModalTitle: {
    color: "#fff",
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 8,
  },
  deleteModalMessage: {
    color: "rgba(255,255,255,0.75)",
    fontSize: 14,
    lineHeight: 20,
  },
  deleteModalMeetingName: {
    marginTop: 10,
    color: "#93c5fd",
    fontSize: 13,
    fontWeight: "600",
  },
  deleteModalActions: {
    marginTop: 18,
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
  },
  deleteModalCancelBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  deleteModalCancelText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 13,
    fontWeight: "600",
  },
  deleteModalDeleteBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.5)",
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: "rgba(239,68,68,0.18)",
  },
  deleteModalDeleteText: {
    color: "#f87171",
    fontSize: 13,
    fontWeight: "700",
  },
});

// Schedule Meeting Modal Styles
const scheduleMeetingStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    height: "85%",
    maxWidth: 520,
    backgroundColor: "#191922",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    overflow: "hidden",
    flexDirection: "column",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
    backgroundColor: "#191922",
  },
  headerTitle: {
    color: "#fff",
    fontSize: 20,
    fontWeight: "700",
    lineHeight: 26,
  },
  headerSubtitle: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
    marginTop: 4,
    fontWeight: "400",
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 12,
  },
  closeText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 16,
    fontWeight: "600",
  },
  body: {
    paddingHorizontal: 20,
    paddingVertical: 20,
    flexGrow: 1,
  },
  field: {
    marginBottom: 18,
  },
  row: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 18,
  },
  label: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
    letterSpacing: 0.2,
    textTransform: "uppercase" as any,
  },
  input: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: "#fff",
    fontSize: 14,
    fontWeight: "400",
  },
  textarea: {
    height: 100,
    textAlignVertical: "top",
  },
  selectBtn: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  selectBtnText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "400",
  },
  dateTimeBtn: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  dateTimeBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  dateTimeIcon: {
    fontSize: 16,
    marginLeft: 4,
  },
  participantsBox: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 12,
    backgroundColor: "rgba(0,0,0,0.25)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
  },
  participantChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    padding: 6,
    paddingRight: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  participantChipSelected: {
    backgroundColor: "rgba(37,99,235,0.25)",
    borderColor: "rgba(37,99,235,0.6)",
  },
  participantAvatar: {
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  participantAvatarText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "700",
  },
  participantName: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
    fontWeight: "400",
  },
  participantNameSelected: {
    color: "#fff",
    fontWeight: "500",
  },
  footer: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
    backgroundColor: "rgba(0,0,0,0.2)",
  },
  cancelText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
    fontWeight: "600",
  },
  scheduleBtn: {
    backgroundColor: "#2563eb",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
    shadowColor: "#2563eb",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 4,
  },
  scheduleBtnText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
});

// Picker Modal Styles
const pickerModalStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  sheet: {
    backgroundColor: "#1e1e2a",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    paddingBottom: Platform.OS === "ios" ? 34 : 20,
    paddingHorizontal: 20,
    maxHeight: "55%",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  handleRow: {
    alignItems: "center",
    marginBottom: 12,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  sheetTitle: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 16,
    textAlign: "center",
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
    marginBottom: 6,
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)",
  },
  optionRowSelected: {
    backgroundColor: "rgba(37,99,235,0.12)",
    borderColor: "rgba(37,99,235,0.35)",
  },
  optionDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "rgba(255,255,255,0.2)",
    marginRight: 12,
  },
  optionDotSelected: {
    backgroundColor: "#2563eb",
  },
  optionText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
  },
  optionTextSelected: {
    color: "#fff",
    fontWeight: "600",
  },
  checkMark: {
    color: "#2563eb",
    fontSize: 14,
    fontWeight: "700",
    marginLeft: 8,
  },
  closeSheetBtn: {
    marginTop: 12,
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  closeSheetBtnText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 14,
    fontWeight: "600",
  },
});

// Redundant Community Styles Removed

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
});

