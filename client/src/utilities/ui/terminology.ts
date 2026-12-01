import { readPublicEnv } from '../../variables/publicEnv.js';
import { tr } from '../i18n/translate';

type TerminologyDictionary = Record<string, string>;
type TerminologyMode = 'crypto' | 'plain';

// Each word is translated here, so a sentence that takes one as a placeholder gets it in the active language.
export const DICTIONARIES = Object.freeze({
  crypto: Object.freeze({
    sbt: tr('SBT'),
    sbtLower: tr('SBT'),
    sbts: tr('SBTs'),
    sbtsLower: tr('SBTs'),
    sbtFull: tr('Soulbound Token'),
    sbtFullLower: tr('soulbound token'),
    mint: tr('Mint'),
    mintLower: tr('mint'),
    minting: tr('Minting'),
    mintingLower: tr('minting'),
    minted: tr('Minted'),
    mintedLower: tr('minted'),
    mintedSbts: tr('Minted SBTs'),
    burn: tr('Burn'),
    burnLower: tr('burn'),
    burned: tr('Burned'),
    burnedLower: tr('burned'),
    gate: tr('Gate'),
    gateLower: tr('gate'),
    gates: tr('Gates'),
    gatesLower: tr('gates'),
    gated: tr('Gated'),
    gatedLower: tr('gated'),
    wallet: tr('Wallet'),
    walletLower: tr('wallet'),
    wallets: tr('Wallets'),
    walletsLower: tr('wallets'),
    onChain: tr('On-chain'),
    onChainLower: tr('on-chain'),
    transaction: tr('Transaction'),
    transactionLower: tr('transaction'),
    gas: tr('Gas'),
    gasLower: tr('gas'),
    tokenUri: tr('Token URI'),
    tokenUriLower: tr('token URI'),
  }),
  plain: Object.freeze({
    sbt: tr('Group'),
    sbtLower: tr('group'),
    sbts: tr('Groups'),
    sbtsLower: tr('groups'),
    sbtFull: tr('Digital Group'),
    sbtFullLower: tr('group'),
    mint: tr('Collect'),
    mintLower: tr('collect'),
    minting: tr('Collecting'),
    mintingLower: tr('collecting'),
    minted: tr('Collected'),
    mintedLower: tr('collected'),
    mintedSbts: tr('Collected Groups'),
    burn: tr('Remove'),
    burnLower: tr('remove'),
    burned: tr('Removed'),
    burnedLower: tr('removed'),
    gate: tr('Access Rule'),
    gateLower: tr('access rule'),
    gates: tr('Access Rules'),
    gatesLower: tr('access rules'),
    gated: tr('Restricted'),
    gatedLower: tr('restricted'),
    wallet: tr('Account'),
    walletLower: tr('account'),
    wallets: tr('Accounts'),
    walletsLower: tr('accounts'),
    onChain: tr('Verified'),
    onChainLower: tr('verified'),
    transaction: tr('Action'),
    transactionLower: tr('action'),
    gas: tr('Transaction fee'),
    gasLower: tr('transaction fee'),
    tokenUri: tr('Metadata Link'),
    tokenUriLower: tr('metadata link'),
  }),
});

const MODE: TerminologyMode = (() => {
  const raw = readPublicEnv('REACT_APP_TERMINOLOGY_MODE', 'plain');
  const normalized = String(raw || '')
    .trim()
    .toLowerCase();
  return normalized === 'crypto' ? 'crypto' : 'plain';
})();

export const sbtBasePath = () => (MODE === 'crypto' ? '/sbt' : '/group');

export const sbtsListPath = () => (MODE === 'crypto' ? '/sbts' : '/groups');

export const isCryptoMode = () => MODE === 'crypto';

export const t = (key: unknown): string => {
  const normalizedKey = String(key || '').trim();
  if (!normalizedKey) return '';

  const dictionary = (DICTIONARIES[MODE] || DICTIONARIES.plain) as TerminologyDictionary;
  return dictionary[normalizedKey] || (DICTIONARIES.crypto as TerminologyDictionary)[normalizedKey] || normalizedKey;
};
