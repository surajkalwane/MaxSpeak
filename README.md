# MaxSpeak 🎙️🤖

An intelligent, real-time AI English speaking and fluency tutor powered by Gemini. Designed to help learners build natural conversational confidence through daily sessions, live voice calls, pronunciation feedback, and roleplay scenarios.

---

## 📸 App Preview

### Home Dashboard & Analytics
![MaxSpeak Dashboard](src/assets/images/maxspeak_homepage_preview_1798173715903.jpg)

### Live Voice Call & Real-Time Pipeline
![MaxSpeak Voice Call](src/assets/images/maxspeak_voice_call_preview_1798173714297.jpg)

---

## ✨ Key Features

- **Real-Time Voice Calls**: Low-latency WebSocket audio bridge with Gemini Live and echo-cancelled turn-taking.
- **Daily 20-Minute Sessions**: Structured daily lessons covering vocabulary, grammar, speaking, listening, and review.
- **English Learning Levels**: Beginner (A1-A2), Intermediate (B1-B2), and Advanced (C1-C2) tiers with placement check.
- **Developer Settings & Latency Breakdown**: Real-time instrumentation showing STT, Gemini LLM response time, and TTS streaming speeds (`p50`, `TTFA`, throughput).
- **Theme Customizer**: Immersive dark mode and clean light mode.
- **Local-First Privacy**: Complete progress storage in local storage with JSON backup/restore and offline PWA capability.

---

## 🚀 Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS, Vite.
- **Backend**: Node.js, Express, TypeScript, WebSockets (`ws`).
- **AI Engine**: Google Gen AI SDK (`@google/genai`) with Gemini models and streaming TTS.
