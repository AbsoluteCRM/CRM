# Deploying to a cloud server

The app ships as one Docker image (`Dockerfile`). The database and auth stay on
Supabase (project `skygtamcakhoirlrqlnq`), so the server only runs the web app
and a Caddy reverse proxy that gets HTTPS certificates automatically.

```
Browser ──▶ Caddy (80/443) ──▶ app container (Node 22, :3000) ──▶ Supabase
                                          └──▶ Resend, MapTiler, weather API
```

GitHub Actions (`.github/workflows/deploy.yml`) builds the image on every push to
`main`, pushes it to `ghcr.io/absolutecrm/crm`, and, once enabled, SSHes into the
server to pull and restart it.

## Host

Any small Linux VM with Docker works (Hetzner, DigitalOcean, AWS Lightsail or
EC2, Azure). 1 vCPU and 2 GB RAM is enough. Open ports 22, 80 and 443.

## One-time server setup

1. Install Docker (`curl -fsSL https://get.docker.com | sh`), then
   `mkdir -p /opt/absolutecrm`.
2. Create a deploy user that can run Docker and add the CI public key to its
   `~/.ssh/authorized_keys`.
3. Create `/opt/absolutecrm/.env` (never commit it):

   ```
   SITE_ADDRESS=terraformaflow.com     # or :80 to serve plain HTTP by IP
   SERVER_URL=https://terraformaflow.com
   VITE_SUPABASE_URL=https://skygtamcakhoirlrqlnq.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=...
   SUPABASE_SERVICE_ROLE_KEY=...
   PORTAL_IP_HMAC_KEY=...             # 32+ random chars
   RESEND_API_KEY=...
   RESEND_FROM_EMAIL=requests@terraformaflow.com
   WEATHER_API_KEY=...
   MAPTILER_API_KEY=...
   TURNSTILE_SECRET_KEY=...           # required: no key refuses request forms
   REQUEST_ALERTS_SENDER=1            # this server only; see below
   ```

   `REQUEST_ALERTS_SENDER=1` makes the server email staff about new online
   requests ([ADR 0022](database/decisions/0022-request-alerts.md)). Add it only
   after "Confirm email" is on in Supabase Auth, and only on the production
   server. Accounts made while it was off count as confirmed without proof, so
   check those addresses first.

4. Point the domain's DNS A record at the server's IP.
5. In Supabase, add the site URL and redirect URLs (Authentication > URL
   Configuration) for the production domain.

## Cloudflare in front of Caddy

The public portal rate-limits by client IP, which the app reads from the
`X-Real-IP` header. `deploy/Caddyfile` sets that header from Caddy's
`{client_ip}`, and trusts `CF-Connecting-IP` only when the TCP peer is inside
Cloudflare's published ranges (`trusted_proxies`). Anyone else connecting
directly cannot spoof the header. Without Cloudflare in front, `{client_ip}` is
simply the socket peer.

- **Proxy the domain** (orange cloud) and set SSL/TLS mode to **Full (strict)**.
- **Keep the ranges current.** The list in `deploy/Caddyfile` is copied from
  https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6.
  Compare it with those pages now and then, and redeploy if it changed.
- **Use an A record only, or enable Docker IPv6.** If the domain has an AAAA
  record while Docker does not listen on IPv6, `docker-proxy` rewrites the
  source address of IPv6 connections. Caddy then sees Docker's address, not
  Cloudflare's, ignores `CF-Connecting-IP`, and every visitor shares one
  rate-limit bucket.
- **First certificate issuance through the proxy.** Either use HTTP-01 with
  "Always Use HTTPS" turned off for `/.well-known/acme-challenge/` (a
  Configuration Rule), or use DNS-01 issuance (the stock `caddy:2` image has no Cloudflare DNS module, so that needs a custom Caddy build). Alternatively, issue the
  certificate before turning the proxy on.

## GitHub setup

- Repo **variables** (Settings > Secrets and variables > Actions > Variables):
  `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_TURNSTILE_SITE_KEY`,
  and any of the optional `VITE_*` values from `.env.example`. These are baked
  into the browser bundle, so they are public values only.
- Turnstile needs both keys in production: `VITE_TURNSTILE_SITE_KEY` here, and
  `TURNSTILE_SECRET_KEY` in the server's `.env`. Without the secret, the server
  refuses every public request form ("Portal is not configured"); without the
  site key, the form shows no check and every submission fails it.
- Repo **secrets**: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` (private key).
- Create an environment named `production` (optional approval gate).
- Set variable `DEPLOY_ENABLED=true` to switch the deploy job on. Until then the
  workflow only builds and publishes the image.

## Manual deploy or test run

```bash
docker build -t crm \
  --build-arg VITE_SUPABASE_URL=... --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=... .
docker run --rm -p 3000:3000 --env-file .env crm
```

Leave `REQUEST_ALERTS_SENDER` out of that env file, or the test run emails real
people.

This is also the quickest way to stand up the app for the blocked end-to-end
test cases.

## Rollback

On the server: `APP_IMAGE=ghcr.io/absolutecrm/crm:<old-sha> docker compose up -d`.

## Not covered

No Kubernetes, autoscaling or staging. Database migrations are still applied to
Supabase by hand (see `CLAUDE.md`), not by this pipeline.
