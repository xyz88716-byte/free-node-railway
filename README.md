# free-node-railway

VLESS over WebSocket node, intended for two Railway services from one repo.

## Endpoints

- `GET /` → `ok`
- `GET /sub` → base64 subscription with two nodes
  (美国加利福尼亚机房 / 新加坡机房 / 日本东京机房)
- `WS /ws` → VLESS over WebSocket (TCP)

## Environment variables (set the same on both services)

| Name | Value |
| --- | --- |
| `PORT` | `8080` |
| `UUID` | a random UUID you generate; keep it out of the public repo |
| `DOMAIN_US` | public domain of the US West (California) service, no scheme |
| `DOMAIN_SG` | public domain of the Southeast Asia (Singapore) service, no scheme |
| `DOMAIN_JP` | public domain of the Tokyo service, no scheme |

## Railway deployment notes

1. Create two services from this GitHub repo in one project.
2. Service A region: US West (California). Service B region: Southeast Asia (Singapore).
3. Generate a public domain for each service, target port `8080`.
4. Set the env vars above on both services (same UUID, both domains),
   then redeploy so `/sub` returns both nodes from either service.
5. Verify: `GET /` returns `ok`; base64-decode `GET /sub` and check both
   `vless://` links, remarks and `path=/ws`.

## Cost guardrail

Trial / free credit only. Do not add a payment method and do not select a
paid plan. If Railway requires a card or would auto-convert to a paid plan,
stop instead of continuing.
