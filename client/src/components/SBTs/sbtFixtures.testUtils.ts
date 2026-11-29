import type { ReactElement } from 'react';
import type { notify } from '../../utilities/ui/notify';

export { presentFixture, fixtureString } from '../../utilities/web3/web3.testUtils';
export { readCacheFixture } from '../../utilities/survey/survey.testUtils';

export type SbtTestElement = ReactElement<Record<string, unknown> & { children?: SbtTestTree }>;
export type SbtTestTree = SbtTestElement | string | number | boolean | null | undefined | SbtTestTree[];

type NotificationApi = typeof notify;
type NotificationFixture = Omit<NotificationApi, 'error' | 'warn'> & {
  [Key in 'error' | 'warn']: (
    ...args: Parameters<NotificationApi[Key]>
  ) => ReturnType<NotificationApi[Key]> | undefined;
};

// A muted toast mock returns no id. Spy on the same object and retain its real inputs.
export const notificationFixture = (api: NotificationApi): NotificationFixture => api;
