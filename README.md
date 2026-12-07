[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/myaiel86/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/myaiel86/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

# token-radar

The best token launch radar — entry for the [Token Radar bounty on make.fun](https://make.fun/bounty/token-radar-01).

- `main.ts` — the program (Node 22, stdlib only): reads the sealed DefiLlama snapshot, scores every rankable pre-token protocol, writes the ranked board, the dashboard data, the screenshots and the dossier.
- Model `radar-2`: a peer-calibrated power law — log10(market-cap/TVL) fitted by least squares from the snapshot's own live-token protocols — times a growth multiplier (7-day TVL change, clamped) and a maturity multiplier (time running with no token). No protocol name is special-cased.
- `dashboard/` — an offline page: sortable/filterable board, per-protocol detail view with model breakdown and farm plan, and the peer-calibration table.

Run it: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json`
