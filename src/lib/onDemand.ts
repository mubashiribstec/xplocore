const KEY = 'xplocore:fetched-again';

/**
 * Loads a part of the software when it is needed. After an update the files of
 * the old version are gone from the server; whoever still has the old page open
 * then gets the new one by itself. Only once, so a real fault cannot loop.
 */
export const onDemand = <T>(load: () => Promise<T>) => (): Promise<T> => load().catch(e => {
  const last = Number(sessionStorage.getItem(KEY)) || 0;
  if (!navigator.onLine || Date.now() - last < 60_000) throw e;
  sessionStorage.setItem(KEY, String(Date.now()));
  window.location.reload();
  return new Promise<T>(() => {});                       // keep showing "loading" until the new page is there
});
/** Did a file of the software fail to load (no connection, or an update in between)? */
export const isLoadError = (e: Error) => /dynamically imported module|importing a module script|unable to preload/i.test(e.message);
