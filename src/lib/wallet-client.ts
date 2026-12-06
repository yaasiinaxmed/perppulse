/** Wallet connection and signing live in components/wallet-session.tsx (one app-wide session). */
export const isBase58Address = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
