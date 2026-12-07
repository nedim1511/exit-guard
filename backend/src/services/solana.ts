import crypto from 'node:crypto';
import { SOL_MINT } from '../config';
import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  Connection,
  PublicKey,
  VersionedTransaction,
  type TokenBalance,
} from '@solana/web3.js';

export interface SplHolding {
  mint: string;
  rawBalance: bigint;
  spendableRaw: bigint;
  sourceAccount: string | null;
  accountCount: number;
  decimals: number;
  spendableUi: number;
  tokenProgram: 'spl' | 'token-2022';
  isFrozen: boolean;
}

export interface SimulationResult {
  ok: boolean;
  err: unknown;
  unitsConsumed: number | null;
  logs: string[];
}

export type VerifyReceiptResult =
  | {
      status: 'pending';
      signature: string;
    }
  | {
      status: 'expired';
      signature: string;
      reason: string;
    }
  | {
      status: 'unverified';
      signature: string;
      reason: string;
      slot: number;
      blockTime: number | null;
    }
  | {
      status: 'failed';
      signature: string;
      err: unknown;
    }
  | {
      status: 'confirmed';
      signature: string;
      slot: number;
      blockTime: number | null;
      outputMint: string;
      outputDecimals: number;
      creditedRaw: string;
      creditedUi: number;
      inputMint: string;
      spentRaw: string;
    };

export function rawToUi(raw: string | bigint, decimals: number): number {
  const value = typeof raw === 'bigint' ? raw : BigInt(raw);
  if (decimals <= 0) return Number(value);
  return Number(value) / 10 ** decimals;
}

export function computeTransactionMessageHash(txBase64: string): string {
  const tx = VersionedTransaction.deserialize(Buffer.from(txBase64, 'base64'));
  return crypto.createHash('sha256').update(tx.message.serialize()).digest('hex');
}

function sumOwnerMintBalance(
  balances: TokenBalance[] | null | undefined,
  owner: string,
  mint: string
): { raw: bigint; decimals: number } {
  let total = 0n;
  let decimals = 6;

  for (const entry of balances ?? []) {
    if (entry.owner === owner && entry.mint === mint) {
      const amountStr = entry.uiTokenAmount?.amount ?? '0';
      total += BigInt(amountStr);
      if (typeof entry.uiTokenAmount?.decimals === 'number') {
        decimals = entry.uiTokenAmount.decimals;
      }
    }
  }

  return { raw: total, decimals };
}

export class SolanaService {
  public readonly connection: Connection;

  constructor(rpcUrl: string) {
    this.connection = new Connection(
      rpcUrl || 'https://api.mainnet-beta.solana.com',
      'confirmed'
    );
  }

  async getLatestSlot(): Promise<number> {
    return this.connection.getSlot('confirmed');
  }

  async getBlockHeight(): Promise<number> {
    return this.connection.getBlockHeight('confirmed');
  }

  async getSplHoldings(walletPubkey: string): Promise<SplHolding[]> {
    const owner = new PublicKey(walletPubkey);

    const [splResp, token2022Resp] = await Promise.all([
      this.connection.getParsedTokenAccountsByOwner(owner, {
        programId: TOKEN_PROGRAM_ID,
      }),
      this.connection.getParsedTokenAccountsByOwner(owner, {
        programId: TOKEN_2022_PROGRAM_ID,
      }),
    ]);

    type AccEntry = {
      pubkey: string;
      raw: bigint;
      frozen: boolean;
      decimals: number;
      tokenProgram: 'spl' | 'token-2022';
    };

    const grouped = new Map<string, AccEntry[]>();

    const ingest = (
      accounts: typeof splResp.value,
      tokenProgram: 'spl' | 'token-2022'
    ) => {
      for (const item of accounts) {
        const parsed = (
          item.account.data as {
            parsed?: {
              info?: {
                mint?: string;
                state?: string;
                tokenAmount?: {
                  amount?: string;
                  decimals?: number;
                };
              };
            };
          }
        )?.parsed?.info;

        if (!parsed?.mint || !parsed.tokenAmount?.amount) continue;
        const raw = BigInt(parsed.tokenAmount.amount);
        if (raw <= 0n) continue;

        const list = grouped.get(parsed.mint) ?? [];
        list.push({
          pubkey: item.pubkey.toBase58(),
          raw,
          frozen: parsed.state === 'frozen',
          decimals: Number(parsed.tokenAmount.decimals ?? 0),
          tokenProgram,
        });
        grouped.set(parsed.mint, list);
      }
    };

    ingest(splResp.value, 'spl');
    ingest(token2022Resp.value, 'token-2022');

    const results: SplHolding[] = [];
    for (const [mint, entries] of grouped) {
      const decimals = entries[0].decimals;
      const tokenProgram = entries[0].tokenProgram;
      const totalRaw = entries.reduce((acc, e) => acc + e.raw, 0n);

      // Jupiter debits the wallet's canonical Associated Token Account (ATA).
      // Quote only the canonical ATA's spendable balance when present so multi-account
      // wallets never quote an amount the swap instruction cannot debit.
      let canonicalAta: string | null = null;
      try {
        const programId =
          tokenProgram === 'token-2022' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
        canonicalAta = getAssociatedTokenAddressSync(
          new PublicKey(mint),
          owner,
          true,
          programId
        ).toBase58();
      } catch {
        canonicalAta = null;
      }

      const spendableEntries = entries.filter((e) => !e.frozen);
      const ataEntry = canonicalAta
        ? spendableEntries.find((e) => e.pubkey === canonicalAta)
        : undefined;
      const chosenSource =
        ataEntry ??
        spendableEntries.sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0))[0];

      const spendableRaw = chosenSource?.raw ?? 0n;
      const isFrozen = spendableRaw === 0n && totalRaw > 0n;

      results.push({
        mint,
        rawBalance: totalRaw,
        spendableRaw,
        sourceAccount: chosenSource?.pubkey ?? null,
        accountCount: entries.length,
        decimals,
        spendableUi: rawToUi(spendableRaw, decimals),
        tokenProgram,
        isFrozen,
      });
    }

    return results;
  }

  async simulateVersionedTransaction(txBase64: string): Promise<SimulationResult> {
    const bytes = Buffer.from(txBase64, 'base64');
    const tx = VersionedTransaction.deserialize(bytes);

    const sim = await this.connection.simulateTransaction(tx, {
      sigVerify: false,
      replaceRecentBlockhash: false,
      commitment: 'processed',
    });

    return {
      ok: sim.value.err === null,
      err: sim.value.err,
      unitsConsumed: sim.value.unitsConsumed ?? null,
      logs: (sim.value.logs ?? []).slice(-12),
    };
  }

  async verifySwapReceipt(params: {
    signature: string;
    walletPubkey: string;
    inputMint: string;
    outputMint: string;
    lastValidBlockHeight?: number | null;
    expectedMessageHash?: string | null;
    expectedMinOutRaw?: string | null;
  }): Promise<VerifyReceiptResult> {
    const tx = await this.connection.getTransaction(params.signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    });

    if (!tx) {
      if (params.lastValidBlockHeight && params.lastValidBlockHeight > 0) {
        try {
          const currentHeight = await this.getBlockHeight();
          if (currentHeight > params.lastValidBlockHeight) {
            return {
              status: 'expired',
              signature: params.signature,
              reason:
                'Transaction blockhash expired without confirming on Solana RPC. Safe to fetch a fresh quote and retry.',
            };
          }
        } catch {
          // Fall through to pending if block height check fails
        }
      }
      return { status: 'pending', signature: params.signature };
    }

    if (!tx.meta) {
      return {
        status: 'unverified',
        signature: params.signature,
        reason: 'Confirmed transaction missing RPC balance metadata',
        slot: tx.slot,
        blockTime: tx.blockTime ?? null,
      };
    }

    if (tx.meta.err) {
      return {
        status: 'failed',
        signature: params.signature,
        err: tx.meta.err,
      };
    }

    // Require wallet to be the transaction fee payer / primary signer when keys are available
    const staticKeys =
      tx.transaction?.message?.staticAccountKeys?.map((k) => k.toBase58()) ?? [];
    if (staticKeys.length > 0 && staticKeys[0] !== params.walletPubkey) {
      return {
        status: 'unverified',
        signature: params.signature,
        reason: 'Transaction fee payer does not match connected wallet',
        slot: tx.slot,
        blockTime: tx.blockTime ?? null,
      };
    }

    // If a built swap intent hash was provided, verify the exact transaction message matched
    if (
      params.expectedMessageHash &&
      typeof tx.transaction?.message?.serialize === 'function'
    ) {
      const actualHash = crypto
        .createHash('sha256')
        .update(tx.transaction.message.serialize())
        .digest('hex');
      if (actualHash !== params.expectedMessageHash) {
        return {
          status: 'unverified',
          signature: params.signature,
          reason: 'Confirmed transaction message does not match built swap intent',
          slot: tx.slot,
          blockTime: tx.blockTime ?? null,
        };
      }
    }

    const preIn = sumOwnerMintBalance(
      tx.meta.preTokenBalances,
      params.walletPubkey,
      params.inputMint
    );
    const postIn = sumOwnerMintBalance(
      tx.meta.postTokenBalances,
      params.walletPubkey,
      params.inputMint
    );

    const spentRaw = preIn.raw >= postIn.raw ? preIn.raw - postIn.raw : 0n;

    let creditedRaw = 0n;
    let outputDecimals = 6;

    if (params.outputMint === SOL_MINT) {
      outputDecimals = 9;
      const preWsol = sumOwnerMintBalance(
        tx.meta.preTokenBalances,
        params.walletPubkey,
        params.outputMint
      );
      const postWsol = sumOwnerMintBalance(
        tx.meta.postTokenBalances,
        params.walletPubkey,
        params.outputMint
      );
      const wsolDelta = postWsol.raw > preWsol.raw ? postWsol.raw - preWsol.raw : 0n;

      const ownerIdx = staticKeys.indexOf(params.walletPubkey);
      let nativeDelta = 0n;
      if (
        ownerIdx >= 0 &&
        tx.meta.preBalances &&
        tx.meta.postBalances &&
        ownerIdx < tx.meta.preBalances.length &&
        ownerIdx < tx.meta.postBalances.length
      ) {
        const preLamports = BigInt(tx.meta.preBalances[ownerIdx]);
        const postLamports = BigInt(tx.meta.postBalances[ownerIdx]);
        const feeLamports = ownerIdx === 0 ? BigInt(tx.meta.fee ?? 0) : 0n;
        const grossOut = postLamports + feeLamports;
        if (grossOut > preLamports) {
          nativeDelta = grossOut - preLamports;
        }
      }
      creditedRaw = wsolDelta > 0n ? wsolDelta : nativeDelta;
    } else {
      const preOut = sumOwnerMintBalance(
        tx.meta.preTokenBalances,
        params.walletPubkey,
        params.outputMint
      );
      const postOut = sumOwnerMintBalance(
        tx.meta.postTokenBalances,
        params.walletPubkey,
        params.outputMint
      );
      creditedRaw = postOut.raw >= preOut.raw ? postOut.raw - preOut.raw : 0n;
      outputDecimals = postOut.decimals || preOut.decimals || 6;
    }

    if (spentRaw <= 0n || creditedRaw <= 0n) {
      return {
        status: 'unverified',
        signature: params.signature,
        reason:
          'Transaction did not both debit the input token and credit the output token for this wallet',
        slot: tx.slot,
        blockTime: tx.blockTime ?? null,
      };
    }

    return {
      status: 'confirmed',
      signature: params.signature,
      slot: tx.slot,
      blockTime: tx.blockTime ?? null,
      outputMint: params.outputMint,
      outputDecimals,
      creditedRaw: creditedRaw.toString(),
      creditedUi: rawToUi(creditedRaw, outputDecimals),
      inputMint: params.inputMint,
      spentRaw: spentRaw.toString(),
    };
  }
}
