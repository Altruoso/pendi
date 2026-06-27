import type { BakedStage, BakedTree, MeshData, TreeSpec } from "./types.js";

// Binary container for a baked tree:
//   [4]  magic  'PTR1'
//   [4]  uint32 headerLen
//   [headerLen, padded to 4]  UTF-8 JSON header { spec, stages:[{years,vc,ic}] }
//   per stage, in order:  Float32 vertexData (vc*8), then Uint32 indices (ic)
// The geometry stays raw/typed so it maps straight onto THREE buffers with no parse.

const MAGIC = 0x50545231; // 'PTR1'

interface StageHeader {
  years: number;
  vc: number;
  ic: number;
}
interface Header {
  spec: TreeSpec;
  stages: StageHeader[];
}

const align4 = (n: number) => (n + 3) & ~3;

export function encodeBakedTree(tree: BakedTree): ArrayBuffer {
  const header: Header = {
    spec: tree.spec,
    stages: tree.stages.map((s) => ({
      years: s.years,
      vc: s.branches.vertexCount,
      ic: s.branches.indexCount,
    })),
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const headerLen = headerBytes.length;
  const headerPadded = align4(headerLen);

  let geomBytes = 0;
  for (const s of tree.stages) {
    geomBytes +=
      s.branches.vertexData.byteLength + s.branches.indices.byteLength;
  }

  const total = 8 + headerPadded + geomBytes;
  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, headerLen, true);
  new Uint8Array(buf, 8, headerLen).set(headerBytes);

  let off = 8 + headerPadded;
  for (const s of tree.stages) {
    const v = s.branches.vertexData;
    new Float32Array(buf, off, v.length).set(v);
    off += v.byteLength;
    const idx = s.branches.indices;
    new Uint32Array(buf, off, idx.length).set(idx);
    off += idx.byteLength;
  }
  return buf;
}

export function decodeBakedTree(buf: ArrayBuffer): BakedTree {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error("not a baked tree blob");
  const headerLen = dv.getUint32(4, true);
  const headerJson = new TextDecoder().decode(
    new Uint8Array(buf, 8, headerLen),
  );
  const header = JSON.parse(headerJson) as Header;

  let off = 8 + align4(headerLen);
  const stages: BakedStage[] = header.stages.map((sh) => {
    const vertexData = new Float32Array(buf.slice(off, off + sh.vc * 8 * 4));
    off += sh.vc * 8 * 4;
    const indices = new Uint32Array(buf.slice(off, off + sh.ic * 4));
    off += sh.ic * 4;
    const branches: MeshData = {
      vertexData,
      indices,
      vertexCount: sh.vc,
      indexCount: sh.ic,
    };
    return { years: sh.years, branches };
  });
  return { spec: header.spec, stages };
}
