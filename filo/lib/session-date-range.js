export function parseStartedAtRange(from, to) {
  const startedAt = {};
  for (const [parameter, operator, value] of [
    ['from', '$gte', from],
    ['to', '$lte', to],
  ]) {
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value || Number.isNaN(Date.parse(value))) {
      return { error: `Enter a valid ${parameter} date and time.` };
    }
    startedAt[operator] = new Date(value);
  }
  if (startedAt.$gte && startedAt.$lte && startedAt.$gte > startedAt.$lte) {
    return { error: 'The start date and time must be before the end date and time.' };
  }
  return { startedAt };
}
