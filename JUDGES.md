# For judges: X Layer TapeOut Accelerate

| Criterion | What Afterlight brings | See it |
|---|---|---|
| **User value and commercial potential** | Blast's recovery contracts hold 9,261 ETH and 8.85M DAI for 2.2M accounts; 14,653 accounts worth $100 or more (96%) have not claimed, and the data to claim lived only on blast.io (support ends Nov 2027). Afterlight keeps their claims executable after blast.io, Blast and Afterlight are gone. Free for users; teams retiring a chain pay for a sealed recovery package before they shut down | [README](README.md) · [ADOPTION](docs/ADOPTION.md) |
| **Innovation** | A new TapeOut use case: an executable, self-verifying recovery package. App, data, proof logic and manifest live in one sealed container; a seal contract makes the package permanent and pins its manifest hash. The **Lifeboat** pins an index of the immutable chunk contracts TapeOut's store created, so the original package is recoverable with `eth_getCode` alone even if the store, container logic, names or gateways change. **Personal capsules** (~2 KB) survive even X Layer for one account. A second protocol (Polygon zkEVM) runs through the same SDK | [UPGRADEABILITY](docs/UPGRADEABILITY.md) · [ADAPTERS](docs/ADAPTERS.md) · [FORMAT](docs/FORMAT.md) |
| **Ecosystem integration** | Afterlight's own processor (supply cap 1, so circuit #1 is the only circuit it can ever have); DeWEB container and SiteRegistry hold the whole package; TapeKit serves and verifies it (its kernel is also used by our tooling); DomainBinding names it; the seal holds the circuit NFT. We did not add a circuit where it would decide nothing; the one circuit is a carrier | [README: How TapeOut is used](README.md#how-tapeout-is-used) · [SECURITY](SECURITY.md) |
| **Product readiness and UX** | Check any address without a wallet; entitlement, claimed and remaining; proof rebuilt on the device in ~1–2 s; claim simulated on Ethereum; unsigned transaction or one-click claim from your own wallet; smart-wallet owners; forged-claim demo; full in-browser verification; standalone CLI shipped inside the package | [WALKAWAY](docs/WALKAWAY.md) · [BENCHMARKS](docs/BENCHMARKS.md) |
| **Demo video** | The Walkaway Test: blast.io blocked, recover a real claim from TapeOut, verify it against Ethereum, watch forged claims fail | *(link after recording)* |

**Independently verifiable:**
- 65/65 roots, checked five ways plus a clean-room verifier written only from the spec;
- 12/12 real claims simulated;
- 8/8 negative controls rejected;
- 14/14 fork tests (own processor, seal, Lifeboat premise);
- 15 emulated implementation defects: the independent verifier catches 12, ours catches 15;
- Blast and Polygon zkEVM recovered through one SDK, read-only against Ethereum;
- every number is reproducible from [`docs/results/`](docs/results).

**On X Layer** *(after publication)*: processor `<address>` (Afterlight, #<n>) · circuit `#1` · container `<address>` · name `1.2.<n>.tape` · seal `<address>` · Lifeboat `<address>`.
