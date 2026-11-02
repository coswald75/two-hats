import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, serif } from './theme';

export function Page({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.pageBody} keyboardShouldPersistTaps="handled">
      <Text style={styles.title} accessibilityRole="header">{title}</Text>
      {intro ? <Text style={styles.intro}>{intro}</Text> : null}
      {children}
    </ScrollView>
  );
}

/** The loading and error states every screen shares. */
export function Loaded<T>({ data, error, retry, children }: { data: T | null; error: string | null; retry: () => void; children: (data: T) => ReactNode }) {
  if (error && !data) {
    return (
      <View style={styles.card}>
        <Text style={styles.error}>{error}</Text>
        <Button label="Try again" onPress={retry} />
      </View>
    );
  }
  if (!data) return <ActivityIndicator color={colors.teal} style={styles.spinner} />;
  return <>{children(data)}</>;
}

export function Card({ children, tint }: { children: ReactNode; tint?: boolean }) {
  return <View style={[styles.card, tint && styles.tint]}>{children}</View>;
}

export function Heading({ children }: { children: ReactNode }) {
  return <Text style={styles.heading} accessibilityRole="header">{children}</Text>;
}

export function Label({ children }: { children: ReactNode }) {
  return <Text style={styles.label}>{children}</Text>;
}

export function Body({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <Text style={[styles.body, muted && styles.muted]}>{children}</Text>;
}

export function Button({ label, onPress, quiet, disabled }: { label: string; onPress: () => void; quiet?: boolean; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, quiet && styles.buttonQuiet, pressed && styles.pressed, disabled && styles.disabled]}>
      <Text style={[styles.buttonText, quiet && styles.buttonQuietText]}>{label}</Text>
    </Pressable>
  );
}

/** A script behind a "View script" row, so a screen of episodes stays short. */
export function Expander({ title, meta, startOpen, children }: { title: string; meta: string; startOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!!startOpen);
  return (
    <View style={styles.expander}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.expanderRow}>
        <View style={styles.expanderText}>
          <Text style={styles.expanderTitle}>{title}</Text>
          <Text style={styles.expanderMeta}>{open ? '▾ Hide script' : '▸ View script'} · {meta}</Text>
        </View>
      </Pressable>
      {open ? <View style={styles.expanderBody}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.cream },
  pageBody: { padding: 20, paddingBottom: 48, gap: 14, width: '100%', maxWidth: 640, alignSelf: 'center' },
  title: { fontFamily: serif, fontSize: 30, fontWeight: '600', color: colors.teal },
  intro: { fontSize: 16, lineHeight: 23, color: colors.text2 },
  spinner: { marginTop: 40 },
  card: { backgroundColor: '#ffffff', borderColor: colors.rule, borderWidth: 1, borderRadius: 10, padding: 16, gap: 8 },
  tint: { backgroundColor: colors.tint, borderColor: colors.tint },
  heading: { fontFamily: serif, fontSize: 20, fontWeight: '600', color: colors.text },
  label: { fontSize: 12, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', color: colors.rust },
  body: { fontSize: 16, lineHeight: 24, color: colors.text },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  error: { fontSize: 16, lineHeight: 23, color: colors.rust },
  button: { minHeight: 44, borderRadius: 8, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.teal },
  buttonQuiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.teal },
  buttonText: { fontSize: 16, fontWeight: '600', color: '#ffffff' },
  buttonQuietText: { color: colors.teal },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.5 },
  expander: { borderTopWidth: 1, borderTopColor: colors.rule },
  expanderRow: { minHeight: 44, paddingVertical: 10, flexDirection: 'row' },
  expanderText: { flex: 1, gap: 2 },
  expanderTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  expanderMeta: { fontSize: 14, color: colors.teal },
  expanderBody: { paddingBottom: 14, gap: 10 },
});
