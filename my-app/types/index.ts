export interface TestResult {
  success: boolean;
  caseResults: CaseResult[];
  logs: string[];
  globalError?: string;
}

export interface CaseResult {
  id: string;
  success: boolean;
  message: string;
  actual: string;
  error?: string;
}
