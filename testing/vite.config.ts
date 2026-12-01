import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ base: '/testing/', plugins: [react()], define: { 'import.meta.env.VITE_LAB_API_BASE': JSON.stringify('/testing') }, server: { host: '127.0.0.1' } });
