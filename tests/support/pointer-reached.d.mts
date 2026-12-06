export declare const reportPointer: string;
export declare function pointerReached(move: (x: number, y: number) => Promise<unknown>, seen: () => Promise<number>, p: {x: number; y: number}, tries?: number): Promise<void>;
