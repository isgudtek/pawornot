import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {
  backoffDelayMs,
  classifyHttpStatus,
  guessMimeType,
  isRetryableStatus,
  shouldHoldForFailure,
} from './moderation-policy.ts'

describe('moderation policy', () => {
  it('retries transient statuses and not permanent ones', () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      assert.equal(
        isRetryableStatus(status),
        true,
        `expected ${status} to retry`,
      )
    }
    for (const status of [200, 400, 401, 403, 404, 422]) {
      assert.equal(
        isRetryableStatus(status),
        false,
        `expected ${status} not to retry`,
      )
    }
  })

  it('classifies expired-key failures separately from outages', () => {
    assert.equal(classifyHttpStatus(401), 'auth')
    assert.equal(classifyHttpStatus(403), 'auth')
    assert.equal(classifyHttpStatus(503), 'transient')
    assert.equal(classifyHttpStatus(400), 'transient')
  })

  it('holds every failure except an expired key', () => {
    assert.equal(shouldHoldForFailure('transient'), true)
    assert.equal(shouldHoldForFailure('none'), true)
    assert.equal(shouldHoldForFailure('auth'), false)
  })

  it('guesses image mime types from the URL', () => {
    assert.equal(guessMimeType('https://i.redd.it/abc.png'), 'image/png')
    assert.equal(
      guessMimeType('https://i.redd.it/abc.gif?width=1'),
      'image/gif',
    )
    assert.equal(
      guessMimeType('https://preview.redd.it/abc.webp'),
      'image/webp',
    )
    assert.equal(guessMimeType('https://i.redd.it/abc'), 'image/jpeg')
  })

  it('backs off further after the first retry', () => {
    assert.equal(backoffDelayMs(1), 700)
    assert.equal(backoffDelayMs(2), 1500)
    assert.equal(backoffDelayMs(3), 1500)
  })
})
