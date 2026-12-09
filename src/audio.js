// All intro audio, preloaded as soon as the app starts (this module is imported by the
// login form), so nothing has to load when it's time to play.
// Each file is first set as the src with preload 'auto', and also downloaded in full; once
// that download is done the element switches to the local copy (if it hasn't started
// playing yet), so playback can never stall on buffering.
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
