# Private access to the internal dashboards (VPN, no public exposure)

Pendi's production stack has three **operator-only** surfaces that must never sit
on the public internet:

| Surface                                     | What                                    | Default in `docker-compose.prod.yml`        |
| ------------------------------------------- | --------------------------------------- | ------------------------------------------- |
| **Admin console** (`admin-api` + admin-web) | God-mode: read/write every user's data  | `admin-api` runs in-network, **not routed** |
| **RabbitMQ management UI** (`:15672`)       | Inspect exchanges/queues, the event bus | **Not published**                           |
| **SurrealDB** (`:8000`) + **Surrealist**    | Raw DB browser/editor                   | DB in-network, Surrealist not deployed      |

The safe way to reach these from your laptop/phone is a **VPN or overlay network
you control**, so the dashboards are reachable from _your devices only_ and
invisible to everyone else. Nothing here costs money, and the primary options are
fully free/libre (FOSS) — no accounts, no SaaS, no vendor lock-in.

> This complements `docs/DEPLOY.md` (public app + API routing). Read that first
> for the domains/Traefik setup; this doc is only about the private surfaces.

---

## The pattern (works for any VPN)

1. **Publish each internal dashboard to `127.0.0.1` on the host, never `0.0.0.0`.**
   Bound to loopback, a port is invisible to the public internet and to the LAN —
   only processes _on the host_ (including your VPN's proxy) can reach it.
2. **Run the VPN on the same host.**
3. **Expose loopback → your devices through the VPN**, either by proxying
   (`tailscale serve`) or by binding the published port to the VPN interface.

The event-bus **AMQP** port (`5672`) and the **DB RPC** port (`8000`) stay purely
in-network (compose DNS: `rabbitmq`, `surrealdb`) — the APIs reach them over the
compose network, so they need no host binding at all. Only the **human-facing**
ports (`15672`, admin, Surrealist) get the loopback + VPN treatment.

---

## Pick a VPN — all free, FOSS-first

| Option                                                                     | License / cost                                                                          | Best when                                                                                                           |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **WireGuard + [wg-easy](https://github.com/wg-easy/wg-easy)**              | WireGuard GPLv2, wg-easy AGPL/self-hosted — **fully free + libre**                      | You want the simplest, no-account, self-hosted option. **Recommended.**                                             |
| **[Headscale](https://github.com/juanfont/headscale) + Tailscale clients** | Headscale BSD-3, clients BSD-3 — **fully free + libre**, self-hosted control plane      | You want MagicDNS, ACLs, easy NAT traversal, `serve` — a Tailscale experience without the SaaS.                     |
| **[NetBird](https://github.com/netbirdio/netbird) (self-hosted)**          | BSD-3 — **free + libre**, self-hosted                                                   | You want a WireGuard mesh with a nice UI + optional SSO.                                                            |
| Tailscale (SaaS)                                                           | Clients open (BSD-3), **control plane proprietary**; free "Personal" plan (100 devices) | You want the absolute fastest start and don't mind a proprietary coordinator. Use **Headscale** for the libre path. |
| ZeroTier                                                                   | Client **BSL 1.1** (source-available, not classic FOSS); free up to 25 nodes            | You already run ZeroTier. Self-host the controller (`ztncui`) to avoid their SaaS.                                  |

The two recipes below cover the two shapes: **WireGuard/wg-easy** (bind to the VPN
interface) and **Tailscale/Headscale** (`tailscale serve`). NetBird/ZeroTier follow
the WireGuard shape (they're WireGuard meshes under the hood).

---

## Recipe A — WireGuard via wg-easy (fully libre, recommended)

wg-easy is a single container: a WireGuard server plus a web UI to add your
devices (QR codes for phones, config files for laptops). Everything self-hosted.

### 1. Run wg-easy on the Dokploy host

Add it as its own tiny Dokploy **Compose** app (keep it separate from Pendi so
its lifecycle is independent):

```yaml
# wg-easy/docker-compose.yml
services:
  wg-easy:
    image: ghcr.io/wg-easy/wg-easy:14
    environment:
      # The host's PUBLIC ip or hostname (where wg clients dial in).
      WG_HOST: your.server.public.ip
      # Hash of the wg-easy web UI password (see the wg-easy README to generate).
      PASSWORD_HASH: $$2a$$12$$replace_with_your_bcrypt_hash
      # VPN subnet handed to your devices. The server itself is 10.8.0.1.
      WG_DEFAULT_ADDRESS: 10.8.0.x
    volumes:
      - ./wg:/etc/wireguard
    ports:
      - "51820:51820/udp" # WireGuard tunnel (the ONLY public port)
      - "127.0.0.1:51821:51821" # wg-easy admin UI — loopback only (tunnel to it)
    cap_add: [NET_ADMIN, SYS_MODULE]
    sysctls:
      - net.ipv4.ip_forward=1
      - net.ipv4.conf.all.src_valid_mark=1
    restart: unless-stopped
```

Only **UDP 51820** faces the internet (the encrypted tunnel). Open the wg-easy UI
by SSH-tunnelling to `127.0.0.1:51821` once, add each device, install the
WireGuard app on your laptop/phone, import the config. Your devices now get a
`10.8.0.x` address and can reach `10.8.0.1` (the host).

### 2. Publish the dashboards on the VPN interface

In `docker-compose.prod.yml`, bind each operator port to the wg-easy server
address `10.8.0.1` (reachable only through the tunnel):

```yaml
rabbitmq:
  ports:
    - "10.8.0.1:15672:15672" # management UI, VPN-only

admin-api:
  ports:
    - "10.8.0.1:3001:3001" # admin API, VPN-only

# Optional: run the Surrealist DB browser, VPN-only. It's a static web app that
# connects to SurrealDB FROM YOUR BROWSER, so also expose the DB on the VPN.
surrealist:
  image: surrealdb/surrealist:latest
  ports:
    - "10.8.0.1:8190:8080"
  depends_on: [surrealdb]
  restart: unless-stopped
surrealdb:
  ports:
    - "10.8.0.1:8000:8000" # DB RPC, VPN-only (browser → DB)
```

> `10.8.0.1` must exist before these containers start — wg-easy has to be up
> first. If Docker complains it can't bind, start wg-easy, then (re)deploy Pendi.

### 3. Reach them

With the tunnel connected, from any of your devices:

- RabbitMQ management → `http://10.8.0.1:15672` (log in with `RABBITMQ_USER` /
  `RABBITMQ_PASS` from your prod env — **not** `guest`, which is removed).
- Admin console → deploy the admin **web** static app and point it at
  `http://10.8.0.1:3001/admin/api` via its build args (see `docs/DEPLOY.md`), or
  just hit the API directly for scripts.
- Surrealist → `http://10.8.0.1:8190`, then connect it to `ws://10.8.0.1:8000`
  with your `SURREALDB_USER` / `SURREALDB_PASS`.

---

## Recipe B — Tailscale or Headscale (`tailscale serve`)

The Tailscale client is open source; for a **fully libre** setup run your own
control server with **Headscale** and point the client at it
(`tailscale up --login-server https://your-headscale`). Either way the client-side
steps are the same.

### 1. Install the client on the host

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up            # add --login-server=... for Headscale
```

The host joins your tailnet with a stable `100.x.y.z` address and a MagicDNS name
like `pendi-host.your-tailnet.ts.net`.

### 2. Publish the dashboards to loopback

In `docker-compose.prod.yml`, bind the operator ports to `127.0.0.1` (so only the
host — and thus `tailscale serve` — can reach them):

```yaml
rabbitmq:
  ports: ["127.0.0.1:15672:15672"]
admin-api:
  ports: ["127.0.0.1:3001:3001"]
surrealdb:
  ports: ["127.0.0.1:8000:8000"] # if you want Surrealist / raw DB access
```

### 3. Serve them onto the tailnet (private HTTPS, no public DNS)

```bash
# Each internal service on its own https port on the tailnet, TLS auto-provisioned.
sudo tailscale serve --bg --https=8443 http://127.0.0.1:15672   # RabbitMQ
sudo tailscale serve --bg --https=8444 http://127.0.0.1:3001    # admin API
sudo tailscale serve status
```

Now from any device on your tailnet:
`https://pendi-host.your-tailnet.ts.net:8443` → the RabbitMQ UI, encrypted, and
reachable by **no one outside your tailnet**. (Never use `tailscale funnel` for
these — that's the _public_ variant.)

For the admin **web** SPA and Surrealist, either `tailscale serve` them the same
way, or run the Surrealist desktop app on your device and point it at the
tailnet-served SurrealDB.

---

## Alternative: keep it in Dokploy's Traefik, gated to the VPN CIDR

If you'd rather route the dashboards through Dokploy/Traefik with real domains,
give each an **IP-allowlist middleware** restricted to your VPN's address range
instead of publishing ports — same idea as the admin `ipallowlist` labels already
in `docker-compose.prod.yml`:

- WireGuard/wg-easy → allow your `10.8.0.0/24`.
- Tailscale/Headscale → allow the tailnet CGNAT range `100.64.0.0/10`.

Traefik v3 uses `ipallowlist`; v2 uses `ipwhitelist`. This keeps a public DNS name

- Let's Encrypt cert but rejects every request that doesn't arrive over the VPN.
  The port-binding recipes above are stricter (no public listener at all), so prefer
  them for the most sensitive surfaces.

---

## Checklist

- [ ] Operator ports bound to `127.0.0.1` or the VPN interface — never `0.0.0.0`.
- [ ] Only the VPN's own port (WireGuard UDP `51820`, or Tailscale's) faces the internet.
- [ ] RabbitMQ `guest` is gone (a real `RABBITMQ_USER`/`RABBITMQ_PASS` is set) — verify with `rabbitmqctl list_users`.
- [ ] Admin console still behind `ADMIN_EMAILS` **and** the VPN (defence in depth).
- [ ] `RABBITMQ_PASS` / `SURREALDB_PASS` set to strong values **before** the first deploy (seeded once, on a fresh volume).
