export const FAMILY_IDS: string[];
export interface Spec {
  id: string;
  family: string;
  n: number;
  palette: 'red' | 'online' | 'white';
  tablet: boolean;
  o: Record<string, unknown>;
}
export const SPECS: Spec[];
export const SIZES: { phone: { W: number; H: number }; tablet: { W: number; H: number } };
