import { toStr } from './stringCoercion.js';

// The one list of a session's admins: the creator (`adminAddress`), the co-admins (`adminAddresses`,
// `admin.addresses`) and anyone a role map names `admin`. Every admin is a full admin: each admin check
// reads this list, and `validateAdmin` adds the wearer of the session's Hats admin hat. Narrower powers,
// such as `resultsAdminAddresses`, are separate lists.

const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

// Addresses in a config entry: one address, a list, or an object's `addresses` and `members`, at any depth.
const listAddresses = (value) => {
  if (Array.isArray(value)) return value.flatMap(listAddresses);
  if (isObj(value)) return [...listAddresses(value.addresses || []), ...listAddresses(value.members || [])];
  const address = toStr(value).trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(address) ? [address] : [];
};

/**
 * The lowercase addresses a session's config gives `role`, the creator first for `admin`. A key made from a
 * person's sign-in acts as that account, never as an admin, so for such a key (`agentKey`) no one holds `admin`.
 */
export const resolveRoleAddressSet = ({ config, role, agentKey = false }) => {
  const normalizedRole = toStr(role).trim().toLowerCase() || 'admin';
  const addresses = new Set();
  if (normalizedRole === 'admin' && agentKey) return addresses;
  if (normalizedRole === 'admin') {
    listAddresses(config?.adminAddress).forEach((address) => addresses.add(address));
    listAddresses(config?.adminAddresses).forEach((address) => addresses.add(address));
    listAddresses(config?.admin?.addresses).forEach((address) => addresses.add(address));
  }
  [config?.workerRoles, config?.roles, config?.authorization?.roles]
    .filter(isObj)
    .forEach((roles) => listAddresses(roles[normalizedRole]).forEach((address) => addresses.add(address)));
  return addresses;
};

export const resolveSessionAdminAddresses = (config, { agentKey = false } = {}) =>
  resolveRoleAddressSet({ config, role: 'admin', agentKey });

/** Whether `address` is on the session's admin list. */
export const isListedSessionAdmin = (config, address) =>
  resolveSessionAdminAddresses(config).has(toStr(address).trim().toLowerCase());
