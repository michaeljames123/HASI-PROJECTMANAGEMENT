import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  Alert,
  Switch,
  Modal,
  Linking,
  Platform,
} from "react-native";
import { apiGet, apiPatch } from "../lib/api";

// ── Types ─────────────────────────────────────────────────────────────
type ActivityItem = {
  id: number;
  actor: { id?: number; name: string; role: string; email?: string };
  action: string;
  entity: { type: string; id?: number; title: string };
  meta?: Record<string, unknown> | null;
  createdAt: number;
  routePath: string;
  isRead?: boolean;
};

type UserItem = {
  id: string;
  email: string | null;
  name: string | null;
  role: string;
  status: string;
  department: string;
};

type UploadedReport = {
  id: number;
  user_id: number;
  title: string;
  description?: string | null;
  file_name?: string | null;
  file_data_url?: string | null;
  created_at: number;
  user_email: string;
};

type TabId = "audit" | "roles" | "export" | "preferences" | "reports";

// Action-type → icon/color map (matches web)
const ACTION_DISPLAY: Record<string, { icon: string; color: string; bg: string; label: string }> = {
  "task.created": { icon: "✚", color: "#34d399", bg: "rgba(52,211,153,0.15)", label: "Task Created" },
  "task.updated": { icon: "✎", color: "#60a5fa", bg: "rgba(96,165,250,0.15)", label: "Task Updated" },
  "task.deleted": { icon: "✕", color: "#f87171", bg: "rgba(248,113,113,0.15)", label: "Task Deleted" },
  "task.status_changed": { icon: "⇄", color: "#fbbf24", bg: "rgba(251,191,36,0.15)", label: "Status Changed" },
  "task.assigned": { icon: "↗", color: "#a78bfa", bg: "rgba(167,139,250,0.15)", label: "Task Assigned" },
  "user.created": { icon: "👤", color: "#2dd4bf", bg: "rgba(45,212,191,0.15)", label: "User Created" },
  "user.role_changed": { icon: "🔑", color: "#facc15", bg: "rgba(250,204,21,0.15)", label: "Role Changed" },
  "user.deactivated": { icon: "⊖", color: "#f87171", bg: "rgba(248,113,113,0.15)", label: "User Deactivated" },
  "auth.login": { icon: "↙", color: "#4ade80", bg: "rgba(74,222,128,0.15)", label: "Login" },
  "auth.logout": { icon: "↗", color: "#94a3b8", bg: "rgba(148,163,184,0.15)", label: "Logout" },
};

// ── Helpers ────────────────────────────────────────────────────────────
function getInitials(name: string | null, email: string | null): string {
  if (name && name.trim().length > 0) {
    return name.trim().split(" ").filter(Boolean).map((p) => p[0].toUpperCase()).slice(0, 2).join("");
  }
  if (email) return email[0].toUpperCase();
  return "?";
}

function getDisplayName(name: string | null, email: string | null): string {
  if (name && name.trim().length > 0) return name.trim();
  if (email) return email;
  return "Unknown";
}

// ── Main Component ─────────────────────────────────────────────────────
export function AdminSettingsPanel() {
  const [activeTab, setActiveTab] = useState<TabId>("audit");

  // Data states
  const [logs, setLogs] = useState<ActivityItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const [users, setUsers] = useState<UserItem[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [roleUpdating, setRoleUpdating] = useState<string | null>(null);

  const [reports, setReports] = useState<UploadedReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);

  // Preferences state
  const [reqApproval, setReqApproval] = useState(true);
  const [strictTimers, setStrictTimers] = useState(false);
  const [defaultPriority, setDefaultPriority] = useState("medium");
  const [maxFileSize, setMaxFileSize] = useState("10");
  const [reminderWindow, setReminderWindow] = useState("2");
  const [prefSaved, setPrefSaved] = useState(false);

  // Modal state for mobile pickers
  const [showPriorityModal, setShowPriorityModal] = useState(false);
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [showFileSizeModal, setShowFileSizeModal] = useState(false);

  // Modal state for role/status
  const [roleStatusModal, setRoleStatusModal] = useState<{ type: "role" | "status"; userId: string } | null>(null);

  const TABS: { id: TabId; label: string }[] = [
    { id: "audit", label: "Audit Log" },
    { id: "roles", label: "Role Management" },
    { id: "export", label: "Export Center" },
    { id: "preferences", label: "System Preferences" },
    { id: "reports", label: "Reports Archive" },
  ];

  // ── Data Fetching ────────────────────────────────────────────────────
  const fetchLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await apiGet<{ items: ActivityItem[] }>("/api/admin/activity?limit=50");
      setLogs(res.items || []);
    } catch {
      Alert.alert("Error", "Failed to load audit logs");
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const fetchUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      const res = await apiGet<{ items: UserItem[] }>("/api/admin/users");
      setUsers(res.items || []);
    } catch {
      Alert.alert("Error", "Failed to load users");
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const fetchReports = useCallback(async () => {
    setReportsLoading(true);
    try {
      const res = await apiGet<{ items: UploadedReport[] }>("/api/reports");
      setReports(res.items || []);
    } catch {
      setReports([]);
    } finally {
      setReportsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "audit") fetchLogs();
    else if (activeTab === "roles") fetchUsers();
    else if (activeTab === "reports") fetchReports();
  }, [activeTab, fetchLogs, fetchUsers, fetchReports]);

  // ── Actions ──────────────────────────────────────────────────────────
  const updateRole = async (userId: string, newRole: string) => {
    if (newRole === "admin") {
      Alert.alert(
        "Promote to Admin?",
        "This grants elevated access to all data.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Confirm",
            style: "default",
            onPress: async () => {
              setRoleUpdating(userId);
              try {
                await apiPatch(`/api/admin/users/${userId}`, { role: newRole });
                setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)));
              } catch {
                Alert.alert("Error", "Failed to update role");
              } finally {
                setRoleUpdating(null);
              }
            },
          },
        ]
      );
      return;
    }

    setRoleUpdating(userId);
    try {
      await apiPatch(`/api/admin/users/${userId}`, { role: newRole });
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)));
    } catch {
      Alert.alert("Error", "Failed to update role");
    } finally {
      setRoleUpdating(null);
    }
  };

  const updateStatus = async (userId: string, newStatus: string) => {
    try {
      await apiPatch(`/api/admin/users/${userId}`, { status: newStatus });
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, status: newStatus } : u)));
    } catch {
      Alert.alert("Error", "Failed to update status");
    }
  };

  const markAllRead = async () => {
    try {
      await apiPatch("/api/admin/activity/read-all", {});
      fetchLogs();
    } catch {
      Alert.alert("Error", "Failed to mark all as read");
    }
  };

  // ── Render Helpers ───────────────────────────────────────────────────
  const renderAuditLog = () => (
    <View style={styles.tabContent}>
      {/* Header */}
      <View style={styles.auditHeader}>
        <Text style={styles.auditTitle}>Audit Log</Text>
        <Pressable onPress={fetchLogs} disabled={logsLoading} style={styles.refreshBtn}>
          <Text style={styles.refreshText}>{logsLoading ? "Refreshing..." : "⟳ Refresh"}</Text>
        </Pressable>
      </View>

      {/* Horizontal Scrollable Table */}
      <ScrollView horizontal showsHorizontalScrollIndicator={true} style={styles.tableWrapper}>
        <View>
          {/* Table Header */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderCell, { width: 110 }]}>Time</Text>
            <Text style={[styles.tableHeaderCell, { width: 120 }]}>Actor</Text>
            <Text style={[styles.tableHeaderCell, { width: 130 }]}>Action</Text>
            <Text style={[styles.tableHeaderCell, { width: 100 }]}>Status</Text>
            <Text style={[styles.tableHeaderCell, { width: 140 }]}>Target</Text>
          </View>

          {/* Table Body */}
          <ScrollView style={styles.tableBodyVertical} nestedScrollEnabled>
            {logs.length === 0 && !logsLoading && (
              <Text style={styles.emptyText}>No activity recorded yet.</Text>
            )}
            {logs.map((log) => {
              const display = ACTION_DISPLAY[log.action] ?? { icon: "•", color: "#94a3b8", bg: "rgba(148,163,184,0.1)", label: log.action };
              const statusColor = log.isRead ? "#22c55e" : "#f59e0b";
              const statusText = log.isRead ? "Read" : "Unread";
              const statusBg = log.isRead ? "rgba(34,197,94,0.15)" : "rgba(245,158,11,0.15)";

              return (
                <Pressable key={log.id} style={styles.tableRow}>
                  {/* Time */}
                  <View style={[styles.tableCellFixed, { width: 110 }]}>
                    <Text style={styles.timeText}>
                      {new Date(log.createdAt).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </Text>
                  </View>

                  {/* Actor */}
                  <View style={[styles.tableCellFixed, { width: 120 }]}>
                    <Text style={styles.actorName}>{log.actor.name}</Text>
                    <Text style={styles.actorRole}>{log.actor.role}</Text>
                  </View>

                  {/* Action */}
                  <View style={[styles.tableCellFixed, { width: 130 }]}>
                    <View style={[styles.actionBadge, { backgroundColor: display.bg }]}>
                      <Text style={[styles.actionText, { color: display.color }]}>
                        {display.icon} {log.action}
                      </Text>
                    </View>
                  </View>

                  {/* Status */}
                  <View style={[styles.tableCellFixed, { width: 100 }]}>
                    <View style={[styles.statusBadge, { backgroundColor: statusBg }]}>
                      <Text style={[styles.statusText, { color: statusColor }]}>{statusText}</Text>
                    </View>
                  </View>

                  {/* Target */}
                  <View style={[styles.tableCellFixed, { width: 140 }]}>
                    <Text style={styles.targetTitle} numberOfLines={1}>
                      {log.entity.title}
                    </Text>
                    <Text style={styles.targetType}>{log.entity.type.toUpperCase()}</Text>
                  </View>
                </Pressable>
              );
            })}
            <View style={{ height: 20 }} />
          </ScrollView>
        </View>
      </ScrollView>
    </View>
  );

  const renderRoles = () => {
    const modalUser = roleStatusModal ? users.find(u => u.id === roleStatusModal.userId) : null;

    return (
      <View style={styles.tabContent}>
        <Text style={styles.tabTitle}>User Roles & Access Management</Text>
        {usersLoading && users.length === 0 ? (
          <ActivityIndicator color="#60a5fa" style={{ marginTop: 40 }} />
        ) : (
          <ScrollView style={{ flex: 1 }}>
            {users.map((u) => {
              const displayName = getDisplayName(u.name, u.email);
              const initials = getInitials(u.name, u.email);
              const isUpdating = roleUpdating === u.id;
              return (
                <View key={u.id} style={styles.userCard}>
                  <View style={styles.userInfo}>
                    <View style={styles.userAvatar}>
                      <Text style={styles.userAvatarText}>{initials}</Text>
                    </View>
                    <View style={styles.userDetails}>
                      <Text style={styles.userName}>{displayName}</Text>
                      <Text style={styles.userMeta}>
                        {u.email ?? "—"}
                        {u.department ? ` · ${u.department.replace(/_/g, " ")}` : ""}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.userControls}>
                    {isUpdating && <Text style={styles.savingText}>Saving...</Text>}

                    {/* Status Button */}
                    <Pressable
                      style={[styles.dropdown, { minWidth: 100, backgroundColor: "rgba(52,211,153,0.15)", borderColor: "rgba(52,211,153,0.4)" }]}
                      onPress={() => setRoleStatusModal({ type: "status", userId: u.id })}
                    >
                      <Text style={[styles.dropdownText, { color: "#6ee7b7" }]}>
                        {u.status === "approved" ? "✓ " : u.status === "pending" ? "⊙ " : "✕ "}
                        {u.status.charAt(0).toUpperCase() + u.status.slice(1)}
                      </Text>
                    </Pressable>

                    {/* Role Button */}
                    <Pressable
                      style={[styles.dropdown, { minWidth: 90, backgroundColor: "rgba(96,165,250,0.15)", borderColor: "rgba(96,165,250,0.4)" }]}
                      onPress={() => setRoleStatusModal({ type: "role", userId: u.id })}
                    >
                      <Text style={[styles.dropdownText, { color: "#93c5fd" }]}>
                        {u.role === "admin" ? "🔑 " : u.role === "manager" ? "👨‍💼 " : "👤 "}
                        {u.role.charAt(0).toUpperCase() + u.role.slice(1)}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
            <View style={{ height: 40 }} />
          </ScrollView>
        )}

        {/* Status Modal */}
        <Modal
          visible={roleStatusModal?.type === "status" && !!modalUser}
          transparent
          animationType="fade"
          onRequestClose={() => setRoleStatusModal(null)}
        >
          <Pressable
            style={styles.modalOverlay}
            onPress={() => setRoleStatusModal(null)}
          >
            <View
              style={styles.modalContent}
              onStartShouldSetResponder={() => true}
            >
              <Text style={styles.modalTitle}>Update Status</Text>
              <Text style={styles.modalSubtitle}>Change approval status for {modalUser ? getDisplayName(modalUser.name, modalUser.email) : ""}</Text>

              {[
                { value: "approved", label: "✓ Approved", desc: "User can access system", color: "#34d399" },
                { value: "pending", label: "⊙ Pending", desc: "Awaiting approval", color: "#fbbf24" },
                { value: "rejected", label: "✕ Rejected", desc: "Denied access", color: "#f87171" }
              ].map((option) => (
                <Pressable
                  key={option.value}
                  style={[
                    styles.modalOption,
                    modalUser?.status === option.value && styles.modalOptionSelected
                  ]}
                  onPress={() => {
                    if (modalUser) {
                      updateStatus(modalUser.id, option.value);
                      setRoleStatusModal(null);
                    }
                  }}
                >
                  <Text style={[styles.modalOptionLabel, { color: option.color }]}>{option.label}</Text>
                  <Text style={styles.modalOptionDesc}>{option.desc}</Text>
                </Pressable>
              ))}

              <Pressable
                style={styles.modalCancel}
                onPress={() => setRoleStatusModal(null)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>

        {/* Role Modal */}
        <Modal
          visible={roleStatusModal?.type === "role" && !!modalUser}
          transparent
          animationType="fade"
          onRequestClose={() => setRoleStatusModal(null)}
        >
          <Pressable
            style={styles.modalOverlay}
            onPress={() => setRoleStatusModal(null)}
          >
            <View
              style={styles.modalContent}
              onStartShouldSetResponder={() => true}
            >
              <Text style={styles.modalTitle}>Update Role</Text>
              <Text style={styles.modalSubtitle}>Select a new role for {modalUser ? getDisplayName(modalUser.name, modalUser.email) : ""}</Text>

              {[
                { value: "user", label: "👤 User", desc: "Regular user access", color: "#93c5fd" },
                { value: "manager", label: "👨‍💼 Manager", desc: "Team management access", color: "#60a5fa" },
                { value: "admin", label: "🔑 Admin", desc: "Full system access", color: "#3b82f6" }
              ].map((option) => (
                <Pressable
                  key={option.value}
                  style={[
                    styles.modalOption,
                    modalUser?.role === option.value && styles.modalOptionSelected
                  ]}
                  onPress={() => {
                    if (modalUser) {
                      updateRole(modalUser.id, option.value);
                      setRoleStatusModal(null);
                    }
                  }}
                >
                  <Text style={[styles.modalOptionLabel, { color: option.color }]}>{option.label}</Text>
                  <Text style={styles.modalOptionDesc}>{option.desc}</Text>
                </Pressable>
              ))}

              <Pressable
                style={styles.modalCancel}
                onPress={() => setRoleStatusModal(null)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>
      </View>
    );
  };

  const renderExport = () => (
    <View style={styles.tabContent}>
      <Text style={styles.tabTitle}>Export Center</Text>
      <ScrollView style={{ flex: 1 }}>
        <View style={[styles.exportCard, { borderColor: "rgba(52,211,153,0.3)", backgroundColor: "rgba(52,211,153,0.05)" }]}>
          <Text style={[styles.exportTitle, { color: "#34d399" }]}>Export All Tasks</Text>
          <Text style={styles.exportDesc}>Download a CSV of all tasks with status, timers, and assignments.</Text>
          <Pressable style={[styles.exportBtn, { backgroundColor: "rgba(52,211,153,0.15)" }]} onPress={() => Alert.alert("Coming Soon", "Export functionality will be available soon.")}>
            <Text style={[styles.exportBtnText, { color: "#6ee7b7" }]}>Download Tasks CSV</Text>
          </Pressable>
        </View>

        <View style={[styles.exportCard, { borderColor: "rgba(96,165,250,0.3)", backgroundColor: "rgba(96,165,250,0.05)" }]}>
          <Text style={[styles.exportTitle, { color: "#60a5fa" }]}>Export Audit Logs</Text>
          <Text style={styles.exportDesc}>Download system activity logs for compliance and auditing.</Text>
          <Pressable style={[styles.exportBtn, { backgroundColor: "rgba(96,165,250,0.15)" }]} onPress={() => Alert.alert("Coming Soon", "Export functionality will be available soon.")}>
            <Text style={[styles.exportBtnText, { color: "#93c5fd" }]}>Download Audit CSV</Text>
          </Pressable>
        </View>

        <View style={[styles.exportCard, { borderColor: "rgba(167,139,250,0.3)", backgroundColor: "rgba(167,139,250,0.05)" }]}>
          <Text style={[styles.exportTitle, { color: "#a78bfa" }]}>Export Users</Text>
          <Text style={styles.exportDesc}>Download all user accounts, roles, and statuses as a CSV.</Text>
          <Pressable style={[styles.exportBtn, { backgroundColor: "rgba(167,139,250,0.15)" }]} onPress={() => Alert.alert("Coming Soon", "Export functionality will be available soon.")}>
            <Text style={[styles.exportBtnText, { color: "#c4b5fd" }]}>Download Users CSV</Text>
          </Pressable>
        </View>
        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );

  const renderPreferences = () => (
    <View style={styles.tabContent}>
      <Text style={styles.tabTitle}>System Preferences</Text>
      <ScrollView style={{ flex: 1 }}>
        {/* Toggle Options */}
        <View style={styles.prefCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.prefTitle}>Require Admin Approval</Text>
            <Text style={styles.prefDesc}>New users must be manually approved before login.</Text>
          </View>
          <Switch
            value={reqApproval}
            onValueChange={setReqApproval}
            trackColor={{ false: "rgba(255,255,255,0.2)", true: "rgba(59,130,246,0.5)" }}
            thumbColor={reqApproval ? "#2563eb" : "#f4f3f4"}
          />
        </View>

        <View style={styles.prefCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.prefTitle}>Strict Task Timers</Text>
            <Text style={styles.prefDesc}>Prevent completion unless the timer was started.</Text>
          </View>
          <Switch
            value={strictTimers}
            onValueChange={setStrictTimers}
            trackColor={{ false: "rgba(255,255,255,0.2)", true: "rgba(59,130,246,0.5)" }}
            thumbColor={strictTimers ? "#2563eb" : "#f4f3f4"}
          />
        </View>

        {/* Dropdown Options */}
        <View style={styles.prefGroup}>
          <View style={styles.prefRow}>
            <Text style={styles.prefLabel}>Default Task Priority</Text>
            <Pressable style={styles.prefDropdown} onPress={() => setShowPriorityModal(true)}>
              <Text style={styles.prefDropdownText}>{defaultPriority.charAt(0).toUpperCase() + defaultPriority.slice(1)}</Text>
              <Text style={styles.prefDropdownArrow}>▼</Text>
            </Pressable>
          </View>

          <View style={styles.prefRow}>
            <Text style={styles.prefLabel}>Due Date Reminder</Text>
            <Pressable style={styles.prefDropdown} onPress={() => setShowReminderModal(true)}>
              <Text style={styles.prefDropdownText}>{reminderWindow} day{reminderWindow !== "1" ? "s" : ""} before</Text>
              <Text style={styles.prefDropdownArrow}>▼</Text>
            </Pressable>
          </View>

          <View style={styles.prefRow}>
            <Text style={styles.prefLabel}>Max Attachment Size</Text>
            <Pressable style={styles.prefDropdown} onPress={() => setShowFileSizeModal(true)}>
              <Text style={styles.prefDropdownText}>{maxFileSize} MB</Text>
              <Text style={styles.prefDropdownArrow}>▼</Text>
            </Pressable>
          </View>
        </View>

        {/* Save Button */}
        <Pressable
          style={[styles.saveBtn, prefSaved && { backgroundColor: "#10b981" }]}
          onPress={() => {
            setPrefSaved(true);
            setTimeout(() => setPrefSaved(false), 2500);
          }}
        >
          <Text style={styles.saveBtnText}>{prefSaved ? "✓ Saved!" : "Save Preferences"}</Text>
        </Pressable>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Modals for dropdowns */}
      <Modal visible={showPriorityModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Select Priority</Text>
            {["easy", "medium", "high", "critical"].map((p) => (
              <Pressable
                key={p}
                style={[styles.modalOption, defaultPriority === p && styles.modalOptionSelected]}
                onPress={() => {
                  setDefaultPriority(p);
                  setShowPriorityModal(false);
                }}
              >
                <Text style={[styles.modalOptionText, defaultPriority === p && styles.modalOptionTextSelected]}>
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </Text>
                {defaultPriority === p && <Text style={styles.modalCheck}>✓</Text>}
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>

      <Modal visible={showReminderModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Reminder Window</Text>
            {["1", "2", "3", "7"].map((d) => (
              <Pressable
                key={d}
                style={[styles.modalOption, reminderWindow === d && styles.modalOptionSelected]}
                onPress={() => {
                  setReminderWindow(d);
                  setShowReminderModal(false);
                }}
              >
                <Text style={[styles.modalOptionText, reminderWindow === d && styles.modalOptionTextSelected]}>
                  {d} day{d !== "1" ? "s" : ""} before
                </Text>
                {reminderWindow === d && <Text style={styles.modalCheck}>✓</Text>}
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>

      <Modal visible={showFileSizeModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Max File Size</Text>
            {["5", "10", "25", "50"].map((s) => (
              <Pressable
                key={s}
                style={[styles.modalOption, maxFileSize === s && styles.modalOptionSelected]}
                onPress={() => {
                  setMaxFileSize(s);
                  setShowFileSizeModal(false);
                }}
              >
                <Text style={[styles.modalOptionText, maxFileSize === s && styles.modalOptionTextSelected]}>
                  {s} MB
                </Text>
                {maxFileSize === s && <Text style={styles.modalCheck}>✓</Text>}
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </View>
  );

  const renderReports = () => (
    <View style={styles.tabContent}>
      <Text style={styles.tabTitle}>Reports Archive</Text>
      <Text style={styles.reportsSubtitle}>Historical reports uploaded by users.</Text>

      {reportsLoading ? (
        <ActivityIndicator color="#60a5fa" style={{ marginTop: 40 }} />
      ) : reports.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>📄</Text>
          <Text style={styles.emptyText}>No reports uploaded yet.</Text>
        </View>
      ) : (
        <ScrollView style={{ flex: 1 }}>
          <View style={styles.reportsList}>
            {reports.map((r) => (
              <View key={r.id} style={styles.reportCard}>
                <View style={styles.reportHeader}>
                  <Text style={styles.reportTitle} numberOfLines={1}>
                    {r.title}
                  </Text>
                  <Text style={styles.reportDate}>{new Date(r.created_at).toLocaleDateString()}</Text>
                </View>
                <Text style={styles.reportAuthor}>by {r.user_email}</Text>
                {r.description ? <Text style={styles.reportDesc}>{r.description}</Text> : null}
                {r.file_data_url ? (
                  <Pressable
                    style={styles.reportDownloadBtn}
                    onPress={() => {
                      if (Platform.OS === "web") {
                        Linking.openURL(r.file_data_url!);
                      } else {
                        Alert.alert("Download", "Opening file...");
                        Linking.openURL(r.file_data_url!);
                      }
                    }}
                  >
                    <Text style={styles.reportDownloadText}>Download {r.file_name ?? "attachment"}</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </View>
          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Settings Title */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Settings</Text>
      </View>

      {/* Sidebar Navigation - Horizontal Scroll */}
      <View style={styles.sidebarContainer}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sidebar}>
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <Pressable
                key={tab.id}
                style={[styles.tabButton, isActive && styles.tabButtonActive]}
                onPress={() => setActiveTab(tab.id)}
              >
                <Text style={[styles.tabButtonText, isActive && styles.tabButtonTextActive]}>{tab.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Main Content */}
      <View style={styles.content}>
        {activeTab === "audit" && renderAuditLog()}
        {activeTab === "roles" && renderRoles()}
        {activeTab === "export" && renderExport()}
        {activeTab === "preferences" && renderPreferences()}
        {activeTab === "reports" && renderReports()}
      </View>
    </View>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  // Layout
  container: {
    flex: 1,
    backgroundColor: "#0d0d1a",
  },

  header: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#fff",
  },
  sidebarContainer: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  sidebar: {
    gap: 8,
    paddingVertical: 4,
  },
  tabButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  tabButtonActive: {
    backgroundColor: "rgba(59,130,246,0.15)",
    borderColor: "rgba(59,130,246,0.4)",
  },
  tabButtonText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
    fontWeight: "600",
  },
  tabButtonTextActive: {
    color: "#60a5fa",
  },
  content: {
    flex: 1,
  },
  tabContent: {
    flex: 1,
    padding: 16,
  },
  tabTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: "#fff",
    marginBottom: 16,
  },

  // Audit Log Styles
  auditHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  auditTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: "#fff",
  },
  refreshBtn: {
    backgroundColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  refreshText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontWeight: "500",
  },
  tableHeader: {
    flexDirection: "row",
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  tableHeaderCell: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    fontWeight: "500",
  },
  tableBody: {
    flex: 1,
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  tableCell: {
    justifyContent: "center",
  },
  timeText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
  },
  actorName: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  actorRole: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 10,
  },
  actionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: "flex-start",
  },
  actionText: {
    fontSize: 10,
    fontWeight: "600",
  },
  targetTitle: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
  },
  targetType: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 9,
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: 2,
  },
  tableWrapper: {
    flex: 1,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  tableBodyVertical: {
    maxHeight: 400,
  },
  tableCellFixed: {
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: "flex-start",
  },
  statusText: {
    fontSize: 10,
    fontWeight: "600",
  },

  // User Roles Styles
  userCard: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  userInfo: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  userAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(59,130,246,0.2)",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  userAvatarText: {
    color: "#60a5fa",
    fontSize: 14,
    fontWeight: "bold",
  },
  userDetails: {
    flex: 1,
  },
  userName: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
  userMeta: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginTop: 2,
  },
  userControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  savingText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 12,
  },
  dropdownContainer: {
    position: "relative",
  },
  dropdown: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(26,26,46,0.8)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  dropdownText: {
    color: "#fff",
    fontSize: 12,
    textTransform: "capitalize",
  },
  dropdownArrow: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 10,
    marginLeft: 6,
  },

  // Export Styles
  exportCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  exportTitle: {
    fontWeight: "700",
    fontSize: 16,
    marginBottom: 6,
  },
  exportDesc: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
    marginBottom: 14,
    lineHeight: 18,
  },
  exportBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  exportBtnText: {
    fontWeight: "700",
    fontSize: 13,
  },

  // Preferences Styles
  prefCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
  },
  prefTitle: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 15,
    marginBottom: 4,
  },
  prefDesc: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  prefGroup: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    padding: 16,
    marginTop: 8,
    marginBottom: 16,
    gap: 16,
  },
  prefRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  prefLabel: {
    color: "#fff",
    fontSize: 14,
  },
  prefDropdown: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(26,26,46,0.8)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  prefDropdownText: {
    color: "#fff",
    fontSize: 13,
  },
  prefDropdownArrow: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 10,
    marginLeft: 8,
  },
  saveBtn: {
    backgroundColor: "#2563eb",
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 8,
  },
  saveBtnText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },

  // Reports Styles
  reportsSubtitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
    marginBottom: 16,
  },
  reportsList: {
    gap: 10,
  },
  reportCard: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    padding: 14,
  },
  reportHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  reportTitle: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 15,
    flex: 1,
  },
  reportDate: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 11,
  },
  reportAuthor: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    marginBottom: 8,
  },
  reportDesc: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    marginBottom: 10,
    lineHeight: 18,
  },
  reportDownloadBtn: {
    alignSelf: "flex-start",
    backgroundColor: "rgba(59,130,246,0.1)",
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.3)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  reportDownloadText: {
    color: "#93c5fd",
    fontSize: 12,
    fontWeight: "500",
  },

  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  modalContent: {
    backgroundColor: "#1e1e2a",
    borderRadius: 16,
    padding: 16,
    width: "100%",
    maxWidth: 300,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  modalTitle: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 8,
    textAlign: "center",
  },
  modalSubtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    marginBottom: 16,
    textAlign: "center",
  },
  modalOption: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 8,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.1)",
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  modalOptionSelected: {
    backgroundColor: "rgba(59,130,246,0.15)",
    borderColor: "rgba(59,130,246,0.4)",
  },
  modalOptionLabel: {
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 4,
  },
  modalOptionDesc: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  modalCancel: {
    marginTop: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.04)",
    alignItems: "center",
  },
  modalCancelText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 14,
    fontWeight: "600",
  },

  // Empty State
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 60,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 16,
    opacity: 0.5,
  },
  emptyText: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
    textAlign: "center",
  },
  modalCheck: {
    color: "#34d399",
    fontSize: 18,
    fontWeight: "bold",
    marginLeft: 10,
  },
  modalOptionText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
  modalOptionTextSelected: {
    color: "#60a5fa",
  },
});
