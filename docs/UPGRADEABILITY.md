# What can change underneath a published package, and what survives

Read on X Layer on 2026-12-06. "Detected" means a reader can tell that the bytes it is served are not the ones that
were published. "Recoverable" means the original bytes can still be retrieved. The two are different: detection alone
leaves a user with a refusal, not with their files.

## Who can change what

| Component | Address | Upgrade path | Controlled by |
|---|---|---|---|
| SiteRegistry (file index) | `0xd6EF…9ADB6` | UUPS proxy, implementation `0xa85c…a45f` | EOA `0xE4fc…283d` |
| File chunks | one contract per 24,000-byte chunk, created by SiteRegistry | **none**: runtime code is `0x00` (STOP) followed by data; it never executes, so it cannot self-destruct or change | nobody |
| DomainBinding (names) | `0x6880…66f9` | UUPS proxy | EOA `0xE4fc…283d` |
| Processor factory | `0x1f09…0761` | UUPS proxy, `isSealed() = false` | `0xB3D8…3138` |
| Afterlight's processor and circuit NFT | own processor (beacon proxy) | beacon `0xf70d…991C`, **owner renounced** | nobody |
| Afterlight's transistors (ERC-1155) | own contract (beacon proxy) | beacon `0x41Cb…Ce65`, **owner renounced**; supply cap 1, already used | nobody |
| Container opener | `0x536a…0106` | none (not a proxy) | nobody |
| ERC-6551 registry | `0x0000…6551…5758` (canonical) | none | nobody |
| Container (ERC-6551 account) | minimal proxy to `0xAC4F…2a57` | that implementation follows beacon `0x9b13…8f44` | `0xB3D8…3138` |
| AfterlightSeal | deployed at sealing | none; all pins are immutables | nobody |
| Lifeboat index (head and parts) | data contracts deployed at sealing | none (STOP-prefixed data) | nobody |
| tapekit.org gateway, TapeKit kernel | off chain | new releases | TapeOut |
| X Layer | — | chain upgrades | X Layer |

## If each one changes or disappears

| Event | Normal path (TapeKit, app, `--container`) | Detected? | Original bytes recoverable? |
|---|---|---|---|
| SiteRegistry upgraded to new code | TapeKit, the CLI and the app's direct mode refuse to read (implementation pinned) | yes, before reading | **yes**: Lifeboat reads the chunk contracts with `eth_getCode`, without SiteRegistry |
| SiteRegistry upgraded and its pointers rewritten | refused as above | yes | **yes**: old chunks are untouched ([fork test](../contracts/evm/test/AfterlightSeal.fork.t.sol) `test_lifeboatChunksOutliveRewriteRemovalAndRegistryLoss`) |
| SiteRegistry has no code at all | every store read fails | yes | **yes** (same test: `vm.etch(registry, "")`; and the fork demo below) |
| Container logic upgraded, then files rewritten or removed as the container | store serves the new bytes; TapeKit accepts them (they match the store's new hashes) | yes, out of band: the seal pins the manifest's SHA-256, so `afterlight verify` and the app's seal check flag it | **yes**: the rewrite creates new chunks; the originals stay where the seal's pinned index lists them |
| Factory upgraded so a `.tape` name resolves elsewhere | a name lookup may show another site | yes if the reader knows the container, processor or seal address | **yes**: by container (store) or by processor/seal (Lifeboat) |
| DomainBinding changed or name lapses | the name stops resolving | n/a | **yes**: names are a convenience; anyone can renew through the seal |
| tapekit.org down | gateway link fails | n/a | **yes**: TapeKit extension or desktop shell, a saved `index.html` (falls back to the store, then the Lifeboat), the CLI, or plain `eth_getCode` |
| A gateway serves altered app code | the altered page could misreport anything about itself | not by that page; yes by any independent check (`afterlight verify`, a second gateway) | **yes** |
| TapeKit kernel changes | none of our readers use it | n/a | **yes** |
| An X Layer RPC lies or withholds | wrong bytes fail SHA-256; withheld data stalls | yes | **yes** from any other RPC; all data authenticates itself |
| X Layer stops or loses state | nothing on X Layer works | — | **no, not from this copy.** A personal recovery capsule (about 2 KB, Ethereum only) or a second copy elsewhere is the answer; we do not claim the package survives X Layer |

## What the seal does and does not do

It does: hold the circuit NFT with no way to write, execute, appoint an operator or transfer it, so nobody can change
files through SiteRegistry's normal permission path; pin the manifest SHA-256 and the Lifeboat index for good; let
anyone renew the name.

It does not: stop TapeOut's admin keys from upgrading SiteRegistry, the factory or the container logic. Those
upgrades can change what the normal path serves. They cannot change the chunk contracts or the seal, so they are
detectable and, with the Lifeboat, the original package remains retrievable.

## Minimum information for each path

| Path | Needs |
|---|---|
| Normal | the `.tape` name or gateway link |
| Lifeboat | one address (the seal, or the processor plus circuit number 1) and any X Layer RPC |
| Capsule | the saved capsule file and any Ethereum RPC |
