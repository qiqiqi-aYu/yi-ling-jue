import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// 后台独立 Vite 工程；接口地址由 src/api.js 读取 VITE_API_BASE_URL。
export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5174,
    strictPort: true,
  },
});
