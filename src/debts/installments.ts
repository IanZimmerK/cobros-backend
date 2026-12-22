import { ConflictException } from '@nestjs/common';

export function monthlyDate(first: Date, offset: number) {
  const date = new Date(first);
  date.setUTCMonth(first.getUTCMonth() + offset + 1, 0);
  date.setUTCDate(Math.min(first.getUTCDate(), date.getUTCDate()));
  return date;
}

// Reserve distinct transfer amounts close to the mean. Each pair
// absorbs its share of the remainder without changing the plan total.
export function splitCents(total: number, count: number, used: Set<number>) {
  const mean = total / count;
  const valid = (n: number) =>
    n > 0 && Math.abs(n - mean) <= 99 && !used.has(n);
  const amounts: number[] = [];
  const take = (n: number) => {
    amounts.push(n);
    used.add(n);
  };
  const conflict = () =>
    new ConflictException(
      'No hay suficientes importes únicos para este plan. Probá con menos cuotas.',
    );
  if (count % 2) {
    const middle = Array.from(
      { length: 199 },
      (_, i) => Math.floor(mean) - 99 + i,
    )
      .filter(valid)
      .sort((a, b) => Math.abs(a - mean) - Math.abs(b - mean))[0];
    if (!middle) throw conflict();
    take(middle);
  }
  let left = total - (amounts[0] ?? 0);
  while (amounts.length < count) {
    const pair = Math.round((2 * left) / (count - amounts.length));
    let low = Math.floor((pair - 1) / 2);
    while (low > 0 && low >= mean - 99 && (!valid(low) || !valid(pair - low)))
      low--;
    if (!valid(low) || !valid(pair - low)) throw conflict();
    take(low);
    take(pair - low);
    left -= pair;
  }
  return amounts.sort((a, b) => b - a);
}
