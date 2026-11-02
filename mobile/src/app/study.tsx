import type { Study } from '../lib/api';
import { Body, Card, Heading, Label, Loaded, Page } from '../lib/ui';
import { useTool } from '../lib/useTool';

export default function StudyScreen() {
  const { data, error, reload } = useTool<Study>('Bible Exam', 'study');
  return (
    <Page title="Bible Exam" intro="A placeholder. The exam itself isn't in this version, and these steps are samples.">
      <Loaded data={data} error={error} retry={reload}>
        {({ stage, score, next_assignment, steps }) => (
          <>
            <Card tint>
              <Label>Where you are</Label>
              <Heading>{stage ?? 'Not started'}</Heading>
              {score !== null ? <Body>Sample score: {score}</Body> : null}
              {next_assignment ? <Body>Next: {next_assignment}</Body> : null}
            </Card>
            <Label>Study plan</Label>
            {steps.map((step) => (
              <Card key={step.title}>
                <Heading>{step.title}</Heading>
                <Body muted>{step.detail}</Body>
              </Card>
            ))}
          </>
        )}
      </Loaded>
    </Page>
  );
}
