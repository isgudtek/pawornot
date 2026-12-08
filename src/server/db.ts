import {redis} from '@devvit/web/server'
import {
  type AiVerdict,
  type ModDecision,
  type ModerationStatus,
  type PetCard,
  type PetEntry,
  type PetStats,
  SPECIES,
  type Species,
  type SpeciesAffinity,
  type SpeciesFilter,
  type SwipeHistoryItem,
  type UserProfile,
  type VoteKind,
} from '../shared/api.ts'
import {
  computeHotPct,
  computeRankScore,
  DEMO_RANDOM_COUNT,
  deriveTasteSummary,
  isSpecies,
  isSpeciesFilter,
  isVoteKind,
  pickRandomDemoPets,
  utcDayKey,
} from '../shared/rules.ts'
import {FUNNY_PETS} from './seed.ts'

const contestKey = (t3: string) => `contest:${t3}`
const activeContestKey = (subId: string) => `contest:active:${subId}`
const petsKey = (t3: string) => `pets:${t3}`
const petCountsKey = (t3: string) => `petcounts:${t3}`
const petFlagsKey = (t3: string, petId: string) => `flags:${t3}:${petId}`
const userContestVotesKey = (t3: string, userId: string) =>
  `votes:${t3}:${userId}`
const userPrefsKey = (userId: string) => `user:prefs:${userId}`
const userHistoryKey = (userId: string) => `user:history:${userId}`
const userPetsKey = (userId: string) => `user:pets:${userId}`

const AUTO_QUARANTINE_FLAGS = 3

export type ContestMeta = {
  contestCode: string
  title: string
  theme: string
  creatorId: string
  creatorName: string
  createdAt: number
  closesAt: number
  closedAt: number
  winnerPetId: string
}

export async function dbNextContestCode(): Promise<string> {
  const n = await redis.incrBy('contest:seq', 1)
  return `PAW-${String(n).padStart(3, '0')}`
}

export async function dbNextPetId(): Promise<string> {
  const n = await redis.incrBy('pet:seq', 1)
  return `pet-${n}`
}

export async function dbGetContest(
  t3: string,
): Promise<ContestMeta | undefined> {
  const h = await redis.hGetAll(contestKey(t3))
  if (!h.contestCode) return undefined
  return {
    contestCode: h.contestCode,
    title: h.title ?? 'Pet Hot or Not',
    theme: h.theme ?? 'All Pets',
    creatorId: h.creatorId ?? '',
    creatorName: h.creatorName ?? 'anonymous',
    createdAt: Number(h.createdAt ?? 0),
    closesAt: Number(h.closesAt ?? 0),
    closedAt: Number(h.closedAt ?? 0),
    winnerPetId: h.winnerPetId ?? '',
  }
}

/** Latest contest created in this subreddit (pointer for the daily cron). */
export async function dbSetActiveContest(
  subId: string,
  postId: string,
): Promise<void> {
  await redis.set(activeContestKey(subId), postId)
}

export async function dbGetActiveContest(
  subId: string,
): Promise<string | null> {
  const v = await redis.get(activeContestKey(subId))
  return typeof v === 'string' && v ? v : null
}

export async function dbCreateContest(
  t3: string,
  meta: ContestMeta,
  opts?: {demoPets?: 'full' | 'random'},
): Promise<void> {
  await redis.hSet(contestKey(t3), {
    contestCode: meta.contestCode,
    title: meta.title,
    theme: meta.theme,
    creatorId: meta.creatorId,
    creatorName: meta.creatorName,
    createdAt: String(meta.createdAt),
    closesAt: String(meta.closesAt),
    closedAt: String(meta.closedAt),
    winnerPetId: meta.winnerPetId,
  })
  if (opts?.demoPets === 'full') {
    await dbAddMockPets(
      t3,
      FUNNY_PETS,
      meta.createdAt - FUNNY_PETS.length * 1000,
    )
  } else if (opts?.demoPets === 'random') {
    const picked = pickRandomDemoPets(FUNNY_PETS, DEMO_RANDOM_COUNT)
    await dbAddMockPets(t3, picked, meta.createdAt - picked.length * 1000)
  }
}

/** Adds mock contest pets that do not already exist; returns how many were added. */
export async function dbAddMockPets(
  t3: string,
  pets: Omit<PetEntry, 'submittedAt'>[],
  now: number,
): Promise<number> {
  const fields: Record<string, string> = {}
  let added = 0
  for (let i = 0; i < pets.length; i++) {
    const p = pets[i]
    if (!p) continue
    const existing = await redis.hGet(petsKey(t3), p.id)
    if (existing) continue
    const entry: PetEntry = {
      ...p,
      seed: false,
      moderation: 'approved',
      submittedAt: now + i,
    }
    fields[p.id] = JSON.stringify(entry)
    added++
  }
  if (added > 0) await redis.hSet(petsKey(t3), fields)
  return added
}

export async function dbCloseContest(
  t3: string,
  closedAt: number,
  winnerPetId: string,
): Promise<void> {
  await redis.hSet(contestKey(t3), {
    closedAt: String(closedAt),
    winnerPetId,
  })
}

function parsePetEntry(raw: string): PetEntry | undefined {
  const parsed = safeJson(raw)
  if (!parsed) return undefined
  const id = Reflect.get(parsed, 'id')
  const name = Reflect.get(parsed, 'name')
  const species = Reflect.get(parsed, 'species')
  const tagline = Reflect.get(parsed, 'tagline')
  const imageUrl = Reflect.get(parsed, 'imageUrl')
  const ownerId = Reflect.get(parsed, 'ownerId')
  const ownerName = Reflect.get(parsed, 'ownerName')
  const submittedAt = Reflect.get(parsed, 'submittedAt')
  const seed = Reflect.get(parsed, 'seed')
  const modRaw = Reflect.get(parsed, 'moderation')
  const modReason = Reflect.get(parsed, 'moderationReason')
  const aiVerdictRaw = Reflect.get(parsed, 'aiVerdict')
  const commentIdRaw = Reflect.get(parsed, 'commentId')
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    !isSpecies(species) ||
    typeof tagline !== 'string' ||
    typeof imageUrl !== 'string' ||
    typeof ownerId !== 'string' ||
    typeof ownerName !== 'string' ||
    typeof submittedAt !== 'number'
  ) {
    return undefined
  }
  const moderation: ModerationStatus =
    modRaw === 'quarantined' || modRaw === 'removed' || modRaw === 'approved'
      ? modRaw
      : 'approved'
  const aiVerdict =
    typeof aiVerdictRaw === 'object' && aiVerdictRaw !== null
      ? (aiVerdictRaw as AiVerdict)
      : null

  return {
    id,
    name,
    species,
    tagline,
    imageUrl,
    ownerId,
    ownerName,
    submittedAt,
    seed: Boolean(seed),
    moderation,
    moderationReason: typeof modReason === 'string' ? modReason : undefined,
    aiVerdict,
    commentId:
      typeof commentIdRaw === 'string' && commentIdRaw
        ? commentIdRaw
        : undefined,
  }
}

export async function dbGetAllPets(t3: string): Promise<PetEntry[]> {
  const raw = await redis.hGetAll(petsKey(t3))
  const pets: PetEntry[] = []
  for (const val of Object.values(raw)) {
    const entry = parsePetEntry(val)
    if (entry) pets.push(entry)
  }
  return pets
}

export async function dbGetPet(
  t3: string,
  petId: string,
): Promise<PetEntry | undefined> {
  const raw = await redis.hGet(petsKey(t3), petId)
  return raw ? parsePetEntry(raw) : undefined
}

export async function dbGetAllPetCards(
  t3: string,
): Promise<{cards: PetCard[]; totalVotes: number}> {
  const [entries, rawCounts] = await Promise.all([
    dbGetAllPets(t3),
    redis.hGetAll(petCountsKey(t3)),
  ])
  let totalVotes = 0
  const cards: PetCard[] = entries
    .filter(entry => !entry.seed)
    .map(entry => {
      const stats: PetStats = {
        hot: Number(rawCounts[`${entry.id}:hot`] ?? 0),
        nope: Number(rawCounts[`${entry.id}:nope`] ?? 0),
        boop: Number(rawCounts[`${entry.id}:boop`] ?? 0),
      }
      const flagCount = Number(rawCounts[`${entry.id}:flags`] ?? 0)
      const tv = stats.hot + stats.nope + stats.boop
      if ((entry.moderation ?? 'approved') === 'approved') {
        totalVotes += tv
      }
      return {
        ...entry,
        ...stats,
        totalVotes: tv,
        hotPct: computeHotPct(stats),
        rankScore: computeRankScore(stats),
        flagCount,
      }
    })
  return {cards, totalVotes}
}

export async function dbAddPet(
  t3: string,
  contestCode: string,
  entry: PetEntry,
  subredditName: string,
): Promise<void> {
  await redis.hSet(petsKey(t3), {[entry.id]: JSON.stringify(entry)})
  await redis.zAdd(userPetsKey(entry.ownerId), {
    member: JSON.stringify({
      contestId: t3,
      contestCode,
      subredditName,
      petId: entry.id,
      name: entry.name,
      species: entry.species,
      imageUrl: entry.imageUrl,
      submittedAt: entry.submittedAt,
    }),
    score: entry.submittedAt,
  })
  await redis.zRemRangeByRank(userPetsKey(entry.ownerId), 0, -51)
}

export async function dbModeratePet(
  t3: string,
  petId: string,
  decision: ModDecision,
  actorName: string,
): Promise<boolean> {
  const pet = await dbGetPet(t3, petId)
  if (!pet) return false
  const moderation: ModerationStatus =
    decision === 'approve'
      ? 'approved'
      : decision === 'remove'
        ? 'removed'
        : 'quarantined'
  const moderationReason =
    decision === 'approve'
      ? `Approved by u/${actorName}`
      : decision === 'remove'
        ? `Removed by u/${actorName}`
        : `Quarantined by u/${actorName}`
  const updated: PetEntry = {...pet, moderation, moderationReason}
  await redis.hSet(petsKey(t3), {[pet.id]: JSON.stringify(updated)})
  return true
}

export async function dbFlagPet(
  t3: string,
  petId: string,
  userId: string,
  reason: string,
  autoQuarantineFlags = AUTO_QUARANTINE_FLAGS,
): Promise<{flagged: boolean; autoQuarantined: boolean}> {
  const pet = await dbGetPet(t3, petId)
  if (!pet) return {flagged: false, autoQuarantined: false}

  const fKey = petFlagsKey(t3, petId)
  const existing = await redis.hGet(fKey, userId)
  if (existing) return {flagged: false, autoQuarantined: false}

  await redis.hSet(fKey, {[userId]: reason || 'Not a pet'})
  const totalFlags = await redis.hIncrBy(petCountsKey(t3), `${petId}:flags`, 1)

  let autoQuarantined = false
  if (
    totalFlags >= autoQuarantineFlags &&
    (pet.moderation ?? 'approved') === 'approved'
  ) {
    const updated: PetEntry = {
      ...pet,
      moderation: 'quarantined',
      moderationReason: `Community flagged (${totalFlags} reports)`,
    }
    await redis.hSet(petsKey(t3), {[pet.id]: JSON.stringify(updated)})
    autoQuarantined = true
  }
  return {flagged: true, autoQuarantined}
}

export async function dbSetPetCommentId(
  t3: string,
  petId: string,
  commentId: string | null,
): Promise<void> {
  const pet = await dbGetPet(t3, petId)
  if (!pet) return
  const updated: PetEntry = {...pet, commentId: commentId ?? undefined}
  await redis.hSet(petsKey(t3), {[pet.id]: JSON.stringify(updated)})
}

export async function dbGetUserContestVotes(
  t3: string,
  userId: string,
): Promise<Record<string, VoteKind>> {
  const h = await redis.hGetAll(userContestVotesKey(t3, userId))
  const out: Record<string, VoteKind> = {}
  for (const [petId, val] of Object.entries(h)) {
    const parsed = safeJson(val)
    const vote = parsed ? Reflect.get(parsed, 'vote') : undefined
    if (isVoteKind(vote)) out[petId] = vote
  }
  return out
}

export async function dbRecordSwipe(params: {
  t3: string
  contestCode: string
  subredditName: string
  userId: string
  pet: PetEntry
  vote: VoteKind
  now: number
}): Promise<void> {
  const {t3, contestCode, subredditName, userId, pet, vote, now} = params
  const voteKey = userContestVotesKey(t3, userId)
  const prevRaw = await redis.hGet(voteKey, pet.id)
  const prevParsed = prevRaw ? safeJson(prevRaw) : null
  const prevVoteRaw = prevParsed ? Reflect.get(prevParsed, 'vote') : undefined
  const prevVote: VoteKind | null = isVoteKind(prevVoteRaw) ? prevVoteRaw : null

  if (prevVote === vote) return

  if (prevVote) {
    await redis.hIncrBy(petCountsKey(t3), `${pet.id}:${prevVote}`, -1)
    await redis.hIncrBy(userPrefsKey(userId), voteField(prevVote), -1)
    await redis.hIncrBy(
      userPrefsKey(userId),
      speciesVoteField(pet.species, prevVote),
      -1,
    )
  } else {
    await redis.hIncrBy(userPrefsKey(userId), 'totalSwipes', 1)
  }

  await redis.hIncrBy(petCountsKey(t3), `${pet.id}:${vote}`, 1)
  await redis.hIncrBy(userPrefsKey(userId), voteField(vote), 1)
  await redis.hIncrBy(
    userPrefsKey(userId),
    speciesVoteField(pet.species, vote),
    1,
  )

  await redis.hSet(voteKey, {
    [pet.id]: JSON.stringify({vote, species: pet.species, at: now}),
  })

  const prefs = await redis.hGetAll(userPrefsKey(userId))
  const today = utcDayKey(now)
  const yesterday = utcDayKey(now - 86_400_000)
  const lastDay = prefs.lastDay ?? ''
  if (lastDay !== today) {
    const prevStreak = Number(prefs.streak ?? 0)
    const nextStreak = lastDay === yesterday ? prevStreak + 1 : 1
    await redis.hSet(userPrefsKey(userId), {
      lastDay: today,
      streak: String(nextStreak),
    })
  }

  const item: SwipeHistoryItem = {
    contestId: t3,
    contestCode,
    subredditName,
    petId: pet.id,
    petName: pet.name,
    species: pet.species,
    imageUrl: pet.imageUrl,
    ownerName: pet.ownerName,
    vote,
    at: now,
  }
  await redis.zAdd(userHistoryKey(userId), {
    member: JSON.stringify(item),
    score: now,
  })
  await redis.zRemRangeByRank(userHistoryKey(userId), 0, -151)
}

export async function dbSetUserPreferredSpecies(
  userId: string,
  preferredSpecies: SpeciesFilter,
): Promise<void> {
  await redis.hSet(userPrefsKey(userId), {preferredSpecies})
}

export async function dbGetUserProfile(
  userId: string | undefined,
  username: string | null,
  creatorId: string,
  isAdmin: boolean,
): Promise<UserProfile> {
  if (!userId) {
    return {
      loggedIn: false,
      username: null,
      isCreator: false,
      isAdmin: false,
      preferredSpecies: 'all',
      totalSwipes: 0,
      totalHot: 0,
      totalNope: 0,
      totalBoop: 0,
      hotRatePct: 0,
      streak: 0,
      vibeLabel: 'Log in to save taste & submit pets',
      topSpecies: null,
      affinities: SPECIES.map(species => ({
        species,
        hot: 0,
        nope: 0,
        boop: 0,
        total: 0,
        hotPct: 0,
      })),
      history: [],
      myPets: [],
    }
  }

  const [prefs, histRows, myPetRows] = await Promise.all([
    redis.hGetAll(userPrefsKey(userId)),
    redis.zRange(userHistoryKey(userId), 0, 29, {by: 'rank', reverse: true}),
    redis.zRange(userPetsKey(userId), 0, 19, {by: 'rank', reverse: true}),
  ])

  const totalSwipes = Math.max(0, Number(prefs.totalSwipes ?? 0))
  const totalHot = Math.max(0, Number(prefs.totalHot ?? 0))
  const totalNope = Math.max(0, Number(prefs.totalNope ?? 0))
  const totalBoop = Math.max(0, Number(prefs.totalBoop ?? 0))
  const streak = Math.max(0, Number(prefs.streak ?? 0))
  const preferredSpecies: SpeciesFilter = isSpeciesFilter(
    prefs.preferredSpecies,
  )
    ? prefs.preferredSpecies
    : 'all'

  const affinities: SpeciesAffinity[] = SPECIES.map(species => {
    const hot = Math.max(
      0,
      Number(prefs[speciesVoteField(species, 'hot')] ?? 0),
    )
    const nope = Math.max(
      0,
      Number(prefs[speciesVoteField(species, 'nope')] ?? 0),
    )
    const boop = Math.max(
      0,
      Number(prefs[speciesVoteField(species, 'boop')] ?? 0),
    )
    const total = hot + nope + boop
    return {
      species,
      hot,
      nope,
      boop,
      total,
      hotPct: computeHotPct({hot, nope, boop}),
    }
  })

  const {hotRatePct, topSpecies, vibeLabel} = deriveTasteSummary(
    totalSwipes,
    totalHot,
    totalBoop,
    affinities,
  )

  const history: SwipeHistoryItem[] = []
  for (const row of histRows) {
    const parsed = safeJson(row.member)
    if (!parsed) continue
    const contestId = Reflect.get(parsed, 'contestId')
    const contestCode = Reflect.get(parsed, 'contestCode')
    const petId = Reflect.get(parsed, 'petId')
    const petName = Reflect.get(parsed, 'petName')
    const species = Reflect.get(parsed, 'species')
    const imageUrl = Reflect.get(parsed, 'imageUrl')
    const ownerName = Reflect.get(parsed, 'ownerName')
    const vote = Reflect.get(parsed, 'vote')
    const at = Reflect.get(parsed, 'at')
    const subredditName = Reflect.get(parsed, 'subredditName')
    if (
      typeof contestId === 'string' &&
      typeof contestCode === 'string' &&
      typeof petId === 'string' &&
      typeof petName === 'string' &&
      isSpecies(species) &&
      typeof imageUrl === 'string' &&
      typeof ownerName === 'string' &&
      isVoteKind(vote) &&
      typeof at === 'number'
    ) {
      history.push({
        contestId,
        contestCode,
        petId,
        petName,
        species,
        imageUrl,
        ownerName,
        vote,
        at,
        subredditName:
          typeof subredditName === 'string' ? subredditName : undefined,
      })
    }
  }

  const myPets: UserProfile['myPets'] = []
  for (const row of myPetRows) {
    const parsed = safeJson(row.member)
    if (!parsed) continue
    const contestId = Reflect.get(parsed, 'contestId')
    const contestCode = Reflect.get(parsed, 'contestCode')
    const petId = Reflect.get(parsed, 'petId')
    const name = Reflect.get(parsed, 'name')
    const species = Reflect.get(parsed, 'species')
    const imageUrl = Reflect.get(parsed, 'imageUrl')
    const submittedAt = Reflect.get(parsed, 'submittedAt')
    const subredditName = Reflect.get(parsed, 'subredditName')
    if (
      typeof contestId === 'string' &&
      typeof contestCode === 'string' &&
      typeof petId === 'string' &&
      typeof name === 'string' &&
      isSpecies(species) &&
      typeof imageUrl === 'string' &&
      typeof submittedAt === 'number'
    ) {
      myPets.push({
        contestId,
        contestCode,
        petId,
        name,
        species,
        imageUrl,
        submittedAt,
        subredditName:
          typeof subredditName === 'string' ? subredditName : undefined,
      })
    }
  }

  return {
    loggedIn: Boolean(username),
    username,
    isCreator: Boolean(userId) && userId === creatorId,
    isAdmin,
    preferredSpecies,
    totalSwipes,
    totalHot,
    totalNope,
    totalBoop,
    hotRatePct,
    streak,
    vibeLabel,
    topSpecies,
    affinities,
    history,
    myPets,
  }
}

function voteField(vote: VoteKind): string {
  return vote === 'hot'
    ? 'totalHot'
    : vote === 'nope'
      ? 'totalNope'
      : 'totalBoop'
}

function speciesVoteField(species: Species, vote: VoteKind): string {
  return `sp:${species}:${vote}`
}

function safeJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}
