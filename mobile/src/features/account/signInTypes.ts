import type { ProviderCredential } from '../../services/auth/types';
import type { ThemePalette } from '../../shared/theme';

export interface SignInButtonsProps {
  theme: ThemePalette;
  disabled: boolean;
  onCredential: (credential: ProviderCredential) => void;
  /** Not called when the player simply closes the sign-in sheet. */
  onError: (message: string) => void;
}
