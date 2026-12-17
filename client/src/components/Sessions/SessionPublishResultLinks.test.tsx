import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import SessionPublishResultLinks from './SessionPublishResultLinks';

const metadataDisplayState = {
  effectiveMetadataGatewayUrl: 'https://arweave.example.test/metadata-tx',
  effectiveMetadataTxId: 'metadata-tx',
  manualMetadataDisplayUri: '',
  metadataUri: 'ar://metadata-tx',
  metadataUriLabel: 'Metadata URI' as const,
  showArweaveTx: true,
  showManualMetadataUri: false,
  showMetadataUri: true,
};

describe('SessionPublishResultLinks', () => {
  it('holds back sharing until the question upload finishes', () => {
    const props = {
      adminUrl: '',
      adminUrlStatus: '',
      onCopyAdminUrl: jest.fn(),
      publishMetadataDisplayState: metadataDisplayState,
      publishedPendingSbtLinks: [],
      registerExplorerBaseUrl: '',
      registerTxs: [],
      status: '',
      sessionUrl: 'https://contextengine.sh/session/fair',
    };
    const view = render(<SessionPublishResultLinks {...props} questionsPending />);
    expect(screen.queryByTestId('ce-session-join')).toBeNull();
    expect(screen.queryByText(props.sessionUrl)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy join link' })).toBeNull();
    view.rerender(<SessionPublishResultLinks {...props} />);
    expect(screen.getByTestId('ce-session-join')).toBeInTheDocument();
  });

  it('keeps the full link if registration fails and shortens only after verified retry', async () => {
    const worker = 'https://ce-fair.team.workers.dev';
    const directory = { workerUrl: worker, slug: 'fair', sessionId: '0x' + 'ab'.repeat(16) };
    const full = 'https://contextengine.sh/session/fair?worker=' + encodeURIComponent(worker);
    const fullAdmin = 'https://contextengine.sh/admin?sessionSlug=fair&worker=' + encodeURIComponent(worker);
    const copyAdmin = jest.fn();
    const initial = global.fetch;
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ status: 503 })
      .mockResolvedValueOnce({
        status: 200,
        json: async () => ({ worker, sessionId: directory.sessionId }),
      });
    try {
      render(
        <SessionPublishResultLinks
          adminUrl={fullAdmin}
          adminUrlStatus=""
          onCopyAdminUrl={copyAdmin}
          publishMetadataDisplayState={metadataDisplayState}
          publishedPendingSbtLinks={[]}
          registerExplorerBaseUrl=""
          registerTxs={[]}
          sessionUrl={full}
          directory={directory}
          status=""
        />,
      );
      const retry = await screen.findByRole('button', { name: 'Retry' });
      expect(screen.getByText(full)).toHaveAttribute('href', full);
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_ADMIN_URL)).toHaveAttribute('href', fullAdmin);
      fireEvent.click(retry);
      const short = 'https://contextengine.sh/session/fair';
      expect(await screen.findByText(short)).toHaveAttribute('href', short);
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_ADMIN_URL)).toHaveAttribute('href', short + '/admin');
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_ADMIN_URL).nextElementSibling!);
      expect(copyAdmin).toHaveBeenCalledWith(short + '/admin');
      expect(global.fetch).toHaveBeenCalledTimes(2);
    } finally {
      global.fetch = initial;
    }
  });
  it('renders metadata, register, session, admin, pending SBT, and status links', () => {
    const onCopyAdminUrl = jest.fn();
    const onCreateAnotherSession = jest.fn();

    render(
      <SessionPublishResultLinks
        adminUrl="https://context.example.test/admin/readiness-session"
        adminUrlStatus="Admin URL copied."
        onCreateAnotherSession={onCreateAnotherSession}
        onCopyAdminUrl={onCopyAdminUrl}
        publishMetadataDisplayState={metadataDisplayState}
        publishedPendingSbtLinks={[
          {
            address: '0x00000000000000000000000000000000000000f1',
            href: 'https://context.example.test/sbt/0xf1',
            label: 'Access Badge',
          },
        ]}
        registerExplorerBaseUrl="https://optimism-sepolia.blockscout.com"
        registerTxs={[
          { action: 'createSession', hash: '0xregister1' },
          { action: 'setSessionFields', hash: '0xregister2' },
        ]}
        sessionUrl="https://context.example.test/session/readiness-session"
        status="Published session readiness-session."
      />,
    );

    expect(screen.getByText('Metadata URI:')).toBeInTheDocument();
    expect(screen.getByTestId(E2E_TESTIDS.WIZARD_METADATA_URI)).toHaveTextContent('ar://metadata-tx');
    expect(screen.getByRole('link', { name: 'https://arweave.example.test/metadata-tx' })).toHaveAttribute(
      'href',
      'https://arweave.example.test/metadata-tx',
    );
    expect(screen.getByText('Register txs:')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: 'https://optimism-sepolia.blockscout.com/tx/0xregister1',
      }),
    ).toHaveAttribute('href', 'https://optimism-sepolia.blockscout.com/tx/0xregister1');
    expect(
      screen.getByRole('link', {
        name: 'https://context.example.test/session/readiness-session',
      }),
    ).toHaveAttribute('href', 'https://context.example.test/session/readiness-session');
    expect(screen.getByTestId(E2E_TESTIDS.WIZARD_ADMIN_URL)).toHaveAttribute(
      'href',
      'https://context.example.test/admin/readiness-session',
    );
    expect(screen.getByRole('link', { name: 'Access Badge' })).toHaveAttribute(
      'href',
      'https://context.example.test/sbt/0xf1',
    );
    expect(screen.getByText('Admin URL copied.')).toBeInTheDocument();
    expect(screen.getByText('Published session readiness-session.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create another session' }));
    expect(onCreateAnotherSession).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopyAdminUrl).toHaveBeenCalledTimes(1);
  });

  it('renders manual metadata and raw register hashes when no explorer base is available', () => {
    const onCreateAnotherSession = jest.fn();
    render(
      <SessionPublishResultLinks
        adminUrl=""
        adminUrlStatus=""
        onCreateAnotherSession={onCreateAnotherSession}
        onCopyAdminUrl={jest.fn()}
        publishMetadataDisplayState={{
          ...metadataDisplayState,
          effectiveMetadataGatewayUrl: '',
          effectiveMetadataTxId: '',
          manualMetadataDisplayUri: 'ar://manual-tx',
          metadataUri: '',
          metadataUriLabel: '',
          showArweaveTx: false,
          showManualMetadataUri: true,
          showMetadataUri: false,
        }}
        publishedPendingSbtLinks={[]}
        registerExplorerBaseUrl=""
        registerTxs={[{ action: 'createSession', hash: '0xregister1' }]}
        sessionUrl=""
        status=""
      />,
    );

    expect(screen.getByText('Manual metadata URI:')).toBeInTheDocument();
    expect(screen.getByText('ar://manual-tx')).toBeInTheDocument();
    expect(screen.getByText('0xregister1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create another session' }));
    expect(onCreateAnotherSession).toHaveBeenCalledTimes(1);
  });

  it('makes a failed durable reset visible instead of leaving the button silently inert', () => {
    render(
      <SessionPublishResultLinks
        adminUrl=""
        adminUrlStatus=""
        onCreateAnotherSession={() => ({ ok: false, status: 'partial-failure' })}
        onCopyAdminUrl={jest.fn()}
        publishMetadataDisplayState={{
          ...metadataDisplayState,
          showArweaveTx: false,
          showMetadataUri: false,
        }}
        publishedPendingSbtLinks={[]}
        registerExplorerBaseUrl=""
        registerTxs={[]}
        sessionUrl=""
        status=""
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create another session' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not clear the completed session from this browser.');
  });
});
