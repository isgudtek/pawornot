# MAINTENANCE — our subreddits & ops quick-reference

Logged-in account: **u/Extreme-Location-733** (Devvit CLI token in `~/.devvit/token`).
All commands below run from **this repo** (`pawornot/`) for Furry Frens; other apps run from their own repo.

## Our subreddits (6)

| Subreddit                    | Apps installed                                            | Quick links                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **r/furryfrens_dev**         | Furry Frens (v0.0.32.2 playtest / v0.0.32), Admin Helper  | [mod queue](https://www.reddit.com/mod/furryfrens_dev/) · [apps](https://www.reddit.com/mod/furryfrens_dev/apps) · [new](https://www.reddit.com/r/furryfrens_dev/new)    |
| **r/tabletop_gp_dev**        | Furry Frens (v0.0.32), ThumbTopGP (v0.0.99), Admin Helper | [mod queue](https://www.reddit.com/mod/tabletop_gp_dev/) · [apps](https://www.reddit.com/mod/tabletop_gp_dev/apps) · [new](https://www.reddit.com/r/tabletop_gp_dev/new) |
| **r/agreemeter_dev**         | agreemeter (v0.0.1.9), Admin Helper                       | [mod queue](https://www.reddit.com/mod/agreemeter_dev/) · [new](https://www.reddit.com/r/agreemeter_dev/new)                                                             |
| **r/tone_in_dev**            | tone-in (v0.0.1.14), Admin Helper                         | [mod queue](https://www.reddit.com/mod/tone_in_dev/) · [new](https://www.reddit.com/r/tone_in_dev/new)                                                                   |
| **r/z3n3q_dev**              | z3n3q (v0.0.1.4), Admin Helper                            | [mod queue](https://www.reddit.com/mod/z3n3q_dev/) · [new](https://www.reddit.com/r/z3n3q_dev/new)                                                                       |
| **r/u_Extreme-Location-733** | — (personal profile sub)                                  | [mod queue](https://www.reddit.com/mod/u_Extreme-Location-733/)                                                                                                          |

Apps live in their own repos: Furry Frens → `pawornot/` (this repo), ThumbTopGP → `tabletop-gp-reddit/`, agreemeter → `agreemeter/`, z3n3q & tone-in → their own project dirs.

**Status notes**

- All Furry Frens installs are on **v0.0.32** (latest) — group-name UI + 20 mock animals.
- **Devvit Admin Helper App** (`devvit-dev-bot`) is auto-managed by Reddit on every sub — the CLI **cannot uninstall it**; it posts nothing, leave it.

## App ↔ subreddit slug map

| App (display name) | App slug      | Its subreddit                          | Sub slug                            |
| ------------------ | ------------- | -------------------------------------- | ----------------------------------- |
| Furry Frens        | `furryfrens`  | r/furryfrens_dev (+ r/tabletop_gp_dev) | `furryfrens_dev`, `tabletop_gp_dev` |
| ThumbTopGP         | `tabletop-gp` | r/tabletop_gp_dev                      | `tabletop_gp_dev`                   |
| agreemeter         | `agreemeter`  | r/agreemeter_dev                       | `agreemeter_dev`                    |
| tone-in            | `tone-in`     | r/tone_in_dev                          | `tone_in_dev`                       |
| z3n3q              | `z3n3q`       | r/z3n3q_dev                            | `z3n3q_dev`                         |

⚠️ Dead app slugs with **0 installs** (early name attempts — don't confuse with subreddits): `thumbtop`, `thumbtopgp`, `thumbtop-gp`. There is **no** r/thumbtop / r/thumbtop-gp; the only ThumbTopGP sub is **`tabletop_gp_dev`**. Dead slugs can be deleted at [developers.reddit.com/apps](https://developers.reddit.com/apps) (browser only).

## Everyday commands

```bash
# What's installed where
./node_modules/.bin/devvit list installs

# Upgrade an app on a sub (installs @latest)
./node_modules/.bin/devvit install furryfrens_dev furryfrens@latest
./node_modules/.bin/devvit install tabletop_gp_dev furryfrens@latest

# Uninstall an app from a sub
./node_modules/.bin/devvit uninstall tabletop_gp_dev furryfrens

# Stream logs (multi-app subs need the app name: tabletop-gp, furryfrens, …)
./node_modules/.bin/devvit logs furryfrens_dev furryfrens --since 30m --show-timestamps
./node_modules/.bin/devvit logs tabletop_gp_dev tabletop-gp --since 30m

# App settings (global, owner-only)
./node_modules/.bin/devvit settings list
./node_modules/.bin/devvit settings set geminiModel        # prompts for value

# Version history / latest
./node_modules/.bin/devvit view furryfrens

# Playtest a sub with live reload
./node_modules/.bin/devvit playtest furryfrens_dev

# Ship a new version
./node_modules/.bin/devvit upload --bump patch
```

## Reset a sub (wipe → reinstall)

```bash
./node_modules/.bin/devvit uninstall <sub> furryfrens
./scripts/wipe-sub.sh <sub>              # removes EVERY visible post, unpins stickies
./node_modules/.bin/devvit install <sub> furryfrens@latest
```

The install trigger then posts the welcome post + (once per sub, Redis-guarded) seeds a demo contest. See `readme.md` → “Wipe & reinstall a test subreddit”.

## Gotchas (learned the hard way)

- **Token expires silently** → commands start failing with 401 / “must be logged in”. Any `devvit` command refreshes it; if stuck: `devvit login --copy-paste`.
- **~100 version cap per app** — playtest creates a version on every save; old versions may need cleanup in the [developer portal](https://developers.reddit.com/apps/furryfrens) if uploads stall.
- **App version processing delay** — after `upload`, `install` may say “isn't ready to be installed yet”; wait 20–60s and retry.
- **“AppVersion already exists” / port 5678 conflicts** — never run two `devvit` CLI processes (playtest + upload/logs) at once; stop the playtest first.
- **One playtest pane per app** — Furry Frens playtest lives in the `furryf` tmux session, `deploy` window, pane `%4`.
