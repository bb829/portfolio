<style>
@import '@/assets/fonts.css';
@import '@/assets/style.css';
</style>

<template>
  <loginForm v-if="!isLoggedIn" @login-status="handleLoginStatus" msg="Enter passcode" />
  <worldComponent v-if="showWorld" handoff @ready="worldReady = true" />
  <introSequence v-if="isLoggedIn && !introDone" :world-ready="worldReady"
    @show-world="showWorld = true" @intro-done="introDone = true" />
</template>

<script>
import { ref } from 'vue';
import loginForm from './components/loginForm.vue'
import introSequence from './components/introSequence.vue'
import worldComponent from './components/worldComponent.vue'

export default {
  name: 'App',
  components: {
    loginForm,
    introSequence,
    worldComponent
  },
  setup() {
    const isLoggedIn = ref(false);
    const showWorld = ref(false);
    const worldReady = ref(false);
    const introDone = ref(false);

    const handleLoginStatus = (status) => {
      isLoggedIn.value = status;
    };

    return { isLoggedIn, showWorld, worldReady, introDone, handleLoginStatus };
  }
}
</script>

<style>
#app {
  font-family: Avenir, Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-align: center;
  color: #2c3e50;
  margin-top: 60px;
}
</style>
