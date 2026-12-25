import type { AppState, LevelProgressEntry, ProficiencyLevel, SavedDailySession, UserProfile } from '../types';

const STORAGE_KEY = 'maxspeak_state_v1';

export function createEmptyLevelProgress(): Record<ProficiencyLevel, LevelProgressEntry> {
  return {
    beginner: { sessionsCompleted: 0, minutesPracticed: 0, lessonsCompleted: 0, wordsLearned: 0 },
    intermediate: { sessionsCompleted: 0, minutesPracticed: 0, lessonsCompleted: 0, wordsLearned: 0 },
    advanced: { sessionsCompleted: 0, minutesPracticed: 0, lessonsCompleted: 0, wordsLearned: 0 },
  };
}

export function createDefaultProfile(overrides?: Partial<UserProfile>): UserProfile {
  return {
    name: '',
    email: '',
    level: 'intermediate',
    dailyGoalMinutes: 20,
    learningGoals: ['Speak naturally without hesitating'],
    translationLanguage: 'Spanish',
    onboarded: false,
    joinedAt: new Date().toISOString(),
    voice: {
      voiceId: 'Charon',
      accent: 'neutral',
      speakingSpeed: 1.0,
      autoSpeak: true,
      qualityMode: 'fast',
      voiceTested: false,
      lastVoiceProvider: null,
    },
    notifications: {
      dailyReminder: true,
      streakAlert: true,
      reminderTime: '19:00',
    },
    developerLatencyHud: false,
    theme: 'dark',
    ...overrides,
  };
}

export function createEmptyState(): AppState {
  return {
    profile: createDefaultProfile(),
    conversations: [],
    activeConversationId: null,
    reports: [],
    vocab: [],
    dailyActivity: [],
    completedLessonIds: [],
    completedChallengeIds: [],
    memoryNotes: [],
    placementResult: null,
    levelProgress: createEmptyLevelProgress(),
    dailySessions: {},
    shadowingHistory: [],
    lastBackupAt: null,
    backupReminderDismissedAt: null,
  };
}

export function normalizeAppState(parsed: Partial<AppState> | null | undefined): AppState {
  const defaults = createEmptyState();
  if (!parsed || typeof parsed !== 'object') return defaults;

  const rawLp = parsed.levelProgress && typeof parsed.levelProgress === 'object' ? parsed.levelProgress : {};
  const levelProgress = createEmptyLevelProgress();
  for (const lvl of ['beginner', 'intermediate', 'advanced'] as ProficiencyLevel[]) {
    const entry = (rawLp as Partial<Record<ProficiencyLevel, Partial<LevelProgressEntry>>>)[lvl];
    if (entry && typeof entry === 'object') {
      levelProgress[lvl] = {
        sessionsCompleted: typeof entry.sessionsCompleted === 'number' ? entry.sessionsCompleted : 0,
        minutesPracticed: typeof entry.minutesPracticed === 'number' ? entry.minutesPracticed : 0,
        lessonsCompleted: typeof entry.lessonsCompleted === 'number' ? entry.lessonsCompleted : 0,
        wordsLearned: typeof entry.wordsLearned === 'number' ? entry.wordsLearned : 0,
      };
    }
  }

  const dailySessions: Record<string, SavedDailySession> = {};
  if (parsed.dailySessions && typeof parsed.dailySessions === 'object' && !Array.isArray(parsed.dailySessions)) {
    for (const [k, val] of Object.entries(parsed.dailySessions)) {
      if (val && typeof val === 'object' && val.content && val.progress && typeof val.content.id === 'string') {
        dailySessions[k] = val;
      }
    }
  }

  const rawQuality = parsed.profile?.voice?.qualityMode;
  const qualityMode = rawQuality === 'studio' ? 'studio' : 'fast';
  const rawTheme = parsed.profile?.theme;
  const theme = rawTheme === 'light' ? 'light' : 'dark';

  return {
    profile: {
      ...defaults.profile,
      ...(parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : {}),
      voice: {
        ...defaults.profile.voice,
        ...(parsed.profile?.voice && typeof parsed.profile.voice === 'object' ? parsed.profile.voice : {}),
        qualityMode,
      },
      notifications: {
        ...defaults.profile.notifications,
        ...(parsed.profile?.notifications && typeof parsed.profile.notifications === 'object'
          ? parsed.profile.notifications
          : {}),
      },
      developerLatencyHud: Boolean(parsed.profile?.developerLatencyHud),
      theme,
    },
    conversations: Array.isArray(parsed.conversations)
      ? parsed.conversations.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
      : [],
    activeConversationId: typeof parsed.activeConversationId === 'string' ? parsed.activeConversationId : null,
    reports: Array.isArray(parsed.reports) ? parsed.reports.filter((r) => r && typeof r.id === 'string') : [],
    vocab: Array.isArray(parsed.vocab) ? parsed.vocab.filter((v) => v && typeof v.id === 'string' && typeof v.word === 'string') : [],
    dailyActivity: Array.isArray(parsed.dailyActivity)
      ? parsed.dailyActivity.filter((d) => d && typeof d.date === 'string' && typeof d.minutes === 'number')
      : [],
    completedLessonIds: Array.isArray(parsed.completedLessonIds)
      ? parsed.completedLessonIds.filter((id): id is string => typeof id === 'string')
      : [],
    completedChallengeIds: Array.isArray(parsed.completedChallengeIds)
      ? parsed.completedChallengeIds.filter((id): id is string => typeof id === 'string')
      : [],
    memoryNotes: Array.isArray(parsed.memoryNotes)
      ? parsed.memoryNotes.filter((n): n is string => typeof n === 'string')
      : [],
    placementResult:
      parsed.placementResult && typeof parsed.placementResult === 'object' && typeof parsed.placementResult.level === 'string'
        ? parsed.placementResult
        : null,
    levelProgress,
    dailySessions,
    shadowingHistory: Array.isArray(parsed.shadowingHistory)
      ? parsed.shadowingHistory.filter((a) => a && typeof a.id === 'string' && a.feedback)
      : [],
    lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
    backupReminderDismissedAt:
      typeof parsed.backupReminderDismissedAt === 'string' ? parsed.backupReminderDismissedAt : null,
  };
}

export function loadAppState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw) as Partial<AppState>;
    return normalizeAppState(parsed);
  } catch {
    return createEmptyState();
  }
}

export function parseAndValidateBackup(jsonText: string): { ok: true; state: AppState } | { ok: false; error: string } {
  if (!jsonText.trim()) {
    return { ok: false, error: 'Backup file is empty.' };
  }
  try {
    const parsed = JSON.parse(jsonText) as Partial<AppState>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Invalid backup format. Expected a MaxSpeak JSON object.' };
    }
    if (!('profile' in parsed) && !('conversations' in parsed) && !('vocab' in parsed)) {
      return { ok: false, error: 'This JSON file does not look like a MaxSpeak backup.' };
    }
    return { ok: true, state: normalizeAppState(parsed) };
  } catch {
    return { ok: false, error: 'Could not parse JSON backup file.' };
  }
}

export function saveAppState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function clearAppState(): AppState {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  return createEmptyState();
}

export function exportAppStateJson(state: AppState): void {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `maxspeak-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
