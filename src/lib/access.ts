/** The same rule as on the server: some permissions include others (see IMPLIES in server/authz/permissions.js). */
type Implies = Record<string, string[]>;
const included = (implies: Implies, key: string, seen = new Set<string>()): Set<string> => {
  if (!seen.has(key)) { seen.add(key); (implies[key] || []).forEach(k => included(implies, k, seen)); }
  return seen;
};
/** Switch a permission on, with everything it needs. */
export const switchOn = (implies: Implies, have: string[], key: string) => Array.from(new Set([...have, ...included(implies, key)]));
/** Switch a permission off, with everything that needs it. */
export const switchOff = (implies: Implies, have: string[], key: string) => have.filter(k => !included(implies, k).has(key));
