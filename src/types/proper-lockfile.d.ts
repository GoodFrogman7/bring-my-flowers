declare module 'proper-lockfile' {
  export interface LockOptions {
    retries?: number;
    stale?: number;
    update?: number;
    realpath?: boolean;
    fs?: any;
    onCompromised?: (err: Error) => void;
  }

  export function lock(file: string, options?: LockOptions): Promise<() => Promise<void>>;
}

