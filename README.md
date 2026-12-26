# 3dxenon.com

The 3DXENON website. The homepage is a real-time 3D model of central Tallinn that visitors can light, look under and build in. Every page exists in English and Estonian.

## Run it

Needs Node 22.12 or newer.

```bash
npm install
npm run dev       # local site; also shows project media that is not confirmed yet, clearly marked
npm run build     # static files in dist/
npm run preview   # serves dist/ on http://localhost:4321
npm test          # sun and geometry checks
npm run check     # browser checks against the preview; needs Playwright
```

See [CLAUDE.md](CLAUDE.md) for how the code is organised.

## Before publishing

- Set `ZOHO_SMTP_HOST`, `ZOHO_SMTP_USER` and `ZOHO_SMTP_PASS` in Vercel, or the enquiry form reports an error to visitors.
- Have a native speaker check the Estonian in `src/content/`.
- Confirm project media: copy a file from `res/` to `public/work/` and set its `confirmed` flag in `src/content/work.js`.

The model uses OpenStreetMap and Overture Maps data under ODbL. Sources and licences are listed on the site at `/data/`.
