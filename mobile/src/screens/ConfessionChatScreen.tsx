import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  Alert,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Vibration,
  Dimensions,
  RefreshControl,
} from "react-native";
import { apiGet, apiPost, apiPatch, apiDelete } from "../lib/api";

const { width, height } = Dimensions.get("window");

const CONFESSION_EMOJIS = ["❤️", "😂", "🔥"] as const;

interface Confession {
  id: string;
  body: string;
  aliasId: string;
  alias: {
    name: string;
    color: string;
  };
  isPinned: boolean;
  isManualPin: boolean;
  isHidden: boolean;
  flagCount: number;
  replyToId?: string | null;
  replyTo?: {
    body: string;
    aliasName: string;
  } | null;
  totalReacts: number;
  createdAt: number;
  reactions: Array<{ emoji: string; count: number; reacted: boolean }>;
}

interface ConfessionChatScreenProps {
  isAdmin?: boolean;
  userId?: string | number;
}

export function ConfessionChatScreen({
  isAdmin = false,
  userId,
}: ConfessionChatScreenProps) {
  const [confessions, setConfessions] = useState<Confession[]>([]);
  const [pinnedItem, setPinnedItem] = useState<Confession | null>(null);
  const [alias, setAlias] = useState<{
    id: string;
    name: string;
    color: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState("");
  const [replyTo, setReplyTo] = useState<Confession | null>(null);
  const [sending, setSending] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);

  const fetchAlias = async () => {
    try {
      const res = await apiGet<{ alias: any }>("/api/confessions/alias");
      if (res.alias) {
        setAlias(res.alias);
      }
    } catch (e) {
      console.error("Failed to fetch alias", e);
    }
  };

  const generateAlias = async () => {
    try {
      const res = await apiPost<{ alias: any }>("/api/confessions/alias");
      setAlias(res.alias);
    } catch (e) {
      Alert.alert("Error", "Failed to generate alias");
    }
  };

  const fetchData = async (isRefresh = false) => {
    if (!isRefresh && !confessions.length) setLoading(true);
    try {
      const [cRes, pRes] = await Promise.all([
        apiGet<{ items: Confession[] }>("/api/confessions"),
        apiGet<{ item: Confession | null }>("/api/confessions/pinned"),
      ]);
      setConfessions(cRes.items || []);
      setPinnedItem(pRes.item);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchAlias();
    fetchData();
    const inv = setInterval(() => fetchData(true), 15000);
    return () => clearInterval(inv);
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchData(true);
  }, []);

  const handleSend = async () => {
    if (!message.trim() || sending) return;
    setSending(true);
    try {
      await apiPost("/api/confessions", {
        body: message.trim(),
        replyToId: replyTo?.id || null,
      });
      setMessage("");
      setReplyTo(null);
      await fetchData(true);
      setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 300);
    } catch (e) {
      Alert.alert("Error", "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const handleReact = async (id: string, emoji: string) => {
    try {
      Vibration.vibrate(10);
      await apiPost(`/api/confessions/${id}/react`, { emoji });
      fetchData(true);
    } catch (e) {
      console.error("Reaction failed", e);
    }
  };

  const handleFlag = async (id: string) => {
    Alert.alert("Flag Content", "Report this message as inappropriate?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Report",
        style: "destructive",
        onPress: async () => {
          try {
            await apiPost(`/api/confessions/${id}/flag`);
            Alert.alert("Success", "Reported to moderators");
          } catch (e) {
            Alert.alert("Error", "Failed to flag");
          }
        },
      },
    ]);
  };

  const handleToggleHide = async (id: string, isCurrentlyHidden: boolean) => {
    try {
      await apiPatch(`/api/confessions/${id}/hide`, {
        action: isCurrentlyHidden ? "unhide" : "hide",
      });
      fetchData(true);
    } catch (e) {
      Alert.alert("Error", "Failed to update moderation");
    }
  };

  const renderMessage = (item: Confession) => {
    const isOwner = item.aliasId === alias?.id;
    const reactions = item.reactions || [];
    const sortedReactions = [...reactions].sort((a, b) => b.count - a.count);
    const topReaction = sortedReactions[0];
    const totalReacts = reactions.reduce((sum, r) => sum + (r.count || 0), 0);

    return (
      <View
        key={item.id}
        style={[
          styles.msgContainer,
          item.isHidden && { opacity: 0.5 },
          isOwner ? { alignItems: "flex-end" } : { alignItems: "flex-start" },
        ]}
      >
        {item.replyTo && (
          <View style={[styles.replyInfo, isOwner && { alignSelf: "flex-end" }]}>
            <Text style={styles.replyInfoText} numberOfLines={1}>
              Replying to {item.replyTo.aliasName}: {item.replyTo.body}
            </Text>
          </View>
        )}

        <View style={[styles.msgWrapper, isOwner ? { flexDirection: "row-reverse" } : { flexDirection: "row" }]}>
          {/* Avatar */}
          <View style={[styles.avatar, { backgroundColor: item.alias?.color || "#f59e0b" }]}>
            <Text style={styles.avatarText}>
              {item.alias?.name?.substring(0, 2).toUpperCase() || "AN"}
            </Text>
          </View>

          <View style={[styles.bubbleWrapper, isOwner ? { marginRight: 12, alignItems: "flex-end" } : { marginLeft: 12, alignItems: "flex-start" }]}>
            <View style={[styles.msgHeader, isOwner && { justifyContent: "flex-end" }]}>
              {!isOwner && (
                <Text style={[styles.aliasText, { color: item.alias?.color || "#f59e0b" }]}>
                  {item.alias?.name}
                </Text>
              )}
              <Text style={styles.timeText}>
                {new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </Text>
            </View>

            <View style={[styles.bubble, isOwner ? styles.bubbleRight : styles.bubbleLeft, isAdmin && item.flagCount >= 3 && styles.bubbleFlagged]}>
              <Text style={styles.bodyText}>{item.body}</Text>
            </View>

            <View style={[styles.reactionRow, isOwner && { justifyContent: "flex-end" }]}>
              {totalReacts > 0 && topReaction && (
                <View style={styles.reactionPill}>
                  <Text style={styles.reactionPillText}>{topReaction.emoji} {totalReacts}</Text>
                </View>
              )}
              {CONFESSION_EMOJIS.map((emoji) => (
                <Pressable key={emoji} onPress={() => handleReact(item.id, emoji)} style={styles.addReactBtn}>
                  <Text style={styles.addReactText}>{emoji}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => setReplyTo(item)} style={styles.addReactBtn}>
                <Text style={styles.addReactText}>💬</Text>
              </Pressable>
              <Pressable onPress={() => handleFlag(item.id)} style={styles.addReactBtn}>
                <Text style={styles.addReactText}>⚠️</Text>
              </Pressable>
              {isAdmin && (
                <Pressable onPress={() => handleToggleHide(item.id, item.isHidden)} style={styles.addReactBtn}>
                  <Text style={styles.addReactText}>{item.isHidden ? "👁️" : "🙈"}</Text>
                </Pressable>
              )}
              {(isAdmin || isOwner) && (
                <Pressable onPress={() => {
                  Alert.alert("Delete", "Delete this message?", [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete", style: "destructive", onPress: async () => {
                        await apiDelete(`/api/confessions/${item.id}`);
                        fetchData(true);
                      }
                    }
                  ]);
                }} style={styles.addReactBtn}>
                  <Text style={styles.addReactText}>🗑️</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </View>
    );
  };

  if (!alias) {
    return (
      <View style={styles.onboarding}>
        <View style={styles.onboardingCard}>
          <Text style={styles.onboardingEmoji}>🤫</Text>
          <Text style={styles.onboardingTitle}>Anonymous Wall</Text>
          <Text style={styles.onboardingDesc}>
            Share your thoughts, secrets, and feedback without revealing your identity.
            You'll be assigned a random alias every time you enter.
          </Text>
          <Pressable style={styles.enterBtn} onPress={generateAlias}>
            <Text style={styles.enterBtnText}>Enter the Wall</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
    >
      {/* ── Fixed Header ── */}
      <View style={styles.headerRow}>
        <View style={styles.headerTextContainer}>
          <View style={styles.titleRow}>
            <Text style={styles.headerIcon}>🤫</Text>
            <Text style={styles.headerTitle}>Anonymous Wall</Text>
          </View>
          <Text style={styles.headerSubtitle}>Post freely and anonymously. Your identity is hidden.</Text>
        </View>
        <Pressable style={styles.aliasBadge} onPress={() => {
          Alert.alert("Alias", `You are currently posting as ${alias.name}.`, [
            { text: "Refresh Alias", onPress: generateAlias },
            { text: "OK", style: "cancel" }
          ]);
        }}>
          <Text style={[styles.aliasBadgeText, { color: "#ef4444" }]}>{alias.name}</Text>
        </Pressable>
      </View>

      {pinnedItem && (
        <View style={styles.pinnedBanner}>
          <Text style={styles.pinnedTitle}>📌 PINNED</Text>
          <Text style={styles.pinnedText} numberOfLines={1}>{pinnedItem.body}</Text>
        </View>
      )}

      {/* ── Scrollable Feed ── */}
      <ScrollView
        ref={scrollViewRef}
        style={styles.feed}
        contentContainerStyle={styles.feedContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
        onContentSizeChange={() => !replyTo && scrollViewRef.current?.scrollToEnd({ animated: true })}
        showsVerticalScrollIndicator={false}
      >
        {loading && !refreshing ? (
          <ActivityIndicator color="#3b82f6" style={{ marginTop: 40 }} />
        ) : confessions.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyStateText}>The wall is empty. Be the first to speak!</Text>
          </View>
        ) : (
          confessions.slice().reverse().map(renderMessage)
        )}
      </ScrollView>

      {/* ── Fixed Input Area ── */}
      <View style={styles.inputArea}>
        {replyTo && (
          <View style={styles.replyPreview}>
            <Text style={styles.replyPreviewText} numberOfLines={1}>
              Replying to {replyTo.alias.name}: {replyTo.body}
            </Text>
            <Pressable onPress={() => setReplyTo(null)}>
              <Text style={styles.closeReply}>✕</Text>
            </Pressable>
          </View>
        )}
        <View style={styles.inputRow}>
          <TextInput
            style={styles.inputPill}
            placeholder="What's on your mind?"
            placeholderTextColor="rgba(255,255,255,0.3)"
            value={message}
            onChangeText={setMessage}
            multiline
            maxLength={500}
          />
          <Pressable
            style={[styles.sendBtn, !message.trim() && { opacity: 0.5, backgroundColor: "#1e293b" }]}
            onPress={handleSend}
            disabled={!message.trim() || sending}
          >
            {sending ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.sendIcon}>➤</Text>}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0b0b10" },

  // Header
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
    backgroundColor: "#0b0b10",
  },
  headerTextContainer: { flex: 1, marginRight: 12 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 2 },
  headerIcon: { fontSize: 22 },
  headerTitle: { fontSize: 20, fontWeight: "700", color: "#fff", letterSpacing: -0.5 },
  headerSubtitle: { fontSize: 11, color: "rgba(255,255,255,0.4)", lineHeight: 14 },
  aliasBadge: {
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  aliasBadgeText: { fontSize: 11, fontWeight: "700" },

  pinnedBanner: {
    backgroundColor: "rgba(59, 130, 246, 0.08)",
    paddingHorizontal: 20,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderColor: "rgba(59, 130, 246, 0.15)",
  },
  pinnedTitle: { color: "#3b82f6", fontWeight: "800", fontSize: 10, marginRight: 10, letterSpacing: 0.5 },
  pinnedText: { color: "rgba(255,255,255,0.8)", fontSize: 11, flex: 1 },

  // Feed
  feed: { flex: 1 },
  feedContent: { padding: 16, paddingBottom: 40 },
  emptyState: { alignItems: "center", marginTop: 100 },
  emptyStateText: { color: "rgba(255,255,255,0.2)", fontSize: 14 },

  // Messages
  msgContainer: { marginBottom: 24, width: "100%" },
  replyInfo: { marginBottom: 4, paddingHorizontal: 12, maxWidth: "80%" },
  replyInfoText: { color: "rgba(255,255,255,0.3)", fontSize: 11, fontStyle: "italic" },
  msgWrapper: { width: "100%" },
  avatar: { width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center", marginTop: 4 },
  avatarText: { color: "#fff", fontSize: 11, fontWeight: "bold" },
  bubbleWrapper: { flex: 1 },
  msgHeader: { flexDirection: "row", alignItems: "baseline", marginBottom: 6, gap: 8 },
  aliasText: { fontSize: 13, fontWeight: "700" },
  timeText: { fontSize: 10, color: "rgba(255,255,255,0.3)" },
  bubble: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)",
    minWidth: 200,
    maxWidth: "100%",
  },
  bubbleLeft: { backgroundColor: "#161621", borderTopLeftRadius: 4 },
  bubbleRight: { backgroundColor: "#2563eb", borderColor: "#3b82f6", borderTopRightRadius: 4 },
  bubbleFlagged: { borderColor: "#ef4444", borderWidth: 1.5 },
  bodyText: { color: "#fff", fontSize: 15, lineHeight: 22 },

  // Reactions & Actions
  reactionRow: { flexDirection: "row", flexWrap: "wrap", marginTop: 10, gap: 6 },
  reactionPill: { backgroundColor: "rgba(255,255,255,0.08)", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" },
  reactionPillText: { color: "#fff", fontSize: 11, fontWeight: "600" },
  addReactBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.04)", justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.02)" },
  addReactText: { fontSize: 13 },

  // Input Area
  inputArea: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: Platform.OS === "ios" ? 34 : 16,
    backgroundColor: "#0d0d14",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
  },
  replyPreview: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: "rgba(255,255,255,0.03)", padding: 10, borderRadius: 12, marginBottom: 12, borderWidth: 1, borderColor: "rgba(255,255,255,0.05)" },
  replyPreviewText: { color: "rgba(255,255,255,0.5)", fontSize: 12, flex: 1 },
  closeReply: { color: "#fff", paddingHorizontal: 8 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  inputPill: {
    flex: 1,
    backgroundColor: "#161621",
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 12,
    color: "#fff",
    fontSize: 15,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  sendBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#2563eb",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#2563eb",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  sendIcon: { color: "#fff", fontSize: 20, marginLeft: 2 },

  // Onboarding
  onboarding: { flex: 1, backgroundColor: "#0b0b10", justifyContent: "center", alignItems: "center", padding: 30 },
  onboardingCard: { backgroundColor: "#11111a", padding: 32, borderRadius: 32, borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", alignItems: "center", width: "100%" },
  onboardingEmoji: { fontSize: 64, marginBottom: 20 },
  onboardingTitle: { fontSize: 24, fontWeight: "800", color: "#fff", marginBottom: 12 },
  onboardingDesc: { fontSize: 14, color: "rgba(255,255,255,0.5)", textAlign: "center", lineHeight: 22, marginBottom: 32 },
  enterBtn: { backgroundColor: "#2563eb", paddingVertical: 16, paddingHorizontal: 40, borderRadius: 20, width: "100%", alignItems: "center" },
  enterBtnText: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
