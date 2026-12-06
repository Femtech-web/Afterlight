export class Writer {
  private buf = new Uint8Array(1 << 16);
  length = 0;

  private ensure(n: number) {
    if (this.length + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.length + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }

  u8(v: number) {
    this.ensure(1);
    this.buf[this.length++] = v;
  }

  bytes(b: Uint8Array) {
    this.ensure(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }

  uvarint(v: bigint) {
    if (v < 0n) throw new Error("uvarint must be non-negative");
    do {
      let byte = Number(v & 0x7fn);
      v >>= 7n;
      if (v > 0n) byte |= 0x80;
      this.u8(byte);
    } while (v > 0n);
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

export class Reader {
  pos = 0;
  constructor(private readonly buf: Uint8Array) {}

  get remaining() {
    return this.buf.length - this.pos;
  }

  u8(): number {
    if (this.pos >= this.buf.length) throw new Error("read past end");
    return this.buf[this.pos++]!;
  }

  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length) throw new Error("read past end");
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  // Minimal LEB128 only, at most 37 bytes and below 2^256 (FORMAT.md conventions).
  uvarint(): bigint {
    let v = 0n;
    let shift = 0n;
    for (let i = 0; ; i++) {
      if (i >= 37) throw new Error("uvarint too long");
      const b = this.u8();
      v |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) {
        if (b === 0 && i > 0) throw new Error("non-minimal uvarint");
        if (v >= 1n << 256n) throw new Error("uvarint out of range");
        return v;
      }
      shift += 7n;
    }
  }
}
