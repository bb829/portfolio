<style>
@import '@/assets/fonts.css';
@import '@/assets/style.css';
</style>

<template>
  <loginForm v-if="!isLoggedIn" @login-status="handleLoginStatus" msg="Bart Bos" />
  <introSequence v-if="isLoggedIn && !isIntroDone" @intro-done="onIntroDone"></introSequence>
  <worldComponent v-if="isIntroDone"></worldComponent>
</template>

<script>
import { ref } from 'vue';
import loginForm from './components/loginForm.vue'
import introSequence from './components/introSequence.vue'
import worldComponent from './components/worldComponent.vue';

export default {
  name: 'App',
  components: {
    loginForm,
    introSequence,
    worldComponent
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
