# Inside the Chain: hand-over notes

A live, first-person 3D world inside the real Ethereum blockchain. The mempool is an ocean of light, one light per pending transaction; every twelve seconds a real block pulls its transactions out of the ocean, grows a crystal, is sealed with a flash and docks onto a chain you can fly back along to genesis.

Not published yet. The intended home is `https://pratyushshivam.github.io/inside-the-chain/` (a static page deployed by GitHub Actions on every push to `main`, the same way as Eden). Nothing goes to GitHub until Pratyush says so.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5270.

- `npm test` runs the unit tests (compression, slab layout, parsing, summaries).
- `npm run build` typechecks and builds the static page into `dist`.
- Address-bar switches: `?debug` (skips the intro, turns off the quality ladder, exposes `window.itc`), `?enter` (skip the intro only), `?clean` (no interface, for filming).
- Under `?debug`: `itc.pose(x,y,z, lx,ly,lz)` puts the camera somewhere exactly; `itc.setMode("ocean" | "chain" | "pov")`; `itc.warpTo(block)`; `itc.searchFor(text)`; `itc.setPhoto(true)`; `itc.openAbout()`; `itc.hide()`.
- Captures: `node scripts/shoot.mjs <outDir> <steps.json> [w] [h] [query]` starts Vite in-process and drives headed Chrome through Playwright (from `C:\Users\HP\trustedtrucks-pricing\node_modules\playwright-core`). Steps are `{"wait":s}`, `{"eval":"js"}`, `{"shot":"name"}`, `{"click":[x,y]}`, `{"key":"P"}`. `RECORD=<dir>` records a video, `MOBILE=1` emulates a phone, `INTEL=1` forces the Intel GPU (`--force_low_power_gpu`). The desktop app's preview pane throttles to about 15 fps, so measure frame rates only this way.

## Data: all real, nothing simulated

- **Pending transactions**: `eth_subscribe newPendingTransactions` with full objects from two public WebSockets at once, PublicNode and 0xRPC, de-duplicated (each sees a different slice of the mempool). If both fail, dRPC's hash-only feed takes over and a sample of hashes is read with `eth_getTransactionByHash`. A refused subscription closes the socket and retries with back-off; a socket silent for 30 s is reopened.
- **Blocks**: `newHeads` on the same sockets; each new head is read in full with `eth_getBlockByNumber(n, true)`. With no socket at all the page polls `eth_blockNumber` every 4 s.
- **History**: HTTP JSON-RPC in batches of 10, rotating across PublicNode (recent only, pruned below block 15.5M), dRPC, 1RPC and 0xRPC; a provider that fails or returns 429 cools down with back-off. Blocks are cached in memory.
- **Address histories**: plain JSON-RPC cannot list an address's transactions, so the page reads Blockscout's open API (`eth.blockscout.com/api/v2/addresses/<a>/transactions`) and uses only hashes, blocks and counterparties. Its price fields are never read.
- **Summaries per 1,000 blocks**: `node scripts/summaries.mjs` reads two real headers per segment (blocks k·1000+250 and k·1000+750) from archive RPCs and packs time, gas used, gas limit, transaction count, base fee, size and blob gas into `public/data/summaries.bin` (32 bytes a segment). It is resumable (`data-cache/summaries.jsonl`, not committed) and `--pack` rewrites the binary. It took about 80 minutes (53,018 headers, two per segment, 26,509 segments to block 26,509,000) on public endpoints, with dRPC limited to batches of 3 and 1RPC hitting a usage cap partway; it also rate-limits 0xRPC for this machine while it runs, which thins the ocean during that time.
- No prices, tokens or trading anywhere. A transaction card shows the ether moved as a protocol value, never a currency value.

## How it works

**Layout** (`src/config.ts`). Blocks sit 3 units apart along −z at height 30. The forge (where blocks crystallise) is above the ocean's centre; the newest docked block is one slot behind it. Far distances are compressed: identity up to 3,000 blocks, then logarithmic (`compress`/`decompress`), so 26.5M blocks fit in about 40,000 blocks of drawn length.

**The ocean** (`src/render/ocean.ts`). Up to 20,000 GPU points with all motion in the vertex shader (a slow galactic turn, waves, a drop-in on arrival) and a CPU copy of the same formula for picking. Distance from the centre is **fee rank** among everything waiting: each block re-ranks every light by effective tip at the new base fee and they drift to their new rings over 3.5 s. Lights whose max fee is below the base fee sit dim in the outer belt. Colour is kind: transfer, contract call, creation, blob carrier, set-code (EIP-7702). Replacements (same sender and nonce) remove the old light; when full the oldest is let go. A transaction included in a block, or any other at a nonce the block used, leaves.

**The forge** (`src/render/forge.ts`). Instanced cubes whose whole path is computed in the shader: from the light's position in the ocean (or from the dark, for transactions never seen pending) along a rising Bézier into a face-centred-cubic bipyramid lattice, filled core-first in the block's own order. Then the seal (flash, bell, a thin ripple across the ocean floor, the builder's name rising in light from the block's extra data), then the lattice folds into the slab layout and the chain slides back one slot.

**The chain** (`src/render/chain.ts`). Everything is placed relative to the focus block with integer uniforms, so precision holds at genesis. Near (±36 blocks): one cube per transaction from the real block. Mid (±3,000): one glass slab per block, sized from the summaries, plus a beam to its parent (the parent-hash link); a pulse runs back down the links each time a block docks. Far: one camera-facing ribbon, one vertex pair per 1,000-block segment, width from transaction count, colour by era (amber before the Merge, blue after, violet with blobs). Slabs and ribbon use max blending so a line of blocks seen end-on stays a line rather than adding up to a white beam. Fork gates (Homestead to Fusaka) are rings with labels.

**Epoch clock** (`src/render/epoch.ts`). 32 arcs around the forge, one per slot of the current beacon epoch, from the beacon genesis time. Slots with a block glow blue, slots whose proposer missed glow ember, the current slot fills as its 12 s pass.

**Flows** (`src/render/flows.ts`). For a focused block: senders on one side, receivers on the other, streams of light through each transaction's cell (up to 120 transactions). For a searched address: threads from it to the blocks of its recent transactions along the chain.

**POV** (`src/pov.ts`). Picks a just-arrived, well-paying transaction whose nonce is its sender's next one (checked with `eth_getTransactionCount`), then follows it in real time: the wallet (nonce, signature r and s), the mempool (live wait, rank, blocks that passed it over), picked (builder, position, fee recipient), sealed, chained (parent hash, confirmations, finality from the `finalized` tag polled every 24 s). If it is replaced or dropped, it says so.

**Look** (`src/render/stage.ts`). The nebula sky is baked once into a cube map. Half-resolution Unreal bloom, then one final pass (gentle shoulder, vignette, flash, linear to sRGB, a breath of grain). The quality ladder renders at 100%, 82% or 66% of the pixel ratio when frames run under 46 a second.

**Sound** (`src/audio.ts`). All generated: a slow open-fifth pad, glass drops for arriving transactions (at most six a second), a deep bell for each seal, a soft thud on docking, a breath for long flights.

**Interface**. Search takes a transaction hash (pending: flies into the ocean; included: flies to its cell), an address or a block number. The About card floats in 3D, counts down five seconds on a ring and drifts away; hovering holds it. It opens by itself once on a first visit. Photo mode (camera button or P) hides the interface; Space or the shutter saves a PNG signed "Inside the Chain · block · time · by Pratyush Shivam".

## Measured

On this laptop at 1920 × 1080 (headed Chrome via the capture tool):

| | RTX 4060 | Intel UHD |
|---|---|---|
| Ocean view | 60 fps | 53 fps at full quality, 60 after one ladder step |
| Chain close-up | 60 fps | 60 after one ladder step |

## Rough or missing, plainly

- **The ocean is what this page has heard, not the whole mempool.** Public nodes stream new pending transactions only; there is no free way to read the full pool. The ocean starts empty and fills at roughly 20 to 100 transactions a second, then holds a few thousand. It is labelled "pending in view".
- **About half of each block was never public.** That is real (private order flow to builders), and it is shown as lights arriving from the dark.
- **Mid-range slabs are sized from the 1,000-block summaries**, not from each block's own header; only the near ±36 blocks are exact.
- Clicking cells of historical blocks fetches the full block on demand; flying fast through recent history leans on free endpoints that rate-limit, so near detail can take a second to appear.
- The capture tool runs the dev server; the production build has not been measured on a phone yet, only emulated at 390 × 844.
- Audio has not been listened to on headphones yet.
