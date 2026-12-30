import type { DataScope, User } from '../types.ts';

export interface Session {
  user: User;
  permissions: string[];
  /** Parts of the software that are switched on. */
  features: string[];
  is_admin: boolean;
  scope: DataScope;
  asset_scope: 'ALL' | 'DEPARTMENT' | 'SELF';
  departments: string[];
  role: { id: string; label: string; color: string };
  must_change_password: boolean;
  password_expired: boolean;
  two_factor: boolean;
  must_set_up_two_factor: boolean;
}

let current: Session | null = null;

/** Set by App whenever the session is loaded or refreshed. */
export const setSession = (s: Session | null) => { current = s; };
export const getSession = () => current;

/** True when the signed-in person has the permission (or any of a list). */
export const can = (perm: string | string[] | null | undefined): boolean => {
  if (!current) return false;
  if (!perm) return true;
  return Array.isArray(perm) ? perm.some(p => current!.permissions.includes(p)) : current.permissions.includes(perm);
};
export const isAdmin = () => !!current?.is_admin;
/** Is this part of the software switched on? */
export const feature = (key?: string): boolean => !key || !!current?.features.includes(key);

/** True when the role can see other people's HR rows (not just its own). */
export const seesOthers = (): boolean => !!current && current.scope !== 'SELF';
