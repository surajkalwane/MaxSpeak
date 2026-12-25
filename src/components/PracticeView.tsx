import { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  MessageSquare,
  Phone,
  Plus,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  LearningLesson,
  PracticeTopic,
  ProficiencyLevel,
  RoleplayScenario,
  ShadowingAttempt,
  SrsRating,
  UserProfile,
  VocabItem,
} from '../types';
import {
  LEARNING_LESSONS,
  PRACTICE_CATEGORIES,
  PRACTICE_TOPICS,
  ROLEPLAY_SCENARIOS,
} from '../data/catalog';
import { filterVocabItems } from '../utils/analytics';
import {
  formatIntervalLabel,
  getDueVocabItems,
  getVocabStatusLabel,
  isVocabDue,
  previewIntervalDays,
} from '../utils/srs';
import { maxVoiceEngine } from '../services/voiceEngine';
import { ShadowingView } from './ShadowingView';

export type PracticeSubTab = 'topics' | 'shadowing' | 'roleplays' | 'lessons' | 'vocabulary';

interface PracticeViewProps {
  profile: UserProfile;
  vocab: VocabItem[];
  shadowingHistory: ShadowingAttempt[];
  completedLessonIds: string[];
  initialSubTab?: PracticeSubTab;
  onStartTopicChat: (topic: PracticeTopic, durationMinutes: number) => void;
  onStartTopicCall: (topic: PracticeTopic) => void;
  onStartRoleplay: (roleplay: RoleplayScenario, asCall: boolean) => void;
  onStartLesson: (lesson: LearningLesson) => void;
  onToggleLessonComplete: (lessonId: string) => void;
  onSaveShadowingAttempt: (attempt: ShadowingAttempt) => void;
  onAddVocab: (item: Omit<VocabItem, 'id' | 'addedAt' | 'learned'>) => void;
  onToggleVocabLearned: (id: string) => void;
  onReviewVocabSrs: (id: string, rating: SrsRating) => void;
  onDeleteVocab: (id: string) => void;
}

export function PracticeView({
  profile,
  vocab,
  shadowingHistory,
  completedLessonIds,
  initialSubTab = 'topics',
  onStartTopicChat,
  onStartTopicCall,
  onStartRoleplay,
  onStartLesson,
  onToggleLessonComplete,
  onSaveShadowingAttempt,
  onAddVocab,
  onToggleVocabLearned,
  onReviewVocabSrs,
  onDeleteVocab,
}: PracticeViewProps) {
  const [subTab, setSubTab] = useState<PracticeSubTab>(initialSubTab);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [levelFilter, setLevelFilter] = useState<'all' | ProficiencyLevel>('all');
  const [selectedDuration, setSelectedDuration] = useState(10);

  // Vocabulary notebook state
  const [vocabSearch, setVocabSearch] = useState('');
  const [vocabFilter, setVocabFilter] = useState<'all' | 'learning' | 'learned' | ProficiencyLevel>('all');
  const [showAddWord, setShowAddWord] = useState(false);
  const [newWord, setNewWord] = useState('');
  const [newMeaning, setNewMeaning] = useState('');
  const [newExample, setNewExample] = useState('');
  const [newSynonyms, setNewSynonyms] = useState('');
  const [newDifficulty, setNewDifficulty] = useState<ProficiencyLevel>(profile.level);
  const [vocabError, setVocabError] = useState<string | null>(null);
  const [revisionMode, setRevisionMode] = useState(false);
  const [revisionIdx, setRevisionIdx] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);

  const filteredTopics = useMemo(
    () =>
      PRACTICE_TOPICS.filter((t) => {
        if (selectedCategory !== 'All' && t.category !== selectedCategory) return false;
        if (levelFilter !== 'all' && t.difficulty !== levelFilter) return false;
        return true;
      }),
    [selectedCategory, levelFilter]
  );

  const filteredRoleplays = useMemo(
    () => ROLEPLAY_SCENARIOS.filter((r) => levelFilter === 'all' || r.difficulty === levelFilter),
    [levelFilter]
  );

  const filteredLessons = useMemo(
    () => LEARNING_LESSONS.filter((l) => levelFilter === 'all' || l.level === levelFilter),
    [levelFilter]
  );

  const filteredVocab = useMemo(
    () => filterVocabItems(vocab, vocabSearch, vocabFilter),
    [vocab, vocabSearch, vocabFilter]
  );

  const dueVocab = useMemo(() => getDueVocabItems(vocab), [vocab]);
  const reviewDeck = useMemo(
    () => (dueVocab.length > 0 ? dueVocab : vocab.filter((v) => !v.learned)),
    [dueVocab, vocab]
  );

  const speakText = (text: string) => {
    void maxVoiceEngine.speak(text, {
      voice: profile.voice.voiceId,
      accent: profile.voice.accent,
      speakingSpeed: profile.voice.speakingSpeed,
      qualityMode: profile.voice.qualityMode,
    });
  };

  const handleCreateVocab = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWord.trim() || !newMeaning.trim()) {
      setVocabError('Please enter both the word and its meaning.');
      return;
    }
    onAddVocab({
      word: newWord.trim(),
      meaning: newMeaning.trim(),
      example: newExample.trim(),
      synonyms: newSynonyms
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      difficulty: newDifficulty,
      source: 'Vocabulary Notebook',
    });
    setNewWord('');
    setNewMeaning('');
    setNewExample('');
    setNewSynonyms('');
    setVocabError(null);
    setShowAddWord(false);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header & Segmented Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">Practice Studio</h1>
          <p className="mt-1 text-sm text-[#98A2B3]">
            Structured speaking topics, real-world roleplays, guided lessons, and your vocabulary notebook.
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-xl bg-[#0E1016] border border-white/10 self-stretch sm:self-auto justify-between sm:justify-start">
          {(
            [
              { id: 'topics', label: 'Topics', shortLabel: 'Topics' },
              { id: 'shadowing', label: 'Shadowing', shortLabel: 'Shadow' },
              { id: 'roleplays', label: 'Roleplays', shortLabel: 'Roleplay' },
              { id: 'lessons', label: 'Lessons', shortLabel: 'Lessons' },
              {
                id: 'vocabulary',
                label: dueVocab.length > 0 ? `Vocabulary (${dueVocab.length})` : 'Vocabulary',
                shortLabel: dueVocab.length > 0 ? `Vocab (${dueVocab.length})` : 'Vocab',
              },
            ] as Array<{ id: PracticeSubTab; label: string; shortLabel: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSubTab(tab.id);
                setRevisionMode(false);
              }}
              className={`min-h-[38px] px-2 sm:px-3.5 rounded-lg text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                subTab === tab.id ? 'bg-[#4F7CFF] text-white' : 'text-[#98A2B3] hover:text-white'
              }`}
            >
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* SHADOWING STUDIO */}
      {subTab === 'shadowing' && (
        <ShadowingView
          profile={profile}
          history={shadowingHistory}
          onSaveAttempt={onSaveShadowingAttempt}
        />
      )}

      {/* TOPICS */}
      {subTab === 'topics' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto pb-1 max-w-full">
              {PRACTICE_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    selectedCategory === cat
                      ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                      : 'border-white/8 bg-[#0E1016] text-[#98A2B3] hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <label htmlFor="topic-level-filter" className="sr-only">
                Difficulty
              </label>
              <select
                id="topic-level-filter"
                value={levelFilter}
                onChange={(e) => setLevelFilter(e.target.value as 'all' | ProficiencyLevel)}
                className="h-9 px-3 rounded-lg bg-[#0E1016] border border-white/10 text-xs text-white focus:outline-none focus:border-[#4F7CFF]"
              >
                <option value="all">All levels</option>
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </select>

              <label htmlFor="topic-duration-select" className="sr-only">
                Practice duration
              </label>
              <select
                id="topic-duration-select"
                value={selectedDuration}
                onChange={(e) => setSelectedDuration(Number(e.target.value))}
                className="h-9 px-3 rounded-lg bg-[#0E1016] border border-white/10 text-xs text-white tabular-nums focus:outline-none focus:border-[#4F7CFF]"
              >
                <option value={5}>5 min</option>
                <option value={10}>10 min</option>
                <option value={15}>15 min</option>
                <option value={20}>20 min</option>
              </select>
            </div>
          </div>

          {filteredTopics.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/12 bg-[#0E1016] p-10 text-center space-y-3">
              <p className="text-sm text-white font-medium">No topics match these filters</p>
              <p className="text-xs text-[#98A2B3]">Try a different category or show all proficiency levels.</p>
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('All');
                  setLevelFilter('all');
                }}
                className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredTopics.map((topic) => (
                <article
                  key={topic.id}
                  className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 flex flex-col justify-between gap-4 hover:border-white/15 transition-colors"
                >
                  <div>
                    <p className="text-xs text-[#98A2B3] capitalize">
                      {topic.category}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {topic.difficulty}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {selectedDuration}m
                    </p>
                    <h2 className="mt-1.5 font-display text-lg font-semibold text-white">{topic.title}</h2>
                    <p className="mt-1.5 text-sm text-[#98A2B3] leading-relaxed">{topic.description}</p>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => onStartTopicCall(topic)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Call
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartTopicChat(topic, selectedDuration)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Chat
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ROLEPLAYS */}
      {subTab === 'roleplays' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[#98A2B3]">{filteredRoleplays.length} real-world scenarios available</p>
            <select
              aria-label="Filter roleplays by level"
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as 'all' | ProficiencyLevel)}
              className="h-9 px-3 rounded-lg bg-[#0E1016] border border-white/10 text-xs text-white focus:outline-none focus:border-[#4F7CFF]"
            >
              <option value="all">All levels</option>
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>
          </div>

          {filteredRoleplays.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/12 bg-[#0E1016] p-10 text-center space-y-3">
              <p className="text-sm text-white font-medium">No roleplays for this level filter</p>
              <button
                type="button"
                onClick={() => setLevelFilter('all')}
                className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium"
              >
                Show all levels
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredRoleplays.map((rp) => (
              <article
                key={rp.id}
                className="rounded-2xl border border-white/8 bg-[#0E1016] overflow-hidden flex flex-col justify-between hover:border-white/15 transition-colors"
              >
                {rp.image ? (
                  <div className="h-36 w-full overflow-hidden bg-[#141720] relative">
                    <img
                      src={rp.image}
                      alt={rp.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0E1016] via-[#0E1016]/30 to-transparent" />
                  </div>
                ) : (
                  <div
                    className="h-16 w-full flex items-end px-5 pb-2 border-b border-white/6"
                    style={{
                      background: `linear-gradient(120deg, ${rp.accentTint}22, rgba(14,16,22,0))`,
                    }}
                  >
                    <span className="text-[11px] font-medium text-[#C7CEDB]">Roleplay · Max as {rp.maxRole}</span>
                  </div>
                )}

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <p className="text-xs text-[#98A2B3] capitalize">
                      {rp.difficulty}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {rp.durationMinutes} min
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      You: {rp.learnerRole}
                    </p>
                    <h2 className="mt-1.5 font-display text-lg font-semibold text-white">{rp.title}</h2>
                    <p className="mt-1.5 text-sm text-[#98A2B3] leading-relaxed">{rp.scenario}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onStartRoleplay(rp, true)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Voice roleplay
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartRoleplay(rp, false)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Text
                    </button>
                  </div>
                </div>
              </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* LESSONS & ROADMAP */}
      {subTab === 'lessons' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#4F7CFF]">Personalized roadmap</p>
              <h2 className="mt-0.5 font-display text-lg font-semibold text-white capitalize">
                {profile.level} fluency track
              </h2>
              <p className="text-xs text-[#98A2B3] mt-1 tabular-nums">
                {completedLessonIds.length} of {LEARNING_LESSONS.length} lessons completed
              </p>
            </div>
            <div className="w-full sm:w-56 h-2 rounded-full bg-white/8 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${Math.round((completedLessonIds.length / Math.max(1, LEARNING_LESSONS.length)) * 100)}%` }}
              />
            </div>
          </div>

          {filteredLessons.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/12 bg-[#0E1016] p-10 text-center space-y-3">
              <p className="text-sm text-white font-medium">No lessons match this level filter</p>
              <button
                type="button"
                onClick={() => setLevelFilter('all')}
                className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium"
              >
                Reset filter
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredLessons.map((lesson) => {
              const done = completedLessonIds.includes(lesson.id);
              return (
                <article
                  key={lesson.id}
                  className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-[#98A2B3] capitalize">
                        {lesson.type}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        {lesson.level}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        {lesson.durationMinutes} min
                      </p>
                      {done && (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Done
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1.5 font-display text-lg font-semibold text-white">{lesson.title}</h3>
                    <p className="mt-1 text-sm text-[#98A2B3]">{lesson.summary}</p>
                    <ul className="mt-3 space-y-1 text-xs text-[#C7CEDB]">
                      {lesson.keyTakeaways.map((kt, idx) => (
                        <li key={idx}>• {kt}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onStartLesson(lesson)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      Practice with Max
                    </button>
                    <button
                      type="button"
                      onClick={() => speakText(`${lesson.title}. ${lesson.summary} ${lesson.keyTakeaways.join('. ')}`)}
                      aria-label={`Listen to ${lesson.title}`}
                      className="min-h-[40px] px-3 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[#4F7CFF]" />
                      Listen
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleLessonComplete(lesson.id)}
                      className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium transition-colors ${
                        done
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-white/12 bg-[#141720] text-[#98A2B3] hover:text-white'
                      }`}
                    >
                      {done ? 'Completed' : 'Mark done'}
                    </button>
                  </div>
                </article>
              );
              })}
            </div>
          )}
        </div>
      )}

      {/* VOCABULARY NOTEBOOK */}
      {subTab === 'vocabulary' && (
        <div className="space-y-5">
          {revisionMode && reviewDeck.length > 0 ? (() => {
            const currentCard = reviewDeck[Math.min(revisionIdx, reviewDeck.length - 1)];
            const srsButtons: Array<{ rating: SrsRating; label: string; style: string }> = [
              { rating: 'again', label: 'Again', style: 'border-rose-500/35 bg-rose-500/12 text-rose-200 hover:bg-rose-500/20' },
              { rating: 'hard', label: 'Hard', style: 'border-amber-500/35 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20' },
              { rating: 'good', label: 'Good', style: 'border-[#4F7CFF]/45 bg-[#4F7CFF]/15 text-[#8AB0FF] hover:bg-[#4F7CFF]/25' },
              { rating: 'easy', label: 'Easy', style: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20' },
            ];
            return (
              <div className="max-w-xl mx-auto rounded-3xl border border-white/10 bg-[#0E1016] p-6 sm:p-8 text-center space-y-5">
                <div className="flex items-center justify-between text-xs text-[#98A2B3]">
                  <span>
                    SM-2 review · {Math.min(revisionIdx + 1, reviewDeck.length)} of {reviewDeck.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setRevisionMode(false)}
                    className="text-white hover:text-[#4F7CFF]"
                  >
                    Exit review
                  </button>
                </div>
                <div className="py-5">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-[#8AB0FF] mb-2">
                    {getVocabStatusLabel(currentCard)}
                  </p>
                  <h2 className="font-display text-3xl font-semibold text-white">{currentCard.word}</h2>
                  <button
                    type="button"
                    onClick={() => speakText(currentCard.word)}
                    className="mt-3 min-h-[38px] px-4 rounded-full bg-white/8 hover:bg-white/15 text-xs text-white inline-flex items-center gap-1.5"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#4F7CFF]" />
                    Hear pronunciation
                  </button>
                  {showAnswer && (
                    <div className="mt-6 pt-5 border-t border-white/8 text-left space-y-2">
                      <p className="text-sm text-white">{currentCard.meaning}</p>
                      {currentCard.example && (
                        <p className="text-xs text-[#98A2B3] italic">“{currentCard.example}”</p>
                      )}
                      {currentCard.synonyms.length > 0 && (
                        <p className="text-xs text-[#667085]">Synonyms: {currentCard.synonyms.join(', ')}</p>
                      )}
                    </div>
                  )}
                </div>
                {!showAnswer ? (
                  <button
                    type="button"
                    onClick={() => setShowAnswer(true)}
                    className="min-h-[44px] px-6 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium"
                  >
                    Reveal meaning
                  </button>
                ) : (
                  <div className="space-y-2">
                    <p className="text-[11px] text-[#667085]">How easily did you recall this?</p>
                    <div className="grid grid-cols-4 gap-2">
                      {srsButtons.map((btn) => (
                        <button
                          key={btn.rating}
                          type="button"
                          onClick={() => {
                            onReviewVocabSrs(currentCard.id, btn.rating);
                            setShowAnswer(false);
                            setRevisionIdx((i) => Math.max(0, Math.min(i, reviewDeck.length - 2)));
                          }}
                          className={`min-h-[50px] px-2 rounded-xl border text-xs font-medium flex flex-col items-center justify-center gap-0.5 transition-colors ${btn.style}`}
                        >
                          <span>{btn.label}</span>
                          <span className="text-[10px] font-mono opacity-80">
                            {formatIntervalLabel(previewIntervalDays(currentCard, btn.rating))}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })() : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div className="flex-1 max-w-md space-y-1.5">
                  <label htmlFor="vocab-search-input" className="block text-xs text-[#98A2B3]">
                    Search saved words
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#667085] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="vocab-search-input"
                      type="search"
                      value={vocabSearch}
                      onChange={(e) => setVocabSearch(e.target.value)}
                      placeholder="Word, meaning, or synonym..."
                      className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#0E1016] border border-white/10 text-sm text-white placeholder:text-[#667085] focus:outline-none focus:border-[#4F7CFF]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter vocabulary"
                    value={vocabFilter}
                    onChange={(e) => setVocabFilter(e.target.value as typeof vocabFilter)}
                    className="h-11 px-3 rounded-xl bg-[#0E1016] border border-white/10 text-xs text-white focus:outline-none focus:border-[#4F7CFF]"
                  >
                    <option value="all">All words ({vocab.length})</option>
                    <option value="learning">Still learning</option>
                    <option value="learned">Learned</option>
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                  {reviewDeck.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setRevisionIdx(0);
                        setShowAnswer(false);
                        setRevisionMode(true);
                      }}
                      className="min-h-[44px] px-4 rounded-xl border border-[#4F7CFF]/40 bg-[#4F7CFF]/12 hover:bg-[#4F7CFF]/20 text-[#8AB0FF] hover:text-white text-xs font-medium whitespace-nowrap"
                    >
                      {dueVocab.length > 0 ? `Review due (${dueVocab.length})` : `Revise (${reviewDeck.length})`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAddWord(true)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Add word
                  </button>
                </div>
              </div>

              {filteredVocab.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/12 bg-[#0E1016] p-10 text-center space-y-3">
                  <BookOpen className="w-8 h-8 text-[#667085] mx-auto" />
                  <p className="text-sm text-white font-medium">
                    {vocab.length === 0 ? 'Your vocabulary notebook is empty' : 'No matching words found'}
                  </p>
                  <p className="text-xs text-[#98A2B3] max-w-sm mx-auto">
                    Add words manually or tap “Save word” on Max’s suggestions during any conversation.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredVocab.map((item) => (
                    <article
                      key={item.id}
                      className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="font-display text-lg font-semibold text-white">{item.word}</h3>
                            <p className="text-xs text-[#98A2B3] capitalize">
                              {item.difficulty}
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span className={isVocabDue(item) ? 'text-[#8AB0FF]' : item.learned ? 'text-emerald-400' : 'text-[#98A2B3]'}>
                                {getVocabStatusLabel(item)}
                              </span>
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => speakText(item.word)}
                            aria-label={`Play pronunciation of ${item.word}`}
                            className="min-h-[38px] min-w-[38px] rounded-lg bg-[#141720] hover:bg-[#1B1F2B] border border-white/10 text-[#4F7CFF] flex items-center justify-center shrink-0"
                          >
                            <Volume2 className="w-4 h-4" />
                          </button>
                        </div>
                        <p className="mt-2 text-sm text-[#D6DBE5]">{item.meaning}</p>
                        {item.example && <p className="mt-1.5 text-xs text-[#98A2B3] italic">“{item.example}”</p>}
                        {item.synonyms.length > 0 && (
                          <p className="mt-2 text-xs text-[#667085]">Synonyms: {item.synonyms.join(', ')}</p>
                        )}
                      </div>

                      <div className="pt-2 border-t border-white/6 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleVocabLearned(item.id)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                            item.learned
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-white/6 text-[#C7CEDB] hover:bg-white/12'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          {item.learned ? 'Learned' : 'Mark learned'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteVocab(item.id)}
                          aria-label={`Delete ${item.word}`}
                          className="min-h-[34px] min-w-[34px] rounded-lg text-[#667085] hover:text-rose-400 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Add Word Modal */}
      {showAddWord && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add vocabulary word"
        >
          <form
            onSubmit={handleCreateVocab}
            className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0E1016] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-white">Add vocabulary word</h3>
              <button
                type="button"
                onClick={() => setShowAddWord(false)}
                aria-label="Close modal"
                className="text-[#98A2B3] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {vocabError && <p className="text-xs text-rose-400">{vocabError}</p>}
            <div>
              <label htmlFor="vocab-word" className="block text-xs text-[#98A2B3] mb-1">
                Word or phrase
              </label>
              <input
                id="vocab-word"
                type="text"
                value={newWord}
                onChange={(e) => setNewWord(e.target.value)}
                placeholder="e.g., Articulate"
                className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
              />
            </div>
            <div>
              <label htmlFor="vocab-meaning" className="block text-xs text-[#98A2B3] mb-1">
                Meaning
              </label>
              <input
                id="vocab-meaning"
                type="text"
                value={newMeaning}
                onChange={(e) => setNewMeaning(e.target.value)}
                placeholder="e.g., Able to express ideas clearly"
                className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
              />
            </div>
            <div>
              <label htmlFor="vocab-example" className="block text-xs text-[#98A2B3] mb-1">
                Example sentence (optional)
              </label>
              <input
                id="vocab-example"
                type="text"
                value={newExample}
                onChange={(e) => setNewExample(e.target.value)}
                placeholder="She gave a very articulate presentation."
                className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="vocab-synonyms" className="block text-xs text-[#98A2B3] mb-1">
                  Synonyms (comma separated)
                </label>
                <input
                  id="vocab-synonyms"
                  type="text"
                  value={newSynonyms}
                  onChange={(e) => setNewSynonyms(e.target.value)}
                  placeholder="eloquent, clear"
                  className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
                />
              </div>
              <div>
                <label htmlFor="vocab-difficulty" className="block text-xs text-[#98A2B3] mb-1">
                  Difficulty
                </label>
                <select
                  id="vocab-difficulty"
                  value={newDifficulty}
                  onChange={(e) => setNewDifficulty(e.target.value as ProficiencyLevel)}
                  className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
                >
                  <option value="beginner">Beginner</option>
                  <option value="intermediate">Intermediate</option>
                  <option value="advanced">Advanced</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddWord(false)}
                className="min-h-[42px] px-4 rounded-xl text-xs text-[#98A2B3] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium"
              >
                Save word
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
