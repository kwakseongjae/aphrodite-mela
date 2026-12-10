/** Types for the MCP wire parser used by tests holding replies to the adapter contract. */
export declare function parse(text: string, checked?: boolean): unknown;
export declare function validateScalars(text: string): void;
export declare function fitsTree(text: string, structureLimit?: number): boolean;
export declare function decode(bytes: Uint8Array): string;
