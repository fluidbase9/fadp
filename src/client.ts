/**
 * FADP Client — fetch interceptor that auto-pays 402 FADP responses.
 * Works in Node.js and browser environments.
 */

import {
  FADP_HEADER_REQUIRED,
  FADP_HEADER_PROOF,
  type FADPClientConfig,
  type FADPPaymentRequired,
  type FADPPaymentProof,
} from "./types";

const FLUID_BASE_URL = "https://fluidnative.com";

async function payWithFluid(
  agentKey: string,
  required: FADPPaymentRequired,
  fluidBaseUrl: string
): Promise<string> {
  const res = await fetch(`${fluidBaseUrl}/v1/agents/send`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Agent-Key": agentKey,
    },
    body: JSON.stringify({
      to: required.payTo,
      amount: required.amount,
      token: required.token,
      chain: required.chain,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as any;
    throw new Error(`FADP payment failed: ${err.error ?? res.statusText}`);
  }

  const data = await res.json() as any;
  if (!data.txHash) throw new Error("FADP payment returned no txHash");
  return data.txHash as string;
}

/**
 * Creates a FADP-aware fetch function that automatically handles 402 payment responses.
 *
 * @example
 * import { fadpFetch } from 'fadp/client';
 *
 * const fetch = fadpFetch({ agentKey: process.env.FLUID_AGENT_KEY });
 * const res = await fetch('https://any-fadp-gated-api.com/premium');
 * // Paid automatically — response is the actual data
 */
export function fadpFetch(config: FADPClientConfig) {
  const {
    agentKey,
    maxAutoPayUsd = 10,
    fluidBaseUrl = FLUID_BASE_URL,
  } = config;

  return async function fadpAwareFetch(
    input: string | URL,
    init?: RequestInit
  ): Promise<Response> {
    // First attempt — no payment
    const firstRes = await fetch(input, init);

    if (firstRes.status !== 402) return firstRes;

    // Check if this is a FADP response
    const fadpHeader = firstRes.headers.get(FADP_HEADER_REQUIRED);
    if (!fadpHeader) return firstRes; // not FADP — return as-is

    let required: FADPPaymentRequired;
    try {
      required = JSON.parse(fadpHeader) as FADPPaymentRequired;
    } catch {
      throw new Error("FADP: Could not parse X-FADP-Required header");
    }

    // Safety check — don't auto-pay more than maxAutoPayUsd
    const amount = parseFloat(required.amount);
    const isStablecoin = ["USDC", "USDT", "DAI"].includes(required.token.toUpperCase());
    const estimatedUsd = isStablecoin ? amount : amount * 3000; // rough ETH estimate
    if (estimatedUsd > maxAutoPayUsd) {
      throw new Error(
        `FADP: Payment of ${required.amount} ${required.token} (~$${estimatedUsd.toFixed(2)}) ` +
        `exceeds maxAutoPayUsd limit of $${maxAutoPayUsd}. ` +
        `Increase config.maxAutoPayUsd or pay manually.`
      );
    }

    // Pay via Fluid Wallet
    console.log(`[FADP] Paying ${required.amount} ${required.token} on ${required.chain} for: ${required.description ?? "API access"}`);
    const txHash = await payWithFluid(agentKey, required, fluidBaseUrl);
    console.log(`[FADP] Paid. txHash: ${txHash}`);

    // Build proof header
    const proof: FADPPaymentProof = {
      txHash,
      agentKeyPrefix: agentKey.slice(0, 12),
      nonce: required.nonce,
      timestamp: Math.floor(Date.now() / 1000),
    };

    // Retry with payment proof
    const retryHeaders: Record<string, string> = {
      ...((init?.headers as Record<string, string>) ?? {}),
      [FADP_HEADER_PROOF]: JSON.stringify(proof),
    };

    return fetch(input, { ...init, headers: retryHeaders });
  };
}

/**
 * Build a FADP proof header manually after paying.
 * Use this if you want to handle payment yourself.
 */
export function buildFADPProof(txHash: string, nonce: string, agentKeyPrefix?: string): string {
  const proof: FADPPaymentProof = {
    txHash,
    nonce,
    timestamp: Math.floor(Date.now() / 1000),
    agentKeyPrefix,
  };
  return JSON.stringify(proof);
}
