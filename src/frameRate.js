// iOS caps animation at 30 fps in Low Power Mode and slows the chip down as well. There is no
// API for it, so measure the frame rate while the login form is showing.
const SAMPLES = 20;
const SLOW_FRAME_MS = 25;
const deltas = [];
let last = null;
let rafId = null;

function sample(now) {
  if (last !== null) deltas.push(now - last);
  if (deltas.length > SAMPLES) deltas.shift();
  last = now;
  rafId = requestAnimationFrame(sample);
}

rafId = requestAnimationFrame(sample);

// Stops measuring and tells whether frames were coming in at about 30 fps or slower.
export function isFrameRateLimited() {
  cancelAnimationFrame(rafId);
  if (deltas.length < SAMPLES) return false;
  const sorted = [...deltas].sort((a, b) => a - b);
  return sorted[SAMPLES / 2] > SLOW_FRAME_MS;
}
