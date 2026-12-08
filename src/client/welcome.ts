import {context, navigateTo, showForm, showToast} from '@devvit/web/client'
import {
  CONTEST_DURATIONS,
  CONTEST_THEMES,
  type CreateContestRsp,
  Endpoint,
} from '../shared/api.ts'

async function call<T>(
  path: string,
  init?: RequestInit,
): Promise<{ok: true; data: T} | {ok: false; message: string}> {
  try {
    const res = await fetch(path, {
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      ...init,
    })
    const data: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      const message =
        typeof data === 'object' && data !== null && 'error' in data
          ? String(Reflect.get(data, 'error'))
          : `Error ${res.status}`
      return {ok: false, message}
    }
    return {ok: true, data: data as T}
  } catch {
    return {ok: false, message: 'Network error. Try again.'}
  }
}

function toast(
  text: string,
  appearance: 'neutral' | 'success' = 'neutral',
): void {
  try {
    showToast({text, appearance})
  } catch {
    // Standalone browser fallback.
  }
}

async function init(root: HTMLElement): Promise<void> {
  const postData = (context.postData ?? {}) as Record<string, unknown>
  const everyoneFallback = postData.everyoneCanCreate === true
  const infoRes = await call<{canCreate: boolean; everyoneCanCreate: boolean}>(
    Endpoint.ContestCanCreate,
  )
  const info = infoRes.ok ? infoRes.data : null
  const everyoneCanCreate = info?.everyoneCanCreate ?? everyoneFallback
  const loggedIn = Boolean(context.userId)
  const canCreate = loggedIn && (info?.canCreate ?? everyoneCanCreate)
  const note = everyoneCanCreate
    ? loggedIn
      ? 'Anyone can create'
      : 'Anyone can create · log in first'
    : 'Mods only'
  const subreddit = context.subredditName ?? ''
  const safeSub = subreddit.replace(/[^a-zA-Z0-9_]/g, '')
  const modUrl = subreddit
    ? `https://www.reddit.com/mod/${encodeURIComponent(subreddit)}/`
    : 'https://www.reddit.com/mod/'

  root.innerHTML = `
    <section class="welcome-hero">
      <div>
        <span class="welcome-kicker">🐾 FurryFrens · Welcome</span>
        <h1>Hot or Not<br>But for Pets</h1>
        <p>Start your first pet contest in one click.</p>
      </div>
      <img class="welcome-pic" src="pets/placeholder.jpg" alt="FurryFrens birthday pup">
    </section>

    ${
      safeSub
        ? `<section class="welcome-for">
      <span class="welcome-for-kicker">The official pet arena of</span>
      <span class="welcome-for-name">r/${safeSub}</span>
    </section>`
        : ''
    }

    <section class="welcome-cta-card">
      <button type="button" id="welcome-create" class="g-btn pink welcome-create" ${canCreate ? '' : 'disabled'}>
        + Create a contest
      </button>
      <span class="welcome-cta-note">${note}</span>
    </section>

    <p class="welcome-foot">Settings: <a href="${modUrl}" target="_blank" rel="noopener">Mod Tools → Installed Apps → FurryFrens</a></p>
  `

  const btn = root.querySelector<HTMLButtonElement>('#welcome-create')
  if (!btn) return

  btn.addEventListener('click', async () => {
    if (btn.disabled) return
    try {
      const result = await showForm({
        title: 'Create a new pet contest',
        description:
          'Pick a title, theme, duration, and whether to pin the post.',
        acceptLabel: 'Create contest',
        cancelLabel: 'Cancel',
        fields: [
          {
            type: 'string',
            name: 'title',
            label: 'Contest title',
            required: true,
            defaultValue: 'FurryFrens: Hot or Not Pets',
          },
          {
            type: 'select',
            name: 'theme',
            label: 'Theme',
            options: CONTEST_THEMES.map(theme => ({
              label: theme,
              value: theme,
            })),
            defaultValue: ['All Pets'],
          },
          {
            type: 'select',
            name: 'durationHours',
            label: 'Duration',
            options: CONTEST_DURATIONS.map(duration => ({
              label: duration.label,
              value: String(duration.hours),
            })),
            defaultValue: ['48'],
          },
          {
            type: 'boolean',
            name: 'pin',
            label: 'Pin this contest post',
            defaultValue: false,
          },
        ],
      })
      if (result.action !== 'SUBMITTED') return

      btn.disabled = true
      btn.textContent = 'Creating…'
      const res = await call<CreateContestRsp>(Endpoint.ContestCreate, {
        method: 'POST',
        body: JSON.stringify({
          title: result.values.title,
          theme: result.values.theme[0] ?? 'All Pets',
          durationHours: Number(result.values.durationHours[0] ?? '48'),
          pin: result.values.pin === true,
        }),
      })
      if (!res.ok) {
        toast(res.message)
        btn.disabled = false
        btn.textContent = '+ Create a contest'
        return
      }
      toast(
        subreddit
          ? `Contest live in r/${subreddit}!`
          : `${res.data.contestCode} live!`,
        'success',
      )
      navigateTo(res.data.postUrl)
    } catch (err) {
      console.warn('welcome create failed', err)
      toast('Could not open the create form.')
    }
  })
}

const root = document.getElementById('app')
if (root) void init(root)
