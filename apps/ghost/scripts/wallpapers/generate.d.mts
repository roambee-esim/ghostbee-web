export const OUT: string;
export const MANIFEST: string;
export const LIMITS: {
  phoneBytes: number;
  tabletBytes: number;
  fileBytes: number;
  totalBytes: number;
};
export const paths: {
  phone: (id: string) => string;
  tablet: (id: string) => string;
  thumb: (id: string) => string;
  zip: (family: string) => string;
};
export function sha(s: string): string;
