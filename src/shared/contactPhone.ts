/**
 * Keep the public label intact. Only derive a link from one unambiguous number
 * in the existing free-text field. This does not verify a national numbering plan.
 */
export function contactPhoneHref(value: string | null): string | null {
  if (!value || value.length > 60) return null;
  const label = value.trim().replace(/[ \u00a0\u202f]+/gu, ' ');
  const extension = /(?:poste|ext(?:ension)?\.?|x|#|;ext=) *(\d{1,10})$/iu.exec(label);
  const main = extension ? label.slice(0, extension.index).trimEnd() : label;
  // A parenthesized trunk zero is omitted only directly after a country code.
  // Significant leading zeros elsewhere (e.g. an Italian area code) stay intact.
  const number = main.replace(/^00/u, '+').replace(/^(\+[1-9]\d{0,2}) ?\(0\) ?(?=\d)/u, '$1');
  if (number.includes('(0)')) return null;
  // Allow one optional area code in parentheses, with or without a prefix.
  const plain = number.replace(/^(\+?\d{1,3}[ .-]?)?\((\d{2,5})\) ?(?=\d)/u, '$1$2');
  if (!/^\+?\d+(?:[ .-]\d+)*$/u.test(plain)) return null;
  const digits = plain.replace(/[ .-]/gu, '');
  if (!/^(?:\+[1-9]\d{6,14}|\d{7,15})$/u.test(digits) || !/[1-9]/u.test(digits)) return null;
  return 'tel:' + digits + (extension ? ';ext=' + extension[1] : '');
}
