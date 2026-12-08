import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {
  context,
  media,
  reddit,
  redis,
  scheduler,
  settings,
  type TaskRequest,
  type TaskResponse,
} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  CONTEST_DURATIONS,
  CONTEST_THEMES,
  type ContestState,
  type CreateContestReq,
  type CreateContestRsp,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type FlagPetReq,
  type ModeratePetReq,
  type PetCard,
  type PetEntry,
  type PrefsReq,
  type SubmitPetReq,
  type SwipeReq,
} from '../shared/api.ts'
import {
  buildEntryComment,
  computeSwipeQueue,
  isModDecision,
  isSpecies,
  isSpeciesFilter,
  isVoteKind,
  parseImageDataUri,
  sanitizePetImageUrl,
  shouldQuarantineFromAi,
} from '../shared/rules.ts'
import {
  type ContestMeta,
  dbAddMockPets,
  dbAddPet,
  dbCloseContest,
  dbCreateContest,
  dbFlagPet,
  dbGetActiveContest,
  dbGetAllPetCards,
  dbGetContest,
  dbGetPet,
  dbGetUserContestVotes,
  dbGetUserProfile,
  dbModeratePet,
  dbNextContestCode,
  dbNextPetId,
  dbRecordSwipe,
  dbSetActiveContest,
  dbSetPetCommentId,
  dbSetUserPreferredSpecies,
} from './db.ts'
import {checkPetImage} from './moderation.ts'
import {shouldHoldForFailure} from './moderation-policy.ts'
import {FUNNY_PETS} from './seed.ts'

type AnyRsp =
  | ContestState
  | CreateContestRsp
  | UiResponse
  | TriggerResponse
  | TaskResponse
  | ErrorRsp
  | {ok: true; state: ContestState; quarantined?: boolean; flagged?: boolean}
  | {canCreate: boolean; everyoneCanCreate: boolean}

const MAX_DEFAULT_PETS_PER_USER = 5
const TINY_IMAGE_DATA_URI =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAASABIAAD/4QCGRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAABZAAAAcAAAAEMDIyMKABAAMAAAABAAEAAKACAAQAAAABAAAAGKADAAQAAAABAAAADaQgAAIAAAAhAAAAXAAAAAA4ZDdjMDQ1MGYwNjYzYzEzMDAwMDAwMDAwMDAwMDAwMAAA/+0AOFBob3Rvc2hvcCAzLjAAOEJJTQQEAAAAAAAAOEJJTQQlAAAAAAAQ1B2M2Y8AsgTpgAmY7PhCfv/AABEIAA0AGAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2wBDAAICAgICAgMCAgMFAwMDBQYFBQUFBggGBgYGBggKCAgICAgICgoKCgoKCgoMDAwMDAwODg4ODg8PDw8PDw8PDw//2wBDAQICAgQEBAcEBAcQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/3QAEAAL/2gAMAwEAAhEDEQA/AP0o+Pnxc+H0/wAHr3WbDUYbwzh7eNAwWYNJGy7GVsOBnBII6YPpX5k3Hj1/hx4Z0vxN4J0K3vLjxXbPayakyZuNjhEZI5ChCKjMu0MeduWGK++h4FsvCPwd8TaVNcPq3m/aL1pLlVz5ojAyAoGOEA4xX5F3Xxfk8Q6ynhDSNDtdKtryWJ2JZ5wht3U/ux8mN+OdxbuPp8fmrqKSnJ9D6jK6UGpRSurnL6Zpun3+va7beMtajv8A+0Zrq6vGhbL3KL5k7IyImY2LZ5UEEjp6L/wjn7PX/QNu/wDvq4/+R6TxH4GbS/Gd14n03UpLa8klaXCIPKUupJCoxPGCRzmn/wBo+Lv+g2f/AAHi/wAKywGa4eMPeWt+1iswyqvOd4vS3Vn/2Q=='

function asSettingString(value: unknown, fallback: string): string {
  if (Array.isArray(value)) return String(value[0] ?? fallback)
  return typeof value === 'string' ? value : fallback
}

function formString(value: unknown): string {
  if (Array.isArray(value)) return String(value[0] ?? '')
  return typeof value === 'string' ? value : ''
}

async function readSetting<T>(name: string): Promise<T | undefined> {
  try {
    return await settings.get<T>(name)
  } catch (err) {
    console.warn(`[settings] could not read ${name}:`, err)
    return undefined
  }
}

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    const msg = `server error; ${err instanceof Error ? err.stack : err}`
    console.error(msg)
    writeJson<ErrorRsp>(
      500,
      {error: 'Something went wrong. Try again.', status: 500},
      rspMsg,
    )
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const endpoint = reqMsg.url?.slice(1).split('?')[0] as Endpoint
  const method = EndpointMethod[endpoint]

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.ContestState:
        rsp = await routeState()
        break
      case Endpoint.ContestSwipe:
        rsp = await routeSwipe(reqMsg)
        break
      case Endpoint.ContestSubmitPet:
        rsp = await routeSubmitPet(reqMsg)
        break
      case Endpoint.ContestFlag:
        rsp = await routeFlag(reqMsg)
        break
      case Endpoint.ContestModerate:
        rsp = await routeModerate(reqMsg)
        break
      case Endpoint.ContestPrefs:
        rsp = await routePrefs(reqMsg)
        break
      case Endpoint.ContestCreate:
        rsp = await routeCreate(reqMsg)
        break
      case Endpoint.ContestCanCreate:
        rsp = await routeCanCreate()
        break
      case Endpoint.ContestClose:
        rsp = await routeClose()
        break
      case Endpoint.OnMenuNewPost:
        rsp = await routeMenuNewPost()
        break
      case Endpoint.OnMenuPopulateMock:
        rsp = await routeMenuPopulateMock()
        break
      case Endpoint.OnFormCreateContest:
        rsp = await routeFormCreateContest(reqMsg)
        break
      case Endpoint.OnAppInstall:
        rsp = await routeAppInstall()
        break
      case Endpoint.OnCloseContestTask:
        rsp = await routeCloseContestTask(reqMsg)
        break
      case Endpoint.OnDailyContestTask:
        rsp = await routeDailyContestTask(reqMsg)
        break
      case Endpoint.OnMenuDailyNow:
        rsp = await routeMenuDailyNow()
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }
  writeJson<PartialJsonValue>('status' in rsp ? rsp.status : 200, rsp, rspMsg)
}

function sortLeaderboard(cards: PetCard[]): PetCard[] {
  return [...cards].sort(
    (a, b) =>
      b.rankScore - a.rankScore ||
      b.hotPct - a.hotPct ||
      b.totalVotes - a.totalVotes ||
      a.submittedAt - b.submittedAt,
  )
}

async function checkIsAdmin(
  userId: string | undefined,
  username: string | null,
  creatorId: string,
): Promise<boolean> {
  if (!userId) return false
  if (creatorId && userId === creatorId) return true
  if (!username || !context.subredditName) return false
  try {
    const mods = await reddit
      .getModerators({subredditName: context.subredditName, username})
      .all()
    return mods.length > 0
  } catch {
    return false
  }
}

async function ensureContestStatus(
  t3: string,
  meta: ContestMeta,
): Promise<ContestMeta> {
  const now = Date.now()
  if (meta.closedAt === 0 && meta.closesAt > 0 && now >= meta.closesAt) {
    const {cards} = await dbGetAllPetCards(t3)
    const approved = cards.filter(
      c => (c.moderation ?? 'approved') === 'approved',
    )
    const winner = sortLeaderboard(approved)[0]
    const winnerPetId = winner?.id ?? ''
    await dbCloseContest(t3, meta.closesAt, winnerPetId)
    return {...meta, closedAt: meta.closesAt, winnerPetId}
  }
  return meta
}

async function buildState(
  t3: string,
  rawMeta: ContestMeta,
): Promise<ContestState> {
  const meta = await ensureContestStatus(t3, rawMeta)
  const {userId} = context
  const username = userId ? ((await reddit.getCurrentUsername()) ?? null) : null
  const isAdmin = await checkIsAdmin(userId, username, meta.creatorId)
  const contestCreation = asSettingString(
    await readSetting('contestCreation'),
    'moderators',
  )
    .trim()
    .toLowerCase()
  const canCreateContest = contestCreation === 'everyone' || isAdmin

  const [{cards, totalVotes}, votesMap, viewer] = await Promise.all([
    dbGetAllPetCards(t3),
    userId
      ? dbGetUserContestVotes(t3, userId)
      : Promise.resolve({} as Record<string, string>),
    dbGetUserProfile(userId, username, meta.creatorId, isAdmin),
  ])

  const approvedCards = cards.filter(
    c => (c.moderation ?? 'approved') === 'approved',
  )
  const quarantinedAll = cards
    .filter(c => c.moderation === 'quarantined')
    .sort((a, b) => b.submittedAt - a.submittedAt)

  const leaderboard = sortLeaderboard(approvedCards)
  const closed = meta.closedAt > 0
  const winner =
    closed && leaderboard.length > 0
      ? (leaderboard.find(c => c.id === meta.winnerPetId) ??
        leaderboard[0] ??
        null)
      : null

  const filter = viewer.preferredSpecies
  // Order the FULL approved set first, then drop swiped/filtered cards —
  // so voting never re-ranks the remaining deck (keeps the client's
  // optimistic queue.slice(1) in sync with the server).
  const queue = computeSwipeQueue(approvedCards, userId, t3).filter(c => {
    if (votesMap[c.id]) return false
    if (filter !== 'all' && c.species !== filter) return false
    return true
  })

  const remainingMs =
    closed || meta.closesAt === 0 ? 0 : Math.max(0, meta.closesAt - Date.now())

  return {
    postId: t3,
    contestCode: meta.contestCode,
    subredditName: context.subredditName ?? '',
    title: meta.title,
    theme: meta.theme,
    creatorName: meta.creatorName,
    createdAt: meta.createdAt,
    closesAt: meta.closesAt,
    closedAt: meta.closedAt,
    closed,
    remainingMs,
    totalPets: approvedCards.length,
    totalVotes,
    quarantinedCount: quarantinedAll.length,
    queue,
    leaderboard,
    quarantined: isAdmin ? quarantinedAll : [],
    winner,
    canCreateContest,
    viewer,
  }
}

async function routeState(): Promise<ContestState | ErrorRsp> {
  const t3 = context.postId
  if (!t3) return {error: 'no post', status: 400}
  const meta = await dbGetContest(t3)
  if (!meta) return {error: 'This post is not a pet contest yet.', status: 404}
  return buildState(t3, meta)
}

async function routeSwipe(
  reqMsg: IncomingMessage,
): Promise<{ok: true; state: ContestState} | ErrorRsp> {
  const t3 = context.postId
  if (!t3) return {error: 'no post', status: 400}
  const rawMeta = await dbGetContest(t3)
  if (!rawMeta) return {error: 'Contest not found.', status: 404}
  const meta = await ensureContestStatus(t3, rawMeta)
  if (meta.closedAt > 0)
    return {
      error: 'This contest has closed! Check the final podium.',
      status: 409,
    }

  const userId = context.userId
  if (!userId)
    return {error: 'Log in to Reddit to swipe and log your taste.', status: 401}

  const req = await readJson<Partial<SwipeReq>>(reqMsg)
  if (typeof req.petId !== 'string' || !req.petId)
    return {error: 'Missing petId.', status: 400}
  if (!isVoteKind(req.vote))
    return {error: 'Vote must be hot, nope, or boop.', status: 400}

  const pet = await dbGetPet(t3, req.petId)
  if (!pet || (pet.moderation ?? 'approved') !== 'approved') {
    return {error: 'Pet entry is not active.', status: 404}
  }

  await dbRecordSwipe({
    t3,
    contestCode: meta.contestCode,
    subredditName: context.subredditName,
    userId,
    pet,
    vote: req.vote,
    now: Date.now(),
  })
  return {ok: true, state: await buildState(t3, meta)}
}

/**
 * Discussion comment under the contest post for an approved entry — never a
 * feed post (entries must not clutter the timeline). The photo rides along as
 * a markdown link: Reddit's comment API rejects embedded images.
 */
async function postEntryComment(
  t3: string,
  pet: PetEntry,
  contestCode: string,
): Promise<void> {
  if (pet.seed || pet.commentId) return
  const text = buildEntryComment(pet, contestCode)
  if (!text) return
  try {
    const comment = await reddit.submitComment({
      id: t3 as `t3_${string}`,
      text,
    })
    await dbSetPetCommentId(t3, pet.id, comment.id)
    console.log('[comment] posted', pet.id, comment.id)
  } catch (err) {
    console.warn('[comment] post failed', pet.id, err)
  }
}

async function deleteEntryComment(t3: string, pet: PetEntry): Promise<void> {
  if (!pet.commentId) return
  try {
    const comment = await reddit.getCommentById(pet.commentId as `t1_${string}`)
    await comment.delete()
    await dbSetPetCommentId(t3, pet.id, null)
    console.log('[comment] deleted', pet.id, pet.commentId)
  } catch (err) {
    console.warn('[comment] delete failed', pet.id, err)
  }
}

async function routeSubmitPet(
  reqMsg: IncomingMessage,
): Promise<{ok: true; quarantined: boolean; state: ContestState} | ErrorRsp> {
  const t3 = context.postId
  if (!t3) return {error: 'no post', status: 400}
  const rawMeta = await dbGetContest(t3)
  if (!rawMeta) return {error: 'Contest not found.', status: 404}
  const meta = await ensureContestStatus(t3, rawMeta)
  if (meta.closedAt > 0)
    return {error: 'Contest is closed for new entries.', status: 409}

  const userId = context.userId
  if (!userId)
    return {error: 'Log in to Reddit to enter your pet.', status: 401}

  const req = await readJson<Partial<SubmitPetReq>>(reqMsg)
  const name = typeof req.name === 'string' ? req.name.trim().slice(0, 36) : ''
  const tagline =
    typeof req.tagline === 'string' ? req.tagline.trim().slice(0, 90) : ''
  const species = isSpecies(req.species) ? req.species : null

  if (name.length < 2)
    return {error: 'Give your pet a name (2+ characters).', status: 400}
  if (!species) return {error: 'Pick a valid pet species.', status: 400}

  let imageUrl =
    typeof req.imageUrl === 'string' ? sanitizePetImageUrl(req.imageUrl) : null
  if (!imageUrl && typeof req.imageData === 'string' && req.imageData) {
    const info = parseImageDataUri(req.imageData)
    if (!info) {
      return {
        error: 'That photo format is not supported. Use JPEG, PNG, or WebP.',
        status: 400,
      }
    }
    if (info.bytes > 8 * 1024 * 1024) {
      return {
        error: 'That photo is still too large after compression.',
        status: 400,
      }
    }
    try {
      const asset = await media.upload({url: req.imageData, type: 'image'})
      console.log('[upload] media ok', asset.mediaUrl, info.bytes)
      imageUrl = sanitizePetImageUrl(asset.mediaUrl)
    } catch (err) {
      console.warn('[upload] media upload failed:', err)
      return {
        error: 'Could not upload the photo. Try the Reddit picker instead.',
        status: 502,
      }
    }
  }
  if (!imageUrl) return {error: 'Upload a valid pet photo.', status: 400}

  const maxPetsRaw = await readSetting<number>('maxPetsPerUser')
  const maxPets = Math.min(
    50,
    Math.max(1, Math.round(Number(maxPetsRaw) || MAX_DEFAULT_PETS_PER_USER)),
  )
  const cooldownRaw = await readSetting<number>('postCooldownMinutes')
  const cooldownMinutes = Math.min(
    1440,
    Math.max(0, Math.round(Number(cooldownRaw) || 0)),
  )

  const {cards} = await dbGetAllPetCards(t3)
  const mine = cards.filter(
    c => c.ownerId === userId && c.moderation !== 'removed',
  )
  if (mine.length >= maxPets) {
    return {error: `Max ${maxPets} pet entries per contest.`, status: 400}
  }
  if (cooldownMinutes > 0 && mine.length > 0) {
    const latest = Math.max(...mine.map(c => c.submittedAt))
    const waitMs = cooldownMinutes * 60_000 - (Date.now() - latest)
    if (waitMs > 0) {
      const mins = Math.ceil(waitMs / 60_000)
      return {
        error: `Please wait ${mins} more minute${mins === 1 ? '' : 's'} before submitting again.`,
        status: 429,
      }
    }
  }

  const aiResult = await checkPetImage({imageUrl, name, species})
  const aiVerdict = aiResult.verdict
  const quarantined = aiVerdict
    ? shouldQuarantineFromAi(aiVerdict)
    : shouldHoldForFailure(aiResult.failure)
  console.log('[moderation] submit decision', {
    petName: name,
    failure: aiResult.failure,
    isPet: aiVerdict?.isPet ?? null,
    nsfw: aiVerdict?.nsfw ?? null,
    quarantined,
  })

  const ownerName = (await reddit.getCurrentUsername()) ?? 'redditor'
  const petId = await dbNextPetId()
  const entry: PetEntry = {
    id: petId,
    name,
    species,
    tagline: tagline || `${species} · Ready for the crown`,
    imageUrl,
    ownerId: userId,
    ownerName,
    submittedAt: Date.now(),
    seed: false,
    moderation: quarantined ? 'quarantined' : 'approved',
    moderationReason: quarantined
      ? aiVerdict
        ? `AI rejected: ${aiVerdict.reason}`
        : 'Held: AI check unavailable'
      : undefined,
    aiVerdict,
  }
  await dbAddPet(t3, meta.contestCode, entry, context.subredditName)
  if (!quarantined) await postEntryComment(t3, entry, meta.contestCode)

  return {ok: true, quarantined, state: await buildState(t3, meta)}
}

async function routeFlag(
  reqMsg: IncomingMessage,
): Promise<{ok: true; flagged: boolean; state: ContestState} | ErrorRsp> {
  const t3 = context.postId
  if (!t3) return {error: 'no post', status: 400}
  const meta = await dbGetContest(t3)
  if (!meta) return {error: 'Contest not found.', status: 404}
  const userId = context.userId
  if (!userId) return {error: 'Log in to Reddit to flag entries.', status: 401}

  const req = await readJson<Partial<FlagPetReq>>(reqMsg)
  if (typeof req.petId !== 'string' || !req.petId)
    return {error: 'Missing petId.', status: 400}
  const reason =
    typeof req.reason === 'string'
      ? req.reason.trim().slice(0, 120)
      : 'Not a pet'

  const flagThresholdRaw = await readSetting<number>('autoQuarantineFlags')
  const flagThreshold = Math.min(
    50,
    Math.max(1, Math.round(Number(flagThresholdRaw) || 3)),
  )
  const {flagged, autoQuarantined} = await dbFlagPet(
    t3,
    req.petId,
    userId,
    reason,
    flagThreshold,
  )
  if (autoQuarantined) {
    const pet = await dbGetPet(t3, req.petId)
    if (pet) await deleteEntryComment(t3, pet)
  }
  return {ok: true, flagged, state: await buildState(t3, meta)}
}

async function routeModerate(
  reqMsg: IncomingMessage,
): Promise<{ok: true; state: ContestState} | ErrorRsp> {
  const t3 = context.postId
  if (!t3) return {error: 'no post', status: 400}
  const meta = await dbGetContest(t3)
  if (!meta) return {error: 'Contest not found.', status: 404}

  const userId = context.userId
  const username = userId ? ((await reddit.getCurrentUsername()) ?? null) : null
  const isAdmin = await checkIsAdmin(userId, username, meta.creatorId)
  if (!isAdmin)
    return {error: 'Subreddit moderators or contest creator only.', status: 403}

  const req = await readJson<Partial<ModeratePetReq>>(reqMsg)
  if (typeof req.petId !== 'string' || !req.petId)
    return {error: 'Missing petId.', status: 400}
  if (!isModDecision(req.decision))
    return {error: 'Invalid moderation decision.', status: 400}

  const ok = await dbModeratePet(t3, req.petId, req.decision, username ?? 'mod')
  if (!ok) return {error: 'Pet entry not found.', status: 404}

  const pet = await dbGetPet(t3, req.petId)
  if (pet) {
    if (req.decision === 'approve')
      await postEntryComment(t3, pet, meta.contestCode)
    else await deleteEntryComment(t3, pet)
  }

  return {ok: true, state: await buildState(t3, meta)}
}

async function routePrefs(
  reqMsg: IncomingMessage,
): Promise<{ok: true; state: ContestState} | ErrorRsp> {
  const t3 = context.postId
  if (!t3) return {error: 'no post', status: 400}
  const meta = await dbGetContest(t3)
  if (!meta) return {error: 'Contest not found.', status: 404}
  const userId = context.userId
  if (!userId) return {error: 'Log in to save preferences.', status: 401}

  const req = await readJson<Partial<PrefsReq>>(reqMsg)
  if (!isSpeciesFilter(req.preferredSpecies))
    return {error: 'Invalid species filter.', status: 400}
  await dbSetUserPreferredSpecies(userId, req.preferredSpecies)
  return {ok: true, state: await buildState(t3, meta)}
}

async function routeCanCreate(): Promise<{
  canCreate: boolean
  everyoneCanCreate: boolean
}> {
  const userId = context.userId
  const username = userId ? ((await reddit.getCurrentUsername()) ?? null) : null
  const isAdmin = await checkIsAdmin(userId, username ?? null, '')
  const contestCreation = asSettingString(
    await readSetting('contestCreation'),
    'moderators',
  )
  const everyoneCanCreate = contestCreation === 'everyone'
  return {canCreate: everyoneCanCreate || isAdmin, everyoneCanCreate}
}

async function routeCreate(
  reqMsg: IncomingMessage,
): Promise<CreateContestRsp | ErrorRsp> {
  const userId = context.userId
  if (!userId)
    return {error: 'Log in to Reddit to launch a contest.', status: 401}

  const contestCreation = asSettingString(
    await readSetting('contestCreation'),
    'moderators',
  )
    .trim()
    .toLowerCase()
  if (contestCreation === 'moderators') {
    const username = await reddit.getCurrentUsername()
    const isAdmin = await checkIsAdmin(userId, username ?? null, '')
    if (!isAdmin)
      return {error: 'Only moderators can launch contests.', status: 403}
  }

  const req = await readJson<Partial<CreateContestReq>>(reqMsg)
  const title =
    typeof req.title === 'string' ? req.title.trim().slice(0, 80) : ''
  const theme = (CONTEST_THEMES as readonly string[]).includes(req.theme ?? '')
    ? String(req.theme)
    : 'All Pets'
  const rawHours =
    typeof req.durationHours === 'number' && Number.isFinite(req.durationHours)
      ? req.durationHours
      : 48
  const durationHours =
    rawHours <= 0 ? 0 : Math.min(168, Math.max(1, Math.round(rawHours)))

  if (title.length < 4)
    return {error: 'Give the contest a title (4+ characters).', status: 400}
  return publishContest({title, theme, durationHours, pin: req.pin === true})
}

async function publishContest(input: {
  title: string
  theme: string
  durationHours: number
  pin?: boolean
  demoPets?: 'full' | 'random'
}): Promise<CreateContestRsp> {
  const contestCode = await dbNextContestCode()
  const creatorName = (await reddit.getCurrentUsername()) ?? 'furryfrens'
  const creatorId = context.userId ?? ''
  const now = Date.now()
  const closesAt =
    input.durationHours > 0 ? now + input.durationHours * 3600_000 : 0
  const durationLabel =
    input.durationHours > 0
      ? `${input.durationHours}H Pet Showdown`
      : 'Open Until Closed'
  const flairTemplateId = (
    (await readSetting<string>('contestPostFlairId')) ?? ''
  ).trim()
  const autoPin =
    input.pin ?? (await readSetting<boolean>('autoPinContestPosts')) ?? false

  const post = await reddit.submitCustomPost({
    title: `${contestCode} · ${input.title} (${durationLabel})`,
    subredditName: context.subredditName,
  })

  try {
    await post.approve()
  } catch (err) {
    console.warn('Could not approve contest post:', err)
  }
  console.log('[publish] contest post', {
    id: post.id,
    permalink: post.permalink,
    approved: post.approved,
    removed: post.removed,
    spam: post.spam,
  })

  if (flairTemplateId && context.subredditName) {
    try {
      await reddit.setPostFlair({
        subredditName: context.subredditName,
        postId: post.id,
        flairTemplateId,
      })
    } catch (err) {
      console.warn('Could not apply contest flair:', err)
    }
  }
  if (autoPin) {
    try {
      await post.sticky()
    } catch (err) {
      console.warn('Could not pin contest post:', err)
    }
  }

  await dbCreateContest(
    post.id,
    {
      contestCode,
      title: input.title,
      theme: input.theme,
      creatorId,
      creatorName,
      createdAt: now,
      closesAt,
      closedAt: 0,
      winnerPetId: '',
    },
    {demoPets: input.demoPets},
  )

  if (context.subredditId) {
    try {
      await dbSetActiveContest(context.subredditId, post.id)
    } catch (err) {
      console.warn('[publish] active-contest pointer set failed:', err)
    }
  }

  if (closesAt > 0) {
    try {
      await scheduler.runJob({
        name: 'close-contest',
        data: {postId: post.id},
        runAt: new Date(closesAt),
      })
    } catch (err) {
      console.warn(
        'scheduler.runJob failed (falling back to lazy close check):',
        err,
      )
    }
  }

  return {postUrl: post.url, contestCode}
}

async function finalizeAndAnnounce(
  t3: string,
  meta: ContestMeta,
  closedAt: number,
): Promise<ContestMeta> {
  if (meta.closedAt > 0) return meta
  const {cards} = await dbGetAllPetCards(t3)
  const approved = cards.filter(
    c => (c.moderation ?? 'approved') === 'approved',
  )
  const winner = sortLeaderboard(approved)[0]
  const winnerPetId = winner?.id ?? ''
  await dbCloseContest(t3, closedAt, winnerPetId)

  if (winner) {
    try {
      await reddit.submitComment({
        id: t3 as `t3_${string}`,
        text: `🏁 **${meta.contestCode} Contest Closed!**\n\n👑 **Winner:** ${winner.name} (${winner.species}) by u/${winner.ownerName}\n🔥 **Score:** ${winner.hotPct}% Hot · ${winner.boop} Super Boops · ${winner.totalVotes} total votes.`,
      })
    } catch (err) {
      console.warn('Could not post winner comment:', err)
    }
  }
  return {...meta, closedAt, winnerPetId}
}

async function routeClose(): Promise<
  {ok: true; state: ContestState} | ErrorRsp
> {
  const t3 = context.postId
  if (!t3) return {error: 'no post', status: 400}
  const meta = await dbGetContest(t3)
  if (!meta) return {error: 'Contest not found.', status: 404}
  const userId = context.userId
  const username = userId ? ((await reddit.getCurrentUsername()) ?? null) : null
  const isAdmin = await checkIsAdmin(userId, username, meta.creatorId)
  if (!isAdmin)
    return {
      error: 'Only a moderator or contest creator can close early.',
      status: 403,
    }
  const updated = await finalizeAndAnnounce(t3, meta, Date.now())
  return {ok: true, state: await buildState(t3, updated)}
}

async function routeCloseContestTask(
  reqMsg: IncomingMessage,
): Promise<TaskResponse | ErrorRsp> {
  const req = await readJson<TaskRequest<{postId?: string}>>(reqMsg)
  const postId = req.data?.postId
  if (!postId) return {}
  const meta = await dbGetContest(postId)
  if (meta && meta.closedAt === 0) {
    await finalizeAndAnnounce(postId, meta, Date.now())
  }
  return {}
}

/** Finds this subreddit's open contest: active pointer first, then a recent-posts scan. */
async function findOpenContestPost(): Promise<{
  postId: string
  meta: ContestMeta
} | null> {
  const subId = context.subredditId
  if (subId) {
    const pid = await dbGetActiveContest(subId)
    if (pid) {
      const m = await dbGetContest(pid)
      if (m && m.closedAt === 0) return {postId: pid, meta: m}
    }
  }
  const subName = context.subredditName
  if (!subName) return null
  try {
    const posts = await reddit
      .getNewPosts({subredditName: subName, limit: 25})
      .all()
    for (const p of posts) {
      const m = await dbGetContest(p.id)
      if (m && m.closedAt === 0) {
        if (subId) await dbSetActiveContest(subId, p.id)
        return {postId: p.id, meta: m}
      }
    }
  } catch (err) {
    console.warn('[daily] contest scan failed:', err)
  }
  return null
}

/**
 * Shared auto-daily core: if no contest is live, finalize an expired one and
 * open a fresh 24H Daily Challenge (demo seeding per the autoDailyDemo setting).
 * The cron checks autoDailyContest first; the menu bypasses that toggle.
 */
async function runAutoDaily(): Promise<{created: boolean; message: string}> {
  const open = await findOpenContestPost()
  const now = Date.now()
  if (open && (open.meta.closesAt === 0 || open.meta.closesAt > now)) {
    return {
      created: false,
      message: `${open.meta.contestCode} is still live — no new contest.`,
    }
  }
  if (open) {
    try {
      await finalizeAndAnnounce(open.postId, open.meta, now)
      console.log('[daily] finalized expired', open.meta.contestCode)
    } catch (err) {
      console.warn('[daily] finalize expired contest failed:', err)
    }
    const autoPin = (await readSetting<boolean>('autoPinContestPosts')) ?? false
    if (autoPin) {
      try {
        const prev = await reddit.getPostById(open.postId as `t3_${string}`)
        await prev.unsticky()
      } catch (err) {
        console.warn('[daily] unpin previous contest failed:', err)
      }
    }
  }
  const demoVal =
    formString(await readSetting<unknown>('autoDailyDemo')) || 'random'
  const demoPets =
    demoVal === 'off' ? undefined : demoVal === 'full' ? 'full' : 'random'
  const created = await publishContest({
    title: 'Daily Challenge',
    theme: 'All Pets',
    durationHours: 24,
    demoPets,
  })
  console.log('[daily] created', created.contestCode, created.postUrl)
  return {
    created: true,
    message: `🐾 Daily Challenge live — ${created.contestCode}`,
  }
}

/** devvit.json cron (00:00 UTC): runs only when autoDailyContest is on. */
async function routeDailyContestTask(
  reqMsg: IncomingMessage,
): Promise<TaskResponse | ErrorRsp> {
  try {
    await readJson<TaskRequest>(reqMsg)
  } catch {
    // body optional
  }
  const enabled = (await readSetting<boolean>('autoDailyContest')) ?? false
  if (!enabled) {
    console.log('[daily] skipped — autoDailyContest is off')
    return {}
  }
  try {
    const r = await runAutoDaily()
    console.log('[daily]', r.message)
  } catch (err) {
    console.warn('[daily] failed:', err)
  }
  return {}
}

/** Mod menu: run the auto-daily check right now (bypasses the enable toggle). */
async function routeMenuDailyNow(): Promise<UiResponse> {
  try {
    const r = await runAutoDaily()
    return {
      showToast: {
        text: r.message,
        appearance: r.created ? 'success' : 'neutral',
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      showToast: {text: `Auto-daily failed: ${msg}`, appearance: 'neutral'},
    }
  }
}

async function routeMenuPopulateMock(): Promise<UiResponse> {
  let t3 = context.postId
  if (!t3) {
    try {
      const posts = await reddit
        .getNewPosts({subredditName: context.subredditName, limit: 25})
        .all()
      for (const post of posts) {
        const contest = await dbGetContest(post.id)
        if (contest && contest.closedAt === 0) {
          t3 = post.id
          break
        }
      }
    } catch (err) {
      console.warn('[mock] find open contest failed:', err)
    }
  }
  if (!t3) {
    return {
      showToast: {
        text: 'No open contest found — open a contest post and use the menu there.',
        appearance: 'neutral',
      },
    }
  }
  const meta = await dbGetContest(t3)
  if (!meta)
    return {
      showToast: {
        text: 'This post is not a pet contest.',
        appearance: 'neutral',
      },
    }
  if (meta.closedAt > 0) {
    return {
      showToast: {
        text: 'Contest is closed — mock pets not added.',
        appearance: 'neutral',
      },
    }
  }

  const userId = context.userId
  const username = userId ? ((await reddit.getCurrentUsername()) ?? null) : null
  const isAdmin = await checkIsAdmin(userId, username ?? null, meta.creatorId)
  if (!isAdmin)
    return {showToast: {text: 'Moderators only.', appearance: 'neutral'}}

  const added = await dbAddMockPets(t3, FUNNY_PETS, Date.now())
  return {
    showToast: {
      text:
        added > 0
          ? `Added ${added} mock pets to ${meta.contestCode} 🐾`
          : 'Mock pets are already in this contest.',
      appearance: 'success',
    },
  }
}

async function routeMenuNewPost(): Promise<UiResponse> {
  const form: NonNullable<UiResponse['showForm']>['form'] = {
    title: 'Create a new pet contest',
    description:
      'Set a title, theme, duration, demo pets, and whether to pin the new post.',
    acceptLabel: 'Create contest',
    fields: [
      {
        name: 'title',
        label: 'Contest title',
        type: 'string',
        required: true,
        defaultValue: 'FurryFrens: Hot or Not Pets',
      },
      {
        name: 'theme',
        label: 'Theme',
        type: 'select',
        options: CONTEST_THEMES.map(theme => ({label: theme, value: theme})),
        defaultValue: ['All Pets'],
      },
      {
        name: 'durationHours',
        label: 'Duration',
        type: 'select',
        options: CONTEST_DURATIONS.map(duration => ({
          label: duration.label,
          value: String(duration.hours),
        })),
        defaultValue: ['48'],
      },
      {
        name: 'pin',
        label: 'Pin this contest post',
        type: 'boolean',
        defaultValue: false,
      },
      {
        name: 'demoPets',
        label: 'Demo pets',
        type: 'select',
        helpText:
          'Seed the contest with funny demo pets so there is always something to swipe. Random picks a different set of 10 each time.',
        options: [
          {label: 'Off (real submissions only)', value: 'off'},
          {label: 'Random (10 of 20)', value: 'random'},
          {label: 'Full (all 20)', value: 'full'},
        ],
        defaultValue: ['random'],
      },
    ],
  }
  return {showForm: {name: 'createContest', form}}
}

async function routeFormCreateContest(
  reqMsg: IncomingMessage,
): Promise<UiResponse> {
  const userId = context.userId
  const username = userId ? ((await reddit.getCurrentUsername()) ?? null) : null
  const isAdmin = await checkIsAdmin(userId, username ?? null, '')
  if (!isAdmin) {
    return {
      showToast: {
        text: 'Only moderators can create contests.',
        appearance: 'neutral',
      },
    }
  }

  const raw = await readJson<Record<string, unknown>>(reqMsg)
  const values =
    raw.values && typeof raw.values === 'object'
      ? (raw.values as Record<string, unknown>)
      : raw
  const title = formString(values.title).trim().slice(0, 80)
  const themeValue = formString(values.theme)
  const theme = (CONTEST_THEMES as readonly string[]).includes(themeValue)
    ? themeValue
    : 'All Pets'
  const rawHours = Number(formString(values.durationHours) || '48')
  const durationHours =
    rawHours <= 0 ? 0 : Math.min(168, Math.max(1, Math.round(rawHours)))
  const pin = values.pin === true || values.pin === 'true'
  const demoVal = formString(values.demoPets) || 'random'
  const demoPets =
    demoVal === 'off' ? undefined : demoVal === 'full' ? 'full' : 'random'

  if (title.length < 4) {
    return {
      showToast: {
        text: 'Give the contest a title (4+ characters).',
        appearance: 'neutral',
      },
    }
  }

  const created = await publishContest({
    title,
    theme,
    durationHours,
    pin,
    demoPets,
  })
  return {
    showToast: {
      text: `Contest live in r/${context.subredditName || created.contestCode}!`,
      appearance: 'success',
    },
    navigateTo: created.postUrl,
  }
}

async function routeAppInstall(): Promise<TriggerResponse> {
  const spikeKey = `spike:media-upload:v1:${context.subredditId}`
  try {
    if (!(await redis.get(spikeKey))) {
      const asset = await media.upload({
        url: TINY_IMAGE_DATA_URI,
        type: 'image',
      })
      console.log(
        '[spike] media.upload dataURI ok',
        asset.mediaUrl,
        'sanitized',
        sanitizePetImageUrl(asset.mediaUrl),
      )
      await redis.set(spikeKey, '1')
    }
  } catch (err) {
    console.warn('[spike] media.upload dataURI failed:', err)
  }

  // Uninstall wipes Redis (contest data) but leaves Reddit posts behind:
  // drop broken contest husks, obsolete entry posts and duplicate welcomes.
  let welcomeSeen = false
  const scanSub = context.subredditName
  if (scanSub) {
    try {
      const posts = await reddit
        .getNewPosts({subredditName: scanSub, limit: 25})
        .all()
      for (const p of posts) {
        if (p.authorName !== 'furryfrens') continue
        try {
          if (p.title.startsWith('🐾 FurryFrens installed')) {
            if (welcomeSeen) {
              await p.delete()
              console.log('[install] removed duplicate welcome', p.id)
            } else {
              welcomeSeen = true
            }
            continue
          }
          if (/· PAW-\d+ entry by u\//.test(p.title)) {
            await p.delete()
            console.log('[install] removed legacy entry post', p.id)
            continue
          }
          if (/^PAW-\d+ · /.test(p.title) && !(await dbGetContest(p.id))) {
            await p.delete()
            console.log('[install] removed broken contest post', p.id)
          }
        } catch (err) {
          console.warn('[install] could not clean', p.id, err)
        }
      }
    } catch (err) {
      console.warn('[install] cleanup scan failed:', err)
    }
  }

  // First contest: auto-daily (default on) opens a Daily Challenge when none
  // is live; with auto-daily off, fall back to the per-sub demo seed.
  try {
    const autoDaily = (await readSetting<boolean>('autoDailyContest')) ?? false
    if (autoDaily) {
      const r = await runAutoDaily()
      console.log('[install]', r.message)
    } else {
      const open = await findOpenContestPost()
      if (open) {
        console.log('[install] live contest exists; skipping demo seed')
      } else {
        const demoKey = `demo:contest:v1:${context.subredditId}`
        const sub = context.subredditName
        const demoSpec: {
          title: string
          durationHours: number
          demoPets: 'full' | 'random'
        } | null =
          sub === 'furryfrens_dev'
            ? {
                title: 'Weekly Floof Showdown',
                durationHours: 168,
                demoPets: 'random',
              }
            : sub === 'furryfrens'
              ? {
                  title: 'Daily Challenge',
                  durationHours: 24,
                  demoPets: 'random',
                }
              : null
        if (demoSpec && !(await redis.get(demoKey))) {
          const created = await publishContest({
            theme: 'All Pets',
            ...demoSpec,
          })
          console.log(
            '[demo] created contest',
            created.contestCode,
            created.postUrl,
          )
          await redis.set(demoKey, '1')
        }
      }
    }
  } catch (err) {
    console.warn('[install] contest seed failed:', err)
  }

  const installKey = `install:welcome:v2:${context.subredditId}`
  try {
    if (await redis.get(installKey)) {
      console.log('[install] already initialized; skipping')
      return {}
    }
  } catch (err) {
    console.warn('[install] redis check failed:', err)
  }

  const subredditName = context.subredditName
  if (!subredditName) return {}

  // Reinstall: a welcome post already exists on the sub — don't duplicate it.
  if (welcomeSeen) {
    try {
      await redis.set(installKey, '1')
    } catch (err) {
      console.warn('[install] redis set failed:', err)
    }
    console.log('[install] welcome already on the sub; skipping re-post')
    return {}
  }

  const contestCreation = asSettingString(
    await readSetting('contestCreation'),
    'moderators',
  )
  const everyoneCanCreate = contestCreation === 'everyone'
  const whoCreates =
    contestCreation === 'everyone'
      ? '🔓 Everyone can create contests. You can restrict this in the settings below.'
      : '🔐 Only moderators can create contests. You can allow everyone in the settings below.'

  let welcomePermalink: string | null = null
  try {
    const welcome = await reddit.submitCustomPost({
      subredditName,
      title: '🐾 FurryFrens installed — how to start your first pet contest',
      entry: 'welcome',
      postData: {welcome: true, everyoneCanCreate},
      textFallback: {
        text: 'FurryFrens is installed. Open this post to see how to start your first pet contest.',
      },
    })
    await welcome
      .approve()
      .catch(err => console.warn('[install] welcome approve failed:', err))
    welcomePermalink = welcome.permalink
    console.log('[install] welcome post', welcome.permalink)
  } catch (err) {
    console.warn('[install] welcome post failed:', err)
  }

  if (welcomePermalink) {
    try {
      await redis.set(installKey, '1')
    } catch (err) {
      console.warn('[install] redis set failed:', err)
    }
  }

  try {
    await reddit.modMail.createModInboxConversation({
      subredditId: context.subredditId,
      subject: '🐾 FurryFrens installed — start your first pet contest',
      bodyMarkdown: [
        '**FurryFrens is installed.**',
        '',
        welcomePermalink
          ? `Welcome post: https://www.reddit.com${welcomePermalink}`
          : 'Open the subreddit and look for the FurryFrens welcome post.',
        '',
        'To create a contest: mod menu → **[FurryFrens] Create a new contest**, or open a contest post → **Podium tab**.',
        '',
        whoCreates,
        '',
        'Settings: Mod Tools → Installed Apps → FurryFrens.',
      ].join('\n'),
    })
    console.log('[install] mod inbox notification created')
  } catch (err) {
    console.warn('[install] mod inbox notification failed:', err)
  }

  return {}
}

async function readJson<T>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  const text = `${Buffer.concat(chunks)}`
  return (text ? JSON.parse(text) : {}) as T
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}
