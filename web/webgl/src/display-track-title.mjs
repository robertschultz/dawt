export function displayTrackTitle(title = '') {
  const bracketedGroup = /\(([^()[\]]+)\)|\[([^()[\]]+)\]/g;
  const featuredCredit = /^(?:feat\.?|ft\.?|featuring)\s+\S/i;
  let previousCredit;
  let previousEnd = 0;
  let removedThrough = 0;
  let displayed = '';

  for (const match of title.matchAll(bracketedGroup)) {
    const credit = (match[1] || match[2]).trim();
    if (!featuredCredit.test(credit)) continue;
    const isRepeat = credit === previousCredit && /^\s*$/.test(title.slice(previousEnd, match.index));
    if (isRepeat) {
      displayed += title.slice(removedThrough, previousEnd);
      removedThrough = match.index + match[0].length;
    }
    previousCredit = credit;
    previousEnd = match.index + match[0].length;
  }

  return displayed + title.slice(removedThrough);
}
