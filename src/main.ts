/**
 * Punto de entrada de la aplicación Vue 3 + Pinia + Vue Router + Tailwind CSS.
 */
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from '@/App.vue';
import { router } from '@/app/router';
import '@/styles/main.css';

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');
