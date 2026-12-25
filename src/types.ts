export type TabId = 'home' | 'daily' | 'practice' | 'call' | 'progress' | 'profile';

export type ProficiencyLevel = 'beginner' | 'intermediate' | 'advanced';

export type AccentPreference = 'neutral' | 'american' | 'british' | 'australian' | 'indian';

export type MaxVoiceId = 'Charon' | 'Puck' | 'Fenrir';

export type VoiceQualityMode = 'fast' | 'studio';

export interface VoiceSettings {
  voiceId: MaxVoiceId;
  accent: AccentPreference;
  speakingSpeed: number; // 0.75 to 1.25
  autoSpeak: boolean;
  qualityMode: VoiceQualityMode; // 'fast' = flash-lite-tts streaming, 'studio' = flash-tts streaming
  voiceTested: boolean;
  lastVoiceProvider: string | null;
}

export interface NotificationSettings {
  dailyReminder: boolean;
  streakAlert: boolean;
  reminderTime: string;
}

export interface PlacementResult {
  level: ProficiencyLevel;
  score: number;
  totalQuestions: number;
  percent: number;
  completedAt: string;
  sectionScores: {
    vocabulary: number;
    grammar: number;
    comprehension: number;
  };
}

export interface LevelProgressEntry {
  sessionsCompleted: number;
  minutesPracticed: number;
  lessonsCompleted: number;
  wordsLearned: number;
}

export interface UserProfile {
  name: string;
  email?: string;
  level: ProficiencyLevel;
  dailyGoalMinutes: number;
  learningGoals: string[];
  translationLanguage: string;
  onboarded: boolean;
  joinedAt: string;
  voice: VoiceSettings;
  notifications: NotificationSettings;
  developerLatencyHud?: boolean;
  theme?: 'dark' | 'light';
}

export interface GrammarCorrection {
  original: string;
  corrected: string;
  explanation: string;
  naturalAlternative: string;
}

export interface SuggestedWord {
  word: string;
  meaning: string;
  example: string;
  synonyms: string[];
  difficulty: ProficiencyLevel;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'max';
  text: string;
  timestamp: string;
  correction?: GrammarCorrection | null;
  suggestedWords?: SuggestedWord[];
  translation?: string;
  followUpHint?: string;
  latencyMs?: number;
}

export interface Conversation {
  id: string;
  title: string;
  mode: 'chat' | 'practice' | 'roleplay' | 'call';
  topic?: string;
  roleplayId?: string;
  createdAt: string;
  updatedAt: string;
  durationSeconds: number;
  messages: ChatMessage[];
  analysisId?: string;
}

export interface GrammarIssue {
  original: string;
  corrected: string;
  explanation: string;
}

export interface VocabSuggestion {
  used: string;
  better: string;
  reason: string;
}

export interface AnalysisReport {
  id: string;
  sessionId: string;
  title: string;
  mode: 'chat' | 'practice' | 'roleplay' | 'call';
  createdAt: string;
  durationSeconds: number;
  overallScore: number;
  fluencyScore: number;
  grammarScore: number;
  vocabularyScore: number;
  pronunciationScore: number | null; // null when acoustic phoneme scoring was not run
  pronunciationNote: string;
  pronunciationFocusWords: string[];
  wordsSpoken: number;
  paceWpm: number;
  fillerWords: string[];
  fillerCount: number;
  grammarIssues: GrammarIssue[];
  repeatedWords: string[];
  vocabularySuggestions: VocabSuggestion[];
  strengths: string[];
  areasToImprove: string[];
  recommendations: string[];
  nextExercise: {
    title: string;
    category: string;
    difficulty: ProficiencyLevel;
    reason: string;
  };
  summary: string;
}

export type SrsRating = 'again' | 'hard' | 'good' | 'easy';

export interface VocabItem {
  id: string;
  word: string;
  meaning: string;
  example: string;
  synonyms: string[];
  difficulty: ProficiencyLevel;
  learned: boolean;
  addedAt: string;
  source?: string;
  // SM-2 spaced repetition metadata
  srsIntervalDays?: number;
  srsEaseFactor?: number;
  srsRepetitions?: number;
  srsNextReviewAt?: string;
  srsLastReviewedAt?: string;
}

export interface ShadowingDrill {
  id: string;
  title: string;
  level: ProficiencyLevel;
  focus: string;
  phrase: string;
  stressGuide: string;
  tip: string;
}

export interface PronunciationWordFeedback {
  word: string;
  status: 'clear' | 'needs_work' | 'missed';
  tip: string;
}

export interface PronunciationFeedback {
  overallScore: number;
  accuracyScore: number;
  rhythmScore: number;
  clarityScore: number;
  heardTranscript: string;
  wordFeedback: PronunciationWordFeedback[];
  topTip: string;
  encouragement: string;
}

export interface ShadowingAttempt {
  id: string;
  drillId: string;
  phrase: string;
  level: ProficiencyLevel;
  createdAt: string;
  feedback: PronunciationFeedback;
}

export interface PracticeTopic {
  id: string;
  title: string;
  category: string;
  difficulty: ProficiencyLevel;
  durationMinutes: number;
  description: string;
  starterPrompt: string;
  sampleQuestions: string[];
}

export interface RoleplayScenario {
  id: string;
  title: string;
  maxRole: string;
  learnerRole: string;
  difficulty: ProficiencyLevel;
  durationMinutes: number;
  scenario: string;
  starterLine: string;
  image?: string;
  accentTint: string;
}

export interface LearningLesson {
  id: string;
  type: 'grammar' | 'vocabulary' | 'pronunciation' | 'sentence' | 'listening';
  level: ProficiencyLevel;
  title: string;
  durationMinutes: number;
  summary: string;
  prompt: string;
  keyTakeaways: string[];
  completed?: boolean;
}

export interface DailyActivity {
  date: string; // YYYY-MM-DD
  minutes: number;
  wordsSpoken: number;
  sessions: number;
}

// ---------- Daily 20-Minute Structured Learning Session ----------
export interface DailyVocabWord {
  word: string;
  pronunciation: string;
  meaning: string;
  example: string;
  synonyms: string[];
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface DailySessionContent {
  id: string;
  date: string; // YYYY-MM-DD
  level: ProficiencyLevel;
  title: string;
  theme: string;
  estimatedMinutes: number;
  vocabulary: {
    words: DailyVocabWord[];
    quiz: QuizQuestion[];
  };
  grammar: {
    concept: string;
    explanation: string;
    examples: string[];
    exercises: QuizQuestion[];
  };
  speaking: {
    prompt: string;
    starterLine: string;
    tips: string[];
  };
  listening: {
    title: string;
    passage: string;
    questions: QuizQuestion[];
  };
  review: {
    takeaway: string;
    nextRecommendation: string;
  };
}

export interface DailySessionProgress {
  sessionId: string;
  date: string;
  level: ProficiencyLevel;
  currentStep: 1 | 2 | 3 | 4 | 5;
  completedSteps: number[]; // e.g., [1, 2]
  vocabAnswers: Record<string, number>;
  grammarAnswers: Record<string, number>;
  listeningAnswers: Record<string, number>;
  speakingMessages: Array<{ role: 'user' | 'max'; text: string; timestamp: string }>;
  mistakes: Array<{ topic: string; note: string }>;
  completed: boolean;
  completedAt?: string;
  startedAt: string;
  updatedAt: string;
  scorePercent?: number;
}

export interface SavedDailySession {
  content: DailySessionContent;
  progress: DailySessionProgress;
}

export interface WeeklyPlanDay {
  dayIndex: number; // 0 = Sun, 1 = Mon ... 6 = Sat
  dayName: string;
  shortName: string;
  focus: string;
  description: string;
  durationMinutes: number;
  recommendedAction: 'daily' | 'practice' | 'roleplay' | 'call' | 'progress';
  completed: boolean;
  isToday: boolean;
}

export interface AppState {
  profile: UserProfile;
  conversations: Conversation[];
  activeConversationId: string | null;
  reports: AnalysisReport[];
  vocab: VocabItem[];
  dailyActivity: DailyActivity[];
  completedLessonIds: string[];
  completedChallengeIds: string[];
  memoryNotes: string[];
  placementResult: PlacementResult | null;
  levelProgress: Record<ProficiencyLevel, LevelProgressEntry>;
  dailySessions: Record<string, SavedDailySession>; // key: `${date}:${level}`
  shadowingHistory: ShadowingAttempt[];
  lastBackupAt: string | null;
  backupReminderDismissedAt: string | null;
}

export interface WordExplanation {
  term: string;
  partOfSpeech: string;
  pronunciationHint: string;
  meaning: string;
  simpleExplanation: string;
  examples: string[];
  synonyms: string[];
  difficulty: ProficiencyLevel;
}
