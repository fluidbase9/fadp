/**
 * FADP Server Middleware
 * Drop into any Express or Node.js HTTP server to gate endpoints behind crypto payments.
 */

import { randomBytes } from "crypto";
import type { Request, Response, NextFunction } from "express";
import {
  FADP_VERSION,
  FADP_HEADER_REQUIRED,
  FADP_HEADER_PROOF,
  FADP_VERIFY_URL,
  type FADPGateConfig,
  type FADPPaymentRequired,
  type FADPPaymentProof,
  type FADPVerifyResult,
} from "./types";

// In-memory nonce store (nonce → expiry). For production use Redis or a DB.
const nonceStore = new Map<string, number>();

function pruneNonces() {
  const now = Date.now();
  for (const [nonce, expiry] of nonceStore) {
    if (expiry < now) nonceStore.delete(nonce);
  }
}

function generateNonce(): string {
  return randomBytes(16).toString("hex");
}

async function verifyPayment(
  proof: FADPPaymentProof,
  required: FADPPaymentRequired,
  verifyUrl: string
): Promise<FADPVerifyResult> {
  try {
    const res = await fetch(verifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        txHash: proof.txHash,
        payTo: required.payTo,
        amount: required.amount,
        token: required.token,
        chain: required.chain,
        nonce: proof.nonce,
      }),
    });
    return (await res.json()) as FADPVerifyResult;
  } catch {
    return { verified: false, error: "Verification service unreachable" };
  }
}

/**
 * Express middleware that gates a route behind a FADP payment.
 *
 * @example
 * app.use('/api/premium', fadpGate({
 *   amount: '0.01',
 *   token: 'USDC',
 *   chain: 'base',
 *   payTo: process.env.WALLET_ADDRESS,
 *   description: 'Premium API access',
 * }));
 */
export function fadpGate(config: FADPGateConfig) {
  const {
    amount,
    token = "USDC",
    chain = "base",
    payTo,
    description = "API access",
    ttlSeconds = 300,
    verifyUrl = FADP_VERIFY_URL,
  } = config;

  return async function fadpMiddleware(req: Request, res: Response, next: NextFunction) {
    pruneNonces();

    const proofHeader = req.headers[FADP_HEADER_PROOF.toLowerCase()] as string | undefined;

    // No payment proof — issue a payment request
    if (!proofHeader) {
      const nonce = generateNonce();
      const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
      nonceStore.set(nonce, expires * 1000);

      const paymentRequired: FADPPaymentRequired = {
        version: FADP_VERSION,
        amount,
        token,
        chain,
        payTo,
        description,
        nonce,
        expires,
        verifyUrl,
      };

      res.setHeader("Content-Type", "application/json");
      res.setHeader(FADP_HEADER_REQUIRED, JSON.stringify(paymentRequired));
      res.setHeader("Access-Control-Expose-Headers", FADP_HEADER_REQUIRED);
      return res.status(402).json({
        error: "Payment required",
        protocol: "FADP/1.0",
        paymentRequired,
        instructions:
          "Pay using the Fluid Wallet agent SDK: https://www.npmjs.com/package/fluid-wallet-agentkit",
      });
    }

    // Payment proof present — verify it
    let proof: FADPPaymentProof;
    try {
      proof = JSON.parse(proofHeader) as FADPPaymentProof;
    } catch {
      return res.status(400).json({ error: "Invalid X-FADP-Proof header — must be JSON" });
    }

    if (!proof.txHash || !proof.nonce || !proof.timestamp) {
      return res.status(400).json({ error: "X-FADP-Proof missing required fields: txHash, nonce, timestamp" });
    }

    // Check nonce is known and not expired
    const nonceExpiry = nonceStore.get(proof.nonce);
    if (!nonceExpiry) {
      return res.status(402).json({ error: "Unknown or expired nonce. Request a new payment challenge." });
    }
    if (Date.now() > nonceExpiry) {
      nonceStore.delete(proof.nonce);
      return res.status(402).json({ error: "Payment nonce expired. Request a new payment challenge." });
    }

    // Check proof timestamp is recent (within 5 minutes)
    const ageSeconds = Math.floor(Date.now() / 1000) - proof.timestamp;
    if (ageSeconds > 300 || ageSeconds < -60) {
      return res.status(402).json({ error: "Payment proof timestamp out of range." });
    }

    // Reconstruct the payment required for verification
    const paymentRequired: FADPPaymentRequired = {
      version: FADP_VERSION,
      amount,
      token,
      chain,
      payTo,
      description,
      nonce: proof.nonce,
      expires: Math.floor(nonceExpiry / 1000),
      verifyUrl,
    };

    const result = await verifyPayment(proof, paymentRequired, verifyUrl);
    if (!result.verified) {
      return res.status(402).json({
        error: "Payment verification failed",
        detail: result.error,
        protocol: "FADP/1.0",
      });
    }

    // Consume nonce to prevent replay
    nonceStore.delete(proof.nonce);

    // Attach payment info to request for downstream handlers
    (req as any).fadpPayment = result;
    next();
  };
}

/**
 * Standalone FADP payment verifier — use without the full middleware.
 */
export async function verifyFADPProof(
  proofJson: string,
  expected: { amount: string; token: string; chain: string; payTo: string },
  verifyUrl = FADP_VERIFY_URL
): Promise<FADPVerifyResult> {
  const proof = JSON.parse(proofJson) as FADPPaymentProof;
  return verifyPayment(proof, { ...expected, version: FADP_VERSION, nonce: proof.nonce, expires: 0 }, verifyUrl);
}
