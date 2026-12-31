import { z } from "zod";

const folderEnum = z.enum(["inbox", "starred", "archive", "trash", "all"]);

const isoDate = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
  .transform((v) => new Date(v.includes("T") ? v : `${v}T00:00:00.000Z`))
  .refine((d) => !Number.isNaN(d.getTime()), "Tanggal tidak valid");

export const listQuerySchema = z.object({
  folder: folderEnum.default("inbox"),
  addressId: z.string().uuid().optional(),
  labelId: z.string().uuid().optional(),
  q: z.string().max(300).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  hasAttachment: z.enum(["true", "false"]).optional(),
  unreadOnly: z.enum(["true", "false"]).optional(),
  threadId: z.string().uuid().optional(),
  cursorReceivedAt: z.string().datetime({ offset: true }).optional(),
  cursorId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type ListQuery = z.infer<typeof listQuerySchema>;

export function parseListParams(searchParams: URLSearchParams) {
  const raw: Record<string, string> = {};
  for (const [k, v] of searchParams.entries()) {
    if (v !== "") raw[k] = v;
  }
  const parsed = listQuerySchema.safeParse(raw);
  if (!parsed.success) return null;
  const p = parsed.data;
  return {
    folder: p.folder,
    addressId: p.addressId ?? null,
    labelId: p.labelId ?? null,
    q: p.q ?? null,
    from: p.from ?? null,
    // Akhir hari, inklusif.
    to: p.to ? new Date(p.to.getTime() + 86_400_000 - 1) : null,
    hasAttachment: p.hasAttachment === undefined ? null : p.hasAttachment === "true",
    unreadOnly: p.unreadOnly === undefined ? null : p.unreadOnly === "true",
    threadId: p.threadId ?? null,
    cursor:
      p.cursorReceivedAt && p.cursorId
        ? { receivedAt: p.cursorReceivedAt, id: p.cursorId }
        : null,
    limit: p.limit,
  };
}
