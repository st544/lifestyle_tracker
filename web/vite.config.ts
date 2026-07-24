import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@app': path.resolve(__dirname, '../src') } },
  server: {
    fs: { allow: ['..'] }, // let Vite serve files outside web/ (../src)
    // Honor an assigned port (e.g. from preview tooling); default 5173.
    port: process.env.PORT ? parseInt(process.env.PORT, 10) : 5173,
  },
});
