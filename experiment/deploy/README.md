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

## Staging (on app.bayutaxia.com, switched by a cookie)

A test copy of the app on the **same address** as live, with no subdomain of
its own. Open **`https://app.bayutaxia.com/__staging`**: Caddy sets an
`axia_env=staging` cookie on that browser, and from then on its requests go
to the staging copy. An orange STAGING strip shows across the top, with
**Back to live** (`/__staging/off`). Everyone else keeps getting live.

It deploys from the **`staging`** branch. **Workflow:** push to `staging` →
live on staging in a few minutes → test → merge into `main` → production.

**Kept small on purpose.** Staging has only its own Django and web app
(`docker-compose.staging.yml`, project `axia-staging`). It borrows the rest
from live:

| | Staging uses |
|---|---|
| Database | live's Postgres server, its **own** database `valuation_staging` (its code may change the schema, so never live's) |
| Jobs | at most **5**: a new job removes the oldest, with its photos, documents and PDFs (`STAGING_MAX_JOBS`) |
| DLD sales | not imported |
| Redis | live's, database 1 |
| Background tasks | run inline; no worker container |
| Caddy, tunnel, Access | live's: same address, same Cloudflare Access application |
| Sign-in | its own cookie names and secret key, so the two copies never mix |
| Email | printed to its log; reports go to `REPORT_EMAIL_REDIRECT_TO` if set, never to a bank |

The live Caddyfile carries the switch, so `main` must hold it before staging
can be reached. If staging is stopped, the cookie gets an error page:
use `/__staging/off`.

**One-time setup** (on the live EC2, after this is on `main`):

1. **Database.**
   ```sh
   docker exec axia-db-1 createdb -U valuation valuation_staging
   ```
2. **Folder.**
   ```sh
   mkdir -p ~/axia-staging && cd ~/axia-staging
   # from ~/axia: docker-compose.staging.yml backend-start.sh web.Dockerfile autodeploy.sh
   cp ~/axia/repo/experiment/deploy/backend-staging.env.example backend.env && chmod 600 backend.env   # fill it in
   ```
   `backend.env` needs a new `DJANGO_SECRET_KEY`, live's Postgres password in
   `DATABASE_URL`, and live's `CF_ACCESS_AUD`.
3. **Auto-deploy.**
   ```sh
   sudo cp axia-staging-autodeploy.service axia-staging-autodeploy.timer /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now axia-staging-autodeploy.timer
   ```
   It deploys the first commit on `staging` within a minute, then each new
   one. Log: `journalctl -u axia-staging-autodeploy`.
4. **People.** Copy the users and banks from live (no jobs):
   ```sh
   docker exec axia-backend-1 python manage.py dumpdata accounts.User accounts.ValuerProfile banks --indent 0 > /tmp/people.json
   docker cp /tmp/people.json axia-staging-staging-backend-1:/tmp/ && rm /tmp/people.json
   docker exec axia-staging-staging-backend-1 python manage.py loaddata /tmp/people.json
   ```

`autodeploy.sh` reads `AXIA_DIR`, `AXIA_BRANCH`, `AXIA_COMPOSE_FILE`,
`AXIA_SERVICES`, `AXIA_RELOAD_CADDY` and `AXIA_HEALTH_COOKIE` (set by the
staging unit). Without them it deploys live exactly as before.
