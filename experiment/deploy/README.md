# EC2 deployment (app.bayutaxia.com)

One Ubuntu EC2 (34.244.186.19, eu-west-1) runs the whole stack with Docker
Compose from `~/axia`:

| Service | What |
|---|---|
| caddy | Listens on `127.0.0.1:80` only. `/api/*` goes to Django, everything else (including the app's own `/admin` page) to Next.js. Holds requests for up to 30 s while a service restarts. |
| web | Next.js production build (`web.Dockerfile`). |
| backend | Django + gunicorn. `backend-start.sh` migrates, collects static, seeds presets, imports the DLD sales once and creates the first admin. |
| celery | Background tasks (issuing, email). |
| db, redis | Postgres 16 and Redis, on Docker volumes. |

**Traffic:** Cloudflare Access (company SSO) → Cloudflare Tunnel
(`cloudflared` service on the host, ingress `http://localhost:80`) → Caddy.
No inbound ports are open besides SSH; HTTPS ends at Cloudflare.

**Sign-in:** Django checks Cloudflare's signed `Cf-Access-Jwt-Assertion`
token and signs in the user with that email (`CF_ACCESS_TEAM_DOMAIN`,
`CF_ACCESS_AUD`). People must exist in the backend with roles; anyone new
waits for an admin to approve them. Django's built-in admin isn't exposed.

**Layout on the server:** these files sit in `~/axia`, the code in
`~/axia/app/{backend,web}`, secrets in `~/axia/backend.env` and `~/axia/.env`
(see `backend.env.example`). The previous code is kept in `~/axia/app.prev`.

**Auto-deploy:** every commit to `main` goes live within about a minute
plus build time. The `axia-autodeploy.timer` systemd timer runs
`~/axia/autodeploy.sh` each minute. It fetches `main` with a read-only
GitHub deploy key (`~/.ssh/axia_deploy`, ssh host `github-axia`), and when
the commit is new it rebuilds backend, celery and web, then reloads Caddy.
If the build fails or the site isn't healthy within 5 minutes, it puts the
previous code back. Log: `journalctl -u axia-autodeploy`.

The script and both units live here; after changing the units, copy them
to `/etc/systemd/system/` and run `sudo systemctl daemon-reload`.

**Manual deploy** (a branch, or without GitHub): `./deploy.sh <path to
axia.pem>`, or `./deploy.sh <key> web` to rebuild only the web app. The next
commit to `main` replaces it.

Not UAE-hosted (CLAUDE.md §7): demo/staging data only.

## Staging (staging.bayutaxia.com)

A second, separate copy of the stack for testing before anything reaches
`main`. It runs the same images and scripts as production, with its **own
database, media, secrets and Cloudflare Access application**; nothing is
shared with production. It deploys from the **`staging`** branch.

**Workflow:** push to `staging` → live on staging in a minute or two → test →
merge `staging` into `main` → production. The web app shows an orange
"STAGING" strip on any `staging.` address. Report emails go to
`REPORT_EMAIL_REDIRECT_TO`, never to a bank. Use test data only: don't copy
the production database into staging.

**Where it runs.** Recommended: its own small EC2 (t3.small is enough), so a
staging build or a bad migration can never slow down or touch production. It
can also share the production EC2 (cheaper): it then listens on port 8080 and
uses its own Docker project name, so containers, volumes and the database are
still separate, but it shares CPU and memory.

**One-time setup** (an AWS admin and a Cloudflare Zero Trust admin):

1. **Server.** On the new EC2, install Docker and `cloudflared` as for
   production, and add the read-only GitHub deploy key as ssh host
   `github-axia` (the production key can be reused; it is read-only).
2. **Folder.**
   ```sh
   mkdir -p ~/axia-staging && cd ~/axia-staging
   # copy in from this folder: docker-compose.yml Caddyfile backend-start.sh web.Dockerfile autodeploy.sh
   cp backend-staging.env.example backend.env && chmod 600 backend.env   # fill it in
   printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env && chmod 600 .env
   # Only when sharing the production EC2:
   printf 'COMPOSE_PROJECT_NAME=axia-staging\nHTTP_PORT=8080\n' >> .env
   docker compose up -d db redis caddy
   ```
   `backend.env` needs a new `DJANGO_SECRET_KEY`, the staging Access AUD,
   a test inbox in `REPORT_EMAIL_REDIRECT_TO`, and a first admin.
3. **Cloudflare.**
   - Tunnel: add the public hostname `staging.bayutaxia.com` → `http://localhost:80`
     (or `:8080` when sharing the production EC2).
   - Access: a new self-hosted application for `staging.bayutaxia.com`, with a
     policy for the people who test (it can be narrower than production's).
     Put its **AUD tag** in `CF_ACCESS_AUD`.
4. **Auto-deploy.**
   ```sh
   sudo cp axia-staging-autodeploy.service axia-staging-autodeploy.timer /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now axia-staging-autodeploy.timer
   ```
   It deploys the first commit on `staging` within a minute. Log:
   `journalctl -u axia-staging-autodeploy`.
5. **Branch.** Create `staging` on GitHub from `main`. Protect it like `main`
   if you want reviews before deploying to staging.

`autodeploy.sh` reads `AXIA_DIR`, `AXIA_BRANCH` and `AXIA_SITE` (set by the
staging unit) and `HTTP_PORT` from the folder's `.env`. Without them it
behaves exactly as before, so production is unaffected.
