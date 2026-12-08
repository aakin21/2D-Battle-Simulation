// Stands in for the Agent SDK in tests: no request here may reach a real model.
export function query(): never {
  throw new Error('the Agent SDK must not be called in tests');
}
export type Query = never;
export type SDKUserMessage = never;
