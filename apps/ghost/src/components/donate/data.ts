/**
 * GhostBee donation networks for the UI, from src/data/donate.json (written by
 * scripts/donate.mjs: the reserved index 999999 of our HD wallet, never an invoice address; TON is
 * the shared merchant address + the fixed comment `donate`). Brand / network names are not
 * translated. Solana is not offered (pool addresses, no reserved index).
 */
import donate from '../../data/donate.json';

export type DonateId = 'btc' | 'evm' | 'tron' | 'ton';

export interface DonateNetwork {
  id: DonateId;
  /** Heading: the chain family. */
  name: string;
  /** Caption under the QR code, e.g. "BTC · Bitcoin". */
  caption: string;
  address: string;
  /** What the QR code encodes: the bare address, TON: a ton://transfer link with the comment. */
  qr: string;
  /** TON only: the comment that marks a donation. */
  memo?: string;
  /** Networks this one address works on, with the assets each supports. */
  networks: { network: string; name: string; assets: string[] }[];
}

export const DONATE = donate;
export const DONATION_INDEX: number = donate.index;
export const TON_MEMO: string = donate.addresses.ton.memo;

/** ton://transfer/<address>?text=<memo>: Tonkeeper, Telegram Wallet & co. fill in the comment. */
export const tonTransferLink = (address: string, memo: string) =>
  `ton://transfer/${address}?text=${encodeURIComponent(memo)}`;

export const DONATE_NETWORKS: DonateNetwork[] = [
  {
    id: 'btc',
    name: 'Bitcoin',
    caption: 'BTC · Bitcoin',
    address: donate.addresses.btc,
    qr: donate.addresses.btc,
    networks: donate.networks.btc,
  },
  {
    id: 'evm',
    name: 'EVM',
    caption: 'EVM · Ethereum, BNB Chain, Polygon, Arbitrum, Base',
    address: donate.addresses.evm,
    qr: donate.addresses.evm,
    networks: donate.networks.evm,
  },
  {
    id: 'tron',
    name: 'TRON',
    caption: 'TRX · TRON',
    address: donate.addresses.tron,
    qr: donate.addresses.tron,
    networks: donate.networks.tron,
  },
  {
    id: 'ton',
    name: 'TON',
    caption: 'TON · The Open Network',
    address: donate.addresses.ton.address,
    qr: tonTransferLink(donate.addresses.ton.address, donate.addresses.ton.memo),
    memo: donate.addresses.ton.memo,
    networks: donate.networks.ton,
  },
];

/** The address with its first and last `n` characters split out (for the highlight). */
export function splitEnds(address: string, n = 6): [string, string, string] {
  return [address.slice(0, n), address.slice(n, address.length - n), address.slice(-n)];
}
