import type { AppState, SrsRating, VocabItem } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * SM-2 spaced repetition scheduler for vocabulary cards.
 * Returns updated scheduling metadata without mutating the input item.
 */
export function computeNextReview(item: VocabItem, rating: SrsRating, now: Date = new Date()): VocabItem {
  const prevEase = typeof item.srsEaseFactor === 'number' && item.srsEaseFactor >= 1.3 ? item.srsEaseFactor : 2.5;
  const prevInterval = typeof item.srsIntervalDays === 'number' && item.srsIntervalDays > 0 ? item.srsIntervalDays : 0;
  const prevReps = typeof item.srsRepetitions === 'number' && item.srsRepetitions >= 0 ? item.srsRepetitions : 0;

  let nextEase = prevEase;
  let nextIntervalDays = 1;
  let nextReps = prevReps;
  let nextReviewMs = now.getTime() + DAY_MS;
  let learned = item.learned;

  if (rating === 'again') {
    nextReps = 0;
    nextIntervalDays = 0;
    nextEase = Math.max(1.3, Number((prevEase - 0.2).toFixed(2)));
    // Re-show in 10 minutes
    nextReviewMs = now.getTime() + 10 * 60 * 1000;
    learned = false;
  } else if (rating === 'hard') {
    nextReps = Math.max(1, prevReps);
    nextIntervalDays = prevInterval <= 0 ? 1 : Math.max(1, Math.round(prevInterval * 1.2));
    nextEase = Math.max(1.3, Number((prevEase - 0.15).toFixed(2)));
    nextReviewMs = now.getTime() + nextIntervalDays * DAY_MS;
    learned = nextIntervalDays >= 7;
  } else if (rating === 'good') {
    nextReps = prevReps + 1;
    if (prevReps === 0) nextIntervalDays = 1;
    else if (prevReps === 1) nextIntervalDays = 3;
    else nextIntervalDays = Math.max(2, Math.round(prevInterval * prevEase));
    nextReviewMs = now.getTime() + nextIntervalDays * DAY_MS;
    learned = nextIntervalDays >= 7;
  } else {
    // easy
    nextReps = prevReps + 1;
    if (prevReps === 0) nextIntervalDays = 4;
    else if (prevReps === 1) nextIntervalDays = 7;
    else nextIntervalDays = Math.max(4, Math.round(prevInterval * prevEase * 1.3));
    nextEase = Number(Math.min(3.2, prevEase + 0.15).toFixed(2));
    nextReviewMs = now.getTime() + nextIntervalDays * DAY_MS;
    learned = true;
  }

  return {
    ...item,
    learned,
    srsIntervalDays: nextIntervalDays,
    srsEaseFactor: nextEase,
    srsRepetitions: nextReps,
    srsNextReviewAt: new Date(nextReviewMs).toISOString(),
    srsLastReviewedAt: now.toISOString(),
  };
}

export function previewIntervalDays(item: VocabItem, rating: SrsRating): number {
  return computeNextReview(item, rating).srsIntervalDays ?? 0;
}

export function formatIntervalLabel(days: number): string {
  if (days <= 0) return '10m';
  if (days === 1) return '1d';
  if (days < 7) return `${days}d`;
  if (days < 30) {
    const weeks = Math.round(days / 7);
    return `${weeks}w`;
  }
  const months = Math.max(1, Math.round(days / 30));
  return `${months}mo`;
}

export function isVocabDue(item: VocabItem, now: Date = new Date()): boolean {
  if (!item.srsNextReviewAt) return !item.learned;
  const dueMs = new Date(item.srsNextReviewAt).getTime();
  if (Number.isNaN(dueMs)) return !item.learned;
  return dueMs <= now.getTime();
}

export function getDueVocabItems(items: VocabItem[], now: Date = new Date()): VocabItem[] {
  return items
    .filter((item) => isVocabDue(item, now))
    .sort((a, b) => {
      const aTime = a.srsNextReviewAt ? new Date(a.srsNextReviewAt).getTime() : 0;
      const bTime = b.srsNextReviewAt ? new Date(b.srsNextReviewAt).getTime() : 0;
      return aTime - bTime;
    });
}

export function getVocabStatusLabel(item: VocabItem, now: Date = new Date()): string {
  if (isVocabDue(item, now)) return 'Due now';
  if (!item.srsNextReviewAt) return item.learned ? 'Learned' : 'Learning';
  const diffDays = Math.ceil((new Date(item.srsNextReviewAt).getTime() - now.getTime()) / DAY_MS);
  if (diffDays <= 0) return 'Due today';
  return `In ${formatIntervalLabel(diffDays)}`;
}

/**
 * Collects recent weak spots from Daily Session quiz mistakes, Speaking Analysis grammar issues,
 * and low-scoring Shadowing pronunciation words so the next Daily Session targets them directly.
 */
export function collectRecentMistakes(state: AppState, limit = 8): string[] {
  const seen = new Set<string>();
  const collected: string[] = [];

  const pushUnique = (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(cleaned);
  };

  // 1. Recent shadowing pronunciation focus words
  const recentShadowing = [...(state.shadowingHistory || [])].slice(0, 5);
  for (const attempt of recentShadowing) {
    for (const wf of attempt.feedback.wordFeedback || []) {
      if (wf.status !== 'clear') {
        pushUnique(`Pronunciation: "${wf.word}" (${wf.tip})`);
      }
    }
  }

  // 2. Recent Daily Session mistakes
  const sortedSessions = Object.values(state.dailySessions || {}).sort((a, b) =>
    (b.progress.updatedAt || '').localeCompare(a.progress.updatedAt || '')
  );
  for (const session of sortedSessions.slice(0, 4)) {
    for (const m of session.progress.mistakes || []) {
      pushUnique(`${m.topic}: ${m.note}`);
    }
  }

  // 3. Recent Speaking Analysis grammar issues
  for (const rep of (state.reports || []).slice(0, 3)) {
    for (const gi of rep.grammarIssues || []) {
      pushUnique(`Grammar: "${gi.original}" → "${gi.corrected}"`);
    }
  }

  return collected.slice(0, limit);
}

/**
 * Determines whether to show a gentle local-first JSON backup reminder banner.
 */
export function shouldShowBackupReminder(state: AppState, now: Date = new Date()): boolean {
  const completedDailyCount = Object.values(state.dailySessions || {}).filter((s) => s.progress.completed).length;
  const hasMeaningfulData =
    state.conversations.length >= 2 ||
    state.reports.length >= 1 ||
    completedDailyCount >= 1 ||
    state.vocab.length >= 5 ||
    (state.shadowingHistory || []).length >= 2;

  if (!hasMeaningfulData) return false;

  if (state.backupReminderDismissedAt) {
    const dismissedMs = new Date(state.backupReminderDismissedAt).getTime();
    if (!Number.isNaN(dismissedMs) && now.getTime() - dismissedMs < 3 * DAY_MS) {
      return false;
    }
  }

  if (!state.lastBackupAt) return true;
  const lastMs = new Date(state.lastBackupAt).getTime();
  if (Number.isNaN(lastMs)) return true;
  return now.getTime() - lastMs >= 7 * DAY_MS;
}

export function getDaysSinceLastBackup(lastBackupAt: string | null, now: Date = new Date()): number | null {
  if (!lastBackupAt) return null;
  const ms = new Date(lastBackupAt).getTime();
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((now.getTime() - ms) / DAY_MS));
}
