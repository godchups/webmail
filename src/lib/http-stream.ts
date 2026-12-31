import { Readable } from "node:stream";

/** Konversi stream Node (dari driver storage) ke Web ReadableStream untuk Response. */
export function nodeToWebStream(
  source: NodeJS.ReadableStream,
): ReadableStream<Uint8Array> {
  return Readable.toWeb(source as Readable) as unknown as ReadableStream<Uint8Array>;
}

const DISPOSITION_UNSAFE = /["\\\r\n]/g;

/** Content-Disposition attachment yang aman untuk nama file tidak tepercaya. */
export function attachmentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(DISPOSITION_UNSAFE, "_");
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function inlineDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(DISPOSITION_UNSAFE, "_");
  return `inline; filename="${ascii}"`;
}
