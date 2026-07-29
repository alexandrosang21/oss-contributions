import { defineConfig } from 'astro/config';

// GitHub Pages serves project sites under /<repo>, so `base` must match the
// repository name or every asset and link 404s once deployed.
export default defineConfig({
  site: 'https://alexandrosang21.github.io',
  base: '/oss-contributions',
  build: { format: 'directory' },
});
