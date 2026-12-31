import { createHash } from 'node:crypto';

export const siteKeyVariable = 'VITE_TURNSTILE_SITE_KEY';
const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const credentialSignature = (desired, secrets) => fingerprint({ desired, secrets });

// The public Turnstile key is readable, so a lost write receipt can be
// reconciled exactly. A secret has only a timestamp and needs different rules.
export function planSiteKey(state, { desired, secrets, signature }, variables) {
  const variable = variables.find(({ name }) => name === siteKeyVariable);
  if (variable && (typeof variable.value !== 'string' || !/^[A-Za-z0-9_-]{10,100}$/u.test(variable.value))) {
    throw new Error('githubSiteKeyChanged');
  }
  const current = variable && fingerprint(variable.value);
  const requested = fingerprint(desired[siteKeyVariable]);
  if (state.pendingSiteKey && state.pendingSiteKey !== requested) throw new Error('githubSiteKeyChanged');

  if (!state.siteKeyFingerprint && state.secretSignature) {
    // Older checkpoints cover the site key only in the combined signature.
    // When the local key changed, require proof of the previous public value.
    if (!current) throw new Error('githubSiteKeyChanged');
    if (current !== requested && state.secretSignature !== credentialSignature({ ...desired, [siteKeyVariable]: variable.value }, secrets)) {
      throw new Error(signature === state.secretSignature ? 'githubSiteKeyChanged' : 'githubLegacyKeys');
    }
    state.siteKeyFingerprint = current;
  }
  if (current !== state.siteKeyFingerprint) {
    const initialMatch = !state.siteKeyFingerprint && current === requested;
    const confirmedWrite = state.pendingSiteKey === requested && current === requested;
    if (!initialMatch && !confirmedWrite) throw new Error('githubSiteKeyChanged');
  }
  if (current === requested) {
    state.siteKeyFingerprint = requested;
    delete state.pendingSiteKey;
  }
  return { changed: current !== requested, requested };
}

// Secret values are never returned by GitHub. Compare each local fingerprint
// and each remote update time independently, even during token replacement.
export function fingerprints(secrets) {
  return Object.fromEntries(Object.entries(secrets).map(([name, value]) => [
    name, fingerprint([name, value]),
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
    if (state.secretDates?.[name] !== dates[name] || (state.secretSignature && !dates[name])) {
      throw new Error('githubSecretsChanged');
    }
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
