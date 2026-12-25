# MaxSpeak — AI English Speaking Tutor

[**Open the live app**](https://maxspeak.ai.studio) · [Source code](https://github.com/surajkalwane/MaxSpeak)

MaxSpeak is an AI-assisted English speaking and fluency practice application built around structured daily sessions, conversational practice, roleplay, and voice interaction. The application uses a React client and a Node.js/Express backend with WebSocket support and Google's Gen AI SDK.

## Features

- Guided daily English practice sessions.
- Beginner, intermediate, and advanced learning levels with placement flow.
- Conversational practice and roleplay scenarios.
- Voice-call interface backed by a server-side WebSocket bridge.
- Learning progress, analytics, and latency instrumentation screens.
- PWA support and browser-local progress storage.

> Voice quality, latency, and provider availability depend on the configured Gemini API access and runtime environment. Performance figures should be measured in the target deployment rather than assumed from the architecture.

## Tech stack

- Frontend: React 19, TypeScript, Vite, Tailwind CSS
- Backend: Node.js, Express, WebSocket (`ws`)
- AI integration: Google Gen AI SDK (`@google/genai`)
- Build tooling: esbuild and TypeScript

## Requirements

- Node.js 22 or another version compatible with the installed Vite toolchain.
- npm.
- A Gemini API key for AI-backed features.

## Run locally

```bash
git clone https://github.com/surajkalwane/MaxSpeak.git
cd MaxSpeak
npm install
```

Create a `.env` file in the project root using `.env.example` as a reference:

```env
GEMINI_API_KEY=your_gemini_api_key
APP_URL=http://localhost:3000
```

Keep the API key private. Do not commit `.env` or expose the key in client-side code.

Start the development server:

```bash
npm run dev
```

Build and run the production server:

```bash
npm run build
npm start
```

## Quality checks

```bash
npm run typecheck
npm test
```

## Deployment notes

The published portfolio demo is available at [maxspeak.ai.studio](https://maxspeak.ai.studio). The repository includes a separate Node.js/Express/WebSocket backend. A hosting environment for a self-managed deployment must support the server process and WebSocket connections, and must provide `GEMINI_API_KEY` as a server-side secret. The AI Studio demo URL alone does not document the deployment topology of this repository.

## Data and privacy notes

The README and source describe browser-local progress storage. Do not assume cross-device account synchronization unless a separate backend persistence implementation is added and verified.
