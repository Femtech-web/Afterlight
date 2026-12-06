import { type Bytes, addressWord, concat, keccak256, uint256 } from "@afterlight/core";

export interface BlastRecord {
  user: Bytes;
  eth: bigint;
  usd: bigint;
  redeemers: Bytes[];
}

// BlastExit.leafFor: keccak256(bytes.concat(keccak256(abi.encode(user, eth, usd, keccak256(abi.encodePacked(redeemers))))))
// abi.encodePacked pads each address[] element to 32 bytes.
export function redeemersHash(redeemers: Bytes[]): Bytes {
  return keccak256(concat(...redeemers.map(addressWord)));
}

export function blastLeaf(r: BlastRecord): Bytes {
  return keccak256(keccak256(concat(addressWord(r.user), uint256(r.eth), uint256(r.usd), redeemersHash(r.redeemers))));
}

export function blastLeafOf(r: { account: Bytes; a: bigint; b: bigint; list: Bytes[] }): Bytes {
  return blastLeaf({ user: r.account, eth: r.a, usd: r.b, redeemers: r.list });
}
