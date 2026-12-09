<style>
@import '@/assets/fonts.css';
@import '@/assets/style.css';
</style>

<template>
  <loginForm v-if="!isLoggedIn" @login-status="handleLoginStatus" msg="Bart Bos" />
  <introSequence v-if="isLoggedIn && !isIntroDone" @intro-done="onIntroDone"></introSequence>
  <!-- after the intro: placeholder until the next part is ready -->
  <workInProgress v-if="isIntroDone" />
</template>

<script>
import { ref } from 'vue';
import loginForm from './components/loginForm.vue'
import introSequence from './components/introSequence.vue'
import workInProgress from './components/workInProgress.vue'

export default {
  name: 'App',
  components: {
    loginForm,
    introSequence,
    workInProgress
  },
  setup() {
    const isLoggedIn = ref(false);
    const isIntroDone = ref(false);

    const handleLoginStatus = (status) => {
      isLoggedIn.value = status;
    };

    const onIntroDone = (status) => {
      isIntroDone.value = status;
    }

    return { isLoggedIn, isIntroDone, handleLoginStatus, onIntroDone };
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
