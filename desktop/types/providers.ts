export type Connection = { id: string; provider: string; name: string };
export type ModelChoice = { connectionId: string; model: string };
export type Assignments = Record<string, ModelChoice | null>;
export type ModelTask = {
  id: string;
  group: string;
  name: string;
  description: string;
  providers: string[];
  choices: ModelChoice[];
};
export type ProviderState = {
  completed: boolean;
  modelsReviewed: boolean;
  tasks: ModelTask[];
  assignments: Assignments;
  secure: boolean;
  providers: { id: string; name: string }[];
  connections: Connection[];
};

type Result = Promise<{ data: ProviderState } | { error: string }>;
export interface ProviderAPI {
  state(): Result;
  finish(): Result;
  saveModels(assignments: Assignments): Result;
  openKeys(provider: string): Result;
  save(input: { id?: string; provider: string; name: string; key: string }): Result;
  test(id: string): Result;
  remove(id: string): Result;
}
