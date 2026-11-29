// A Worker-hosted group's admins, shared by the browser and the Session Worker.
// A group keeps them in `adminAddresses`. A group saved before groups had several
// keeps one `adminAddress`, which reads as a list of one.

import { GROUP_ADMINS_FIELD } from './workerSessionPublicConfig.mjs';

// The most admins a group may have.
export const WORKER_GROUP_ADMINS_MAX = 20;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A group's admins, in the order saved, each once whatever its letter case. */
export const readWorkerGroupAdminAddresses = (group) => {
  const saved = Array.isArray(group?.adminAddresses)
    ? group.adminAddresses
    : group?.adminAddress
      ? [group.adminAddress]
      : [];
  const seen = new Set();
  return saved.filter((address) => {
    if (typeof address !== 'string' || !ADDRESS.test(address) || seen.has(address.toLowerCase())) return false;
    seen.add(address.toLowerCase());
    return true;
  });
};

/** Whether `address` is one of the group's admins. */
export const isWorkerGroupAdmin = (group, address) => {
  const wanted = typeof address === 'string' ? address.trim().toLowerCase() : '';
  return !!wanted && readWorkerGroupAdminAddresses(group).some((admin) => admin.toLowerCase() === wanted);
};

/** Whether the session's Worker keeps several admins per group and lets them run their group. */
export const workerOffersGroupAdmins = (config) =>
  !!config && typeof config === 'object' && config[GROUP_ADMINS_FIELD] === true;
