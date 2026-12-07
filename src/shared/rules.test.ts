import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {
  buildEntryPostTitle,
  computeHotPct,
  computeRankScore,
  deriveTasteSummary,
  formatCountdown,
  parseAiModerationJson,
  parseImageDataUri,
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

  it('builds a feed post title for approved entries', () => {
    const title = buildEntryPostTitle(
      {
        name: 'Mochi',
        species: 'Dog',
        ownerName: 'Extreme-Location-733',
      },
      'PAW-001',
    )
    assert.equal(
      title,
      '🐾 Mochi (Dog) · PAW-001 entry by u/Extreme-Location-733',
    )

    const long = buildEntryPostTitle(
      {
        name: 'x'.repeat(300),
        species: 'Other',
        ownerName: 'someone',
      },
      'PAW-042',
    )
    assert.ok(long.length <= 300)
    assert.ok(long.endsWith('…'))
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
})
