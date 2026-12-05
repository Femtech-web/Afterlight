import { keccak_256 } from "@noble/hashes/sha3.js";
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import type { Bytes } from "./bytes.ts";

export const keccak256 = (b: Bytes): Bytes => keccak_256(b);
export const sha256 = (b: Bytes): Bytes => nobleSha256(b);
