/**
 * main.ts
 * 
 * Application Entry Point
 * Initializes the Vue instance, integrates global styles, and mounts the router.
 */
import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import router from './router'

const app = createApp(App)
app.use(router)
// Keep the loading symbol from index.html until the first view can replace it
void router.isReady().then(() => app.mount('#app'))
