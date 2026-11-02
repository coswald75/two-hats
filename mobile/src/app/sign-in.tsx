import { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '../lib/auth';
import { colors, serif } from '../lib/theme';
import { Button } from '../lib/ui';

export default function SignIn() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(email, passcode);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.page}>
      <View style={styles.form}>
        <Text style={styles.title} accessibilityRole="header">Two Hats</Text>
        <Text style={styles.tagline}>Behind the Scenes, Before the Lord.</Text>
        <Text style={styles.label} nativeID="email-label">Email</Text>
        <TextInput accessibilityLabelledBy="email-label" autoCapitalize="none" autoComplete="email" autoCorrect={false} keyboardType="email-address" onChangeText={setEmail} style={styles.input} value={email} />
        <Text style={styles.label} nativeID="passcode-label">Passcode</Text>
        <TextInput accessibilityLabelledBy="passcode-label" autoCapitalize="none" autoCorrect={false} onChangeText={setPasscode} onSubmitEditing={submit} secureTextEntry style={styles.input} value={passcode} />
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        <Button label={busy ? 'Signing in…' : 'Sign in'} onPress={submit} disabled={busy || !email.trim() || !passcode} />
        <Text style={styles.note}>Development version with sample data. Everyone in it is made up.</Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.cream, justifyContent: 'center' },
  form: { padding: 24, gap: 10, width: '100%', maxWidth: 440, alignSelf: 'center' },
  title: { fontFamily: serif, fontSize: 36, fontWeight: '600', color: colors.teal },
  tagline: { fontFamily: serif, fontSize: 17, color: colors.text2, marginBottom: 18 },
  label: { fontSize: 14, fontWeight: '500', color: colors.text2 },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.rule, borderRadius: 8, backgroundColor: '#ffffff', paddingHorizontal: 12, fontSize: 16, color: colors.text, marginBottom: 8 },
  error: { fontSize: 15, color: colors.rust, marginBottom: 4 },
  note: { fontSize: 13, lineHeight: 19, color: colors.muted, marginTop: 10 },
});
