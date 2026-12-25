import { useState } from 'react';
import { ArrowRight, CheckCircle2, Sparkles, X } from 'lucide-react';
import type { PlacementResult } from '../types';
import { LEVEL_META, PLACEMENT_QUESTIONS, scorePlacementTest } from '../utils/learning';

interface PlacementTestModalProps {
  onApplyResult: (result: PlacementResult) => void;
  onClose: () => void;
}

export function PlacementTestModal({ onApplyResult, onClose }: PlacementTestModalProps) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<PlacementResult | null>(null);

  const current = PLACEMENT_QUESTIONS[index];
  const answeredCurrent = current ? answers[current.id] !== undefined : false;

  const handleNext = () => {
    if (!current || !answeredCurrent) return;
    if (index < PLACEMENT_QUESTIONS.length - 1) {
      setIndex((i) => i + 1);
    } else {
      const scored = scorePlacementTest(answers);
      setResult(scored);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="English placement test"
    >
      <div className="w-full max-w-xl rounded-3xl border border-white/12 bg-[#0E1016] p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#4F7CFF] inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              2-Minute English Placement Check
            </p>
            <h2 className="mt-1 font-display text-xl sm:text-2xl font-semibold text-white">
              {result ? 'Your recommended level' : `Question ${index + 1} of ${PLACEMENT_QUESTIONS.length}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close placement test"
            className="min-h-[36px] min-w-[36px] rounded-lg bg-white/5 hover:bg-white/10 text-[#98A2B3] hover:text-white flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!result && current ? (
          <>
            <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#4F7CFF] transition-all duration-200"
                style={{ width: `${Math.round(((index + 1) / PLACEMENT_QUESTIONS.length) * 100)}%` }}
              />
            </div>

            <div className="space-y-4">
              <p className="text-xs uppercase tracking-wider text-[#98A2B3]">{current.section}</p>
              <p className="text-base sm:text-lg font-medium text-white leading-snug">{current.question}</p>
              <div className="space-y-2.5">
                {current.options.map((opt, optIdx) => {
                  const selected = answers[current.id] === optIdx;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setAnswers((prev) => ({ ...prev, [current.id]: optIdx }))}
                      className={`w-full min-h-[48px] px-4 py-3 rounded-xl border text-left text-sm transition-colors ${
                        selected
                          ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                          : 'border-white/10 bg-[#141720] text-[#C7CEDB] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-white/8">
              <button
                type="button"
                disabled={index === 0}
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                className="min-h-[42px] px-4 rounded-xl text-xs font-medium text-[#98A2B3] hover:text-white disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={!answeredCurrent}
                onClick={handleNext}
                className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] disabled:opacity-45 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
              >
                {index === PLACEMENT_QUESTIONS.length - 1 ? 'See my level' : 'Next'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        ) : result ? (
          <div className="space-y-5">
            <div className="rounded-2xl border border-[#4F7CFF]/35 bg-[#4F7CFF]/10 p-5">
              <div className="flex items-center gap-2 text-emerald-300 text-xs font-medium">
                <CheckCircle2 className="w-4 h-4" />
                Placement complete · {result.score}/{result.totalQuestions} correct ({result.percent}% weighted)
              </div>
              <p className="mt-2 font-display text-2xl font-semibold text-white">
                {LEVEL_META[result.level].shortLabel}
              </p>
              <p className="mt-1 text-sm text-[#C7CEDB]">{LEVEL_META[result.level].tagline}</p>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              {[
                { label: 'Vocabulary', value: result.sectionScores.vocabulary },
                { label: 'Grammar', value: result.sectionScores.grammar },
                { label: 'Reading', value: result.sectionScores.comprehension },
              ].map((s) => (
                <div key={s.label} className="rounded-xl border border-white/8 bg-[#141720] p-3">
                  <p className="text-[11px] text-[#98A2B3]">{s.label}</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">{s.value}%</p>
                </div>
              ))}
            </div>

            <p className="text-xs text-[#98A2B3] leading-relaxed">
              You can apply this recommended level now or switch levels anytime from Daily Sessions or Profile &amp; Settings.
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl text-xs font-medium text-[#98A2B3] hover:text-white"
              >
                Choose manually
              </button>
              <button
                type="button"
                onClick={() => onApplyResult(result)}
                className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
              >
                Use {LEVEL_META[result.level].shortLabel}
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
