import { useAudioPlayer, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from './theme';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// One episode at a time: starting a player pauses whichever was already going.
let playing: AudioPlayer | null = null;

export function Player({ url, title }: { url: string; title: string }) {
  const player = useAudioPlayer(url);
  const status = useAudioPlayerStatus(player);

  useEffect(
    () => () => {
      if (playing === player) playing = null;
    },
    [player],
  );

  const toggle = () => {
    if (status.playing) return player.pause();
    if (playing && playing !== player) playing.pause();
    playing = player;
    // A finished episode starts again from the top.
    if (status.duration > 0 && status.currentTime >= status.duration) player.seekTo(0);
    player.play();
  };

  const progress = status.duration > 0 ? Math.min(status.currentTime / status.duration, 1) : 0;
  return (
    <View style={styles.player}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${status.playing ? 'Pause' : 'Play'} ${title}`} onPress={toggle} style={styles.button}>
        <Text style={styles.buttonText}>{status.playing ? 'Pause' : 'Play'}</Text>
      </Pressable>
      <View style={styles.track}>
        <View style={styles.rail}>
          <View style={[styles.fill, { width: `${progress * 100}%` }]} />
        </View>
        <Text style={styles.time}>{clock(status.currentTime)} / {clock(status.duration)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  player: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  button: { minWidth: 72, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.teal },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  track: { flex: 1, gap: 4 },
  rail: { height: 4, borderRadius: 2, backgroundColor: colors.rule, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: colors.teal },
  time: { fontSize: 13, color: colors.muted },
});
