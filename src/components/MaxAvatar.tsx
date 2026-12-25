import { useState } from 'react';
import { ASSETS } from '../data/catalog';

interface MaxAvatarProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  speaking?: boolean;
  listening?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<MaxAvatarProps['size']>, string> = {
  sm: 'w-9 h-9',
  md: 'w-12 h-12',
  lg: 'w-20 h-20',
  xl: 'w-40 h-40 sm:w-48 sm:h-48',
};

export function MaxAvatar({ size = 'md', speaking = false, listening = false, className = '' }: MaxAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`relative inline-flex items-center justify-center shrink-0 ${SIZE_CLASSES[size]} ${className}`}>
      {speaking && (
        <>
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-[#4F7CFF]/60 animate-max-ring pointer-events-none"
          />
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-[#4F7CFF]/40 animate-max-ring-delayed pointer-events-none"
          />
        </>
      )}
      {!speaking && listening && (
        <span
          aria-hidden="true"
          className="absolute inset-[-4px] rounded-full border border-emerald-400/50 animate-max-ring pointer-events-none"
        />
      )}
      <div
        className={`relative w-full h-full rounded-full overflow-hidden border transition-colors duration-200 ${
          speaking
            ? 'border-[#4F7CFF]'
            : listening
              ? 'border-emerald-400/80'
              : 'border-white/15'
        } bg-gradient-to-br from-[#1B2234] to-[#0E1016]`}
      >
        {!imgFailed ? (
          <img
            src={ASSETS.maxAvatar}
            alt="Max, your AI English tutor"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-[50%_16%] scale-[1.32]"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center font-display font-semibold text-white/90 text-lg">
            M
          </div>
        )}
      </div>
    </div>
  );
}
