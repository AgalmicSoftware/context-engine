import type React from 'react';

import { getShortenedTransactionHash } from '../../utilities/ui/displayHelpers.js';
import { tr } from '../../utilities/i18n/translate';
import type {
  SbtPageActionErrorFeedbackDisplay,
  SbtPageActionSuccessFeedbackDisplay,
} from './SbtPageActionFeedbackDisplay';

type SbtPageActionFeedbackState = {
  showBurnSuccess?: boolean;
  showErrorTransactionHash?: boolean;
  showMintSuccess?: boolean;
  showTransactionError?: boolean;
};

type SbtPageActionsTransactionState = {
  lastBurnTxHash?: unknown;
  lastMintTxHash?: unknown;
  transactionHash?: unknown;
};

export type SbtPageActionFeedbackLabels = {
  burnLabel: string;
  burnedLowerLabel: string;
  mintLabel: string;
  mintedLowerLabel: string;
  sbtLabel: string;
};

export type SbtPageActionFeedbackDisplayDescriptor = {
  burnSuccess: SbtPageActionSuccessFeedbackDisplay;
  mintSuccess: SbtPageActionSuccessFeedbackDisplay;
  transactionError: SbtPageActionErrorFeedbackDisplay;
};

const buildTransactionLink = ({
  getExplorerLink,
  hash,
  show,
}: {
  getExplorerLink: (hash: unknown) => string;
  hash: unknown;
  show?: boolean;
}) => ({
  href: show ? getExplorerLink(hash) : '',
  text: show ? getShortenedTransactionHash(hash) : '',
});

export const resolveSbtPageActionFeedbackDisplayDescriptor = ({
  actionFeedbackState,
  errorMessage,
  getExplorerLink,
  labels,
  transactionState = {},
}: {
  actionFeedbackState: SbtPageActionFeedbackState;
  errorMessage: React.ReactNode;
  getExplorerLink: (hash: unknown) => string;
  labels: SbtPageActionFeedbackLabels;
  transactionState?: SbtPageActionsTransactionState;
}): SbtPageActionFeedbackDisplayDescriptor => {
  const { lastBurnTxHash = '', lastMintTxHash = '', transactionHash = '' } = transactionState;
  const mintSuccess = {
    message: tr('{sbt} successfully {minted}!', { sbt: labels.sbtLabel, minted: labels.mintedLowerLabel }),
    show: actionFeedbackState.showMintSuccess,
    txLabel: tr('{mint} Tx Hash:', { mint: labels.mintLabel }),
    txLink: buildTransactionLink({
      getExplorerLink,
      hash: lastMintTxHash,
      show: actionFeedbackState.showMintSuccess,
    }),
  };
  const burnSuccess = {
    message: tr('{sbt} successfully {burned}!', { sbt: labels.sbtLabel, burned: labels.burnedLowerLabel }),
    show: actionFeedbackState.showBurnSuccess,
    txLabel: tr('{burn} Tx Hash:', { burn: labels.burnLabel }),
    txLink: buildTransactionLink({
      getExplorerLink,
      hash: lastBurnTxHash,
      show: actionFeedbackState.showBurnSuccess,
    }),
  };
  const errorTxLink = actionFeedbackState.showErrorTransactionHash
    ? buildTransactionLink({
        getExplorerLink,
        hash: transactionHash,
        show: true,
      })
    : null;

  return {
    burnSuccess,
    mintSuccess,
    transactionError: {
      errorMessage,
      show: actionFeedbackState.showTransactionError,
      txLink: errorTxLink,
    },
  };
};
