import { Alert, type AlertButton } from 'react-native';

/**
 * Native platforms use the system dialog. Browsers use `dialog.web.tsx`.
 * Keep this file `.tsx`: Metro would pick a `.ts` file over the web version.
 */
export function showDialog(title: string, message?: string, buttons?: AlertButton[]): void {
  Alert.alert(title, message, buttons);
}

export function DialogHost(): null {
  return null;
}
