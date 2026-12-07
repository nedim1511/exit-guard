# Exit Guards Landing Page (`exitguards.com`)

Standalone, zero-dependency static landing page for [exitguards.com](https://exitguards.com), matched directly to the Exit Guards mobile app design system (`mobile/theme/tokens.ts`, `mobile/app/index.tsx`, `mobile/app/holding/[mint].tsx`, `mobile/app/receipt/[signature].tsx`, and `mobile/components/onboarding-flow.tsx`).

## Files

- `index.html` — Editorial landing page structure with dual tilted phone mockups, live exit quote studio, concentric pool reserve radar, 3-step Seeker flow, and release sheet modal
- `styles.css` — Dark obsidian (`#090D10`), matte card (`#13181E`), luminous emerald (`#5EE08D`), amber (`#F5B841`), and coral (`#F46A78`) visual tokens with `Plus Jakarta Sans` + `Instrument Serif` italic typography
- `app.js` — Interactive holding switcher (`FLOAT`, `ORBT`, `JUPX`), `USDC`/`SOL`/`SKR` output selector, live quote TTL countdown, pool watch toggle, radar accordion, 3-step phone switcher, and Seeker release modal
- `favicon.ico`, `favicon.svg`, `favicon-32x32.png`, `favicon.png`, `apple-touch-icon.png` — Multi-format favicons generated directly from the mobile app icon (`mobile/assets/images/icon.png`)
- `assets/` — Real mobile app brand logo, token icons (`USDC`, `SOL`, `SKR`, `JUP`), and onboarding slippage/pool reserve charts

## Preview Locally

```bash
python3 -m http.server 4173 --directory landing
```

Then open `http://localhost:4173`.

## Serving Alongside the Backend in Nginx

To serve this folder at `https://exitguards.com/` while keeping API routes proxied to Express (`127.0.0.1:3101`), point `root` to `landing/` and proxy `/api/` and `/health`:

```nginx
root /path/to/exitguard/landing;
index index.html;

location / {
    try_files $uri $uri/ /index.html;
}

location ~ ^/(api|health) {
    proxy_pass http://127.0.0.1:3101;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```
