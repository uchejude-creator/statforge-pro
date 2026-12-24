"use client";

import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";

interface MockModeContextValue {
  mockMode: boolean;
  setMockMode: (enabled: boolean) => void;
  toggleMockMode: () => void;
}

const MockModeContext = createContext<MockModeContextValue>({
  mockMode: false,
  setMockMode: () => {},
  toggleMockMode: () => {},
});

const STORAGE_KEY = "statforge_mock_mode";
const CHANGE_EVENT = "statforge-mock-mode-change";

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

function getSnapshot(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function getServerSnapshot(): boolean {
  return false;
}

export function MockModeProvider({ children }: { children: ReactNode }) {
  const mockMode = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot
  );

  const setMockMode = useCallback((enabled: boolean) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(enabled));
      window.dispatchEvent(new Event(CHANGE_EVENT));
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleMockMode = useCallback(() => {
    setMockMode(!getSnapshot());
  }, [setMockMode]);

  return (
    <MockModeContext.Provider
      value={{ mockMode, setMockMode, toggleMockMode }}
    >
      {children}
    </MockModeContext.Provider>
  );
}

export function useMockMode() {
  return useContext(MockModeContext);
}
