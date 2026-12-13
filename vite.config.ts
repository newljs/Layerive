export default {
  // Keep the bilingual dictionaries cacheable across application updates.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'locales', test: /[\\/]src[\\/]i18n[\\/](zh-CN|en-US)\.ts$/ }],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:8788',
      '/files': 'http://127.0.0.1:8788',
      // Gallery artwork is served from data/gallery, not dist/. Without this
      // the SPA fallback answers every thumbnail with index.html.
      '/gallery-files': 'http://127.0.0.1:8788',
    },
  },
};
