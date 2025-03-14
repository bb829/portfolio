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
        };
    },
    mounted() {
        this.playAudio();
        this.$nextTick(() => {
            this.initThree();
            this.animate();
            this.animateThreeContainer();
            this.photoSequence();
        });
        window.addEventListener("resize", this.handleResize);
    },
    methods: {
        animateThreeContainer() {
            let tl = new gsap.timeline();
            tl.to('.three-container', { opacity: 1, ease: 'power4.out', duration: 1 });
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

            const geometry = new THREE.BufferGeometry();
            const numPoints = 2000;
            const positions = [];
            this._pointsBasePositions = [];
            this._pointsMovementData = [];

            for (let i = 0; i < numPoints; i++) {
                const x = (Math.random() * 2 - 1) * this.width;
                const y = (Math.random() * 2 - 1) * this.height;
                const z = (Math.random() * 2 - 1) * 500; // Slight Z variation for depth effect
                positions.push(x, y, z);
                
                this._pointsBasePositions.push(x, y, z);
                
                this._pointsMovementData.push({
                    amplitudeX: Math.random() * 5 + 2,  
                    amplitudeY: Math.random() * 5 + 2,
                    amplitudeZ: Math.random() * 3,  
                    speedX: Math.random() * 1.5 + 0.5,
                    speedY: Math.random() * 1.5 + 0.5,
                    speedZ: Math.random() * 0.8 + 0.2,
                    phase: Math.random() * Math.PI * 2,
                    drift: (Math.random() - 0.5) * 0.05 // Random drift factor
                });
            }

            geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

            const material = new THREE.PointsMaterial({ color: 0xFFFFFF, size: 3 });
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
                const numPoints = this._pointsMovementData.length;
                for (let i = 0; i < numPoints; i++) {
                    const baseX = this._pointsBasePositions[i * 3];
                    const baseY = this._pointsBasePositions[i * 3 + 1];
                    const baseZ = this._pointsBasePositions[i * 3 + 2];

                    const movement = this._pointsMovementData[i];

                    const offsetX = movement.amplitudeX * Math.sin(time * movement.speedX + movement.phase) + (Math.random() - 0.5) * movement.drift;
                    const offsetY = movement.amplitudeY * Math.cos(time * movement.speedY + movement.phase) + (Math.random() - 0.5) * movement.drift;
                    const offsetZ = movement.amplitudeZ * Math.sin(time * movement.speedZ + movement.phase) + (Math.random() - 0.5) * movement.drift;

                    positions[i * 3] = baseX + offsetX;
                    positions[i * 3 + 1] = baseY + offsetY;
                    positions[i * 3 + 2] = baseZ + offsetZ;
                }
                this.points.geometry.attributes.position.needsUpdate = true;

                if (this._renderer && this._scene && this._camera) {
                    try {
                        this._renderer.render(this._scene, this._camera);
                    } catch (error) {
                        console.error("Error in rendering:", error);
                    }
                }
            };

            animateLoop();
        },
        photoSequence() {
            const imageSequenceElement = document.querySelector('.imageSequence');
            const photoCount = 21;
            let photos = {};
            let photoTL = new gsap.timeline();
            photoTL.to(`.imageSequence`, {
                    opacity: 0.16,
                    ease: 'power4.in',
                    duration: 0.2,
                    delay: 3.28,
                })
            for(let i=1; i < photoCount; i++) {
                photos[i] = `/images/${i}.jpg`;
                const image = document.createElement('img');
                image.src = photos[i]
                image.classList.add(`introImage${i}`);
                image.style.position = 'absolute';
                image.style.width = '100%';
                image.style.height = '100%';
                image.style.objectFit = 'cover';
                image.style.filter = 'grayscale(100%)'
                imageSequenceElement.appendChild(image);

                photoTL.to(`.introImage${i}`, {
                    zIndex: i,
                    duration: 0.1,
                    onComplete: () => {
                        if(i + 1 === photoCount) {
                            photoTL.to(`.imageSequence`, {
                                opacity: 0,
                                ease: 'power4.out',
                                duration: 0.4,
                                delay: 1.6,
                            })
                            photoTL.set(`.imageSequence`, {
                                opacity: 0.16,
                                delay: 1.2,
                            })
                            photoTL.set(`.imageSequence`, {
                                opacity: 0,
                                delay: 0.1
                            })
                            photoTL.set(`.imageSequence`, {
                                opacity: 0.16,
                                delay: 0.08
                            })
                            photoTL.set(`.imageSequence`, {
                                opacity: 0,
                                delay: 0.06
                            })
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
.three-container, .imageSequence {
    opacity: 0;
}
.imageSequence {
    z-index: 2;
}
.introSequence, .canvas-container, .overlay, .imageSequence {
    width: 100%;
    height: 100%;
    position: absolute;
    overflow: hidden;
}
</style>
