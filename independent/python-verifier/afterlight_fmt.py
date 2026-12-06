"""Clean-room reader for afterlight-package/1, written from docs/FORMAT.md only."""
import hashlib
import json
import os
import struct
import zlib

from Crypto.Hash import keccak

MAX_RAW = 512 * 1024 * 1024
MAX_FILE = 256 * 1024 * 1024
PAD12 = b"\x00" * 12


class FormatError(Exception):
    pass


def k256(data):
    return keccak.new(digest_bits=256, data=data).digest()


EMPTY_LIST_HASH = k256(b"")


def hx(b):
    return "0x" + b.hex()


def parse_hex(s, nbytes, what):
    if not isinstance(s, str) or not s.startswith("0x") or len(s) != 2 + 2 * nbytes:
        raise FormatError(f"{what}: not 0x + {nbytes} bytes of hex: {s!r}")
    try:
        return bytes.fromhex(s[2:])
    except ValueError:
        raise FormatError(f"{what}: bad hex {s!r}")


def safe_path(pkg, rel):
    if not isinstance(rel, str) or not rel or rel.startswith("/") or "\\" in rel or "\x00" in rel:
        raise FormatError(f"unsafe path {rel!r}")
    parts = rel.split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise FormatError(f"unsafe path {rel!r}")
    root = os.path.realpath(pkg)
    full = os.path.realpath(os.path.join(root, rel))
    if os.path.commonpath([root, full]) != root:
        raise FormatError(f"path escapes package: {rel!r}")
    return full


def read_checked(pkg, rel, nbytes, sha_hex):
    """Read a manifest-listed file, enforcing its size and SHA-256 before returning it."""
    full = safe_path(pkg, rel)
    if not os.path.isfile(full):
        raise FormatError(f"{rel}: missing")
    size = os.path.getsize(full)
    if not isinstance(nbytes, int) or size != nbytes or size > MAX_FILE:
        raise FormatError(f"{rel}: size {size} != manifest {nbytes}")
    with open(full, "rb") as f:
        data = f.read(MAX_FILE + 1)
    got = hashlib.sha256(data).digest()
    want = parse_hex(sha_hex, 32, f"{rel} sha256")
    if got != want:
        raise FormatError(f"{rel}: sha256 {hx(got)} != manifest {sha_hex}")
    return data


def gunzip_exact(body, limit, what):
    d = zlib.decompressobj(wbits=16 + 15)
    try:
        out = d.decompress(body, limit + 1)
    except zlib.error as e:
        raise FormatError(f"{what}: gzip error {e}")
    if len(out) > limit or d.unconsumed_tail:
        raise FormatError(f"{what}: decompressed body exceeds {limit} bytes")
    if not d.eof:
        raise FormatError(f"{what}: truncated gzip stream")
    if d.unused_data:
        raise FormatError(f"{what}: {len(d.unused_data)} bytes after the gzip member")
    return out


class Reader:
    __slots__ = ("buf", "pos", "what", "nonminimal")

    def __init__(self, buf, what):
        self.buf = buf
        self.pos = 0
        self.what = what
        self.nonminimal = 0

    def take(self, n):
        if n < 0 or self.pos + n > len(self.buf):
            raise FormatError(f"{self.what}: truncated at {self.pos} (need {n})")
        out = self.buf[self.pos:self.pos + n]
        self.pos += n
        return out

    def uvarint(self):
        buf = self.buf
        pos = self.pos
        result = 0
        shift = 0
        n = 0
        while True:
            if pos >= len(buf):
                raise FormatError(f"{self.what}: truncated uvarint at {self.pos}")
            byte = buf[pos]
            pos += 1
            n += 1
            result |= (byte & 0x7F) << shift
            if byte < 0x80:
                break
            shift += 7
            if n >= 37:
                raise FormatError(f"{self.what}: uvarint longer than 37 bytes at {self.pos}")
        if n > 1 and byte == 0:
            self.nonminimal += 1
        if result >> 256:
            raise FormatError(f"{self.what}: uvarint exceeds uint256 at {self.pos}")
        self.pos = pos
        return result

    def addresses_prefix_delta(self, count, stats):
        out = []
        prev = None
        for i in range(count):
            if prev is None:
                cur = self.take(20)
            else:
                k = self.take(1)[0]
                if k > 19:
                    raise FormatError(f"{self.what}: prefix length {k} > 19 at record {i}")
                cur = prev[:k] + self.take(20 - k)
                if cur <= prev:
                    raise FormatError(f"{self.what}: address {i} not strictly ascending")
                if cur[k] == prev[k]:
                    stats["noncanonical_k"] += 1
            out.append(cur)
            prev = cur
        return out

    def done(self):
        if self.pos != len(self.buf):
            raise FormatError(f"{self.what}: {len(self.buf) - self.pos} trailing bytes")


def leaf_hash(account, a, b, lst):
    lh = k256(b"".join(PAD12 + x for x in lst)) if lst else EMPTY_LIST_HASH
    return k256(k256(PAD12 + account + a.to_bytes(32, "big") + b.to_bytes(32, "big") + lh))


def decode_segment(blob, what):
    """Returns (header, records) where records = [(account, a, b, list)]."""
    if len(blob) < 48:
        raise FormatError(f"{what}: shorter than header")
    magic = blob[0:4]
    codec, layout, schema, reserved = blob[4], blob[5], blob[6], blob[7]
    leaf_count, raw_len = struct.unpack(">II", blob[8:16])
    root = blob[16:48]
    if magic != b"AFS1":
        raise FormatError(f"{what}: bad magic {magic!r}")
    if (codec, layout, schema, reserved) != (1, 1, 1, 0):
        raise FormatError(f"{what}: unsupported codec/layout/schema/reserved {(codec, layout, schema, reserved)}")
    if raw_len > MAX_RAW:
        raise FormatError(f"{what}: rawLength {raw_len} too large")
    if leaf_count == 0:
        raise FormatError(f"{what}: leafCount 0 (empty tree not defined by spec)")
    if 20 + (leaf_count - 1) * 2 + 3 * leaf_count > raw_len:
        raise FormatError(f"{what}: leafCount {leaf_count} impossible for rawLength {raw_len}")
    raw = gunzip_exact(blob[48:], raw_len, what)
    if len(raw) != raw_len:
        raise FormatError(f"{what}: decompressed {len(raw)} != rawLength {raw_len}")
    r = Reader(raw, what)
    stats = {"noncanonical_k": 0}
    accounts = r.addresses_prefix_delta(leaf_count, stats)
    a_vals = [r.uvarint() for _ in range(leaf_count)]
    b_vals = [r.uvarint() for _ in range(leaf_count)]
    n_vals = [r.uvarint() for _ in range(leaf_count)]
    if sum(n_vals) * 20 > len(raw) - r.pos:
        raise FormatError(f"{what}: list lengths exceed remaining body")
    records = []
    for i in range(leaf_count):
        n = n_vals[i]
        lst = [r.take(20) for _ in range(n)] if n else []
        records.append((accounts[i], a_vals[i], b_vals[i], lst))
    r.done()
    stats["nonminimal_uvarint"] = r.nonminimal
    header = {"leafCount": leaf_count, "rawLength": raw_len, "root": root}
    return header, records, stats


def build_tree(leaves):
    L = len(leaves)
    if L == 0:
        raise FormatError("empty tree")
    s = sorted(leaves)
    for i in range(1, L):
        if s[i] == s[i - 1]:
            raise FormatError("duplicate leaf")
    nodes = [b""] * (2 * L - 1)
    for i, h in enumerate(s):
        nodes[2 * L - 2 - i] = h
    for j in range(L - 2, -1, -1):
        x = nodes[2 * j + 1]
        y = nodes[2 * j + 2]
        nodes[j] = k256(x + y if x <= y else y + x)
    return nodes


def proof_for(nodes, leaf):
    L = (len(nodes) + 1) // 2
    idx = None
    for x in range(L - 1, 2 * L - 1):
        if nodes[x] == leaf:
            idx = x
            break
    if idx is None:
        raise FormatError("leaf not in tree")
    proof = []
    x = idx
    while x > 0:
        proof.append(nodes[x + 1] if x % 2 == 1 else nodes[x - 1])
        x = (x - 1) // 2
    return proof


def process_proof(leaf, proof):
    h = leaf
    for p in proof:
        h = k256(h + p if h <= p else p + h)
    return h


def decode_index(blob, what):
    if len(blob) < 8 or blob[0:4] != b"AFI1":
        raise FormatError(f"{what}: bad magic/header")
    count = struct.unpack(">I", blob[4:8])[0]
    raw = gunzip_exact(blob[8:], MAX_RAW, what)
    r = Reader(raw, what)
    stats = {"noncanonical_k": 0, "zero_n": 0, "unsorted_accounts": 0, "dup_accounts": 0}
    entries = []
    prev = None
    for i in range(count):
        if prev is None:
            red = r.take(20)
        else:
            k = r.take(1)[0]
            if k > 19:
                raise FormatError(f"{what}: prefix length {k} > 19 at entry {i}")
            red = prev[:k] + r.take(20 - k)
            if red <= prev:
                raise FormatError(f"{what}: redeemer {i} not strictly ascending")
            if red[k] == prev[k]:
                stats["noncanonical_k"] += 1
        n = r.uvarint()
        if n * 20 > len(raw) - r.pos:
            raise FormatError(f"{what}: entry {i} list exceeds body")
        accs = [r.take(20) for _ in range(n)]
        if n == 0:
            stats["zero_n"] += 1
        if accs != sorted(accs):
            stats["unsorted_accounts"] += 1
        if len(set(accs)) != len(accs):
            stats["dup_accounts"] += 1
        entries.append((red, accs))
        prev = red
    r.done()
    stats["nonminimal_uvarint"] = r.nonminimal
    return entries, stats


def load_manifest(pkg):
    full = safe_path(pkg, "afterlight.json")
    if os.path.getsize(full) > 16 * 1024 * 1024:
        raise FormatError("manifest too large")
    with open(full, "rb") as f:
        raw = f.read()
    m = json.loads(raw.decode("utf-8"))
    if not isinstance(m, dict) or m.get("format") != "afterlight-package/1":
        raise FormatError("manifest: format is not afterlight-package/1")
    return raw, m
