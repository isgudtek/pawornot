# Furry Frens — Devpost Submission

## Inspiration

Pets are Reddit’s native language — r/aww, r/cats and r/dogs are among the most active communities on the platform, yet a pet photo’s life cycle is still just “upvote and move on.” We wanted the energy of a Tinder-style Hot-or-Not and the stakes of a live contest, living **inside the post itself**.

Furry Frens is our exploration of how far a Devvit web app can go: a full swipe game, real-time leaderboard, AI moderation, contests, and mod tooling — all rendered in a custom post, powered by Reddit’s own APIs. It’s social by design (you’re swiping _your community’s_ pets), it’s fun by design (boop is a valid vote), and it’s built to show off what the Devvit platform can actually do.

## What it does

- **Swipe deck** — Tinder-style ✕ NOPE / ★ BOOP / ♥ HOT with drag physics, tilt, stamps, and keyboard arrows; works inline in the feed and in a fullscreen expanded hub.
- **Enter your pet** — Reddit’s native image picker, or “Take a photo / upload” with in-browser resizing (canvas → 2048px JPEG) so phone photos larger than Reddit’s 20MB picker limit still get in.
- **AI moderation** — every entry is checked by Gemini’s free-tier vision model (`isPet` / `nsfw` verdict): non-pets and NSFW are auto-quarantined into an admin queue, with retries, a fallback model, and fail-closed behavior so a broken API never publishes unchecked content.
- **Live contests** — create from the mod menu or in-game form (title, theme, duration from 1H to 7D or “until admin closes it”, pin toggle). Countdown + scheduler auto-close, podium, and a winner announcement comment.
- **Entry discussion comments** — every approved pet posts a comment under its contest post (photo as a link — Reddit's comment API rejects embedded images); comments are removed if the entry is removed or quarantined. Entries never clutter the main feed.
- **Taste profile** — swipe history, hot-rate, top species, and a “vibe label” that updates as you vote.
- **Per-subreddit settings** — max entries per user, submission cooldown, who can launch contests, contest post flair template, auto-pin, and community-flag threshold before auto-quarantine — all native in Mod Tools → Installed Apps.
- **Mod-only tooling** — admin quarantine tab, community flagging (3 flags → auto-hold), admin-gated contest creation, and a one-click “Populate with mock data” menu action with 20 funny pre-loaded animals.
- **Install flow** — welcome post branded with the subreddit name (“The official pet arena of r/…”) plus a Modmail with links; a create-contest form right in the mod menu.

## How we built it

- **Client:** vanilla TypeScript + esbuild, no framework — custom neo-brutalist CSS (Gumroad-inspired), pointer/touch event pipeline for the swipe deck, three WebView entrypoints (inline splash, expanded game hub, welcome).
- **Server:** `@devvit/web/server` with Redis for contests, pet entries, vote counts, taste prefs, history, and moderation state; contests keyed by post ID.
- **Reddit integration:** custom posts (`submitCustomPost`), post comments, Modmail, media upload (data-URI → `i.redd.it`), post flairs, sticky/pinning, menu actions, native forms, and the scheduler plugin for contest auto-close.
- **AI:** Google Gemini free tier via `generativelanguage.googleapis.com` (allow-listed), structured-output JSON schema, retry/backoff, fallback model (`gemini-2.5-flash` → `gemini-3.5-flash-lite`), and fail-closed quarantine on outages.
- **Settings:** `devvit.json` `settings.subreddit` groups surfaced natively in Mod Tools, read server-side at request time.
- **Dev loop:** `devvit playtest` with live reload, `upload`/`install` to two test subreddits, and a `wipe-sub.sh` reset script for clean demos.

## Challenges we ran into

- **Devvit’s AI allowlist** — OpenRouter was rejected outright (“HTTP request to domain not allowed”); the platform only permits OpenAI and Google. We migrated the whole moderation pipeline to Gemini in one pass.
- **Free-tier flakiness** — Gemini 503s under load. Built exponential retry, a fallback model, and **fail-closed** semantics: an unavailable AI quarantines instead of publishing.
- **Reddit’s 20MB picker limit** — phone photos were rejected before reaching us. Solved with client-side canvas resizing + `media.upload` accepting a data URI (undocumented but verified by spike).
- **Sandboxed WebView** — `getUserMedia` camera is blocked (`NotAllowedError`); file dialogs are flaky on Android. We degrade gracefully with clear messaging and keep the native picker as fallback.
- **Reddit’s native “swipe between posts” gesture** eats horizontal drags in inline posts and cannot be disabled — verified via an on-screen event debugger; we made drag work in fullscreen, tap-to-expand inline, and kept the buttons functional.
- **Settings API quirks** — `select` values come back as arrays (a `.trim()` crash took every post down once); the OAuth token silently expired mid-session (401s) and needed a CLI refresh; app version processing can stall; multiple CLI instances fought over a port.
- **Diagnosis discipline** — blind fixes didn’t land the mobile swipe; an on-screen `[swipe]` event overlay pinpointed `pointercancel` at ~10px and pointed straight at the Reddit gesture.

## Accomplishments that we're proud of

- A **complete game inside a Reddit post** — swipe physics, live leaderboard, contests, podium, winner announcements — not a link-out, not a bot.
- A **real AI moderation pipeline** on a $0 budget: structured verdicts, retries, fallback model, fail-closed quarantine, admin queue.
- **Native per-subreddit configuration** — mods configure the whole app in Mod Tools without us shipping an update.
- **Comments as discussion threads** — every approved entry becomes a comment under its contest post, with full lifecycle sync (approve → post, remove → delete).
- **Full mobile treatment** despite a hostile platform: gesture theft, blocked cameras, flaky file dialogs — diagnosed with our own tooling and worked around.
- **Zero-cost, zero-maintenance ops**: Gemini free tier, no billing, `i.redd.it` CDN, a repeatable wipe/reinstall script so demos are always clean.

## What we learned

- **Read the platform’s boundaries first** — AI domain allowlist, WebView sandbox, gesture ownership, settings value shapes. Fighting them costs days; designing around them costs hours.
- **Fail closed on trust decisions.** When moderation is unavailable, holding content beats publishing it — and telling the user _why_ beats silence.
- **Instrument before you optimize.** The mobile swipe bug survived three “fixes”; one on-screen event log identified it in a single session.
- **Tokens are a runtime dependency** — expired credentials fail in confusing ways; refresh early, and never assume `whoami` implies the upload endpoint works.
- **Write the ops down.** Our wipe/reinstall procedure existed only in muscle memory until a rebuild broke it; now it’s `scripts/wipe-sub.sh` plus a README section.
- **Test on real devices, not just desktop** — the inline-vs-expanded split was invisible until it was reproduced on a phone.

## What's next for Furry Frens

- **Submit for review** and publish beyond the test subreddits (flair templates + settings are already submission-ready).
- **Dynamic animal pool** — expand the 20-animal mock set and randomize a selection per contest (or move to a keyless image API with allow-listed domains for truly fresh entries).
- **Deeper Reddit integration** — richer flair handling, collection/event posts for contest launches, and cross-post sharing of podium results.
- **Community features** — vote reactions on entries, contest themes/brackets, and letting mods schedule recurring daily/weekly contests.
- **Observability** — per-contest analytics (swipe velocity, entry conversion, quarantine rate) in the admin tab.
- **Platform follow-ups** — revisit camera capture and inline swipe if Reddit relaxes WebView permissions; revisit the inline drag if the swipe-between-posts gesture ever becomes configurable.
