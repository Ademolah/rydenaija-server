// src/types/redlock/index.d.ts
declare module "redlock" {
  import { EventEmitter } from "node:events";

  export interface Settings {
    driftFactor?: number;
    retryCount?: number;
    retryDelay?: number;
    retryJitter?: number;
    automaticExtensionThreshold?: number;
  }

  export interface Lock {
    resources: string[];
    value: string;
    expiration: number;
    release(): Promise<unknown>;
    extend(ttl: number): Promise<Lock>;
  }

  export class ResourceLockedError extends Error {}
  export class ExecutionError extends Error {}

  export default class Redlock extends EventEmitter {
    constructor(clients: import("ioredis").Redis[], settings?: Settings);
    acquire(resources: string[], duration: number, settings?: Settings): Promise<Lock>;
    using<T>(
      resources: string[],
      duration: number,
      routine: (signal: AbortSignal) => Promise<T>
    ): Promise<T>;
    on(event: "error", listener: (error: unknown) => void): this;
    on(event: string | symbol, listener: (...args: unknown[]) => void): this;
  }
}
