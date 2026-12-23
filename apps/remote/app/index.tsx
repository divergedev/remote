import { Platform } from 'react-native';
import { Redirect } from 'expo-router';

// Phones start on the reviews, which is also where an unpaired phone is told to pair.
export default function IndexRedirect() {
  return <Redirect href={Platform.OS === 'web' ? '/(tabs)/floor' : '/(tabs)/inbox'} />;
}
