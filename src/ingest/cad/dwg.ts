/**
 * DWG files. A DWG is read by `@node-projects/acad-ts` (MIT, a TypeScript port of ACadSharp) and handed
 * on as DXF text, so everything after this point is the same code that reads a DXF: blocks, layers,
 * units, furniture, rooms. Nothing is uploaded; the file is read in the browser.
 *
 * The library is large, so it is loaded only when someone opens a DWG.
 */
export async function dwgToDxf(bytes: Uint8Array): Promise<string> {
  const { DwgObjectReader, DwgReader, DxfWriter } = await import('@node-projects/acad-ts');
  skipDimensionLinks(DwgObjectReader.prototype as unknown as ObjectReader);
  // the reader wants a buffer of its own that holds exactly the file
  const doc = DwgReader.readFromStream(bytes.slice().buffer, () => { /* notes about objects we do not use */ });
  const parts: string[] = [];
  DxfWriter.writeToStream({ write: (s: string) => { parts.push(s); } }, doc, false, undefined, () => { /* as above */ });
  return parts.join('');
}

type ObjectReader = { _readDimensionAssociation?: (this: ObjectReader) => unknown; _readUnknownNonGraphicalObject?: (this: ObjectReader, dxfClass: null) => unknown };
/**
 * A DIMASSOC object ties a dimension to the lines it measures. A plan does not need it, and version
 * 3.10 of the library misreads some of them and then spends many seconds on one object (13 s on the
 * client's reference layout). So they are read as objects of unknown type, which is quick.
 * The two methods are internal to the library: if a later version renames them this does nothing,
 * and the test on real DWG files (tests/cad.test.ts) will show whether the slow read is back.
 */
function skipDimensionLinks(reader: ObjectReader) {
  if (typeof reader._readDimensionAssociation !== 'function' || typeof reader._readUnknownNonGraphicalObject !== 'function') return;
  reader._readDimensionAssociation = function () { return this._readUnknownNonGraphicalObject!(null); };
}
