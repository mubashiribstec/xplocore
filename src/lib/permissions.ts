import type { User } from '../types.ts';

export interface Session {
  user: User;
  permissions: string[];
  scope: 'ALL' | 'DEPARTMENT' | 'TEAM' | 'SELF';
  role: { id: string; label: string; color: string };
}

let current: Session | null = null;

/** Set by App whenever the session is loaded or refreshed. */
export const setSession = (s: Session | null) => { current = s; };
export const getSession = () => current;

/** True when the signed-in user's role grants the permission (or any of a list). */
export const can = (perm: string | string[] | null | undefined): boolean => {
  if (!current) return false;
  if (!perm) return true;
  if (current.permissions.includes('*')) return true;
  return Array.isArray(perm) ? perm.some(p => current!.permissions.includes(p)) : current.permissions.includes(perm);
};

/** True when the role can see other people's HR rows (not just its own). */
export const seesOthers = (): boolean => !!current && current.scope !== 'SELF';
export const scopeLabel = (scope?: string) => ({
  ALL: 'Everyone', DEPARTMENT: 'Own department', TEAM: 'Own team', SELF: 'Self only'
} as Record<string, string>)[scope || 'SELF'] || scope || '';
