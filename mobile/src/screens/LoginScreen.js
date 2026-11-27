import { useState } from 'react';
import {
  View, Text, TextInput, Pressable, StyleSheet, KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import BrandMark from '../components/BrandMark';
import { Spinner } from '../components/Loading';
import { useAuth } from '../auth/AuthContext';
import { colour, radius, type, shadow } from '../theme';

export default function LoginScreen() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!username.trim() || !password) { setError('Enter your username and password.'); return; }
    setBusy(true); setError('');
    try {
      await signIn(username.trim(), password);
    } catch (err) {
      /* The server's own wording, not ours -- it knows why it refused. */
      setError(err.message || 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <BrandMark size={110} />
        <Text style={styles.mep}>MEP</Text>
        <Text style={styles.projects}>P R O J E C T S</Text>

        <View style={styles.card}>
          <Text style={styles.label}>Username</Text>
          <TextInput
            style={styles.input}
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="admin"
            placeholderTextColor="#9aa3b0"
            returnKeyType="next"
          />
          <Text style={[styles.label, { marginTop: 14 }]}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="••••••••"
            placeholderTextColor="#9aa3b0"
            returnKeyType="go"
            onSubmitEditing={submit}
          />

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Pressable
            style={({ pressed }) => [styles.button, (busy || pressed) && styles.buttonDim]}
            onPress={submit}
            disabled={busy}
          >
            {busy ? <Spinner size={20} /> : <Text style={styles.buttonText}>Sign in</Text>}
          </Pressable>
        </View>

        <Text style={styles.foot}>MEP Powertech PVT. LTD.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colour.bg },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  mep: { fontSize: 32, fontWeight: '800', color: colour.brand, marginTop: 10, letterSpacing: 0.5 },
  projects: { fontSize: 10, letterSpacing: 6, color: colour.muted, marginTop: 2, marginBottom: 26 },
  card: {
    width: '100%', maxWidth: 420, backgroundColor: colour.surface,
    borderRadius: radius.lg, padding: 20, ...shadow.card,
  },
  label: { ...type.small, color: colour.muted, marginBottom: 6 },
  input: {
    borderWidth: 1, borderColor: colour.line, borderRadius: radius.sm,
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: colour.text,
    backgroundColor: colour.surface,
  },
  error: { ...type.small, color: colour.danger, marginTop: 12 },
  button: {
    marginTop: 18, backgroundColor: colour.brand, borderRadius: radius.sm,
    paddingVertical: 13, alignItems: 'center', justifyContent: 'center', minHeight: 46,
  },
  buttonDim: { opacity: 0.75 },
  buttonText: { color: colour.onInk, fontSize: 15, fontWeight: '600' },
  foot: { ...type.tiny, color: colour.muted, marginTop: 26 },
});
