// 単体HTML版プレイヤーのビルド設定（JS・CSSを1つずつに束ね、書き出しスクリプトでHTMLに埋め込む）
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: 'dist-standalone',
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: 'web/src/standalone.jsx',
      output: { entryFileNames: 'player.js', assetFileNames: 'player[extname]', inlineDynamicImports: true },
    },
  },
});
