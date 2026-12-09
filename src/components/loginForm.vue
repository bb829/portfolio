
<template>
  <div class="login">
    <h1 class="title">{{ msg }}</h1>
    <form method="post" action="" @submit.prevent="login">
        <input placeholder="Type code" type="password" v-model="password"/>
        <input type="submit" />
    </form>
  </div>
</template>

<script>

import { ref } from 'vue';
import { sounds, unlockSounds } from '@/audio';

export default {
  name: 'loginForm',
  props: {
    msg: String
  },
  setup(props, { emit })  {
    const isLoggedIn = ref(false);
    const password = ref('');
    const passcodeSound = sounds.passcode;

    const login = () => {
      if (password.value === 'bb') {
        const played = passcodeSound.play();
        if (played) played.catch(err => console.warn('Passcode sound could not play:', err));
        unlockSounds(['song', 'transition']);
        isLoggedIn.value = true;
        console.log('Logged in successfully!');
        emit('login-status', isLoggedIn.value);
      } else {
        console.log('Incorrect code');
        emit('login-status', isLoggedIn.value);
      }
    };

    return { isLoggedIn, password, login };
  }
}
</script>

<style scoped>
h1 {
  color: #fff;
  font-family: 'Readex';
  font-weight: '700';
  margin: 0;
}

.login {
  display: flex;
  flex-direction: column;
  row-gap: 16px;;
}

form {
  display: flex;
  column-gap: 8px;
}

input {
  font-family: 'Readex';
  font-size: 18px;
  border: solid 1px #fff;
  color: #fff;
  background: transparent;
  padding: 8px 8px;
  border-radius: 0;
}

input[type="submit"] {
  color: #000;
  background: #fff;
}

input::placeholder {
  font-size: 16px;
  font-family: 'Readex';
  color: #fff;
}

</style>
