import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View, type AlertButton } from 'react-native';
import { create } from 'zustand';
import { useAppTheme } from './useAppTheme';

interface Dialog {
  title: string;
  message?: string;
  buttons: AlertButton[];
}

const useDialog = create<{ current: Dialog | null }>(() => ({ current: null }));

/** `Alert.alert` does nothing in browsers, so the web build draws its own dialog. */
export function showDialog(title: string, message?: string, buttons?: AlertButton[]): void {
  useDialog.setState({
    current: { title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }] },
  });
}

export function DialogHost() {
  const dialog = useDialog((s) => s.current);
  const theme = useAppTheme();
  if (!dialog) return null;

  const close = (button?: AlertButton) => {
    // Close first: the button may open another dialog.
    useDialog.setState({ current: null });
    button?.onPress?.();
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => close(dialog.buttons.find((b) => b.style === 'cancel'))}
    >
      <View style={styles.backdrop}>
        <View
          role="alertdialog"
          aria-label={dialog.title}
          style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={[styles.title, { color: theme.text }]}>{dialog.title}</Text>
          {dialog.message ? (
            <Text style={[styles.message, { color: theme.textSecondary }]}>{dialog.message}</Text>
          ) : null}
          <View style={styles.buttons}>
            {dialog.buttons.map((button) => (
              <Pressable
                key={button.text}
                accessibilityRole="button"
                onPress={() => close(button)}
                style={({ pressed }) => [
                  styles.button,
                  { borderColor: theme.border, opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <Text
                  style={[
                    styles.buttonText,
                    { color: button.style === 'destructive' ? theme.danger : theme.accent },
                  ]}
                >
                  {button.text}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: { width: '100%', maxWidth: 360, borderRadius: 24, borderWidth: 1, padding: 22, gap: 10 },
  title: { fontSize: 18, fontWeight: '700' },
  message: { fontSize: 15, lineHeight: 22 },
  buttons: { gap: 8, marginTop: 8 },
  button: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '700' },
});
