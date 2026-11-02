import { Platform } from 'react-native';

// The Fidelis palette from CLAUDE.md.
export const colors = {
  cream: '#fbf8f1',
  rule: '#e8e2d4',
  highlight: '#f6ecd0',
  tint: '#e6eff2',
  teal: '#14546f',
  tealDark: '#0f4258',
  rust: '#b8472f',
  text: '#22272b',
  text2: '#3b434b',
  muted: '#5d6670',
};

export const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia, serif' });
