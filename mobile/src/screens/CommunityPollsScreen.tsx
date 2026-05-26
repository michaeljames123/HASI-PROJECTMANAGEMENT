import React, { useState, useEffect, useMemo, useCallback } from "react";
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
  Platform,
  Dimensions,
} from "react-native";
import { apiGet, apiPost } from "../lib/api";

const { width } = Dimensions.get("window");

type PollItem = {
  id: number;
  question: string;
  options: string[];
  counts: number[];
  totalVotes: number;
  createdAt: number;
  isActive: boolean;
  createdByEmail: string;
  myVote: { option_index: number; feedback: string | null } | null;
};

interface CommunityPollsScreenProps {
  isAdmin?: boolean;
}

export function CommunityPollsScreen({ isAdmin = false }: CommunityPollsScreenProps) {
  const [items, setItems] = useState<PollItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Create Poll state
  const [showCreate, setShowCreate] = useState(false);
  const [question, setQuestion] = useState("");
  const [opt1, setOpt1] = useState("");
  const [opt2, setOpt2] = useState("");
  const [opt3, setOpt3] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Feedback state
  const [feedbackByPoll, setFeedbackByPoll] = useState<Record<number, string>>({});

  const load = async (isRefresh = false) => {
    if (!isRefresh && !items.length) setLoading(true);
    try {
      const res = await apiGet<{ items: PollItem[] }>("/api/community/polls");
      setItems(res.items ?? []);
    } catch (e) {
      console.error(e);
      Alert.alert("Error", "Failed to load polls");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load(true);
  }, []);

  const createPoll = async () => {
    const opts = [opt1, opt2, opt3].map((x) => x.trim()).filter(Boolean);
    if (!question.trim() || opts.length < 2) {
      Alert.alert("Error", "Provide question and at least 2 options");
      return;
    }
    setSubmitting(true);
    try {
      await apiPost("/api/community/polls", { question, options: opts });
      setQuestion("");
      setOpt1("");
      setOpt2("");
      setOpt3("");
      setShowCreate(false);
      await load(true);
      Alert.alert("Success", "Poll created");
    } catch (e) {
      Alert.alert("Error", "Failed to create poll");
    } finally {
      setSubmitting(false);
    }
  };

  const vote = async (pollId: number, optionIndex: number) => {
    try {
      await apiPost(`/api/community/polls/${pollId}/vote`, {
        optionIndex,
        feedback: feedbackByPoll[pollId] ?? "",
      });
      await load(true);
    } catch (e) {
      Alert.alert("Error", "Failed to vote");
    }
  };

  const active = useMemo(() => items.filter((p) => p.isActive), [items]);

  const renderPoll = (poll: PollItem) => (
    <View key={poll.id} style={styles.pollCard}>
      <View style={styles.pollHeader}>
        <Text style={styles.pollQuestion}>{poll.question}</Text>
        <Text style={styles.voteCount}>
          {poll.totalVotes} vote{poll.totalVotes === 1 ? "" : "s"}
        </Text>
      </View>

      <View style={styles.optionsContainer}>
        {poll.options.map((opt, idx) => {
          const count = poll.counts[idx] ?? 0;
          const pct = poll.totalVotes ? Math.round((count / poll.totalVotes) * 100) : 0;
          const selected = poll.myVote?.option_index === idx;

          return (
            <Pressable
              key={`${poll.id}_${idx}`}
              style={[styles.optionBtn, selected && styles.optionBtnSelected]}
              onPress={() => vote(poll.id, idx)}
            >
              <View style={styles.optionRow}>
                <Text style={[styles.optionText, selected && styles.optionTextSelected]}>{opt}</Text>
                <Text style={styles.optionStats}>{count} • {pct}%</Text>
              </View>
              <View style={styles.progressBarBg}>
                <View style={[styles.progressBarFill, { width: `${pct}%` }]} />
              </View>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.feedbackContainer}>
        <TextInput
          style={styles.feedbackInput}
          placeholder="Optional feedback..."
          placeholderTextColor="rgba(255,255,255,0.3)"
          value={feedbackByPoll[poll.id] ?? poll.myVote?.feedback ?? ""}
          onChangeText={(val) => setFeedbackByPoll(prev => ({ ...prev, [poll.id]: val }))}
          onBlur={() => {
            if (poll.myVote) {
              vote(poll.id, poll.myVote.option_index);
            }
          }}
        />
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      {/* ── Page Header ── */}
      <View style={styles.headerRow}>
        <View style={styles.headerTextContainer}>
          <View style={styles.titleRow}>
            <Text style={styles.headerIcon}>📊</Text>
            <Text style={styles.headerTitle}>Polls & Feedback</Text>
          </View>
          <Text style={styles.headerSubtitle}>Share your thoughts and vote on company polls.</Text>
        </View>
        {isAdmin && (
          <Pressable 
            style={[styles.newPollBtn, showCreate && { backgroundColor: "rgba(255,255,255,0.1)", borderColor: "rgba(255,255,255,0.2)" }]} 
            onPress={() => setShowCreate(!showCreate)}
          >
            <Text style={styles.newPollBtnText}>{showCreate ? "Cancel" : "+ New Poll"}</Text>
          </Pressable>
        )}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
        showsVerticalScrollIndicator={false}
      >
        {showCreate && isAdmin && (
          <View style={styles.createForm}>
            <Text style={styles.formTitle}>Create a New Poll</Text>
            <TextInput
              style={styles.input}
              placeholder="What's your question?"
              placeholderTextColor="rgba(255,255,255,0.3)"
              value={question}
              onChangeText={setQuestion}
            />
            <View style={styles.optionsGrid}>
              <TextInput style={styles.inputHalf} placeholder="Option 1" placeholderTextColor="rgba(255,255,255,0.3)" value={opt1} onChangeText={setOpt1} />
              <TextInput style={styles.inputHalf} placeholder="Option 2" placeholderTextColor="rgba(255,255,255,0.3)" value={opt2} onChangeText={setOpt2} />
              <TextInput style={styles.inputHalf} placeholder="Option 3 (Optional)" placeholderTextColor="rgba(255,255,255,0.3)" value={opt3} onChangeText={setOpt3} />
            </View>
            <Pressable
              style={[styles.submitBtn, submitting && { opacity: 0.5 }]}
              onPress={createPoll}
              disabled={submitting}
            >
              <Text style={styles.submitBtnText}>{submitting ? "Creating..." : "Publish Poll"}</Text>
            </Pressable>
          </View>
        )}

        {loading && !refreshing ? (
          <ActivityIndicator color="#3b82f6" style={{ marginTop: 40 }} />
        ) : active.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>No active polls right now.</Text>
          </View>
        ) : (
          active.map(renderPoll)
        )}
      </ScrollView>
    </View>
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
    paddingTop: 24,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  headerTextContainer: { flex: 1, marginRight: 12 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 4 },
  headerIcon: { fontSize: 24 },
  headerTitle: { fontSize: 22, fontWeight: "700", color: "#fff", letterSpacing: -0.5 },
  headerSubtitle: { fontSize: 12, color: "rgba(255,255,255,0.45)", lineHeight: 16 },
  newPollBtn: {
    backgroundColor: "#3b82f6",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#3b82f6",
  },
  newPollBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },

  scroll: { flex: 1 },
  scrollContent: { padding: 20, paddingBottom: 100 },

  emptyState: {
    padding: 40,
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.02)",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)",
  },
  emptyText: { color: "rgba(255,255,255,0.3)", fontSize: 15 },

  createForm: {
    backgroundColor: "rgba(255,255,255,0.04)",
    padding: 20,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    marginBottom: 24,
  },
  formTitle: { color: "#fff", fontSize: 16, fontWeight: "700", marginBottom: 16 },
  input: {
    backgroundColor: "rgba(0,0,0,0.3)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 14,
    padding: 16,
    color: "#fff",
    fontSize: 15,
    marginBottom: 12,
  },
  optionsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 16 },
  inputHalf: {
    flex: 1,
    minWidth: "45%",
    backgroundColor: "rgba(0,0,0,0.3)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 14,
    padding: 14,
    color: "#fff",
    fontSize: 14,
  },
  submitBtn: { backgroundColor: "#2563eb", padding: 16, borderRadius: 16, alignItems: "center" },
  submitBtnText: { color: "#fff", fontWeight: "800", fontSize: 16 },

  pollCard: {
    backgroundColor: "#11111a",
    padding: 20,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    marginBottom: 16,
  },
  pollHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 },
  pollQuestion: { flex: 1, color: "#fff", fontSize: 18, fontWeight: "700", marginRight: 12, lineHeight: 24 },
  voteCount: { color: "rgba(255,255,255,0.4)", fontSize: 12, fontWeight: "600" },
  optionsContainer: { gap: 12, marginBottom: 16 },
  optionBtn: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    borderRadius: 16,
    padding: 16,
    overflow: "hidden",
  },
  optionBtnSelected: { backgroundColor: "rgba(59, 130, 246, 0.15)", borderColor: "rgba(59, 130, 246, 0.4)" },
  optionRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  optionText: { color: "rgba(255,255,255,0.9)", fontSize: 15, fontWeight: "600" },
  optionTextSelected: { color: "#60a5fa", fontWeight: "700" },
  optionStats: { color: "rgba(255,255,255,0.4)", fontSize: 12, fontWeight: "700" },
  progressBarBg: { height: 6, backgroundColor: "rgba(255,255,255,0.05)", borderRadius: 3, overflow: "hidden" },
  progressBarFill: { height: 6, backgroundColor: "#3b82f6", borderRadius: 3 },
  feedbackContainer: { marginTop: 8 },
  feedbackInput: {
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 14,
    padding: 14,
    color: "#fff",
    fontSize: 14,
  },
});
