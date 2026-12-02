export interface NativeEngineInfo {
  contract_version: number;
  policy_version: number;
  engine: string;
}

export interface NativePolicyModule {
  evaluatePolicy(requestJson: string): string;
  nativeEngineInfo(): string;
}

export declare function loadNativeEngine(): NativePolicyModule;
