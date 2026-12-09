const SOURCES = {
  passcode: require('@/assets/audio/sound.mp3'),
  accessGranted: require('@/assets/audio/voice/Acces_granted_loading_Bart_Bos_Assistance_Eleven_v3_01a25a4a-4c62-76b4-b12a-991ac7b900f5.mp3'),
  song: require('@/assets/audio/song.mp3'),
  transition: require('@/assets/audio/sound-2.mp3')
};

export const sounds = {};

Object.entries(SOURCES).forEach(([key, url]) => {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = url;
  sounds[key] = audio;

  fetch(url)
    .then(res => (res.ok ? res.blob() : Promise.reject(new Error(`${res.status} ${url}`))))
    .then(blob => {
      if (audio.paused && audio.currentTime === 0) {
        audio.src = URL.createObjectURL(blob);
        audio.load();
      }
    })
    .catch(err => console.warn('Audio preload failed:', err));
});

export function unlockSounds(keys) {
  keys.forEach(key => {
    const audio = sounds[key];
    if (!audio || !audio.paused) return;
    audio.muted = true;
    const reset = () => {
      audio.pause();
      audio.currentTime = 0;
      audio.muted = false;
    };
    const played = audio.play();
    if (played) played.then(reset, () => { audio.muted = false; });
    else reset();
  });
}
