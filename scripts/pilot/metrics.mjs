// The same bounded, language-independent fields are used for the form,
// a private JSON checkpoint, and the tests. No identity or free-form notes.
export function pilotModel() {
  const binary = ['yes', 'no'];
  const sections = {
    setup: { consent: ['yes'], isolated: ['yes'], language: ['fr', 'en'], device: ['desktop', 'mobile'] },
    recall: { site: binary, gallery: binary, host: binary },
    demo: { openedGallery: binary, photographer: binary, prerequisites: binary, guide: binary },
    delivery: {
      active: [1, 86_400], waiting: [0, 86_400], errors: [0, 999],
      blocker: ['none', 'auth', 'settings', 'upload', 'publish', 'link', 'unlock', 'other'],
      help: ['none', 'clarification', 'technical'], verified: binary,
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
      Object.entries(fields).every(([key, range]) => typeof row[key] === 'string' &&
        (!row[key] || valid(range, row[key]))));
  };
  const count = (rows) => {
    const finished = rows.filter(complete);
    const recalls = (row) => row.site === 'yes' && row.gallery === 'yes' && row.host === 'yes';
    const delivered = (row) => row.verified === 'yes' && row.help !== 'technical';
    const summary = {
      completed: finished.length,
      recall: finished.filter(recalls).length,
      guide: finished.filter((row) => row.guide === 'yes').length,
      verified: finished.filter(delivered).length,
      helped: finished.filter((row) => row.help === 'technical').length,
      errors: finished.reduce((sum, row) => sum + Number(row.errors), 0),
      median: finished.length === 5 ? finished.map((row) => Number(row.active)).sort((a, b) => a - b)[2] : null,
      waiting: finished.length === 5 ? finished.map((row) => Number(row.waiting)).sort((a, b) => a - b)[2] : null,
    };
    for (const key of ['openedGallery', 'photographer', 'prerequisites']) {
      summary[key] = finished.filter((row) => row[key] === 'yes').length;
    }
    const threshold = (n) => finished.length < 5 ? 'pending' : n >= 4 ? 'met' : 'review';
    return { ...summary, comprehension: threshold(summary.recall), autonomy: threshold(summary.verified) };
  };
  return { sectionsByName, blank, accept, complete, count };
}
