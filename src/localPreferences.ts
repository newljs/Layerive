type DesktopStorage = {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
};

const desktop = (window as Window & { layeriveStorage?: DesktopStorage }).layeriveStorage;

export function storageGet(key: string) {
  try { return desktop ? desktop.get(key) : localStorage.getItem(key); }
  catch { return null; }
}

export function storageSet(key: string, value: string) {
  try {
    if (desktop) desktop.set(key, value);
    else localStorage.setItem(key, value);
  } catch { /* storage unavailable */ }
}

export function storageRemove(key: string) {
  try {
    if (desktop) desktop.remove(key);
    else localStorage.removeItem(key);
  } catch { /* storage unavailable */ }
}
