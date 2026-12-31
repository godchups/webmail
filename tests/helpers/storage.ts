import { getStorage } from "@/lib/storage";

export async function storageExists(key: string): Promise<boolean> {
  return getStorage().exists(key);
}

export async function storageRead(key: string): Promise<Buffer> {
  return getStorage().getBuffer(key);
}
