# Market registry format (frozen Day 1, 2026-12-02)

The registry holds the market metadata that does **not** live on-chain.
Chain state is the source of truth for everything financial (reserves,
prices, positions, resolution status). The registry is written by the
keeper and read by the app (static import or a tiny API route).

- File: `repo/registry/markets.json`
- Format version: `1`
- One JSON object: `{ "version": 1, "updatedAt": <unix seconds>, "markets": [ <entry>, ... ] }`

## Entry fields

| Field | Type | Notes |
|---|---|---|
| `marketPda` | string (base58) | Primary key. The pm-AMM market account address. |
| `marketId` | string | Numeric pm-AMM market id, as a string (matches the reference app's `/market/<marketId>` URL). |
| `question` | string | Full question text. The on-chain name is capped at 64 bytes; this is the untruncated text shown in the UI. |
| `category` | `"price"` \| `"event"` \| `"user"` | `price` = keeper factory market resolved by the Pyth rule; `event` = keeper-created event market; `user` = created from the app UI by a visitor. |
| `resolutionRule` | string | The published rule, shown verbatim on the market page before the market opens. |
| `resolutionSource` | string | Human-readable data source for the rule, e.g. `"Pyth Hermes BTC/USD at endTs"`. |
| `pythFeedId` | string \| null | Pyth price feed id for `price` markets; `null` otherwise. |
| `strike` | object \| null | For `price` markets: `{ "asset": "SOL", "thresholdUsd": 142.0, "direction": "above" }` (YES wins if the source price at `endTs` is above the threshold). `null` otherwise. |
| `endTs` | number | Market expiry, unix seconds (mirrors on-chain `endTs`; chain wins on any disagreement). |
| `createdBy` | string | `"keeper"` or the creator wallet's base58 pubkey. |
| `resolution` | object \| null | `null` while unresolved. After the keeper resolves: `{ "winningSide": "yes" \| "no", "evidencePrice": number \| null, "evidenceTs": number, "resolveTx": string, "resolvedAt": number }` — the price evidence and transaction that make every resolution auditable from the market page. |

## Rules

- The keeper is the only writer. The app never writes the registry.
- Entries are append-only; a resolution fills in `resolution` in place and
  bumps the top-level `updatedAt`.
- Builder-wallet (keeper) markets are labelled by `createdBy: "keeper"`;
  traction reporting excludes builder activity and says so.
- Minimum market duration is **600 s** (the deployed program rejects
  300 s with Anchor error 6012, proven 2026-11-30). No registry entry may
  describe a market shorter than that.

## Example entry (illustrative shape only)

```json
{
  "marketPda": "<base58 market account>",
  "marketId": "279197314888637",
  "question": "SOL above $142 at 18:00 UTC?",
  "category": "price",
  "resolutionRule": "YES if the Pyth SOL/USD price at endTs is above the strike.",
  "resolutionSource": "Pyth Hermes SOL/USD at endTs",
  "pythFeedId": "<pyth sol/usd feed id>",
  "strike": { "asset": "SOL", "thresholdUsd": 142.0, "direction": "above" },
  "endTs": 1796058824,
  "createdBy": "keeper",
  "resolution": null
}
```
