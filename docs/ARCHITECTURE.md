# Cadence — Architecture & Deployment Model

Cadence is a **client application** that can run in several connectivity modes. The
client is backend-agnostic: the same app supports collaboration via a remote API or
fully standalone operation.

## Connectivity Modes

### Connected modes (collaboration features available)

- **Default hosted API** — the company-hosted backend. The standard, zero-config
  option for most users.
- **Self-hosted API** — a user and their friend group can run their own instance of
  the backend. The client must let users point at an arbitrary self-hosted endpoint
  and interoperate with it exactly as it would with the default API.

### Standalone modes (single user, no collaboration features)

- **BYOK (bring your own key)** — the user supplies their own model-provider API key.
  The client talks to the AI provider directly; planning works solo without any
  Cadence backend.
- **On-device** — inference runs locally with no network dependency, distributed as
  platform-native background/bundled assets: background assets on iOS/macOS, and the
  equivalent packaging on Android and Windows.

## Design Implications

- The AI/planning layer must be abstracted behind a single interface so the backend
  (hosted, self-hosted, direct-BYOK, or on-device) is a swappable provider.
- Collaboration features are gated to the connected modes and must degrade
  gracefully when the user is standalone.
