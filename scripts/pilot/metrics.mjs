// The same bounded, language-independent fields are used for the form,
// a private JSON checkpoint, and the tests. No identity or free-form notes.
export function pilotModel() {
  const format = 'cadrora-pilot-3';
  const help = ['none', 'clarification', 'technical'];
  const followupStages = ['choices', 'addition', 'withdrawal'];
  const binary = ['yes', 'no'];
  const stages = ['none', 'auth', 'settings', 'upload', 'publish', 'link', 'unlock', ...followupStages, 'other'];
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
      help, followupHelp: [...help, 'unobserved'],
    },
  };
  const fields = Object.assign({}, ...Object.values(sections));
  const blank = () => Array.from({ length: 5 }, () => Object.fromEntries(Object.keys(fields).map((key) => [key, ''])));
  const valid = (range, value) => typeof range[0] === 'number'
    ? /^(0|[1-9]\d{0,4})$/u.test(value) && Number(value) >= range[0] && Number(value) <= range[1]
    : range.includes(value);
  const observed = (row, section) => Object.entries(sections[section]).every(([key, range]) => valid(range, row[key]));
  const deliveryRecorded = (row) => observed(row, 'setup') && observed(row, 'delivery') && observed(row, 'observation');
  const recallRecorded = (row) => observed(row, 'setup') && observed(row, 'recall');
  const demoRecorded = (row) => observed(row, 'setup') && observed(row, 'demo');
  // Three blanks are the protocol's interrupted exposure. A partial answer
  // still needs attention, but cannot change the recorded delivery.
  const complete = (row) => deliveryRecorded(row) && demoRecorded(row)
    && (recallRecorded(row) || Object.keys(sections.recall).every(key => row[key] === ''));
  const sectionsByName = Object.entries(sections);
  const accept = (rows) => {
    if (!Array.isArray(rows) || rows.length !== 5) return false;
    return rows.every((row) => row && typeof row === 'object' &&
      Object.keys(row).every((key) => Object.hasOwn(fields, key) || (key === 'previousHelp' && help.includes(row[key]))) &&
      (row.privacyStop !== 'yes' || row.verified === 'no') &&
      Object.entries(fields).every(([key, range]) => typeof row[key] === 'string' &&
        (!row[key] || valid(range, row[key]))));
  };
  const restore = (data) => {
    if (data?.format === format && accept(data.rows)) return data.rows;
    // Older sheets recorded one maximum for the entire trial. Preserve that
    // answer without assigning it to either side of first verification.
    if (!['cadrora-pilot-1', 'cadrora-pilot-2'].includes(data?.format)
      || !Array.isArray(data.rows) || data.rows.length !== 5) return null;
    const added = data.format === 'cadrora-pilot-1'
      ? ['privacyStop', 'configured', 'ownerChoices', 'fourth', 'withdrawn', 'requests', 'mismatches', 'stoppedAt'] : [];
    const previous = Object.keys(fields).filter((key) => key !== 'followupHelp' && !added.includes(key));
    if (data.rows.some((row) => !row || Object.keys(row).length !== previous.length
      || !previous.every((key) => Object.hasOwn(row, key))
      || (row.help !== '' && !help.includes(row.help)))) return null;
    const rows = data.rows.map((row) => ({
      ...row, ...Object.fromEntries(added.map((key) => [key, ''])),
      ...(row.help ? { previousHelp: row.help } : {}), help: '', followupHelp: '',
    }));
    return accept(rows) ? rows : null;
  };
  const count = (rows) => {
    const finished = rows.filter(deliveryRecorded);
    const exposures = rows.filter(recallRecorded);
    const demos = rows.filter(demoRecorded);
    const recalls = (row) => row.site === 'yes' && row.gallery === 'yes' && row.host === 'yes';
    const delivered = (row) => row.configured === 'yes' && row.verified === 'yes'
      && row.help !== 'technical' && row.privacyStop === 'no'
      && (row.stoppedAt === 'none' || followupStages.includes(row.stoppedAt));
    const fullCycle = (row) => delivered(row) && row.stoppedAt === 'none'
      && ['none', 'clarification'].includes(row.followupHelp)
      && ['ownerChoices', 'fourth', 'withdrawn'].every((key) => row[key] === 'yes');
    const sum = (key) => finished.reduce((total, row) => total + Number(row[key]), 0);
    const summary = {
      completed: finished.length,
      exposures: exposures.length, demos: demos.length,
      recall: exposures.filter(recalls).length,
      guide: demos.filter((row) => row.guide === 'yes').length,
      verified: finished.filter(delivered).length,
      helped: finished.filter((row) => row.help === 'technical').length,
      helpedAfter: finished.filter((row) => row.followupHelp === 'technical').length,
      privacyStops: rows.filter((row) => row.privacyStop === 'yes').length,
      cycles: finished.filter(fullCycle).length,
      requests: sum('requests'), mismatches: sum('mismatches'), errors: sum('errors'),
      median: finished.length === 5 ? finished.map((row) => Number(row.active)).sort((a, b) => a - b)[2] : null,
      waiting: finished.length === 5 ? finished.map((row) => Number(row.waiting)).sort((a, b) => a - b)[2] : null,
    };
    for (const key of ['openedGallery', 'photographer', 'prerequisites']) {
      summary[key] = demos.filter((row) => row[key] === 'yes').length;
    }
    const threshold = (group, n) => group.length < 5 ? 'pending' : n >= 4 ? 'met' : 'review';
    return { ...summary, comprehension: threshold(exposures, summary.recall),
      autonomy: summary.privacyStops > 0 ? 'review' : threshold(finished, summary.verified) };
  };
  return { format, sectionsByName, blank, accept, restore, complete, count };
}
