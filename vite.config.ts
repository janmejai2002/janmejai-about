import { defineConfig, type Plugin } from 'vite';

// Two targets:
//   npm run build        -> Vercel preview (noindex, root paths)
//   npm run build:blog   -> janmejai.in/about/ (indexable, served from the blog repo's site/public/about/)
const LIVE = 'https://janmejai.in/about/';
const UMAMI = '<script defer src="https://cloud.umami.is/script.js" data-website-id="df2f7d8f-549a-412b-a2d5-be4d82ab4426" data-domains="janmejai.in"></script>';

const blogHead = (): Plugin => ({
  name: 'blog-head',
  transformIndexHtml(html) {
    return html
      .replace(/\s*<meta name="robots" content="noindex"\s*\/?>/, '')
      .replaceAll('https://janmejai-about.vercel.app/', LIVE)
      .replace('</head>', `  ${UMAMI}\n</head>`);
  },
});

export default defineConfig(({ mode }) => ({
  base: mode === 'blog' ? '/about/' : '/',
  plugins: mode === 'blog' ? [blogHead()] : [],
  build: { target: 'es2020', assetsInlineLimit: 0, chunkSizeWarningLimit: 900, outDir: mode === 'blog' ? 'dist-blog' : 'dist' },
}));
