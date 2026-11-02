import { Body, Card, Heading, Page } from '../lib/ui';
import { useTool } from '../lib/useTool';

export default function WorkshopScreen() {
  useTool('Sermon Workshop');
  return (
    <Page title="Sermon Workshop" intro="A placeholder. Nothing here is saved yet.">
      <Card>
        <Heading>Coming later</Heading>
        <Body>This is where you'll work on a sermon with your elder, from the text to the outline.</Body>
      </Card>
    </Page>
  );
}
