import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

import { getEnv } from "@/lib/env";

/**
 * Satu interface untuk menyimpan email mentah dan lampiran.
 * PostgreSQL hanya menyimpan metadata + `key` lokasi file.
 */
export interface Storage {
  /** Simpan buffer, kembalikan key. Operasi harus idempoten per key. */
  put(key: string, data: Buffer, opts?: { contentType?: string }): Promise<void>;
  /** Buat stream pembacaan. Melempar StorageNotFoundError bila tidak ada. */
  getStream(key: string): Promise<{ stream: Readable; size: number }>;
  getBuffer(key: string): Promise<Buffer>;
  /** Baca sebagian objek (untuk sniffing tipe tanpa memuat seluruh file). */
  readRange(key: string, start: number, end: number): Promise<Buffer>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

export class StorageNotFoundError extends Error {
  constructor(key: string) {
    super(`Objek storage tidak ditemukan: ${key}`);
    this.name = "StorageNotFoundError";
  }
}

/* ------------------------------ Key builder ------------------------------ */

const KEY_SEGMENT = /^[A-Za-z0-9._@+-]+$/;

export function assertSafeKey(key: string): void {
  if (
    !key ||
    key.length > 512 ||
    key.startsWith("/") ||
    key.includes("\\") ||
    key.split("/").some((s) => s === "" || s === "." || s === ".." || !KEY_SEGMENT.test(s))
  ) {
    throw new Error("Key storage tidak valid");
  }
}

/* ------------------------------ Local driver ----------------------------- */

export class LocalStorage implements Storage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    assertSafeKey(key);
    const full = resolve(join(this.root, key));
    if (full !== this.root && !full.startsWith(this.root + sep)) {
      throw new Error("Key storage keluar dari root");
    }
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const full = this.path(key);
    await mkdir(dirname(full), { recursive: true });
    // Tulis ke file sementara lalu rename agar pembaca tidak melihat file setengah jadi.
    const tmp = `${full}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, full);
  }

  async getStream(key: string): Promise<{ stream: Readable; size: number }> {
    const full = this.path(key);
    try {
      const info = await stat(full);
      return { stream: createReadStream(full), size: info.size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw new StorageNotFoundError(key);
      }
      throw err;
    }
  }

  async getBuffer(key: string): Promise<Buffer> {
    const { stream } = await this.getStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  async readRange(key: string, start: number, end: number): Promise<Buffer> {
    const full = this.path(key);
    try {
      const fh = await open(full, "r");
      try {
        const length = Math.max(0, end - start);
        const buf = Buffer.alloc(length);
        const { bytesRead } = await fh.read(buf, 0, length, start);
        return buf.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new StorageNotFoundError(key);
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.path(key));
      return true;
    } catch {
      return false;
    }
  }
}

/* -------------------------------- S3 driver ------------------------------ */

export class S3Storage implements Storage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(cfg: {
    bucket: string;
    region: string;
    endpoint?: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
  }) {
    this.bucket = cfg.bucket;
    this.client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: cfg.forcePathStyle,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }

  async put(key: string, data: Buffer, opts?: { contentType?: string }) {
    assertSafeKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: opts?.contentType ?? "application/octet-stream",
      }),
    );
  }

  async getStream(key: string): Promise<{ stream: Readable; size: number }> {
    assertSafeKey(key);
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!res.Body) throw new StorageNotFoundError(key);
      return {
        stream: res.Body as Readable,
        size: Number(res.ContentLength ?? 0),
      };
    } catch (err) {
      const name = (err as { name?: string }).name;
      if (name === "NoSuchKey" || name === "NotFound") {
        throw new StorageNotFoundError(key);
      }
      throw err;
    }
  }

  async getBuffer(key: string): Promise<Buffer> {
    const { stream } = await this.getStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  async readRange(key: string, start: number, end: number): Promise<Buffer> {
    assertSafeKey(key);
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: `bytes=${start}-${Math.max(start, end - 1)}`,
        }),
      );
      if (!res.Body) throw new StorageNotFoundError(key);
      const chunks: Buffer[] = [];
      for await (const chunk of res.Body as Readable) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks);
    } catch (err) {
      const name = (err as { name?: string }).name;
      if (name === "NoSuchKey" || name === "NotFound") throw new StorageNotFoundError(key);
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return true;
    } catch {
      return false;
    }
  }
}

/* ------------------------------ Factory ---------------------------------- */

let instance: Storage | null = null;

export function getStorage(): Storage {
  if (instance) return instance;
  const env = getEnv();
  if (env.STORAGE_DRIVER === "s3") {
    instance = new S3Storage({
      bucket: env.S3_BUCKET!,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      accessKeyId: env.S3_ACCESS_KEY_ID!,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });
  } else {
    instance = new LocalStorage(env.STORAGE_LOCAL_ROOT);
  }
  return instance;
}

export function setStorageForTests(storage: Storage | null) {
  instance = storage;
}
