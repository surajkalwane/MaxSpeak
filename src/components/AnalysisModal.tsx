import { X, Volume2, ArrowRight, CheckCircle2, AlertCircle, BookOpen } from 'lucide-react';
import type { AnalysisReport, VoiceSettings } from '../types';
import { formatDuration } from '../utils/analytics';
import { maxVoiceEngine } from '../services/voiceEngine';

interface AnalysisModalProps {
  report: AnalysisReport;
  voiceSettings: VoiceSettings;
  onClose: () => void;
  onStartNextExercise?: (category: string) => void;
}

function ScoreMetric({ label, score, note }: { label: string; score: number | null; note?: string }) {
  const display = score === null ? '—' : `${score}`;
  const widthPct = score === null ? 0 : Math.max(4, Math.min(100, score));
  const color =
    score === null ? 'bg-white/10' : score >= 82 ? 'bg-emerald-500' : score >= 65 ? 'bg-[#4F7CFF]' : 'bg-amber-500';

  return (
    <div className="rounded-xl bg-[#141720] border border-white/8 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-[#98A2B3]">{label}</span>
        <span className="font-mono text-xl font-semibold text-white tabular-nums">{display}</span>
      </div>
      <div className="mt-2.5 h-1.5 rounded-full bg-white/8 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${widthPct}%` }} />
      </div>
      {note && <p className="mt-2 text-[11px] text-[#667085] leading-snug">{note}</p>}
    </div>
  );
}

export function AnalysisModal({ report, voiceSettings, onClose, onStartNextExercise }: AnalysisModalProps) {
  const speakWord = (word: string) => {
    void maxVoiceEngine.speak(word, {
      voice: voiceSettings.voiceId,
      accent: voiceSettings.accent,
      speakingSpeed: 0.9,
      qualityMode: voiceSettings.qualityMode,
      style: 'Pronounce this English word very clearly for a learner.',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Speaking Analysis Report"
    >
      <div className="w-full max-w-3xl max-h-[92vh] rounded-t-3xl sm:rounded-3xl bg-[#0E1016] border border-white/12 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-white/8 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#4F7CFF]">Speaking Analysis Report</p>
            <h2 className="mt-1 font-display text-xl sm:text-2xl font-semibold text-white">{report.title}</h2>
            <p className="mt-1 text-xs text-[#98A2B3] tabular-nums">
              {formatDuration(report.durationSeconds)} duration
              <span className="mx-1.5" aria-hidden="true">·</span>
              {report.wordsSpoken} words spoken
              <span className="mx-1.5" aria-hidden="true">·</span>
              {report.paceWpm} WPM pace
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close analysis report"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-white/6 hover:bg-white/12 text-[#98A2B3] hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6">
          <p className="text-sm text-[#D6DBE5] leading-relaxed">{report.summary}</p>

          {/* Scores */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <ScoreMetric label="Overall" score={report.overallScore} />
            <ScoreMetric label="Fluency" score={report.fluencyScore} note={`${report.fillerCount} filler words detected`} />
            <ScoreMetric label="Grammar" score={report.grammarScore} note={`${report.grammarIssues.length} items noted`} />
            <ScoreMetric label="Vocabulary" score={report.vocabularyScore} note={`${report.vocabularySuggestions.length} upgrades`} />
          </div>

          {/* Honest Pronunciation Section */}
          <section className="rounded-2xl border border-white/8 bg-[#141720] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">Pronunciation clarity</h3>
              <span className="text-xs font-mono text-[#98A2B3]">
                {report.pronunciationScore === null ? 'Acoustic score unavailable' : `${report.pronunciationScore}/100`}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[#98A2B3] leading-relaxed">{report.pronunciationNote}</p>
            {report.pronunciationFocusWords.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {report.pronunciationFocusWords.map((word) => (
                  <button
                    key={word}
                    type="button"
                    onClick={() => speakWord(word)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1B1F2B] hover:bg-[#252A3B] border border-white/10 text-xs text-white inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#4F7CFF]" />
                    {word}
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Fluency details */}
          {(report.fillerWords.length > 0 || report.repeatedWords.length > 0) && (
            <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-white/8 bg-[#141720] p-4">
                <h3 className="text-xs font-semibold text-white">Filler words noticed</h3>
                <p className="mt-2 text-xs text-[#98A2B3]">
                  {report.fillerWords.length > 0 ? report.fillerWords.join(', ') : 'None detected in this session.'}
                </p>
              </div>
              <div className="rounded-2xl border border-white/8 bg-[#141720] p-4">
                <h3 className="text-xs font-semibold text-white">Repeated words</h3>
                <p className="mt-2 text-xs text-[#98A2B3]">
                  {report.repeatedWords.length > 0 ? report.repeatedWords.join(', ') : 'Good word variety throughout.'}
                </p>
              </div>
            </section>
          )}

          {/* Grammar issues */}
          {report.grammarIssues.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold text-white mb-3">Grammar corrections</h3>
              <div className="space-y-2.5">
                {report.grammarIssues.map((issue, idx) => (
                  <div key={idx} className="rounded-xl bg-[#141720] border border-white/8 p-4 space-y-1.5">
                    <p className="text-xs text-rose-300 line-through">{issue.original}</p>
                    <p className="text-sm font-medium text-emerald-300">{issue.corrected}</p>
                    <p className="text-xs text-[#98A2B3]">{issue.explanation}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Vocabulary suggestions */}
          {report.vocabularySuggestions.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#4F7CFF]" />
                Stronger word choices
              </h3>
              <div className="space-y-2.5">
                {report.vocabularySuggestions.map((s, idx) => (
                  <div key={idx} className="rounded-xl bg-[#141720] border border-white/8 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm text-white">
                        <span className="text-[#98A2B3]">{s.used}</span>
                        <span className="mx-2 text-[#667085]" aria-hidden="true">→</span>
                        <span className="font-medium text-[#80A1FF]">{s.better}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-[#98A2B3]">{s.reason}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Strengths & Areas to Improve */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <section className="rounded-2xl border border-white/8 bg-[#141720] p-4">
              <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Strengths
              </h3>
              <ul className="mt-2.5 space-y-1.5 text-xs text-[#C7CEDB]">
                {report.strengths.map((item, i) => (
                  <li key={i}>• {item}</li>
                ))}
              </ul>
            </section>
            <section className="rounded-2xl border border-white/8 bg-[#141720] p-4">
              <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-amber-400" />
                Areas to improve
              </h3>
              <ul className="mt-2.5 space-y-1.5 text-xs text-[#C7CEDB]">
                {report.areasToImprove.map((item, i) => (
                  <li key={i}>• {item}</li>
                ))}
              </ul>
            </section>
          </div>

          {/* Recommendations & Next Exercise */}
          <section className="rounded-2xl border border-[#4F7CFF]/25 bg-[#4F7CFF]/10 p-5">
            <p className="text-xs font-medium text-[#80A1FF]">Recommended next exercise</p>
            <h3 className="mt-1 font-display text-lg font-semibold text-white">{report.nextExercise.title}</h3>
            <p className="mt-1 text-xs text-[#C7CEDB]">{report.nextExercise.reason}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {onStartNextExercise && (
                <button
                  type="button"
                  onClick={() => onStartNextExercise(report.nextExercise.category)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  Practice next
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors"
              >
                Done
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
