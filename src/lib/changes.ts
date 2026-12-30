const norm = (v: unknown) => (v === undefined || v === null || v === '' ? '' : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? '1' : '0') : String(v));

/**
 * Only the fields that differ from what was loaded. Two people editing the same
 * record then do not overwrite each other's changes.
 */
export const onlyChanges = <T extends Record<string, any>>(before: Record<string, any> | null | undefined, after: T): Partial<T> =>
  Object.fromEntries(Object.entries(after).filter(([k, v]) => {
    const old = before?.[k];
    // A checkbox arrives as true/false but may be stored as 1/0.
    return typeof v === 'boolean' ? norm(v) !== norm(!!Number(old ?? 0) || old === true) : norm(v) !== norm(old);
  })) as Partial<T>;
