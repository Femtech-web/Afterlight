#!/usr/bin/env python3
"""selftest.py <package_dir>: mutation tests proving the decoder rejects corrupted segments."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import gzip  # noqa: E402
import struct  # noqa: E402

from afterlight_fmt import (  # noqa: E402
    FormatError, build_tree, decode_index, decode_segment, gunzip_exact, leaf_hash, load_manifest, read_checked,
)


def uvar(v):
    out = bytearray()
    while True:
        byte = v & 0x7F
        v >>= 7
        if v:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def encode_body(records):
    out = bytearray()
    prev = None
    for acc, _, _, _ in records:
        if prev is None:
            out += acc
        else:
            k = 0
            while k < 19 and acc[k] == prev[k]:
                k += 1
            out += bytes([k]) + acc[k:]
        prev = acc
    for col in (1, 2):
        for r in records:
            out += uvar(r[col])
    for r in records:
        out += uvar(len(r[3]))
    for r in records:
        out += b"".join(r[3])
    return bytes(out)


def pack(header_blob, body, leaf_count=None, root=None):
    hdr = bytearray(header_blob[:48])
    if leaf_count is not None:
        hdr[8:12] = struct.pack(">I", leaf_count)
    hdr[12:16] = struct.pack(">I", len(body))
    if root is not None:
        hdr[16:48] = root
    return bytes(hdr) + gzip.compress(body)


def outcome(blob):
    try:
        header, records, _ = decode_segment(blob, "mut")
        root = build_tree([leaf_hash(*r) for r in records])[0]
        return "ACCEPTED" if root == header["root"] else "root mismatch"
    except FormatError as e:
        return "rejected: " + str(e).replace("mut: ", "")


def main():
    pkg = sys.argv[1]
    _, m = load_manifest(pkg)
    results = []
    for ci, tree in ((1, 0), (0, 17)):
        s = next(x for x in m["claimSets"][ci]["segments"] if x["tree"] == tree)
        blob = read_checked(pkg, s["path"], s["bytes"], s["sha256"])
        raw = gunzip_exact(blob[48:], 1 << 29, "x")
        header, records, _ = decode_segment(blob, s["path"])
        same = encode_body(records) == raw
        results.append((f"{s['path']}: independent re-encoder reproduces the body byte-for-byte", "yes" if same else "NO"))
        results.append((f"{s['path']}: unmodified", outcome(blob)))

    s = next(x for x in m["claimSets"][1]["segments"] if x["tree"] == 0)
    blob = read_checked(pkg, s["path"], s["bytes"], s["sha256"])
    header, records, _ = decode_segment(blob, s["path"])
    raw = gunzip_exact(blob[48:], 1 << 29, "x")

    try:
        read_checked(pkg, s["path"], s["bytes"], "0x" + "00" * 32)
        results.append(("manifest sha256 changed", "ACCEPTED"))
    except FormatError as e:
        results.append(("manifest sha256 changed", "rejected: " + str(e)))
    r = list(records)
    acc, a, b, lst = r[100]
    r[100] = (acc, a + 1, b, lst)
    results.append(("one amount +1 wei (re-encoded, header root kept)", outcome(pack(blob, encode_body(r)))))
    results.append(("trailing byte appended to body", outcome(pack(blob, raw + b"\x00"))))
    results.append(("body truncated by 1 byte", outcome(pack(blob, raw[:-1]))))
    results.append(("leafCount + 1", outcome(pack(blob, raw, leaf_count=len(records) + 1))))
    results.append(("header root bit flipped", outcome(pack(blob, raw, root=bytes([header["root"][0] ^ 1]) + header["root"][1:]))))
    r = list(records)
    r[5], r[6] = r[6], r[5]
    results.append(("two records swapped (order broken)", outcome(pack(blob, encode_body(r)))))
    r = list(records)
    r[7] = r[6]
    results.append(("duplicate account", outcome(pack(blob, encode_body(r)))))
    r = list(records)
    del r[10]
    results.append(("record removed", outcome(pack(blob, encode_body(r), leaf_count=len(r)))))
    bad = bytearray(blob)
    bad[-9] ^= 0xFF
    results.append(("last deflate byte corrupted", outcome(bytes(bad))))
    bad = bytearray(blob)
    bad[-8] ^= 0x01
    results.append(("gzip CRC32 trailer bit flipped", outcome(bytes(bad))))
    results.append(("gzip stream truncated", outcome(blob[:-20])))
    results.append(("second gzip member appended", outcome(blob + gzip.compress(b"\x00"))))
    bad = bytearray(blob)
    bad[4] = 2
    results.append(("codec = 2", outcome(bytes(bad))))
    over = bytearray(raw)
    k_pos = 20
    over[k_pos] = 20
    results.append(("prefix k = 20", outcome(pack(blob, bytes(over)))))
    nm = encode_body(records)
    acc_len = len(encode_body([(x[0], 0, 0, []) for x in records])) - 3 * len(records)
    nm = nm[:acc_len] + bytes([nm[acc_len] | 0x80, 0x00]) + nm[acc_len + 1:] if nm[acc_len] < 0x80 else nm
    results.append(("non-minimal uvarint (value unchanged)", outcome(pack(blob, nm))))
    try:
        decode_index(b"AFI1" + struct.pack(">I", 5) + gzip.compress(b"\x00" * 21), "idx")
        results.append(("index: count larger than body", "ACCEPTED"))
    except FormatError as e:
        results.append(("index: count larger than body", "rejected: " + str(e)))
    for name, res in results:
        print(f"{name:65s} -> {res}")


if __name__ == "__main__":
    main()
