export type Verdict = 'pending' | 'running' | 'pass' | 'fail' | 'blocked';
export type RunStatus = 'running' | 'completed' | 'cancelled' | 'error';
export interface Assertion { id: string; text: string; hint?: string; source?: string }
export interface HarnessModule {
  id: string; title: string; subtitle: string; description: string;
  icon: 'tools' | 'permissions' | 'skills' | 'context';
  permissionMode: string; duration: string; assertions: Assertion[];
}
export interface AssertionResult extends Assertion {
  result: Verdict; reason?: string; evidenceIds: number[];
}
export interface LabEvent {
  id: number; at: string;
  type: 'lifecycle' | 'driver' | 'action' | 'screen' | 'file' | 'assertion' | 'error';
  title: string; text: string; assertionId?: string;
}
export interface TestRun {
  id: string; moduleId: string; moduleTitle: string; status: RunStatus;
  startedAt: string; endedAt?: string; workspace: string;
  results: AssertionResult[]; events: LabEvent[]; screen: string;
  error?: string; model: string; targetVersion: string;
  spec?: { caseId: string; description: string };
  execution?: { platform: string; host: string };
}
export interface Health {
  ready: boolean; cliAvailable: boolean; cliPath: string; cliVersion: string;
  auth: 'environment' | 'local-login'; platform: string; serverId: string;
  activeRunId?: string; error?: string;
}
export interface RunRequest { moduleId: string; assertionIds: string[]; customAssertions: string[]; model?: string; spec?: { caseId: string; description: string } }
export type RunUpdate = { run: TestRun };
