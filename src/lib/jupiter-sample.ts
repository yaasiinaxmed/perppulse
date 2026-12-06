/**
 * Public mainnet wallets with large open Jupiter Perps positions (found by scanning Position accounts
 * on 2026-12-06), so anyone can run Find positions → Build → Simulate on Alchemy without holding a
 * position. Each is re-checked live on every request; closed ones are skipped. Simulation only:
 * signing requires the owner's key.
 */
export const SAMPLE_OWNERS = [
  "AhHdYm4exzexzUdndkUoj9SQUGq3PA1ruFhTQD5LEKQ7", // SOL short, USDC collateral
  "Hrnijd1zDttuDZwGwd9fqH9dKtNibSmfoUdc9eXFTZ7z", // SOL long
  "tEjtr8yWZvson1imJ4WEoPW2fihk1vJhWDquNWJajD3", // SOL short
  "2etqLKEnm8c9NZ2c3yzNDsfxJia77z2CpJkKPHXQP3XA", // SOL short
  "3cTB2EoY5tnwHiFGwXx9Q8AmGDtALpajjkHt4wm6bFzk", // SOL short
  "XLNEqFBK5FwNmxqCNfy1iaJ5GDfNGzKz1NALTpgPnco", // SOL long
  "CCQtLjUsRg1HhKte8theCC4LBFMRTxMzPx8fyzGjeKov", // SOL long
];

/** True for the public sample wallets above: the UI marks them "simulate only" (only the owner can sign). */
export const isSampleOwner = (owner: string) => SAMPLE_OWNERS.includes(owner);
