<template>
  <div class="introSequence" :class="{ glitching: glitching, 'on-white': onWhite, 'low-power': lowPower }" :style="glitchStyle">
    <div class="tv-screen">
      <div class="overlay"></div>
      <div ref="planet" class="planet glitch-target"></div>
      <div ref="travelContainer" class="canvas-container"></div>
      <div ref="threeContainer" class="three-container">
        <div ref="canvasContainer" class="canvas-container"></div>
      </div>
      <div ref="counter" class="loading-counter glitch-target fringe" :style="counterStyle">
        <transition name="phase" mode="out-in">
          <div :key="loadingPhase" class="phase-title">{{ loadingPhase }}</div>
        </transition>
        <div class="percent">{{ displayPercent }}%</div>
      </div>
      <img ref="faceImage" class="face-image glitch-target glitch-fringe" alt="" />
      <video ref="motorVideo" class="motor-video" :class="{ 'motor-video--fit-width': isPortrait }"
        muted playsinline preload="auto"></video>
      <video v-for="(url, i) in meUrls" :key="'me' + i" :ref="el => setClipVideo('me', el, i)" class="motor-video" muted
        playsinline preload="auto"></video>
      <video v-for="(url, i) in rideUrls" :key="i" :ref="el => setClipVideo('ride', el, i)" class="motor-video" muted
        playsinline preload="auto"></video>
      <div ref="motorFlash" class="motor-flash"></div>
      <div ref="wip" class="wip-screen">
        <p ref="wipText" class="wip-text glitch-target fringe">Work in progress</p>
      </div>
      <div ref="vhs" class="vhs" aria-hidden="true">
        <div class="vhs-noise"></div>
        <div class="vhs-scanlines"></div>
        <div class="vhs-vignette"></div>
        <div v-for="bar in glitchBars" :key="bar.id" class="vhs-glitch-bar"
          :style="{ top: bar.top + '%', height: bar.height + 'px', transform: `translateX(${bar.shift}px)`, opacity: bar.opacity, backgroundColor: bar.tint }">
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { markRaw } from 'vue';
import * as THREE from 'three';
import { gsap } from 'gsap';
import '@fontsource/fira-sans/400.css';
import { sounds, playSound } from '@/audio';
import { isFrameRateLimited } from '@/frameRate';
import { worldScreenPoints } from './worldComponent.vue';
import motorVideoUrl from '@/assets/video/motor.mp4';
import meMobile1Url from '@/assets/video/me_mobile_1.mp4';
import meMobile2Url from '@/assets/video/me_mobile_2.mp4';
import meMobile3Url from '@/assets/video/me_mobile_3.mp4';
import meMobile4Url from '@/assets/video/me_mobile_4.mp4';
import rideMobile1Url from '@/assets/video/ride_mobile_1.mp4';
import rideMobile2Url from '@/assets/video/ride_mobile_2.mp4';
import rideMobile3Url from '@/assets/video/ride_mobile_3.mp4';
import rideMobile4Url from '@/assets/video/ride_mobile_4.mp4';
import rideMobile5Url from '@/assets/video/ride_mobile_5.mp4';
import me1Url from '@/assets/video/me-1.mp4';
import me2Url from '@/assets/video/me-2.mp4';
import me3Url from '@/assets/video/me-3.mp4';
import me4Url from '@/assets/video/me-4.mp4';
import ride1Url from '@/assets/video/ride-1.mp4';
import ride2Url from '@/assets/video/ride-2.mp4';
import ride3Url from '@/assets/video/ride-3.mp4';
import ride4Url from '@/assets/video/ride-4.mp4';
import ride5Url from '@/assets/video/ride-5.mp4';

const FACE_SCALE = 0.75;
const MOBILE_FACE_SCALE = 0.75;
const CAMERA_Z = 800;
const CAMERA_FOV = 75;
const WARP = { delay: 0, distance: 9000, fov: 110, duration: 0.5, reveal: [0.08, 0.45], minDot: 0.35, warmOpacity: 0.004 };
const IS_MOBILE = window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 768;
const IS_PORTRAIT = window.innerHeight > window.innerWidth;
const POINT_COUNT = 12000;
const SCREEN_FIT = { width: 0.85, height: 0.7 };
const IS_TOUCH = window.matchMedia('(pointer: coarse)').matches;
const TOUCH_DOT_FACTOR = 0.7;
const DOT_FACTOR = IS_TOUCH ? TOUCH_DOT_FACTOR : 1;
const DOT_SCALE = 2 * DOT_FACTOR;
const FACE_DOT_SIZE = 4 * DOT_FACTOR;

function verticalRange(shape) {
  const ys = shape.map(p => p.y).sort((a, b) => a - b);
  const at = f => ys[Math.min(ys.length - 1, Math.floor(ys.length * f))];
  return { low: at(GROUND_PERCENTILE), high: at(1 - GROUND_PERCENTILE) };
}

function alignGround(shapes) {
  const ref = verticalRange(shapes[0]);
  shapes.slice(1).forEach(shape => {
    const { low, high } = verticalRange(shape);
    const scale = (ref.high - ref.low) / (high - low);
    shape.forEach(p => {
      p.x *= scale;
      p.y = ref.low + (p.y - low) * scale;
      p.z *= scale;
    });
  });
}

function matchHeight(shapes, reference) {
  const ref = verticalRange(reference);
  const own = verticalRange(shapes[0]);
  const scale = (ref.high - ref.low) / (own.high - own.low);
  shapes.forEach(shape => shape.forEach(p => {
    p.x *= scale;
    p.y *= scale;
    p.z *= scale;
  }));
}

function subsample(arr, n) {
  if (!arr || arr.length <= n) return arr;
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = arr[Math.floor(i * arr.length / n)];
  return markRaw(out);
}

const GROUND_PERCENTILE = 0.01;
const MOTION_STRIDE = 7;

const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));

const ASSETS = {
  face: { url: '/json/face_point_cloud_mesh.json', weight: 1307 },
  views: [
    { url: '/json/face_view_1.bin', weight: 420 },
    { url: '/json/face_view_2.bin', weight: 420 },
    { url: '/json/face_view_3.bin', weight: 420 },
    { url: '/json/face_view_4.bin', weight: 420 }
  ],
  photo: { url: '/images/face_photo.jpg', weight: 1552 },
  video: { url: motorVideoUrl, weight: 5700 },
  bike: ['front', 'front_left', 'side_left', 'back_left', 'back', 'back_right', 'side_right', 'front_right']
    .map(view => ({ url: `/json/bike_view_${view}.bin`, weight: 144 }))
};

const RING_FORM_DURATION = 1.5;
const RING_RADIUS = 70;
const RING_DOTS = 120;
const RING_DOT_PX = 2;
const RING_DIM = 0.15;
const COUNTER_GAP_PX = 12;
const VIEWPORT_SETTLE_QUIET = 0.3;
const VIEWPORT_SETTLE_MAX = 1;
const ORBIT = {
  dots: 140,
  period: 1.44,
  spread: 0.32,
  width: 9,
  dotPx: 1.6,
  jitter: 1.5
};
const LOADING_PHASES = [
  { title: 'INITIALIZING PERSONALITY', end: 0.6, duration: 4.1 },
  { title: 'INITIALIZING GEOMETRY', end: 1, duration: 2.9 }
];
const FINAL_TITLE = 'PREPARING VERTEX';
const VEHICLE_PHASES = [
  { title: 'ACCESSING VEHICLE API', end: 0.4, duration: 5.6 },
  { title: 'GATHERING PERFORMANCE DATA', end: 0.75, duration: 5 },
  { title: 'PREPARING VERTEX', end: 1, duration: 3.4 }
];
const BIKE_HOLD = 1;
const APPROACH_PHASES = [
  { title: 'RETRIEVING ACCESS DATA', end: 0.35, duration: 4.9 },
  { title: 'OPTIMIZING CONNECTION', end: 0.7, duration: 4.9 },
  { title: 'APPROACHING...', end: 1, duration: 4.2 }
];
const FACE_HOLD = 1;
const SONG_CUES = { vehicle: 20.15, approach: 44.35 };
const LOADING_FIT = [0.4, 3];
const ME_URLS = IS_PORTRAIT
  ? [meMobile1Url, meMobile2Url, meMobile3Url, meMobile4Url]
  : [me1Url, me2Url, me3Url, me4Url];
const INTRO_BEAT = { first: 0.15, beat: 0.5, beatsPerBar: 4 };
const ME_BEATS = { first: 0, every: 6, show: 3 };
const CLIP_LATE = 0.5;
const RIDE_URLS = IS_PORTRAIT
  ? [rideMobile1Url, rideMobile2Url, rideMobile3Url, rideMobile4Url, rideMobile5Url]
  : [ride1Url, ride2Url, ride3Url, ride4Url, ride5Url];
const SONG_BEAT = { first: 20.005, beat: 0.4, beatsPerBar: 4 };
const RIDE_BARS = { firstBar: 2, everyBars: 2, length: 1 };
const RIDE_PINNED = { 3: IS_MOBILE ? 32.8 : 33.0 };
const VEHICLE_ORDER = [
  { set: 'ride', index: 0 },
  { set: 'ride', index: 1 },
  { set: 'ride', index: 4 },
  { set: 'ride', index: 3 },
  { set: 'motor' },
  { set: 'ride', index: 2 }
];
const MOTOR_VIDEO = { length: 2, flashIn: [0.05, 0.05, 0.05, 0.05], flickerOut: [0.07, 0.05, 0.07, 0.05] };
const RING_SWAP = { flicker: [0.07, 0.05, 0.07, 0.05], gap: 0.15, appear: 0.35 };
const COUNTDOWN = { digits: [3, 2, 1], height: 0.32, stroke: 3, dotPx: 1.5, morph: 0.6, hold: 1 };
const TRAVEL = { dots: 14000, depth: 6000, near: 500, minDistance: 300, speed: 420, opacity: 0.8, fadeIn: 0.6, early: 0.3 };
const SONG_LENGTH = 65.69;
const WIP_TEXT = { delay: 1.0 };
const PLANET = { top: 0.5, basePx: 100, startPx: 9, endFrac: 0.3, fadeIn: 1.2, hit: 0.6, hitSpeed: 25, soundLead: 0.3 };
const WORLD_HANDOFF = { morph: 1.4, dotPx: 2.5, fade: 0.6 };
const DIGIT_PATHS = {
  1: ctx => { ctx.moveTo(0.22, 0.2); ctx.lineTo(0.45, 0); ctx.lineTo(0.45, 1); },
  2: ctx => { ctx.arc(0.5, 0.28, 0.28, Math.PI * 1.05, Math.PI * 0.2); ctx.lineTo(0.12, 1); ctx.lineTo(0.9, 1); },
  3: ctx => {
    ctx.arc(0.5, 0.26, 0.24, Math.PI * 1.1, Math.PI * 0.5);
    ctx.arc(0.5, 0.74, 0.26, -Math.PI * 0.5, Math.PI * 0.9);
  }
};
const FINAL_TITLE_DURATION = 0.28;
const PHASE_SWITCH_PAUSE = 0.6;
const STEP_SIZE = [0.005, 0.03];
const BIG_STEP = { chance: 0.12, size: [0.05, 0.08] };
const STEP_WAIT = [0.05, 0.24];
const STALL = { chance: 0.12, wait: [0.4, 0.9] };
const FIRST_VOICE_DELAY = 0.2;
const PERSONALITY_DELAY = 0.5;
const SONG_DELAY = 1;
const randomIn = ([min, max]) => min + Math.random() * (max - min);

const GLITCH_INTERVAL = [1.2, 3.5];
const GLITCH_LENGTH = [0.06, 0.22];
const GLITCH_SHIFT = 14;
const FRINGE_PX = 1;
const FRINGE_OPACITY = 0.45;
const GLITCH_TINTS = ['#ff003c', '#00dcff', '#ff00d4', '#7dff00', '#ffffff'];

const VOICES = ['accessGranted'];
const VOICE_TIMEOUT = 12;
const VOICE_LENGTH = 2.6;

const LINE_FORM_START = 0.5;
const LINE_FORM_DURATION = 1.5;
const SCAN_START = LINE_FORM_START + LINE_FORM_DURATION;
const SCAN_DURATION = 1.5;
const SCAN_END = SCAN_START + SCAN_DURATION;
const VIEW_INTERVAL = 0.3;
const ROTATION_START = SCAN_END + VIEW_INTERVAL;
const ROTATION_END = ROTATION_START + ASSETS.views.length * VIEW_INTERVAL;
const IMAGE_SWAP_START = Math.max(SCAN_END, ROTATION_END) + 1;
const IMAGE_FLICKER = [0.07, 0.03, 0.06, 0.03, 0.05, 0.04, 0.04];
const IMAGE_FLICKER_OPACITY = 1;
const FACE_SHAKE = { distance: 14, burst: 30, swingSpeed: [8, 30], out: 0.15, back: 0.4 };

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!res.body || !res.body.getReader) {
    const buffer = await res.arrayBuffer();
    onProgress(1);
    return buffer;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (total) onProgress(Math.min(loaded / total, 0.99));
  }
  onProgress(1);
  const out = new Uint8Array(loaded);
  let offset = 0;
  chunks.forEach(chunk => { out.set(chunk, offset); offset += chunk.length; });
  return out.buffer;
}

function parsePointCloud(buffer) {
  const { positions, gray, image } = JSON.parse(new TextDecoder().decode(buffer));
  const targets = [];
  for (let i = 0; i < gray.length; i++) {
    targets.push({
      x: positions[i * 3] * FACE_SCALE,
      y: positions[i * 3 + 1] * FACE_SCALE,
      z: positions[i * 3 + 2] * FACE_SCALE
    });
  }
  return { targets: markRaw(targets), gray: markRaw(gray), image };
}

function parseViewPoints(buffer) {
  const data = new Int16Array(buffer);
  const targets = [];
  for (let i = 0; i < data.length; i += 3) {
    targets.push({
      x: data[i] * 0.1 * FACE_SCALE,
      y: data[i + 1] * 0.1 * FACE_SCALE,
      z: data[i + 2] * 0.1 * FACE_SCALE
    });
  }
  return markRaw(targets);
}

export default {
  name: 'introSequence',
  props: {
    worldReady: Boolean
  },
  emits: ['show-world', 'intro-done'],
  data() {
    return {
      rideUrls: RIDE_URLS,
      isPortrait: IS_PORTRAIT,
      meUrls: ME_URLS,
      points: null,
      audio: null,
      width: window.innerWidth,
      height: window.innerHeight,
      faceTargetPositions: [],
      morphingToFace: false,
      displayPercent: 0,
      loadingPhase: LOADING_PHASES[0].title,
      glitching: false,
      onWhite: false,
      lowPower: IS_TOUCH && isFrameRateLimited(),
      glitchStyle: {},
      glitchBars: [],
      offsetY: 0
    };
  },
  computed: {
    counterStyle() {
      const pxPerUnit = (this.height / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
      const ringEdge = (RING_RADIUS + ORBIT.width / 2 + ORBIT.jitter) * pxPerUnit;
      return {
        top: `${-this.offsetY}px`,
        bottom: `${this.offsetY}px`,
        '--title-offset': `${ringEdge + COUNTER_GAP_PX}px`
      };
    }
  },
  mounted() {
    this._timers = new Set();
    this._paused = false;
    this._loadProgress = 0;
    this._shownProgress = 0;
    this._stepWait = 0;
    this.initVoices();
    this._phaseElapsed = 0;
    this._phases = LOADING_PHASES;
    this._finalTitle = FINAL_TITLE;
    this._onLoadingDone = () => this.startSequence();
    this._loadingCue = { at: SONG_CUES.vehicle, after: this.faceSequenceLength() };
    this._loadingStart = null;
    this.measure();
    this.initThree();
    this.animate();
    this._settling = true;
    // Resolves once the dots have flown in; heavy work waits for it so it can't drop frames.
    this._entrance = new Promise(resolve => { this._entranceDone = resolve; });
    this.whenViewportSettled(async () => {
      this._settling = false;
      this.handleResize();
      this.prepareRing();
      this.prepareEntrance();
      // The voice-over sets the timing of the whole intro, so it must not wait for the fly-in.
      this.loadingRing();
      // Let the resized canvas draw at the start position before the clock starts.
      await nextFrame();
      await nextFrame();
      if (this._unmounted) return;
      this.animateThreeContainer();
      await this._entrance;
      if (this._unmounted) return;
      this.scheduleGlitch();
    });
    this.loadAssets();
    this.loadClips('me', ME_URLS);
    this.initVhs();
    window.addEventListener("resize", this.handleResize);
    document.addEventListener("visibilitychange", this.handleVisibility);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", this.handleResize);
  },
  methods: {
    async loadAssets() {
      const list = [ASSETS.face, ...ASSETS.views, ASSETS.photo, ...ASSETS.bike, ASSETS.video];
      const totalWeight = list.reduce((sum, a) => sum + a.weight, 0);
      const fractions = list.map(() => 0);
      const track = i => f => {
        fractions[i] = f;
        this._loadProgress = list.reduce((sum, a, j) => sum + a.weight * fractions[j], 0) / totalWeight;
      };
      try {
        const buffers = await Promise.all(list.map((a, i) => fetchWithProgress(a.url, track(i))));
        await this._entrance;
        if (this._unmounted) return;
        const faceBuf = buffers[0];
        const viewBufs = buffers.slice(1, 1 + ASSETS.views.length);
        const photoBuf = buffers[1 + ASSETS.views.length];
        const bikeBufs = buffers.slice(2 + ASSETS.views.length, 2 + ASSETS.views.length + ASSETS.bike.length);
        this._videoUrl = URL.createObjectURL(new Blob([buffers[buffers.length - 1]], { type: 'video/mp4' }));
        this.$refs.motorVideo.src = this._videoUrl;
        const face = parsePointCloud(faceBuf);
        this.faceTargetPositions = subsample(face.targets, POINT_COUNT);
        this._faceImageFrame = face.image;
        this._views = await this.parseViews(viewBufs);
        this._faceFit = this.fitShapes([this.faceTargetPositions, ...this._views]);
        this._bikeViews = await this.parseViews(bikeBufs);
        alignGround(this._bikeViews);
        matchHeight(this._bikeViews, face.targets);
        this._bikeFit = this.fitShapes(this._bikeViews);
        // After the bike, which takes its size from the full-size face.
        if (IS_MOBILE) this.shrinkFace(MOBILE_FACE_SCALE);
        this._photoUrl = URL.createObjectURL(new Blob([photoBuf], { type: 'image/jpeg' }));
        this.$refs.faceImage.src = this._photoUrl;
        this.layoutFaceImage();
        if (IS_MOBILE) await this.useResampledPhoto();
      } catch (err) {
        console.error("Failed to load intro assets:", err);
        this._loadFailed = true;
      }
      this._loadProgress = 1;
      this._loaded = true;
      this.loadClips('ride', RIDE_URLS);
    },
    shrinkFace(factor) {
      [this.faceTargetPositions, ...this._views].forEach(shape => shape.forEach(p => {
        p.x *= factor;
        p.y *= factor;
        p.z *= factor;
      }));
      this._faceFit.scale *= factor;
    },
    async parseViews(buffers) {
      const views = [];
      for (const buf of buffers) {
        await nextFrame();
        views.push(subsample(parseViewPoints(buf), POINT_COUNT));
      }
      return views;
    },
    setClipVideo(set, el, i) {
      if (!this._clipEls) this._clipEls = { me: [], ride: [] };
      this._clipEls[set][i] = el;
    },
    loadClips(set, urls) {
      if (!this._clipBlobUrls) this._clipBlobUrls = [];
      urls.forEach((url, i) => {
        fetch(url)
          .then(res => (res.ok ? res.blob() : Promise.reject(new Error(`${url}: HTTP ${res.status}`))))
          .then(async blob => {
            await this._entrance;
            if (this._unmounted) return;
            const blobUrl = URL.createObjectURL(blob);
            this._clipBlobUrls.push(blobUrl);
            const video = this._clipEls && this._clipEls[set][i];
            if (video) video.src = blobUrl;
          })
          .catch(err => console.warn('Video clip could not load:', err));
      });
    },
    fitShapes(shapes) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      shapes[0].forEach(p => {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      });
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      let extX = 0, extY = 0;
      shapes.forEach(s => s.forEach(p => {
        extX = Math.max(extX, Math.abs(p.x - cx));
        extY = Math.max(extY, Math.abs(p.y - cy));
      }));
      const halfH = CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV) / 2);
      const halfW = halfH * (this.width / this.height);
      const scale = Math.min(1, (halfW * SCREEN_FIT.width) / extX, (halfH * SCREEN_FIT.height) / extY);
      shapes.forEach(s => s.forEach(p => {
        p.x = (p.x - cx) * scale;
        p.y = (p.y - cy) * scale;
        p.z *= scale;
      }));
      return { cx, cy, scale };
    },
    updateLoading(dt) {
      if (this._finalRender) return;
      if (this._loadingStart === null) this._loadingStart = performance.now();
      this.fitLoadingToSong();
      this._phaseElapsed += dt;
      this._stepWait -= dt;

      const shown = this._shownProgress;
      const phaseIndex = this._phases.findIndex(p => shown < p.end);
      if (phaseIndex === -1) return;
      const phase = this._phases[phaseIndex];
      const isLast = phaseIndex === this._phases.length - 1;
      if (isLast && this._loaded && this._phaseElapsed >= phase.duration - FINAL_TITLE_DURATION) {
        this.startFinalRender(phaseIndex);
        return;
      }
      if (!isLast && this._phaseElapsed >= phase.duration && this._loadProgress >= phase.end) {
        this.completePhase(phaseIndex);
        return;
      }
      if (this._stepWait > 0) return;
      const size = Math.random() < BIG_STEP.chance ? randomIn(BIG_STEP.size) : randomIn(STEP_SIZE);
      const start = phaseIndex > 0 ? this._phases[phaseIndex - 1].end : 0;
      const pace = start + (phase.end - start) * Math.min(1, this._phaseElapsed / phase.duration);
      const next = Math.min(this._loadProgress, phase.end, pace, shown + size);
      if (next <= shown) return;

      if (next >= phase.end) {
        this.completePhase(phaseIndex);
        return;
      }
      this.showProgress(next);
      this._stepWait = Math.random() < STALL.chance ? randomIn(STALL.wait) : randomIn(STEP_WAIT);
    },
    songTime() {
      const song = this.audio;
      if (!song || song.paused || song.currentTime <= 0) return null;
      return song.currentTime;
    },
    faceSequenceLength() {
      const flicker = IMAGE_FLICKER.reduce((sum, d) => sum + d, 0);
      return IMAGE_SWAP_START + flicker + FACE_SHAKE.out + FACE_SHAKE.back + FACE_HOLD + this.ringSwapLead();
    },
    ringSwapLead() {
      return RING_SWAP.flicker.reduce((sum, d) => sum + d, 0) + RING_SWAP.gap;
    },
    bikeSequenceLength() {
      const views = this._bikeViews ? this._bikeViews.length : ASSETS.bike.length;
      return ROTATION_START + (views - 1) * VIEW_INTERVAL + BIKE_HOLD + this.ringSwapLead();
    },
    fitLoadingToSong() {
      const cue = this._loadingCue;
      if (!cue) return;
      const now = this.songTime();
      if (now === null) return;
      this._loadingCue = null;
      const elapsed = (performance.now() - this._loadingStart) / 1000;
      const total = this._phases.reduce((sum, p) => sum + p.duration, 0);
      const target = cue.at - cue.after - now + elapsed;
      const k = Math.min(LOADING_FIT[1], Math.max(LOADING_FIT[0], target / total));
      this._phases = this._phases.map(p => ({ ...p, duration: p.duration * k }));
    },
    startFinalRender(phaseIndex) {
      this._finalRender = true;
      if (this._finalTitle) this.loadingPhase = this._finalTitle;
      const from = this._shownProgress;
      const state = { p: from };
      this._finalTween = gsap.to(state, {
        p: 1,
        duration: FINAL_TITLE_DURATION,
        ease: 'none',
        onUpdate: () => {
          if (state.p < 1) this.showProgress(state.p);
        },
        onComplete: () => this.completePhase(phaseIndex)
      });
    },
    showProgress(progress) {
      this._shownProgress = progress;
      this.displayPercent = Math.floor(progress * 100 + 1e-6);
      this.fillRing(progress);
    },
    completePhase(phaseIndex) {
      const phase = this._phases[phaseIndex];
      this.showProgress(phase.end);
      if (phaseIndex === this._phases.length - 1) {
        this._counting = false;
        this._onLoadingDone();
        return;
      }
      this.loadingPhase = this._phases[phaseIndex + 1].title;
      this._phaseElapsed = 0;
      this._stepWait = PHASE_SWITCH_PAUSE;
    },
    fillRing(progress) {
      const colAttr = this.points.geometry.attributes.color;
      const col = colAttr.array;
      const ringFrac = this._ringFrac;
      const dim = this._dimState ? this._dimState.level : RING_DIM;
      for (let i = 0; i < ringFrac.length; i++) {
        const v = ringFrac[i] < progress ? 1 : dim;
        col[i * 3] = v;
        col[i * 3 + 1] = v;
        col[i * 3 + 2] = v;
      }
      colAttr.needsUpdate = true;
    },
    hideLoadingRing() {
      gsap.to(this.$refs.counter, { opacity: 0, duration: 0.3, ease: 'power1.in', delay: LINE_FORM_START });
      gsap.to(this._orbit.material, {
        opacity: 0, duration: 0.3, ease: 'power1.in', delay: LINE_FORM_START,
        onComplete: () => { this._orbit.visible = false; }
      });
    },
    startSequence() {
      this.hideLoadingRing();
      if (this._loadFailed) return;
      this.scanIn(this.faceTargetPositions, [this.faceTargetPositions, ...this._views], this.shapeDotSize(this._faceFit));
      this.rotateThrough([...this._views, this.faceTargetPositions]);
      this.swapToFaceImage();
    },
    updateOrbit(time) {
      const posAttr = this._orbit.geometry.attributes.position;
      const pos = posAttr.array;
      const head = Math.PI / 2 - (time / ORBIT.period) * 2 * Math.PI;
      this._orbitDots.forEach((d, i) => {
        const angle = head + d.along;
        const r = RING_RADIUS + d.across + Math.sin(time * d.speed + d.phase) * ORBIT.jitter;
        pos[i * 3] = Math.cos(angle) * r;
        pos[i * 3 + 1] = Math.sin(angle) * r;
        pos[i * 3 + 2] = 0;
      });
      posAttr.needsUpdate = true;
      this._orbit.position.x = this.points.position.x;
    },
    updateFringes() {
      const pxPerUnit = (this.height / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
      const splitPx = this._fringeSplitPx || FRINGE_PX;
      const jump = (this._glitchShiftPx || 0) / pxPerUnit;
      this.points.position.x = jump;
      this._fringes.forEach(fringe => {
        fringe.material.size = this.points.material.size;
        fringe.material.opacity = this._fringeSplitPx ? 0.85 : FRINGE_OPACITY;
        fringe.position.x = jump + fringe.userData.side * splitPx / pxPerUnit;
      });
    },
    later(fn, ms) {
      const timer = { fn, remaining: ms, id: null, start: 0 };
      this._timers.add(timer);
      if (!this._paused) this.startTimer(timer);
      return timer;
    },
    startTimer(timer) {
      timer.start = performance.now();
      timer.id = setTimeout(() => {
        this._timers.delete(timer);
        timer.fn();
      }, timer.remaining);
    },
    cancelTimer(timer) {
      clearTimeout(timer.id);
      this._timers.delete(timer);
    },
    handleVisibility() {
      if (document.hidden) this.pauseIntro();
      else this.resumeIntro();
    },
    pauseIntro() {
      if (this._paused) return;
      this._paused = true;
      const now = performance.now();
      this._timers.forEach(timer => {
        clearTimeout(timer.id);
        timer.remaining = Math.max(0, timer.remaining - (now - timer.start));
      });
      gsap.globalTimeline.pause();
      this._clipsWerePlaying = this.clipVideos().filter(video => !video.paused);
      this._clipsWerePlaying.forEach(video => video.pause());
    },
    resumeIntro() {
      if (!this._paused) return;
      this._paused = false;
      this._lastFrame = null;
      gsap.globalTimeline.resume();
      this._timers.forEach(timer => this.startTimer(timer));
      (this._clipsWerePlaying || []).forEach(video => {
        const played = video.play();
        if (played) played.catch(() => this.hideClip(video));
      });
      this._clipsWerePlaying = [];
    },
    clipVideos() {
      const sets = this._clipEls || { me: [], ride: [] };
      return [this.$refs.motorVideo, ...sets.me, ...sets.ride].filter(Boolean);
    },
    startVehicleClips() {
      this.playVehicleSlot(0);
      this._ridesArmed = true;
      this._nextRide = 0;
    },
    playVehicleSlot(slot) {
      const entry = VEHICLE_ORDER[slot];
      if (!entry) return;
      const flash = slot === 0 ? '#fff' : '#000';
      if (entry.set === 'motor') {
        if (this._videoUrl) this.playClip(this.$refs.motorVideo, flash, MOTOR_VIDEO.length);
        return;
      }
      const video = this._clipEls && this._clipEls.ride[entry.index];
      const bar = SONG_BEAT.beat * SONG_BEAT.beatsPerBar * RIDE_BARS.length;
      if (video && video.src && video.readyState >= 2) this.playClip(video, flash, bar, bar);
    },
    playClip(video, flashColor, fallbackLength, showFor = null) {
      const flash = this.$refs.motorFlash;
      if (!video) return;
      if (!this._clipTLs) this._clipTLs = new Map();
      video.currentTime = 0;
      video.onended = () => this.hideClip(video);
      if (this._clipTLs.has(video)) this._clipTLs.get(video).kill();
      const flickerOut = MOTOR_VIDEO.flickerOut.reduce((sum, d) => sum + d, 0);
      const full = Number.isFinite(video.duration) ? video.duration : fallbackLength;
      const length = showFor ? Math.min(showFor, full) : full;
      gsap.set(flash, { backgroundColor: flashColor });
      const tl = gsap.timeline().set(video, { opacity: 1 });
      MOTOR_VIDEO.flashIn.forEach((duration, i) => {
        tl.set(flash, { opacity: i % 2 === 0 ? 1 : 0 }).to({}, { duration });
      });
      tl.set(flash, { opacity: 0 });
      MOTOR_VIDEO.flickerOut.forEach((duration, i) => {
        tl.set(video, { opacity: i % 2 === 0 ? 0 : 1 }, i === 0 ? Math.max(0, length - flickerOut) : '>')
          .to({}, { duration });
      });
      tl.call(() => this.hideClip(video));
      this._clipTLs.set(video, tl);
      const played = video.play();
      if (played) played.catch(err => { console.warn('Video clip could not play:', err); this.hideClip(video); });
    },
    hideClip(video) {
      if (!video) return;
      if (this._clipTLs && this._clipTLs.has(video)) {
        this._clipTLs.get(video).kill();
        this._clipTLs.delete(video);
      }
      gsap.set([video, this.$refs.motorFlash], { opacity: 0 });
      video.pause();
    },
    rideCues() {
      const bar = SONG_BEAT.beat * SONG_BEAT.beatsPerBar;
      return VEHICLE_ORDER.slice(1).map((entry, i) => (i in RIDE_PINNED
        ? RIDE_PINNED[i]
        : SONG_BEAT.first + bar * (RIDE_BARS.firstBar + i * RIDE_BARS.everyBars)));
    },
    meCues() {
      return ME_URLS.map((url, i) => INTRO_BEAT.first + INTRO_BEAT.beat * (ME_BEATS.first + i * ME_BEATS.every));
    },
    playDueClip(set, cues, nextKey, showFor) {
      if (this[nextKey] >= cues.length) return;
      const now = this.songTime();
      if (now === null || now < cues[this[nextKey]]) return;
      const late = now - cues[this[nextKey]] > CLIP_LATE;
      const video = this._clipEls && this._clipEls[set][this[nextKey]];
      this[nextKey]++;
      if (!late && video && video.src && video.readyState >= 2) this.playClip(video, '#000', showFor, showFor);
    },
    updateRides() {
      if (!this._meCueTimes) {
        this._meCueTimes = this.meCues();
        this._nextMe = 0;
      }
      this.playDueClip('me', this._meCueTimes, '_nextMe', INTRO_BEAT.beat * ME_BEATS.show);
      if (!this._ridesArmed) return;
      if (!this._rideCueTimes) this._rideCueTimes = this.rideCues();
      const cues = this._rideCueTimes;
      if (this._nextRide >= cues.length) return;
      const now = this.songTime();
      if (now === null || now < cues[this._nextRide]) return;
      const late = now - cues[this._nextRide] > CLIP_LATE;
      this._nextRide++;
      if (!late) this.playVehicleSlot(this._nextRide);
    },
    initVhs() {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(size, size);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() * 255;
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      this.$refs.vhs.style.setProperty('--vhs-noise', `url(${canvas.toDataURL()})`);
    },
    scheduleGlitch() {
      this.later(() => {
        this.glitch();
        this.scheduleGlitch();
      }, randomIn(GLITCH_INTERVAL) * 1000);
    },
    glitch() {
      const length = randomIn(GLITCH_LENGTH);
      const frames = Math.max(2, Math.round(length / 0.04));
      for (let f = 0; f < frames; f++) {
        this.later(() => {
          this.glitchFrame(f, 1);
        }, (f * length / frames) * 1000);
      }
      this.later(() => {
        this.glitching = false;
        this._fringeSplitPx = 0;
        this._glitchShiftPx = 0;
        this.glitchStyle = {};
        this.glitchBars = [];
      }, length * 1000);
    },
    glitchFrame(id, k) {
      const shift = (Math.random() - 0.5) * 2 * GLITCH_SHIFT * k;
      const split = Math.min(40, (2 + Math.random() * 5) * k);
      this.glitching = true;
      this._fringeSplitPx = split;
      this._glitchShiftPx = shift;
      this.glitchStyle = {
        '--glitch-x': `${shift.toFixed(1)}px`,
        '--glitch-split': `${split.toFixed(1)}px`
      };
      const bars = 1 + Math.floor(Math.random() * 3 * k);
      this.glitchBars = Array.from({ length: bars }, (_, i) => ({
        id: `${id}-${i}`,
        top: Math.random() * 100,
        height: 2 + Math.random() * 18 * k,
        shift: (Math.random() - 0.5) * 80 * k,
        opacity: Math.min(0.9, (0.15 + Math.random() * 0.35) * Math.sqrt(k)),
        tint: GLITCH_TINTS[Math.floor(Math.random() * GLITCH_TINTS.length)]
      }));
    },
    prepareEntrance() {
      const camera = this._camera;
      camera.position.z = CAMERA_Z + WARP.distance;
      camera.fov = WARP.fov;
      camera.updateProjectionMatrix();
      this.updateEntrance();
      // Barely visible, so the browser sets up the layer before the fly-in instead of during it.
      gsap.set(this.$refs.threeContainer, { opacity: WARP.warmOpacity });
    },
    updateEntrance() {
      // Far away the dots pile up in the middle of the screen. Fade and grow them with
      // how far they have spread (0 = one spot, 1 = full screen) so that never shows.
      const camera = this._camera;
      const halfHeight = (z, fov) => z * Math.tan(THREE.MathUtils.degToRad(fov / 2));
      const spread = Math.min(1, halfHeight(CAMERA_Z, CAMERA_FOV) / halfHeight(camera.position.z, camera.fov));
      const opacity = THREE.MathUtils.smoothstep(spread, WARP.reveal[0], WARP.reveal[1]);
      gsap.set(this.$refs.threeContainer, { opacity: Math.max(WARP.warmOpacity, opacity) });
      if (this.morphingToFace) return;
      this.points.material.size = FACE_DOT_SIZE * camera.position.z / CAMERA_Z * Math.max(WARP.minDot, spread);
    },
    animateThreeContainer() {
      const camera = this._camera;
      // A late frame should slow the fly-in down slightly instead of making it jump ahead.
      if (this.lowPower) gsap.ticker.lagSmoothing(100, 33);
      else gsap.ticker.lagSmoothing(50, 17);
      gsap.to(camera, {
        fov: CAMERA_FOV,
        delay: WARP.delay,
        duration: WARP.duration,
        ease: 'expo.out',
        onUpdate: () => camera.updateProjectionMatrix()
      });
      gsap.to(camera.position, {
        z: CAMERA_Z,
        delay: WARP.delay,
        duration: WARP.duration,
        ease: 'expo.out',
        onUpdate: () => this.updateEntrance(),
        onComplete: () => {
          this.updateEntrance();
          gsap.ticker.lagSmoothing(500, 33);
          this._entranceDone();
        }
      });
    },
    measure() {
      const rect = this.$el.getBoundingClientRect();
      this.width = Math.round(rect.width) || window.innerWidth;
      this.height = Math.round(rect.height) || window.innerHeight;
      const visible = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      this.offsetY = Math.max(0, Math.round((this.height - visible) / 2));
    },
    whenViewportSettled(callback) {
      // On mobile the keyboard from the passcode form is still closing when the intro
      // mounts, which changes the visible viewport and would shift the dots mid-fade.
      // Wait until it stops resizing, then lay out once and fade in.
      const vv = window.visualViewport;
      if (!IS_MOBILE || !vv) { callback(); return; }
      let quiet = null;
      let cap = null;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        vv.removeEventListener('resize', bump);
        if (quiet) this.cancelTimer(quiet);
        if (cap) this.cancelTimer(cap);
        if (!this._unmounted) callback();
      };
      const bump = () => {
        if (quiet) this.cancelTimer(quiet);
        quiet = this.later(finish, VIEWPORT_SETTLE_QUIET * 1000);
      };
      vv.addEventListener('resize', bump);
      bump();
      cap = this.later(finish, VIEWPORT_SETTLE_MAX * 1000);
    },
    applyViewport() {
      if (!this._renderer || !this._camera) return;
      if (this._sizedW !== this.width || this._sizedH !== this.height) {
        this._renderer.setSize(this.width, this.height);
        this._sizedW = this.width;
        this._sizedH = this.height;
        if (this._travelRenderer) this._travelRenderer.setSize(this.width, this.height);
      }
      this._camera.aspect = this.width / this.height;
      if (this.offsetY) this._camera.setViewOffset(this.width, this.height, 0, this.offsetY, this.width, this.height);
      else this._camera.clearViewOffset();
      this._camera.updateProjectionMatrix();
    },
    handleResize() {
      if (this._settling) return;
      this.measure();
      this.applyViewport();
      this.layoutFaceImage();
    },
    async useResampledPhoto() {
      // Mobile browsers shrink large images cheaply on composited layers, which looks
      // pixelated; pre-resample the photo to its on-screen device-pixel size instead.
      try {
        const img = this.$refs.faceImage;
        const source = new Image();
        source.src = this._photoUrl;
        await source.decode();
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const targetW = Math.round(parseFloat(img.style.width) * dpr);
        if (!targetW || targetW >= source.naturalWidth) return;
        const targetH = Math.round(targetW * source.naturalHeight / source.naturalWidth);
        let current = source;
        let w = source.naturalWidth;
        let h = source.naturalHeight;
        const step = (nw, nh) => {
          const canvas = document.createElement('canvas');
          canvas.width = nw;
          canvas.height = nh;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(current, 0, 0, nw, nh);
          current = canvas;
          w = nw;
          h = nh;
        };
        while (w / 2 >= targetW) step(Math.round(w / 2), Math.round(h / 2));
        if (w !== targetW) step(targetW, targetH);
        const blob = await new Promise(resolve => current.toBlob(resolve, 'image/jpeg', 0.92));
        if (!blob) return;
        this._resampledPhotoUrl = URL.createObjectURL(blob);
        img.src = this._resampledPhotoUrl;
      } catch (err) {
        console.warn('Photo resample failed, using original:', err);
      }
    },
    layoutFaceImage() {
      const frame = this._faceImageFrame;
      const img = this.$refs.faceImage;
      if (!frame || !img || !this._camera) return;
      const fov = THREE.MathUtils.degToRad(CAMERA_FOV);
      const pxPerUnit = (this.height / 2) / (CAMERA_Z * Math.tan(fov / 2));
      const fit = this._faceFit || { cx: 0, cy: 0, scale: 1 };
      const unit = fit.scale * pxPerUnit;
      const k = frame.scale * FACE_SCALE * unit;
      img.style.width = `${frame.width * k}px`;
      img.style.height = `${frame.height * k}px`;
      img.style.left = `${this.width / 2 - (frame.cx + 0.5) * k - fit.cx * unit}px`;
      img.style.top = `${this.height / 2 - this.offsetY - (frame.cy + 0.5) * k + fit.cy * unit}px`;
    },
    swapToFaceImage() {
      const img = this.$refs.faceImage;
      const dots = this.$refs.threeContainer;
      const tl = gsap.timeline({ delay: IMAGE_SWAP_START });
      IMAGE_FLICKER.forEach((duration, i) => {
        const on = i % 2 === 0;
        tl.set(img, { opacity: on ? IMAGE_FLICKER_OPACITY : 0 })
          .set(dots, { opacity: on ? 0 : 1 })
          .to({}, { duration });
      });
      const photoOff = tl.duration();
      tl.call(() => this.shakeFace(), null, photoOff)
        .set(img, { opacity: 0 }, photoOff)
        .set(dots, { opacity: 1 }, photoOff)
        .call(() => this.startRingLoading(VEHICLE_PHASES, null, () => this.startBikeSequence(),
          { at: SONG_CUES.approach, after: this.bikeSequenceLength() }), null,
          photoOff + FACE_SHAKE.out + FACE_SHAKE.back + FACE_HOLD)
        .call(() => this.startVehicleClips(), null,
          photoOff + FACE_SHAKE.out + FACE_SHAKE.back + FACE_HOLD + this.ringSwapLead());
      this._imageTL = tl;
    },
    pixelRatio() {
      return Math.min(window.devicePixelRatio || 1, IS_MOBILE && !this.lowPower ? 3 : 2);
    },
    initThree() {
      const scene = markRaw(new THREE.Scene());
      const camera = markRaw(new THREE.PerspectiveCamera(CAMERA_FOV, this.width / this.height, 0.1, CAMERA_Z + WARP.distance + 1000));
      const renderer = markRaw(new THREE.WebGLRenderer({ antialias: true, alpha: true }));
      renderer.setPixelRatio(this.pixelRatio());
      renderer.setSize(this.width, this.height);
      renderer.setClearColor(0x000000, 0);

      const canvasContainer = this.$refs.canvasContainer;
      if (canvasContainer) {
        canvasContainer.appendChild(renderer.domElement);
      }

      const numPoints = POINT_COUNT;
      const positions = [];
      const colors = [];
      this._pointsBasePositions = [];
      // Per dot: amplitude x/y/z, speed x/y/z, phase.
      const motion = new Float32Array(numPoints * MOTION_STRIDE);
      this._pointsMotion = motion;

      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const aspect = this.width / this.height;
      for (let i = 0; i < numPoints; i++) {
        const z = (Math.random() * 2 - 1) * 500;
        const halfH = (800 - z) * tanHalfFov * 1.05;
        const x = (Math.random() * 2 - 1) * Math.max(this.width, halfH * aspect);
        const y = (Math.random() * 2 - 1) * Math.max(this.height, halfH * (1 + 2 * this.offsetY / this.height));
        positions.push(x, y, z);
        this._pointsBasePositions.push(x, y, z);

        colors.push(1, 1, 1);

        motion.set([
          Math.random() * 5 + 2,
          Math.random() * 5 + 2,
          Math.random() * 3,
          Math.random() * 1.5 + 0.5,
          Math.random() * 1.5 + 0.5,
          Math.random() * 0.8 + 0.2,
          Math.random() * Math.PI * 2
        ], i * MOTION_STRIDE);
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

      const material = new THREE.PointsMaterial({
        size: FACE_DOT_SIZE,
        vertexColors: true
      });

      this.points = markRaw(new THREE.Points(geometry, material));
      this.points.renderOrder = 1;

      this._fringes = markRaw([0xff003c, 0x00dcff].map((color, i) => {
        const fringe = new THREE.Points(geometry, new THREE.PointsMaterial({
          size: 1,
          vertexColors: true,
          color,
          transparent: true,
          opacity: FRINGE_OPACITY,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        }));
        fringe.userData.side = i === 0 ? 1 : -1;
        fringe.renderOrder = 0;
        scene.add(fringe);
        return fringe;
      }));
      scene.add(this.points);

      this._orbitDots = Array.from({ length: ORBIT.dots }, () => ({
        along: (Math.random() - 0.5) * (Math.random() + 0.15) * 2 * ORBIT.spread,
        across: (Math.random() - 0.5) * Math.random() * 2 * ORBIT.width,
        phase: Math.random() * Math.PI * 2,
        speed: 3 + Math.random() * 5
      }));
      const orbitGeometry = new THREE.BufferGeometry();
      orbitGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(ORBIT.dots * 3), 3));
      const orbitColors = new Float32Array(ORBIT.dots * 3);
      this._orbitDots.forEach((d, i) => {
        const v = 1 - Math.min(1, Math.abs(d.along) / ORBIT.spread) * 0.8;
        orbitColors[i * 3] = orbitColors[i * 3 + 1] = orbitColors[i * 3 + 2] = v;
      });
      orbitGeometry.setAttribute('color', new THREE.Float32BufferAttribute(orbitColors, 3));
      this._orbit = markRaw(new THREE.Points(orbitGeometry, new THREE.PointsMaterial({
        size: 1,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false
      })));
      this._orbit.renderOrder = 2;
      this._orbit.visible = false;
      scene.add(this._orbit);

      camera.position.z = CAMERA_Z;

      this._scene = scene;
      this._camera = camera;
      this._renderer = renderer;
      this.applyViewport();
    },
    animate() {
      const animateLoop = () => {
        this._rafId = requestAnimationFrame(animateLoop);
        const time = performance.now() * 0.001;
        const positions = this.points.geometry.attributes.position.array;
        const now = performance.now();
        const dt = this._lastFrame ? (now - this._lastFrame) / 1000 : 0;
        this._lastFrame = now;
        if (this._paused) return;

        if (!this.morphingToFace) {
          const base = this._pointsBasePositions;
          const motion = this._pointsMotion;
          for (let k = 0, m = 0; k < base.length; k += 3, m += MOTION_STRIDE) {
            const phase = motion[m + 6];
            positions[k] = base[k] + motion[m] * Math.sin(time * motion[m + 3] + phase);
            positions[k + 1] = base[k + 1] + motion[m + 1] * Math.cos(time * motion[m + 4] + phase);
            positions[k + 2] = base[k + 2] + motion[m + 2] * Math.sin(time * motion[m + 5] + phase);
          }
        }

        if (this._counting) this.updateLoading(dt);
        if (this._scanActive) this.applyScan(positions);
        if (this._orbit.visible) this.updateOrbit(time);
        this.updateRides();
        this.updateTravel(dt);
        this.updatePlanet();
        this.points.geometry.attributes.position.needsUpdate = true;
        this.updateFringes();
        if (this._wipShown) return;
        this._renderer.render(this._scene, this._camera);
        if (this._travelRenderer) this._travelRenderer.render(this._travelScene, this._camera);
      };

      animateLoop();
    },
    morphPoints(targets, gray, duration, ease) {
      const posAttr = this.points.geometry.attributes.position;
      const colAttr = this.points.geometry.attributes.color;
      const pos = posAttr.array;
      const col = colAttr.array;
      const startPos = Float32Array.from(pos);
      const startCol = Float32Array.from(col);
      const count = Math.min(targets.length, pos.length / 3);
      const state = { t: 0 };

      if (this._morphTween) this._morphTween.kill();
      this._morphTween = gsap.to(state, {
        t: 1,
        duration,
        ease,
        onUpdate: () => {
          const t = state.t;
          for (let i = 0; i < count; i++) {
            const index = i * 3;
            const target = targets[i];
            pos[index] = startPos[index] + (target.x - startPos[index]) * t;
            pos[index + 1] = startPos[index + 1] + (target.y - startPos[index + 1]) * t;
            pos[index + 2] = startPos[index + 2] + (target.z - startPos[index + 2]) * t;
            if (gray) {
              const v = gray[i];
              col[index] = startCol[index] + (v - startCol[index]) * t;
              col[index + 1] = startCol[index + 1] + (v - startCol[index + 1]) * t;
              col[index + 2] = startCol[index + 2] + (v - startCol[index + 2]) * t;
            }
          }
          posAttr.needsUpdate = true;
          if (gray) colAttr.needsUpdate = true;
        }
      });
    },
    prepareRing() {
      const count = POINT_COUNT;
      const ring = [];
      const ringFrac = new Float32Array(count);
      const pxPerUnit = (this.height / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
      this._ringDotSize = RING_DOT_PX * DOT_SCALE / pxPerUnit;
      for (let i = 0; i < count; i++) {
        const angle = Math.atan2(this._pointsBasePositions[i * 3 + 1], this._pointsBasePositions[i * 3]);
        const frac = (((Math.PI / 2 - angle) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI);
        const slot = Math.floor(frac * RING_DOTS) % RING_DOTS;
        const slotAngle = Math.PI / 2 - (slot / RING_DOTS) * 2 * Math.PI;
        ring.push({ x: Math.cos(slotAngle) * RING_RADIUS, y: Math.sin(slotAngle) * RING_RADIUS, z: 0 });
        ringFrac[i] = slot / RING_DOTS;
      }
      this._ringFrac = ringFrac;
      this._ringTargets = markRaw(ring);
    },
    loadingRing() {
      const ring = this._ringTargets;
      this.later(() => {
        const voiceDone = this.speak('accessGranted');
        voiceDone.then(() => !this._unmounted && this.later(() => this.playSong(), SONG_DELAY * 1000));
        voiceDone.then(() => !this._unmounted && this.later(() => {
          this.morphingToFace = true;
          this._dimState = { level: 1 };
          this._dimTween = gsap.to(this._dimState, {
            level: RING_DIM, duration: RING_FORM_DURATION, ease: 'power2.inOut',
            onUpdate: () => this.fillRing(this._shownProgress)
          });
          this.morphPoints(ring, null, RING_FORM_DURATION, 'power3.inOut');
          gsap.to(this.points.material, { size: this._ringDotSize, duration: RING_FORM_DURATION, ease: 'power3.inOut' });
          gsap.to(this.$refs.counter, { opacity: 1, duration: 0.15, ease: 'power1.out' });
          const pxPerUnit = (this.height / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
          this._orbit.material.size = ORBIT.dotPx * DOT_SCALE / pxPerUnit;
          this._orbit.visible = true;
          gsap.to(this._orbit.material, { opacity: 1, duration: 0.6, ease: 'power1.out', delay: RING_FORM_DURATION * 0.6 });
          this._counting = true;
        }, PERSONALITY_DELAY * 1000));
      }, FIRST_VOICE_DELAY * 1000);
    },
    shapeDotSize(fit) {
      return FACE_DOT_SIZE * (fit ? Math.min(1, fit.scale) : 1);
    },
    scanIn(face, allShapes, dotSize = FACE_DOT_SIZE) {
      let top = -Infinity;
      let bottom = Infinity;
      allShapes.forEach(shape => shape.forEach(p => {
        if (p.y > top) top = p.y;
        if (p.y < bottom) bottom = p.y;
      }));
      top += 10;
      bottom -= 10;
      this._scan = { targets: face, y: top };

      const fov = THREE.MathUtils.degToRad(CAMERA_FOV);
      const halfWidth = CAMERA_Z * Math.tan(fov / 2) * (this.width / this.height) * 1.02;
      const order = face.map((p, i) => i).sort((a, b) => face[a].x - face[b].x);
      const lineX = new Float32Array(face.length);
      order.forEach((pointIndex, rank) => {
        lineX[pointIndex] = -halfWidth + ((rank + 0.5) / face.length) * 2 * halfWidth;
      });
      this._lineX = lineX;

      this.later(() => {
        this.morphingToFace = true;
        const line = face.map((p, i) => ({ x: lineX[i], y: top, z: 0 }));
        const white = new Float32Array(face.length).fill(1);
        this.morphPoints(line, white, LINE_FORM_DURATION, 'power3.inOut');
        gsap.to(this.points.material, { size: dotSize, duration: LINE_FORM_DURATION, ease: 'power3.inOut' });
      }, LINE_FORM_START * 1000);

      this._scanTween = gsap.to(this._scan, {
        y: bottom,
        delay: SCAN_START,
        duration: SCAN_DURATION,
        ease: 'none',
        onStart: () => {
          if (this._morphTween) this._morphTween.kill();
          this._scanActive = true;
        }
      });
    },
    startBikeSequence() {
      this.hideLoadingRing();
      const bike = this._bikeViews;
      if (this._loadFailed || !bike || !bike.length) return;
      this.scanIn(bike[0], bike, this.shapeDotSize(this._bikeFit));
      this.rotateThrough([...bike.slice(1), bike[0]]);
      const rotationEnd = ROTATION_START + (bike.length - 1) * VIEW_INTERVAL;
      this.later(() => this.startRingLoading(APPROACH_PHASES, null, () => this.startCountdown(),
        { at: this.songLength() - PLANET.soundLead, after: this.countdownLength() }), (rotationEnd + BIKE_HOLD) * 1000);
    },
    digitTargets(digit) {
      const visible = this.height - 2 * this.offsetY;
      const h = Math.round(visible * COUNTDOWN.height);
      const pad = COUNTDOWN.stroke * 2;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(h * 0.9) + pad * 2;
      canvas.height = h + pad * 2;
      const ctx = canvas.getContext('2d');
      ctx.translate(pad + (canvas.width - pad * 2 - h) / 2, pad);
      ctx.scale(h, h);
      ctx.lineWidth = COUNTDOWN.stroke / h;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      DIGIT_PATHS[digit](ctx);
      ctx.stroke();
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const pxPerUnit = (this.height / 2) / (CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV) / 2));
      const spots = [];
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          if (data[(y * canvas.width + x) * 4 + 3] > 127) {
            spots.push({ x: (x + 0.5 - canvas.width / 2) / pxPerUnit, y: -(y + 0.5 - canvas.height / 2) / pxPerUnit, z: 0 });
          }
        }
      }
      for (let i = spots.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [spots[i], spots[j]] = [spots[j], spots[i]];
      }
      return Array.from({ length: POINT_COUNT }, (_, i) => spots[i % spots.length]);
    },
    startCountdown() {
      this.hideLoadingRing();
      const pxPerUnit = (this.height / 2) / (CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV) / 2));
      const white = new Float32Array(POINT_COUNT).fill(1);
      const step = COUNTDOWN.morph + COUNTDOWN.hold;
      COUNTDOWN.digits.forEach((digit, i) => {
        this.later(() => {
          this.morphPoints(this.digitTargets(digit), white, COUNTDOWN.morph, 'power3.inOut');
          if (i === 0) gsap.to(this.points.material, { size: COUNTDOWN.dotPx * DOT_FACTOR / pxPerUnit, duration: COUNTDOWN.morph, ease: 'power3.inOut' });
        }, (LINE_FORM_START + i * step) * 1000);
      });
      this.later(() => this.hitPlanet(), this.countdownLength() * 1000);
    },
    addWorldExtras(extras) {
      if (!extras.length) return;
      const pos = this.points.geometry.attributes.position.array;
      const start = new Float32Array(extras.length * 3);
      for (let i = 0; i < extras.length; i++) {
        const from = Math.floor(Math.random() * POINT_COUNT) * 3;
        start[i * 3] = pos[from];
        start[i * 3 + 1] = pos[from + 1];
        start[i * 3 + 2] = pos[from + 2];
      }
      const geometry = new THREE.BufferGeometry();
      const attr = new THREE.Float32BufferAttribute(Float32Array.from(start), 3);
      geometry.setAttribute('position', attr);
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(extras.length * 3).fill(1), 3));
      const extra = markRaw(new THREE.Points(geometry, this.points.material));
      extra.renderOrder = 1;
      this._scene.add(extra);
      this._worldExtras = extra;
      const state = { t: 0 };
      this._extrasTween = gsap.to(state, {
        t: 1,
        duration: WORLD_HANDOFF.morph,
        ease: 'power3.inOut',
        onUpdate: () => {
          const out = attr.array;
          for (let i = 0; i < extras.length; i++) {
            const k = i * 3;
            out[k] = start[k] + (extras[i].x - start[k]) * state.t;
            out[k + 1] = start[k + 1] + (extras[i].y - start[k + 1]) * state.t;
            out[k + 2] = start[k + 2] * (1 - state.t);
          }
          attr.needsUpdate = true;
        }
      });
    },
    morphToWorld() {
      const visibleH = this.height - 2 * this.offsetY;
      const { island, sea } = worldScreenPoints(this.width, visibleH);
      const pxPerUnit = (this.height / 2) / (CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV) / 2));
      for (let i = sea.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [sea[i], sea[j]] = [sea[j], sea[i]];
      }
      const toWorld = p => ({ x: (p.x - this.width / 2) / pxPerUnit, y: -(p.y - visibleH / 2) / pxPerUnit, z: 0 });
      const spots = [...island, ...sea].map(toWorld);
      const targets = Array.from({ length: POINT_COUNT }, (_, i) => spots[i % spots.length]);
      const white = new Float32Array(POINT_COUNT).fill(1);
      this.morphPoints(targets, white, WORLD_HANDOFF.morph, 'power3.inOut');
      gsap.to(this.points.material, { size: WORLD_HANDOFF.dotPx / pxPerUnit, duration: WORLD_HANDOFF.morph, ease: 'power3.inOut' });
      this.addWorldExtras(spots.slice(POINT_COUNT));
      if (this._travel) gsap.to(this._travel.material, { opacity: 0, duration: WORLD_HANDOFF.morph, ease: 'power1.in' });
      this.later(() => this.$emit('show-world'), WORLD_HANDOFF.morph * 1000);
    },
    songLength() {
      const song = this._song;
      return song && Number.isFinite(song.duration) && song.duration > 0 ? song.duration : SONG_LENGTH;
    },
    countdownLength() {
      return LINE_FORM_START + COUNTDOWN.digits.length * (COUNTDOWN.morph + COUNTDOWN.hold);
    },
    planetCenter() {
      const visibleH = this.height - 2 * this.offsetY;
      return { x: this.width / 2, y: this.offsetY + visibleH * PLANET.top };
    },
    startPlanet() {
      const planet = this.$refs.planet;
      const now = this.songTime();
      this._planet = {
        start: now === null ? null : now,
        end: this.songLength(),
        startedAt: performance.now(),
        hitting: false
      };
      const { x, y } = this.planetCenter();
      gsap.set(planet, {
        left: x, top: y, width: PLANET.basePx, height: PLANET.basePx,
        xPercent: -50, yPercent: -50, scale: PLANET.startPx / PLANET.basePx, opacity: 0
      });
      gsap.to(planet, { opacity: 1, duration: PLANET.fadeIn, ease: 'power1.out' });
    },
    updatePlanet() {
      const state = this._planet;
      if (!state || state.hitting) return;
      const now = this.songTime();
      let p;
      if (now !== null && state.start !== null) {
        p = (now - state.start) / (state.end - state.start);
      } else {
        const total = (state.end - (state.start || 0)) || 1;
        p = (performance.now() - state.startedAt) / 1000 / total;
      }
      p = Math.min(1, Math.max(0, p));
      const endPx = Math.min(this.width, this.height) * PLANET.endFrac;
      const size = PLANET.startPx / (1 - p * (1 - PLANET.startPx / endPx));
      const { x, y } = this.planetCenter();
      gsap.set(this.$refs.planet, { left: x, top: y, scale: size / PLANET.basePx });
    },
    hitPlanet() {
      const planet = this.$refs.planet;
      const played = playSound('transition');
      if (played) played.catch(err => console.warn('Planet sound could not play:', err));
      if (this._planet) this._planet.hitting = true;
      const { x, y } = this.planetCenter();
      const cover = 2 * Math.hypot(Math.max(x, this.width - x), Math.max(y, this.height - y)) * 1.1;
      const tl = gsap.timeline({ onComplete: () => this.showWorkInProgress() });
      tl.to(planet, { scale: cover / PLANET.basePx, opacity: 1, duration: PLANET.hit, ease: 'expo.in' }, 0);
      if (this._travelState) {
        this._travelState.boost = 1;
        tl.to(this._travelState, { boost: PLANET.hitSpeed, duration: PLANET.hit, ease: 'expo.in' }, 0);
      }
      this._wipTL = tl;
    },
    showWorkInProgress() {
      gsap.set(this.$refs.wip, { opacity: 1 });
      const text = this.$refs.wipText;
      gsap.set(text, { opacity: 0 });
      this._wipTextTL = gsap.set(text, { opacity: 1, delay: WIP_TEXT.delay });
      this.onWhite = true;
      this._wipShown = true;
      gsap.set([this.$refs.threeContainer, this.$refs.travelContainer, this.$refs.planet], { opacity: 0 });
    },
    startTravel() {
      if (this._travel) return;
      const camera = this._camera;
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
      const aspect = this.width / this.height;
      const positions = new Float32Array(TRAVEL.dots * 3);
      for (let i = 0; i < TRAVEL.dots; i++) {
        const z = TRAVEL.near - Math.random() * TRAVEL.depth;
        const halfH = (camera.position.z - z) * tanHalfFov * 1.05;
        positions[i * 3] = (Math.random() * 2 - 1) * halfH * aspect;
        positions[i * 3 + 1] = (Math.random() * 2 - 1) * halfH;
        positions[i * 3 + 2] = z;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(TRAVEL.dots * 3).fill(1), 3));
      this._travelAge = new Float32Array(TRAVEL.dots).fill(TRAVEL.fadeIn);
      const material = new THREE.PointsMaterial({
        size: FACE_DOT_SIZE,
        vertexColors: true,
        transparent: true,
        opacity: TRAVEL.opacity,
        depthWrite: false
      });
      const field = markRaw(new THREE.Points(geometry, material));
      const scene = markRaw(new THREE.Scene());
      scene.add(field);
      const renderer = markRaw(new THREE.WebGLRenderer({ antialias: true, alpha: true }));
      renderer.setPixelRatio(this.pixelRatio());
      renderer.setSize(this.width, this.height);
      renderer.setClearColor(0x000000, 0);
      this.$refs.travelContainer.appendChild(renderer.domElement);
      this._travelScene = scene;
      this._travelRenderer = renderer;
      this._travel = field;
      this._travelState = { warp: -WARP.distance, travelled: 0, boost: 1 };
      this.startPlanet();
      field.position.z = this._travelState.warp;
      gsap.to(this._travelState, { warp: 0, duration: WARP.duration, ease: 'expo.out' });
    },
    updateTravel(dt) {
      if (!this._travel) return;
      const state = this._travelState;
      state.travelled += TRAVEL.speed * (state.boost || 1) * dt;
      const offset = state.warp + state.travelled;
      this._travel.position.z = offset;
      this._travel.position.x = this.points.position.x;
      if (state.warp < -1) return;
      const camZ = this._camera.position.z;
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) * 1.05;
      const aspect = this.width / this.height;
      const posAttr = this._travel.geometry.attributes.position;
      const colAttr = this._travel.geometry.attributes.color;
      const pos = posAttr.array;
      const col = colAttr.array;
      const age = this._travelAge;
      let moved = false;
      let faded = false;
      for (let i = 0; i < TRAVEL.dots; i++) {
        const k = i * 3;
        const distance = camZ - (pos[k + 2] + offset);
        const halfH = distance * tanHalfFov;
        const gone = distance < TRAVEL.minDistance || Math.abs(pos[k]) > halfH * aspect || Math.abs(pos[k + 1]) > halfH;
        if (gone) {
          const d = TRAVEL.minDistance + Math.random() * (TRAVEL.depth - TRAVEL.minDistance);
          const h = d * tanHalfFov;
          pos[k] = (Math.random() * 2 - 1) * h * aspect;
          pos[k + 1] = (Math.random() * 2 - 1) * h;
          pos[k + 2] = camZ - d - offset;
          age[i] = 0;
          moved = true;
        }
        if (age[i] < TRAVEL.fadeIn) {
          age[i] = Math.min(TRAVEL.fadeIn, age[i] + dt);
          const v = age[i] / TRAVEL.fadeIn;
          col[k] = v;
          col[k + 1] = v;
          col[k + 2] = v;
          faded = true;
        }
      }
      if (moved) posAttr.needsUpdate = true;
      if (faded) colAttr.needsUpdate = true;
    },
    startRingLoading(phases, finalTitle, onDone, cue = null) {
      this._scanActive = false;
      this._phases = phases;
      this._loadingCue = cue;
      this._loadingStart = null;
      this._finalTitle = finalTitle;
      this._onLoadingDone = onDone;
      this._finalRender = false;
      this._phaseElapsed = 0;
      this._stepWait = 0;
      this._shownProgress = 0;
      this.displayPercent = 0;
      this.loadingPhase = phases[0].title;

      gsap.killTweensOf(this.points.material, 'size');
      gsap.killTweensOf(this.$refs.counter);
      gsap.set(this.$refs.counter, { opacity: 0 });
      gsap.killTweensOf(this._orbit.material);
      this._orbit.material.opacity = 0;
      const dots = this.$refs.threeContainer;
      const tl = gsap.timeline();
      RING_SWAP.flicker.forEach((duration, i) => {
        tl.set(dots, { opacity: i % 2 === 0 ? 0 : 1 }).to({}, { duration });
      });
      tl.set(dots, { opacity: 0 })
        .to({}, { duration: RING_SWAP.gap })
        .call(() => this.placeRing())
        .to(dots, { opacity: 1, duration: RING_SWAP.appear, ease: 'power1.out' })
        .to(this.$refs.counter, { opacity: 1, duration: 0.15, ease: 'power1.out' }, '<')
        .to(this._orbit.material, { opacity: 1, duration: 0.6, ease: 'power1.out' }, '<')
        .call(() => { this._counting = true; }, null, '<');
      if (phases === APPROACH_PHASES) {
        tl.call(() => this.startTravel(), null, Math.max(0, this.ringSwapLead() - TRAVEL.early));
      }
      if (this._ringSwapTL) this._ringSwapTL.kill();
      this._ringSwapTL = tl;
    },
    placeRing() {
      if (this._morphTween) this._morphTween.kill();
      if (this._dimTween) this._dimTween.kill();
      this._dimState = { level: RING_DIM };
      const pos = this.points.geometry.attributes.position;
      const targets = this._ringTargets;
      for (let i = 0; i < targets.length; i++) {
        pos.array[i * 3] = targets[i].x;
        pos.array[i * 3 + 1] = targets[i].y;
        pos.array[i * 3 + 2] = targets[i].z;
      }
      pos.needsUpdate = true;
      this.fillRing(0);
      this.points.material.size = this._ringDotSize;
      this._orbit.visible = true;
    },
    shakeFace() {
      const count = this.faceTargetPositions.length;
      const data = new Float32Array(count * 7);
      for (let i = 0; i < count; i++) {
        const d = i * 7;
        const angle = Math.random() * Math.PI * 2;
        const burst = Math.random() * FACE_SHAKE.burst;
        data[d] = randomIn(FACE_SHAKE.swingSpeed);
        data[d + 1] = randomIn(FACE_SHAKE.swingSpeed);
        data[d + 2] = Math.random() * Math.PI * 2;
        data[d + 3] = Math.random() * Math.PI * 2;
        data[d + 4] = 0.3 + Math.random() * 0.7;
        data[d + 5] = Math.cos(angle) * burst;
        data[d + 6] = Math.sin(angle) * burst;
      }
      this._shake = { amount: 0, data, start: performance.now() };
      if (this._shakeTween) this._shakeTween.kill();
      this._shakeTween = gsap.timeline({ onComplete: () => { this._shake = null; } })
        .to(this._shake, { amount: 1, duration: FACE_SHAKE.out, ease: 'power2.out' })
        .to(this._shake, { amount: 0, duration: FACE_SHAKE.back, ease: 'sine.out' });
    },
    applyScan(pos) {
      const { targets, y } = this._scan;
      const lineX = this._lineX;
      const count = Math.min(targets.length, pos.length / 3);
      const shake = this._shake ? this._shake.amount : 0;
      const data = this._shake && this._shake.data;
      const time = this._shake ? (performance.now() - this._shake.start) / 1000 : 0;
      for (let i = 0; i < count; i++) {
        const index = i * 3;
        const t = targets[i];
        if (t.y >= y) {
          let ox = 0;
          let oy = 0;
          if (shake) {
            const d = i * 7;
            ox = (data[d + 5] + Math.sin(time * data[d] + data[d + 2]) * data[d + 4] * FACE_SHAKE.distance) * shake;
            oy = (data[d + 6] + Math.sin(time * data[d + 1] + data[d + 3]) * data[d + 4] * FACE_SHAKE.distance) * shake;
          }
          pos[index] = t.x + ox;
          pos[index + 1] = t.y + oy;
          pos[index + 2] = t.z;
        } else {
          pos[index] = lineX[i];
          pos[index + 1] = y;
          pos[index + 2] = 0;
        }
      }
    },
    rotateThrough(steps) {
      steps.forEach((targets, i) => {
        this.later(() => {
          if (this._scan) this._scan.targets = targets;
        }, (ROTATION_START + i * VIEW_INTERVAL) * 1000);
      });
    },
    playSong() {
      if (!this._song) return;
      this.audio = this._song;
      const started = playSound('song');
      if (started) started.catch(err => console.warn('Song could not play:', err));
    },
    initVoices() {
      this._song = sounds.song;
      this._voices = {};
      VOICES.forEach(key => { this._voices[key] = sounds[key]; });
      this._voiceQueue = Promise.resolve();
    },
    speak(key, onStart) {
      const play = () => new Promise(resolve => {
        const voice = this._voices && this._voices[key];
        if (!voice || this._unmounted) { if (onStart) onStart(); resolve(); return; }
        let done = false;
        let startedPlaying = false;
        const begin = () => {
          if (startedPlaying) return;
          startedPlaying = true;
          voice.removeEventListener('playing', begin);
          if (onStart) onStart();
        };
        const finish = () => {
          if (done) return;
          begin();
          done = true;
          this.cancelTimer(timeout);
          voice.removeEventListener('ended', finish);
          voice.removeEventListener('error', finish);
          resolve();
        };
        const timeout = this.later(finish, VOICE_TIMEOUT * 1000);
        voice.addEventListener('ended', finish);
        voice.addEventListener('error', finish);
        voice.addEventListener('playing', begin);
        const started = playSound(key);
        if (started) started.catch(err => { 
          console.warn('Voice-over could not play:', err);
          // The song and visuals follow the voice-over, so keep its time even when it is silent.
          const length = Number.isFinite(voice.duration) && voice.duration > 0 ? voice.duration : VOICE_LENGTH;
          this.later(finish, length * 1000);
        });
      });
      this._voiceQueue = this._voiceQueue.then(play);
      return this._voiceQueue;
    },

  },
  watch: {
    worldReady(ready) {
      if (!ready) return;
      this._handedOff = true;
      gsap.to(this.$el, { opacity: 0, duration: WORLD_HANDOFF.fade, ease: 'power1.out', onComplete: () => this.$emit('intro-done') });
    },
    '$route'() {
      this.applyViewport();
    },
  },
  beforeUnmount() {
    window.removeEventListener("resize", this.handleResize);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    if (window.visualViewport) window.visualViewport.removeEventListener("resize", this.handleResize);
    cancelAnimationFrame(this._rafId);
    this._timers.forEach(timer => clearTimeout(timer.id));
    this._timers.clear();
    if (this._paused) gsap.globalTimeline.resume();
    if (this._morphTween) this._morphTween.kill();
    if (this._imageTL) this._imageTL.kill();
    if (this._ringSwapTL) this._ringSwapTL.kill();
    if (this._wipTL) this._wipTL.kill();
    if (this._wipTextTL) this._wipTextTL.kill();
    if (this._camera) gsap.killTweensOf([this._camera, this._camera.position]);
    gsap.ticker.lagSmoothing(500, 33);
    if (this._shakeTween) this._shakeTween.kill();
    if (this._scanTween) this._scanTween.kill();
    if (this._finalTween) this._finalTween.kill();
    if (this._dimTween) this._dimTween.kill();
    if (this._orbit) gsap.killTweensOf(this._orbit.material);
    if (this._photoUrl) URL.revokeObjectURL(this._photoUrl);
    if (this._resampledPhotoUrl) URL.revokeObjectURL(this._resampledPhotoUrl);
    if (this._clipTLs) this._clipTLs.forEach(tl => tl.kill());
    this.clipVideos().forEach(video => video.pause());
    if (this._videoUrl) URL.revokeObjectURL(this._videoUrl);
    (this._clipBlobUrls || []).forEach(url => URL.revokeObjectURL(url));
    if (this._extrasTween) this._extrasTween.kill();
    if (this._travel) {
      gsap.killTweensOf([this._travelState, this._travel.material]);
      this._travel.geometry.dispose();
      this._travel.material.dispose();
    }
    if (this._travelRenderer) this._travelRenderer.dispose();
    if (this._worldExtras) this._worldExtras.geometry.dispose();
    if (this._renderer) {
      this._renderer.dispose();
    }
    if (this.audio && !this._handedOff) {
      gsap.killTweensOf(this.audio);
      this.audio.pause();
    }
    this.audio = null;
    this._unmounted = true;
    gsap.killTweensOf(this);
    if (this._voices) Object.values(this._voices).forEach(voice => voice.pause());
  }
};
</script>

<style scoped>
.three-container {
  opacity: 0;
}

.introSequence {
  background: #000;
  overflow: hidden;
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100vh;
  height: 100lvh;
}

.tv-screen {
  position: absolute;
  inset: 0;
  transform-origin: 50% 50%;
}

.loading-counter {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  opacity: 0;
  pointer-events: none;
  color: #fff;
  font-family: 'Fira Sans', sans-serif;
}


.phase-title {
  position: absolute;
  top: calc(50% + var(--title-offset));
  left: 0;
  right: 0;
  margin: 0;
  text-align: center;
  font-size: 12px;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  opacity: 0.6;
}

.phase-enter-active,
.phase-leave-active {
  transition: opacity 0.12s ease;
}

.phase-enter-from,
.phase-leave-to {
  opacity: 0;
}

.percent {
  font-size: 16px;
  letter-spacing: 0.15em;
  font-variant-numeric: tabular-nums;
  /* Black outline: keeps the numbers readable on top of the white planet. */
  -webkit-text-stroke: 3px #000;
  paint-order: stroke fill;
}

.motor-video {
  position: absolute;
  z-index: -1;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  pointer-events: none;
}

.motor-video--fit-width {
  object-fit: contain;
}

.motor-flash {
  position: absolute;
  z-index: -1;
  inset: 0;
  background: #fff;
  opacity: 0;
  pointer-events: none;
}

.face-image {
  position: absolute;
  opacity: 0;
  pointer-events: none;
  max-width: none;
  -webkit-mask-image: linear-gradient(to right, transparent, #000 6%, #000 94%, transparent);
  mask-image: linear-gradient(to right, transparent, #000 6%, #000 94%, transparent);
}

.vhs {
  position: fixed;
  inset: 0;
  z-index: 99;
  pointer-events: none;
  overflow: hidden;
}

.vhs>div {
  position: absolute;
}

.vhs-noise {
  inset: -50%;
  background-image: var(--vhs-noise);
  background-size: 256px 256px;
  opacity: 0.09;
  mix-blend-mode: screen;
  animation: vhs-static 0.4s steps(1) infinite;
}

/* Blending a full-screen layer is costly; at this opacity it looks nearly the same without. */
.introSequence.low-power:not(.on-white) .vhs-noise {
  mix-blend-mode: normal;
  opacity: 0.07;
}

.vhs-scanlines {
  inset: 0;
  background: repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0.35) 0, rgba(0, 0, 0, 0.35) 1px, transparent 1px, transparent 3px);
}

.vhs-vignette {
  inset: 0;
  background: radial-gradient(ellipse at center, transparent 55%, rgba(0, 0, 0, 0.65) 100%);
}

.vhs-glitch-bar {
  left: -5%;
  right: -5%;
  background-image: var(--vhs-noise);
  background-size: 256px 256px;
  background-blend-mode: multiply;
  mix-blend-mode: screen;
}

.planet {
  position: absolute;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 0 12px 2px rgba(255, 255, 255, 0.55), 0 0 40px 10px rgba(200, 220, 255, 0.18);
  opacity: 0;
  pointer-events: none;
  will-change: transform;
}

.wip-screen {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  opacity: 0;
  pointer-events: none;
}

.wip-text {
  margin: 0;
  color: #000;
  font-family: 'Fira Sans', sans-serif;
  font-size: 24px;
  font-weight: bold;
  text-transform: uppercase;
}

.introSequence.on-white .vhs-noise {
  mix-blend-mode: multiply;
  opacity: 0.18;
}

.introSequence.on-white .vhs-glitch-bar {
  mix-blend-mode: multiply;
}

.fringe {
  filter: drop-shadow(1px 0 0 rgba(255, 0, 60, 0.45)) drop-shadow(-1px 0 0 rgba(0, 220, 255, 0.45));
}

.introSequence.glitching .glitch-target {
  translate: var(--glitch-x, 0) 0;
}

.introSequence.glitching .fringe,
.introSequence.glitching .glitch-fringe {
  filter: drop-shadow(var(--glitch-split, 4px) 0 0 rgba(255, 0, 60, 0.85)) drop-shadow(calc(var(--glitch-split, 4px) * -1) 0 0 rgba(0, 220, 255, 0.85));
}

@keyframes vhs-static {
  0% {
    transform: translate(0, 0);
  }

  10% {
    transform: translate(-5%, -10%);
  }

  20% {
    transform: translate(-15%, 5%);
  }

  30% {
    transform: translate(7%, -25%);
  }

  40% {
    transform: translate(-5%, 25%);
  }

  50% {
    transform: translate(-15%, 10%);
  }

  60% {
    transform: translate(15%, 0);
  }

  70% {
    transform: translate(0, 15%);
  }

  80% {
    transform: translate(3%, 35%);
  }

  90% {
    transform: translate(-10%, 10%);
  }
}

.canvas-container,
.overlay {
  width: 100%;
  height: 100%;
  position: absolute;
  overflow: hidden;
}
</style>
c:\Users\bartb\Downloads\colored_face_point_cloud.json