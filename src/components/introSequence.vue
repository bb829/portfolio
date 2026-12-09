<template>
  <div class="introSequence" :class="{ glitching: glitching }" :style="glitchStyle">
    <div class="overlay"></div>
    <div ref="threeContainer" class="three-container glitch-target">
      <div ref="canvasContainer" class="canvas-container"></div>
    </div>
    <div ref="counter" class="loading-counter glitch-target fringe">
      <transition name="phase" mode="out-in">
        <div :key="loadingPhase" class="phase-title">{{ loadingPhase }}</div>
      </transition>
      <div class="percent">{{ displayPercent }}%</div>
    </div>
    <!-- src is set once the photo has been downloaded (it counts towards the loading %) -->
    <img ref="faceImage" class="face-image glitch-target fringe" alt="" />
    <!-- VHS overlay over the whole intro: static, scanlines,
         vignette, and now and then a glitch (torn bars + the picture jumping sideways) -->
    <div ref="vhs" class="vhs" aria-hidden="true">
      <div class="vhs-noise"></div>
      <div class="vhs-scanlines"></div>
      <div class="vhs-vignette"></div>
      <div
        v-for="bar in glitchBars"
        :key="bar.id"
        class="vhs-glitch-bar"
        :style="{ top: bar.top + '%', height: bar.height + 'px', transform: `translateX(${bar.shift}px)`, opacity: bar.opacity, backgroundColor: bar.tint }"
      ></div>
    </div>
    <div ref="whiteout" class="whiteout"></div>
  </div>
</template>

<script>
import { markRaw } from 'vue';
import * as THREE from 'three';
import { gsap } from 'gsap';
import '@fontsource/fira-sans/400.css';

// Timeline. The intro starts with the loading ring, which shows the real download progress
// of the face data and photo. Everything after it is timed from the moment it hits 100%.
//   0.2          'access granted' voice-over
//   +0.5 after   'Loading personality' starts: the dots pull in to form the loading ring
//   it ends      while the count already runs
//   ...          0% -> 100% as the files download, in random jumps; the ring fills
//                clockwise with it. 'Loading personality' 0-60%, 'Loading geometrics' 60-100%
// then, from the moment loading shows 100%:
//   +0.5         dots gather into a full-width horizontal line above the head
//   +2           the line moves down; above it the mesh appears (scanner reveal)
//   +3.8         the head "rotates": snaps to each view every 0.3s, then front again
//   +6.5         face photo flickers in over the mesh
//   +8  - 9.5    fade to white, then the world takes over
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
// Two loading parts, each titled above the %: the first covers 0-60%, the second the rest.
// Each part takes at least duration seconds (longer if the download is slower).
const LOADING_PHASES = [
  { title: 'Loading personality', end: 0.6, duration: 5.5 },
  { title: 'Loading geometrics', end: 1, duration: 4.5 }
];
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
const VOICES = {
  accessGranted: require('@/assets/audio/voice/Acces_granted_loading_Bart_Bos_Assistance_Eleven_v3_01a25a4a-4c62-76b4-b12a-991ac7b900f5.mp3')
};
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
// Fade to white; the world component takes over from full white.
const TRANSITION_START = IMAGE_SWAP_START + 1.5;
const WHITE_FADE_DURATION = 1.5;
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
    this.playPasscodeSound();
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
      this._phaseElapsed += dt;
      this._stepWait -= dt;
      if (this._stepWait > 0) return;

      const shown = this._shownProgress;
      const phaseIndex = LOADING_PHASES.findIndex(p => shown < p.end);
      if (phaseIndex === -1) return;
      const phase = LOADING_PHASES[phaseIndex];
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
    // Keep the red/cyan copies in step with the dots: same size, shifted by the current split.
    updateFringes() {
      const pxPerUnit = (this.height / 2) / (800 * Math.tan((75 / 2) * Math.PI / 180));
      const splitPx = this._fringeSplitPx || FRINGE_PX;
      this._fringes.forEach(fringe => {
        fringe.material.size = this.points.material.size;
        fringe.material.opacity = this._fringeSplitPx ? 0.85 : FRINGE_OPACITY;
        fringe.position.x = fringe.userData.side * splitPx / pxPerUnit;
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
      const length = randomIn(GLITCH_LENGTH);
      const frames = Math.max(2, Math.round(length / 0.04));
      // a few quick frames, each with a new sideways jump and new torn bars
      for (let f = 0; f < frames; f++) {
        this._timers.push(setTimeout(() => {
          const shift = (Math.random() - 0.5) * 2 * GLITCH_SHIFT;
          this.glitching = true;
          const split = 2 + Math.random() * 5;
          this._fringeSplitPx = split;
          this.glitchStyle = {
            '--glitch-x': `${shift.toFixed(1)}px`,
            '--glitch-split': `${split.toFixed(1)}px`
          };
          const bars = 1 + Math.floor(Math.random() * 3);
          this.glitchBars = Array.from({ length: bars }, (_, i) => ({
            id: `${f}-${i}`,
            top: Math.random() * 100,
            height: 2 + Math.random() * 18,
            shift: (Math.random() - 0.5) * 80,
            opacity: 0.15 + Math.random() * 0.35,
            tint: GLITCH_TINTS[Math.floor(Math.random() * GLITCH_TINTS.length)]
          }));
        }, (f * length / frames) * 1000));
      }
      this._timers.push(setTimeout(() => {
        this.glitching = false;
        this._fringeSplitPx = 0;
        this.glitchStyle = {};
        this.glitchBars = [];
      }, length * 1000));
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

      camera.position.z = 800;

      this._scene = scene;
      this._camera = camera;
      this._renderer = renderer;
    },
    transitionToWorld(delay) {
      this._transitionTL = gsap.timeline({ delay });
      this._transitionTL.to(this.$refs.whiteout, {
        opacity: 1,
        duration: WHITE_FADE_DURATION,
        ease: 'power2.inOut',
        onComplete: () => {
          // the song keeps playing through the transition into the world
          this._keepMusic = true;
          this.$emit('intro-done', true);
        }
      }, 0);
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
    // sound effect right after the correct passcode (the intro mounts on it)
    playPasscodeSound() {
      this._passcodeSound = new Audio(require('@/assets/audio/sound.mp3'));
      const started = this._passcodeSound.play();
      if (started) started.catch(err => console.warn('Passcode sound could not play:', err));
    },
    playSong() {
      if (!this._song) return;
      this.audio = this._song;
      const started = this.audio.play();
      if (started) started.catch(err => console.warn('Song could not play:', err));
    },
    initVoices() {
      // preload the song so it can start on time
      this._song = new Audio(require('@/assets/audio/song.mp3'));
      this._song.preload = 'auto';
      this._voices = {};
      Object.entries(VOICES).forEach(([key, src]) => {
        const voice = new Audio(src);
        voice.preload = 'auto';
        this._voices[key] = voice;
      });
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
      if (!this.audio || this._musicFadingOut) return;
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
    if (this._transitionTL) this._transitionTL.kill();
    if (this._imageTL) this._imageTL.kill();
    if (this._scanTween) this._scanTween.kill();
    if (this._dimTween) this._dimTween.kill();
    if (this._photoUrl) URL.revokeObjectURL(this._photoUrl);
    if (this._renderer) {
      this._renderer.dispose();
    }
    if (this.audio) {
      gsap.killTweensOf(this.audio);
      // after a normal finish the song carries on into the world; otherwise stop it
      if (!this._keepMusic) this.audio.pause();
      this.audio.volume = 1;
      this.audio = null;
    }
    this._unmounted = true;
    if (this._passcodeSound) this._passcodeSound.pause();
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
}

.whiteout {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: #fff;
  opacity: 0;
  pointer-events: none;
}

.introSequence,
.canvas-container,
/* VHS overlay (above everything except the whiteout) */
.vhs {
  position: fixed;
  inset: 0;
  z-index: 99;
  pointer-events: none;
  overflow: hidden;
}
.vhs > div {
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
  background-blend-mode: multiply; /* noise tinted by the bar's colour */
  mix-blend-mode: screen;
}
/* a constant slight red/cyan colour fringe, like a worn tape (DOM only: on the WebGL
   canvas a CSS filter blanks it, so the dots get theirs in three.js, see updateFringes) */
.fringe {
  filter: drop-shadow(1px 0 0 rgba(255, 0, 60, 0.45)) drop-shadow(-1px 0 0 rgba(0, 220, 255, 0.45));
}
/* during a glitch the picture jumps sideways and the colour split gets much wider */
.introSequence.glitching .glitch-target {
  translate: var(--glitch-x, 0) 0;
}
.introSequence.glitching .fringe {
  filter: drop-shadow(var(--glitch-split, 4px) 0 0 rgba(255, 0, 60, 0.85)) drop-shadow(calc(var(--glitch-split, 4px) * -1) 0 0 rgba(0, 220, 255, 0.85));
}
@keyframes vhs-static {
  0% { transform: translate(0, 0); }
  10% { transform: translate(-5%, -10%); }
  20% { transform: translate(-15%, 5%); }
  30% { transform: translate(7%, -25%); }
  40% { transform: translate(-5%, 25%); }
  50% { transform: translate(-15%, 10%); }
  60% { transform: translate(15%, 0); }
  70% { transform: translate(0, 15%); }
  80% { transform: translate(3%, 35%); }
  90% { transform: translate(-10%, 10%); }
}
.overlay {
  width: 100%;
  height: 100%;
  position: absolute;
  overflow: hidden;
}
</style>
c:\Users\bartb\Downloads\colored_face_point_cloud.json