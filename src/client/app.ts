import {
  navigateTo,
  requestExpandedMode,
  showForm,
  showToast,
} from '@devvit/web/client'
import {
  CONTEST_DURATIONS,
  CONTEST_THEMES,
  type ContestState,
  type CreateContestRsp,
  Endpoint,
  type ModDecision,
  type PetCard,
  SPECIES,
  SPECIES_FILTERS,
  type Species,
  type SpeciesFilter,
  type VoteKind,
} from '../shared/api.ts'
import {formatCountdown, isSpecies} from '../shared/rules.ts'
import {compressDrawable, compressImage} from './compress.ts'
import {attachSwipeCard, type SwipeController} from './swipe.ts'

export type AppMode = 'inline' | 'expanded'
type Tab = 'swipe' | 'submit' | 'podium' | 'history' | 'admin'

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function toast(
  text: string,
  appearance: 'neutral' | 'success' = 'neutral',
): void {
  try {
    showToast({text, appearance})
  } catch {
    // Standalone browser fallback
  }
}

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

function timeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts)
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function isTouchDevice(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches
  )
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function renderTimerPill(state: ContestState): string {
  if (state.closed) {
    return `<span class="timer-pill closed" data-timer>🏁 CLOSED</span>`
  }
  if (state.closesAt === 0) {
    return `<span class="timer-pill" data-timer>⏱ UNTIL MOD CLOSES</span>`
  }
  const rem = Math.max(0, state.closesAt - Date.now())
  if (rem <= 0) {
    return `<span class="timer-pill closed" data-timer>🏁 CLOSED</span>`
  }
  const urgent = rem < 3600_000 ? 'urgent' : ''
  return `<span class="timer-pill ${urgent}" data-timer>⏱ ${esc(formatCountdown(rem))}</span>`
}

function renderCardMarkup(
  pet: PetCard,
  role: 'active' | 'under',
  loggedIn: boolean,
): string {
  const scoreLabel =
    pet.totalVotes > 0
      ? `🔥 ${pet.hotPct}% HOT · ${pet.totalVotes}`
      : '✨ NEW ENTRY'
  const stamps =
    role === 'active'
      ? `
        <div class="stamp hot">HOT! 🔥</div>
        <div class="stamp nope">NOPE 🐾</div>
        <div class="stamp boop">BOOP ★</div>`
      : ''
  const ownerName = `<span class="pet-owner">(u/${esc(pet.ownerName)})</span>`
  const flagSlot =
    role === 'active' && loggedIn && !pet.seed
      ? `<button type="button" class="flag-btn" data-flag-pet="${esc(pet.id)}" title="Flag as not a pet" aria-label="Flag as not a pet">🚩</button>`
      : ''
  return `
    <article class="pet-card ${role}" data-pet-id="${esc(pet.id)}">
      <div class="card-media">
        <img src="${esc(pet.imageUrl)}" alt="${esc(pet.name)}" draggable="false">
        <div class="card-pills">
          <span class="sticker species">${esc(pet.species.toUpperCase())}</span>
          <span class="sticker score">${esc(scoreLabel)}</span>
        </div>
        ${stamps}
      </div>
      <div class="card-body">
        <div class="card-title-row">
          <h2 class="pet-name">${esc(pet.name)} ${ownerName}</h2>
          ${flagSlot}
        </div>
        <p class="pet-tagline">${esc(pet.tagline)}</p>
      </div>
    </article>`
}

function renderWinnerCard(state: ContestState): string {
  const winner = state.winner
  const top3 = state.leaderboard.slice(0, 3)
  if (!winner) {
    return `
      <div class="state-card">
        <span class="crown-tag">🏁 CONTEST CLOSED</span>
        <h2>No entries recorded</h2>
        <p class="muted">Launch a new showdown to crown the next cutest pet.</p>
      </div>`
  }
  return `
    <div class="state-card winner-card">
      <span class="crown-tag">👑 CONTEST WINNER · ${esc(state.subredditName || state.contestCode)}</span>
      <img class="winner-photo" src="${esc(winner.imageUrl)}" alt="${esc(winner.name)}">
      <div>
        <h2 class="pet-name">${esc(winner.name)} (${esc(winner.species)})</h2>
        <p class="muted">by u/${esc(winner.ownerName)} · 🔥 ${winner.hotPct}% Hot · ★ ${winner.boop} Boops</p>
      </div>
      <div class="podium-mini">
        ${top3
          .map(
            (p, idx) => `
            <div class="podium-mini-row">
              <span>#${idx + 1} ${esc(p.name)} · ${esc(p.species)}</span>
              <span>${p.hotPct}% HOT (${p.rankScore} pts)</span>
            </div>`,
          )
          .join('')}
      </div>
      <button type="button" class="g-btn yellow pill" data-action="go-podium">View Full Results & New Contest ↗</button>
    </div>`
}

function renderCaughtUpCard(state: ContestState, isInline: boolean): string {
  const {viewer} = state
  const filtered = viewer.preferredSpecies !== 'all'
  return `
    <div class="state-card">
      <span class="crown-tag">🎉 ALL CAUGHT UP</span>
      <h2>${filtered ? `No more ${esc(viewer.preferredSpecies)}s right now` : 'You swiped the whole deck!'}</h2>
      <p class="muted">
        Your Taste: <b>${esc(viewer.vibeLabel)}</b> · ${viewer.totalSwipes} swipes (${viewer.hotRatePct}% Hot)
      </p>
      <div class="row-actions" style="justify-content:center">
        ${filtered ? `<button type="button" class="g-btn mint pill" data-filter="all">Show All Species</button>` : ''}
        <button type="button" class="g-btn pink pill" data-action="enter-pet">+ Enter Your Pet</button>
        ${
          isInline
            ? `<button type="button" class="g-btn yellow pill" data-action="expand-podium">Podium & History ↗</button>`
            : `<button type="button" class="g-btn yellow pill" data-tab="podium">View Podium</button>`
        }
      </div>
    </div>`
}

function renderPlaceholderCard(state: ContestState): string {
  return `
    <article class="pet-card placeholder">
      <div class="card-media">
        <img src="pets/placeholder.jpg" alt="No pets yet" draggable="false">
        <div class="placeholder-overlay">
          <span class="code-pill">NO PETS YET</span>
          <h3>Be the first to enter ${esc(state.subredditName || state.contestCode)}</h3>
          <p class="muted">This is a placeholder—upload a pet to start the showdown.</p>
          <button type="button" class="g-btn pink pill" data-action="enter-pet" ${state.viewer.loggedIn ? '' : 'disabled'}>
            ${state.viewer.loggedIn ? '+ Enter Your Pet' : 'Log in to enter'}
          </button>
        </div>
      </div>
    </article>`
}

function renderSwipeStage(state: ContestState, isInline: boolean): string {
  if (state.closed) {
    return `<div class="stage"><div class="deck-wrap">${renderWinnerCard(state)}</div></div>`
  }

  if (state.totalPets === 0) {
    return `<div class="stage"><div class="deck-wrap">${renderPlaceholderCard(state)}</div></div>`
  }

  const top = state.queue[0]
  const next = state.queue[1]
  const canVote = state.viewer.loggedIn && Boolean(top)

  const deckContent = top
    ? `${next ? renderCardMarkup(next, 'under', state.viewer.loggedIn) : ''}${renderCardMarkup(top, 'active', state.viewer.loggedIn)}`
    : renderCaughtUpCard(state, isInline)

  const dock = top
    ? `
      <div class="action-dock">
        <button type="button" class="act-btn nope" data-vote="nope" ${canVote ? '' : 'disabled'}>✕ NOPE</button>
        <button type="button" class="act-btn boop" data-vote="boop" ${canVote ? '' : 'disabled'}>★ BOOP</button>
        <button type="button" class="act-btn hot" data-vote="hot" ${canVote ? '' : 'disabled'}>♥ HOT!</button>
      </div>`
    : ''

  return `
    <div class="stage">
      <div class="deck-wrap">${deckContent}</div>
      ${dock}
    </div>`
}

function renderFilterStrip(state: ContestState): string {
  return `
    <div class="filter-strip" aria-label="Species preference filter">
      ${SPECIES_FILTERS.map(
        f =>
          `<button type="button" class="chip ${state.viewer.preferredSpecies === f ? 'on' : ''}" data-filter="${f}">${f === 'all' ? 'All Pets' : esc(f)}</button>`,
      ).join('')}
    </div>`
}

function renderSubmitTab(
  state: ContestState,
  statusMsg: {text: string; err: boolean} | null,
): string {
  const contestEntries = state.leaderboard.filter(
    p => p.ownerName === state.viewer.username && !p.seed,
  )
  return `
    <div class="panel-scroll">
      <section class="g-card highlight">
        <h2>📸 Enter Your Pet in ${esc(state.subredditName || state.contestCode)}</h2>
        <p class="muted">
          Take a photo or upload — we resize it automatically for fast AI checks. Reddit's native picker (max 20MB) is still available as a fallback.
        </p>
        ${statusMsg ? `<div class="status-banner ${statusMsg.err ? 'err' : ''}">${esc(statusMsg.text)}</div>` : ''}
        <div class="row-actions">
          <button type="button" class="g-btn pink" data-action="enter-pet" ${state.closed || !state.viewer.loggedIn ? 'disabled' : ''}>
            ${state.closed ? 'Contest Closed' : state.viewer.loggedIn ? '📷 Take a photo or upload' : 'Log in to Reddit to Enter'}
          </button>
          <button type="button" class="g-btn" data-action="enter-pet-picker" ${state.closed || !state.viewer.loggedIn ? 'disabled' : ''}>
            Choose photo (Reddit picker)
          </button>
          <span class="muted">${state.totalPets} active pets · ${state.totalVotes} swipes</span>
        </div>
      </section>

      <section class="g-card">
        <h3>Your Active Pets in This Contest (${contestEntries.length})</h3>
        ${
          contestEntries.length === 0
            ? `<p class="muted">You haven't entered a pet in ${esc(state.subredditName || state.contestCode)} yet.</p>`
            : `<div class="rank-list">${contestEntries
                .map(pet => {
                  const rank =
                    state.leaderboard.findIndex(x => x.id === pet.id) + 1
                  return `
                    <div class="rank-row">
                      <span class="rank-num">#${rank}</span>
                      <img class="thumb" src="${esc(pet.imageUrl)}" alt="${esc(pet.name)}">
                      <div class="row-meta">
                        <div class="row-title">${esc(pet.name)} · ${esc(pet.species)}</div>
                        <div class="row-sub">${esc(pet.tagline)}</div>
                      </div>
                      <div class="row-score">${pet.hotPct}% HOT<br><span class="muted">★ ${pet.boop}</span></div>
                    </div>`
                })
                .join('')}</div>`
        }
      </section>

      ${
        state.viewer.myPets.length > 0
          ? `<section class="g-card">
              <h3>All-Time Submitted Pets (${state.viewer.myPets.length})</h3>
              <div class="rank-list">
                ${state.viewer.myPets
                  .map(
                    mp => `
                    <div class="rank-row">
                      <span class="rank-num">🐾</span>
                      <img class="thumb" src="${esc(mp.imageUrl)}" alt="${esc(mp.name)}">
                      <div class="row-meta">
                        <div class="row-title">${esc(mp.name)} · ${esc(mp.species)}</div>
                        <div class="row-sub">${esc(mp.subredditName || mp.contestCode)} · ${timeAgo(mp.submittedAt)}</div>
                      </div>
                      <div class="row-score">ENTERED</div>
                    </div>`,
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }
    </div>`
}

function renderPodiumTab(
  state: ContestState,
  confirmClose: boolean,
  createMsg: {text: string; err: boolean} | null,
): string {
  const durationOpts = CONTEST_DURATIONS.map(
    d =>
      `<option value="${d.hours}" ${d.hours === 48 ? 'selected' : ''}>${esc(d.label)}</option>`,
  ).join('')
  const themeOpts = CONTEST_THEMES.map(
    t => `<option value="${esc(t)}">${esc(t)}</option>`,
  ).join('')

  return `
    <div class="panel-scroll">
      <section class="g-card">
        <div class="topbar">
          <h2>🏆 Live Contest Standings</h2>
          <span class="code-pill">${state.totalVotes} SWIPES</span>
        </div>
        <p class="muted">Rank score = Hot (+1) + Super Boop (+3) − Nope (0.5). Tiebreaker: Hot %.</p>
        <div class="rank-list">
          ${state.leaderboard
            .map((pet, i) => {
              const cls = i === 0 ? 'r1' : i === 1 ? 'r2' : i === 2 ? 'r3' : ''
              const badge = i === 0 ? '👑' : `#${i + 1}`
              return `
                <div class="rank-row ${cls}">
                  <span class="rank-num">${badge}</span>
                  <img class="thumb" src="${esc(pet.imageUrl)}" alt="${esc(pet.name)}">
                  <div class="row-meta">
                    <div class="row-title">${esc(pet.name)} · ${esc(pet.species)}</div>
                    <div class="row-sub">u/${esc(pet.ownerName)} · ♥ ${pet.hot} · ★ ${pet.boop} · ✕ ${pet.nope}</div>
                  </div>
                  <div class="row-score">${pet.hotPct}% HOT<br><span class="muted">${pet.rankScore} pts</span></div>
                </div>`
            })
            .join('')}
        </div>
        ${
          state.viewer.isAdmin && !state.closed
            ? `<div class="row-actions">
                <button type="button" class="g-btn ${confirmClose ? 'yellow' : ''}" data-action="close-contest">
                  ${confirmClose ? 'Tap Again to Lock Final Winner' : '🏁 Close Contest Early'}
                </button>
              </div>`
            : ''
        }
      </section>

      <section class="g-card"${state.canCreateContest ? '' : ' hidden'}>
        <h3>✨ Launch a New Contest Post</h3>
        <form id="create-contest-form" class="g-form">
          <label class="g-field">
            Contest Title
            <input name="title" maxlength="80" required placeholder="e.g. Friday Floof Showdown">
          </label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <label class="g-field">
              Theme
              <select name="theme">${themeOpts}</select>
            </label>
            <label class="g-field">
              Time to Close
              <select name="durationHours">${durationOpts}</select>
            </label>
          </div>
          <label class="g-field" style="flex-direction:row;align-items:center;gap:8px">
            <input type="checkbox" name="pin" style="width:auto">
            Pin this contest post
          </label>
          ${createMsg ? `<div class="status-banner ${createMsg.err ? 'err' : ''}">${esc(createMsg.text)}</div>` : ''}
          <button type="submit" class="g-btn black" ${state.viewer.loggedIn ? '' : 'disabled'}>
            Publish New Contest Post
          </button>
        </form>
      </section>
    </div>`
}

function renderHistoryTab(state: ContestState): string {
  const {viewer} = state
  return `
    <div class="panel-scroll">
      <section class="g-card highlight">
        <div class="topbar">
          <h2>🧠 Your Taste Profile</h2>
          <span class="code-pill">${viewer.streak}d STREAK 🔥</span>
        </div>
        <p class="muted"><b>${esc(viewer.vibeLabel)}</b> · Saved to Reddit Redis across contests</p>
        <div class="stat-grid">
          <div class="stat-box"><span class="stat-val">${viewer.totalSwipes}</span><span class="stat-lbl">Swipes</span></div>
          <div class="stat-box"><span class="stat-val">${viewer.hotRatePct}%</span><span class="stat-lbl">Hot Rate</span></div>
          <div class="stat-box"><span class="stat-val">${viewer.totalBoop}</span><span class="stat-lbl">Boops ★</span></div>
          <div class="stat-box"><span class="stat-val">${esc(viewer.topSpecies ?? '—')}</span><span class="stat-lbl">Top Type</span></div>
        </div>
      </section>

      <section class="g-card">
        <h3>🎛 Saved Feed Filter Preference</h3>
        <p class="muted">Pick which species you want prioritized in your swipe queue.</p>
        ${renderFilterStrip(state)}
      </section>

      <section class="g-card">
        <h3>📊 Species Affinity Breakdown</h3>
        ${viewer.affinities
          .map(
            a => `
            <div class="aff-row">
              <span>${esc(a.species)}</span>
              <div class="aff-track"><div class="aff-fill" style="width:${a.hotPct}%"></div></div>
              <span style="text-align:right">${a.total > 0 ? `${a.hotPct}% (${a.total})` : '—'}</span>
            </div>`,
          )
          .join('')}
      </section>

      <section class="g-card">
        <h3>🕒 Recent Swipe History (${viewer.history.length})</h3>
        ${
          viewer.history.length === 0
            ? `<p class="muted">No swipes logged yet. Swipe some pets to build your history!</p>`
            : `<div class="rank-list">${viewer.history
                .map(
                  h => `
                  <div class="rank-row">
                    <span class="rank-num"><span class="vote-pill ${h.vote}">${esc(h.vote)}</span></span>
                    <img class="thumb" src="${esc(h.imageUrl)}" alt="${esc(h.petName)}">
                    <div class="row-meta">
                      <div class="row-title">${esc(h.petName)} · ${esc(h.species)}</div>
                      <div class="row-sub">${esc(h.subredditName || h.contestCode)} · u/${esc(h.ownerName)} · ${timeAgo(h.at)}</div>
                    </div>
                    <div class="row-score">${h.vote === 'boop' ? '★ +3' : h.vote === 'hot' ? '♥ +1' : '✕'}</div>
                  </div>`,
                )
                .join('')}</div>`
        }
      </section>
    </div>`
}

function renderAdminTab(state: ContestState): string {
  const communityPets = state.leaderboard.filter(p => !p.seed)
  return `
    <div class="panel-scroll">
      <section class="g-card highlight">
        <div class="topbar">
          <h2>🛡️ Admin Quarantined Queue</h2>
          <span class="code-pill">${state.quarantined.length} HELD</span>
        </div>
        <p class="muted">
          Entries flagged as non-pets by AI vision or community reports (3+ flags) are held here out of public voting.
        </p>
        ${
          state.quarantined.length === 0
            ? `<p class="muted"><b>All clear!</b> No quarantined entries right now.</p>`
            : state.quarantined
                .map(pet => {
                  const aiText = pet.aiVerdict
                    ? `🤖 ${Math.round(pet.aiVerdict.confidence * 100)}% non-pet (${pet.aiVerdict.model}): "${pet.aiVerdict.reason}"`
                    : pet.moderationReason || 'Flagged for review'
                  return `
                    <article class="q-card">
                      <div class="q-head">
                        <img class="q-thumb" src="${esc(pet.imageUrl)}" alt="${esc(pet.name)}">
                        <div class="row-meta">
                          <div class="row-title">${esc(pet.name)} · ${esc(pet.species)}</div>
                          <div class="row-sub">u/${esc(pet.ownerName)} · 🚩 ${pet.flagCount} flags · ${timeAgo(pet.submittedAt)}</div>
                          <div class="row-sub">${esc(pet.tagline)}</div>
                        </div>
                      </div>
                      <div class="q-reason">${esc(aiText)}</div>
                      <div class="row-actions">
                        <button type="button" class="g-btn sm mint" data-mod-pet="${esc(pet.id)}" data-mod-decision="approve">✓ Approve to Deck</button>
                        <button type="button" class="g-btn sm coral" data-mod-pet="${esc(pet.id)}" data-mod-decision="remove">✕ Remove Permanently</button>
                      </div>
                    </article>`
                })
                .join('')
        }
      </section>

      <section class="g-card">
        <h3>📋 Live Community Entries (${communityPets.length})</h3>
        <p class="muted">Move any live submission to Quarantine or Remove it immediately.</p>
        ${
          communityPets.length === 0
            ? `<p class="muted">No user-submitted pets live in this contest yet.</p>`
            : `<div class="rank-list">${communityPets
                .map(
                  pet => `
                  <div class="rank-row">
                    <span class="rank-num">🚩${pet.flagCount}</span>
                    <img class="thumb" src="${esc(pet.imageUrl)}" alt="${esc(pet.name)}">
                    <div class="row-meta">
                      <div class="row-title">${esc(pet.name)} · ${esc(pet.species)}</div>
                      <div class="row-sub">u/${esc(pet.ownerName)} · ${pet.aiVerdict ? `AI: ${pet.aiVerdict.isPet ? 'Pet ✓' : 'Non-pet'}` : 'AI skipped'}</div>
                    </div>
                    <div class="row-actions">
                      <button type="button" class="g-btn sm yellow" data-mod-pet="${esc(pet.id)}" data-mod-decision="quarantine">Quarantine</button>
                      <button type="button" class="g-btn sm coral" data-mod-pet="${esc(pet.id)}" data-mod-decision="remove">Remove</button>
                    </div>
                  </div>`,
                )
                .join('')}</div>`
        }
      </section>
    </div>`
}

export async function initApp(
  root: HTMLElement,
  initialMode: AppMode,
): Promise<void> {
  let mode: AppMode = initialMode
  let tab: Tab = 'swipe'
  let state: ContestState | null = null
  let errorMsg: string | null = null
  let statusMsg: {text: string; err: boolean} | null = null
  let createMsg: {text: string; err: boolean} | null = null
  let confirmClose = false
  let swipeCtrl: SwipeController | null = null
  let busySwipe = false
  let cancelHintShown = false

  const scanOverlay = document.createElement('div')
  scanOverlay.className = 'scan-overlay'
  scanOverlay.hidden = true
  scanOverlay.innerHTML = `<div class="scan-box"><div class="scan-spinner"></div><h3>Scanning your photo…</h3><p class="muted">Checking for a real pet. Hang tight…</p></div>`
  document.body.appendChild(scanOverlay)
  const scanTitle = scanOverlay.querySelector('h3')
  const scanSubtitle = scanOverlay.querySelector('p')
  const showScan = (title: string, subtitle: string) => {
    if (scanTitle) scanTitle.textContent = title
    if (scanSubtitle) scanSubtitle.textContent = subtitle
    scanOverlay.hidden = false
  }

  const buildStamp = document.createElement('div')
  buildStamp.className = 'build-stamp'
  buildStamp.textContent = __BUILD_STAMP__
  buildStamp.title = 'Deployed build'
  document.body.appendChild(buildStamp)

  const refreshTimers = () => {
    if (!state) return
    const timerEl = root.querySelector<HTMLElement>('[data-timer]')
    if (!timerEl) return
    if (state.closed) {
      timerEl.textContent = '🏁 CLOSED'
      timerEl.className = 'timer-pill closed'
      return
    }
    if (state.closesAt === 0) {
      timerEl.textContent = '⏱ UNTIL MOD CLOSES'
      timerEl.className = 'timer-pill'
      return
    }
    if (state.closesAt <= Date.now()) {
      timerEl.textContent = '🏁 CLOSED'
      timerEl.className = 'timer-pill closed'
      return
    }
    const rem = Math.max(0, state.closesAt - Date.now())
    timerEl.textContent = `⏱ ${formatCountdown(rem)}`
    timerEl.className = `timer-pill ${rem < 3600_000 ? 'urgent' : ''}`
  }

  window.setInterval(refreshTimers, 1000)

  const submitVote = async (vote: VoteKind) => {
    if (!state || busySwipe) return
    const top = state.queue[0]
    if (!top) return
    if (!state.viewer.loggedIn) {
      toast('Log in to Reddit to vote!')
      return
    }
    busySwipe = true

    const prevState = state
    state = {
      ...state,
      queue: state.queue.slice(1),
      totalVotes: state.totalVotes + 1,
      viewer: {
        ...state.viewer,
        totalSwipes: state.viewer.totalSwipes + 1,
        totalHot: state.viewer.totalHot + (vote === 'hot' ? 1 : 0),
        totalBoop: state.viewer.totalBoop + (vote === 'boop' ? 1 : 0),
        totalNope: state.viewer.totalNope + (vote === 'nope' ? 1 : 0),
      },
    }
    paint()

    const res = await call<{ok: true; state: ContestState}>(
      Endpoint.ContestSwipe,
      {
        method: 'POST',
        body: JSON.stringify({petId: top.id, vote}),
      },
    )
    busySwipe = false

    if (!res.ok) {
      state = prevState
      toast(res.message)
      paint()
      return
    }
    state = res.data.state
    paint()
  }

  const askPetDetails = async (label: string) => {
    const result = await showForm({
      title: `Enter Pet · ${label}`,
      description: 'Photo ready. Add your pet details to enter the contest.',
      acceptLabel: 'Enter Contest',
      cancelLabel: 'Cancel',
      fields: [
        {
          type: 'string',
          name: 'name',
          label: 'Pet Name',
          required: true,
          placeholder: 'e.g. Sir Barksalot',
        },
        {
          type: 'select',
          name: 'species',
          label: 'Species',
          required: true,
          defaultValue: ['Dog'],
          options: SPECIES.map(s => ({label: s, value: s})),
        },
        {
          type: 'string',
          name: 'tagline',
          label: 'Vibe / One-Liner',
          placeholder: 'e.g. Professional sock thief, 3yo',
        },
      ],
    })
    if (result.action !== 'SUBMITTED') return null
    const name =
      typeof result.values.name === 'string' ? result.values.name : ''
    const selectedSpecies = Array.isArray(result.values.species)
      ? result.values.species[0]
      : 'Other'
    const species: Species = isSpecies(selectedSpecies)
      ? selectedSpecies
      : 'Other'
    const tagline =
      typeof result.values.tagline === 'string' ? result.values.tagline : ''
    return {name, species, tagline}
  }

  const finalizePetSubmit = async (payload: {
    name: string
    species: Species
    tagline: string
    imageUrl?: string
    imageData?: string
  }) => {
    statusMsg = {text: 'Scanning photo… please wait', err: false}
    showScan('Scanning your photo…', 'Checking for a real pet. Hang tight…')
    paint()

    const res = await call<{
      ok: true
      quarantined: boolean
      state: ContestState
    }>(Endpoint.ContestSubmitPet, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    scanOverlay.hidden = true
    if (!res.ok) {
      statusMsg = {text: res.message, err: true}
      toast(res.message)
      paint()
      return
    }
    state = res.data.state
    if (res.data.quarantined) {
      const msg = 'uhm.. this might not be a pet, quarantined for mods'
      statusMsg = {text: msg, err: true}
      toast(msg)
    } else {
      statusMsg = {
        text: `${payload.name} is live in the swipe deck!`,
        err: false,
      }
      toast(`${payload.name} entered the contest!`, 'success')
    }
    paint()
  }

  const openSubmitPetFlow = async () => {
    if (!state) return
    if (state.closed) {
      toast('This contest is closed!')
      return
    }
    if (!state.viewer.loggedIn) {
      toast('Log in to Reddit to enter your pet!')
      return
    }

    try {
      const result = await showForm({
        title: `Enter Pet · ${state.subredditName || state.contestCode}`,
        description:
          "Reddit's photo picker. Max 20MB — for bigger photos use “Take a photo or upload”.",
        acceptLabel: 'Enter Contest',
        cancelLabel: 'Cancel',
        fields: [
          {
            type: 'image',
            name: 'photo',
            label: 'Pet Photo',
            required: true,
            helpText: 'Uploads straight to Reddit for the contest card.',
          },
          {
            type: 'string',
            name: 'name',
            label: 'Pet Name',
            required: true,
            placeholder: 'e.g. Sir Barksalot',
          },
          {
            type: 'select',
            name: 'species',
            label: 'Species',
            required: true,
            defaultValue: ['Dog'],
            options: SPECIES.map(s => ({label: s, value: s})),
          },
          {
            type: 'string',
            name: 'tagline',
            label: 'Vibe / One-Liner',
            placeholder: 'e.g. Professional sock thief, 3yo',
          },
        ],
      })

      if (result.action !== 'SUBMITTED') return
      const imageUrl =
        typeof result.values.photo === 'string' ? result.values.photo : ''
      const name =
        typeof result.values.name === 'string' ? result.values.name : ''
      const selectedSpecies = Array.isArray(result.values.species)
        ? result.values.species[0]
        : 'Other'
      const species: Species = isSpecies(selectedSpecies)
        ? selectedSpecies
        : 'Other'
      const tagline =
        typeof result.values.tagline === 'string' ? result.values.tagline : ''
      await finalizePetSubmit({name, species, tagline, imageUrl})
    } catch {
      scanOverlay.hidden = true
      statusMsg = {
        text: 'Photo upload modal requires Reddit Devvit host.',
        err: true,
      }
      paint()
    }
  }

  const pickPhoto = (useCamera = false) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    if (useCamera) input.setAttribute('capture', '')
    input.style.display = 'none'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) {
        input.remove()
        return
      }
      void (async () => {
        try {
          showScan('Preparing your photo…', 'Resizing it so it uploads fast.')
          const compressed = await compressImage(file)
          toast(
            `Compressed ${formatBytes(compressed.originalBytes)} → ${formatBytes(compressed.compressedBytes)}`,
            'success',
          )
          scanOverlay.hidden = true
          const details = await askPetDetails(
            state?.subredditName || state?.contestCode || 'this contest',
          )
          if (!details) return
          await finalizePetSubmit({...details, imageData: compressed.dataUrl})
        } catch (err) {
          console.warn('capture upload failed', err)
          scanOverlay.hidden = true
          toast(
            'Couldn’t read this photo. Try “Choose photo (Reddit picker)” instead.',
          )
        } finally {
          input.remove()
        }
      })()
    })
    document.body.appendChild(input)
    input.click()
  }

  const startCameraCapture = async (): Promise<boolean> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast(
        'Camera isn’t available here. Take a photo with your phone camera, then choose Browse files.',
      )
      return false
    }

    const constraintsList: MediaStreamConstraints[] = [
      {video: {facingMode: {ideal: 'environment'}}, audio: false},
      {video: {facingMode: 'environment'}, audio: false},
      {video: true, audio: false},
    ]
    let stream: MediaStream | null = null
    let lastErr: unknown = null
    for (const constraints of constraintsList) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints)
        break
      } catch (err) {
        lastErr = err
      }
    }
    if (!stream) {
      const name =
        lastErr instanceof DOMException
          ? lastErr.name
          : lastErr instanceof Error
            ? lastErr.name
            : 'Unknown'
      console.warn('camera unavailable', name, lastErr)
      toast(
        `Camera blocked by Reddit (${name}). Take the photo with your phone camera, then choose Browse files.`,
      )
      return false
    }

    const overlay = document.createElement('div')
    overlay.className = 'camera-overlay'
    overlay.innerHTML = `
      <div class="camera-card">
        <video class="camera-video" playsinline autoplay muted></video>
        <div class="camera-actions">
          <button type="button" class="g-btn pink" data-camera-shot>📸 Capture</button>
          <button type="button" class="g-btn" data-camera-cancel>Cancel</button>
        </div>
      </div>`
    document.body.appendChild(overlay)

    const video = overlay.querySelector<HTMLVideoElement>('.camera-video')
    if (!video) {
      stream.getTracks().forEach(track => {
        track.stop()
      })
      overlay.remove()
      return false
    }
    video.srcObject = stream
    try {
      await video.play()
    } catch {
      // Some devices reject autoplay; the preview may still render.
    }

    const stop = () => {
      stream.getTracks().forEach(track => {
        track.stop()
      })
      overlay.remove()
    }

    overlay
      .querySelector('[data-camera-cancel]')
      ?.addEventListener('click', stop)
    overlay.addEventListener('click', e => {
      if (e.target === overlay) stop()
    })
    overlay
      .querySelector('[data-camera-shot]')
      ?.addEventListener('click', () => {
        try {
          const width = video.videoWidth
          const height = video.videoHeight
          if (!width || !height) throw new Error('Camera not ready')
          const compressed = compressDrawable(
            video,
            width,
            height,
            width * height * 3,
          )
          stop()
          void (async () => {
            const details = await askPetDetails(
              state?.contestCode ?? 'this contest',
            )
            if (!details) return
            await finalizePetSubmit({...details, imageData: compressed.dataUrl})
          })()
        } catch (err) {
          console.warn('camera capture failed', err)
          stop()
          toast('Couldn’t capture the photo. Use Browse files instead.')
        }
      })
    return true
  }

  const openCapturePetFlow = async () => {
    if (!state) return
    if (state.closed) {
      toast('This contest is closed!')
      return
    }
    if (!state.viewer.loggedIn) {
      toast('Log in to Reddit to enter your pet!')
      return
    }

    const chooser = document.createElement('div')
    chooser.className = 'photo-chooser'
    chooser.innerHTML = `
      <div class="photo-chooser-card">
        <h3>📷 Add your pet photo</h3>
        <p>Take a new photo or browse your device.</p>
        <p class="photo-chooser-note">If the camera doesn’t open, Reddit’s canvas is blocking it — take the photo with your phone camera, then choose Browse files.</p>
        <div class="photo-chooser-actions">
          <button type="button" class="g-btn pink" data-photo-source="camera">📷 Take a photo</button>
          <button type="button" class="g-btn" data-photo-source="browse">🖼️ Browse files</button>
          <button type="button" class="g-btn sm" data-photo-source="cancel">Cancel</button>
        </div>
      </div>`
    document.body.appendChild(chooser)
    const close = () => chooser.remove()
    chooser.addEventListener('click', e => {
      if (e.target === chooser) close()
    })
    for (const btn of chooser.querySelectorAll<HTMLButtonElement>(
      '[data-photo-source]',
    )) {
      btn.addEventListener('click', () => {
        const source = btn.dataset.photoSource
        if (!source || source === 'cancel') {
          close()
          return
        }
        if (source === 'camera') {
          void (async () => {
            const opened = await startCameraCapture()
            if (opened) close()
          })()
          return
        }
        close()
        pickPhoto()
      })
    }
  }

  const expandOrSwitch = (e: MouseEvent, nextTab: Tab) => {
    if (mode === 'inline') {
      try {
        requestExpandedMode(e, 'game')
        return
      } catch {
        mode = 'expanded'
        document.body.className = 'mode-expanded'
      }
    }
    tab = nextTab
    paint()
  }

  const paint = () => {
    if (errorMsg) {
      root.innerHTML = `<div class="state-card"><h2>Oops</h2><p class="muted">${esc(errorMsg)}</p></div>`
      return
    }
    if (!state) {
      root.innerHTML = `<div class="state-card"><h2>Loading FurryFrens…</h2><p class="muted">Fetching pet contenders & your taste profile.</p></div>`
      return
    }

    const isInline = mode === 'inline'
    const adminAlert =
      state.viewer.isAdmin && state.quarantinedCount > 0
        ? `<button type="button" class="g-btn sm yellow" data-action="expand-admin" title="Admin Quarantine Queue">🛡️ ${state.quarantinedCount}</button>`
        : ''

    const topBar = `
      <header class="topbar">
        <div class="brand-group">
          <span class="brand-badge">🐾 FURRYFRENS</span>
          ${renderTimerPill(state)}
        </div>
        <div class="top-actions">
          ${isInline ? adminAlert : ''}
          ${
            isInline
              ? `<button type="button" class="g-btn sm" data-action="expand-swipe" title="Fullscreen swipe">⤢</button>
                 <button type="button" class="g-btn sm" data-action="expand-podium" title="Open Podium & History">🏆</button>`
              : ''
          }
          <button type="button" class="g-btn sm pink" data-action="enter-pet" ${state.closed ? 'disabled' : ''}>+ ENTER PET</button>
        </div>
      </header>`

    if (isInline) {
      const v = state.viewer
      const tasteText = v.loggedIn
        ? `<b>${v.totalSwipes} swipes</b> · ${v.hotRatePct}% Hot · ${esc(v.vibeLabel)}`
        : `Log in to Reddit to save taste & enter your pet`
      root.innerHTML = `
        ${topBar}
        ${renderSwipeStage(state, true)}
        <footer class="taste-bar">
          <span class="taste-summary">${tasteText}</span>
          <button type="button" class="g-btn sm yellow" data-action="expand-history">My Hub ↗</button>
        </footer>`
    } else {
      const adminTabBtn = state.viewer.isAdmin
        ? `<button type="button" class="tab-btn ${tab === 'admin' ? 'active' : ''}" data-tab="admin">🛡️ ADMIN (${state.quarantined.length})</button>`
        : ''

      const nav = `
        <nav class="tabs ${state.viewer.isAdmin ? 'has-admin' : ''}" role="tablist">
          <button type="button" class="tab-btn ${tab === 'swipe' ? 'active' : ''}" data-tab="swipe">🔥 SWIPE (${state.queue.length})</button>
          <button type="button" class="tab-btn ${tab === 'submit' ? 'active' : ''}" data-tab="submit">📸 MY PET</button>
          <button type="button" class="tab-btn ${tab === 'podium' ? 'active' : ''}" data-tab="podium">🏆 PODIUM</button>
          <button type="button" class="tab-btn ${tab === 'history' ? 'active' : ''}" data-tab="history">🧠 TASTE</button>
          ${adminTabBtn}
        </nav>`

      let body = ''
      if (tab === 'swipe') {
        body = `${renderFilterStrip(state)}${renderSwipeStage(state, false)}`
      } else if (tab === 'submit') {
        body = renderSubmitTab(state, statusMsg)
      } else if (tab === 'podium') {
        body = renderPodiumTab(state, confirmClose, createMsg)
      } else if (tab === 'admin' && state.viewer.isAdmin) {
        body = renderAdminTab(state)
      } else {
        body = renderHistoryTab(state)
      }

      const hubSub = state.subredditName
        ? `<div class="hub-sub">🐾 Official pet arena of <b>r/${esc(state.subredditName)}</b></div>`
        : ''
      root.innerHTML = `${topBar}${hubSub}${nav}${body}`
    }

    bind()
  }

  const bind = () => {
    swipeCtrl?.destroy()
    const activeCard = root.querySelector<HTMLElement>('.pet-card.active')
    const allowDrag = !(mode === 'inline' && isTouchDevice())
    if (activeCard && state && !state.closed) {
      if (allowDrag) {
        swipeCtrl = attachSwipeCard(
          activeCard,
          vote => {
            void submitVote(vote)
          },
          () => !busySwipe && Boolean(state?.viewer.loggedIn),
          () => {
            if (cancelHintShown) return
            cancelHintShown = true
            toast('Swipe works in fullscreen — tap ⤢ or the card.')
          },
        )
      } else {
        swipeCtrl = null
      }
      if (mode === 'inline') {
        activeCard.addEventListener('click', e => {
          if (swipeCtrl?.wasDragged()) return
          try {
            requestExpandedMode(e, 'game')
          } catch {
            mode = 'expanded'
            document.body.className = 'mode-expanded'
            paint()
          }
        })
      }
    } else {
      swipeCtrl = null
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>('[data-vote]')) {
      btn.addEventListener('click', () => {
        const vote = btn.dataset.vote as VoteKind | undefined
        if (!vote) return
        if (!state?.viewer.loggedIn) {
          toast('Log in to Reddit to vote!')
          return
        }
        if (swipeCtrl) {
          swipeCtrl.flyOut(vote)
        } else {
          void submitVote(vote)
        }
      })
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-flag-pet]',
    )) {
      btn.addEventListener('pointerdown', e => e.stopPropagation())
      btn.addEventListener('click', async e => {
        e.stopPropagation()
        const petId = btn.dataset.flagPet
        if (!petId || !state?.viewer.loggedIn) return
        const res = await call<{
          ok: true
          flagged: boolean
          state: ContestState
        }>(Endpoint.ContestFlag, {
          method: 'POST',
          body: JSON.stringify({petId, reason: 'Not a pet'}),
        })
        if (!res.ok) {
          toast(res.message)
          return
        }
        state = res.data.state
        toast(
          res.data.flagged
            ? 'Flagged for admin review.'
            : 'Already flagged by you.',
        )
        paint()
      })
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-mod-pet]',
    )) {
      btn.addEventListener('click', async () => {
        const petId = btn.dataset.modPet
        const decision = btn.dataset.modDecision as ModDecision | undefined
        if (!petId || !decision) return
        const res = await call<{ok: true; state: ContestState}>(
          Endpoint.ContestModerate,
          {
            method: 'POST',
            body: JSON.stringify({petId, decision}),
          },
        )
        if (!res.ok) {
          toast(res.message)
          return
        }
        state = res.data.state
        toast(
          `Entry ${decision === 'approve' ? 'approved' : decision === 'remove' ? 'removed' : 'quarantined'}.`,
          'success',
        )
        paint()
      })
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.tab as Tab | undefined
        if (next) {
          tab = next
          confirmClose = false
          paint()
        }
      })
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-action="enter-pet"]',
    )) {
      btn.addEventListener('click', () => {
        void openCapturePetFlow()
      })
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-action="enter-pet-picker"]',
    )) {
      btn.addEventListener('click', () => {
        void openSubmitPetFlow()
      })
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-action="expand-swipe"]',
    )) {
      btn.addEventListener('click', e => expandOrSwitch(e, 'swipe'))
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-action="expand-podium"], [data-action="go-podium"]',
    )) {
      btn.addEventListener('click', e => expandOrSwitch(e, 'podium'))
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-action="expand-history"]',
    )) {
      btn.addEventListener('click', e => expandOrSwitch(e, 'history'))
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-action="expand-admin"]',
    )) {
      btn.addEventListener('click', e => expandOrSwitch(e, 'admin'))
    }

    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      '[data-filter]',
    )) {
      btn.addEventListener('click', async () => {
        const pref = btn.dataset.filter as SpeciesFilter | undefined
        if (!pref) return
        if (!state?.viewer.loggedIn) {
          toast('Log in to save species preferences!')
          return
        }
        const res = await call<{ok: true; state: ContestState}>(
          Endpoint.ContestPrefs,
          {
            method: 'POST',
            body: JSON.stringify({preferredSpecies: pref}),
          },
        )
        if (!res.ok) {
          toast(res.message)
          return
        }
        state = res.data.state
        paint()
      })
    }

    root
      .querySelector<HTMLButtonElement>('[data-action="close-contest"]')
      ?.addEventListener('click', async () => {
        if (!confirmClose) {
          confirmClose = true
          paint()
          return
        }
        const res = await call<{ok: true; state: ContestState}>(
          Endpoint.ContestClose,
          {
            method: 'POST',
            body: '{}',
          },
        )
        confirmClose = false
        if (!res.ok) {
          toast(res.message)
          return
        }
        state = res.data.state
        toast('Contest closed! Winner locked.', 'success')
        paint()
      })

    root
      .querySelector<HTMLFormElement>('#create-contest-form')
      ?.addEventListener('submit', async e => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget as HTMLFormElement)
        createMsg = {text: 'Publishing new contest post…', err: false}
        paint()
        const res = await call<CreateContestRsp>(Endpoint.ContestCreate, {
          method: 'POST',
          body: JSON.stringify({
            title: fd.get('title'),
            theme: fd.get('theme'),
            durationHours: Number(fd.get('durationHours') ?? 48),
            pin: fd.get('pin') === 'on',
          }),
        })
        if (!res.ok) {
          createMsg = {text: res.message, err: true}
          paint()
          return
        }
        createMsg = {
          text: `Published in ${state?.subredditName || res.data.contestCode}!`,
          err: false,
        }
        paint()
        try {
          navigateTo(res.data.postUrl)
        } catch {
          window.open(res.data.postUrl, '_blank')
        }
      })
  }

  window.addEventListener('keydown', e => {
    if (!state || state.closed || (mode === 'expanded' && tab !== 'swipe'))
      return
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return
    if (!state.queue[0] || !state.viewer.loggedIn) return
    if (e.key === 'ArrowRight') {
      swipeCtrl?.flyOut('hot')
    } else if (e.key === 'ArrowLeft') {
      swipeCtrl?.flyOut('nope')
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      swipeCtrl?.flyOut('boop')
    }
  })

  paint()
  const res = await call<ContestState>(Endpoint.ContestState)
  if (!res.ok) {
    errorMsg = res.message
  } else {
    state = res.data
  }
  paint()
}
