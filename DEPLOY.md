# Publishing

The app is just static files (the `dist/` folder after `npm run build`). It needs no server or database.
It is hosted on **Cloudflare Workers** (static assets only, no server code): free, https, unlimited traffic,
and it reads the security headers in `public/_headers`. The settings live in `wrangler.jsonc`.

## Option A: Cloudflare connected to GitHub (recommended)

Every push to `main` builds and publishes the site automatically.

1. **GitHub repository:** `hhhauge/mergemynotes` (private).
2. **Create a Cloudflare account** at dash.cloudflare.com (free).
3. **Connect:** *Compute → Workers & Pages → Create application → From Git repository → Connect GitHub*.
   When GitHub asks, choose *Only select repositories* → `mergemynotes`. Then pick the repository and fill in:
   | Field | Value |
   |---|---|
   | Project name | `mergemynotes` (must match `name` in `wrangler.jsonc`) |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | `/` (leave as is) |
   The Node version comes from `.nvmrc` (24).
4. **Done.** The site gets an address like `mergemynotes.<your-account>.workers.dev`.

## Option B: Publish straight from your Mac

```bash
npm run deploy
```
The first time, a browser opens so you can sign in to Cloudflare and approve.

## Try it on a phone

- **iPhone/iPad (Safari):** open the address → Share → *Add to Home Screen*. Make a backup in the study app, save it to Files, and choose it in MergeMyNotes.
- **Android (Chrome):** open the address → menu → *Install app*. After that, MergeMyNotes shows up in the share sheet when you share a backup file.
- Restore a merged file on **one** device first, and make a fresh backup of every device before you start.

## Once you have bought a domain

The domain `mergemynotes.app` is registered at Domeneshop. To serve the app on the bare domain, its DNS must be run by Cloudflare:

1. Cloudflare → *Add a domain* → `mergemynotes.app` → Free plan. Cloudflare shows two nameservers.
2. Domeneshop → the domain → *Navnetjenere* → replace the nameservers with Cloudflare's two.
3. When Cloudflare says the domain is active: the Worker → *Settings → Domains & Routes → Add → Custom domain* → `mergemynotes.app`.

The domain stays registered (and renewed) at Domeneshop.

Pick the domain **before** sharing the app widely. Home Screen installs and the stored “previous merge”
are tied to the address, and if you move later, everyone has to install again.

## Before a wide launch

- Replace `[contact address to come]` in `public/privacy.html` with a real email address.
- Settle on the final icon (the current one is a placeholder).
- Consider open-sourcing it (e.g. MIT licence), so anyone can check that nothing is uploaded.
