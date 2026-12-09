<template>
  <div class="introSequence" :class="{ glitching: glitching }" :style="glitchStyle">
    <div ref="screen" class="tv-screen">
      <div class="overlay"></div>
      <div ref="threeContainer" class="three-container">
        <div ref="canvasContainer" class="canvas-container"></div>
      </div>
      <div ref="counter" class="loading-counter glitch-target fringe" :class="{ 'percent-inside': isMobile }" :style="counterStyle">
        <transition name="phase" mode="out-in">
          <div :key="loadingPhase" class="phase-title">{{ loadingPhase }}</div>
        </transition>
        <div class="percent">{{ displayPercent }}%</div>
      </div>
      <img ref="faceImage" class="face-image glitch-target glitch-fringe" alt="" />
      <div ref="vhs" class="vhs" aria-hidden="true">
        <div class="vhs-noise"></div>
        <div class="vhs-scanlines"></div>
        <div class="vhs-vignette"></div>
        <div v-for="bar in glitchBars" :key="bar.id" class="vhs-glitch-bar"
          :style="{ top: bar.top + '%', height: bar.height + 'px', transform: `translateX(${bar.shift}px)`, opacity: bar.opacity, backgroundColor: bar.tint }">
        </div>
      </div>
      <div ref="tvFlash" class="tv-flash"></div>
    </div>
    <div ref="crtLine" class="crt-line"></div>
  </div>
</template>

<script>
import { markRaw } from 'vue';
import * as THREE from 'three';
import { gsap } from 'gsap';
import '@fontsource/fira-sans/400.css';
import { sounds, playSound } from '@/audio';

const FACE_SCALE = 1.05;
const IS_MOBILE = window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 768;
const POINT_COUNT = IS_MOBILE ? 35000 : 70000;
const MOBILE_FIT = { width: 0.85, height: 0.7 };
const MOBILE_FACE_SCALE = 0.75;
const DOT_SCALE = IS_MOBILE ? 1.5 : 1;
const FACE_DOT_SIZE = IS_MOBILE ? 2.2 : 1;

function createDotTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.55, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

function subsample(arr, n) {
  if (!arr || arr.length <= n) return arr;
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = arr[Math.floor(i * arr.length / n)];
  return markRaw(out);
}

const ASSETS = {
  face: { url: '/json/face_point_cloud_mesh.json', weight: 1307 },
  views: [
    { url: '/json/face_view_1.bin', weight: 420 },
    { url: '/json/face_view_2.bin', weight: 420 },
    { url: '/json/face_view_3.bin', weight: 420 },
    { url: '/json/face_view_4.bin', weight: 420 }
  ],
  photo: { url: '/images/face_photo.jpg', weight: 1552 }
};

const RING_FORM_DURATION = 1.5;
const RING_RADIUS = IS_MOBILE ? 70 : 130;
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
  { title: 'INITIALIZING PERSONALITY', end: 0.6, duration: 6.3 },
  { title: 'INITIALIZING GEOMETRY', end: 1, duration: 4.5 }
];
const FINAL_TITLE = 'PREPARING VERTEX';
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

const LINE_FORM_START = 0.5;
const LINE_FORM_DURATION = 1.5;
const SCAN_START = LINE_FORM_START + LINE_FORM_DURATION;
const SCAN_DURATION = 1.5;
const SCAN_END = SCAN_START + SCAN_DURATION;
const VIEW_INTERVAL = 0.3;
const ROTATION_START = SCAN_END + VIEW_INTERVAL;
const ROTATION_END = ROTATION_START + ASSETS.views.length * VIEW_INTERVAL;
const IMAGE_SWAP_START = Math.max(SCAN_END, ROTATION_END) + 1;
const TRANSITION_START = IMAGE_SWAP_START + 3.8;
const SONG_FADE_OUT = 0.4;
const TV_OFF = {
  collapse: 0.16,
  hold: 0.07,
  shrink: 0.22,
  afterglow: 0.6
};
const IMAGE_FLICKER = [0.1, 0.08, 0.06, 0.05];

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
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
  emits: ['intro-done'],
  data() {
    return {
      points: null,
      audio: null,
      width: window.innerWidth,
      height: window.innerHeight,
      faceTargetPositions: [],
      morphingToFace: false,
      displayPercent: 0,
      loadingPhase: LOADING_PHASES[0].title,
      glitching: false,
      glitchStyle: {},
      glitchBars: [],
      isMobile: IS_MOBILE,
      offsetY: 0
    };
  },
  computed: {
    counterStyle() {
      if (!IS_MOBILE) return null;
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
    this.measure();
    this.initThree();
    this.animate();
    this.whenViewportSettled(() => {
      this.handleResize();
      this.animateThreeContainer();
      this.loadingRing();
    });
    this.loadAssets();
    this.initVhs();
    window.addEventListener("resize", this.handleResize);
    document.addEventListener("visibilitychange", this.handleVisibility);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", this.handleResize);
  },
  methods: {
    async loadAssets() {
      const list = [ASSETS.face, ...ASSETS.views, ASSETS.photo];
      const totalWeight = list.reduce((sum, a) => sum + a.weight, 0);
      const fractions = list.map(() => 0);
      const track = i => f => {
        fractions[i] = f;
        this._loadProgress = list.reduce((sum, a, j) => sum + a.weight * fractions[j], 0) / totalWeight;
      };
      try {
        const [faceBuf, ...rest] = await Promise.all(list.map((a, i) => fetchWithProgress(a.url, track(i))));
        const photoBuf = rest.pop();
        const face = parsePointCloud(faceBuf);
        this.faceTargetPositions = subsample(face.targets, POINT_COUNT);
        this._faceImageFrame = face.image;
        this._views = rest.map(buf => subsample(parseViewPoints(buf), POINT_COUNT));
        this.fitFace([this.faceTargetPositions, ...this._views]);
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
    },
    fitFace(shapes) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      shapes[0].forEach(p => {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      });
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      let scale = 1;
      if (IS_MOBILE) {
        let extX = 0, extY = 0;
        shapes.forEach(s => s.forEach(p => {
          extX = Math.max(extX, Math.abs(p.x - cx));
          extY = Math.max(extY, Math.abs(p.y - cy));
        }));
        const halfH = this._camera.position.z * Math.tan(THREE.MathUtils.degToRad(this._camera.fov) / 2);
        const halfW = halfH * (this.width / this.height);
        scale = Math.min(1, (halfW * MOBILE_FIT.width) / extX, (halfH * MOBILE_FIT.height) / extY) * MOBILE_FACE_SCALE;
      }
      shapes.forEach(s => s.forEach(p => {
        p.x = (p.x - cx) * scale;
        p.y = (p.y - cy) * scale;
        p.z *= scale;
      }));
      this._faceFit = { cx, cy, scale };
    },
    updateLoading(dt) {
      if (this._finalRender) return;
      this._phaseElapsed += dt;
      this._stepWait -= dt;

      const shown = this._shownProgress;
      const phaseIndex = LOADING_PHASES.findIndex(p => shown < p.end);
      if (phaseIndex === -1) return;
      const phase = LOADING_PHASES[phaseIndex];
      const isLast = phaseIndex === LOADING_PHASES.length - 1;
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
      const start = phaseIndex > 0 ? LOADING_PHASES[phaseIndex - 1].end : 0;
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
    startFinalRender(phaseIndex) {
      this._finalRender = true;
      this.loadingPhase = FINAL_TITLE;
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
      const phase = LOADING_PHASES[phaseIndex];
      this.showProgress(phase.end);
      if (phaseIndex === LOADING_PHASES.length - 1) {
        this._counting = false;
        this.startSequence();
        return;
      }
      this.loadingPhase = LOADING_PHASES[phaseIndex + 1].title;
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
    startSequence() {
      gsap.to(this.$refs.counter, { opacity: 0, duration: 0.3, ease: 'power1.in', delay: LINE_FORM_START });
      gsap.to(this._orbit.material, {
        opacity: 0, duration: 0.3, ease: 'power1.in', delay: LINE_FORM_START,
        onComplete: () => { this._orbit.visible = false; }
      });
      if (this._loadFailed) {
        this.transitionToWorld(LINE_FORM_START);
        return;
      }
      this.scanInFace();
      this.rotateHead();
      this.swapToFaceImage();
      this.transitionToWorld(TRANSITION_START);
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
    },
    resumeIntro() {
      if (!this._paused) return;
      this._paused = false;
      this._lastFrame = null;
      gsap.globalTimeline.resume();
      this._timers.forEach(timer => this.startTimer(timer));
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
      this.scheduleGlitch();
    },
    scheduleGlitch() {
      this.later(() => {
        this.glitch();
        this.scheduleGlitch();
      }, randomIn(GLITCH_INTERVAL) * 1000);
    },
    glitch() {
      if (this._glitchOut) return;
      const length = randomIn(GLITCH_LENGTH);
      const frames = Math.max(2, Math.round(length / 0.04));
      for (let f = 0; f < frames; f++) {
        this.later(() => {
          if (!this._glitchOut) this.glitchFrame(f, 1);
        }, (f * length / frames) * 1000);
      }
      this.later(() => {
        if (this._glitchOut) return;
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
    animateThreeContainer() {
      gsap.to('.three-container', { opacity: 1, ease: 'power4.out', duration: 1 });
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
      }
      this._camera.aspect = this.width / this.height;
      if (this.offsetY) this._camera.setViewOffset(this.width, this.height, 0, this.offsetY, this.width, this.height);
      else this._camera.clearViewOffset();
      this._camera.updateProjectionMatrix();
    },
    handleResize() {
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
      const fov = THREE.MathUtils.degToRad(this._camera.fov);
      const pxPerUnit = (this.height / 2) / (this._camera.position.z * Math.tan(fov / 2));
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
      const showImage = { opacity: 1 };
      const hideImage = { opacity: 0 };
      const tl = gsap.timeline({ delay: IMAGE_SWAP_START });
      tl.set(img, showImage).set(dots, hideImage);
      IMAGE_FLICKER.forEach((gap, i) => {
        const imageOn = i % 2 === 1;
        tl.set(img, imageOn ? showImage : hideImage, `+=${gap}`)
          .set(dots, imageOn ? hideImage : showImage, '<');
      });
      this._imageTL = tl;
    },
    initThree() {
      const scene = markRaw(new THREE.Scene());
      const camera = markRaw(new THREE.PerspectiveCamera(75, this.width / this.height, 0.1, 1000));
      const renderer = markRaw(new THREE.WebGLRenderer({ antialias: true, alpha: true }));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, IS_MOBILE ? 3 : 2));
      const dotMap = IS_MOBILE ? markRaw(createDotTexture()) : null;
      this._dotMap = dotMap;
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
      this._pointsMovementData = [];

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

        this._pointsMovementData.push({
          amplitudeX: Math.random() * 5 + 2,
          amplitudeY: Math.random() * 5 + 2,
          amplitudeZ: Math.random() * 3,
          speedX: Math.random() * 1.5 + 0.5,
          speedY: Math.random() * 1.5 + 0.5,
          speedZ: Math.random() * 0.8 + 0.2,
          phase: Math.random() * Math.PI * 2,
          drift: (Math.random() - 0.5) * 0.05
        });
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

      const material = new THREE.PointsMaterial({
        size: FACE_DOT_SIZE,
        vertexColors: true,
        ...(dotMap && { map: dotMap, transparent: true, depthWrite: false })
      });

      this.points = markRaw(new THREE.Points(geometry, material));
      this.points.renderOrder = 1;

      this._fringes = markRaw([0xff003c, 0x00dcff].map((color, i) => {
        const fringe = new THREE.Points(geometry, new THREE.PointsMaterial({
          size: 1,
          vertexColors: true,
          map: dotMap,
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
        map: dotMap,
        transparent: true,
        opacity: 0,
        depthWrite: false
      })));
      this._orbit.renderOrder = 2;
      this._orbit.visible = false;
      scene.add(this._orbit);

      camera.position.z = 800;

      this._scene = scene;
      this._camera = camera;
      this._renderer = renderer;
      this.applyViewport();
    },
    transitionToWorld(delay) {
      this.later(() => {
        this._glitchOut = true;
        if (this.audio) {
          const song = this.audio;
          this._songFading = true;
          gsap.killTweensOf(song);
          gsap.to(song, { volume: 0, duration: SONG_FADE_OUT, ease: 'power1.out', onComplete: () => song.pause() });
        }
        playSound('transition').catch(err => console.warn('Transition sound could not play:', err));
        this.tvTurnOff();
      }, delay * 1000);
    },
    tvTurnOff() {
      const screen = this.$refs.screen;
      const flash = this.$refs.tvFlash;
      const line = this.$refs.crtLine;
      const lineHeight = 3;
      gsap.set(line, { xPercent: -50, yPercent: -50, width: this.width * 1.06, height: lineHeight, opacity: 0, filter: 'blur(0.6px)' });
      this._tvTL = gsap.timeline({ onComplete: () => this.$emit('intro-done', true) })
        .to(flash, { opacity: 0.95, duration: TV_OFF.collapse, ease: 'power2.in' }, 0)
        .to(screen, { scaleY: 0.006, scaleX: 1.06, duration: TV_OFF.collapse, ease: 'power3.in' }, 0)
        .set(line, { opacity: 1 })
        .set(screen, { opacity: 0 })
        .to(line, { opacity: 0.75, duration: TV_OFF.hold / 2, ease: 'none', yoyo: true, repeat: 1 })
        .to(line, {
          width: 6,
          height: 6,
          borderRadius: '50%',
          duration: TV_OFF.shrink,
          ease: 'power3.in'
        })
        .to(line, {
          scale: 1.6,
          opacity: 0,
          filter: 'blur(4px)',
          backgroundColor: '#9fc4ff',
          duration: TV_OFF.afterglow,
          ease: 'power2.out'
        });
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
          for (let i = 0; i < this._pointsMovementData.length; i++) {
            const index = i * 3;
            const baseX = this._pointsBasePositions[index];
            const baseY = this._pointsBasePositions[index + 1];
            const baseZ = this._pointsBasePositions[index + 2];
            const movement = this._pointsMovementData[i];

            const offsetX = movement.amplitudeX * Math.sin(time * movement.speedX + movement.phase) + (Math.random() - 0.5) * movement.drift;
            const offsetY = movement.amplitudeY * Math.cos(time * movement.speedY + movement.phase) + (Math.random() - 0.5) * movement.drift;
            const offsetZ = movement.amplitudeZ * Math.sin(time * movement.speedZ + movement.phase) + (Math.random() - 0.5) * movement.drift;

            positions[index] = baseX + offsetX;
            positions[index + 1] = baseY + offsetY;
            positions[index + 2] = baseZ + offsetZ;
          }
        }

        if (this._counting) this.updateLoading(dt);
        if (this._scanActive) this.applyScan(positions);
        if (this._orbit.visible) this.updateOrbit(time);
        this.points.geometry.attributes.position.needsUpdate = true;
        this.updateFringes();
        this._renderer.render(this._scene, this._camera);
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
    loadingRing() {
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
    scanInFace() {
      const face = this.faceTargetPositions;
      const allShapes = [face, ...(this._views || [])];
      let top = -Infinity;
      let bottom = Infinity;
      allShapes.forEach(shape => shape.forEach(p => {
        if (p.y > top) top = p.y;
        if (p.y < bottom) bottom = p.y;
      }));
      top += 10;
      bottom -= 10;
      this._scan = { targets: face, y: top };

      const fov = THREE.MathUtils.degToRad(this._camera.fov);
      const halfWidth = this._camera.position.z * Math.tan(fov / 2) * (this.width / this.height) * 1.02;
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
        gsap.to(this.points.material, { size: FACE_DOT_SIZE, duration: LINE_FORM_DURATION, ease: 'power3.inOut' });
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
    applyScan(pos) {
      const { targets, y } = this._scan;
      const lineX = this._lineX;
      const count = Math.min(targets.length, pos.length / 3);
      for (let i = 0; i < count; i++) {
        const index = i * 3;
        const t = targets[i];
        if (t.y >= y) {
          pos[index] = t.x;
          pos[index + 1] = t.y;
          pos[index + 2] = t.z;
        } else {
          pos[index] = lineX[i];
          pos[index + 1] = y;
          pos[index + 2] = 0;
        }
      }
    },
    rotateHead() {
      if (!this._views) return;
      const steps = [...this._views, this.faceTargetPositions];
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
        if (started) started.catch(err => { console.warn('Voice-over could not play:', err); finish(); });
      });
      this._voiceQueue = this._voiceQueue.then(play);
      return this._voiceQueue;
    },

  },
  watch: {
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
    if (this._scanTween) this._scanTween.kill();
    if (this._finalTween) this._finalTween.kill();
    if (this._tvTL) this._tvTL.kill();
    if (this._dimTween) this._dimTween.kill();
    if (this._orbit) gsap.killTweensOf(this._orbit.material);
    if (this._photoUrl) URL.revokeObjectURL(this._photoUrl);
    if (this._resampledPhotoUrl) URL.revokeObjectURL(this._resampledPhotoUrl);
    if (this._dotMap) this._dotMap.dispose();
    if (this._renderer) {
      this._renderer.dispose();
    }
    if (this.audio && !this._songFading) {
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

.tv-flash {
  position: fixed;
  inset: 0;
  z-index: 102;
  background: radial-gradient(ellipse at center, #ffffff 0%, #e8f1ff 55%, #b9d2ff 100%);
  opacity: 0;
  pointer-events: none;
}

.crt-line {
  position: fixed;
  left: 50%;
  top: 50%;
  z-index: 103;
  background: #fff;
  border-radius: 2px;
  opacity: 0;
  pointer-events: none;
  box-shadow:
    0 -1px 1px rgba(255, 40, 80, 0.8),
    0 1px 1px rgba(0, 220, 255, 0.8),
    0 0 6px 1px rgba(255, 255, 255, 0.9),
    0 0 18px 4px rgba(140, 180, 255, 0.75),
    0 0 50px 14px rgba(80, 120, 255, 0.35);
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

.loading-counter.percent-inside .phase-title {
  position: absolute;
  top: calc(50% + var(--title-offset));
  left: 0;
  right: 0;
  margin: 0;
  text-align: center;
}

.phase-title {
  margin-bottom: 8px;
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