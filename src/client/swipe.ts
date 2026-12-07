import type {VoteKind} from '../shared/api.ts'

export type SwipeController = {
  flyOut: (vote: VoteKind) => void
  destroy: () => void
  wasDragged: () => boolean
}

const SWIPE_THRESHOLD = 82
const TOUCH_SWIPE_THRESHOLD = 44
const CANCEL_COMMIT_PX = 24
const CANCEL_HINT_PX = 6
const FLICK_MIN_DISTANCE = 36
const FLICK_VELOCITY = 0.45
const INTERACTIVE =
  'button, a, input, select, textarea, [role="button"], [contenteditable="true"]'

export function attachSwipeCard(
  card: HTMLElement,
  onCommit: (vote: VoteKind) => void,
  canSwipe: () => boolean,
  onCancelledDrag?: () => void,
): SwipeController {
  const hotStamp = card.querySelector<HTMLElement>('.stamp.hot')
  const nopeStamp = card.querySelector<HTMLElement>('.stamp.nope')
  const boopStamp = card.querySelector<HTMLElement>('.stamp.boop')

  let activePointer: number | null = null
  let touchActive = false
  let dragging = false
  let dragged = false
  let pointerType = 'mouse'
  let startX = 0
  let startY = 0
  let dx = 0
  let dy = 0
  let lastX = 0
  let lastTime = 0
  let velocityX = 0
  let committed = false

  const setStamps = (hot: number, nope: number, boop: number) => {
    if (hotStamp) hotStamp.style.opacity = String(hot)
    if (nopeStamp) nopeStamp.style.opacity = String(nope)
    if (boopStamp) boopStamp.style.opacity = String(boop)
  }

  const resetCard = () => {
    card.classList.remove('dragging')
    card.classList.add('snap')
    card.style.transform = 'translate3d(0, 0, 0) rotate(0deg)'
    setStamps(0, 0, 0)
  }

  const flyOut = (vote: VoteKind) => {
    if (committed) return
    committed = true
    dragging = false
    card.classList.remove('dragging', 'snap')
    card.classList.add('fly')
    if (vote === 'hot') {
      setStamps(1, 0, 0)
      card.style.transform = `translate3d(480px, ${Math.round(dy * 0.5 - 30)}px, 0) rotate(22deg)`
    } else if (vote === 'nope') {
      setStamps(0, 1, 0)
      card.style.transform = `translate3d(-480px, ${Math.round(dy * 0.5 - 30)}px, 0) rotate(-22deg)`
    } else {
      setStamps(0, 0, 1)
      card.style.transform = `translate3d(${Math.round(dx * 0.3)}px, -480px, 0) rotate(-4deg)`
    }
    card.style.opacity = '0'
    window.setTimeout(() => onCommit(vote), 200)
  }

  const begin = (
    clientX: number,
    clientY: number,
    timeStamp: number,
    type: string,
  ) => {
    pointerType = type
    dragging = true
    dragged = false
    startX = clientX
    startY = clientY
    lastX = clientX
    lastTime = timeStamp
    dx = 0
    dy = 0
    velocityX = 0
    card.classList.remove('snap', 'fly')
    card.classList.add('dragging')
  }

  const applyDrag = (clientX: number, clientY: number, timeStamp: number) => {
    dx = clientX - startX
    dy = clientY - startY
    if (Math.abs(dx) > CANCEL_HINT_PX || Math.abs(dy) > CANCEL_HINT_PX)
      dragged = true
    const dt = timeStamp - lastTime
    if (dt > 0) velocityX = (clientX - lastX) / dt
    lastX = clientX
    lastTime = timeStamp
    const rot = dx * 0.045
    card.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${rot}deg)`

    const hotOp = Math.min(1, Math.max(0, (dx - 16) / 68))
    const nopeOp = Math.min(1, Math.max(0, (-dx - 16) / 68))
    const boopOp =
      Math.abs(dx) < 70 ? Math.min(1, Math.max(0, (-dy - 24) / 64)) : 0
    setStamps(hotOp, nopeOp, boopOp)
  }

  const settle = (fromCancel: boolean) => {
    if (!dragging || committed) return
    dragging = false
    activePointer = null
    touchActive = false
    const threshold =
      pointerType === 'touch' ? TOUCH_SWIPE_THRESHOLD : SWIPE_THRESHOLD
    const commitAt = fromCancel
      ? Math.min(threshold, CANCEL_COMMIT_PX)
      : threshold
    const flick =
      Math.abs(velocityX) >= FLICK_VELOCITY &&
      Math.abs(dx) >= FLICK_MIN_DISTANCE
    if (fromCancel && Math.abs(dx) >= CANCEL_HINT_PX) onCancelledDrag?.()
    if (dx > commitAt || (flick && dx > 0)) {
      flyOut('hot')
    } else if (dx < -commitAt || (flick && dx < 0)) {
      flyOut('nope')
    } else if (dy < -threshold) {
      flyOut('boop')
    } else {
      resetCard()
    }
  }

  const release = (pointerId: number) => {
    try {
      card.releasePointerCapture(pointerId)
    } catch {
      // Capture may already be gone, which is fine.
    }
  }

  const onPointerDown = (e: PointerEvent) => {
    if (committed || !canSwipe()) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    activePointer = e.pointerId
    begin(e.clientX, e.clientY, e.timeStamp, e.pointerType)
    if (e.pointerType === 'mouse') {
      try {
        card.setPointerCapture(e.pointerId)
      } catch {
        // Capture is optional; window listeners still track the drag.
      }
    }
    if (e.pointerType !== 'mouse') e.preventDefault()
  }

  const onPointerMove = (e: PointerEvent) => {
    if (committed || activePointer !== e.pointerId) return
    applyDrag(e.clientX, e.clientY, e.timeStamp)
    if (e.pointerType !== 'mouse') e.preventDefault()
  }

  const onPointerUp = (e: PointerEvent) => {
    if (activePointer !== e.pointerId) return
    release(e.pointerId)
    settle(false)
  }

  const onPointerCancel = (e: PointerEvent) => {
    if (activePointer !== e.pointerId) return
    release(e.pointerId)
    settle(true)
  }

  const isInteractive = (target: EventTarget | null): boolean =>
    target instanceof Element && Boolean(target.closest(INTERACTIVE))

  const onTouchStart = (e: TouchEvent) => {
    if (committed || !canSwipe()) return
    const target = e.target
    if (isInteractive(target)) return
    if (!(target instanceof Node) || !card.contains(target)) return
    touchActive = true
    if (!dragging)
      begin(
        e.touches[0]?.clientX ?? 0,
        e.touches[0]?.clientY ?? 0,
        e.timeStamp,
        'touch',
      )
    e.preventDefault()
  }

  const onTouchMove = (e: TouchEvent) => {
    if (committed || !touchActive) return
    const touch = e.touches[0]
    if (!touch) return
    if (!dragging) begin(touch.clientX, touch.clientY, e.timeStamp, 'touch')
    applyDrag(touch.clientX, touch.clientY, e.timeStamp)
    e.preventDefault()
  }

  const onTouchEnd = () => {
    if (!touchActive) return
    settle(false)
  }

  const onTouchCancel = () => {
    if (!touchActive) return
    settle(true)
  }

  const destroy = () => {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
    window.removeEventListener('touchstart', onTouchStart, true)
    window.removeEventListener('touchmove', onTouchMove)
    window.removeEventListener('touchend', onTouchEnd)
    window.removeEventListener('touchcancel', onTouchCancel)
    if (activePointer !== null) {
      release(activePointer)
      activePointer = null
    }
  }

  card.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointermove', onPointerMove, {passive: false})
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
  window.addEventListener('touchstart', onTouchStart, {
    passive: false,
    capture: true,
  })
  window.addEventListener('touchmove', onTouchMove, {passive: false})
  window.addEventListener('touchend', onTouchEnd)
  window.addEventListener('touchcancel', onTouchCancel)

  return {flyOut, destroy, wasDragged: () => dragged}
}
