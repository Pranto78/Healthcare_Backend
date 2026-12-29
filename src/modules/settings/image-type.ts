/** Reads the type from the content. A file name or header can say anything. */
export function imageType(data: Buffer): string | null {
  const starts = (hex: string, at = 0) =>
    data.subarray(at, at + hex.length / 2).toString('hex') === hex;
  if (starts('89504e470d0a1a0a')) return 'image/png';
  if (starts('ffd8ff')) return 'image/jpeg';
  if (starts('52494646') && starts('57454250', 8)) return 'image/webp';
  if (starts('00000100')) return 'image/x-icon';
  return null;
}
