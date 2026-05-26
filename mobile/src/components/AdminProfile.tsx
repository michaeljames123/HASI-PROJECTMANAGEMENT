import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  Pressable,
  Image,
  Alert,
  ScrollView,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

type Me = {
  id?: string | number;
  email?: string;
  name?: string | null;
  age?: number | null;
  position?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
};

const PROFILE_KEY = "admin_profile_v1";

export function AdminProfile({ me }: { me?: Me | null }) {
  const [displayName, setDisplayName] = useState<string>(me?.name ?? "");
  const [age, setAge] = useState<string>(me?.age != null ? String(me.age) : "");
  const [position, setPosition] = useState<string>(me?.position ?? "");
  const [bio, setBio] = useState<string>(me?.bio ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(me?.avatarUrl ?? null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const raw = await AsyncStorage.getItem(PROFILE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          setDisplayName(parsed.displayName ?? displayName);
          setAge(parsed.age != null ? String(parsed.age) : age);
          setPosition(parsed.position ?? position);
          setBio(parsed.bio ?? bio);
          setAvatarUrl(parsed.avatarUrl ?? avatarUrl);
        }
      } catch (e) {
        // ignore
      }
    };
    load();
  }, []);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 2500);
  };

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        displayName: displayName.trim() || null,
        age: age ? Number(age) : null,
        position: position.trim() || null,
        bio: bio.trim() || null,
        avatarUrl,
      };
      await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(payload));
      showToast("Profile saved successfully");
    } catch (e) {
      showToast("Failed to save profile");
    } finally {
      setSaving(false);
    }
  };

  const getInitials = () => {
    if (displayName.trim()) {
      return displayName.trim().split(" ").map(p => p[0]).join("").toUpperCase().slice(0, 2);
    }
    return (me?.email ?? "AD").substring(0, 2).toUpperCase();
  };

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      {/* Header */}
      <View style={styles.headerContainer}>
        <Text style={styles.headerTitle}>Admin Profile</Text>
        <Text style={styles.headerSubtitle}>Manage your profile information</Text>
      </View>

      {/* Toast */}
      {toast && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* Card */}
      <View style={styles.card}>
        {/* Avatar Section */}
        <View style={styles.avatarSection}>
          <View style={styles.avatarWrapper}>
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Text style={styles.avatarInitials}>{getInitials()}</Text>
              </View>
            )}
            <Pressable
              style={styles.cameraBtn}
              onPress={() => Alert.alert("Avatar", "Use image upload in a future step")}
            >
              <Text style={styles.cameraBtnText}>📷</Text>
            </Pressable>
          </View>

          <View style={styles.profileInfo}>
            <Text style={styles.profileName}>{displayName || "No name set"}</Text>
            <Text style={styles.profileEmail}>{me?.email ?? "admin@example.com"}</Text>
          </View>
        </View>

        {/* Divider */}
        <View style={styles.divider} />

        {/* Form Fields */}
        <View style={styles.formSection}>
          <View>
            <Text style={styles.label}>DISPLAY NAME</Text>
            <TextInput
              style={styles.input}
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Enter your name"
              placeholderTextColor="rgba(255,255,255,0.25)"
            />
          </View>

          <View style={{ marginTop: 16 }}>
            <Text style={styles.label}>AGE (OPTIONAL)</Text>
            <TextInput
              style={styles.input}
              value={age}
              onChangeText={setAge}
              placeholder="Your age"
              keyboardType="numeric"
              placeholderTextColor="rgba(255,255,255,0.25)"
            />
          </View>

          <View style={{ marginTop: 16 }}>
            <Text style={styles.label}>POSITION / DEPARTMENT</Text>
            <TextInput
              style={styles.input}
              value={position}
              onChangeText={setPosition}
              placeholder="e.g. Senior Project Manager"
              placeholderTextColor="rgba(255,255,255,0.25)"
            />
          </View>

          <View style={{ marginTop: 16 }}>
            <Text style={styles.label}>BIO</Text>
            <TextInput
              style={[styles.input, { height: 120, textAlignVertical: 'top' }]}
              value={bio}
              onChangeText={setBio}
              placeholder="Tell something about yourself..."
              placeholderTextColor="rgba(255,255,255,0.25)"
              multiline
            />
          </View>
        </View>

        {/* Save Button */}
        <Pressable
          style={({ pressed }) => [
            styles.saveBtn,
            pressed && { opacity: 0.8 },
            saving && { opacity: 0.6 }
          ]}
          onPress={save}
          disabled={saving}
        >
          <Text style={styles.saveBtnText}>
            {saving ? "Saving Changes..." : "Save Profile Details"}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0b0b14',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  headerContainer: {
    marginBottom: 20,
  },
  headerTitle: {
    color: '#fff',
    fontSize: 24,
    fontWeight: '800',
    marginBottom: 4,
  },
  headerSubtitle: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 13,
  },
  toast: {
    backgroundColor: 'rgba(34,197,94,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(34,197,94,0.4)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 16,
  },
  toastText: {
    color: 'rgba(134,239,172,1)',
    fontSize: 13,
    fontWeight: '600',
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    backgroundColor: 'rgba(25,25,34,0.8)',
    padding: 20,
    marginBottom: 24,
  },
  avatarSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 20,
  },
  avatarWrapper: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  avatarPlaceholder: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: 'rgba(59,130,246,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(59,130,246,0.3)',
  },
  avatarInitials: {
    color: 'rgba(96,165,250,1)',
    fontSize: 32,
    fontWeight: '800',
  },
  cameraBtn: {
    position: 'absolute',
    right: -8,
    bottom: -8,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#3b82f6',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#0b0b14',
    shadowColor: '#3b82f6',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 5,
  },
  cameraBtnText: {
    fontSize: 18,
  },
  profileInfo: {
    flex: 1,
  },
  profileName: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  profileEmail: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 12,
    marginTop: 4,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    marginBottom: 20,
  },
  formSection: {
    marginBottom: 20,
  },
  label: {
    color: 'rgba(255,255,255,0.4)',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginBottom: 8,
  },
  input: {
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#fff',
    fontSize: 14,
    fontWeight: '500',
  },
  saveBtn: {
    backgroundColor: '#3b82f6',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#3b82f6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  saveBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
    letterSpacing: 0.5,
  },
});
