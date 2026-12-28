export type Connection = { id: string; provider: string; name: string };
export type ProviderState = {
  completed: boolean;
  secure: boolean;
  providers: { id: string; name: string }[];
  connections: Connection[];
};

type Result = Promise<{ data: ProviderState } | { error: string }>;
export interface ProviderAPI {
  state(): Result;
  finish(): Result;
  openKeys(provider: string): Result;
  save(input: { id?: string; provider: string; name: string; key: string }): Result;
  test(id: string): Result;
  remove(id: string): Result;
}
