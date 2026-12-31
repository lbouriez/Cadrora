import { createHash } from 'node:crypto';

// Secret values are never returned by GitHub. Compare each local fingerprint
// and each remote update time independently, even during token replacement.
export function fingerprints(secrets) {
  return Object.fromEntries(Object.entries(secrets).map(([name, value]) => [
    name, createHash('sha256').update(JSON.stringify([name, value])).digest('hex'),
  ]));
}

function secretDates(list, secrets) {
  const dates = {};
  for (const item of list) {
    if (!Object.hasOwn(secrets, item.name)) continue;
    if (Object.hasOwn(dates, item.name) || typeof item.updated_at !== 'string' || !Number.isFinite(Date.parse(item.updated_at))) {
      throw new Error('githubSecretsChanged');
    }
    dates[item.name] = item.updated_at;
  }
  return dates;
}

export function planSecrets(state, credentials, list) {
  const { secrets, signature } = credentials;
  const desired = fingerprints(secrets);
  const dates = secretDates(list, secrets);
  for (const name of Object.keys(secrets)) {
    if (state.secretDates?.[name] !== dates[name]) throw new Error('githubSecretsChanged');
  }
  // Upgrade the old aggregate checkpoint only if the original set matches.
  // A changed aggregate cannot tell which key the owner intended to rotate.
  if (state.secretSignature && !state.fingerprints) {
    if (state.secretSignature !== signature) throw new Error('githubLegacyKeys');
    state.fingerprints = desired;
  }
  const changed = Object.keys(secrets).filter((name) => state.fingerprints?.[name] !== desired[name] || !dates[name]);
  if (changed.some((name) => dates[name] && (name === 'ADMIN_SECRET_HASH' || name === 'AUTH_PEPPER'))) {
    throw new Error('githubAdminChanged');
  }
  if (state.pendingSecret && desired[state.pendingSecret.name] !== state.pendingSecret.signature) {
    throw new Error('githubSecretsChanged');
  }
  return { changed, desired };
}

export function writeSecrets({ state, credentials, list, read, write, save, complete }) {
  const { changed, desired } = planSecrets(state, credentials, list);
  state.fingerprints ??= {};
  state.secretDates ??= {};
  for (const name of changed) {
    planSecrets(state, credentials, read());
    // A lost receipt cannot establish what GitHub stored. A timestamp change
    // without a matching checkpoint stops the next attempt for human review.
    state.pendingSecret = { name, signature: desired[name] };
    save();
    write(name, credentials.secrets[name]);
    const dates = secretDates(read(), credentials.secrets);
    if (!dates[name]) throw new Error('githubSettingsUnverified');
    state.secretDates[name] = dates[name];
    state.fingerprints[name] = desired[name];
    delete state.pendingSecret;
    complete('secret/' + name);
  }
  if (planSecrets(state, credentials, read()).changed.length) throw new Error('githubSettingsUnverified');
}
