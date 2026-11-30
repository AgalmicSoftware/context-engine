/**
 * @module contractWrites
 * @description Gas estimation and raw transaction submission helpers.
 *              Stateless — no module-level mutable state.
 *
 * Key exports: resolveTxGasOverrides, sendContractWriteViaProvider
 */

import { ethers } from 'ethers';
import { getChainById } from '../../variables/chains.js';
import { createLogger } from '../logging.js';
import { isExecutionRevertDuringEstimate, extractEstimateErrorMessage } from './errorClassifiers.js';
import { tr } from '../i18n/translate';

type ContractWriteReceipt = {
  [K in keyof ethers.providers.TransactionReceipt]: ethers.providers.TransactionReceipt[K];
};
type WriteContract = Partial<Pick<ethers.Contract, 'address' | 'estimateGas' | 'callStatic'>> & {
  interface?: Pick<ethers.utils.Interface, 'encodeFunctionData'> & Partial<Pick<ethers.utils.Interface, 'parseLog'>>;
  target?: string;
};
type WriteProvider = Partial<Pick<ethers.providers.JsonRpcProvider, 'call' | 'getCode'>> & {
  send?(method: string, params: unknown[]): Promise<unknown>;
  waitForTransaction?(hash: unknown): Promise<ethers.providers.TransactionReceipt | null>;
};
type WriteOverrides = { [K in keyof ethers.PayableOverrides]: Awaited<ethers.PayableOverrides[K]> };
type TransactionParams = { chainId: string; from: string; to: string; data: string; [key: string]: string };
const hasOptionalFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && value !== undefined;
const readOptionalField = (value: unknown, key: string): unknown => (hasOptionalFields(value) ? value[key] : undefined);
const hasCatch = (value: unknown): value is { catch(onRejected: (error: unknown) => void): unknown } =>
  !!value && typeof readOptionalField(value, 'catch') === 'function';
const hasRequest = (value: unknown): value is { request(request: { method: string; params: unknown[] }): unknown } =>
  !!value && typeof readOptionalField(value, 'request') === 'function';
type ResolveReceiptRevertMessageOptions = {
  contract?: WriteContract | null;
  method?: string;
  args?: unknown[];
  txOverrides?: WriteOverrides;
  from?: string;
  ethersProvider?: WriteProvider | null;
  txParams?: TransactionParams;
  receipt?: ethers.providers.TransactionReceipt | null;
  fallbackMessage?: string;
};
type ResolveTxGasOverridesOptions = {
  contract?: WriteContract | null;
  method?: string;
  args?: unknown[];
  existingOverrides?: WriteOverrides;
  fallbackGasLimit?: unknown;
  minEstimate?: unknown;
  logLabel?: string;
  preferFallbackGasLimit?: boolean;
};
type SendContractWriteViaProviderOptions = {
  expectedChainId: unknown;
  expectedEvent?: string;
  signingProvider?: unknown;
  ethersProvider?: WriteProvider | null;
  signer?: Pick<ethers.Signer, 'getAddress'> | null;
  expectedFrom?: string | null;
  contract?: WriteContract | null;
  method?: string;
  args?: unknown[];
  txOverrides?: WriteOverrides;
  onBroadcastTxHash?: ((txHash: unknown) => unknown) | null;
  rpcFunction?: string;
  revertMessage?: string;
  sensitiveArgs?: boolean;
  resolveSensitiveErrorMessage?: ((error: unknown) => string | null | undefined) | null;
};

const contractsLog = createLogger('contracts');
const rpcLogger = createLogger('rpc', { prefix: '[RPC_DEBUG]' });
const rpcLog = (...args: unknown[]): void => {
  rpcLogger.log(...args);
};
const logBroadcastCallbackFailure = (method: unknown, error: unknown): void => {
  contractsLog.warn(
    `[${method}] onBroadcastTxHash callback failed; continuing transaction wait`,
    extractEstimateErrorMessage(error),
  );
};

const resolveReceiptRevertMessage = async ({
  contract,
  method,
  args,
  txOverrides,
  from,
  ethersProvider,
  txParams,
  receipt,
  fallbackMessage,
}: ResolveReceiptRevertMessageOptions = {}): Promise<string> => {
  const methodName = String(method || '');
  const resolvedFallbackMessage = String(fallbackMessage || '');
  const staticCall = contract?.callStatic?.[methodName];
  if (typeof staticCall === 'function') {
    try {
      await staticCall(...(Array.isArray(args) ? args : []), {
        ...(txOverrides && typeof txOverrides === 'object' ? txOverrides : {}),
        from,
      });
      return resolvedFallbackMessage;
    } catch (error) {
      const reason = extractEstimateErrorMessage(error).trim();
      if (reason) {
        return reason;
      }
    }
  }

  if (!ethersProvider || typeof ethersProvider.call !== 'function') {
    return resolvedFallbackMessage;
  }

  const callTx = {
    from: txParams?.from,
    to: txParams?.to,
    data: txParams?.data,
    ...(txParams?.value != null ? { value: txParams.value } : {}),
  };

  try {
    await ethersProvider.call(callTx, receipt?.blockNumber ?? 'latest');
    return resolvedFallbackMessage;
  } catch (error) {
    const reason = extractEstimateErrorMessage(error).trim();
    return reason || resolvedFallbackMessage;
  }
};

const resolveTxGasOverrides = async ({
  contract,
  method,
  args = [],
  existingOverrides = {},
  fallbackGasLimit = '500000',
  minEstimate = '80000',
  logLabel = 'tx',
  preferFallbackGasLimit = false,
}: ResolveTxGasOverridesOptions = {}): Promise<WriteOverrides & { gasLimit: ethers.BigNumber }> => {
  const methodName = String(method || '');
  const fallback = ethers.BigNumber.from(String(fallbackGasLimit));
  const min = ethers.BigNumber.from(String(minEstimate));
  const safeOverrides = existingOverrides && typeof existingOverrides === 'object' ? existingOverrides : {};
  let gasLimit = fallback;

  if (preferFallbackGasLimit) {
    return { ...safeOverrides, gasLimit };
  }

  try {
    const estimateFn = contract?.estimateGas?.[methodName];
    if (typeof estimateFn !== 'function') {
      throw new Error(`estimateGas.${methodName} unavailable`);
    }
    const estimate = await estimateFn(...args, safeOverrides);
    if (!estimate || estimate.lt(min)) {
      contractsLog.warn(
        `[${logLabel}] estimateGas too low; using fallback gasLimit`,
        estimate?.toString?.() || String(estimate),
        fallback.toString(),
      );
    } else {
      gasLimit = estimate.mul(120).div(100);
    }
  } catch (err) {
    if (isExecutionRevertDuringEstimate(err)) {
      throw err;
    }
    contractsLog.warn(
      `[${logLabel}] estimateGas failed; using fallback gasLimit`,
      fallback.toString(),
      extractEstimateErrorMessage(err),
    );
  }

  return { ...safeOverrides, gasLimit };
};

// Some wallet/RPC combinations return partially-populated transaction response
// objects (for example `null` fee fields), which makes ethers v5 fail while
// formatting the response before we ever get a tx hash. For signer writes that
// only need a hash + receipt, broadcast through raw `eth_sendTransaction`
// instead of relying on ethers' transaction response normalization.
const sendContractWriteViaProvider = async ({
  expectedChainId,
  expectedEvent,
  signingProvider,
  ethersProvider,
  signer,
  expectedFrom = null,
  contract,
  method,
  args = [],
  txOverrides = {},
  onBroadcastTxHash,
  rpcFunction = method,
  revertMessage = tr('{method} transaction reverted on-chain.', { method: String(method) }),
  sensitiveArgs = false,
  resolveSensitiveErrorMessage = null,
}: SendContractWriteViaProviderOptions): Promise<{ txHash: unknown; receipt: ContractWriteReceipt }> => {
  const chainId = Number(expectedChainId);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error(tr('The session network must be known before sending a transaction.'));
  }
  const methodName = String(method || '');
  if (!contract?.interface || typeof contract.interface.encodeFunctionData !== 'function') {
    throw new Error(`sendContractWriteViaProvider requires a contract interface for ${methodName}.`);
  }
  const to = contract?.address || contract?.target;
  if (!to) {
    throw new Error(`sendContractWriteViaProvider requires a contract address for ${methodName}.`);
  }
  if (!signer || typeof signer.getAddress !== 'function') {
    throw new Error(`sendContractWriteViaProvider requires a signer for ${methodName}.`);
  }

  if (!ethersProvider?.getCode || !ethersProvider?.send) {
    throw new Error(tr('Connected wallet provider cannot verify the contract target.'));
  }
  // Include the session chain in the approved transaction to guard a later wallet switch.
  if (Number(await ethersProvider.send('eth_chainId', [])) !== chainId) {
    const networkName = getChainById(chainId)?.name || tr('chain {chainId}', { chainId });
    throw new Error(
      tr('Wrong network for {method}: expected the session network {network} ({chainId}).', {
        method: methodName,
        network: networkName,
        chainId,
      }),
    );
  }
  const code = await ethersProvider.getCode(to);
  if (typeof code !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(code)) {
    throw new Error(tr('No contract bytecode is deployed at {address}.', { address: String(to) }));
  }
  const from = await signer.getAddress();
  // Payloads uploaded for this write name the account that started it, and the
  // contract records the sender, so a wallet switched since must not send it.
  if (expectedFrom && String(from).toLowerCase() !== String(expectedFrom).toLowerCase()) {
    throw new Error(
      tr('The wallet switched accounts, so the transaction was not sent. Switch back to {address} and try again.', {
        address: String(expectedFrom),
      }),
    );
  }
  const data = contract.interface.encodeFunctionData(methodName, args);
  const txParams: TransactionParams = {
    chainId: ethers.BigNumber.from(chainId).toHexString(),
    from,
    to,
    data,
  };

  const assignHexQuantity = (key: string, value: ethers.BigNumberish | null | undefined): void => {
    if (value == null) return;
    txParams[key] = ethers.BigNumber.from(value).toHexString();
  };

  if (txOverrides?.gasLimit != null) {
    assignHexQuantity('gas', txOverrides.gasLimit);
  }
  if (txOverrides?.value != null) {
    assignHexQuantity('value', txOverrides.value);
  }
  assignHexQuantity('gasPrice', txOverrides?.gasPrice);
  assignHexQuantity('maxFeePerGas', txOverrides?.maxFeePerGas);
  assignHexQuantity('maxPriorityFeePerGas', txOverrides?.maxPriorityFeePerGas);
  assignHexQuantity('nonce', txOverrides?.nonce);

  // i18n-ignore: log label
  rpcLog('RPC Call (Tx):', {
    function: rpcFunction,
    method: 'eth_sendTransaction',
    params: {
      from,
      to,
      calldataBytes: Math.max(0, (data.length - 2) / 2),
      hasValue: txParams.value != null,
      hasGasLimit: txParams.gas != null,
    },
  });

  const buildSensitiveWriteError = (error: unknown): Error => {
    if (typeof resolveSensitiveErrorMessage === 'function') {
      try {
        const resolvedMessage = String(resolveSensitiveErrorMessage(error) || '').trim();
        if (resolvedMessage) {
          return new Error(resolvedMessage);
        }
      } catch {
        // Fall through to the fixed message without exposing the resolver failure.
      }
    }
    return new Error(revertMessage);
  };

  let txHash;
  try {
    if (hasRequest(signingProvider)) {
      txHash = await signingProvider.request({
        method: 'eth_sendTransaction',
        params: [txParams],
      });
    } else if (ethersProvider && typeof ethersProvider.send === 'function') {
      txHash = await ethersProvider.send('eth_sendTransaction', [txParams]);
    } else {
      throw new Error(tr('Connected wallet provider does not support eth_sendTransaction.'));
    }
  } catch (error) {
    if (sensitiveArgs) {
      throw buildSensitiveWriteError(error);
    }
    throw error;
  }

  if (typeof onBroadcastTxHash === 'function') {
    try {
      const callbackResult = onBroadcastTxHash(txHash);
      if (hasCatch(callbackResult)) {
        callbackResult.catch((error: unknown) => {
          logBroadcastCallbackFailure(method, error);
        });
      }
    } catch (error) {
      logBroadcastCallbackFailure(method, error);
    }
  }

  if (!ethersProvider || typeof ethersProvider.waitForTransaction !== 'function') {
    throw new Error(tr('Connected wallet provider does not support waiting for transaction receipts.'));
  }
  let receipt: ethers.providers.TransactionReceipt | null;
  try {
    receipt = await ethersProvider.waitForTransaction(txHash);
  } catch (error) {
    // The wallet already broadcast this transaction, so a failed receipt read says
    // nothing about its outcome: keep the hash and never report it as reverted.
    // A sensitive write leaves out the provider error, which may echo its calldata.
    throw Object.assign(
      new Error(
        tr('The transaction was sent, but its result could not be confirmed. Check your wallet before retrying.'),
      ),
      { txHash, receiptUnknown: true },
      sensitiveArgs ? {} : { cause: error },
    );
  }
  if (!receipt || Number(receipt.status) !== 1) {
    const resolvedRevertMessage = sensitiveArgs
      ? revertMessage
      : await resolveReceiptRevertMessage({
          contract,
          method,
          args,
          txOverrides,
          from,
          ethersProvider,
          txParams,
          receipt,
          fallbackMessage: revertMessage,
        });
    throw new Error(resolvedRevertMessage);
  }
  if (String(receipt.to || '').toLowerCase() !== String(to).toLowerCase()) {
    throw new Error(tr('Transaction receipt destination does not match {method}.', { method: methodName }));
  }
  if (
    expectedEvent &&
    !(receipt.logs || []).some((entry) => {
      if (String(entry?.address || '').toLowerCase() !== String(to).toLowerCase()) return false;
      try {
        return contract.interface?.parseLog?.(entry)?.name === expectedEvent;
      } catch {
        return false;
      }
    })
  ) {
    throw new Error(
      tr('Expected {event} event was not emitted by {method}.', { event: String(expectedEvent), method: methodName }),
    );
  }
  return { txHash, receipt };
};

export { resolveTxGasOverrides, sendContractWriteViaProvider };
