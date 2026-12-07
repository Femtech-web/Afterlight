// The exit certificate's leaf order, as aggkit's exit_certificate builds it (steps A-D at commit e0f9fbf, used for
// the mainnet run): EOAs by address; per EOA native ETH first, then tokens by their L2 wrapped address; then the
// holders of each `extraErc20Contracts` vault (WETH on mainnet) by address. With skipSCLockedValue no exit goes to
// contracts. Exits Step E would append (unclaimed L1->L2 deposits) are passed in `appended`.
import type { Hex } from "viem";
import { compare, hexToBytes } from "@afterlight/core";
import { leafValue } from "./index.ts";

export interface TokenBalance { wrapped: Hex; originNetwork: number; originToken: Hex; amount: bigint }
export interface EoaBalances { address: Hex; eth: bigint; tokens: TokenBalance[] }
// A vault holder's share of what the vault holds: native ETH unless `wrapped` names the token.
export interface HolderBalance { address: Hex; amount: bigint; originNetwork: number; originToken: Hex; wrapped?: Hex }

export interface CertificateExit {
  leafType: 0;
  originNetwork: number;
  originToken: Hex;
  destinationNetwork: 0;
  destinationAddress: Hex;
  amount: string;
  metadata: Hex;
}

const NATIVE = "0x0000000000000000000000000000000000000000" as Hex;
const byAddress = (a: { address: Hex }, b: { address: Hex }) => compare(hexToBytes(a.address), hexToBytes(b.address));

// `metadata` maps an L2 wrapped token to the bytes the L2 bridge's getTokenMetadata returns for it.
export function certificateExits(eoas: EoaBalances[], holders: HolderBalance[], metadata: Map<string, Hex>, appended: CertificateExit[] = []): CertificateExit[] {
  const exit = (address: Hex, originNetwork: number, originToken: Hex, amount: bigint, md: Hex): CertificateExit =>
    ({ leafType: 0, originNetwork, originToken, destinationNetwork: 0, destinationAddress: address, amount: amount.toString(), metadata: md });
  const out: CertificateExit[] = [];
  for (const e of eoas.slice().sort(byAddress)) {
    if (e.eth > 0n) out.push(exit(e.address, 0, NATIVE, e.eth, "0x"));
    for (const t of e.tokens.filter((t) => t.amount > 0n).sort((a, b) => compare(hexToBytes(a.wrapped), hexToBytes(b.wrapped)))) {
      const md = metadata.get(t.wrapped.toLowerCase());
      if (md === undefined) throw new Error(`no metadata for token ${t.wrapped}`);
      out.push(exit(e.address, t.originNetwork, t.originToken, t.amount, md));
    }
  }
  for (const h of holders.filter((h) => h.amount > 0n).sort(byAddress)) {
    const md = h.wrapped ? metadata.get(h.wrapped.toLowerCase()) : "0x";
    if (md === undefined) throw new Error(`no metadata for token ${h.wrapped}`);
    out.push(exit(h.address, h.originNetwork, h.originToken, h.amount, md));
  }
  return out.concat(appended);
}

export const exitLeaf = (e: CertificateExit): Uint8Array => leafValue(e);
