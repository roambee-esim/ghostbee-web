export const LICENSE: string;
export function zipName(family: string): string;
export function familyZip(
  family: string,
  items: readonly { id: string; family: string; tablet: boolean }[],
  dir?: string,
): Uint8Array;
