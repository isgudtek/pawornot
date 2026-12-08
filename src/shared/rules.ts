import {
  type ModDecision,
  type PetStats,
  SPECIES,
  SPECIES_FILTERS,
  type Species,
  type SpeciesAffinity,
  type SpeciesFilter,
  type VoteKind,
} from './api.ts'

export function isVoteKind(value: unknown): value is VoteKind {
  return value === 'hot' || value === 'nope' || value === 'boop'
}

export function isSpecies(value: unknown): value is Species {
  return (
    typeof value === 'string' && (SPECIES as readonly string[]).includes(value)
  )
}

export function isSpeciesFilter(value: unknown): value is SpeciesFilter {
  return (
    typeof value === 'string' &&
    (SPECIES_FILTERS as readonly string[]).includes(value)
  )
}

export function isModDecision(value: unknown): value is ModDecision {
  return value === 'approve' || value === 'remove' || value === 'quarantine'
}

/** Weighted ranking score: Super Boop (+3), Hot (+1), Nope (-0.5). */
export function computeRankScore(stats: PetStats): number {
  const raw = stats.hot + stats.boop * 3 - stats.nope * 0.5
  return Math.round(raw * 10) / 10
}

/** Percentage of positive swipes (hot + boop) out of total votes. */
export function computeHotPct(stats: PetStats): number {
  const total = stats.hot + stats.boop + stats.nope
  if (total === 0) return 0
  return Math.round(((stats.hot + stats.boop) / total) * 100)
}

/**
 * Builds the discussion comment posted under the contest post for an approved
 * entry. The photo is a markdown LINK — Reddit's comment API rejects embedded
 * images (`COMMENT_MEDIA_NOT_SUPPORTED`), which is why entries never embed.
 */
export function buildEntryComment(
  pet: {
    name: string
    species: Species
    tagline: string
    imageUrl: string
    ownerName: string
  },
  contestCode: string,
): string | null {
  const imageUrl = pet.imageUrl.trim()
  if (!imageUrl.startsWith('https://')) return null
  const tagline = pet.tagline.trim()
  const lines = [
    `### 🐾 ${pet.name} · ${pet.species} · ${contestCode}`,
    `**u/${pet.ownerName}** entered this pet — [📷 open photo](${imageUrl})`,
  ]
  if (tagline) lines.push('', `*${tagline}*`)
  lines.push('', '---', '💬 Reply here to discuss this pet!')
  return lines.join('\n')
}

export type ImageDataInfo = {mime: string; bytes: number}

/** Parses a compressed inline image data URI (JPEG/PNG/WebP) and estimates its decoded size. */
export function parseImageDataUri(raw: string): ImageDataInfo | null {
  const match =
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
      raw.trim(),
    )
  if (!match) return null
  const mime = (match[1] ?? '').toLowerCase()
  const base64 = match[2] ?? ''
  if (!mime || !base64) return null
  return {mime, bytes: Math.floor((base64.length * 3) / 4)}
}

/** Validates image URLs from Reddit native uploads or local placeholder assets. */
export function sanitizePetImageUrl(raw: string): string | null {
  const url = raw.trim()
  if (!url) return null
  if (
    url.startsWith('pets/') &&
    /^pets\/[a-z0-9-]+\.(svg|png|jpe?g|webp)$/i.test(url)
  )
    return url
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase()
    const allowed =
      host === 'i.redd.it' ||
      host === 'preview.redd.it' ||
      host === 'external-preview.redd.it' ||
      host.endsWith('.redditmedia.com') ||
      host.endsWith('.redd.it')
    return allowed ? parsed.toString() : null
  } catch {
    return null
  }
}

export type ParsedAiCheck = {
  isPet: boolean
  confidence: number
  nsfw: boolean
  reason: string
}

/** Parses JSON verdicts from vision models, tolerating markdown fences. */
export function parseAiModerationJson(rawText: string): ParsedAiCheck | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  const match = cleaned.match(/\{[\s\S]*\}/)
  if (!match) return null
  try {
    const parsed: unknown = JSON.parse(match[0])
    if (typeof parsed !== 'object' || parsed === null) return null
    const isPet = Reflect.get(parsed, 'isPet')
    const confidence = Reflect.get(parsed, 'confidence')
    const nsfw = Reflect.get(parsed, 'nsfw')
    const reason = Reflect.get(parsed, 'reason')
    if (typeof isPet !== 'boolean') return null
    const conf =
      typeof confidence === 'number' && Number.isFinite(confidence)
        ? Math.min(1, Math.max(0, confidence))
        : 0.8
    const why =
      typeof reason === 'string' && reason.trim()
        ? reason.trim().slice(0, 140)
        : isPet
          ? 'Pet detected'
          : 'No pet detected'
    return {
      isPet,
      confidence: conf,
      nsfw: typeof nsfw === 'boolean' ? nsfw : false,
      reason: why,
    }
  } catch {
    return null
  }
}

export function shouldQuarantineFromAi(check: ParsedAiCheck): boolean {
  return check.nsfw || !check.isPet
}

/** Formats remaining contest time into compact Gumroad-badge strings. */
export function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return 'CLOSED'
  const totalSec = Math.floor(remainingMs / 1000)
  const days = Math.floor(totalSec / 86400)
  const hours = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
}

/** Derives a playful taste profile title from a user's logged swipe stats. */
export function deriveTasteSummary(
  totalSwipes: number,
  totalHot: number,
  totalBoop: number,
  affinities: SpeciesAffinity[],
): {hotRatePct: number; topSpecies: Species | null; vibeLabel: string} {
  if (totalSwipes === 0) {
    return {
      hotRatePct: 0,
      topSpecies: null,
      vibeLabel: 'Fresh Judge · Start Swiping',
    }
  }
  const positive = totalHot + totalBoop
  const hotRatePct = Math.round((positive / totalSwipes) * 100)
  const ranked = [...affinities]
    .filter(a => a.hot + a.boop > 0)
    .sort(
      (a, b) =>
        b.hot + b.boop * 2 - (a.hot + a.boop * 2) || b.hotPct - a.hotPct,
    )
  const topSpecies = ranked[0]?.species ?? null

  if (totalBoop >= Math.max(3, Math.floor(totalSwipes * 0.35))) {
    return {hotRatePct, topSpecies, vibeLabel: 'Certified Super-Booper'}
  }
  if (hotRatePct >= 80) {
    return {
      hotRatePct,
      topSpecies,
      vibeLabel: topSpecies
        ? `Unstoppable ${topSpecies} Stan`
        : 'Loves Every Creature',
    }
  }
  if (hotRatePct <= 30) {
    return {hotRatePct, topSpecies, vibeLabel: 'Ruthless Pageant Critic'}
  }
  if (topSpecies) {
    return {hotRatePct, topSpecies, vibeLabel: `${topSpecies} Connoisseur`}
  }
  return {hotRatePct, topSpecies, vibeLabel: 'Balanced Pet Scout'}
}

export function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

/** How many demo pets a 'random' seeding picks out of the pool. */
export const DEMO_RANDOM_COUNT = 10

/**
 * Picks a random subset of the demo pool (Fisher–Yates partial shuffle).
 * Pass `rng` for deterministic results in tests; defaults to Math.random —
 * only runs once at contest creation, so no per-user stability needed.
 */
export function pickRandomDemoPets<T>(
  pets: readonly T[],
  count: number,
  rng: () => number = Math.random,
): T[] {
  const take = Math.max(0, Math.min(count, pets.length))
  const arr = [...pets]
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(rng() * (arr.length - i))
    const a = arr[i]
    const b = arr[j]
    if (a !== undefined && b !== undefined) {
      arr[i] = b
      arr[j] = a
    }
  }
  return arr.slice(0, take)
}

/** FNV-1a 32-bit string hash — seeds the per-user deck shuffle. */
function hash32(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Deterministic float in [0, 1) from a string. */
function hash01(str: string): number {
  return hash32(str) / 4294967296
}

/**
 * Builds the swipe deck order: real entries newest-first, mock/seed pets
 * interleaved at deterministic pseudo-random slots per (user, contest).
 *
 * Pure and stable: the order depends only on the card set + user + contest —
 * never on input array order or wall-clock — so re-running buildState after
 * every vote yields the same sequence with voted cards filtered out (the
 * client's optimistic queue.slice(1) stays in sync).
 */
export function computeSwipeQueue<
  T extends {id: string; seed: boolean; submittedAt: number},
>(cards: readonly T[], userId: string | undefined, contestId: string): T[] {
  const reals = cards
    .filter(c => !c.seed)
    .sort((a, b) => b.submittedAt - a.submittedAt || a.id.localeCompare(b.id))
  const seeds = cards
    .filter(c => c.seed)
    .map(c => ({
      card: c,
      rank: hash01(`${userId ?? 'anon'}|${contestId}|${c.id}`),
    }))
    .sort((a, b) => a.rank - b.rank || a.card.id.localeCompare(b.card.id))

  const n = reals.length
  const out: T[] = []
  let si = 0
  // Walk real slots 0..n; seeds with slot i are inserted before real i
  // (slot n = after every real). Ranks are ascending, so slots are too.
  for (let i = 0; i <= n; i++) {
    let next = seeds[si]
    while (next !== undefined && Math.floor(next.rank * (n + 1)) === i) {
      out.push(next.card)
      si++
      next = seeds[si]
    }
    const real = reals[i]
    if (real !== undefined) out.push(real)
  }
  let leftover = seeds[si]
  while (leftover !== undefined) {
    out.push(leftover.card)
    si++
    leftover = seeds[si]
  }
  return out
}
