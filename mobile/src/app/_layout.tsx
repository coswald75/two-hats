import { setAudioModeAsync } from 'expo-audio';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from '../lib/auth';
import { colors } from '../lib/theme';

// The page's own heading names it, so the header only carries the way back.
const tool = (title: string) => ({
  title,
  headerTitle: '',
  headerShown: true,
  headerBackTitle: 'More',
  headerTintColor: colors.teal,
  headerStyle: { backgroundColor: colors.cream },
  headerShadowVisible: false,
});

function Screens() {
  const { ready, token } = useAuth();
  if (!ready) return null;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.cream } }}>
      <Stack.Protected guard={!!token}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="study" options={tool('Bible Exam')} />
        <Stack.Screen name="workshop" options={tool('Sermon Workshop')} />
        <Stack.Screen name="household" options={tool('Household')} />
      </Stack.Protected>
      <Stack.Protected guard={!token}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  useEffect(() => {
    // An episode should still play with the ringer switch off.
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
  }, []);

  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <Screens />
    </AuthProvider>
  );
}
