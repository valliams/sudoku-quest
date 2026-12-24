import type { SqlDatabase } from '../sqlite/database';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface AppSettings {
  theme: ThemePreference;
  hapticsEnabled: boolean;
  soundEnabled: boolean;
  highlightConflicts: boolean;
  highlightSameDigit: boolean;
  autoCleanNotes: boolean;
  onboardingCompleted: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'system',
  hapticsEnabled: true,
  soundEnabled: true,
  highlightConflicts: true,
  highlightSameDigit: true,
  autoCleanNotes: true,
  onboardingCompleted: false,
};

export class SettingsRepository {
  constructor(private readonly db: SqlDatabase) {}

  async getSettings(): Promise<AppSettings> {
    const rows = await this.db.getAllAsync<{ key: string; value_json: string }>(
      'SELECT key, value_json FROM local_settings',
    );
    const merged: AppSettings = { ...DEFAULT_APP_SETTINGS };
    for (const row of rows) {
      const k = row.key as keyof AppSettings;
      if (k in merged) {
        (merged as unknown as Record<string, unknown>)[k] = JSON.parse(row.value_json);
      }
    }
    return merged;
  }

  async updateSetting<K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
    updatedAt: string = new Date().toISOString(),
  ): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO local_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      [key, JSON.stringify(value), updatedAt],
    );
  }
}
