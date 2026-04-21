// FADP/1.0 — Fluid Agentic DeFi Protocol core types

export const FADP_VERSION = "1.0" as const;
export const FADP_HEADER_REQUIRED = "X-FADP-Required";
export const FADP_HEADER_PROOF = "X-FADP-Proof";
export const FADP_VERIFY_URL = "https://fluidnative.com/v1/fadp/verify";
export const FADP_NONCE_URL = "https://fluidnative.com/v1/fadp/nonce";

export type FADPToken = "USDC" | "ETH" | "USDT" | string;
export type FADPChain = "base" | "ethereum" | "solana" | "injective" | string;

/** Sent by server in X-FADP-Required header when payment is needed */
export interface FADPPaymentRequired {
  version: typeof FADP_VERSION;
  /** Amount to pay as a string e.g. "0.01" */
  amount: string;
  /** Token symbol: USDC | ETH | USDT */
  token: FADPToken;
  /** Chain: base | ethereum | solana */
  chain: FADPChain;
  /** Server's wallet address to receive payment */
  payTo: string;
  /** Human-readable description of what is being paid for */
  description?: string;
  /** One-time nonce to prevent replay attacks */
  nonce: string;
  /** Unix timestamp when this payment request expires */
  expires: number;
  /** URL to verify payment proof (defaults to Fluid Wallet verifier) */
  verifyUrl?: string;
}

/** Sent by agent in X-FADP-Proof header after paying */
export interface FADPPaymentProof {
  /** On-chain transaction hash */
  txHash: string;
  /** Agent key prefix for identification (not the full key) */
  agentKeyPrefix?: string;
  /** The nonce from the payment required header */
  nonce: string;
  /** Unix timestamp when the payment was made */
  timestamp: number;
}

/** Response from /v1/fadp/verify */
export interface FADPVerifyResult {
  verified: boolean;
  txHash?: string;
  amount?: string;
  token?: string;
  chain?: string;
  from?: string;
  to?: string;
  error?: string;
}

/** Config for fadpGate server middleware */
export interface FADPGateConfig {
  /** Amount to charge per request e.g. "0.01" */
  amount: string;
  /** Token to accept: USDC | ETH | USDT (default: USDC) */
  token?: FADPToken;
  /** Chain to accept payment on (default: base) */
  chain?: FADPChain;
  /** Your wallet address to receive payments */
  payTo: string;
  /** Human-readable description shown to paying agents */
  description?: string;
  /** How long payment requests are valid in seconds (default: 300) */
  ttlSeconds?: number;
  /** Override the verify URL (default: Fluid Wallet verifier) */
  verifyUrl?: string;
}

/** Config for fadpFetch client interceptor */
export interface FADPClientConfig {
  /** Fluid Wallet agent key (fwag_...) */
  agentKey: string;
  /** Max amount in USD willing to auto-pay (default: 10) */
  maxAutoPayUsd?: number;
  /** Base URL for Fluid Wallet API (default: https://fluidnative.com) */
  fluidBaseUrl?: string;
}
