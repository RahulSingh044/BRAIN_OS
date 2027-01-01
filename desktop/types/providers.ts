export type Connection = { id: string; provider: string; name: string };
export type ModelChoice = { connectionId: string; model: string };
export type Assignments = Record<string, ModelChoice | null>;
export type ProviderKeyIssue = {
  connectionId: string;
  name: string;
  providerName: string;
  kind: "invalid_api_key" | "insufficient_credits";
};
export type ModelTask = {
  id: string;
  group: string;
  name: string;
  description: string;
  backgroundLabel?: string;
  providers: string[];
  choices: ModelChoice[];
};
export type ProviderState = {
  background: Record<string, boolean>;
  active: boolean;
  completed: boolean;
  modelsReviewed: boolean;
  tasks: ModelTask[];
  assignments: Assignments;
  secure: boolean;
  providers: { id: string; name: string }[];
  connections: Connection[];
  keyIssues: ProviderKeyIssue[];
};

type Result = Promise<{ data: ProviderState } | { error: string }>;
export interface ProviderAPI {
  state(): Result;
  finish(): Result;
  saveModels(assignments: Assignments, background: Record<string, boolean>): Result;
  openKeys(provider: string): Result;
  save(input: { id?: string; provider: string; name: string; key: string }): Result;
  test(id: string): Result;
  remove(id: string): Result;
  onKeyIssues(callback: (issues: ProviderKeyIssue[]) => void): () => void;
}
