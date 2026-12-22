import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        pti2026: resolve(__dirname, 'pti-2026.html'),
        earlyFee: resolve(__dirname, 'early-repayment-fee.html'),
        payoffGuide: resolve(__dirname, 'payoff-report-guide.html'),
        partners: resolve(__dirname, 'partners.html'),
      },
    },
  },
  test: {
    globals: true,
    environment: 'node',
  },
});
