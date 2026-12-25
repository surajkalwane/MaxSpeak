import type {
  DailySessionProgress,
  LevelProgressEntry,
  PlacementResult,
  ProficiencyLevel,
  SavedDailySession,
  WeeklyPlanDay,
} from '../types';

export interface PlacementQuestion {
  id: string;
  section: 'vocabulary' | 'grammar' | 'comprehension';
  weight: number; // 1 = A1/A2, 2 = B1/B2, 3 = C1/C2
  question: string;
  options: string[];
  correctIndex: number;
}

export const PLACEMENT_QUESTIONS: PlacementQuestion[] = [
  {
    id: 'p1',
    section: 'grammar',
    weight: 1,
    question: 'Choose the correct sentence:',
    options: [
      'She go to work by bus every day.',
      'She goes to work by bus every day.',
      'She going to work by bus every day.',
      'She gone to work by bus every day.',
    ],
    correctIndex: 1,
  },
  {
    id: 'p2',
    section: 'vocabulary',
    weight: 1,
    question: 'What is the opposite of "expensive"?',
    options: ['Heavy', 'Cheap', 'Fast', 'Early'],
    correctIndex: 1,
  },
  {
    id: 'p3',
    section: 'grammar',
    weight: 1,
    question: 'I ______ dinner when my friend called last night.',
    options: ['cook', 'am cooking', 'was cooking', 'will cook'],
    correctIndex: 2,
  },
  {
    id: 'p4',
    section: 'vocabulary',
    weight: 2,
    question: 'If you "put off" a meeting, what do you do?',
    options: ['Cancel it forever', 'Start it early', 'Postpone it to a later time', 'Record it'],
    correctIndex: 2,
  },
  {
    id: 'p5',
    section: 'grammar',
    weight: 2,
    question: 'By next June, I ______ in this city for five years.',
    options: ['live', 'lived', 'will have lived', 'have been living yesterday'],
    correctIndex: 2,
  },
  {
    id: 'p6',
    section: 'comprehension',
    weight: 2,
    question: '"Even though the deadline was tight, Maya managed to deliver a thorough report." What does "thorough" mean here?',
    options: ['Rushed and incomplete', 'Very careful and complete', 'Difficult to read', 'Short and informal'],
    correctIndex: 1,
  },
  {
    id: 'p7',
    section: 'grammar',
    weight: 3,
    question: 'Had I known about the traffic delay, I ______ earlier.',
    options: ['would leave', 'left', 'would have left', 'will have left'],
    correctIndex: 2,
  },
  {
    id: 'p8',
    section: 'comprehension',
    weight: 3,
    question: '"The proposal was met with cautious optimism—stakeholders appreciated the vision, yet pressed for clearer milestones." This means:',
    options: [
      'Everyone rejected the proposal immediately.',
      'People liked the idea overall but wanted practical checkpoints.',
      'Stakeholders ignored the vision and focused only on cost.',
      'The milestones were already finalized without discussion.',
    ],
    correctIndex: 1,
  },
];

export function scorePlacementTest(answers: Record<string, number>): PlacementResult {
  let weightedScore = 0;
  let maxWeighted = 0;
  let vocabRight = 0;
  let vocabTotal = 0;
  let grammarRight = 0;
  let grammarTotal = 0;
  let compRight = 0;
  let compTotal = 0;
  let rawRight = 0;

  for (const q of PLACEMENT_QUESTIONS) {
    maxWeighted += q.weight;
    const isCorrect = answers[q.id] === q.correctIndex;
    if (isCorrect) {
      rawRight += 1;
      weightedScore += q.weight;
    }
    if (q.section === 'vocabulary') {
      vocabTotal += 1;
      if (isCorrect) vocabRight += 1;
    } else if (q.section === 'grammar') {
      grammarTotal += 1;
      if (isCorrect) grammarRight += 1;
    } else {
      compTotal += 1;
      if (isCorrect) compRight += 1;
    }
  }

  const percent = maxWeighted > 0 ? Math.round((weightedScore / maxWeighted) * 100) : 0;
  let level: ProficiencyLevel = 'beginner';
  if (percent >= 76) {
    level = 'advanced';
  } else if (percent >= 42) {
    level = 'intermediate';
  }

  return {
    level,
    score: rawRight,
    totalQuestions: PLACEMENT_QUESTIONS.length,
    percent,
    completedAt: new Date().toISOString(),
    sectionScores: {
      vocabulary: vocabTotal ? Math.round((vocabRight / vocabTotal) * 100) : 0,
      grammar: grammarTotal ? Math.round((grammarRight / grammarTotal) * 100) : 0,
      comprehension: compTotal ? Math.round((compRight / compTotal) * 100) : 0,
    },
  };
}

export const LEVEL_META: Record<
  ProficiencyLevel,
  {
    cefr: string;
    label: string;
    shortLabel: string;
    tagline: string;
    focusAreas: string[];
    unlockHint: string;
  }
> = {
  beginner: {
    cefr: 'A1–A2',
    label: 'Beginner',
    shortLabel: 'Beginner (A1–A2)',
    tagline: 'Build core confidence for everyday English',
    focusAreas: [
      'Basic vocabulary & everyday expressions',
      'Simple sentence construction & core grammar',
      'Introducing yourself & asking simple questions',
      'Clear basic pronunciation & listening',
    ],
    unlockHint: 'Always unlocked — start building your foundation anytime.',
  },
  intermediate: {
    cefr: 'B1–B2',
    label: 'Intermediate',
    shortLabel: 'Intermediate (B1–B2)',
    tagline: 'Speak naturally with better flow and accuracy',
    focusAreas: [
      'Natural everyday conversations & storytelling',
      'Complex sentence construction & grammar accuracy',
      'Expressing opinions clearly in real-world situations',
      'Expanding active vocabulary & idioms',
    ],
    unlockHint: 'Recommended after 3 Beginner sessions or scoring 42%+ on placement (open to explore anytime).',
  },
  advanced: {
    cefr: 'C1–C2',
    label: 'Advanced',
    shortLabel: 'Advanced (C1–C2)',
    tagline: 'Refine precision, nuance, and persuasive fluency',
    focusAreas: [
      'Advanced vocabulary, idioms & nuanced grammar',
      'Professional communication & public speaking',
      'Debate, critical thinking & detailed explanations',
      'Natural conversational speed & crisp pronunciation',
    ],
    unlockHint: 'Recommended after 4 Intermediate sessions or scoring 76%+ on placement (open to explore anytime).',
  },
};

export function getLevelMasteryPercent(entry: LevelProgressEntry): number {
  // Balanced real progress indicator (sessions 40%, minutes 30%, lessons 15%, vocab 15%)
  const sessionsPct = Math.min(1, entry.sessionsCompleted / 10) * 40;
  const minutesPct = Math.min(1, entry.minutesPracticed / 180) * 30;
  const lessonsPct = Math.min(1, entry.lessonsCompleted / 4) * 15;
  const vocabPct = Math.min(1, entry.wordsLearned / 15) * 15;
  return Math.round(sessionsPct + minutesPct + lessonsPct + vocabPct);
}

export function isLevelRecommendedUnlocked(
  target: ProficiencyLevel,
  levelProgress: Record<ProficiencyLevel, LevelProgressEntry>,
  placementLevel?: ProficiencyLevel | null
): boolean {
  if (target === 'beginner') return true;
  if (target === 'intermediate') {
    return (
      placementLevel === 'intermediate' ||
      placementLevel === 'advanced' ||
      levelProgress.beginner.sessionsCompleted >= 3 ||
      levelProgress.intermediate.sessionsCompleted > 0
    );
  }
  return (
    placementLevel === 'advanced' ||
    levelProgress.intermediate.sessionsCompleted >= 4 ||
    levelProgress.advanced.sessionsCompleted > 0
  );
}

export function buildWeeklyPlan(
  level: ProficiencyLevel,
  goals: string[],
  dailySessions: Record<string, SavedDailySession>,
  now = new Date()
): WeeklyPlanDay[] {
  const goalHint = goals[0] ? goals[0].toLowerCase() : 'everyday fluency';
  const focusMap: Record<number, { focus: string; description: string; duration: number; action: WeeklyPlanDay['recommendedAction'] }> = {
    1: {
      focus: 'Vocabulary & Grammar',
      description:
        level === 'beginner'
          ? 'Learn core daily words and build clean simple sentences.'
          : level === 'advanced'
            ? 'Master high-precision vocabulary and nuanced sentence structures.'
            : 'Expand active phrases and tighten key tense accuracy.',
      duration: 20,
      action: 'daily',
    },
    2: {
      focus: 'Everyday Speaking',
      description:
        level === 'beginner'
          ? 'Practice short, confident answers about your routine.'
          : `Build smooth turn-taking focused on ${goalHint}.`,
      duration: 20,
      action: 'call',
    },
    3: {
      focus: 'Pronunciation & Listening',
      description: 'Train your ear with spoken passages and repeat clear stress patterns aloud.',
      duration: 20,
      action: 'daily',
    },
    4: {
      focus: 'Real-World Roleplay',
      description:
        level === 'advanced'
          ? 'Handle high-stakes negotiations, presentations, or interviews.'
          : 'Act out practical travel, cafe, workplace, or interview scenarios.',
      duration: 20,
      action: 'roleplay',
    },
    5: {
      focus: level === 'beginner' ? 'Guided Conversation' : level === 'advanced' ? 'Advanced Debate & Discussion' : 'Fluency Conversation',
      description:
        level === 'advanced'
          ? 'Defend nuanced viewpoints and practice persuasive counterarguments.'
          : 'Speak continuously with minimal hesitation and natural follow-ups.',
      duration: 20,
      action: 'call',
    },
    6: {
      focus: 'Revision & Assessment',
      description: 'Revisit saved vocabulary flashcards and fix recurring grammar slips.',
      duration: 15,
      action: 'practice',
    },
    0: {
      focus: 'Weekly Review & Report',
      description: 'Check your weekly minutes, streak, and speaking analysis trends.',
      duration: 15,
      action: 'progress',
    },
  };

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const shortNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const todayIdx = now.getDay();

  // Display Monday -> Sunday
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order.map((dayIdx) => {
    const diff = dayIdx === 0 ? (todayIdx === 0 ? 0 : 7 - todayIdx) : dayIdx - (todayIdx === 0 ? 7 : todayIdx);
    const d = new Date(now);
    d.setDate(now.getDate() + diff);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const completed = Object.values(dailySessions).some((s) => s.progress.date === key && s.progress.completed);
    const meta = focusMap[dayIdx];
    return {
      dayIndex: dayIdx,
      dayName: dayNames[dayIdx],
      shortName: shortNames[dayIdx],
      focus: meta.focus,
      description: meta.description,
      durationMinutes: meta.duration,
      recommendedAction: meta.action,
      completed,
      isToday: dayIdx === todayIdx,
    };
  });
}

export function computeDailySessionCompletionPercent(progress: DailySessionProgress): number {
  const uniqueSteps = new Set(progress.completedSteps.filter((s) => s >= 1 && s <= 5));
  return Math.round((uniqueSteps.size / 5) * 100);
}

/**
 * Downsample Float32 PCM audio from arbitrary browser sample rate (e.g. 48kHz / 44.1kHz)
 * to 16kHz Int16 PCM little-endian using linear interpolation so Gemini Live receives
 * accurate pitch & timing instead of slowed/garbled audio.
 */
export function downsampleToInt16Pcm(input: Float32Array, inputSampleRate: number, targetSampleRate = 16000): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (inputSampleRate === targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    const sample = input[i0] + (input[i1] - input[i0]) * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return out;
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
