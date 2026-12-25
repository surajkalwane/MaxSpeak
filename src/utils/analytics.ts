import type { AnalysisReport, DailyActivity, VocabItem } from '../types';

export function getTodayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function countWords(text: string): number {
  const matches = text.toLowerCase().match(/[a-z']+/g);
  return matches ? matches.length : 0;
}

export function detectFillerWords(text: string): string[] {
  const regex = /\b(um|uh|er|ah|like|basically|actually|you know|sort of|kind of)\b/gi;
  return (text.match(regex) || []).map((w) => w.toLowerCase());
}

export function calculatePaceWpm(words: number, durationSeconds: number): number {
  if (words <= 0 || durationSeconds <= 0) return 0;
  const minutes = Math.max(durationSeconds / 60, 0.25);
  return Math.round(words / minutes);
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatMinutesLabel(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  if (safe < 60) return `${safe}m`;
  const hrs = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

export function calculateStreak(activity: DailyActivity[], today: Date = new Date()): number {
  const activeDates = new Set(activity.filter((a) => a.minutes > 0 || a.sessions > 0).map((a) => a.date));
  if (activeDates.size === 0) return 0;

  let streak = 0;
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const todayKey = getTodayKey(cursor);

  // Allow streak to continue from yesterday if user hasn't practiced yet today
  if (!activeDates.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
  }

  while (activeDates.has(getTodayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return streak;
}

export function getTodayMinutes(activity: DailyActivity[], today: Date = new Date()): number {
  const key = getTodayKey(today);
  const found = activity.find((a) => a.date === key);
  return found ? found.minutes : 0;
}

export function getDailyGoalPercent(todayMinutes: number, goalMinutes: number): number {
  if (goalMinutes <= 0) return 0;
  return Math.min(100, Math.round((todayMinutes / goalMinutes) * 100));
}

export function getLastNDaysSeries(
  activity: DailyActivity[],
  days: number = 7,
  today: Date = new Date()
): Array<{ date: string; label: string; minutes: number; wordsSpoken: number; sessions: number }> {
  const map = new Map(activity.map((a) => [a.date, a]));
  const result: Array<{ date: string; label: string; minutes: number; wordsSpoken: number; sessions: number }> = [];
  const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = getTodayKey(d);
    const row = map.get(key);
    result.push({
      date: key,
      label: days <= 7 ? shortDays[d.getDay()] : `${d.getMonth() + 1}/${d.getDate()}`,
      minutes: row ? row.minutes : 0,
      wordsSpoken: row ? row.wordsSpoken : 0,
      sessions: row ? row.sessions : 0,
    });
  }

  return result;
}

export function recordActivity(
  activity: DailyActivity[],
  delta: { minutes: number; wordsSpoken: number; sessions: number },
  today: Date = new Date()
): DailyActivity[] {
  const key = getTodayKey(today);
  const existing = activity.find((a) => a.date === key);
  if (existing) {
    return activity.map((a) =>
      a.date === key
        ? {
            ...a,
            minutes: Math.max(0, Number((a.minutes + delta.minutes).toFixed(1))),
            wordsSpoken: Math.max(0, a.wordsSpoken + delta.wordsSpoken),
            sessions: Math.max(0, a.sessions + delta.sessions),
          }
        : a
    );
  }
  return [
    ...activity,
    {
      date: key,
      minutes: Math.max(0, Number(delta.minutes.toFixed(1))),
      wordsSpoken: Math.max(0, delta.wordsSpoken),
      sessions: Math.max(0, delta.sessions),
    },
  ];
}

export function computeAverageScores(reports: AnalysisReport[]): {
  overall: number | null;
  fluency: number | null;
  grammar: number | null;
  vocabulary: number | null;
  pronunciation: number | null;
} {
  if (reports.length === 0) {
    return { overall: null, fluency: null, grammar: null, vocabulary: null, pronunciation: null };
  }
  const avg = (values: number[]) =>
    values.length === 0 ? null : Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);

  const pronValues = reports
    .map((r) => r.pronunciationScore)
    .filter((v): v is number => typeof v === 'number');

  return {
    overall: avg(reports.map((r) => r.overallScore)),
    fluency: avg(reports.map((r) => r.fluencyScore)),
    grammar: avg(reports.map((r) => r.grammarScore)),
    vocabulary: avg(reports.map((r) => r.vocabularyScore)),
    pronunciation: avg(pronValues),
  };
}

export function filterVocabItems(
  items: VocabItem[],
  query: string,
  filter: 'all' | 'learning' | 'learned' | 'beginner' | 'intermediate' | 'advanced'
): VocabItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (filter === 'learning' && item.learned) return false;
    if (filter === 'learned' && !item.learned) return false;
    if (['beginner', 'intermediate', 'advanced'].includes(filter) && item.difficulty !== filter) return false;
    if (!q) return true;
    return (
      item.word.toLowerCase().includes(q) ||
      item.meaning.toLowerCase().includes(q) ||
      item.synonyms.some((s) => s.toLowerCase().includes(q))
    );
  });
}

export function getGreetingForHour(hour: number, name: string): string {
  const displayName = name.trim() || 'there';
  if (hour < 12) return `Good morning, ${displayName}`;
  if (hour < 18) return `Good afternoon, ${displayName}`;
  return `Good evening, ${displayName}`;
}
