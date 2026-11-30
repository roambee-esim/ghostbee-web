// Type declarations for the vendored, byte-identical fastboot.js build (not part of upstream).
export declare class FastbootError extends Error {
  status: string;
  bootloaderMessage: string;
}
export declare class UsbError extends Error {}
export declare class TimeoutError extends Error {}
export declare class FastbootDevice {
  readonly isConnected: boolean;
  connect(): Promise<void>;
  getVariable(name: string): Promise<string | null>;
  runCommand(command: string): Promise<{ text: string; dataSize?: string }>;
  flashFactoryZip(
    blob: Blob,
    wipe: boolean,
    onReconnect: () => void,
    onProgress?: (action: string, item: string, progress: number) => void,
  ): Promise<void>;
}
export declare const USER_ACTION_MAP: Record<string, string>;
export declare function setDebugLevel(level: number): void;
export declare function configureZip(config: Record<string, unknown>): void;
