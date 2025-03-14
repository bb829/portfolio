<style>
@import '@/assets/fonts.css';
@import '@/assets/style.css';
</style>

<template>
  <loginForm v-if="!isLoggedIn" @login-status="handleLoginStatus" msg="Bart Bos"/>
  <introSequence v-if="isLoggedIn"></introSequence>
</template>

<script>
import { ref } from 'vue';
import loginForm from './components/loginForm.vue'
import introSequence from './components/introSequence.vue'

export default {
  name: 'App',
  components: {
    loginForm,
    introSequence
  },
  setup() {
    const isLoggedIn = ref(false);

    const handleLoginStatus = (status) => {
      isLoggedIn.value = status;
    };

    return { isLoggedIn, handleLoginStatus };  }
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
