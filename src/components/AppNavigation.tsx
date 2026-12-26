import {
  BarChart3,
  BookOpen,
  CalendarCheck2,
  Home,
  MessageSquare,
  Phone,
  User,
} from 'lucide-react';
import type { TabId, UserProfile } from '../types';
import { LEVEL_META } from '../utils/learning';
import { MaxAvatar } from './MaxAvatar';
import { PWAInstallButton } from './PWAInstallButton';

const navItems: Array<{ id: TabId; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'daily', label: 'Daily Sessions', icon: CalendarCheck2 },
  { id: 'practice', label: 'Practice', icon: BookOpen },
  { id: 'call', label: 'Call', icon: Phone },
  { id: 'progress', label: 'Progress', icon: BarChart3 },
  { id: 'profile', label: 'Profile', icon: User },
];

const mobileNavItems: Array<{ id: TabId; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'daily', label: 'Daily', icon: CalendarCheck2 },
  { id: 'call', label: 'Call', icon: Phone },
  { id: 'practice', label: 'Practice', icon: BookOpen },
  { id: 'profile', label: 'Profile', icon: User },
];

interface DesktopNavigationProps {
  profile: UserProfile;
  activeTab: TabId;
  chatOpen: boolean;
  onSwitchTab: (tab: TabId) => void;
  onOpenChat: () => void;
}

export function DesktopNavigation({
  profile,
  activeTab,
  chatOpen,
  onSwitchTab,
  onOpenChat,
}: DesktopNavigationProps) {
  const isLight = profile.theme === 'light';

  return (
    <aside className={`hidden md:flex md:flex-col md:w-60 md:shrink-0 border-r sticky top-0 h-screen p-4 justify-between ${
      isLight ? 'border-slate-200 bg-white' : 'border-white/8 bg-[#090B10]'
    }`}>
      <div className="space-y-6">
        <div className="px-2 pt-1 flex items-center gap-3">
          <MaxAvatar size="sm" />
          <div>
            <div className="font-display text-base font-semibold tracking-tight text-white leading-none">MaxSpeak</div>
            <p className="text-[11px] text-[#667085] mt-1">AI Tutor · Max</p>
          </div>
        </div>

        <nav aria-label="Main navigation" className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = !chatOpen && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSwitchTab(item.id)}
                className={`w-full min-h-[44px] px-3 rounded-xl text-sm font-medium flex items-center gap-3 transition-colors ${
                  active
                    ? 'bg-[#4F7CFF]/15 text-white border border-[#4F7CFF]/30'
                    : 'text-[#98A2B3] hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-[#4F7CFF]' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={onOpenChat}
            className={`w-full min-h-[44px] px-3 rounded-xl text-sm font-medium flex items-center gap-3 transition-colors ${
              chatOpen
                ? 'bg-[#4F7CFF]/15 text-white border border-[#4F7CFF]/30'
                : 'text-[#98A2B3] hover:text-white hover:bg-white/[0.04] border border-transparent'
            }`}
          >
            <MessageSquare className={`w-4 h-4 ${chatOpen ? 'text-[#4F7CFF]' : ''}`} />
            <span>Chat with Max</span>
          </button>
        </nav>
      </div>

      <div className="space-y-2.5">
        <PWAInstallButton compact />
        <div className="rounded-xl bg-[#0E1016] border border-white/8 p-3.5 text-xs">
          <p className="text-white font-medium truncate">{profile.name || 'Learner'}</p>
          <p className="text-[#667085] mt-0.5">
            {LEVEL_META[profile.level].shortLabel} · {profile.dailyGoalMinutes}m goal
          </p>
        </div>
      </div>
    </aside>
  );
}

interface MobileNavigationProps {
  activeTab: TabId;
  chatOpen: boolean;
  onSwitchTab: (tab: TabId) => void;
}

export function MobileNavigation({ activeTab, chatOpen, onSwitchTab }: MobileNavigationProps) {
  return (
    <nav
      aria-label="Bottom navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#090B10]/95 backdrop-blur-md border-t border-white/10 pb-safe"
    >
      <div className="grid grid-cols-5 h-16 items-center">
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const active = !chatOpen && activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSwitchTab(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                active ? 'text-[#4F7CFF]' : 'text-[#98A2B3]'
              }`}
            >
              <Icon className={`w-5 h-5 ${item.id === 'call' && active ? 'fill-[#4F7CFF]/20' : ''}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
