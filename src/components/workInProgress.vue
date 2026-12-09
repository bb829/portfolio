<template>
  <!-- shown after the intro until the next part is ready, with the same VHS static as the intro -->
  <div class="work-in-progress">
    <p class="wip-text">work in progress</p>
    <div ref="vhs" class="vhs" aria-hidden="true">
      <div class="vhs-noise"></div>
      <div class="vhs-scanlines"></div>
      <div class="vhs-vignette"></div>
    </div>
  </div>
</template>

<script>
export default {
  name: 'workInProgress',
  mounted() {
    // grey noise tile for the static (same as the intro's)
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
  }
};
</script>

<style scoped>
.work-in-progress {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
  overflow: hidden;
}
.wip-text {
  margin: 0;
  color: #fff;
  font-family: 'Fira Sans', sans-serif;
  font-size: 24px;
  font-weight: bold;
  text-transform: uppercase;
  /* the same slight red/cyan fringe as the intro's text */
  filter: drop-shadow(1px 0 0 rgba(255, 0, 60, 0.45)) drop-shadow(-1px 0 0 rgba(0, 220, 255, 0.45));
}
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
</style>
