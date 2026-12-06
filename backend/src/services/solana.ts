import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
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

    const byMint = new Map<string, SplHolding>();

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

        const decimals = Number(parsed.tokenAmount.decimals ?? 0);
        const frozen = parsed.state === 'frozen';
        const spendable = frozen ? 0n : raw;

        const existing = byMint.get(parsed.mint);
        if (existing) {
          existing.rawBalance += raw;
          existing.spendableRaw += spendable;
          existing.isFrozen = existing.spendableRaw === 0n && existing.rawBalance > 0n;
          existing.spendableUi = rawToUi(existing.spendableRaw, existing.decimals);
        } else {
          byMint.set(parsed.mint, {
            mint: parsed.mint,
            rawBalance: raw,
            spendableRaw: spendable,
            decimals,
            spendableUi: rawToUi(spendable, decimals),
            tokenProgram,
            isFrozen: frozen,
          });
        }
      }
    };

    ingest(splResp.value, 'spl');
    ingest(token2022Resp.value, 'token-2022');

    return Array.from(byMint.values());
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
  }): Promise<VerifyReceiptResult> {
    const tx = await this.connection.getTransaction(params.signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    });

    if (!tx) {
      return { status: 'pending', signature: params.signature };
    }

    if (tx.meta?.err) {
      return {
        status: 'failed',
        signature: params.signature,
        err: tx.meta.err,
      };
    }

    const staticKeys =
      tx.transaction?.message?.staticAccountKeys?.map((k) => k.toBase58()) ?? [];
    const balanceOwners = new Set<string>();
    for (const b of [
      ...(tx.meta?.preTokenBalances ?? []),
      ...(tx.meta?.postTokenBalances ?? []),
    ]) {
      if (b.owner) balanceOwners.add(b.owner);
    }

    if (
      (staticKeys.length > 0 || balanceOwners.size > 0) &&
      !staticKeys.includes(params.walletPubkey) &&
      !balanceOwners.has(params.walletPubkey)
    ) {
      return {
        status: 'failed',
        signature: params.signature,
        err: 'Transaction does not involve the expected wallet',
      };
    }

    const preOut = sumOwnerMintBalance(
      tx.meta?.preTokenBalances,
      params.walletPubkey,
      params.outputMint
    );
    const postOut = sumOwnerMintBalance(
      tx.meta?.postTokenBalances,
      params.walletPubkey,
      params.outputMint
    );

    const preIn = sumOwnerMintBalance(
      tx.meta?.preTokenBalances,
      params.walletPubkey,
      params.inputMint
    );
    const postIn = sumOwnerMintBalance(
      tx.meta?.postTokenBalances,
      params.walletPubkey,
      params.inputMint
    );

    const creditedRaw = postOut.raw >= preOut.raw ? postOut.raw - preOut.raw : 0n;
    const spentRaw = preIn.raw >= postIn.raw ? preIn.raw - postIn.raw : 0n;
    const outputDecimals = postOut.decimals || preOut.decimals || 6;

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
