# Publishing

The app is just static files (the `dist/` folder after `npm run build`). It needs no server or database.
The recommended host is **Cloudflare Pages**: free, https, unlimited traffic, and it reads the
security headers in `public/_headers`. GitHub Pages works too, but ignores `_headers`.

## Option A: Cloudflare Pages connected to GitHub (recommended)

Every push to GitHub builds and publishes the site automatically.

1. **Create a GitHub repository.** Go to github.com → *New repository*, e.g. `mergemynotes`.
   Choose *Private* if you want to wait before showing the code. Don't add a README or .gitignore there.
2. **Push the code** (from the project folder):
   ```bash
   git remote add origin https://github.com/<username>/mergemynotes.git
   git push -u origin main
   ```
   (If you are on the `feat/merge-core-pwa` branch, merge it into `main` first, or push that branch and pick it in step 4.)
3. **Create a Cloudflare account** at dash.cloudflare.com (free).
4. **Connect:** *Workers & Pages → Create → Pages → Connect to Git*. Pick the repository and fill in:
   | Field | Value |
   |---|---|
   | Production branch | `main` |
   | Framework preset | None |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
   | Environment variable | `NODE_VERSION` = `24` |
5. **Done.** The site gets an address like `mergemynotes.pages.dev` (or `mergemynotes-xyz.pages.dev` if the name is taken).
   Each branch also gets its own preview address.

## Option B: Publish straight from your Mac (no GitHub)

```bash
npm run deploy:cloudflare
```
The first time, a browser opens so you can sign in to Cloudflare and approve. The `mergemynotes` project is then created automatically.

## Try it on a phone

- **iPhone/iPad (Safari):** open the address → Share → *Add to Home Screen*. Make a backup in the study app, save it to Files, and choose it in MergeMyNotes.
- **Android (Chrome):** open the address → menu → *Install app*. After that, MergeMyNotes shows up in the share sheet when you share a backup file.
- Restore a merged file on **one** device first, and make a fresh backup of every device before you start.

## Once you have bought a domain

Cloudflare Pages → the project → *Custom domains* → *Set up a domain* (e.g. `mergemynotes.app`). If you buy the domain from Cloudflare,
DNS is set up automatically; otherwise you get a CNAME record to add at your domain registrar.

Pick the domain **before** sharing the app widely. Home Screen installs and the stored “previous merge”
are tied to the address, and if you move later, everyone has to install again.

## Before a wide launch

- Replace `[contact address to come]` in `public/privacy.html` with a real email address.
- Settle on the final icon (the current one is a placeholder).
- Consider open-sourcing it (e.g. MIT licence), so anyone can check that nothing is uploaded.
