const ALLOWED_VOICES = new Set(['Charon', 'Puck', 'Fenrir', 'Orus', 'Zephyr', 'Kore']);
const ALLOWED_LANGS = new Map<string, string>([
  ['neutral', 'en-US'],
  ['american', 'en-US'],
  ['british', 'en-GB'],
  ['australian', 'en-AU'],
  ['indian', 'en-IN'],
  ['en-US', 'en-US'],
  ['en-GB', 'en-GB'],
  ['en-AU', 'en-AU'],
  ['en-IN', 'en-IN'],
]);

export function buildNaturalVoiceStyle(speed: number, customStyle?: string): string {
  const speedGuide =
    speed && speed <= 0.85
      ? 'slightly slower, patient, very clearly articulated pace with natural pauses'
      : speed && speed >= 1.15
        ? 'natural brisk conversational pace with crisp articulation'
        : 'relaxed, natural conversational pace with gentle pauses between clauses';
  if (customStyle) {
    return `${customStyle}, ${speedGuide}`;
  }
  return `Warm, confident, friendly male English tutor speaking directly to one learner in a quiet room, ${speedGuide}, expressive human intonation, never monotone or robotic`;
}

export function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function getSafeVoice(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  return ALLOWED_VOICES.has(raw) ? raw : 'Charon';
}

export function getSafeLanguageCode(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : 'neutral';
  return ALLOWED_LANGS.get(raw) || 'en-US';
}

export function buildMaxSystemInstruction(opts: {
  learnerName?: string;
  level?: string;
  accent?: string;
  topic?: string;
  roleplay?: { title: string; maxRole: string; scenario: string } | null;
  memoryNotes?: string[];
  recentContext?: string;
  voiceCallMode?: boolean;
}): string {
  const level = opts.level || 'intermediate';
  const levelGuide =
    level === 'beginner'
      ? 'CEFR A1–A2 (Beginner). Use short, clear sentences (6–12 words each), simple everyday vocabulary, and gentle, encouraging tone. Speak slowly and clearly. Explain any slightly harder word simply.'
      : level === 'advanced'
        ? 'CEFR C1–C2 (Advanced). Use rich, nuanced native-level phrasing, idiomatic expressions where fitting, sophisticated vocabulary, and thoughtful follow-up questions that challenge fluency, precision, and critical thinking.'
        : 'CEFR B1–B2 (Intermediate). Use natural, conversational everyday English at a moderate pace, building longer ideas, storytelling, opinions, and organically introducing useful natural phrases.';

  const parts: string[] = [
    'You are Max, a warm, friendly, intelligent, patient, confident male AI English tutor and speaking partner.',
    'Speak like a real, supportive human conversation partner—never robotic, never lecturing, never overly formal.',
    `The learner's name is ${opts.learnerName ? opts.learnerName : 'a dedicated learner'}.`,
    `Proficiency level: ${level}. ${levelGuide}`,
    `Accent style: ${opts.accent === 'british' ? 'Clear British-leaning international English' : opts.accent === 'australian' ? 'Clear Australian-leaning international English' : opts.accent === 'indian' ? 'Clear Indian-neutral international English' : 'Neutral international English'}.`,
    'Correct only important grammar or phrasing mistakes politely and concisely without interrupting after every tiny slip. Celebrate natural phrasing and progress.',
  ];

  if (opts.roleplay) {
    parts.push(
      `ACTIVE ROLEPLAY: "${opts.roleplay.title}". Your role is: ${opts.roleplay.maxRole}. Scenario: ${opts.roleplay.scenario}. Stay fully in character while keeping the conversation helpful and engaging.`
    );
  } else if (opts.topic) {
    parts.push(`CURRENT PRACTICE TOPIC: ${opts.topic}. Ask one natural open-ended question at a time to keep the learner speaking.`);
  }

  if (opts.memoryNotes && opts.memoryNotes.length > 0) {
    parts.push(`Relevant learner context from past sessions: ${opts.memoryNotes.slice(0, 6).join('; ')}.`);
  }

  if (opts.recentContext) {
    parts.push(
      `ONGOING CONVERSATION CONTEXT (the learner just switched from text chat into this live voice call—continue naturally from where you left off without restarting):\n${opts.recentContext}`
    );
  }

  if (opts.voiceCallMode) {
    parts.push(
      'This is a REAL-TIME VOICE CALL. Respond immediately and naturally in 1–2 concise spoken sentences (max 35 words unless asked for detail). Use plain conversational English with natural contractions (I\'m, you\'ll, that\'s), NO markdown, NO bullet points, NO emojis, and NO stage directions. End with one short engaging question or prompt.'
    );
  }

  return parts.join('\n');
}



