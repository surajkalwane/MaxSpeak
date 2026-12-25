import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
}

export function PWAInstallButton({ compact = false, className = '' }: PWAInstallButtonProps) {
  const { canInstallNative, canShowIOSHint, isInstalled, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (canInstallNative) {
      await promptInstall();
      return;
    }
    if (canShowIOSHint) {
      setShowIOSGuide(true);
    }
  };

  if (!canInstallNative && !canShowIOSHint) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={`inline-flex items-center justify-center gap-2 rounded-xl border border-[#4F7CFF]/35 bg-[#4F7CFF]/12 hover:bg-[#4F7CFF]/20 text-[#8AB0FF] hover:text-white text-xs font-medium transition-colors ${
          compact ? 'w-full min-h-[38px] px-3' : 'min-h-[40px] px-4'
        } ${className}`}
      >
        {canShowIOSHint && !canInstallNative ? <Share className="w-3.5 h-3.5 shrink-0" /> : <Download className="w-3.5 h-3.5 shrink-0" />}
        <span>{compact ? 'Install app' : 'Install MaxSpeak'}</span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install MaxSpeak on iOS"
        >
          <div className="w-full max-w-sm rounded-2xl border border-white/12 bg-[#0E1016] p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-semibold text-white">Add MaxSpeak to Home Screen</h3>
                <p className="mt-1 text-xs text-[#98A2B3]">Use MaxSpeak like a native app on iPhone or iPad.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close install guide"
                className="text-[#98A2B3] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ol className="space-y-2.5 text-sm text-[#D6DBE5]">
              <li className="flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full bg-[#4F7CFF]/20 text-[#8AB0FF] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <span>Tap the <strong className="text-white">Share</strong> button in Safari’s toolbar.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full bg-[#4F7CFF]/20 text-[#8AB0FF] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <span>Scroll down and select <strong className="text-white">Add to Home Screen</strong>.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full bg-[#4F7CFF]/20 text-[#8AB0FF] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <span>Tap <strong className="text-white">Add</strong> to launch MaxSpeak full-screen.</span>
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-[42px] rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
