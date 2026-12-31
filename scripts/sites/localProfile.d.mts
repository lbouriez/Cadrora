import type { SiteManifest, buildMetadata } from './loadProfile.mjs';
interface LocalProfile {
  profile: SiteManifest;
  metadata: ReturnType<typeof buildMetadata>;
  path: string;
  vars: Record<string, string>;
}
export function previewProfile(environment: NodeJS.ProcessEnv, preview?: boolean): Promise<LocalProfile>;
export function prepareLocalProfile(local: LocalProfile): Promise<boolean>;
