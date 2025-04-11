<template>
  <div class="introSequence">
    <div class="overlay"></div>
    <div class="imageSequence"></div>
    <div class="three-container">
      <div ref="canvasContainer" class="canvas-container"></div>
    </div>
  </div>
</template>

<script>
import { markRaw } from 'vue';
import * as THREE from 'three';
import { gsap } from 'gsap';

export default {
  name: 'introSequence',
  data() {
    return {
      points: null,
      audio: null,
      width: window.innerWidth,
      height: window.innerHeight,
      faceTargetPositions: [],
      faceTargetColors: [],
      morphingToFace: false
    };
  },
  async mounted() {
    this.playAudio();
    await this.loadFaceData();
    this.$nextTick(() => {
      this.initThree();
      this.animate();
      this.animateThreeContainer();
      this.photoSequence();
      this.animateToFace(); // Morph after delay
    });
    window.addEventListener("resize", this.handleResize);
  },
  methods: {
    async loadFaceData() {
      try {
        const res = await fetch('/json/face_point_cloud_final_real3d.json');
        const data = await res.json();
        this.faceTargetPositions = data.map(p => ({ x: p.x, y: p.y, z: p.z }));
        this.faceTargetColors = data.map(p => ({ r: p.r, g: p.g, b: p.b }));
      } catch (err) {
        console.error("Failed to load face data:", err);
      }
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
    },
    initThree() {
      const scene = markRaw(new THREE.Scene());
      const camera = markRaw(new THREE.PerspectiveCamera(75, this.width / this.height, 0.1, 1000));
      const renderer = markRaw(new THREE.WebGLRenderer({ antialias: true }));
      renderer.setSize(this.width, this.height);

      const canvasContainer = this.$refs.canvasContainer;
      if (canvasContainer) {
        canvasContainer.appendChild(renderer.domElement);
      }

      const numPoints = this.faceTargetPositions.length;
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

        const targetColor = this.faceTargetColors[i] || { r: 1, g: 1, b: 1 };
        colors.push(targetColor.r, targetColor.g, targetColor.b);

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
        size: 3,
        vertexColors: true
      });

      this.points = markRaw(new THREE.Points(geometry, material));
      scene.add(this.points);

      camera.position.z = 800;

      this._scene = scene;
      this._camera = camera;
      this._renderer = renderer;
    },
    animate() {
      const animateLoop = () => {
        requestAnimationFrame(animateLoop);
        const time = performance.now() * 0.001;
        const positions = this.points.geometry.attributes.position.array;

        for (let i = 0; i < this._pointsMovementData.length; i++) {
          const index = i * 3;

          if (this.morphingToFace && index + 2 < this.faceTargetPositions.length * 3) {
            continue;
          }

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

        this.points.geometry.attributes.position.needsUpdate = true;
        this._renderer.render(this._scene, this._camera);
      };

      animateLoop();
    },
    animateToFace() {
      setTimeout(() => {
        this.morphingToFace = true;
        const positions = this.points.geometry.attributes.position.array;

        this.faceTargetPositions.forEach((target, i) => {
          const index = i * 3;
          if (index + 2 >= positions.length) return;

          const current = {
            x: positions[index],
            y: positions[index + 1],
            z: positions[index + 2]
          };

          gsap.to(current, {
            x: target.x,
            y: target.y,
            z: target.z,
            duration: 3,
            ease: 'power3.inOut',
            onUpdate: () => {
              positions[index] = current.x;
              positions[index + 1] = current.y;
              positions[index + 2] = current.z;
              this.points.geometry.attributes.position.needsUpdate = true;
            }
          });
        });
      }, 4500);
    },
    createImage(url, iteration) {
      const image = document.createElement('img');
      image.src = url;
      image.classList.add(`introImage${iteration}`);
      image.style.position = 'absolute';
      image.style.width = '100%';
      image.style.height = '100%';
      image.style.objectFit = 'cover';
      image.style.filter = 'grayscale(100%)';
      return image;
    },
    photoSequence() {
      const imageSequenceElement = document.querySelector('.imageSequence');
      const photoCount = 22;
      let photos = {};
      let photoTL = new gsap.timeline();
      photoTL.to(`.imageSequence`, {
        opacity: 0.16,
        ease: 'power4.in',
        duration: 0.2,
        delay: 3.28,
      });
      for (let i = 1; i < photoCount; i++) {
        photos[i] = `/images/${i}.jpg`;
        const image = this.createImage(photos[i], i);
        imageSequenceElement.appendChild(image);
        photoTL.to(`.introImage${i}`, {
          zIndex: i,
          duration: 0.1,
          onComplete: () => {
            if (i + 1 === photoCount) {
              const url = `/images/${photoCount}.jpg`;
              const lastImage = this.createImage(url, photoCount);
              lastImage.style.zIndex = photoCount;
              photoTL.to(`.imageSequence`, { opacity: 0, duration: 0.4, delay: 1.6 });
              photoTL.set(`.imageSequence`, { opacity: 0.16, delay: 1.2 });
              photoTL.set(`.imageSequence`, { opacity: 0, delay: 0.1, onComplete: () => imageSequenceElement.appendChild(lastImage) });
              photoTL.set(`.imageSequence`, { opacity: 0.16, delay: 0.08 });
              photoTL.set(`.imageSequence`, { opacity: 0, delay: 0.06 });
            }
          }
        });
      }
    },
    playAudio() {
      this.audio = new Audio(require("@/assets/audio/introType_1.mp3"));
      this.audio.play();
    }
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
    if (this._renderer) {
      this._renderer.dispose();
    }
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
    }
  }
};
</script>

<style scoped>
.three-container,
.imageSequence {
  opacity: 0;
}
.imageSequence {
  z-index: 2;
}
.introSequence,
.canvas-container,
.overlay,
.imageSequence {
  width: 100%;
  height: 100%;
  position: absolute;
  overflow: hidden;
}
</style>
c:\Users\bartb\Downloads\colored_face_point_cloud.json