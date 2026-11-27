<a href="https://pratyushshivam.github.io/inside-the-chain/"><img src="assets/shots/11-photo-titan-sealed.jpg" width="100%" alt="Inside the Chain. A dark blue sky of faint nebula and stars. Below, a wide band of thousands of small warm and cool lights, the live Ethereum mempool. Above it, a just-sealed block glows inside a dashed ring, a long glass bridge of earlier blocks runs away into the distance, and the name of the builder who made the block, Titan, floats over it in white light."></a>

<p align="center">
  <a href="https://pratyushshivam.github.io/inside-the-chain/"><img alt="Step inside, live in your browser" src="https://img.shields.io/badge/step%20inside-live%20in%20your%20browser-4a8fd4?style=for-the-badge&labelColor=0b1020"></a>
  <a href="https://github.com/pratyushshivam/inside-the-chain/actions/workflows/ci.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/pratyushshivam/inside-the-chain/ci.yml?branch=main&style=for-the-badge&label=tests&labelColor=0b1020&color=3c7a52"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-2a5c8f?style=for-the-badge&labelColor=0b1020"></a>
  <img alt="Every light is a real transaction" src="https://img.shields.io/badge/every%20light-a%20real%20transaction-d9a35a?style=for-the-badge&labelColor=0b1020">
</p>

<p align="center">
  <a href="https://pratyushshivam.github.io/inside-the-chain/"><b>Open it</b></a> ·
  <a href="#the-ocean">The ocean</a> ·
  <a href="#a-block-is-born">A block is born</a> ·
  <a href="#the-chain">The chain</a> ·
  <a href="#live-a-transaction">Live a transaction</a> ·
  <a href="#the-numbers">The numbers</a> ·
  <a href="#what-is-real-and-what-is-not">What is real</a> ·
  <a href="#run-it">Run it</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="https://www.pratyushshivam.com/">pratyushshivam.com</a>
</p>

# Inside the Chain

**Ethereum, live, as a place you can stand in. Every light is a real transaction, waiting. Every twelve seconds, a block is born.**

Open the page and you are floating in space above an ocean of light. Each light is a transaction someone signed a moment ago, somewhere in the world, now waiting to be picked. The ones paying the most gather in the bright heart; the ones that cannot afford the current fee drift in the dark outer belt.

Then a validator publishes a block. Its transactions rise out of the ocean in the exact order the block lists them and gather into a crystal. Some come from nowhere, streaking in from the dark: those were never public at all, sent straight to the builder. The crystal is sealed with a flash, the builder's name rises in light, and the block docks onto a glass bridge that runs back through every block ever made, 26 and a half million of them, to the very first one on 30 July 2015.

You can fly that bridge. You can follow one real transaction through its whole life. And you can search for any transaction or address and be taken to the exact cell where it lives.

Nothing here is simulated. No prices, no tokens, no trading: only what the protocol does.

**Open it:** [pratyushshivam.github.io/inside-the-chain](https://pratyushshivam.github.io/inside-the-chain/)

<a href="https://pratyushshivam.github.io/inside-the-chain/"><img src="assets/clips/block-forming.gif" width="100%" alt="A recording. Hundreds of fine threads of light converge on one point above the ocean: the transactions of a new block being pulled in, warm ones for contract calls, blue ones for transfers. They gather into a crystal, which flashes white and folds into a glass slab at the head of the chain."></a>

<p align="center"><i>A real block forming, recorded live. Threads that start in the ocean were public; threads that come from the dark were sent privately to the builder.</i></p>

---

## Contents

- [The ocean](#the-ocean)
- [A block is born](#a-block-is-born)
- [The chain](#the-chain)
- [Live a transaction](#live-a-transaction)
- [Search, and the streams between addresses](#search-and-the-streams-between-addresses)
- [Photographs](#photographs)
- [The numbers](#the-numbers)
- [How it is built](#how-it-is-built)
- [What is real and what is not](#what-is-real-and-what-is-not)
- [Run it](#run-it)
- [Gallery](#gallery)
- [Before this](#before-this)

---

## The ocean

The mempool is where Ethereum transactions wait between being signed and being included in a block. Here it is an ocean, and every light in it is one transaction this page has heard of on the public network, read the moment it arrived.

- **Distance from the heart is fee rank.** After every block, each light is ranked by the tip it would pay a builder at the new base fee, and the whole ocean drifts to its new rings. The best-paying gather in the warm centre, directly beneath the forge where blocks are made.
- **The dark outer belt** holds transactions whose maximum fee is below the current base fee. No block can include them until the fee falls. Some wait there for hours.
- **Colour is what kind of transaction it is:** blue for a plain transfer of ether, amber for a call to a contract, rose for a new contract being created, violet for a blob carrier (data for the rollups), green for a set-code transaction (EIP-7702).
- **Replacements are real too.** When a sender bumps the fee on a waiting transaction, the old light goes out and a new one arrives.
- **Tap any light** to read it: who sent it, how long it has waited, how many others pay more, its gas, its fee, the first bytes of what it calls.

<a href="https://pratyushshivam.github.io/inside-the-chain/"><img src="assets/shots/12-photo-private-flow.jpg" width="100%" alt="Threads of amber and blue light rain down from every direction towards a bright crystal above the ocean, crossing a dashed ring of 32 arcs. Thousands of points of light spread out below like a galaxy."></a>

---

## A block is born

Every twelve seconds a validator proposes a block, and one is born above the ocean.

1. **Picked.** Its transactions leave the ocean in the block's own order. Each rises on an arc of light into a crystal that grows from the core outward: the first transactions of a block sit at its heart.
2. **From the dark.** Transactions that were never in the public mempool arrive from far away instead. That is private order flow, sent straight to builders, and it is often around half of a block, sometimes far more.
3. **Sealed.** The crystal flashes white, a bell sounds, a ripple crosses the ocean, and the name the builder wrote into the block (Titan, Quasar, BuilderNet and others) rises above it in light.
4. **Chained.** The crystal folds into a slab of glass and the whole chain slides back one place to make room. A pulse of light runs down the links into history.

Around the forge, an **epoch clock**: 32 arcs, one for each twelve-second slot of the current beacon-chain epoch. Slots that produced a block glow blue. Slots whose proposer missed stay dark ember. The current slot fills as its seconds pass.

<a href="https://pratyushshivam.github.io/inside-the-chain/"><img src="assets/shots/10-photo-seal-burst.jpg" width="100%" alt="The moment of sealing: a burst of white light at the forge, with hundreds of fine rays leaving it in every direction above the ocean of lights."></a>

---

## The chain

Behind the forge runs every block there has ever been.

- **Close to you,** every cell is one transaction, coloured by its kind, inside a slab of glass that is one block.
- **Further out,** each slab is one block, sized by how many transactions it held, joined to the block before it by a beam: the parent hash every block carries, which is what makes it a chain.
- **Past that,** a single ribbon drawn from summaries of every thousand blocks rises in a long arc across the sky, amber for the proof-of-work years, blue after the Merge, touched with violet where blobs begin. That arc is the whole history of Ethereum, all the way to genesis.
- **Gates** of light mark each hard fork: Homestead, the DAO fork, Byzantium, Constantinople, Istanbul, Berlin, London, the Merge, Shapella, Dencun, Pectra and Fusaka. Each block number was checked against the real headers on either side.

Scroll, drag the timeline, or hold W to fly. The camera warps across millions of blocks in a few seconds and slows as it arrives.

<a href="https://pratyushshivam.github.io/inside-the-chain/"><img src="assets/clips/flight-to-genesis.gif" width="100%" alt="A recording. The view flies backwards along the chain: the blue post-Merge blocks give way to a ring of light marking the Merge, then amber blocks of the proof-of-work years, while the arc of older history curves up into the sky. It slows and stops at a golden ring marked Genesis, with empty slabs of the first blocks of 2015 beyond it."></a>

<p align="center"><i>From today to the Merge, then to genesis. Ten years of blocks in a few seconds.</i></p>

<table>
  <tr>
    <td width="50%"><img src="assets/shots/14-history-arc-merge.jpg" alt="The Merge gate: a blue ring around the chain, with amber proof-of-work history arcing up into the sky behind it."></td>
    <td width="50%"><img src="assets/shots/15-history-arc-dao.jpg" alt="The DAO fork gate: an amber ring around 2016's blocks, with the arc of history curving up to labels for Homestead and Genesis."></td>
  </tr>
  <tr>
    <td><i>The Merge, block 15,537,394. The amber arc behind is every proof-of-work block before it.</i></td>
    <td><i>The DAO fork, block 1,920,000. The arc above climbs to Homestead and Genesis.</i></td>
  </tr>
</table>

---

## Live a transaction

Press **Live a transaction** and the camera chooses one that has just arrived, pays well, and whose nonce is its sender's very next one, so it can really be picked. Then you live through its life, in real time, with the real data:

1. **The wallet.** Its sender, which number transaction this is for them, and the signature itself.
2. **The mempool.** Down into the ocean beside it. How long it has waited, how many others offer more, how many blocks have passed it over.
3. **Picked.** Which builder chose it, at which position in which block, after how long.
4. **Sealed.** The block is signed and broadcast.
5. **Chained.** The hash of the block before it, the blocks that land on top, and the moment it becomes final.

If the sender replaces it or the network drops it, it says so. Nothing is staged.

<a href="https://pratyushshivam.github.io/inside-the-chain/"><img src="assets/clips/live-a-transaction.gif" width="100%" alt="A recording. A small diamond of light, the wallet, sends a thread into the ocean. The camera dives down beside one bright light among thousands while a caption counts how long it has waited and how many others are waiting with it."></a>

---

## Search, and the streams between addresses

Paste a transaction hash, an address or a block number into the search.

- A **pending** transaction: the camera flies into the ocean and stops beside its light.
- An **included** transaction: the camera warps along the chain to its block and lights its exact cell.
- An **address:** its recent transactions are drawn as threads of light from it to the blocks where each one sits.

Open any block and its senders and receivers appear around it as small stars, with streams of light flowing from each sender, through the transaction's cell, to whoever received it.

<a href="https://pratyushshivam.github.io/inside-the-chain/"><img src="assets/shots/01-chain-close.jpg" width="100%" alt="Close to the head of the chain: a glass slab filled with hundreds of small cubes in amber and blue, each one a transaction, with the dashed ring of the epoch clock curving past."></a>

---

## Photographs

The world is made to be photographed. Press the camera button (or **P**) and everything else fades away. Frame the view, come close, and press Space or the shutter. The picture is saved with the block and the moment it shows.

<table>
  <tr>
    <td width="50%"><img src="assets/shots/13-photo-bridge.jpg" alt="The glass bridge of blocks running diagonally into the distance above the ocean of lights."></td>
    <td width="50%"><img src="assets/shots/03-block-forming.jpg" alt="A wide view of a block forming: fine threads of light converge from all sides onto the forge above the ocean."></td>
  </tr>
</table>

---

## The numbers

| | |
|---|---|
| Blocks in the chain | every one since 30 July 2015 (26.5 million and counting) |
| History summaries | 26,509 segments of 1,000 blocks, from 53,018 real headers |
| Pending transactions drawn | up to 20,000 at once, GPU-instanced |
| New pending transactions heard | about 20 to 100 a second, from two public feeds |
| Share of a block never seen in public | often around half, sometimes far more |
| Hard forks marked | 13 gates, from Genesis to Fusaka |
| Frame rate at 1920 × 1080 | 60 fps on an RTX 4060 laptop; 53 to 60 on an Intel UHD |
| Prices, tokens, trading | none |

---

## How it is built

TypeScript, Vite and three.js (WebGL2). One static page, no server.

- **Live data:** full pending transactions over WebSocket from two free public nodes at once (PublicNode and 0xRPC), de-duplicated; new block headers on the same sockets, each block read in full. If a feed rate-limits or falls silent it reconnects with back-off; a hash-only feed (dRPC) and then plain HTTP polling take over if needed.
- **History:** batched JSON-RPC across PublicNode, dRPC, 1RPC and 0xRPC, rotating away from any that refuse, cached as you fly. Address histories come from the open Blockscout index.
- **Summaries:** two real headers from every thousand blocks, read once by a script and packed into an 828 KB file that draws the far arc.
- **Drawing:** the ocean, the forming crystal and the chain are all moved in shaders, so the page stays smooth. The chain is drawn relative to the block in focus, so it stays exact at genesis as well as at the head. Glass slabs blend by brightest-wins, so a line of blocks seen end-on stays a line of light instead of a white beam. The nebula sky is baked once into a cube map; a soft bloom and a single finishing pass give the look; a quality ladder lowers resolution if frames run slow.
- **Sound:** generated in the browser. A slow, open chord; soft glass drops as transactions arrive; a deep bell when a block is sealed.

The full hand-over, with every part explained, is in [NOTES.md](NOTES.md).

---

## What is real and what is not

**Real:** every transaction, block, address, fee, builder name, signature, nonce, slot and fork in the world comes from Ethereum mainnet as it happens, or from its history.

**Not the whole mempool.** Public nodes only stream transactions as they arrive; no free source shows the full pool at once. So the ocean starts empty when you open the page and fills as you watch, to a few thousand lights. It is labelled "pending in view".

**Summarised in the distance.** Slabs more than a few dozen blocks from you are sized from the thousand-block summaries, not their own headers, and the far arc is drawn at that resolution. Near you, everything is exact.

**Arranged, not measured.** Positions in the ocean come from fee rank and from each transaction's hash; the arc of history and the crystal's shape are design. The data decides what is drawn and when, never the other way round.

---

## Run it

```bash
npm install
npm run dev     # http://localhost:5270
npm test
npm run build   # static page in dist/
```

Add `?debug` to skip the intro and get `window.itc` for poking at the world, or `?clean` to hide the interface for filming.

---

## Gallery

<table>
  <tr>
    <td width="50%"><img src="assets/shots/16-genesis.jpg" alt="The Genesis gate: a golden ring around the first, empty blocks of July 2015."></td>
    <td width="50%"><img src="assets/shots/06-the-merge-gate.jpg" alt="A single block at the Merge inside a tall ring of blue light."></td>
  </tr>
  <tr>
    <td><i>Genesis. The first blocks were almost empty.</i></td>
    <td><i>Block 15,537,394, the first block of proof of stake.</i></td>
  </tr>
  <tr>
    <td><img src="assets/shots/08-pov-wallet.jpg" alt="A small diamond of light, a wallet, sending a thread of light down into the ocean of transactions."></td>
    <td><img src="assets/shots/07-pov-picked.jpg" alt="Looking along the glass bridge of blocks from beneath, with threads of light rising past, as a builder picks a transaction."></td>
  </tr>
  <tr>
    <td><i>The wallet: a real signature, a real nonce.</i></td>
    <td><i>Picked: a builder chose it, position 480 of 485.</i></td>
  </tr>
  <tr>
    <td><img src="assets/shots/02-chain-bridge.jpg" alt="The bridge of glass blocks, each filled with small cubes, receding into space."></td>
    <td><img src="assets/shots/12-photo-private-flow.jpg" alt="Threads of private and public transactions converging on the forge."></td>
  </tr>
  <tr>
    <td><i>The bridge, block by block.</i></td>
    <td><i>Public and private, arriving together.</i></td>
  </tr>
</table>

---

## Before this

Live blockchain visualisers have a long and lovely history, and this one stands on it. [TxStreet](https://txstreet.com) (2018) turned mempools into buses and crowds. IOHK's [Symphony of Blockchains](https://symphony.iohk.io) (2018 to 2019) drew Bitcoin blocks as 3D crystals around a live mempool cloud, with a VR gallery. Bitbonkers (2016), ethviewer.live and EtherTrip came before as well.

To our knowledge, Inside the Chain is the first first-person 3D world of live Ethereum that runs from today's mempool back to genesis, and lets you live one real transaction's life.

---

<p align="center">Made by <a href="https://www.pratyushshivam.com/">Pratyush Shivam</a> · MIT licence</p>
