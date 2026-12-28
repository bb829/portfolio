<template>
  <form class="login" method="post" action="" novalidate @submit.prevent="login">
    <h1 class="title">
      <label for="passcode">{{ msg }}</label>
    </h1>
    <input
      id="passcode"
      ref="input"
      v-model="password"
      name="passcode"
      type="password"
      placeholder="Type code"
      autocomplete="current-password"
      required
      :aria-invalid="error ? 'true' : 'false'"
      :aria-describedby="error ? 'passcode-error' : null"
      @input="error = ''"
    />
    <p id="passcode-error" class="error" role="alert">{{ error }}</p>
    <button type="submit">Enter</button>
  </form>
</template>

<script>

import { ref } from 'vue';
import { playSound, unlockSounds } from '@/audio';

const PASSCODES = ['vISION', 'dem012', 'temp01'];

export default {
  name: 'loginForm',
  props: {
    msg: String
  },
  setup(props, { emit })  {
    const isLoggedIn = ref(false);
    const password = ref('');
    const error = ref('');
    const input = ref(null);

    const login = () => {
      if (PASSCODES.includes(password.value)) {
        playSound('passcode').catch(err => console.warn('Passcode sound could not play:', err));
        unlockSounds(['accessGranted', 'song']);
        if (input.value) input.value.blur();
        isLoggedIn.value = true;
        emit('login-status', isLoggedIn.value);
      } else {
        error.value = password.value ? 'Incorrect passcode, try again.' : 'Enter a passcode.';
        input.value.focus();
        emit('login-status', isLoggedIn.value);
      }
    };

    return { isLoggedIn, password, error, input, login };
  }
}
</script>

<style scoped>
h1 {
  color: #fff;
  font-family: 'Readex';
  font-size: 20px;
  font-weight: bold;
  margin: 0;
  text-box: trim-both cap alphabetic;
}

label {
  cursor: pointer;
}

.login {
  display: flex;
  flex-direction: column;
  row-gap: 12px;
}

input,
button {
  font-family: 'Readex';
  font-size: 18px;
  font-weight: normal;
  border: solid 1px #fff;
  color: #fff;
  background: transparent;
  padding: 10px 14px;
  border-radius: 3px;
}

button {
  color: #000;
  background: #fff;
  align-self: flex-start;
  font-size: 16px;
  cursor: pointer;
}

input:focus-visible,
button:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}

input[aria-invalid="true"] {
  border-color: #ff8a8a;
}

input::placeholder {
  font-size: 16px;
  font-family: 'Readex';
  font-weight: normal;
  color: rgba(255, 255, 255, 0.7);
}

.error {
  margin: 0;
  color: #ff8a8a;
  font-family: 'Readex';
  font-size: 16px;
  text-align: left;
}

.error:empty {
  display: none;
}
</style>
