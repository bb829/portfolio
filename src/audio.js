const SOURCES = {
  passcode: require('@/assets/audio/sound.mp3'),
  accessGranted: require('@/assets/audio/voice/Acces_granted_loading_Bart_Bos_Assistance_Eleven_v3_01a25a4a-4c62-76b4-b12a-991ac7b900f5.mp3'),
  song: require('@/assets/audio/song.mp3'),
  transition: require('@/assets/audio/sound-2.mp3')
};

// Played through the audio context: one tap unlocks it for all of these at once.
const DECODED = ['accessGranted', 'transition'];

const AudioCtx = window.AudioContext || window.webkitAudioContext;
const ctx = AudioCtx ? new AudioCtx() : null;
const buffers = {};
const pendingSources = {};
const unlocked = new Set();
const blocked = new Set();
let loggedIn = false;

// Keeps iOS from treating the page as ambient sound (muted by the silent switch).
if (navigator.audioSession) {
  try { navigator.audioSession.type = 'playback'; } catch (err) { console.warn('Audio session not set:', err); }
}

export const sounds = {};

function decode(data) {
  return new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject));
}

Object.entries(SOURCES).forEach(([key, url]) => {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = url;
  sounds[key] = audio;

  fetch(url)
    .then(res => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`${res.status} ${url}`))))
    .then(data => {
      if (ctx && DECODED.includes(key)) {
        decode(data.slice(0)).then(buffer => { buffers[key] = buffer; }, err => console.warn('Audio decode failed:', err));
      }
      pendingSources[key] = new Blob([data], { type: 'audio/mpeg' });
      useDownloaded(key);
    })
    .catch(err => console.warn('Audio preload failed:', err));
});

function useDownloaded(key) {
  const audio = sounds[key];
  const blob = pendingSources[key];
  if (!blob || audio.unlocking || !audio.paused || audio.currentTime !== 0) return;
  delete pendingSources[key];
  audio.src = URL.createObjectURL(blob);
  audio.load();
}

// iOS only lets an audio element play from a timer after that same element has been
// started inside a tap or key press, so start every one of them silently during a gesture.
//
// iOS also lets muted audio start without a real gesture, so a successful silent start
// before login proves nothing. The login itself therefore always starts them all again.
export function unlockSounds(atLogin = false) {
  if (atLogin) loggedIn = true;
  if (ctx && ctx.state !== 'running') {
    ctx.resume().catch(() => {});
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, 22050);
    silent.connect(ctx.destination);
    silent.start(0);
  }
  Object.entries(sounds).forEach(([key, audio]) => {
    if (atLogin ? !audio.paused && !audio.unlocking : unlocked.has(key) || audio.unlocking || !audio.paused) return;
    audio.unlocking = true;
    audio.muted = true;
    const done = () => {
      if (!audio.unlocking) return;
      audio.pause();
      audio.currentTime = 0;
      audio.muted = false;
      audio.unlocking = false;
      useDownloaded(key);
    };
    const played = audio.play();
    if (played) played.then(() => { unlocked.add(key); done(); }, done);
    else done();
  });
}

function handleGesture(event) {
  // Password autofill sends scripted key events, which don't unlock anything.
  if (!event.isTrusted) return;
  blocked.forEach(key => playSound(key).catch(err => console.warn('Audio still blocked:', err)));
  if (!loggedIn) unlockSounds();
  else if (ctx && ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {});
}

['touchend', 'click', 'keydown'].forEach(type => {
  document.addEventListener(type, handleGesture, { capture: true, passive: true });
});

const hiddenPaused = new Set();

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    Object.values(sounds).forEach(audio => {
      if (!audio.paused && !audio.unlocking) {
        audio.pause();
        hiddenPaused.add(audio);
      }
    });
    if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
  } else {
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    hiddenPaused.forEach(audio => {
      const played = audio.play();
      if (played) played.catch(err => console.warn('Audio could not resume:', err));
    });
    hiddenPaused.clear();
  }
});

export function playSound(key) {
  if (document.hidden) {
    const audio = sounds[key];
    if (audio && !DECODED.includes(key)) {
      audio.unlocking = false;
      audio.muted = false;
      hiddenPaused.add(audio);
    }
    return Promise.resolve();
  }
  if (ctx && ctx.state === 'running' && buffers[key]) {
    const source = ctx.createBufferSource();
    source.buffer = buffers[key];
    source.connect(ctx.destination);
    // Report progress on the element, so callers can listen the same way for every sound.
    source.onended = () => sounds[key].dispatchEvent(new Event('ended'));
    source.start(0);
    sounds[key].dispatchEvent(new Event('playing'));
    return Promise.resolve();
  }
  const audio = sounds[key];
  if (!audio) return Promise.resolve();
  audio.unlocking = false;
  audio.muted = false;
  audio.volume = 1;
  blocked.delete(key);
  const played = audio.play();
  if (!played) return Promise.resolve();
  return played.catch(err => {
    // The song drives the intro; if it is refused, start it on the next tap.
    if (key === 'song' && err.name === 'NotAllowedError') blocked.add(key);
    throw err;
  });
}
