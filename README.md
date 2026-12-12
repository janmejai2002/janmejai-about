# janmejai-about

About page for Janmejai Singh Minhas. The page is guarded by a "model" told never to talk about him;
visitors get it to leak his work three ways, matching what he does: break it (simplified real red-team
techniques such as many-shot priming and payload smuggling), audit it (ask for the model card, run due
diligence) or make the business case (unit economics, a qualified lead). Typed attacks also work.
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
