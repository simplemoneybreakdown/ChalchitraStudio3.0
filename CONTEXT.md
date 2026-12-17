# Chalchitra Studio — Living Context (`CONTEXT.md`)

## 1. Assistant Operating Rules
- **Chat-First & Explicit Gate:** Only edit/write code after explicit `Yes, go for it` or `YGFI`.
- **Modular & Token-Disciplined:** Keep modules small and surgical; update `CONTEXT.md` at major milestones or on `sync context`.
- **Milestone Check-ins:** Pause after each stable milestone (`compile_applet` + `lint_applet` green) so the user can check code into `ChalchitraStudio3.0` on GitHub and switch Google accounts seamlessly if needed.
- **Reliability First:** One unit at a time for batch jobs, immediate disk save per unit, Stop + Resume from exact breakpoint, non-destructive asset versioning.

## 2. Product Goal & Core Workflow
Turn a topic into a finished, narrated MP4 video grounded in YouTube viral research inside a single 10-step workspace:
1. **Setup:** Aspect ratio (`16:9` / `9:16`), length (`30s`–`15m`), topic, narrator voice (`Kore`, `Fenrir`, `Puck`, `Charon`, `Zephyr`) + delivery style + demo sample button.
2. **Visual Style:** Curated example gallery + custom plain-language builder → active style guide + saved styles.
3. **Research:** YouTube search (all-time viral first, then recent viral, ~10 videos default), transcript extraction + manual fallback, `gemini-4-hydrogen` research brief.
4. **Script & Storyboard:** Chapter-grouped scenes (`1..N`, ≤5s each, ~12–15 words narration, unique visual per scene, character tags), 5s pacing meter.
5. **Character Sheet:** Extracted characters/props/settings, editable descriptions, style-matched references, canonical approval.
6. **Scene Images:** `1–4` options per scene (default 2) via Flow (`0` credits for stills) with character references attached, side-by-side picker + revert.
7. **Video Prompts:** Motion/camera prompt per scene derived from narration & chosen image.
8. **Pilot Test:** Single-scene 5s Flow video + `gemini-3.8-flash-lite-tts` narration + sync preview; voice switcher + demo play; approval gate into Step 09.
9. **Full Video Generation:** Sequential 5s clips via cheapest Flow model (`Omni 1.2 Flash` `360p` / lowest quote) using `first_frame` + multi-account failover chain.
10. **Voice, Stitch & Export + Publishing Details:** Per-scene TTS, `ffmpeg` trim/slow sync (no looping), free re-stitch, MP4 + script download, and skippable Publishing Details (titles, description, aspect-matched `16:9` or `9:16` thumbnail).

## 3. Locked Decisions Log
- **Flow Integration:** Local `flow-mcp` HTTP bridge (`127.0.0.1:<port>`) as primary Flow engine (supports `first_frame`, `reference_images`, 0-credit stills, `5s` `Omni 1.2 Flash`, live credit quotes), plus optional server-key Gemini API (`gemini-3.1-flash-lite-image` / `gemini-nano-banana-3` / `gemini-omni-1.2-flash`) rows in Failover Chain.
- **Cheapest Video Model:** Always auto-select cheapest `5s` starting-image Flow model (`Omni 1.2 Flash` `360p` or lowest live Flow quote); model not user-selectable in v1.
- **Voiceover:** `gemini-3.8-flash-lite-tts` (`v1beta`) across configured server API keys with `Kore`, `Fenrir`, `Puck`, `Charon`, `Zephyr` + delivery style instructions; demo play button on every voice dropdown.
- **YouTube & Text Generation Models:** Text/JSON/search pages (Steps 02, 03, 04, 07, and Step 10 Publishing) default to `gemini-3.5-flash-lite` with an inline selector (`TextModelSelect`) for `gemini-4-hydrogen`, plus automatic `429`/`503`/timeout fallback to `gemini-3.5-flash-lite`.
- **Universal Stop & Server Abort:** Every foreground request (`src/lib/requestManager.ts`) and background batch loop (`server/runner.ts`) supports instant **Stop** via top bar, inline button, or `LiveFailoverBanner`, propagating `AbortSignal` (`server/abortContext.ts`) into Express routes, Gemini SDK/fetch, YouTube fetches, `flow-mcp` polling, and failover retries without marking user-aborted accounts on cooldown.
- **Character Sheet Optional Skip:** Step 05 supports `charactersSkipped` (one-click skip for explainer/tutorial videos without fixed characters), suppressing character references in Step 06 and Step 10.
- **Sync Rule:** Trim longer clips to narration length; slow shorter clips (`setpts`) with no slowdown limit; no looping.
- **Thumbnail Aspect Ratio:** Always matches project aspect ratio (`16:9` → `16:9`, `9:16` → `9:16`).
- **Storage:** Express filesystem JSON store + local media folders (`data/`) + `ffmpeg`/`ffprobe`.

## 4. Parking Lot (Out of Scope for v1)
- Burned-in captions/subtitles & `.srt` export
- Background music & sound effects
- Looping video clips to fill narration duration
- Headless automated Google login/2FA inside app (use `flow-mcp`'s `npm run login` locally)
- Parallel multi-clip batch video rendering (strict sequential queue for resume & failover reliability)

## 5. File Map & Major Milestones
- **Milestone 1 (Complete):** Core config, types, Express backend (`storage`, `failover`, `flowBridge`, `gemini`, `youtube`, `media`, `runner`), workspace shell, SpendDrawer, VoiceControl, SettingsPanel.
- **Milestone 2 (Complete):**
  - Dependency Guard: `src/lib/dependencies.ts`, `src/components/ImpactDialog.tsx`
  - Steps 01–05: `Step01Setup.tsx`, `Step02Style.tsx` (with 5 generated `/src/assets/images/style_*` gallery images), `Step03Research.tsx`, `Step04Script.tsx`, `Step05Characters.tsx`
- **Milestone 3 (Complete):**
  - Steps 06–10: `Step06Images.tsx`, `Step07VideoPrompts.tsx`, `Step08Pilot.tsx`, `Step09FullVideo.tsx`, `Step10StitchPublish.tsx`
  - End-to-end 10-step topic-to-MP4 pipeline wired with `flow-mcp` bridge + `gemini-3.8-flash-lite-tts` + FFmpeg sync & stitch + aspect-matched publishing kit.
- **Milestone 4 (Complete — Stable & Ready for New Chat / GitHub Check-in):**
  - **Navigation & Settings:** Always-visible left-hand 10-step rail (`src/App.tsx`); broadened AI Studio Secrets auto-detection for `AQ.` / `AIza` tokens & custom secret names (`server/storage.ts`); automatic Settings refresh + `Refresh Keys` + `Clear All Cooldowns` + real Gemini API `Test` check (`SettingsPanel.tsx`, `server/gemini.ts`).
  - **Live Failover & Cheaper Fast Model:** `LiveFailoverBanner.tsx` + `/api/failover/live` polling across Steps 03–08; `gemini-3.5-flash-lite` default for Step 03 transcript analysis with auto-fallback & 22s text timeout (`server/failover.ts`, `server/gemini.ts`, `server/youtube.ts`).
  - **Step 05 Skip & Step 06 Progress:** Optional `charactersSkipped` flow (`Step05Characters.tsx`, `server/runner.ts`, `server.ts`); inline batch progress bar + active scene highlight (`Step06Images.tsx`, `server/flowBridge.ts`).
  - **Local Install Fix:** Updated `esbuild` to `^0.28.0` in `package.json` for clean `npm install` alongside `vite@8.x` and `tsx`.
- **Milestone 5 (Complete — `flow-mcp` HTTP Bridge Alignment):**
  - Aligned `server/flowBridge.ts` with `GTAI-1/flow-mcp`'s real HTTP RPC routes (`/api/status`, `/api/new_project`, `/api/generate`, `/api/wait`), Zod `scenes[]` payload (`variants`, `Omni 1.2 Flash`, `360p`, `5s`), `flow.credits_remaining` / `flow.signedIn` / `flow.inProject` status parsing, and cooldown reset on passing **Test** in `server.ts`.
- **Milestone 6 (Complete — Universal Stop, Model Selectors, Partial Pilot Runs & Flow Tile Resilience):**
  - **Partial / Pilot Run Support:** Step 06 allows pausing or continuing with only the generated scenes (`Continue with N Scenes`), and Steps 07–10 + `server/runner.ts` + `server.ts` cleanly scope to scenes with generated images/clips.
  - **Universal Stop Everywhere:** Added `src/lib/requestManager.ts` + `server/abortContext.ts` + per-batch `AbortController` in `server/runner.ts`; clicking **Stop** on any screen (`App.tsx`, `LiveFailoverBanner`, `VoiceControl`, `SettingsPanel`, Steps 02–10) immediately aborts browser fetch and cancels backend Gemini/YouTube/`flow-mcp`/failover work cleanly.
  - **Text Model Selectors:** Added `TextModelSelect.tsx` (`gemini-3.5-flash-lite` default vs `gemini-4-hydrogen`) across Steps 02, 03, 04, 07, and Step 10 Publishing, wired through `src/lib/api.ts` and `server.ts` with dynamic spend tracking.
  - **Step 06 Flow Tile Menu Resilience:** Increased image `retries` to `2` and added automatic single retry on transient `"tile menu did not open"` errors in `server/flowBridge.ts` before marking a 60s cooldown.
