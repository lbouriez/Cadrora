export function buildVersion(): {
  version: string;
  semver: string;
  buildNumber: number;
  display: string;
  commitSha: string;
  branch: string | null;
  commitDate: string;
  generatedAt: string;
};
