import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {
  buildEntryComment,
  computeHotPct,
  computeRankScore,
  computeSwipeQueue,
  DEMO_RANDOM_COUNT,
  deriveTasteSummary,
  formatCountdown,
  parseAiModerationJson,
  parseImageDataUri,
  pickRandomDemoPets,
  sanitizePetImageUrl,
  shouldQuarantineFromAi,
} from './rules.ts'

describe('furryfrens rules', () => {
  it('computes weighted rank score and hot percentage', () => {
    assert.equal(computeRankScore({hot: 4, boop: 2, nope: 2}), 9)
    assert.equal(computeHotPct({hot: 4, boop: 2, nope: 2}), 75)
    assert.equal(computeHotPct({hot: 0, boop: 0, nope: 0}), 0)
  })

  it('sanitizes pet image URLs to Reddit CDN or local placeholder assets', () => {
    assert.equal(
      sanitizePetImageUrl('pets/placeholder.jpg'),
      'pets/placeholder.jpg',
    )
    assert.equal(
      sanitizePetImageUrl('https://i.redd.it/abc123.jpg'),
      'https://i.redd.it/abc123.jpg',
    )
    assert.equal(
      sanitizePetImageUrl('https://preview.redd.it/xyz.png?width=640'),
      'https://preview.redd.it/xyz.png?width=640',
    )
    assert.equal(sanitizePetImageUrl('https://evil.example.com/pic.jpg'), null)
    assert.equal(sanitizePetImageUrl('javascript:alert(1)'), null)
  })

  it('parses AI JSON verdicts and quarantines every non-pet', () => {
    const fenced =
      '```json\n{"isPet": false, "confidence": 0.94, "reason": "Coffee mug on a desk"}\n```'
    const verdict = parseAiModerationJson(fenced)
    assert.ok(verdict)
    assert.equal(verdict.isPet, false)
    assert.equal(verdict.confidence, 0.94)
    assert.equal(shouldQuarantineFromAi(verdict), true)

    const lowConf = parseAiModerationJson(
      '{"isPet": false, "confidence": 0.4, "reason": "Blurry"}',
    )
    assert.ok(lowConf)
    assert.equal(shouldQuarantineFromAi(lowConf), true)

    const pet = parseAiModerationJson(
      '{"isPet": true, "confidence": 0.9, "nsfw": false, "reason": "A dog"}',
    )
    assert.ok(pet)
    assert.equal(shouldQuarantineFromAi(pet), false)

    const nsfwPet = parseAiModerationJson(
      '{"isPet": true, "confidence": 0.99, "nsfw": true, "reason": "Explicit scene with an animal"}',
    )
    assert.ok(nsfwPet)
    assert.equal(nsfwPet.nsfw, true)
    assert.equal(shouldQuarantineFromAi(nsfwPet), true)
  })

  it('builds an entry discussion comment with a photo link', () => {
    const text = buildEntryComment(
      {
        name: 'Mochi',
        species: 'Dog',
        tagline: 'Professional sock thief',
        imageUrl: 'https://i.redd.it/abc123.jpg',
        ownerName: 'Extreme-Location-733',
      },
      'PAW-001',
    )
    assert.ok(text)
    assert.match(text, /### 🐾 Mochi · Dog · PAW-001/)
    assert.match(text, /\*\*u\/Extreme-Location-733\*\* entered this pet/)
    assert.match(
      text,
      /\[📷 open photo\]\(https:\/\/i\.redd\.it\/abc123\.jpg\)/,
    )
    assert.ok(
      !text.includes('!['),
      'never embed images — Reddit rejects media in comment bodies',
    )
    assert.match(text, /Professional sock thief/)
    assert.match(text, /Reply here to discuss this pet/)

    // non-https (local placeholder assets) → no comment
    const relative = buildEntryComment(
      {
        name: 'Mochi',
        species: 'Dog',
        tagline: '',
        imageUrl: 'pets/mochi.svg',
        ownerName: 'someone',
      },
      'PAW-001',
    )
    assert.equal(relative, null)
  })

  it('parses compressed inline image data URIs', () => {
    const ok = parseImageDataUri('data:image/jpeg;base64,AAAA')
    assert.ok(ok)
    assert.equal(ok.mime, 'image/jpeg')
    assert.equal(ok.bytes, 3)
    assert.equal(
      parseImageDataUri('data:image/png;base64,AAAA')?.mime,
      'image/png',
    )
    assert.equal(parseImageDataUri('data:image/png;base64,AAAA')?.bytes, 3)
    assert.equal(parseImageDataUri('data:image/svg+xml;base64,AAAA'), null)
    assert.equal(parseImageDataUri('data:text/plain;base64,AAAA'), null)
    assert.equal(parseImageDataUri('not-a-data-uri'), null)
  })

  it('formats contest countdown strings cleanly', () => {
    assert.equal(formatCountdown(0), 'CLOSED')
    assert.equal(formatCountdown(-500), 'CLOSED')
    assert.equal(formatCountdown(25 * 3600_000 + 1000), '1d 1h')
    assert.equal(formatCountdown(3 * 3600_000 + 7 * 60_000), '3h 07m')
    assert.equal(formatCountdown(12 * 60_000 + 5000), '12m 05s')
  })

  it('derives taste profile summary from user swipe history', () => {
    const empty = deriveTasteSummary(0, 0, 0, [])
    assert.equal(empty.topSpecies, null)
    assert.equal(empty.hotRatePct, 0)

    const catFan = deriveTasteSummary(10, 8, 1, [
      {species: 'Cat', hot: 6, boop: 1, nope: 0, total: 7, hotPct: 100},
      {species: 'Dog', hot: 2, boop: 0, nope: 1, total: 3, hotPct: 67},
    ])
    assert.equal(catFan.topSpecies, 'Cat')
    assert.equal(catFan.hotRatePct, 90)
    assert.equal(catFan.vibeLabel, 'Unstoppable Cat Stan')
  })

  it('orders the swipe queue with reals newest-first and seeds interleaved', () => {
    const mk = (id: string, seed: boolean, submittedAt: number) => ({
      id,
      seed,
      submittedAt,
    })
    const cards = [
      mk('real-3', false, 300),
      mk('seed-b', true, 10),
      mk('real-1', false, 100),
      mk('seed-a', true, 20),
      mk('real-2', false, 200),
      mk('seed-c', true, 30),
      mk('seed-d', true, 40),
    ]

    const q = computeSwipeQueue(cards, 'user-1', 't3_abc')
    assert.equal(q.length, 7)
    // same set of ids, no dupes
    assert.deepEqual([...q].map(c => c.id).sort(), cards.map(c => c.id).sort())
    // reals keep newest-first relative order
    const realIds = q.filter(c => !c.seed).map(c => c.id)
    assert.deepEqual(realIds, ['real-3', 'real-2', 'real-1'])
    // seeds are interleaved: at least one seed before the last real
    const lastRealIdx = q.map(c => c.seed).lastIndexOf(false)
    assert.ok(
      q.slice(0, lastRealIdx).some(c => c.seed),
      'a seed should appear before the final real card',
    )
    // …and at least one real before the final seed (seeds not all trailing)
    const lastSeedIdx = q.map(c => c.seed).lastIndexOf(true)
    assert.ok(
      lastSeedIdx < q.length - 1,
      'seeds should not all sit at the very end',
    )
  })

  it('keeps the swipe queue deterministic per user and different across users', () => {
    const mk = (id: string, seed: boolean, submittedAt: number) => ({
      id,
      seed,
      submittedAt,
    })
    const cards = [
      mk('real-1', false, 100),
      mk('real-2', false, 200),
      mk('seed-1', true, 10),
      mk('seed-2', true, 20),
      mk('seed-3', true, 30),
      mk('seed-4', true, 40),
      mk('seed-5', true, 50),
    ]

    const a = computeSwipeQueue(cards, 'user-1', 't3_abc')
    const b = computeSwipeQueue([...cards].reverse(), 'user-1', 't3_abc')
    // identical order regardless of input array order
    assert.deepEqual(
      a.map(c => c.id),
      b.map(c => c.id),
    )
    // same user + contest on a later call → same order (mid-deck stability)
    const c = computeSwipeQueue(cards, 'user-1', 't3_abc')
    assert.deepEqual(
      a.map(x => x.id),
      c.map(x => x.id),
    )
    // a different user gets a different interleaving
    const other = computeSwipeQueue(cards, 'user-2', 't3_abc')
    assert.notDeepEqual(
      a.map(x => x.id),
      other.map(x => x.id),
    )
    // logged-out viewers share one deterministic order
    const anon1 = computeSwipeQueue(cards, undefined, 't3_abc')
    const anon2 = computeSwipeQueue(cards, undefined, 't3_abc')
    assert.deepEqual(
      anon1.map(x => x.id),
      anon2.map(x => x.id),
    )
  })

  it('keeps real-only queues newest-first and handles empty input', () => {
    const mk = (id: string, submittedAt: number) => ({
      id,
      seed: false,
      submittedAt,
    })
    const reals = [mk('r-1', 100), mk('r-2', 300), mk('r-3', 200)]
    const q = computeSwipeQueue(reals, 'user-1', 't3_abc')
    assert.deepEqual(
      q.map(c => c.id),
      ['r-2', 'r-3', 'r-1'],
    )
    assert.deepEqual(computeSwipeQueue([], 'user-1', 't3_abc'), [])
  })

  it('picks a random demo subset', () => {
    const pets = Array.from({length: 20}, (_, i) => ({id: `p-${i}`}))

    const picked = pickRandomDemoPets(pets, DEMO_RANDOM_COUNT)
    assert.equal(picked.length, 10)
    const ids = new Set(picked.map(p => p.id))
    assert.equal(ids.size, 10, 'no duplicate pets')
    for (const id of ids) {
      assert.ok(
        pets.some(p => p.id === id),
        `${id} must come from the pool`,
      )
    }

    // deterministic with an injected rng (all zeros → no swaps → first N)
    const zeroRng = () => 0
    const a = pickRandomDemoPets(pets, 5, zeroRng)
    const b = pickRandomDemoPets(pets, 5, zeroRng)
    assert.deepEqual(
      a.map(p => p.id),
      b.map(p => p.id),
    )
    assert.deepEqual(
      a.map(p => p.id),
      ['p-0', 'p-1', 'p-2', 'p-3', 'p-4'],
    )

    // edge cases
    assert.equal(
      pickRandomDemoPets(pets, 50).length,
      20,
      'count clamps to pool',
    )
    assert.equal(pickRandomDemoPets([], 5).length, 0)
    assert.equal(pickRandomDemoPets(pets, 0).length, 0)
  })
})
