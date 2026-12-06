#!/usr/bin/env python3
"""verify.py <package_dir> [--rpc URL] [--offline] [--json OUT]

Independent verifier for afterlight-package/1 (docs/FORMAT.md). Run with `python3 -I`.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import hashlib  # noqa: E402
import json  # noqa: E402
import re  # noqa: E402
import subprocess  # noqa: E402
import time  # noqa: E402
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor  # noqa: E402

from afterlight_fmt import (  # noqa: E402
    FormatError, build_tree, decode_index, decode_segment, hx, leaf_hash, load_manifest,
    parse_hex, read_checked, safe_path,
)

RPCS = ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"]


def check_segment(args):
    pkg, cs_index, bits, seg = args
    path = seg.get("path")
    res = {"path": path, "ok": False}
    try:
        blob = read_checked(pkg, path, seg.get("bytes"), seg.get("sha256"))
        header, records, st = decode_segment(blob, path)
        tree = seg.get("tree")
        part_bad = 0
        stats = {"b_pos": 0, "a_pos": 0, "with_list": 0, "max_list": 0, "list_unsorted": 0,
                 "list_has_self": 0, "list_dups": 0, "zero_record": 0}
        pairs = []
        leaves = []
        for acc, a, b, lst in records:
            if (acc[0] >> (8 - bits)) != tree:
                part_bad += 1
            leaves.append(leaf_hash(acc, a, b, lst))
            if a:
                stats["a_pos"] += 1
            if b:
                stats["b_pos"] += 1
            if not a and not b:
                stats["zero_record"] += 1
            if lst:
                stats["with_list"] += 1
                stats["max_list"] = max(stats["max_list"], len(lst))
                if lst != sorted(lst):
                    stats["list_unsorted"] += 1
                if acc in lst:
                    stats["list_has_self"] += 1
                if len(set(lst)) != len(lst):
                    stats["list_dups"] += 1
                for red in lst:
                    pairs.append(red + acc)
        nodes = build_tree(leaves)
        rebuilt = nodes[0]
        manifest_root = parse_hex(seg.get("root"), 32, f"{path} root")
        res.update({
            "leafCount": header["leafCount"],
            "manifestLeaves": seg.get("leaves"),
            "rebuiltRoot": hx(rebuilt),
            "headerRoot": hx(header["root"]),
            "manifestRoot": seg.get("root"),
            "rootMatchesHeader": rebuilt == header["root"],
            "rootMatchesManifest": rebuilt == manifest_root,
            "leafCountMatches": header["leafCount"] == seg.get("leaves"),
            "partitionViolations": part_bad,
            "noncanonicalK": st["noncanonical_k"],
            "nonminimalUvarint": st["nonminimal_uvarint"],
            "stats": stats,
            "pairs": pairs,
        })
        res["ok"] = (res["rootMatchesHeader"] and res["rootMatchesManifest"] and res["leafCountMatches"]
                     and part_bad == 0 and st["noncanonical_k"] == 0)
    except (FormatError, ValueError, OSError) as e:
        res["error"] = str(e)
    return res


def check_index(args):
    pkg, ent = args
    path = ent.get("path")
    res = {"path": path, "ok": False}
    try:
        blob = read_checked(pkg, path, ent.get("bytes"), ent.get("sha256"))
        m = re.search(r"redeemers-([0-9a-f])\.afi$", path)
        if not m:
            raise FormatError(f"{path}: name does not carry a hex digit")
        h = int(m.group(1), 16)
        entries, st = decode_index(blob, path)
        wrong_bucket = sum(1 for red, _ in entries if (red[0] >> 4) != h)
        pairs = [red + acc for red, accs in entries for acc in accs]
        res.update({"entries": len(entries), "pairs": pairs, "wrongBucket": wrong_bucket, "stats": st})
        res["ok"] = wrong_bucket == 0 and st["noncanonical_k"] == 0 and st["dup_accounts"] == 0
    except (FormatError, ValueError, OSError) as e:
        res["error"] = str(e)
    return res


def cast(args, timeout=60):
    last = None
    for rpc in RPCS:
        p = subprocess.run(["cast", *args, "--rpc-url", rpc], capture_output=True, text=True, timeout=timeout)
        if p.returncode == 0:
            return p.stdout.strip(), rpc
        last = p.stderr.strip()
        if "execution reverted" in last or "revert" in last.lower():
            raise RuntimeError(last)
    raise RuntimeError(last)


def main():
    argv = sys.argv[1:]
    if not argv:
        print(__doc__)
        return 2
    pkg = argv[0]
    offline = "--offline" in argv
    out_json = argv[argv.index("--json") + 1] if "--json" in argv else None
    if "--rpc" in argv:
        RPCS.insert(0, argv[argv.index("--rpc") + 1])
    t0 = time.time()
    failures = []
    warnings = []

    raw, m = load_manifest(pkg)
    print(f"manifest afterlight.json sha256 = 0x{hashlib.sha256(raw).hexdigest()}  ({len(raw)} bytes)")
    canon = json.dumps(m, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if canon != raw:
        warnings.append("manifest is not byte-identical to canonical JSON re-serialisation")
    print(f"manifest canonical form: {'yes' if canon == raw else 'NO'}")
    upper = sorted(set(re.findall(r'"(0x[0-9a-fA-F]*[A-F][0-9a-fA-F]*)"', raw.decode())))
    if upper:
        warnings.append(f"hex strings not lowercase (spec section 0): {upper}")

    listed = set(["afterlight.json"])
    for f in m.get("files", []):
        try:
            read_checked(pkg, f.get("path"), f.get("bytes"), f.get("sha256"))
            print(f"file OK   {f['path']}  {f['sha256']}")
        except FormatError as e:
            failures.append(str(e))
            print(f"file FAIL {e}")
        listed.add(f.get("path"))

    seg_jobs, idx_jobs = [], []
    for ci, cs in enumerate(m.get("claimSets", [])):
        part = cs.get("partition", {})
        bits = part.get("bits")
        if part.get("by") != "address-prefix-bits" or not isinstance(bits, int) or not 0 <= bits <= 8:
            failures.append(f"claimSet {cs.get('id')}: unsupported partition {part}")
            continue
        if cs.get("adapter") != "blast-exit-v1" or cs.get("tree") != "openzeppelin-standard":
            failures.append(f"claimSet {cs.get('id')}: unsupported adapter/tree")
            continue
        trees = [s.get("tree") for s in cs.get("segments", [])]
        if sorted(trees) != list(range(1 << bits)):
            warnings.append(f"claimSet {cs.get('id')}: tree numbers {sorted(trees)[:5]}... are not exactly 0..{(1 << bits) - 1}")
        for s in cs.get("segments", []):
            listed.add(s.get("path"))
            mm = re.search(r"/t(\d+)\.afs$", s.get("path", ""))
            if not mm or int(mm.group(1)) != s.get("tree"):
                warnings.append(f"{s.get('path')}: file name does not match tree {s.get('tree')}")
            seg_jobs.append((pkg, ci, bits, s))
        for e in cs.get("redeemerIndex", []) or []:
            listed.add(e.get("path"))
            idx_jobs.append((pkg, ci, e))

    on_disk = set()
    for dp, _, fns in os.walk(pkg):
        for fn in fns:
            on_disk.add(os.path.relpath(os.path.join(dp, fn), pkg).replace(os.sep, "/"))
    extra = sorted(on_disk - listed)
    if extra:
        warnings.append(f"files present but not covered by the manifest: {extra}")

    seg_results = {}
    with ProcessPoolExecutor() as ex:
        for res in ex.map(check_segment, seg_jobs, chunksize=1):
            seg_results[res["path"]] = res
            if not res["ok"]:
                failures.append(f"{res['path']}: {res.get('error') or 'mismatch'}")
        idx_results = {}
        for (pkg_, ci, e), res in zip(idx_jobs, ex.map(check_index, [(pkg, e) for (_, _, e) in idx_jobs])):
            idx_results[res["path"]] = (ci, res)
            if not res["ok"]:
                failures.append(f"{res['path']}: {res.get('error') or 'bad index'}")

    roots_ok = 0
    total_leaves = 0
    for ci, cs in enumerate(m.get("claimSets", [])):
        agg = {}
        for s in cs.get("segments", []):
            r = seg_results.get(s.get("path"), {})
            ok = r.get("ok")
            roots_ok += bool(ok)
            total_leaves += r.get("leafCount", 0)
            for k, v in r.get("stats", {}).items():
                agg[k] = max(agg.get(k, 0), v) if k == "max_list" else agg.get(k, 0) + v
            print(f"seg {'OK  ' if ok else 'FAIL'} {s.get('path')} tree={s.get('tree')} leaves={r.get('leafCount')} "
                  f"root={r.get('rebuiltRoot')} hdr={r.get('rootMatchesHeader')} man={r.get('rootMatchesManifest')}"
                  + (f" ERR {r['error']}" if r.get("error") else ""))
        nonmin = sum(seg_results.get(s.get("path"), {}).get("nonminimalUvarint", 0) for s in cs.get("segments", []))
        print(f"claimSet {cs.get('id')}: record stats {agg}; non-minimal uvarints: {nonmin}")
        if agg.get("list_unsorted"):
            warnings.append(f"claimSet {cs.get('id')}: {agg['list_unsorted']} lists not byte-sorted")

        seg_pairs = set()
        for s in cs.get("segments", []):
            seg_pairs.update(seg_results.get(s.get("path"), {}).get("pairs", []))
        idx_pairs = set()
        n_idx = 0
        idx_total = 0
        for path, (cj, res) in idx_results.items():
            if cj != ci:
                continue
            n_idx += 1
            idx_total += len(res.get("pairs", []))
            idx_pairs.update(res.get("pairs", []))
            print(f"index {'OK  ' if res['ok'] else 'FAIL'} {path} entries={res.get('entries')} "
                  f"pairs={len(res.get('pairs', []))} stats={res.get('stats')}" + (f" ERR {res['error']}" if res.get("error") else ""))
        if n_idx:
            not_in_seg = idx_pairs - seg_pairs
            not_in_idx = seg_pairs - idx_pairs
            print(f"claimSet {cs.get('id')}: index pairs {len(idx_pairs)} (raw {idx_total}), segment list pairs {len(seg_pairs)}; "
                  f"index-pairs not backed by a segment list: {len(not_in_seg)}; segment pairs missing from index: {len(not_in_idx)}")
            if not_in_seg:
                failures.append(f"claimSet {cs.get('id')}: {len(not_in_seg)} index pairs inconsistent with segments, e.g. "
                                f"{[(hx(p[:20]), hx(p[20:])) for p in list(not_in_seg)[:3]]}")
            if not_in_idx:
                warnings.append(f"claimSet {cs.get('id')}: {len(not_in_idx)} (redeemer, account) pairs from segments absent from index")
        else:
            print(f"claimSet {cs.get('id')}: no redeemer index; segment list pairs {len(seg_pairs)}")
    n_seg = len(seg_jobs)
    print(f"roots rebuilt and matching header+manifest: {roots_ok}/{n_seg}; total leaves {total_leaves}")

    chain = {}
    if not offline:
        bn, rpc = cast(["block-number"])
        chain["block"] = int(bn)
        chain["rpc"] = rpc
        cid, _ = cast(["chain-id"])
        chain["chainId"] = int(cid)
        jobs = []
        for cs in m.get("claimSets", []):
            if cs.get("chainId") != chain["chainId"]:
                failures.append(f"claimSet {cs.get('id')}: chainId {cs.get('chainId')} != RPC chain {cid}")
            for s in cs.get("segments", []):
                jobs.append((cs.get("contract"), s.get("root"), s.get("path")))

        def ask(job):
            contract, root, path = job
            out, _ = cast(["call", "--block", bn, contract, "roots(bytes32)(bool)", root])
            return path, contract, root, out

        accepted = 0
        with ThreadPoolExecutor(4) as tp:
            for path, contract, root, out in tp.map(ask, jobs):
                good = out == "true"
                accepted += good
                print(f"chain {'OK  ' if good else 'FAIL'} roots({root}) on {contract} = {out}  [{path}]")
                if not good:
                    failures.append(f"{path}: root not accepted on chain")
        chain["accepted"] = accepted
        chain["total"] = len(jobs)
        print(f"roots accepted on chain {chain['chainId']} at block {bn}: {accepted}/{len(jobs)} (rpc {rpc})")

    dt = time.time() - t0
    print(f"\nwarnings ({len(warnings)}):")
    for w in warnings:
        print("  - " + w)
    print(f"failures ({len(failures)}):")
    for f in failures:
        print("  - " + f)
    print(f"RESULT: {'PASS' if not failures else 'FAIL'}  in {dt:.1f}s")
    if out_json:
        with open(out_json, "w") as f:
            json.dump({"manifestSha256": "0x" + hashlib.sha256(raw).hexdigest(), "rootsRebuilt": roots_ok,
                       "segments": n_seg, "chain": chain, "warnings": warnings, "failures": failures,
                       "seconds": round(dt, 1)}, f, indent=1)
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
