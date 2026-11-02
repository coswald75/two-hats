import type { PrayerList } from '../../lib/api';
import { Body, Card, Heading, Label, Loaded, Page } from '../../lib/ui';
import { useTool } from '../../lib/useTool';

const GROUPS = [
  { source: 'yours', title: 'Your list' },
  { source: 'elder', title: "This week's elder households" },
  { source: 'need', title: 'Loads shared with us' },
] as const;

export default function PrayerScreen() {
  const { data, error, reload } = useTool<PrayerList>('Prayer List', 'prayer-list');
  return (
    <Page title="Prayer List" intro="Who to bring before the Lord this week.">
      <Loaded data={data} error={error} retry={reload}>
        {({ entries }) =>
          GROUPS.map(({ source, title }) => {
            const mine = entries.filter((entry) => entry.source === source);
            return mine.length === 0 ? null : (
              <Card key={source}>
                <Label>{title}</Label>
                {mine.map((entry) => (
                  <Card key={entry.id} tint={source === 'yours'}>
                    <Heading>{entry.name}</Heading>
                    <Body>{entry.request}</Body>
                  </Card>
                ))}
              </Card>
            );
          })
        }
      </Loaded>
    </Page>
  );
}
