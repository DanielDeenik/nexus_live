# Nexus Decision web on Cloudflare

Nexus Decision is the application. Its web app (`cloudflare/apps/web`) runs on the Cloudflare Worker
**nexuslive** as static assets and answers on `https://app.lensiq.company`; `lensiq.company` sends
every visitor there. Cloudflare Workers Builds builds and deploys it from this repository; GitHub
Actions (`.github/workflows/nexus-web.yml`) only runs the tests and the build as a check.
The technical names stay as they were (repository `nexus_live`, Worker `nexuslive`), so nothing that
points at them breaks; only what people see is called Nexus Decision.

| What | Where |
|---|---|
| Worker config | `cloudflare/apps/web/wrangler.jsonc` (name, assets folder, single page app routing, build command) |
| Public Supabase settings | `cloudflare/apps/web/.env.production` (URL and publishable key; secrets never go here) |
| Look and feel | `cloudflare/apps/web/src/lib/theme.ts` (colours, fonts, validated chart colours) |
| Name and mark | `cloudflare/apps/web/src/components/Brand.tsx`, page title in `cloudflare/apps/web/index.html` |
| Menu | `cloudflare/apps/web/src/lib/nav.ts`, checked by `supabase/tests/nav_web_test.ts` |

## Builds (Cloudflare dashboard)

The Worker lives in the Cloudflare account that holds the `lensiq.company` zone. (A first
**nexuslive** Worker sits in another Cloudflare account that cannot reach that zone; its Git
connection should be removed there so its failing builds stop showing on pull requests.)

Workers and Pages, open **nexuslive**, then Settings, Builds. As set on 30 Nov 2026:

1. Git repository: this repository.
2. Root directory: `cloudflare/apps/web`
3. Build command: empty. `wrangler.jsonc` runs `pnpm install --no-frozen-lockfile && pnpm run build` itself.
4. Deploy command: `npx wrangler deploy` (the default).
5. Preview command: the default Cloudflare offers; it gives a preview link per branch.
6. Production branch: the branch that holds the web app. Today that is `feat/supabase-foundation`; switch it to `main` once that branch is merged.
7. Build watch paths: everything (the default).
8. Build variable `SKIP_DEPENDENCY_INSTALL` = `1`. Without it Cloudflare runs `npm ci` first, which fails
   because the repository has no npm lockfile (pnpm-lock.yaml is not committed either).
9. A push to the production branch builds and deploys; the result also answers on
   `nexuslive.deenikdaniel-9d4.workers.dev`.

## Addresses

| Address | How |
|---|---|
| `app.lensiq.company` | Custom domain on the **nexuslive** Worker (Domains and Routes). Cloudflare holds the record and the certificate. |
| `lensiq.company` | Custom domain on the **nexuslive** Worker, plus a Redirect Rule in the zone that sends every path to `https://app.lensiq.company` with a 301. |

One address for the app keeps one sign-in session and one allowed origin for the Supabase functions
(the `WEB_ORIGIN` secret is a single origin).

The former **lensiq** Worker (the LensIQ website, repository `DanielDeenik/lensiq`) was removed on
30 Nov 2026; its code stays in that repository. GitHub Pages for this repository is off; the
`gh-pages` branch is no longer served.

## Supabase settings

Authentication, URL Configuration in the Supabase project:

- Site URL: `https://app.lensiq.company`. The OAuth server's authorization path `/oauth/consent` is
  relative to it, so Claude Code's consent page lives there.
- Redirect URLs: `https://app.lensiq.company/**`. Add `https://nexuslive.deenikdaniel-9d4.workers.dev/**`
  only to try a build on the workers.dev address with Google sign-in.
