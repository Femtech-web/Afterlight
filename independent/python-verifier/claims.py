#!/usr/bin/env python3
"""claims.py <package_dir> [--json OUT]

Read-only: builds proofs with this verifier's own tree code, checks claimed(), and simulates
claim(...) with eth_call (cast call --from). Never signs or sends anything.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import hashlib  # noqa: E402
import json  # noqa: E402
import re  # noqa: E402
import subprocess  # noqa: E402
import time  # noqa: E402

from afterlight_fmt import (  # noqa: E402
    build_tree, decode_segment, hx, k256, leaf_hash, load_manifest, parse_hex, process_proof, proof_for, read_checked,
)

RPCS = ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"]
ERRORS = ["InvalidRedeemer()", "Unapproved()", "AlreadyClaimed()", "ETHTransferFailed()", "InvalidProof()",
          "InvalidRoot()", "Paused()", "Error(string)", "Panic(uint256)"]
SELECTORS = {"0x" + k256(e.encode()).hex()[:8]: e for e in ERRORS}
CLAIM_SIG = "claim(address,uint256,uint256,address[],bytes32[],bytes32)"
BLOCK = None


def cast(args):
    last = None
    for rpc in RPCS:
        p = subprocess.run(["cast", *args, "--rpc-url", rpc], capture_output=True, text=True, timeout=90)
        if p.returncode == 0:
            return True, p.stdout.strip()
        last = p.stderr.strip()
        if "execution reverted" in last:
            return False, last
    raise RuntimeError(last)


def call(contract, sig, *args):
    ok, out = cast(["call", "--block", BLOCK, contract, sig, *args])
    if not ok:
        raise RuntimeError(out)
    return out


def addr(b):
    return hx(b)


def simulate(contract, rec, proof, root, sender):
    acc, a, b, lst = rec
    args = ["call", "--block", BLOCK, contract, CLAIM_SIG, addr(acc), str(a), str(b),
            "[" + ",".join(addr(x) for x in lst) + "]", "[" + ",".join(hx(p) for p in proof) + "]", hx(root),
            "--from", sender]
    ok, out = cast(args)
    if ok:
        return {"result": "success", "returned": out}
    m = re.search(r'data: "(0x[0-9a-fA-F]*)"', out)
    data = m.group(1).lower() if m else None
    name = SELECTORS.get(data[:10]) if data and len(data) >= 10 else None
    if name == "Error(string)" and data:
        try:
            raw = bytes.fromhex(data[10:])
            n = int.from_bytes(raw[32:64], "big")
            name = "Error(" + raw[64:64 + n].decode("utf-8", "replace") + ")"
        except (ValueError, IndexError):
            pass
    return {"result": "revert", "error": name or (data or out[:200]), "data": data}


def order_key(acc):
    return hashlib.sha256(b"independent-python-verifier" + acc).digest()


def main():
    global BLOCK
    pkg = sys.argv[1]
    out_json = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
    t0 = time.time()
    _, m = load_manifest(pkg)
    ok, bn = cast(["block-number"])
    BLOCK = bn
    print(f"pinned block {BLOCK}")
    report = {"block": int(BLOCK), "contracts": [], "picks": [], "negatives": []}

    impl_slot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc"
    for cs in m["claimSets"]:
        c = cs["contract"]
        _, slot = cast(["storage", "--block", BLOCK, c, impl_slot])
        impl = "0x" + slot[-40:]
        paused = call(c, "paused()(bool)")
        fake = call(c, "roots(bytes32)(bool)", "0x" + "11" * 32)
        info = {"id": cs["id"], "contract": c, "implementationOnChain": impl,
                "implementationManifest": cs["implementation"].lower(), "paused": paused, "rootsOfRandomValue": fake}
        report["contracts"].append(info)
        print(f"contract {cs['id']} {c}: impl {impl} (manifest {cs['implementation']}) paused={paused} roots(0x11..11)={fake}")

    cache = {}

    def seg(ci, tree):
        key = (ci, tree)
        if key not in cache:
            cs = m["claimSets"][ci]
            s = next(x for x in cs["segments"] if x["tree"] == tree)
            blob = read_checked(pkg, s["path"], s["bytes"], s["sha256"])
            header, records, _ = decode_segment(blob, s["path"])
            leaves = [leaf_hash(*r) for r in records]
            nodes = build_tree(leaves)
            assert nodes[0] == header["root"] == parse_hex(s["root"], 32, "root")
            cache[key] = (records, leaves, nodes, s["path"])
        return cache[key]

    used = set()

    def pick(label, ci, tree, pred, from_redeemer=False):
        records, leaves, nodes, path = seg(ci, tree)
        contract = m["claimSets"][ci]["contract"]
        cands = sorted((i for i, r in enumerate(records) if pred(r) and r[0] not in used), key=lambda i: order_key(records[i][0]))
        chosen = None
        tried = 0
        for i in cands[:60]:
            tried += 1
            if call(contract, "claimed(address)(bool)", addr(records[i][0])) == "false":
                chosen = i
                break
        claimed = chosen is None
        if chosen is None:
            chosen = cands[0]
        rec = records[chosen]
        used.add(rec[0])
        leaf = leaves[chosen]
        proof = proof_for(nodes, leaf)
        root = nodes[0]
        local_ok = process_proof(leaf, proof) == root
        onchain_leaf = call(contract, "leafFor(address,uint256,uint256,address[])(bytes32)", addr(rec[0]), str(rec[1]),
                            str(rec[2]), "[" + ",".join(addr(x) for x in rec[3]) + "]")
        entry = {"label": label, "claimSet": m["claimSets"][ci]["id"], "tree": tree, "segment": path,
                 "account": addr(rec[0]), "a": str(rec[1]), "b": str(rec[2]), "list": [addr(x) for x in rec[3]],
                 "leaf": hx(leaf), "leafForOnChainMatches": onchain_leaf.lower() == hx(leaf), "proofLen": len(proof),
                 "root": hx(root), "localProofOk": local_ok, "claimed": "true" if claimed else "false",
                 "unclaimedSearchTried": tried}
        entry["simFromAccount"] = simulate(contract, rec, proof, root, addr(rec[0]))
        if from_redeemer and rec[3]:
            entry["redeemerUsed"] = addr(rec[3][-1])
            entry["simFromRedeemer"] = simulate(contract, rec, proof, root, addr(rec[3][-1]))
        report["picks"].append(entry)
        print(f"[{label}] {entry['claimSet']} t{tree:02d} {entry['account']} a={rec[1]} b={rec[2]} list={len(rec[3])} "
              f"claimed={entry['claimed']} leafFor={entry['leafForOnChainMatches']} localProof={local_ok} "
              f"sim(account)={entry['simFromAccount']['result']} {entry['simFromAccount'].get('error') or ''}"
              + (f" sim(redeemer {entry['redeemerUsed']})={entry['simFromRedeemer']['result']} "
                 f"{entry['simFromRedeemer'].get('error') or ''}" if 'simFromRedeemer' in entry else ""))
        return rec, proof, root, contract

    any_ = lambda r: True  # noqa: E731
    pick("cs1-first-tree", 0, 0, lambda r: not r[3])
    pick("cs1-last-tree", 0, 63, any_)
    with_list = pick("cs1-redeemers", 0, 17, lambda r: len(r[3]) >= 1, from_redeemer=True)
    b_pos = pick("cs1-dai", 0, 30, lambda r: r[2] > 0 and not r[3])
    pick("cs1-dai+redeemers", 0, 44, lambda r: r[2] > 0 and len(r[3]) >= 2, from_redeemer=True)
    pick("cs1-mid-a", 0, 21, lambda r: r[1] > 10**15)
    pick("cs1-mid-b", 0, 50, any_)
    pick("cs2-dai", 1, 0, lambda r: r[2] > 0)
    pick("cs2-eth-only", 1, 0, lambda r: r[1] > 0 and r[2] == 0)
    pick("cs2-any-1", 1, 0, any_)
    pick("cs2-any-2", 1, 0, any_)
    pick("cs2-large-eth", 1, 0, lambda r: r[1] >= 10**18)

    def neg(label, contract, rec, proof, root, sender, expect):
        r = simulate(contract, rec, proof, root, sender)
        r.update({"label": label, "sender": sender, "expected": expect, "pass": r.get("error") == expect})
        report["negatives"].append(r)
        print(f"NEG [{label}] -> {r['result']} {r.get('error')} (expected {expect}) {'PASS' if r['pass'] else 'FAIL'}")

    rec, proof, root, contract = b_pos
    acc, a, b, lst = rec
    neg("amount a + 1 wei", contract, (acc, a + 1, b, lst), proof, root, addr(acc), "InvalidProof()")
    neg("amount b - 1 wei", contract, (acc, a, b - 1, lst), proof, root, addr(acc), "InvalidProof()")
    bad = list(proof)
    j = min(3, len(bad) - 1)
    bad[j] = bad[j][:31] + bytes([bad[j][31] ^ 0x01])
    neg(f"bit 0 of proof[{j}] flipped", contract, rec, bad, root, addr(acc), "InvalidProof()")
    stranger = "0x000000000000000000000000000000000000beef"
    is_red = call(contract, "redeemers(address,address)(bool)", addr(acc), stranger)
    neg(f"stranger sender (redeemers mapping={is_red})", contract, rec, proof, root, stranger, "InvalidRedeemer()")
    rec2, proof2, root2, contract2 = with_list
    neg("stranger sender on account with list", contract2, rec2, proof2, root2, stranger, "InvalidRedeemer()")
    neg("unknown root", contract, rec, proof, k256(root), addr(acc), "InvalidRoot()")
    neg("redeemer list dropped (sender=redeemer)", contract2, (rec2[0], rec2[1], rec2[2], []), proof2, root2,
        addr(rec2[3][-1]), "InvalidRedeemer()")
    neg("redeemer list dropped (sender=account)", contract2, (rec2[0], rec2[1], rec2[2], []), proof2, root2,
        addr(rec2[0]), "InvalidProof()")

    report["seconds"] = round(time.time() - t0, 1)
    print(f"done in {report['seconds']}s")
    if out_json:
        with open(out_json, "w") as f:
            json.dump(report, f, indent=1)


if __name__ == "__main__":
    main()
