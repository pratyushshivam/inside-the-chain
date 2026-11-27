# Inside the Chain

**A live, first-person 3D world inside the real Ethereum blockchain, in your browser.**

Every light in the ocean is a real Ethereum transaction waiting in the mempool. Every twelve seconds a validator publishes a block: its transactions rise out of the ocean in the block's own order, grow into a crystal, are sealed with a flash and dock onto the chain. The chain is a bridge of every block since 30 July 2015, and you can fly back along it to genesis.

Nothing is simulated. No prices, no tokens, no trading: only what the protocol does.

By [Pratyush Shivam](https://pratyushshivam.com).

## What you can do

- **Watch the mempool.** Distance from the bright heart is fee rank: the transactions paying the most to be included gather at the centre beneath the forge, and those priced below the base fee drift in the dim outer belt. Tap any light to read its transaction.
- **Watch blocks being born.** Lights that streak in from the dark were never public: they went straight to a builder. The builder's name, read from the block itself, rises in light at the seal. An epoch clock rings the forge: 32 slots, missed ones dark.
- **Fly the chain.** Near you, every cell is one transaction. Further out, each slab is one block, linked to its parent. Past that, a single ribbon drawn from summaries of every 1,000 blocks reaches back to genesis, through gates for each hard fork.
- **Search.** Paste a transaction hash, an address or a block number and the camera flies there.
- **Live a transaction.** Follow a real transaction from the moment it is signed, through the mempool, picked by a builder, sealed and chained, until it is final.
- **Take photographs.** Photo mode hides everything else; each shot is saved with the block and time it shows.

## How it is built

TypeScript, Vite and three.js (WebGL2). Live data comes from free public Ethereum nodes (PublicNode, 0xRPC, dRPC, 1RPC) over WebSocket and HTTP, with rotation when one rate-limits; address histories from the open Blockscout index. See [NOTES.md](NOTES.md) for how every part works, measured frame rates and what is still rough.

```bash
npm install
npm run dev   # http://localhost:5270
npm test
npm run build
```

## Prior art, with thanks

Live blockchain visualisers have a long history. [TxStreet](https://txstreet.com) (2018) shows mempools as buses and people. [Symphony of Blockchains](https://symphony.iohk.io) by IOHK (2018–19) drew Bitcoin blocks as 3D crystals with a live mempool cloud and VR. Bitbonkers (2016), ethviewer.live and EtherTrip came before too. To our knowledge, this is the first first-person 3D world of live Ethereum that runs from the mempool back to genesis.

## License

MIT
