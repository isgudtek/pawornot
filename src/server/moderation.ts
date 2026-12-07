import {settings} from '@devvit/web/server'
import type {AiVerdict} from '../shared/api.ts'
import {parseAiModerationJson} from '../shared/rules.ts'
import {
  backoffDelayMs,
  classifyHttpStatus,
  guessMimeType,
  isRetryableStatus,
  type ModerationFailure,
} from './moderation-policy.ts'

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash'
const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite'
const PRIMARY_ATTEMPTS = 3
const FALLBACK_ATTEMPTS = 2
const ATTEMPT_TIMEOUT_MS = 7000
const TOTAL_BUDGET_MS = 14000
const IMAGE_FETCH_TIMEOUT_MS = 5000

export type ModerationResult = {
  verdict: AiVerdict | null
  failure: ModerationFailure
}

type ImagePart =
  | {inline_data: {mime_type: string; data: string}}
  | {file_data: {mime_type: string; file_uri: string}}

type AttemptOutcome =
  | {kind: 'ok'; verdict: AiVerdict}
  | {kind: 'retry'; detail: string}
  | {kind: 'auth'; detail: string}
  | {kind: 'hold'; detail: string}

const SYSTEM_PROMPT =
  'You are a strict pet-contest image moderator. Respond ONLY with valid JSON: {"isPet": boolean, "confidence": number, "nsfw": boolean, "reason": string}. Set isPet=true ONLY if the image clearly features a real or drawn animal that could be a pet, including dogs, cats, birds, rabbits/bunnies, reptiles, fish, hamsters, guinea pigs, ferrets, horses, or any other animal. Set isPet=false for anything else: humans without a pet, memes, text screenshots, cars, objects, food, spam, and especially any nudity, sexual content, gore, or NSFW imagery. Set nsfw=true for any nudity, sexual content, gore, or other NSFW imagery. If NSFW content is present, set nsfw=true and always set isPet=false even if an animal is also visible.'

function userPrompt(input: {name: string; species: string}): string {
  return `Contest entry claimed as "${input.name}" (${input.species}). Is there a pet in this image? Return JSON only.`
}

async function readSetting<T>(name: string): Promise<T | undefined> {
  try {
    return await settings.get<T>(name)
  } catch (err) {
    console.warn(`[moderation] settings ${name} failed:`, err)
    return undefined
  }
}

/**
 * Checks whether a submitted image shows a pet using the free-tier Gemini
 * vision API. Returns a verdict, or a failure kind the caller uses to decide
 * whether to hold the upload (transient/unknown) or allow it (expired key).
 */
export async function checkPetImage(input: {
  imageUrl: string
  name: string
  species: string
}): Promise<ModerationResult> {
  if (!input.imageUrl.startsWith('https://'))
    return {verdict: null, failure: 'transient'}

  const apiKey = (await readSetting<string>('geminiApiKey'))?.trim()
  if (!apiKey) {
    console.warn('[moderation] gemini key missing; allowing upload')
    return {verdict: null, failure: 'auth'}
  }

  const primaryModel =
    (await readSetting<string>('geminiModel'))?.trim() || DEFAULT_GEMINI_MODEL
  const fallbackModel =
    (await readSetting<string>('geminiFallbackModel'))?.trim() ||
    DEFAULT_GEMINI_FALLBACK_MODEL
  const deadline = Date.now() + TOTAL_BUDGET_MS
  const imagePart = await buildImagePart(input.imageUrl, deadline)

  let result = await queryGeminiWithRetries(
    apiKey,
    primaryModel,
    input,
    imagePart,
    PRIMARY_ATTEMPTS,
    deadline,
  )
  if (
    result.failure === 'transient' &&
    fallbackModel &&
    fallbackModel !== primaryModel
  ) {
    console.warn(
      `[moderation] gemini ${primaryModel} exhausted; trying fallback ${fallbackModel}`,
    )
    result = await queryGeminiWithRetries(
      apiKey,
      fallbackModel,
      input,
      imagePart,
      FALLBACK_ATTEMPTS,
      deadline,
    )
  }
  return result
}

async function buildImagePart(
  imageUrl: string,
  deadline: number,
): Promise<ImagePart> {
  const remaining = deadline - Date.now()
  if (remaining <= 1000) {
    return {file_data: {mime_type: guessMimeType(imageUrl), file_uri: imageUrl}}
  }
  try {
    const res = await fetch(imageUrl, {
      signal: AbortSignal.timeout(Math.min(IMAGE_FETCH_TIMEOUT_MS, remaining)),
    })
    if (!res.ok) throw new Error(`image HTTP ${res.status}`)
    const contentType =
      res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg'
    const data = Buffer.from(await res.arrayBuffer()).toString('base64')
    return {inline_data: {mime_type: contentType, data}}
  } catch (err) {
    console.warn(
      '[moderation] gemini image download failed, using file_uri:',
      err,
    )
    return {file_data: {mime_type: guessMimeType(imageUrl), file_uri: imageUrl}}
  }
}

async function queryGeminiWithRetries(
  apiKey: string,
  model: string,
  input: {name: string; species: string},
  imagePart: ImagePart,
  attempts: number,
  deadline: number,
): Promise<ModerationResult> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const remaining = deadline - Date.now()
    if (remaining <= 1500) {
      console.warn(
        `[moderation] gemini ${model} budget exhausted before attempt ${attempt}`,
      )
      return {verdict: null, failure: 'transient'}
    }
    const timeout = Math.min(ATTEMPT_TIMEOUT_MS, remaining)
    const outcome = await queryGeminiOnce(
      apiKey,
      model,
      input,
      imagePart,
      timeout,
    )
    if (outcome.kind === 'ok')
      return {verdict: outcome.verdict, failure: 'none'}
    if (outcome.kind === 'auth') {
      console.warn(
        `[moderation] gemini ${model} auth failure (${outcome.detail})`,
      )
      return {verdict: null, failure: 'auth'}
    }
    if (outcome.kind === 'hold') {
      console.warn(
        `[moderation] gemini ${model} non-retryable (${outcome.detail})`,
      )
      return {verdict: null, failure: 'transient'}
    }
    if (attempt >= attempts) {
      console.warn(
        `[moderation] gemini ${model} attempt ${attempt}/${attempts} failed (${outcome.detail}); giving up`,
      )
      return {verdict: null, failure: 'transient'}
    }
    const delay = backoffDelayMs(attempt)
    if (deadline - Date.now() <= delay + 1500) {
      console.warn(
        `[moderation] gemini ${model} out of budget after ${outcome.detail}`,
      )
      return {verdict: null, failure: 'transient'}
    }
    console.warn(
      `[moderation] gemini ${model} attempt ${attempt}/${attempts} failed (${outcome.detail}); retrying in ${delay}ms`,
    )
    await sleep(delay)
  }
  return {verdict: null, failure: 'transient'}
}

async function queryGeminiOnce(
  apiKey: string,
  model: string,
  input: {name: string; species: string},
  imagePart: ImagePart,
  timeoutMs: number,
): Promise<AttemptOutcome> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        systemInstruction: {parts: [{text: SYSTEM_PROMPT}]},
        contents: [
          {
            role: 'user',
            parts: [{text: userPrompt(input)}, imagePart],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 512,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              isPet: {type: 'BOOLEAN'},
              confidence: {type: 'NUMBER'},
              nsfw: {type: 'BOOLEAN'},
              reason: {type: 'STRING'},
            },
            required: ['isPet', 'confidence', 'nsfw', 'reason'],
          },
          ...(model.startsWith('gemini-2.5')
            ? {thinkingConfig: {thinkingBudget: 0}}
            : {}),
        },
      }),
    })
  } catch (err) {
    const detail =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    return {kind: 'retry', detail}
  }

  const raw = await res.text()
  if (!res.ok) {
    console.warn(
      `[moderation] gemini ${model} HTTP ${res.status}: ${raw.slice(0, 300)}`,
    )
    const failure = classifyHttpStatus(res.status)
    if (failure === 'auth') return {kind: 'auth', detail: `HTTP ${res.status}`}
    if (isRetryableStatus(res.status))
      return {kind: 'retry', detail: `HTTP ${res.status}`}
    return {kind: 'hold', detail: `HTTP ${res.status}`}
  }

  let body: {candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>}
  try {
    body = JSON.parse(raw) as {
      candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>
    }
  } catch {
    return {kind: 'retry', detail: 'invalid JSON'}
  }
  const text =
    body.candidates?.[0]?.content?.parts
      ?.map(part => part.text ?? '')
      .join('\n') ?? ''
  const parsed = parseAiModerationJson(text)
  if (!parsed) {
    console.warn(
      `[moderation] gemini ${model} unparseable: ${text.slice(0, 200)}`,
    )
    return {kind: 'retry', detail: 'unparseable verdict'}
  }
  console.log(`[moderation] gemini ${model} verdict`, parsed)
  return {
    kind: 'ok',
    verdict: {...parsed, model: `gemini:${model}`, checkedAt: Date.now()},
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
