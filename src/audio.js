const SOURCES = {
  passcode: require('@/assets/audio/sound.mp3'),
  accessGranted: require('@/assets/audio/voice/Acces_granted_loading_Bart_Bos_Assistance_Eleven_v3_01a25a4a-4c62-76b4-b12a-991ac7b900f5.mp3'),
  song: require('@/assets/audio/song.mp3'),
  transition: require('@/assets/audio/sound-2.mp3')
};

const DECODED = ['transition'];

const AudioCtx = window.AudioContext || window.webkitAudioContext;
const ctx = AudioCtx ? new AudioCtx() : null;
const buffers = {};
let unlockedOnce = false;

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
      // Not after the login: reloading a sound that is about to play cuts off its start.
      if (!unlockedOnce && audio.paused && audio.currentTime === 0) {
        audio.src = URL.createObjectURL(new Blob([data], { type: 'audio/mpeg' }));
        audio.load();
      }
    })
    .catch(err => console.warn('Audio preload failed:', err));
});

// Call this inside the login tap: iOS only lets an audio element play from a timer after that
// same element was started in a real gesture. The running context also keeps the audio
// output awake, so sounds and videos start without a hitch.
export function unlockSounds(keys) {
  unlockedOnce = true;
  if (ctx && ctx.state !== 'running') {
    ctx.resume().catch(() => {});
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, 22050);
    silent.connect(ctx.destination);
    silent.start(0);
  }
  keys.forEach(key => {
    const audio = sounds[key];
    if (!audio || !audio.paused) return;
    audio.unlocking = true;
    audio.muted = true;
    const done = () => {
      if (!audio.unlocking) return;
      audio.unlocking = false;
      audio.pause();
      audio.currentTime = 0;
      audio.muted = false;
    };
    const played = audio.play();
    if (played) played.then(done, done);
    else done();
  });
}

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
    source.start(0);
    return Promise.resolve();
  }
  const audio = sounds[key];
  if (!audio) return Promise.resolve();
  audio.unlocking = false;
  audio.muted = false;
  audio.volume = 1;
  return audio.play() || Promise.resolve();
}
