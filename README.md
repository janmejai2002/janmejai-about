# janmejai-about

The About / portfolio page for Janmejai Singh Minhas: "an exploded view of one person".
A glazed black sphere, fractured into Voronoi shards with gold (kintsugi) break faces,
opens up as you scroll; each part of the teardown is labelled with a receipt.

- Vite + TypeScript + three.js (no framework), Lenis smooth scroll
- All content is plain semantic HTML in `index.html`; the WebGL layer is decoration
- Fallbacks: `prefers-reduced-motion` (static object, plain list), no WebGL (poster image), no JS (readable page)
- `meta robots noindex` is on while this lives on a preview URL. Remove it, and point the
  canonical to https://janmejai.in/about/, when the domain moves.

```
npm install
npm run dev
npm run build
```
