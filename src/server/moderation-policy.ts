export type ModerationFailure = 'none' | 'transient' | 'auth'

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504])

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status)
}

/**
 * 401/403 mean the key is expired or invalid, so the caller may allow the post.
 * Everything else is treated as an outage and held for moderator review.
 */
export function classifyHttpStatus(status: number): ModerationFailure {
  return status === 401 || status === 403 ? 'auth' : 'transient'
}

export function shouldHoldForFailure(failure: ModerationFailure): boolean {
  return failure !== 'auth'
}

export function guessMimeType(url: string): string {
  try {
    const ext = new URL(url).pathname.split('.').pop()?.toLowerCase()
    if (ext === 'png') return 'image/png'
    if (ext === 'gif') return 'image/gif'
    if (ext === 'webp') return 'image/webp'
  } catch {
    // Malformed URL; fall through to the JPEG default.
  }
  return 'image/jpeg'
}

export function backoffDelayMs(attempt: number): number {
  return attempt <= 1 ? 700 : 1500
}
