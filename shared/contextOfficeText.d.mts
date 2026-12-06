/**
 * The text of a Word or PowerPoint file, as Markdown, or a refusal. `inflateRaw(bytes, limit)` unpacks a
 * part, by default with the platform's DecompressionStream, and must refuse more than `limit` bytes.
 */
export function contextOfficeText(
  bytes: Uint8Array,
  kind: 'docx' | 'pptx',
  options?: { inflateRaw?: (bytes: Uint8Array, limit: number) => Promise<Uint8Array> },
): Promise<{ ok: true; text: string } | { ok: false; reason: 'too_large' | 'encrypted' | 'unreadable' | 'empty' }>;
