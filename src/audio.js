const SOURCES = {
  passcode: require('@/assets/audio/sound.mp3'),
  accessGranted: require('@/assets/audio/voice/Acces_granted_loading_Bart_Bos_Assistance_Eleven_v3_01a25a4a-4c62-76b4-b12a-991ac7b900f5.mp3'),
  song: require('@/assets/audio/song.mp3'),
  transition: require('@/assets/audio/sound-2.mp3')
};

// Only plain audio elements here, no AudioContext: iOS mutes Web Audio when the phone is on
// silent, and a running context can put the whole page in that muted mode.
const pendingSources = {};
const blocked = new Set();

export const sounds = {};

Object.entries(SOURCES).forEach(([key, url]) => {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = url;
  sounds[key] = audio;

  fetch(url)
    .then(res => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`${res.status} ${url}`))))
    .then(data => {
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
// started inside a real tap or key press, so the login starts every one of them silently.
export function unlockSounds() {
  Object.entries(sounds).forEach(([key, audio]) => {
    if (!audio.paused) return;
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
    if (played) played.then(done, done);
    else done();
  });
}

function retryBlocked(event) {
  if (!event.isTrusted) return;
  blocked.forEach(key => playSound(key).catch(err => console.warn('Audio still blocked:', err)));
}

['touchend', 'click', 'keydown'].forEach(type => {
  document.addEventListener(type, retryBlocked, { capture: true, passive: true });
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
  } else {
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
    if (audio) {
      audio.unlocking = false;
      audio.muted = false;
      hiddenPaused.add(audio);
    }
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
