export const SPECIES = [
  'Dog',
  'Cat',
  'Bird',
  'Bunny',
  'Reptile',
  'Other',
] as const
export type Species = (typeof SPECIES)[number]

export const SPECIES_FILTERS = ['all', ...SPECIES] as const
export type SpeciesFilter = (typeof SPECIES_FILTERS)[number]

export const CONTEST_DURATIONS = [
  {hours: 1, label: '1H Blitz'},
  {hours: 24, label: '24 Hours'},
  {hours: 48, label: '48 Hours'},
  {hours: 72, label: '72 Hours'},
  {hours: 168, label: '7 Days'},
  {hours: 0, label: 'Until admin closes it'},
] as const

export const CONTEST_THEMES = [
  'All Pets',
  'Pure Chaos',
  'Certified Cozy',
  'Tiny Legends',
  'Dapper Paws',
] as const
export type ContestTheme = (typeof CONTEST_THEMES)[number]

export type VoteKind = 'hot' | 'nope' | 'boop'
export type ModerationStatus = 'approved' | 'quarantined' | 'removed'
export type ModDecision = 'approve' | 'remove' | 'quarantine'

export const Endpoint = {
  ContestState: 'api/contest/state',
  ContestSwipe: 'api/contest/swipe',
  ContestSubmitPet: 'api/contest/pet',
  ContestFlag: 'api/contest/flag',
  ContestModerate: 'api/contest/moderate',
  ContestPrefs: 'api/contest/prefs',
  ContestCreate: 'api/contest/create',
  ContestCanCreate: 'api/contest/can-create',
  ContestClose: 'api/contest/close',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnMenuPopulateMock: 'internal/on/menu/populate-mock',
  OnFormCreateContest: 'internal/on/form/create-contest',
  OnAppInstall: 'internal/on/app/install',
  OnCloseContestTask: 'internal/scheduler/close-contest',
  OnDailyContestTask: 'internal/scheduler/daily-contest',
  OnMenuDailyNow: 'internal/on/menu/daily-now',
} as const
export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]

export const EndpointMethod: Record<Endpoint, 'GET' | 'POST'> = {
  [Endpoint.ContestState]: 'GET',
  [Endpoint.ContestSwipe]: 'POST',
  [Endpoint.ContestSubmitPet]: 'POST',
  [Endpoint.ContestFlag]: 'POST',
  [Endpoint.ContestModerate]: 'POST',
  [Endpoint.ContestPrefs]: 'POST',
  [Endpoint.ContestCreate]: 'POST',
  [Endpoint.ContestCanCreate]: 'GET',
  [Endpoint.ContestClose]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnMenuPopulateMock]: 'POST',
  [Endpoint.OnFormCreateContest]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnCloseContestTask]: 'POST',
  [Endpoint.OnDailyContestTask]: 'POST',
  [Endpoint.OnMenuDailyNow]: 'POST',
}

export type AiVerdict = {
  isPet: boolean
  confidence: number
  nsfw: boolean
  reason: string
  model: string
  checkedAt: number
}

export type PetEntry = {
  id: string
  name: string
  species: Species
  tagline: string
  imageUrl: string
  ownerId: string
  ownerName: string
  submittedAt: number
  seed: boolean
  moderation?: ModerationStatus
  moderationReason?: string
  aiVerdict?: AiVerdict | null
  commentId?: string
}

export type PetStats = {
  hot: number
  nope: number
  boop: number
}

export type PetCard = PetEntry &
  PetStats & {
    totalVotes: number
    hotPct: number
    rankScore: number
    flagCount: number
  }

export type SwipeHistoryItem = {
  contestId: string
  contestCode: string
  subredditName?: string
  petId: string
  petName: string
  species: Species
  imageUrl: string
  ownerName: string
  vote: VoteKind
  at: number
}

export type SpeciesAffinity = {
  species: Species
  hot: number
  nope: number
  boop: number
  total: number
  hotPct: number
}

export type UserProfile = {
  loggedIn: boolean
  username: string | null
  isCreator: boolean
  isAdmin: boolean
  preferredSpecies: SpeciesFilter
  totalSwipes: number
  totalHot: number
  totalNope: number
  totalBoop: number
  hotRatePct: number
  streak: number
  vibeLabel: string
  topSpecies: Species | null
  affinities: SpeciesAffinity[]
  history: SwipeHistoryItem[]
  myPets: Array<{
    contestId: string
    contestCode: string
    subredditName?: string
    petId: string
    name: string
    species: Species
    imageUrl: string
    submittedAt: number
  }>
}

export type ContestState = {
  postId: string
  contestCode: string
  subredditName: string
  title: string
  theme: string
  creatorName: string
  createdAt: number
  closesAt: number
  closedAt: number
  closed: boolean
  remainingMs: number
  totalPets: number
  totalVotes: number
  quarantinedCount: number
  queue: PetCard[]
  leaderboard: PetCard[]
  quarantined: PetCard[]
  winner: PetCard | null
  canCreateContest: boolean
  viewer: UserProfile
}

export type SwipeReq = {
  petId: string
  vote: VoteKind
}

export type SubmitPetReq = {
  name: string
  species: Species
  tagline: string
  imageUrl?: string
  imageData?: string
}

export type FlagPetReq = {
  petId: string
  reason?: string
}

export type ModeratePetReq = {
  petId: string
  decision: ModDecision
}

export type PrefsReq = {
  preferredSpecies: SpeciesFilter
}

export type CreateContestReq = {
  title: string
  theme: string
  durationHours: number
  pin?: boolean
}

export type CreateContestRsp = {
  postUrl: string
  contestCode: string
}

export type ErrorRsp = {
  error: string
  status: number
}
