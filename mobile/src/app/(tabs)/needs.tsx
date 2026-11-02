import type { Needs } from '../../lib/api';
import { Body, Card, Heading, Label, Loaded, Page } from '../../lib/ui';
import { useTool } from '../../lib/useTool';

export default function NeedsScreen() {
  const { data, error, reload } = useTool<Needs>('Carry the Load', 'needs');
  return (
    <Page title="Carry the Load" intro="Only what each brother has asked us to share. Please don't go looking for more.">
      <Loaded data={data} error={error} retry={reload}>
        {({ needs }) =>
          needs.length === 0 ? (
            <Body>No brother has asked us to share a load by name this week. Ask the man next to you how he's really doing.</Body>
          ) : (
            needs.map((need) => (
              <Card key={need.short_name}>
                <Heading>{need.person}</Heading>
                <Body>He {need.need}.</Body>
                <Label>One way to share it</Label>
                <Body>{need.help.charAt(0).toUpperCase() + need.help.slice(1)}.</Body>
              </Card>
            ))
          )
        }
      </Loaded>
    </Page>
  );
}
