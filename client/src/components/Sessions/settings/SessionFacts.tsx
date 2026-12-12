/** @file SessionFacts.tsx: a session's settings in a few plain lines, in the words of their sections. */
import React, { useEffect, useMemo, useState } from 'react';

import { buildSessionSettingsDraft } from './sessionSettingsEdits';
import { summarizeAccess, summarizeHosting, summarizeResults } from '../setup/SetupPolicySections';
import { summarizeGroups, summarizeParticipation } from '../setup/SetupContentSections';
import { buildSessionWizardAdminUrl } from '../sessionWizardUrlSupport';
import {
  isSessionAdmin,
  listSessionAdmins,
  resolveSessionCapabilityProjection,
} from '../../../utilities/session/sessionCapabilityProjection';
import { readWorkerReleaseLabel } from '../../../domains/worker/workerRelease';
import { toStr } from '../../../utilities/shared/primitives.js';
import setupStyles from '../setup/SessionSetup.module.scss';
import styles from './SessionFacts.module.scss';
import { tr, trPlural } from '../../../utilities/i18n/translate';

export type SessionFact = { key: string; label: string; value: string };

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/**
 * The lines everyone sees about a session, from what the site already holds for them: the public settings (on
 * chain, the registry's metadata) and the Worker's release. A private session's Worker sends someone it doesn't
 * admit only what signing in needs, so only the lines that come from those settings show. A line with nothing to
 * say is left out.
 */
export const buildSessionFacts = (config: unknown, release = ''): SessionFact[] => {
  const draft = buildSessionSettingsDraft(config);
  const shell = !!asRecord(config).privateSession;
  const admins = listSessionAdmins(config);
  const others = admins.length - 1;
  // Where each answer may be encrypted on its own, "not encrypted" alone would mislead.
  const answersMayBeEncrypted =
    asRecord(asRecord(draft.sessionModeProfile).encryption).mode === 'none' &&
    asRecord(asRecord(config).responseFieldEncryption).mode === 'optional';
  const facts: SessionFact[] = [
    {
      key: 'admins',
      label: tr('Admins'),
      value: !admins.length
        ? ''
        : others
          ? trPlural(others, '{address} and {count} other', '{address} and {count} others', {
              address: shortAddress(admins[0].address),
              count: others,
            })
          : shortAddress(admins[0].address),
    },
    { key: 'hosting', label: tr('Runs on'), value: summarizeHosting(draft, release) },
    {
      key: 'access',
      label: tr('Access and identity'),
      value: [summarizeAccess(draft), answersMayBeEncrypted ? tr('each answer can be encrypted') : '']
        .filter(Boolean)
        .join(' · '),
    },
    { key: 'results', label: tr('Results visibility'), value: summarizeResults(draft) },
    { key: 'participation', label: tr('Participation'), value: shell ? '' : summarizeParticipation(draft) },
    { key: 'groups', label: tr('Groups'), value: shell ? '' : summarizeGroups(draft) },
  ];
  return facts.filter((fact) => fact.value);
};

/** What the person looking is to this session, in a few words; empty for anyone who is not an admin. */
export const describeSessionRole = (config: unknown, account: unknown): string => {
  const address = toStr(account).trim().toLowerCase();
  const role = address ? listSessionAdmins(config).find((admin) => admin.address.toLowerCase() === address)?.role : '';
  if (role === 'registry') return tr('You’re the registry admin.');
  if (role === 'original') return tr('You’re the original admin.');
  return role === 'full' ? tr('You’re a full admin.') : '';
};

/** The console's address for a session: an on-chain session's names no Worker, as the registry names it. */
export const buildSessionConsoleUrl = (sessionSlug: string, config: unknown): string =>
  buildSessionWizardAdminUrl({
    sessionSlug,
    workerOrigin: resolveSessionCapabilityProjection(config).isWorkerCanonical ? asRecord(config).corsWorkerUrl : '',
  });

/** The Worker's release, read once from its public capabilities; empty while unknown or for a session without one. */
export const useWorkerRelease = (sessionSlug: string, config: unknown, fetchImpl?: typeof fetch): string => {
  const workerOrigin = toStr(asRecord(config).corsWorkerUrl).trim();
  const [release, setRelease] = useState('');
  useEffect(() => {
    let stale = false;
    setRelease('');
    void readWorkerReleaseLabel(workerOrigin, sessionSlug, fetchImpl).then((found) => {
      if (!stale) setRelease(found);
    });
    return () => {
      stale = true;
    };
  }, [fetchImpl, sessionSlug, workerOrigin]);
  return release;
};

export const SessionFactsList = ({ facts }: { facts: SessionFact[] }) => (
  <dl className={styles.facts} data-testid="ce-session-facts">
    {facts.map((fact) => (
      <div key={fact.key} className={styles.fact} data-fact={fact.key}>
        <dt>{fact.label}</dt>
        <dd>{fact.value}</dd>
      </div>
    ))}
  </dl>
);

type CardProps = {
  sessionSlug: string;
  sessionConfig: unknown;
  account?: string;
  /** What the "?" by the title used to show: the session's description, or the page's own words without one. */
  description?: React.ReactNode;
  fetchImpl?: typeof fetch;
};

/** The card the "i" or the cog by a session's title opens. An admin's starts with their role and opens the console. */
export const SessionFactsCard = ({ sessionSlug, sessionConfig, account = '', description, fetchImpl }: CardProps) => {
  const release = useWorkerRelease(sessionSlug, sessionConfig, fetchImpl);
  const facts = useMemo(() => buildSessionFacts(sessionConfig, release), [release, sessionConfig]);
  const role = describeSessionRole(sessionConfig, account);
  return (
    <div className={styles.card}>
      {role ? <p className={styles.role}>{role}</p> : null}
      {description ? <p className={styles.description}>{description}</p> : null}
      <SessionFactsList facts={facts} />
      {isSessionAdmin(sessionConfig, account) ? (
        <div className={styles.actions}>
          <a
            data-app-link
            data-ce-control-appearance="raised"
            className={`${setupStyles.button} ${setupStyles.primaryButton}`}
            href={buildSessionConsoleUrl(sessionSlug, sessionConfig)}
            data-testid="ce-session-facts-console"
          >
            {tr('Open console')}
          </a>
        </div>
      ) : null}
    </div>
  );
};
