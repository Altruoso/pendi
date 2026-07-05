# Local dev over HTTPS (Cloudflare tunnel)

Some dev workflows need your **local stack reachable over public HTTPS**, not just
`localhost`:

- **Mobile dev** — `tauri android|ios dev`: the phone/emulator has to reach your API,
  web, and media from off-device.
- **Inbound webhooks** — anything a third party calls server-to-server: Dodo billing
  webhooks (see [DODO_SETUP.md](DODO_SETUP.md)), and OAuth/callback testing for Twitch,
  Discord, GitHub, etc.

A Cloudflare tunnel (or ngrok) gives you that URL. This is the shared setup; each
integration doc just tells you which **path** to hang off it.

## Tunnel the nginx front door, not a single service

The dev stack runs a reverse proxy (`docker/dev/nginx.conf`) that fronts **web, `/api`,
and media** on one origin — the dev nginx port (`PENDI_NGINX_PORT`, default **8090**).
Always point the tunnel at **8090**, never a raw service port, so:

- the phone loads the SPA, the tree studio (needs cross-origin-isolated wasm), and S3
  media from a single host, exactly like prod; and
- webhook paths still resolve — nginx proxies `/api/*` (including `/api/auth/*`, raw
  request body intact for HMAC) straight to the API.

One tunnel at `:8090` therefore serves **both** mobile dev and every webhook.

## Option A — quick tunnel (one-off)

Zero setup, but the host is **random per run**. Fine for a single throwaway test.

```bash
cloudflared tunnel --url http://localhost:8090      # or: ngrok http 8090
```

It prints `https://<random>.trycloudflare.com`. (This is exactly what
`tauri android|ios dev` starts automatically when no named tunnel is configured.)

## Option B — stable named tunnel (recommended)

A named tunnel bound to a subdomain you control gives a **fixed URL** — set it in a
webhook provider **once**, and reuse it for mobile dev.

Name it after **yourself**, not the task: the tunnel points at _your_ machine, so on a
team each dev needs their own subdomain.

```bash
cloudflared tunnel login                            # pick the pendi.io zone
cloudflared tunnel create <you>                     # e.g. "ada-dev"
cloudflared tunnel route dns <you> <you>.pendi.io
```

Write `~/.cloudflared/config.yml`. The `tunnel:` name MUST match the tunnel that owns
the credentials file — **a stale name here is the #1 gotcha**. Verify the name ↔ UUID
map with `cloudflared tunnel list`:

```yaml
tunnel: <you>
credentials-file: /Users/<you>/.cloudflared/<TUNNEL-UUID>.json
ingress:
  - hostname: <you>.pendi.io
    service: http://localhost:8090 # dev nginx → web + /api + media
  - service: http_status:404
```

Validate and run:

```bash
cloudflared tunnel ingress validate    # checks the config, opens nothing
cloudflared tunnel run <you>
```

**No domain on Cloudflare?** Reserve one free ngrok static domain, then
`ngrok http 8090 --domain=<you>.ngrok-free.app` — same result.

## Reuse it for `tauri android|ios dev`

By default the native dev script (`apps/pendi/native/scripts/tauri.sh`) spins up a
throwaway quick tunnel each run. Point it at your stable tunnel instead by adding to the
monorepo-root `.env`:

```bash
CF_TUNNEL_NAME=<you>
CF_TUNNEL_HOSTNAME=<you>.pendi.io
```

Then `tauri android|ios dev` rides `<you>.pendi.io`, **reusing** the tunnel if it's
already running (e.g. you have it up for webhooks) and never tearing down one it didn't
start. It bakes the tunnel origin into `PUBLIC_API_URL` / `PUBLIC_URL` / `S3_PUBLIC_URL`
and recreates the `api` + `web` containers for the run.

## Pointing a webhook at it

The tunnel URL is just your origin; append the provider's callback path:

| Provider     | Path                                                                   |
| ------------ | ---------------------------------------------------------------------- |
| Dodo billing | `/api/auth/dodopayments/webhooks` — see [DODO_SETUP.md](DODO_SETUP.md) |
| (others)     | whatever path that integration documents                               |

e.g. `https://<you>.pendi.io/api/auth/dodopayments/webhooks`.
