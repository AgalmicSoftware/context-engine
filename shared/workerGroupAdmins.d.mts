export const WORKER_GROUP_ADMINS_MAX: number;
export function readWorkerGroupAdminAddresses(group: unknown): string[];
export function isWorkerGroupAdmin(group: unknown, address: unknown): boolean;
export function workerOffersGroupAdmins(config: unknown): boolean;
