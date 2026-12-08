# FurryFrens (PAW OR NOT)

A Reddit **Hot or Not But for Pets** app built on `@devvit/web`. Swipe pets in the feed, enter your own pet with Reddit's native image picker, run timed pet contests, and let mods review AI-flagged entries in an admin quarantine queue.

## Features

- **Inline feed mode (`splash.html`)**: swipe inside the Reddit post with buttons, pointer drag, keyboard arrows (`←` `↑` `→`), live countdown, and `+ ENTER PET`.
- **Expanded hub (`game.html`)**: species filters, pet submission, live podium, taste profile/swipe history, and the admin quarantine tab.
- **AI pet moderation**: free-tier Gemini vision checks every upload. Non-pets and NSFW are held in Admin Quarantine.
- **Entry discussion comments**: every approved entry posts a comment under its contest post — name, species, submitter, and the photo as a link (Reddit's comment API rejects embedded images). Comments are removed if the entry is removed or quarantined. Entries never appear in the main feed.
- **Contests**: 1H, 24H, 48H, 72H, 7 Days, or **Until admin closes it**. Optional post flair and auto-pin.
- **Per-subreddit settings**: mods configure posting limits, contest creation, flair, pinning, and flag thresholds in Mod Tools.
- **Install welcome**: creates a single game-style custom welcome post (not pinned) and sends a Modmail with the link. No contest is created automatically.
- **Large photo uploads**: “Take a photo or upload” resizes phone photos to 2048px/JPEG in the browser before uploading, bypassing Reddit’s 20MB picker cap. Reddit’s native picker stays as a fallback.
- **Mobile swipe support**: window-level pointer tracking, `touch-action: none`, and a lower touch threshold.
- **Empty-contest placeholder**: a non-votable placeholder card keeps the deck from looking broken before the first entry.

## Requirements

- Node.js **>= 24** (see `.nvmrc`; `nvm use`).
- A Reddit account with Devvit access.
- A test subreddit you moderate with fewer than 200 subscribers.
- A free Google AI Studio Gemini API key.

## Install

```bash
npm install
nvm use
```

## Configuration

### App-wide settings

These are global (owner-level), not per subreddit:

| Setting               | Default                 | Purpose                                                   |
| --------------------- | ----------------------- | --------------------------------------------------------- |
| `geminiApiKey`        | (empty, secret)         | Google Gemini API key used server-side for pet detection. |
| `geminiModel`         | `gemini-2.5-flash`      | Primary free-tier Gemini vision model.                    |
| `geminiFallbackModel` | `gemini-3.5-flash-lite` | Fallback used when the primary is overloaded.             |

Set them with the CLI:

```bash
# interactive: the CLI prompts for the value
./node_modules/.bin/devvit settings set geminiApiKey
./node_modules/.bin/devvit settings set geminiModel
./node_modules/.bin/devvit settings set geminiFallbackModel

# or non-interactive
printf '%s' "$GEMINI_API_KEY" | ./node_modules/.bin/devvit settings set geminiApiKey
```

The Gemini API is used on the **free tier**. `gemini-2.5-flash` is still served for grandfathered keys; `gemini-3.5-flash-lite` is the current free fallback. Older models such as `gemini-2.5-flash-lite` and `gemini-2.0-flash` are retired for new users. If you change models, verify them with a small request first.

### Per-subreddit settings

After the app is installed, go to **Mod Tools -> Installed Apps -> FurryFrens -> Settings**. You must be a moderator of the subreddit.

| Group             | Setting                                | Default         | Notes                                     |
| ----------------- | -------------------------------------- | --------------- | ----------------------------------------- |
| Posting & Entries | Max pets per user per contest          | `5`             | 1-50.                                     |
| Posting & Entries | Minutes between submissions            | `0`             | 0 disables the cooldown.                  |
| Contests & Posts  | Who can launch contests                | Moderators only | Or allow everyone.                        |
| Contests & Posts  | Contest post flair template ID         | (blank)         | Paste an existing post flair template ID. |
| Contests & Posts  | Auto-pin contest posts                 | Off             | Pin every new contest post.               |
| Moderation        | Community flags before auto-quarantine | `3`             | 1-50.                                     |

## Creating contests

There are two entry points:

1. **In-game**: open the Podium tab and use **Launch a New Contest Post**. This is the full form, including the duration selector and a **Pin this contest post** checkbox.
2. **Reddit mod menu**: on the subreddit or on any post, open the mod menu (three-dot menu) and choose **[FurryFrens] Create a new contest**. This opens a native form for title, theme, duration, and a pin toggle.

On install or upgrade (once per subreddit), the app creates a single **game-style custom welcome post** (`welcome.html`, not pinned) and sends a Modmail linking it. **No contest is created automatically.** The welcome post respects the **Who can launch contests** setting. Create the first contest from the mod menu form or the in-game Podium form. A Redis guard prevents duplicate welcome posts on future upgrades. If the subreddit blocks app posts or the trigger is skipped (for example in a playtest install), use the mod menu form or the in-game Podium form to create the first contest.

Duration options:

- `1H Blitz`
- `24 Hours`
- `48 Hours`
- `72 Hours`
- `7 Days`
- `Until admin closes it`

`Until admin closes it` skips the auto-close scheduler. The timer shows `UNTIL MOD CLOSES`; a mod ends the contest with **Close Contest Early** on the Podium tab.

## Uploading pet photos

The `MY PET` tab has two paths:

1. **Take a photo or upload** (primary): opens a chooser — **Take a photo** (in-app camera via `getUserMedia`) or **Browse files** — then resizes the image in the browser to a 2048px JPEG and uploads it through Reddit's media plugin. Source photos can be larger than 20MB and only a few hundred KB is transferred. Devvit's canvas sandbox blocks direct camera access on many devices (`getUserMedia` returns `NotAllowedError`). If **Take a photo** fails, take the photo with your phone's camera app, then choose **Browse files**. The Reddit picker remains as a fallback.
2. **Choose photo (Reddit picker)** (fallback): Reddit's native image picker, capped at 20MB. Use this for HEIC files if the browser cannot decode them.

Both paths run the same AI pet/NSFW moderation and save the entry the same way.

## AI moderation behavior

Every upload is checked with Gemini:

- The model returns `{isPet, confidence, nsfw, reason}`.
- Any `isPet: false` or `nsfw: true` verdict goes to **Admin Quarantine**.
- Transient failures (`408`, `429`, `5xx`, timeouts) are retried three times with backoff, then tried against the fallback model. If the AI is still unavailable, the upload is **held** in quarantine.
- Expired, invalid, or missing API keys (`401`/`403`) allow the upload through, so a dead key does not block the whole subreddit. This is intentional for a zero-maintenance setup. To change it, edit `classifyHttpStatus`/`shouldHoldForFailure` in `src/server/moderation-policy.ts` and the key handling in `src/server/moderation.ts`.

Mods can approve or remove held entries from the **Admin** tab in the game, or from the live community entries list. Community flags also auto-quarantine at the configured threshold.

## Commands

```bash
npm run test:types   # TypeScript project build
npm run test:unit    # Node test runner
npm run build        # client + server bundles
npm test             # types + Biome + units + build
npm run playtest     # Devvit playtest session
npm run publish      # clean + build + Devvit public review upload
```

`npm test` also runs Biome. If Biome reports repo-wide formatting warnings, run `test:types`, `test:unit`, and `build` individually, or run `npm run format` (this rewrites files).

### Deploy to the dev subreddit

Stop any running playtest first so two CLI processes do not fight over app versions.

```bash
npm run test:types
npm run test:unit
npm run build

./node_modules/.bin/devvit upload --bump patch
./node_modules/.bin/devvit install furryfrens_dev furryfrens@latest
./node_modules/.bin/devvit playtest furryfrens_dev
```

- `devvit upload` creates an App Directory version (owner-only) and runs `scripts.build` from `devvit.json`.
- `devvit install ...@latest` installs the latest uploaded version on the dev subreddit. This is the version normal posts use.
- `devvit playtest` starts a live-reload playtest version. Open the playtest URL with `?playtest=furryfrens`.

## Project layout

```text
src/
  client/          WebView client (splash, game, swipe handling)
  server/          Devvit server, Redis data, Gemini moderation
  shared/          Shared types, rules, contest durations
public/
  game.js          Built client bundle
  pawornot.css     App styles
  pets/
    placeholder.jpg  Non-votable empty-contest placeholder
scripts/
  stamp.mjs        Build timestamp for the bottom-right badge
devvit.json        App config, settings, menu, scheduler, permissions
```

## Fetch domains

The app requests these domains:

- `generativelanguage.googleapis.com` - free-tier Gemini vision check for pet/NSFW moderation.
- `i.redd.it` / `preview.redd.it` - Reddit image CDN; submitted photos are downloaded for the AI check.

OpenAI is not used. There is no paid AI provider or billing account required.

## Troubleshooting

- **`AppVersion already exists`**: stop other playtest/upload processes and run the commands one at a time.
- **`Oops` / 500 on a post**: refresh or close/reopen the post. If it is an old test contest from a broken build, create a new contest. Check `./node_modules/.bin/devvit logs furryfrens_dev --since 10m --show-timestamps`.
- **Node deprecation warning**: use Node 24 (`nvm use`) to match `.nvmrc` and `package.json`.
- **AI entries are held**: check `geminiApiKey`, `geminiModel`, and `geminiFallbackModel`. Free-tier quotas can return `429`/`503`; the app retries, then holds.
- **Settings do not appear**: the app must be installed/upgraded on the subreddit; the settings are under Mod Tools -> Installed Apps.
- **Placeholder image**: replace `public/pets/placeholder.jpg` and rebuild. It shows whenever a contest has zero approved pets and is not votable.

## License

BSD-3-Clause. See `package.json`.

## Wipe & reinstall a test subreddit

Reset a dev subreddit to a clean state (used during development):

1. **Uninstall the apps** (run from this repo):

   ```bash
   ./node_modules/.bin/devvit uninstall <sub> furryfrens
   ./node_modules/.bin/devvit uninstall <sub> tabletop-gp
   ```

   Reddit's **Devvit Admin Helper App** (slug `devvit-dev-bot`) is auto-managed by Reddit — the CLI cannot uninstall it. It posts nothing; leave it installed.

2. **Remove every visible post** (all authors, all apps):

   ```bash
   ./scripts/wipe-sub.sh <sub>
   ```

   Uses the Devvit CLI login token from `~/.devvit/token`, unpins stickies, and loops until the feed is empty.

3. **Reinstall only the app you want** — its install trigger posts the default installation post again:

   ```bash
   ./node_modules/.bin/devvit install <sub> tabletop-gp@latest   # ThumbTopGP
   ./node_modules/.bin/devvit install <sub> furryfrens@latest     # Furry Frens
   ```

Example: `tabletop_gp_dev` was reset to exactly one `THUMBTOP GP` install post on 2026-12-06.
