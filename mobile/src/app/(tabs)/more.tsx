import { router } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { Body, Button, Card, Heading, Page } from '../../lib/ui';

const TOOLS = [
  { href: '/study', title: 'Bible Exam', detail: 'Your study plan and where you are on the pathway.' },
  { href: '/workshop', title: 'Sermon Workshop', detail: 'Coming later.' },
  { href: '/household', title: 'Household', detail: 'Your monthly check-in.' },
] as const;

export default function MoreScreen() {
  const { signOut } = useAuth();
  return (
    <Page title="More">
      {TOOLS.map(({ href, title, detail }) => (
        <Card key={href}>
          <Heading>{title}</Heading>
          <Body muted>{detail}</Body>
          <Button label={`Open ${title}`} quiet onPress={() => router.push(href)} />
        </Card>
      ))}
      <Button label="Sign out" quiet onPress={signOut} />
    </Page>
  );
}
