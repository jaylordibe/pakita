import { join } from 'node:path';
import { z } from 'zod';

import {
  DEFAULT_LINES_PER_SLIDE,
  LINES_PER_SLIDE_CHOICES,
} from '../../shared/lyrics-import';
import {
  DEFAULT_VERSES_PER_SLIDE,
  VERSES_PER_SLIDE_CHOICES,
} from '../../shared/slides';
import { readJsonFile, writeJsonFile } from './json-file';

const appSettingsSchema = z.object({
  /** The church server, as an origin (see parseServerAddress). */
  serverOrigin: z.string().nullable().default(null),
  /** The workspace (church branch) this laptop works in. */
  workspaceId: z.string().nullable().default(null),
  /** The display the operator chose for the projector, by Electron id. */
  projectorDisplayId: z.number().int().nullable().default(null),
  /** Lines per slide when lyrics are pasted, as last chosen on this laptop. */
  linesPerSlide: z
    .union(LINES_PER_SLIDE_CHOICES.map((size) => z.literal(size)))
    .catch(DEFAULT_LINES_PER_SLIDE)
    .default(DEFAULT_LINES_PER_SLIDE),
  /** Verses on each slide of a Bible passage, as last chosen on this laptop. */
  versesPerSlide: z
    .union(VERSES_PER_SLIDE_CHOICES.map((size) => z.literal(size)))
    .catch(DEFAULT_VERSES_PER_SLIDE)
    .default(DEFAULT_VERSES_PER_SLIDE),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

const DEFAULT_SETTINGS: AppSettings = {
  serverOrigin: null,
  workspaceId: null,
  projectorDisplayId: null,
  linesPerSlide: DEFAULT_LINES_PER_SLIDE,
  versesPerSlide: DEFAULT_VERSES_PER_SLIDE,
};

/** Non-secret settings, kept in `settings.json` in the app's data folder. */
export class AppSettingsStore {
  private readonly path: string;
  private settings: AppSettings;

  constructor(userDataDirectory: string) {
    this.path = join(userDataDirectory, 'settings.json');
    this.settings = readJsonFile(
      this.path,
      appSettingsSchema,
      DEFAULT_SETTINGS,
    );
  }

  get(): AppSettings {
    return this.settings;
  }

  update(change: Partial<AppSettings>): AppSettings {
    this.settings = { ...this.settings, ...change };
    writeJsonFile(this.path, this.settings);
    return this.settings;
  }
}
