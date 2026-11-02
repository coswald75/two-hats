import { StyleSheet, Text, View } from 'react-native';
import type { Episode, Today } from '../../lib/api';
import { Player } from '../../lib/Player';
import { colors, serif } from '../../lib/theme';
import { Body, Card, Expander, Label, Loaded, Page } from '../../lib/ui';
import { useTool } from '../../lib/useTool';

/** A silence marker reads differently from the words around it. */
function Script({ text }: { text: string }) {
  return (
    <>
      {text.split('\n\n').map((paragraph, i) =>
        /^\[Silence/.test(paragraph) ? (
          <Text key={i} style={styles.silence}>{paragraph.replace(/[[\]]/g, '')}</Text>
        ) : (
          <Body key={i}>{paragraph}</Body>
        ),
      )}
    </>
  );
}

function EpisodeCard({ episode }: { episode: Episode }) {
  return (
    <Card>
      <Label>{episode.air_label} · Episode {episode.number}</Label>
      <Text style={styles.episodeTitle} accessibilityRole="header">{episode.title}</Text>
      <Body muted>About {episode.runtime_minutes} minutes · {episode.theme}</Body>
      <Player url={episode.audio_url} title={episode.title} />
      <Body muted>Sample audio: quiet tones for now, not a voice.</Body>
      <View>
        {episode.segments.map((segment) => (
          <Expander key={segment.kind} title={`${segment.label}: ${segment.title}`} meta={`${segment.minutes} min`}>
            <Script text={segment.script} />
          </Expander>
        ))}
      </View>
    </Card>
  );
}

export default function TodayScreen() {
  const { data, error, reload } = useTool<Today>('Today', 'today');
  return (
    <Page title={data?.first_name ? `Good day, ${data.first_name}` : 'Today'} intro={data ? `This week's episodes for the men of ${data.church}.` : undefined}>
      <Loaded data={data} error={error} retry={reload}>
        {({ episodes }) =>
          episodes.length === 0 ? <Body>No episodes this week yet.</Body> : episodes.map((episode) => <EpisodeCard episode={episode} key={episode.id} />)
        }
      </Loaded>
    </Page>
  );
}

const styles = StyleSheet.create({
  episodeTitle: { fontFamily: serif, fontSize: 22, fontWeight: '600', color: colors.text },
  silence: { fontSize: 14, fontStyle: 'italic', color: colors.teal },
});
