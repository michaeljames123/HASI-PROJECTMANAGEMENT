import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  RefreshControl,
  Alert,
  TextInput,
  Image,
  Dimensions,
  Platform,
  Modal,
} from "react-native";
import { apiGet, apiPost, apiPatch, apiDelete } from "../lib/api";

const { width } = Dimensions.get("window");

type AnnouncementType = "ANNOUNCEMENT" | "EVENT" | "URGENT" | "DEADLINE" | "HOLIDAY";

interface Announcement {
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
}

interface BulletinBoardScreenProps {
  isAdmin?: boolean;
}

const FILTERS: { label: string; value: string }[] = [
  { label: "All", value: "ALL" },
  { label: "Announcements", value: "ANNOUNCEMENT" },
  { label: "Events", value: "EVENT" },
  { label: "Deadlines", value: "DEADLINE" },
  { label: "Urgent", value: "URGENT" },
  { label: "Holidays", value: "HOLIDAY" },
];

export function BulletinBoardScreen({ isAdmin = false }: BulletinBoardScreenProps) {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filterType, setFilterType] = useState<string>("ALL");

  // Create Post state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newType, setNewType] = useState<AnnouncementType>("ANNOUNCEMENT");
  const [newCoverImage, setNewCoverImage] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [isPublished, setIsPublished] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Type Picker Modal state
  const [showTypePicker, setShowTypePicker] = useState(false);

  const fetchAnnouncements = async (isRefresh = false) => {
    if (!isRefresh && !announcements.length) setLoading(true);
    try {
      const qs = filterType !== "ALL" ? `?type=${filterType}` : "";
      const res = await apiGet<{ items: any[] }>(`/api/bulletin${qs}`);

      const items = (res.items || []).map((item: any) => ({
        id: String(item.id),
        title: item.title || "",
        body: item.body || "",
        type: item.type || "ANNOUNCEMENT",
        is_pinned: item.is_pinned || item.isPinned || false,
        is_published: item.is_published || item.isPublished || true,
        cover_image: item.cover_image || item.coverImage || null,
        event_start: item.event_start || item.eventStart || null,
        event_end: item.event_end || item.eventEnd || null,
        author_id: item.author_id || item.authorId || 0,
        author_name: item.author?.name || item.author_name || "Unknown",
        created_at: item.created_at || item.createdAt || Date.now(),
        updated_at: item.updated_at || item.updatedAt || Date.now(),
      })) as Announcement[];

      setAnnouncements(items);
    } catch (e) {
      console.error("Failed to fetch bulletin:", e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchAnnouncements();
  }, [filterType]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchAnnouncements(true);
  }, [filterType]);

  const handlePin = async (item: Announcement) => {
    try {
      await apiPatch(`/api/bulletin/${item.id}/pin`, { isPinned: !item.is_pinned });
      fetchAnnouncements(true);
    } catch {
      Alert.alert("Error", "Failed to toggle pin");
    }
  };

  const handleDelete = async (id: string) => {
    Alert.alert("Delete Post", "Are you sure you want to delete this post?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await apiDelete(`/api/bulletin/${id}`);
            fetchAnnouncements(true);
          } catch {
            Alert.alert("Error", "Failed to delete");
          }
        },
      },
    ]);
  };

  const handleCreatePost = async () => {
    if (!newTitle.trim() || !newBody.trim()) {
      Alert.alert("Error", "Please fill out all fields");
      return;
    }
    setSubmitting(true);
    try {
      await apiPost("/api/bulletin", {
        title: newTitle.trim(),
        body: newBody.trim(),
        type: newType,
        coverImage: newCoverImage.trim() || null,
        isPinned: isPinned,
        isPublished: isPublished,
      });
      setShowCreateModal(false);
      resetForm();
      fetchAnnouncements(true);
    } catch {
      Alert.alert("Error", "Failed to create announcement");
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setNewTitle("");
    setNewBody("");
    setNewType("ANNOUNCEMENT");
    setNewCoverImage("");
    setIsPinned(false);
    setIsPublished(true);
  };

  const pinnedItems = announcements.filter(a => a.is_pinned);
  const latestItems = announcements.filter(a => !a.is_pinned);

  const renderCard = (item: Announcement) => {
    const typeStyles: Record<AnnouncementType, { bg: string; text: string; border: string; icon: string; label: string }> = {
      ANNOUNCEMENT: { bg: "rgba(59,130,246,0.15)", text: "#93c5fd", border: "rgba(59,130,246,0.3)", icon: "📢", label: "Announcement" },
      EVENT: { bg: "rgba(168,85,247,0.15)", text: "#d8b4fe", border: "rgba(168,85,247,0.3)", icon: "🗓️", label: "Event" },
      DEADLINE: { bg: "rgba(239,68,68,0.15)", text: "#fca5a5", border: "rgba(239,68,68,0.3)", icon: "⏳", label: "Deadline" },
      HOLIDAY: { bg: "rgba(34,197,94,0.15)", text: "#86efac", border: "rgba(34,197,94,0.3)", icon: "🎉", label: "Holiday" },
      URGENT: { bg: "rgba(249,115,22,0.15)", text: "#fdba74", border: "rgba(249,115,22,0.6)", icon: "🚨", label: "Urgent" },
    };

    const style = typeStyles[item.type] || typeStyles.ANNOUNCEMENT;

    return (
      <View key={item.id} style={[styles.card, item.is_pinned && styles.pinnedCard]}>
        <View style={styles.cardHeader}>
          <View style={styles.typeBadge}>
            <Text style={styles.typeIcon}>{style.icon}</Text>
            <Text style={[styles.typeLabel, { color: style.text }]}>{style.label}</Text>
          </View>
          {isAdmin && (
            <View style={styles.cardActions}>
              <Pressable onPress={() => handlePin(item)} style={styles.actionBtn}>
                <Text style={styles.actionIcon}>{item.is_pinned ? "📍" : "📌"}</Text>
              </Pressable>
              <Pressable onPress={() => handleDelete(item.id)} style={styles.actionBtn}>
                <Text style={styles.actionIcon}>🗑️</Text>
              </Pressable>
            </View>
          )}
        </View>
        <Text style={styles.cardTitle}>{item.title}</Text>
        <Text style={styles.cardBody} numberOfLines={3}>{item.body}</Text>
        <View style={styles.cardFooter}>
          <Text style={styles.cardAuthor}>{item.author_name}</Text>
          <Text style={styles.cardDate}>
            {new Date(item.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* ── Fixed Page Header ── */}
      <View style={styles.headerRow}>
        <View style={styles.headerTextContainer}>
          <View style={styles.titleRow}>
            <Text style={styles.headerIcon}>📋</Text>
            <Text style={styles.headerTitle}>Bulletin Board</Text>
          </View>
          <Text style={styles.headerSubtitle}>Company announcements, events, and important notices.</Text>
        </View>
        {isAdmin && (
          <Pressable style={styles.newPostBtn} onPress={() => setShowCreateModal(true)}>
            <Text style={styles.newPostBtnText}>+ New Post</Text>
          </Pressable>
        )}
      </View>

      {/* ── Fixed Filter Chips ── */}
      <View style={styles.chipsContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipsScroll}
          contentContainerStyle={styles.chipsContent}
        >
          {FILTERS.map(f => {
            const active = filterType === f.value;
            return (
              <Pressable
                key={f.value}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setFilterType(f.value)}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
        showsVerticalScrollIndicator={false}
      >

        {/* ── PINNED section ── */}
        <View style={styles.section}>
          <View style={styles.sectionLabelRow}>
            <Text style={styles.sectionEmoji}>📌</Text>
            <Text style={styles.sectionLabel}>PINNED</Text>
          </View>
          {pinnedItems.length > 0 ? (
            pinnedItems.map(renderCard)
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyCardText}>No pinned items.</Text>
            </View>
          )}
        </View>

        {/* ── LATEST section ── */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>LATEST</Text>
          {loading && !refreshing ? (
            <ActivityIndicator size="small" color="#3b82f6" style={{ marginTop: 24 }} />
          ) : latestItems.length > 0 ? (
            latestItems.map(renderCard)
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyCardText}>No announcements match this filter.</Text>
            </View>
          )}
        </View>

        <View style={{ height: 60 }} />
      </ScrollView>

      {/* ── New Post Modal ── */}
      <Modal
        visible={showCreateModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowCreateModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            {/* Header */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Post</Text>
              <Pressable onPress={() => setShowCreateModal(false)} style={styles.modalCloseBtn}>
                <Text style={styles.modalCloseText}>✕</Text>
              </Pressable>
            </View>

            <ScrollView style={styles.modalBody} showsVerticalScrollIndicator={false}>
              {/* Title */}
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Title *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Important company update..."
                  placeholderTextColor="rgba(255,255,255,0.3)"
                  value={newTitle}
                  onChangeText={setNewTitle}
                />
              </View>

              {/* Type */}
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Type *</Text>
                <Pressable
                  style={styles.selectorInput}
                  onPress={() => setShowTypePicker(true)}
                >
                  <Text style={styles.selectorValue}>
                    {FILTERS.find(f => f.value === newType)?.label || "Select Type"}
                  </Text>
                  <Text style={styles.selectorChevron}>▼</Text>
                </Pressable>
              </View>

              {/* Message Body */}
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Message Body *</Text>
                <TextInput
                  style={[styles.input, styles.textarea]}
                  placeholder="Write your announcement here..."
                  placeholderTextColor="rgba(255,255,255,0.3)"
                  value={newBody}
                  onChangeText={setNewBody}
                  multiline
                  numberOfLines={6}
                />
              </View>

              {/* Cover Image URL */}
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Cover Image URL</Text>
                <TextInput
                  style={styles.input}
                  placeholder="https://..."
                  placeholderTextColor="rgba(255,255,255,0.3)"
                  value={newCoverImage}
                  onChangeText={setNewCoverImage}
                />
              </View>

              {/* Checkboxes */}
              <View style={styles.checkboxContainer}>
                <Pressable onPress={() => setIsPinned(!isPinned)} style={styles.checkboxRow}>
                  <View style={[styles.checkboxBox, isPinned && styles.checkboxChecked]}>
                    {isPinned && <Text style={styles.checkboxCheck}>✓</Text>}
                  </View>
                  <Text style={styles.checkboxText}>📌 Pin to top</Text>
                </Pressable>

                <Pressable onPress={() => setIsPublished(!isPublished)} style={styles.checkboxRow}>
                  <View style={[styles.checkboxBox, isPublished && styles.checkboxChecked]}>
                    {isPublished && <Text style={styles.checkboxCheck}>✓</Text>}
                  </View>
                  <Text style={styles.checkboxText}>👁 Publish immediately</Text>
                </Pressable>
              </View>
              <View style={{ height: 20 }} />
            </ScrollView>

            {/* Footer */}
            <View style={styles.modalFooter}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => setShowCreateModal(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.submitBtn, submitting && { opacity: 0.7 }]}
                onPress={handleCreatePost}
                disabled={submitting}
              >
                <Text style={styles.submitBtnText}>
                  {submitting ? "Posting..." : "Post Announcement"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Type Picker Overlay */}
        <Modal
          visible={showTypePicker}
          transparent
          animationType="fade"
          onRequestClose={() => setShowTypePicker(false)}
        >
          <Pressable
            style={styles.pickerBackdrop}
            onPress={() => setShowTypePicker(false)}
          >
            <View style={styles.pickerCard}>
              <Text style={styles.pickerTitle}>Select Type</Text>
              {FILTERS.filter(f => f.value !== "ALL").map(f => (
                <Pressable
                  key={f.value}
                  style={[styles.pickerOption, newType === f.value && styles.pickerOptionActive]}
                  onPress={() => {
                    setNewType(f.value as AnnouncementType);
                    setShowTypePicker(false);
                  }}
                >
                  <Text style={[styles.pickerOptionText, newType === f.value && styles.pickerOptionTextActive]}>
                    {f.label}
                  </Text>
                  {newType === f.value && <Text style={styles.pickerCheck}>✓</Text>}
                </Pressable>
              ))}
            </View>
          </Pressable>
        </Modal>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0b0b10" },
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: 40 },

  // Header
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 16,
  },
  headerTextContainer: { flex: 1, marginRight: 12 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 6 },
  headerIcon: { fontSize: 24 },
  headerTitle: { fontSize: 24, fontWeight: "700", color: "#fff", letterSpacing: -0.5 },
  headerSubtitle: { fontSize: 13, color: "rgba(255,255,255,0.5)", lineHeight: 18 },
  newPostBtn: {
    backgroundColor: "#3b82f6",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    elevation: 4,
  },
  newPostBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },

  // Filter Chips
  chipsContainer: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  chipsScroll: {},
  chipsContent: { paddingHorizontal: 20, gap: 10 },
  chip: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 24,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  chipActive: { backgroundColor: "rgba(255,255,255,0.15)", borderColor: "rgba(255,255,255,0.3)" },
  chipText: { color: "rgba(255,255,255,0.4)", fontSize: 13, fontWeight: "600" },
  chipTextActive: { color: "#fff" },

  // Sections
  section: { paddingHorizontal: 20, marginBottom: 28 },
  sectionLabelRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 },
  sectionEmoji: { fontSize: 14 },
  sectionLabel: { color: "rgba(255,255,255,0.3)", fontSize: 12, fontWeight: "800", letterSpacing: 1.5, textTransform: "uppercase" },

  // Empty State
  emptyCard: { backgroundColor: "rgba(255,255,255,0.03)", borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.05)", paddingVertical: 40, alignItems: "center", justifyContent: "center" },
  emptyCardText: { color: "rgba(255,255,255,0.25)", fontSize: 14, fontWeight: "500" },

  // Announcement Cards
  card: { backgroundColor: "#11111a", borderRadius: 18, borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", padding: 18, marginBottom: 14 },
  pinnedCard: { borderColor: "rgba(255,255,255,0.15)", backgroundColor: "#161621" },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  typeBadge: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.05)", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  typeIcon: { fontSize: 12 },
  typeLabel: { fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  cardActions: { flexDirection: "row", gap: 12 },
  actionBtn: { padding: 4 },
  actionIcon: { fontSize: 16 },
  cardTitle: { color: "#fff", fontSize: 17, fontWeight: "700", marginBottom: 8, lineHeight: 24 },
  cardBody: { color: "rgba(255,255,255,0.6)", fontSize: 14, lineHeight: 21, marginBottom: 16 },
  cardFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 12, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.06)" },
  cardAuthor: { color: "rgba(255,255,255,0.4)", fontSize: 12, fontWeight: "600" },
  cardDate: { color: "rgba(255,255,255,0.3)", fontSize: 12 },

  // Modal 
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.8)", justifyContent: "center", padding: 16 },
  modalCard: { backgroundColor: "#0f0f15", borderRadius: 24, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", overflow: "hidden", maxHeight: "90%" },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 20, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)" },
  modalTitle: { color: "#fff", fontSize: 20, fontWeight: "700" },
  modalCloseBtn: { width: 32, height: 32, borderRadius: 16, justifyContent: "center", alignItems: "center" },
  modalCloseText: { color: "rgba(255,255,255,0.5)", fontSize: 20 },
  modalBody: { padding: 20 },
  field: { marginBottom: 20 },
  fieldLabel: { color: "rgba(255,255,255,0.7)", fontSize: 13, fontWeight: "700", marginBottom: 8 },
  input: { backgroundColor: "rgba(255,255,255,0.05)", borderRadius: 12, padding: 16, color: "#fff", fontSize: 15, borderWidth: 1, borderColor: "rgba(255,255,255,0.08)" },
  selectorInput: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)"
  },
  selectorValue: { color: "#fff", fontSize: 15 },
  selectorChevron: { color: "rgba(255,255,255,0.3)", fontSize: 10 },
  textarea: { height: 120, textAlignVertical: "top" },
  checkboxContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 20,
    marginTop: 10,
    paddingTop: 20,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.05)"
  },
  checkboxRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  checkboxBox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.3)", alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: "#3b82f6", borderColor: "#3b82f6" },
  checkboxCheck: { color: "#fff", fontSize: 12, fontWeight: "700" },
  checkboxText: { color: "#fff", fontSize: 14, fontWeight: "600" },

  // Footer
  modalFooter: {
    padding: 20,
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    backgroundColor: "rgba(0,0,0,0.2)",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.05)"
  },
  cancelBtn: { paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.05)", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" },
  cancelBtnText: { color: "#fff", fontSize: 14, fontWeight: "700" },
  submitBtn: { backgroundColor: "#3b82f6", paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12, shadowColor: "#3b82f6", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8 },
  submitBtnText: { color: "#fff", fontSize: 14, fontWeight: "700" },

  // Picker
  pickerBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center", alignItems: "center", padding: 40 },
  pickerCard: { backgroundColor: "#15151e", width: "100%", borderRadius: 20, padding: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" },
  pickerTitle: { color: "rgba(255,255,255,0.5)", fontSize: 12, fontWeight: "800", textTransform: "uppercase", marginBottom: 16, marginLeft: 8 },
  pickerOption: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 16, borderRadius: 12 },
  pickerOptionActive: { backgroundColor: "rgba(59,130,246,0.1)" },
  pickerOptionText: { color: "rgba(255,255,255,0.7)", fontSize: 15, fontWeight: "600" },
  pickerOptionTextActive: { color: "#3b82f6" },
  pickerCheck: { color: "#3b82f6", fontSize: 16 },
});
