import type { People } from '../../lib/api';
import { Body, Card, Expander, Heading, Label, Loaded, Page } from '../../lib/ui';
import { useTool } from '../../lib/useTool';

export default function PeopleScreen() {
  const { data, error, reload } = useTool<People>('Our People', 'people');
  return (
    <Page title="Our People" intro="The names to know this week, and the men you serve beside.">
      <Loaded data={data} error={error} retry={reload}>
        {({ people, this_week }) => (
          <>
            <Card>
              <Label>This week</Label>
              {this_week.map((row) => (
                <Expander key={row.id} title={`${row.day}: ${row.topic ?? 'Our People'}`} meta={row.title}>
                  {row.script.split('\n\n').map((paragraph, i) => <Body key={i}>{paragraph}</Body>)}
                </Expander>
              ))}
            </Card>
            <Card>
              <Label>The men</Label>
              {people.map((person) => (
                <Card key={person.id}>
                  <Heading>{person.name}</Heading>
                  <Body muted>{person.role === 'leader' ? 'Pastor' : person.teams.join(', ') || 'No team'}</Body>
                </Card>
              ))}
            </Card>
          </>
        )}
      </Loaded>
    </Page>
  );
}
