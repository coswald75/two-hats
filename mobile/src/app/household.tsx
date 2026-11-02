import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, request, type Household } from '../lib/api';
import { useAuth } from '../lib/auth';
import { colors } from '../lib/theme';
import { Body, Button, Card, Heading, Label, Loaded, Page } from '../lib/ui';
import { useTool } from '../lib/useTool';

const asOf = (date: string | null) => (date ? `As of ${date}` : 'Not filled in yet');
const BORN = /^\d{4}-\d{2}-\d{2}$/;

function Field({ label, value, onChange, multiline, placeholder }: { label: string; value: string; onChange: (text: string) => void; multiline?: boolean; placeholder?: string }) {
  return (
    <TextInput accessibilityLabel={label} multiline={multiline} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.muted} style={[styles.input, multiline && styles.multiline]} value={value} />
  );
}

function Form({ household, onSaved }: { household: Household; onSaved: (next: Household) => void }) {
  const { token, expire } = useAuth();
  const [wife, setWife] = useState(household.wife.name);
  const [children, setChildren] = useState(household.children.map(({ name, born }) => ({ name, born })));
  const [details, setDetails] = useState(Object.fromEntries(household.areas.map((a) => [a.area, a.detail])));
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // Fresh dates after a save, or when the screen reloads.
  useEffect(() => {
    setWife(household.wife.name);
    setChildren(household.children.map(({ name, born }) => ({ name, born })));
    setDetails(Object.fromEntries(household.areas.map((a) => [a.area, a.detail])));
  }, [household]);

  const editChild = (index: number, field: 'name' | 'born', value: string) => setChildren(children.map((child, i) => (i === index ? { ...child, [field]: value } : child)));

  const save = async () => {
    if (children.some((child) => !child.name.trim() || !BORN.test(child.born))) {
      setMessage({ text: "Each child needs a name and a birth date like 2015-06-30.", failed: true });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const next = await request<Household>('household', token, { wife, children, details: Object.entries(details).map(([area, detail]) => ({ area, detail })) });
      onSaved(next);
      setMessage({ text: 'Saved. Thank you for checking in.', failed: false });
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) return expire();
      setMessage({ text: problem instanceof Error ? problem.message : 'Something went wrong.', failed: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card>
        <Label>Your wife</Label>
        <Body muted>{asOf(household.wife.as_of)}</Body>
        <Field label="Your wife's name" value={wife} onChange={setWife} />
      </Card>
      <Card>
        <Label>Your children</Label>
        {children.map((child, i) => (
          <View key={i} style={styles.child}>
            <Field label={`Child ${i + 1} name`} value={child.name} onChange={(text) => editChild(i, 'name', text)} placeholder="Name" />
            <Field label={`Child ${i + 1} birth date`} value={child.born} onChange={(text) => editChild(i, 'born', text)} placeholder="Born, like 2015-06-30" />
            <Body muted>{asOf(household.children.find((c) => c.name === child.name && c.born === child.born)?.as_of ?? null)}</Body>
            <Button label={`Remove ${child.name || 'this child'}`} quiet onPress={() => setChildren(children.filter((_, at) => at !== i))} />
          </View>
        ))}
        <Button label="Add a child" quiet onPress={() => setChildren([...children, { name: '', born: '' }])} />
      </Card>
      {household.areas.map((area) => (
        <Card key={area.area}>
          <Heading>{area.label}</Heading>
          <Text style={[styles.date, area.state === 'stale' && styles.stale]}>{area.state === 'stale' ? `${asOf(area.as_of)}: out of date, please update` : asOf(area.as_of)}</Text>
          <Field label={area.label} multiline value={details[area.area] ?? ''} onChange={(text) => setDetails({ ...details, [area.area]: text })} />
        </Card>
      ))}
      {message ? <Text style={[styles.message, message.failed && styles.stale]} accessibilityRole="alert">{message.text}</Text> : null}
      <Button label={busy ? 'Saving…' : 'Save check-in'} onPress={save} disabled={busy} />
    </>
  );
}

export default function HouseholdScreen() {
  const { data, setData, error, reload } = useTool<Household>('Household', 'household');
  return (
    <Page title="Household" intro="Your monthly check-in. Tell us what's current, and only what you change gets a new date.">
      <Loaded data={data} error={error} retry={reload}>
        {(household) => (
          <>
            <Body muted>{household.checked_in_at ? `Last check-in: ${new Date(household.checked_in_at).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' })}` : 'No check-in yet.'}</Body>
            <Form household={household} onSaved={setData} />
          </>
        )}
      </Loaded>
    </Page>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 44, borderWidth: 1, borderColor: colors.rule, borderRadius: 8, backgroundColor: colors.cream, paddingHorizontal: 12, fontSize: 16, color: colors.text },
  multiline: { minHeight: 76, paddingTop: 10, textAlignVertical: 'top' },
  child: { gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.rule },
  date: { fontSize: 14, color: colors.muted },
  stale: { color: colors.rust },
  message: { fontSize: 15, color: colors.teal },
});
