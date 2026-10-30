import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Hello, Two Hats.</Text>
      <Text style={styles.tagline}>Behind the Scenes, Before the Lord.</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fbf8f1',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  heading: {
    color: '#14546f',
    fontFamily: 'Georgia',
    fontSize: 28,
    fontWeight: '500',
  },
  tagline: {
    color: '#3b434b',
    fontSize: 16,
    marginTop: 12,
  },
});
