import { Redirect } from 'expo-router';

/** Unknown deep links open the home screen instead of a dead end. */
export default function NotFound() {
  return <Redirect href="/" />;
}
