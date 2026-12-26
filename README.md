# Toolpath Studio 2.0

A browser-based CNC, laser, and pen-plotting CAM studio for multiple machines with SVG/DXF import, path grouping and diagnostics, automatic feeds and speeds calculation, per-path outline/hatch/grayscale controls, and real-time toolpath simulation.

## Local Development

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (defaults to `http://localhost:3000`).

### Production Build & Type Check

```bash
npm run lint
npm run build
npm run preview
```

## Hosting on GitHub Pages

This repository includes a GitHub Actions workflow (`.github/workflows/deploy.yml`) and a `public/.nojekyll` file for automatic static deployment to GitHub Pages.

1. Push this repository to GitHub with your default branch set to `main`.
2. Open **Settings → Pages** in your GitHub repository.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or trigger **Actions → Deploy to GitHub Pages → Run workflow**) to publish the site.

### Notes

- `vite.config.ts` reads `VITE_BASE_PATH` (defaulting to `./`), which the workflow automatically sets to match either a project site (`/<repo>/`) or a user/custom-domain site (`/`).
- The app runs entirely client-side and requires no backend server or API keys.
