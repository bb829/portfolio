<template>
    <div class="world">
        <canvas ref="canvas" class="world-canvas"></canvas>
        <p class="world-hint">Drag to orbit · Scroll to zoom</p>
    </div>
</template>

<script>
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { gsap } from 'gsap';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Vector3, Quaternion, Matrix } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';

const ISLAND_RADIUS = 22;
const ISLAND_SIZE = 70;
const SEED = 1337;

const CAMERA_START = { alpha: -Math.PI / 3, beta: 1.05, radius: 60, target: new Vector3(0, 2, 0), fov: 0.8 };
const SEA = { size: 180, subdivisions: 110 };

const BACKGROUND = new Color3(0, 0, 0);
const INK = new Color3(1, 1, 1);
const POINT_SIZE = 2.5;

function mulberry32(seed) {
    let a = seed;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hash(x, z) {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return s - Math.floor(s);
}

function valueNoise(x, z) {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx);
    const uz = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz);
    const b = hash(ix + 1, iz);
    const c = hash(ix, iz + 1);
    const d = hash(ix + 1, iz + 1);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x, z) {
    let value = 0;
    let amp = 0.5;
    let freq = 1;
    for (let i = 0; i < 4; i++) {
        value += amp * valueNoise(x * freq, z * freq);
        freq *= 2;
        amp *= 0.5;
    }
    return value;
}

function smoothstep(e0, e1, x) {
    const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
    return t * t * (3 - 2 * t);
}

function heightAt(x, z) {
    const n = fbm(x * 0.08 + 3, z * 0.08 + 7);
    const d = (Math.sqrt(x * x + z * z) / ISLAND_RADIUS) * (0.8 + 0.4 * n);
    const falloff = 1 - smoothstep(0, 1, d);
    let h = falloff * (2 + 7 * n * falloff) - 1.5;
    h += 6 * falloff * Math.exp(-((x - 4) ** 2 + (z + 3) ** 2) / 40);
    if (d > 1) h -= (d - 1) * 3;
    return Math.max(h, -5.5);
}

function seaHeight(x, z, t) {
    return Math.sin(x * 0.12 + t * 0.9) * 0.25 +
        Math.sin(z * 0.17 - t * 0.7) * 0.2 +
        Math.sin((x + z) * 0.05 + t * 0.4) * 0.3;
}

export function worldScreenPoints(width, height) {
    const { alpha, beta, radius, target, fov } = CAMERA_START;
    const eye = new Vector3(
        target.x + radius * Math.cos(alpha) * Math.sin(beta),
        target.y + radius * Math.cos(beta),
        target.z + radius * Math.sin(alpha) * Math.sin(beta)
    );
    const transform = Matrix.LookAtLH(eye, target, Vector3.Up())
        .multiply(Matrix.PerspectiveFovLH(fov, width / height, 1, 10000));
    const viewport = { x: 0, y: 0, width, height };
    const project = (x, y, z, out) => {
        const p = Vector3.Project(new Vector3(x, y, z), Matrix.Identity(), transform, viewport);
        if (p.z > 0 && p.z < 1 && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height) out.push({ x: p.x, y: p.y });
    };
    const island = [];
    const step = ISLAND_SIZE / 64;
    for (let i = 0; i <= 64; i++) {
        for (let j = 0; j <= 64; j++) {
            const x = -ISLAND_SIZE / 2 + i * step;
            const z = -ISLAND_SIZE / 2 + j * step;
            project(x, heightAt(x, z), z, island);
        }
    }
    const sea = [];
    const t = performance.now() * 0.001;
    const seaStep = SEA.size / SEA.subdivisions;
    for (let i = 0; i <= SEA.subdivisions; i++) {
        for (let j = 0; j <= SEA.subdivisions; j++) {
            const x = -SEA.size / 2 + i * seaStep;
            const z = -SEA.size / 2 + j * seaStep;
            project(x, seaHeight(x, z, t), z, sea);
        }
    }
    return { island, sea };
}

function unlitMaterial(name, scene, color, { wireframe = false, points = false, alpha = 1 } = {}) {
    const mat = new StandardMaterial(name, scene);
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.emissiveColor = color;
    mat.wireframe = wireframe;
    mat.pointsCloud = points;
    mat.pointSize = POINT_SIZE;
    mat.alpha = alpha;
    return mat;
}

function createMaterials(scene) {
    const fill = unlitMaterial('fillMat', scene, BACKGROUND);
    fill.zOffset = 2;
    const ink = (name, shade, opts) => unlitMaterial(name, scene, Color3.Lerp(BACKGROUND, INK, shade), opts);
    return {
        fill,
        islandWire: ink('islandWire', 0.55, { wireframe: true }),
        islandPoints: ink('islandPoints', 1, { points: true }),
        treeWire: ink('treeWire', 0.8, { wireframe: true }),
        rockWire: ink('rockWire', 0.65, { wireframe: true }),
        cloudWire: ink('cloudWire', 0.3, { wireframe: true }),
        sea: ink('sea', 0.6, { points: true }),
    };
}

function layered(mesh, fillMat, layers) {
    const meshes = [mesh];
    mesh.material = fillMat;
    layers.forEach((mat, i) => {
        const copy = mesh.clone(`${mesh.name}_layer${i}`);
        copy.material = mat;
        meshes.push(copy);
    });
    return meshes;
}

function createIsland(scene, mats) {
    const island = CreateGround(
        'island',
        { width: ISLAND_SIZE, height: ISLAND_SIZE, subdivisions: 64, updatable: true },
        scene
    );
    const positions = island.getVerticesData(VertexBuffer.PositionKind);
    for (let i = 0; i < positions.length; i += 3) {
        positions[i + 1] = heightAt(positions[i], positions[i + 2]);
    }
    island.updateVerticesData(VertexBuffer.PositionKind, positions);
    island.refreshBoundingInfo();
    layered(island, mats.fill, [mats.islandWire, mats.islandPoints]);
}

function createSea(scene, mats) {
    const sea = CreateGround('sea', { width: SEA.size, height: SEA.size, subdivisions: SEA.subdivisions, updatable: true }, scene);
    sea.material = mats.sea;
    sea.alwaysSelectAsActiveMesh = true;
    const positions = sea.getVerticesData(VertexBuffer.PositionKind);
    const base = Float32Array.from(positions);

    return (t) => {
        for (let i = 0; i < positions.length; i += 3) {
            const x = base[i];
            const z = base[i + 2];
            positions[i + 1] = seaHeight(x, z, t);
        }
        sea.updateVerticesData(VertexBuffer.PositionKind, positions, false, false);
    };
}

function addThinInstances(meshes, matrices) {
    if (!matrices.length) return;
    const buffer = new Float32Array(matrices.length * 16);
    matrices.forEach((m, i) => m.copyToArray(buffer, i * 16));
    meshes.forEach((mesh) => {
        mesh.thinInstanceSetBuffer('matrix', buffer.slice(), 16);
        mesh.thinInstanceRefreshBoundingInfo(false);
    });
}

function createTrees(scene, mats, rand) {
    const trunk = CreateCylinder(
        'trunk',
        { height: 1.4, diameterTop: 0.25, diameterBottom: 0.38, tessellation: 5 },
        scene
    );
    trunk.position.y = 0.7;
    trunk.bakeCurrentTransformIntoVertices();

    const foliage = CreateCylinder(
        'foliage',
        { height: 2.8, diameterTop: 0, diameterBottom: 1.9, tessellation: 6, subdivisions: 2 },
        scene
    );
    foliage.position.y = 2.6;
    foliage.bakeCurrentTransformIntoVertices();

    const matrices = [];
    for (let i = 0; i < 600 && matrices.length < 70; i++) {
        const x = (rand() - 0.5) * ISLAND_RADIUS * 2;
        const z = (rand() - 0.5) * ISLAND_RADIUS * 2;
        const h = heightAt(x, z);
        if (h < 1 || h > 6.5 || rand() > 0.6) continue;
        const s = 0.7 + rand() * 0.6;
        matrices.push(Matrix.Compose(
            new Vector3(s, s * (0.9 + rand() * 0.3), s),
            Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
            new Vector3(x, h - 0.1, z)
        ));
    }
    addThinInstances([
        ...layered(trunk, mats.fill, [mats.treeWire]),
        ...layered(foliage, mats.fill, [mats.treeWire]),
    ], matrices);
}

function createRocks(scene, mats, rand) {
    const rock = CreateIcoSphere('rock', { radius: 0.6, subdivisions: 1 }, scene);

    const matrices = [];
    for (let i = 0; i < 400 && matrices.length < 30; i++) {
        const x = (rand() - 0.5) * ISLAND_RADIUS * 2.2;
        const z = (rand() - 0.5) * ISLAND_RADIUS * 2.2;
        const h = heightAt(x, z);
        if (h < -0.8 || h > 1.2) continue;
        matrices.push(Matrix.Compose(
            new Vector3(0.6 + rand() * 1.2, 0.4 + rand() * 0.7, 0.6 + rand() * 1.2),
            Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, rand() * 0.4, 0),
            new Vector3(x, h, z)
        ));
    }
    addThinInstances(layered(rock, mats.fill, [mats.rockWire]), matrices);
}

function createClouds(scene, mats, rand) {
    const ring = new TransformNode('clouds', scene);

    for (let c = 0; c < 6; c++) {
        const cloud = new TransformNode(`cloud${c}`, scene);
        cloud.parent = ring;
        const angle = (c / 6) * Math.PI * 2 + rand();
        const dist = 30 + rand() * 25;
        cloud.position.set(Math.cos(angle) * dist, 16 + rand() * 6, Math.sin(angle) * dist);

        const puffs = 3 + Math.floor(rand() * 3);
        for (let p = 0; p < puffs; p++) {
            const puff = CreateIcoSphere(`puff${c}_${p}`, { radius: 1.5 + rand() * 1.5, subdivisions: 1 }, scene);
            puff.material = mats.cloudWire;
            puff.parent = cloud;
            puff.position.set((p - puffs / 2) * 1.8, rand() * 0.8, (rand() - 0.5) * 1.5);
            puff.scaling.y = 0.7;
        }
    }
    return ring;
}

const FADE_IN_DURATION = 0.4;
const FADE_IN_BLUR = 20;

function fadeIn(canvas) {
    const state = { opacity: 0, blur: FADE_IN_BLUR };
    return gsap.to(state, {
        opacity: 1,
        blur: 0,
        duration: FADE_IN_DURATION,
        ease: 'power2.out',
        onUpdate: () => {
            canvas.style.opacity = state.opacity;
            canvas.style.filter = `blur(${state.blur}px)`;
        },
        onComplete: () => {
            canvas.style.opacity = '1';
            canvas.style.filter = 'none';
        }
    });
}

function createScene(engine, canvas) {
    const scene = new Scene(engine);
    scene.clearColor = new Color4(BACKGROUND.r, BACKGROUND.g, BACKGROUND.b, 1);
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.012;
    scene.fogColor = BACKGROUND;

    const camera = new ArcRotateCamera('camera', CAMERA_START.alpha, CAMERA_START.beta, CAMERA_START.radius, CAMERA_START.target.clone(), scene);
    camera.fov = CAMERA_START.fov;
    camera.lowerRadiusLimit = 22;
    camera.upperRadiusLimit = 120;
    camera.upperBetaLimit = Math.PI / 2.15;
    camera.lowerBetaLimit = 0.2;
    camera.wheelDeltaPercentage = 0.01;
    camera.panningSensibility = 0;
    camera.useAutoRotationBehavior = true;
    camera.autoRotationBehavior.idleRotationSpeed = 0.08;
    camera.autoRotationBehavior.idleRotationWaitTime = 3000;
    camera.attachControl(canvas, true);

    const rand = mulberry32(SEED);
    const mats = createMaterials(scene);
    createIsland(scene, mats);
    const updateSea = createSea(scene, mats);
    createTrees(scene, mats, rand);
    createRocks(scene, mats, rand);
    const clouds = createClouds(scene, mats, rand);

    scene.onBeforeRenderObservable.add(() => {
        updateSea(performance.now() * 0.001);
        clouds.rotation.y += engine.getDeltaTime() * 0.00002;
    });

    return scene;
}

export default {
    name: 'worldComponent',
    props: {
        handoff: Boolean
    },
    emits: ['ready'],
    setup(props, { emit }) {
        const canvas = ref(null);
        let engine = null;
        let fadeTween = null;
        const onResize = () => engine && engine.resize();

        onMounted(() => {
            engine = new Engine(canvas.value, true, { stencil: true });
            const scene = createScene(engine, canvas.value);
            engine.runRenderLoop(() => scene.render());
            window.addEventListener('resize', onResize);
            scene.executeWhenReady(() => {
                if (!engine) return;
                if (props.handoff) {
                    canvas.value.style.opacity = '1';
                    canvas.value.style.filter = 'none';
                } else {
                    fadeTween = fadeIn(canvas.value);
                }
                emit('ready');
            });
        });

        onBeforeUnmount(() => {
            window.removeEventListener('resize', onResize);
            if (fadeTween) fadeTween.kill();
            if (engine) {
                engine.dispose();
                engine = null;
            }
        });

        return { canvas };
    }
}
</script>

<style scoped>
.world {
    position: fixed;
    inset: 0;
    overflow: hidden;
    background: #000;
}

.world-canvas {
    width: 100%;
    height: 100%;
    display: block;
    outline: none;
    touch-action: none;
    opacity: 0;
    filter: blur(20px);
}

.world-hint {
    position: absolute;
    bottom: 16px;
    left: 0;
    right: 0;
    margin: 0;
    color: rgba(255, 255, 255, 0.85);
    font-size: 13px;
    pointer-events: none;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
}
</style>
