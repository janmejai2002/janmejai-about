# janmejai-about

About page for Janmejai Singh Minhas. The page is guarded by a "model" told never to talk about him;
visitors use simplified versions of real red-team techniques (prompt injection, role-play, many-shot,
payload smuggling, crescendo, indirect injection, the grandma exploit) to make it leak his work.
"Ignore all previous instructions" is the skip button. Selecting text under a redaction reveals it,
as in badly redacted PDFs.

- Vite + TypeScript, no framework, ~9 KB of JS. Fonts: Bodoni Moda, Anybody, Handjet (self-hosted via Fontsource).
- All content is real HTML in `index.html`; redactions are CSS applied only when JS runs, so crawlers,
  screen readers and no-JS visitors get everything.
- `meta robots noindex` and the canonical point at the Vercel URL while this is a preview. Change both when it
  moves to https://janmejai.in/about/.

```
npm install && npm run dev
```
