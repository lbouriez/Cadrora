// The same bounded, language-independent fields are used for the form,
// a private JSON checkpoint, and the tests. No identity or free-form notes.
export function pilotModel() {
  const binary = ['yes', 'no'];
  const stages = ['none', 'auth', 'settings', 'upload', 'publish', 'link', 'unlock', 'choices', 'addition', 'withdrawal', 'other'];
  const milestone = ['yes', 'no', 'unobserved'];
  const sections = {
    setup: { consent: ['yes'], isolated: ['yes'], language: ['fr', 'en'], device: ['desktop', 'mobile'] },
    recall: { site: binary, gallery: binary, host: binary },
    demo: { openedGallery: binary, photographer: binary, prerequisites: binary, guide: binary },
    delivery: {
      privacyStop: ['no', 'yes'], configured: milestone, verified: binary,
      ownerChoices: milestone, fourth: milestone, withdrawn: milestone,
    },
    observation: {
      active: [1, 86_400], waiting: [0, 86_400], errors: [0, 999],
      requests: [0, 999], mismatches: [0, 999], blocker: stages, stoppedAt: stages,
      help: ['none', 'clarification', 'technical'],
    },
  };
  const fields = Object.assign({}, ...Object.values(sections));
  const blank = () => Array.from({ length: 5 }, () => Object.fromEntries(Object.keys(fields).map((key) => [key, ''])));
  const valid = (range, value) => typeof range[0] === 'number'
    ? /^(0|[1-9]\d{0,4})$/u.test(value) && Number(value) >= range[0] && Number(value) <= range[1]
    : range.includes(value);
  const complete = (row) => Object.entries(fields).every(([key, range]) => valid(range, row[key]));
  const sectionsByName = Object.entries(sections);
  const accept = (rows) => {
    if (!Array.isArray(rows) || rows.length !== 5) return false;
    return rows.every((row) => row && typeof row === 'object' && Object.keys(row).length === Object.keys(fields).length &&
      (row.privacyStop !== 'yes' || row.verified === 'no') &&
      Object.entries(fields).every(([key, range]) => typeof row[key] === 'string' &&
        (!row[key] || valid(range, row[key]))));
  };
  const restore = (data) => {
    if (data?.format === 'cadrora-pilot-2' && accept(data.rows)) return data.rows;
    // Reopen an earlier private checkpoint without inferring any new observations.
    if (data?.format !== 'cadrora-pilot-1' || !Array.isArray(data.rows) || data.rows.length !== 5) return null;
    const extra = ['privacyStop', 'configured', 'ownerChoices', 'fourth', 'withdrawn', 'requests', 'mismatches', 'stoppedAt'];
    const rows = data.rows.map((row) => ({ ...row, ...Object.fromEntries(extra.map((key) => [key, ''])) }));
    if (!accept(rows) || data.rows.some((row) => extra.some((key) => Object.hasOwn(row, key)))) return null;
    return rows;
  };
  const count = (rows) => {
    const finished = rows.filter(complete);
    const recalls = (row) => row.site === 'yes' && row.gallery === 'yes' && row.host === 'yes';
    const delivered = (row) => row.verified === 'yes' && row.help !== 'technical' && row.privacyStop === 'no';
    const fullCycle = (row) => delivered(row) && row.stoppedAt === 'none' &&
      ['configured', 'ownerChoices', 'fourth', 'withdrawn'].every((key) => row[key] === 'yes');
    const sum = (key) => finished.reduce((total, row) => total + Number(row[key]), 0);
    const summary = {
      completed: finished.length,
      recall: finished.filter(recalls).length,
      guide: finished.filter((row) => row.guide === 'yes').length,
      verified: finished.filter(delivered).length,
      helped: finished.filter((row) => row.help === 'technical').length,
      privacyStops: rows.filter((row) => row.privacyStop === 'yes').length,
      cycles: finished.filter(fullCycle).length,
      requests: sum('requests'), mismatches: sum('mismatches'), errors: sum('errors'),
      median: finished.length === 5 ? finished.map((row) => Number(row.active)).sort((a, b) => a - b)[2] : null,
      waiting: finished.length === 5 ? finished.map((row) => Number(row.waiting)).sort((a, b) => a - b)[2] : null,
    };
    for (const key of ['openedGallery', 'photographer', 'prerequisites']) {
      summary[key] = finished.filter((row) => row[key] === 'yes').length;
    }
    const threshold = (n) => finished.length < 5 ? 'pending' : n >= 4 ? 'met' : 'review';
    return { ...summary, comprehension: threshold(summary.recall), autonomy: summary.privacyStops > 0 ? 'review' : threshold(summary.verified) };
  };
  return { sectionsByName, blank, accept, restore, complete, count };
}
