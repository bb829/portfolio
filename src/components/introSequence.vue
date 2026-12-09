<template>
  <div class="introSequence" :class="{ glitching: glitching }" :style="glitchStyle">
    <!-- everything on the "TV screen"; it collapses like an old CRT turning off at the end -->
    <div ref="screen" class="tv-screen">
      <div class="overlay"></div>
      <div ref="threeContainer" class="three-container">
        <div ref="canvasContainer" class="canvas-container"></div>
      </div>
      <div ref="counter" class="loading-counter glitch-target fringe">
        <transition name="phase" mode="out-in">
          <div :key="loadingPhase" class="phase-title">{{ loadingPhase }}</div>
        </transition>
        <div class="percent">{{ displayPercent }}%</div>
      </div>
      <!-- src is set once the photo has been downloaded (it counts towards the loading %) -->
      <img ref="faceImage" class="face-image glitch-target glitch-fringe" alt="" />
      <!-- VHS overlay over the whole intro: static, scanlines,
         vignette, and now and then a glitch (torn bars + the picture jumping sideways) -->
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
    <!-- the glowing line / dot of the CRT switching off (outside the screen layer: it can
         have a CSS blur, which would blank the WebGL canvas) -->
    <div ref="crtLine" class="crt-line"></div>
  </div>
</template>

<script>
import { markRaw } from 'vue';
import * as THREE from 'three';
import { gsap } from 'gsap';
import '@fontsource/fira-sans/400.css';
import { sounds } from '@/audio'; // preloaded from app start

// Timeline. The intro starts with the loading ring, which shows the real download progress
// of the face data and photo. Everything after it is timed from the moment it hits 100%.
//   0.2          'access granted' voice-over
//   +0.5 after   'Loading personality' starts: the dots pull in to form the loading ring
//   it ends      while the count already runs
//   ...          0% -> 100% as the files download, in random jumps; the ring fills
//                clockwise with it. 'Loading personality' 0-60%, 'Loading geometry' 60-100%
// then, from the moment loading shows 100%:
//   +0.5         dots gather into a full-width horizontal line above the head
//   +2           the line moves down; above it the mesh appears (scanner reveal)
//   +3.8         the head "rotates": snaps to each view every 0.3s, then front again
//   +6           face photo flickers in over the mesh
//   +9.8         sound-2, the song fades out; the screen turns off like an analog TV
// Size of the face: 1 = about 78% of the screen height, 1.25 = nearly full height.
const FACE_SCALE = 1.05;
const POINT_COUNT = 70000; // must match the number of points in the point files

// Files the intro needs; weight = size in KB, so the % follows the bytes downloaded.
const ASSETS = {
  face: { url: '/json/face_point_cloud_mesh.json', weight: 1307 },
  views: [
    { url: '/json/face_view_1.bin', weight: 420 }, // side-front-left
    { url: '/json/face_view_2.bin', weight: 420 }, // side-back-left
    { url: '/json/face_view_3.bin', weight: 420 }, // side-back-right
    { url: '/json/face_view_4.bin', weight: 420 }  // side-back-front
  ],
  photo: { url: '/images/face_photo.jpg', weight: 1552 }
};

// Loading ring + percentage
const RING_FORM_DURATION = 1.5;
const RING_RADIUS = 130; // scene units (the face is about 500 tall); just around the percentage
const RING_DOTS = 120; // the ring is drawn as this many separate dots (all points stack on them)
const RING_DOT_PX = 2; // on-screen size of a ring dot
const RING_DIM = 0.15; // grey level of the part of the ring not filled yet
// a denser, swarming spot of extra dots that keeps circling the ring while it loads
const ORBIT = {
  dots: 140,
  period: 1.8, // seconds per lap (clockwise)
  spread: 0.32, // radians along the ring, either side of the spot's centre
  width: 9, // scene units across the ring
  dotPx: 1.6,
  jitter: 1.5 // scene units of per-dot shimmer
};
// Two loading parts, each titled above the %: the first covers 0-60%, the second the rest.
// Each part takes at least duration seconds (longer if the download is slower).
const LOADING_PHASES = [
  { title: 'INITIALIZING PERSONALITY', end: 0.6, duration: 6.3 },
  { title: 'INITIALIZING GEOMETRY', end: 1, duration: 4.5 }
];
// The final FINAL_TITLE_DURATION seconds of the last part are titled FINAL_TITLE instead.
const FINAL_TITLE = 'PREPARING VERTEX';
const FINAL_TITLE_DURATION = 0.28;
const PHASE_SWITCH_PAUSE = 0.6; // pause in the count when the next part starts
// The % never runs ahead of the real download or of the part's pace (above), and climbs in
// random jumps with random pauses (now and then a longer stall) so it reads like a real loader.
const STEP_SIZE = [0.005, 0.03]; // usual jump (fraction of the total)
const BIG_STEP = { chance: 0.12, size: [0.05, 0.08] };
const STEP_WAIT = [0.05, 0.24]; // seconds between jumps
const STALL = { chance: 0.12, wait: [0.4, 0.9] };
// seconds after the passcode before 'access granted' starts
const FIRST_VOICE_DELAY = 0.2;
// after 'access granted' has ended, 'Loading personality' (ring morph + count) starts
// this much later
const PERSONALITY_DELAY = 0.5;
const SONG_DELAY = 1; // seconds after 'access granted' has finished before the song starts
const randomIn = ([min, max]) => min + Math.random() * (max - min);

// VHS overlay: a glitch hits every GLITCH_INTERVAL seconds (random) and lasts GLITCH_LENGTH
const GLITCH_INTERVAL = [1.2, 3.5];
const GLITCH_LENGTH = [0.06, 0.22];
const GLITCH_SHIFT = 14; // max sideways jump of the picture, px
const FRINGE_PX = 1; // constant red/cyan split of the dots, px
const FRINGE_OPACITY = 0.45;
const GLITCH_TINTS = ['#ff003c', '#00dcff', '#ff00d4', '#7dff00', '#ffffff']; // torn bar colours

// Voice-overs (queued, never over each other):
//   accessGranted       right after the correct passcode
const VOICES = ['accessGranted']; // keys in sounds (src/audio.js)
// The music ducks down to this volume while a voice-over plays, and back up after.
const MUSIC_DUCK_VOLUME = 0.25;
const MUSIC_DUCK_FADE = 0.3; // seconds
const VOICE_TIMEOUT = 12; // seconds; never let a stuck voice-over block the intro

// After loading shows 100% (seconds from that moment):
const LINE_FORM_START = 0.5;
const LINE_FORM_DURATION = 1.5;
const SCAN_START = LINE_FORM_START + LINE_FORM_DURATION;
const SCAN_DURATION = 1.5;
const SCAN_END = SCAN_START + SCAN_DURATION;
const VIEW_INTERVAL = 0.3;
// The head starts turning once the sweep has revealed the whole face.
const ROTATION_START = SCAN_END + VIEW_INTERVAL;
const ROTATION_END = ROTATION_START + ASSETS.views.length * VIEW_INTERVAL; // back to front
// Then the face photo flickers in in place of the dots. The photo is the same size as
// the front mesh drawing and lines up with it pixel for pixel, so it uses its framing.
const IMAGE_SWAP_START = Math.max(SCAN_END, ROTATION_END) + 1;
// Transition: sound-2 plays, the song fades out and the screen switches off like an analog TV:
// it brightens and collapses to a thin horizontal line, the line shrinks to a dot, the dot
// fades. Then the intro ends.
const TRANSITION_START = IMAGE_SWAP_START + 3.8;
const SONG_FADE_OUT = 0.4; // the song fades out over this when the transition starts
const TV_OFF = {
  collapse: 0.16, // picture washes out and squashes to a horizontal line
  hold: 0.07, // the glowing line hangs for a moment
  shrink: 0.22, // line pulls in to a dot
  afterglow: 0.6 // the dot glows on (phosphor) and fades, blurring out
};
// on/off flicker (seconds between toggles), like the old last photo; ends on the image
const IMAGE_FLICKER = [0.1, 0.08, 0.06, 0.05];

// Download a file, reporting progress (0..1) as bytes arrive. Resolves to an ArrayBuffer.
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
    // (a compressed response can deliver more bytes than Content-Length says)
    if (total) onProgress(Math.min(loaded / total, 0.99));
  }
  onProgress(1);
  const out = new Uint8Array(loaded);
  let offset = 0;
  chunks.forEach(chunk => { out.set(chunk, offset); offset += chunk.length; });
  return out.buffer;
}

// Compact point file { positions: [x, y, z, ...], gray: [v, ...] } -> morph targets.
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
  // markRaw: tens of thousands of points don't need Vue reactivity (and it would slow every frame)
  return { targets: markRaw(targets), gray: markRaw(gray), image };
}

// Binary view file: Int16 x, y, z per point, in tenths of a scene unit.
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
      glitchBars: []
    };
  },
  mounted() {
    this._timers = [];
    this._loadProgress = 0;
    this._shownProgress = 0;
    this._stepWait = 0;
    this.initVoices();
    this._phaseElapsed = 0;
    this.initThree();
    this.animate();
    this.animateThreeContainer();
    this.loadingRing();
    this.loadAssets();
    this.initVhs();
    window.addEventListener("resize", this.handleResize);
  },
  methods: {
    // Download everything the intro needs, tracking overall progress by weight (bytes).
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
        this.faceTargetPositions = face.targets;
        this._faceImageFrame = face.image;
        this._views = rest.map(parseViewPoints);
        this._photoUrl = URL.createObjectURL(new Blob([photoBuf], { type: 'image/jpeg' }));
        this.$refs.faceImage.src = this._photoUrl;
        this.layoutFaceImage();
      } catch (err) {
        console.error("Failed to load intro assets:", err);
        this._loadFailed = true;
      }
      this._loadProgress = 1;
      this._loaded = true;
    },
    // Per frame while counting: every random interval jump the shown % up by a random amount
    // (never past the real progress or the end of the current part), then fill the ring to match.
    updateLoading(dt) {
      if (this._finalRender) return; // last FINAL_TITLE_DURATION runs on its own (startFinalRender)
      this._phaseElapsed += dt;
      this._stepWait -= dt;

      const shown = this._shownProgress;
      const phaseIndex = LOADING_PHASES.findIndex(p => shown < p.end);
      if (phaseIndex === -1) return;
      const phase = LOADING_PHASES[phaseIndex];
      // last part, everything downloaded and within FINAL_TITLE_DURATION of its end:
      // 'Rendering vertex' takes over for the final stretch (it doesn't add any time)
      const isLast = phaseIndex === LOADING_PHASES.length - 1;
      if (isLast && this._loaded && this._phaseElapsed >= phase.duration - FINAL_TITLE_DURATION) {
        this.startFinalRender(phaseIndex);
        return;
      }
      // fixed timing: a part ends exactly at its duration (once its files are downloaded),
      // however the random jumps and stalls happened to fall
      if (!isLast && this._phaseElapsed >= phase.duration && this._loadProgress >= phase.end) {
        this.completePhase(phaseIndex);
        return;
      }
      if (this._stepWait > 0) return;
      const size = Math.random() < BIG_STEP.chance ? randomIn(BIG_STEP.size) : randomIn(STEP_SIZE);
      // pace: the part may only be this far along after _phaseElapsed seconds
      const start = phaseIndex > 0 ? LOADING_PHASES[phaseIndex - 1].end : 0;
      const pace = start + (phase.end - start) * Math.min(1, this._phaseElapsed / phase.duration);
      const next = Math.min(this._loadProgress, phase.end, pace, shown + size);
      if (next <= shown) return; // waiting for the download to catch up

      if (next >= phase.end) {
        this.completePhase(phaseIndex);
        return;
      }
      this.showProgress(next);
      this._stepWait = Math.random() < STALL.chance ? randomIn(STALL.wait) : randomIn(STEP_WAIT);
    },
    // The title switches to FINAL_TITLE and the % runs up to 100 in FINAL_TITLE_DURATION.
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
    // A part is done: after the last one the rest of the intro starts; otherwise the next
    // part's title appears and, after a short pause, the count continues.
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
    // Loading shows 100%: run the rest of the intro (all delays count from now).
    startSequence() {
      gsap.to(this.$refs.counter, { opacity: 0, duration: 0.3, ease: 'power1.in', delay: LINE_FORM_START });
      gsap.to(this._orbit.material, {
        opacity: 0, duration: 0.3, ease: 'power1.in', delay: LINE_FORM_START,
        onComplete: () => { this._orbit.visible = false; }
      });
      if (this._loadFailed) {
        // without the face data, skip straight to the world
        this.transitionToWorld(LINE_FORM_START);
        return;
      }
      this.scanInFace();
      this.rotateHead();
      this.swapToFaceImage();
      this.transitionToWorld(TRANSITION_START);
    },
    // Move the orbiting spot around the ring (clockwise from the top), each dot shimmering.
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
      this._orbit.position.x = this.points.position.x; // follow the glitch jump
    },
    // Keep the red/cyan copies in step with the dots: same size, shifted by the current split.
    updateFringes() {
      const pxPerUnit = (this.height / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
      const splitPx = this._fringeSplitPx || FRINGE_PX;
      // glitch jump of the dots, done here: a CSS translate on the WebGL canvas blanks it
      const jump = (this._glitchShiftPx || 0) / pxPerUnit;
      this.points.position.x = jump;
      this._fringes.forEach(fringe => {
        fringe.material.size = this.points.material.size;
        fringe.material.opacity = this._fringeSplitPx ? 0.85 : FRINGE_OPACITY;
        fringe.position.x = jump + fringe.userData.side * splitPx / pxPerUnit;
      });
    },
    // VHS overlay: draw a grey noise tile for the static, then schedule random glitches.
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
      this._timers.push(setTimeout(() => {
        this.glitch();
        this.scheduleGlitch();
      }, randomIn(GLITCH_INTERVAL) * 1000));
    },
    glitch() {
      if (this._glitchOut) return;
      const length = randomIn(GLITCH_LENGTH);
      const frames = Math.max(2, Math.round(length / 0.04));
      // a few quick frames, each with a new sideways jump and new torn bars
      for (let f = 0; f < frames; f++) {
        this._timers.push(setTimeout(() => {
          if (!this._glitchOut) this.glitchFrame(f, 1);
        }, (f * length / frames) * 1000));
      }
      this._timers.push(setTimeout(() => {
        if (this._glitchOut) return;
        this.glitching = false;
        this._fringeSplitPx = 0;
        this._glitchShiftPx = 0;
        this.glitchStyle = {};
        this.glitchBars = [];
      }, length * 1000));
    },
    // One glitch frame: a sideways jump, a colour split and torn bars; k scales all of it.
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
    handleResize() {
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      if (this._renderer && this._camera) {
        this._renderer.setSize(this.width, this.height);
        this._camera.aspect = this.width / this.height;
        this._camera.updateProjectionMatrix();
      }
      this.layoutFaceImage();
    },
    // Size and place the face photo so it sits exactly on the dots.
    // The point file says where image pixels land in the scene (z = 0); the camera
    // then decides how many screen pixels one scene unit covers.
    layoutFaceImage() {
      const frame = this._faceImageFrame;
      const img = this.$refs.faceImage;
      if (!frame || !img || !this._camera) return;
      const fov = THREE.MathUtils.degToRad(this._camera.fov);
      const pxPerUnit = (this.height / 2) / (this._camera.position.z * Math.tan(fov / 2));
      const k = frame.scale * FACE_SCALE * pxPerUnit; // screen px per image px
      // +0.5: a point sampled from pixel n sits at the pixel's centre
      img.style.width = `${frame.width * k}px`;
      img.style.height = `${frame.height * k}px`;
      img.style.left = `${this.width / 2 - (frame.cx + 0.5) * k}px`;
      img.style.top = `${this.height / 2 - (frame.cy + 0.5) * k}px`;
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

      for (let i = 0; i < numPoints; i++) {
        const x = (Math.random() * 2 - 1) * this.width;
        const y = (Math.random() * 2 - 1) * this.height;
        const z = (Math.random() * 2 - 1) * 500;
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
        size: 1,
        vertexColors: true
      });

      this.points = markRaw(new THREE.Points(geometry, material));
      this.points.renderOrder = 1;

      // VHS colour fringe for the dots: a red and a cyan copy of the same points, shifted
      // sideways and drawn behind the white dots (a CSS filter on the WebGL canvas blanks it)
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

      // orbiting spot: dots bunched around one point of the ring, densest in the middle
      // (offsets are a product of two randoms, so most fall near the centre)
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
        // fade towards the ends of the spot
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

      camera.position.z = 800;

      this._scene = scene;
      this._camera = camera;
      this._renderer = renderer;
    },
    // Transition: sound-2 plays, the song fades out (it keeps fading after the intro is gone)
    // and the screen turns off like an analog TV, then the intro ends.
    transitionToWorld(delay) {
      this._timers.push(setTimeout(() => {
        this._glitchOut = true; // no more random glitches
        if (this.audio) {
          const song = this.audio;
          this._songFading = true;
          gsap.killTweensOf(song);
          gsap.to(song, { volume: 0, duration: SONG_FADE_OUT, ease: 'power1.out', onComplete: () => song.pause() });
        }
        if (this._transitionSound) {
          const played = this._transitionSound.play();
          if (played) played.catch(err => console.warn('Transition sound could not play:', err));
        }
        this.tvTurnOff();
      }, delay * 1000));
    },
    // Analog TV switching off: the picture washes out to a bluish white while it squashes
    // (and stretches a little wider, like the beam overshooting). It becomes a glowing,
    // colour-fringed line, which pulls in to a dot; the dot's phosphor afterglow lingers,
    // blurs and fades. Then the intro ends.
    tvTurnOff() {
      const screen = this.$refs.screen;
      const flash = this.$refs.tvFlash;
      const line = this.$refs.crtLine;
      const lineHeight = 3;
      // centred with xPercent/yPercent so it stays centred while its size changes
      gsap.set(line, { xPercent: -50, yPercent: -50, width: window.innerWidth * 1.06, height: lineHeight, opacity: 0, filter: 'blur(0.6px)' });
      this._tvTL = gsap.timeline({ onComplete: () => this.$emit('intro-done', true) })
        // picture washes out (white with a blue tint) while it squashes and widens
        .to(flash, { opacity: 0.95, duration: TV_OFF.collapse, ease: 'power2.in' }, 0)
        .to(screen, { scaleY: 0.006, scaleX: 1.06, duration: TV_OFF.collapse, ease: 'power3.in' }, 0)
        // the glowing line takes over from the squashed picture
        .set(line, { opacity: 1 })
        .set(screen, { opacity: 0 })
        // a slight flicker of the line while it hangs
        .to(line, { opacity: 0.75, duration: TV_OFF.hold / 2, ease: 'none', yoyo: true, repeat: 1 })
        // the line pulls in from the sides to a dot (getting a bit taller and rounder)
        .to(line, {
          width: 6,
          height: 6,
          borderRadius: '50%',
          duration: TV_OFF.shrink,
          ease: 'power3.in'
        })
        // phosphor afterglow: the dot swells slightly, cools to blue, blurs and fades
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

        // idle drift of the scattered dots, until they start forming the ring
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
    // Move every point (and optionally its grey level) from where it is now to its target.
    // One tween drives all points instead of one tween per point.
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
    // Loading ring: the scattered dots pull straight in to a circle (each keeps its angle),
    // dim, then light up clockwise from the top as the loading % rises (see updateLoading).
    loadingRing() {
      const count = POINT_COUNT;
      const ring = [];
      const ringFrac = new Float32Array(count); // 0..1 clockwise from 12 o'clock
      // screen pixels per scene unit at z=0 (camera z 800, fov 75)
      const pxPerUnit = (window.innerHeight / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
      this._ringDotSize = RING_DOT_PX / pxPerUnit;
      for (let i = 0; i < count; i++) {
        const angle = Math.atan2(this._pointsBasePositions[i * 3 + 1], this._pointsBasePositions[i * 3]);
        // each point joins the nearest of RING_DOTS evenly spaced dots (clockwise from the top),
        // so the ring reads as separate dots; a dot lights up once the % passes it
        const frac = (((Math.PI / 2 - angle) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI);
        const slot = Math.floor(frac * RING_DOTS) % RING_DOTS;
        const slotAngle = Math.PI / 2 - (slot / RING_DOTS) * 2 * Math.PI;
        ring.push({ x: Math.cos(slotAngle) * RING_RADIUS, y: Math.sin(slotAngle) * RING_RADIUS, z: 0 });
        ringFrac[i] = slot / RING_DOTS;
      }
      this._ringFrac = ringFrac;

      // 'access granted', then PERSONALITY_DELAY after it ends 'Loading personality' starts:
      // the dots pull in to the ring while the title, % and count appear and already run
      this._timers.push(setTimeout(() => {
        const voiceDone = this.speak('accessGranted');
        // the song starts SONG_DELAY after the first voice-over has finished
        voiceDone.then(() => !this._unmounted && this._timers.push(setTimeout(() => this.playSong(), SONG_DELAY * 1000)));
        voiceDone.then(() => !this._unmounted && this._timers.push(setTimeout(() => {
          this.morphingToFace = true; // stop the idle drift
          // ring colours are driven by the count from here on; the unfilled part dims gradually
          this._dimState = { level: 1 };
          this._dimTween = gsap.to(this._dimState, {
            level: RING_DIM, duration: RING_FORM_DURATION, ease: 'power2.inOut',
            onUpdate: () => this.fillRing(this._shownProgress)
          });
          this.morphPoints(ring, null, RING_FORM_DURATION, 'power3.inOut');
          // bigger dots for the ring (back to 1 when they form the line)
          gsap.to(this.points.material, { size: this._ringDotSize, duration: RING_FORM_DURATION, ease: 'power3.inOut' });
          gsap.to(this.$refs.counter, { opacity: 1, duration: 0.15, ease: 'power1.out' });
          // the orbiting spot fades in as the ring settles
          const pxPerUnit = (window.innerHeight / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
          this._orbit.material.size = ORBIT.dotPx / pxPerUnit;
          this._orbit.visible = true;
          gsap.to(this._orbit.material, { opacity: 1, duration: 0.6, ease: 'power1.out', delay: RING_FORM_DURATION * 0.6 });
          this._counting = true;
        }, PERSONALITY_DELAY * 1000)));
      }, FIRST_VOICE_DELAY * 1000));
    },
    // Scanner reveal: the dots gather into a full-width horizontal line above the head, then
    // the line moves down. Each dot rides the line until the line passes its place in the
    // mesh, then drops into it, so the mesh appears above the line.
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

      // Each dot's fixed spot on the line: spread evenly across the full screen width,
      // keeping the dots in left-to-right order of where they sit in the face.
      const fov = THREE.MathUtils.degToRad(this._camera.fov);
      const halfWidth = this._camera.position.z * Math.tan(fov / 2) * (this.width / this.height) * 1.02;
      const order = face.map((p, i) => i).sort((a, b) => face[a].x - face[b].x);
      const lineX = new Float32Array(face.length);
      order.forEach((pointIndex, rank) => {
        lineX[pointIndex] = -halfWidth + ((rank + 0.5) / face.length) * 2 * halfWidth;
      });
      this._lineX = lineX;

      this._timers.push(setTimeout(() => {
        this.morphingToFace = true;
        const line = face.map((p, i) => ({ x: lineX[i], y: top, z: 0 }));
        const white = new Float32Array(face.length).fill(1);
        this.morphPoints(line, white, LINE_FORM_DURATION, 'power3.inOut');
        gsap.to(this.points.material, { size: 1, duration: LINE_FORM_DURATION, ease: 'power3.inOut' });
      }, LINE_FORM_START * 1000));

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
    // Per frame while scanning: revealed points at their mesh spot, the rest on the line.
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
    // The head turns through the side/back views, one every VIEW_INTERVAL, then faces front
    // again. Runs after the sweep, so every view shows in full.
    rotateHead() {
      if (!this._views) return;
      const steps = [...this._views, this.faceTargetPositions];
      steps.forEach((targets, i) => {
        this._timers.push(setTimeout(() => {
          if (this._scan) this._scan.targets = targets;
        }, (ROTATION_START + i * VIEW_INTERVAL) * 1000));
      });
    },
    playSong() {
      if (!this._song) return;
      this.audio = this._song;
      const started = this.audio.play();
      if (started) started.catch(err => console.warn('Song could not play:', err));
    },
    initVoices() {
      // all preloaded since the app started (src/audio.js)
      this._transitionSound = sounds.transition;
      this._song = sounds.song;
      this._voices = {};
      VOICES.forEach(key => { this._voices[key] = sounds[key]; });
      this._voiceQueue = Promise.resolve();
    },
    // Queue a voice-over after any that are still playing. onStart runs when it starts;
    // the promise resolves when it has ended (or failed / timed out, so nothing hangs).
    speak(key, onStart) {
      const play = () => new Promise(resolve => {
        const voice = this._voices && this._voices[key];
        if (!voice || this._unmounted) { if (onStart) onStart(); resolve(); return; }
        let done = false;
        let startedPlaying = false;
        // onStart fires when the audio actually starts playing (not when play() is called,
        // which can be a few frames earlier while it buffers)
        const begin = () => {
          if (startedPlaying) return;
          startedPlaying = true;
          voice.removeEventListener('playing', begin);
          if (onStart) onStart();
        };
        const finish = () => {
          if (done) return;
          begin(); // a voice that failed still starts its part
          done = true;
          clearTimeout(timeout);
          voice.removeEventListener('ended', finish);
          voice.removeEventListener('error', finish);
          this.duckMusic(false);
          resolve();
        };
        const timeout = setTimeout(finish, VOICE_TIMEOUT * 1000);
        voice.addEventListener('ended', finish);
        voice.addEventListener('error', finish);
        voice.addEventListener('playing', begin);
        this.duckMusic(true);
        const started = voice.play();
        if (started) started.catch(err => { console.warn('Voice-over could not play:', err); finish(); });
      });
      this._voiceQueue = this._voiceQueue.then(play);
      return this._voiceQueue;
    },
    // Lower the music while voice-overs play; raise it again once the last queued one ends.
    duckMusic(down) {
      this._activeVoices = Math.max(0, (this._activeVoices || 0) + (down ? 1 : -1));
      if (!this.audio || this._glitchOut) return;
      const volume = this._activeVoices > 0 ? MUSIC_DUCK_VOLUME : 1;
      // when the next voice is queued right behind this one, stay ducked in between
      const delay = this._activeVoices > 0 ? 0 : 0.15;
      gsap.to(this.audio, { volume, duration: MUSIC_DUCK_FADE, delay, ease: 'power1.inOut', overwrite: true });
    },

  },
  watch: {
    '$route'() {
      if (this._renderer && this._camera) {
        this._renderer.setSize(this.width, this.height);
        this._camera.aspect = this.width / this.height;
        this._camera.updateProjectionMatrix();
      }
    },
  },
  beforeUnmount() {
    window.removeEventListener("resize", this.handleResize);
    cancelAnimationFrame(this._rafId);
    this._timers.forEach(clearTimeout);
    if (this._morphTween) this._morphTween.kill();
    if (this._imageTL) this._imageTL.kill();
    if (this._scanTween) this._scanTween.kill();
    if (this._finalTween) this._finalTween.kill();
    if (this._tvTL) this._tvTL.kill();
    if (this._dimTween) this._dimTween.kill();
    if (this._orbit) gsap.killTweensOf(this._orbit.material);
    if (this._photoUrl) URL.revokeObjectURL(this._photoUrl);
    if (this._renderer) {
      this._renderer.dispose();
    }
    // a fading song is left to finish its fade (it pauses itself at the end)
    if (this.audio && !this._songFading) {
      gsap.killTweensOf(this.audio);
      this.audio.pause();
    }
    this.audio = null;
    this._unmounted = true;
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
}

.tv-screen {
  position: absolute;
  inset: 0;
  transform-origin: 50% 50%;
}

/* bluish white flare while the screen switches off (above everything on the screen) */
.tv-flash {
  position: fixed;
  inset: 0;
  z-index: 102;
  background: radial-gradient(ellipse at center, #ffffff 0%, #e8f1ff 55%, #b9d2ff 100%);
  opacity: 0;
  pointer-events: none;
}

/* the glowing CRT line / dot: white core, blue glow, red and cyan fringes above and below */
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
  /* the photo's edges are black anyway; fading them out keeps the glitch colour split
     from drawing the photo's rectangle as red/cyan lines */
  -webkit-mask-image: linear-gradient(to right, transparent, #000 6%, #000 94%, transparent);
  mask-image: linear-gradient(to right, transparent, #000 6%, #000 94%, transparent);
}

/* VHS overlay (above everything) */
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
  /* noise tinted by the bar's colour */
  mix-blend-mode: screen;
}

/* a constant slight red/cyan colour fringe, like a worn tape (DOM only: on the WebGL
   canvas a CSS filter blanks it, so the dots get theirs in three.js, see updateFringes).
   The photo only gets it during glitches: constantly, its rectangle edges show as lines. */
.fringe {
  filter: drop-shadow(1px 0 0 rgba(255, 0, 60, 0.45)) drop-shadow(-1px 0 0 rgba(0, 220, 255, 0.45));
}

/* during a glitch the picture jumps sideways and the colour split gets much wider */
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

.introSequence,
.canvas-container,
.overlay {
  width: 100%;
  height: 100%;
  position: absolute;
  overflow: hidden;
}
</style>
c:\Users\bartb\Downloads\colored_face_point_cloud.json