import { describe, expect, it } from 'vitest';
import { travelFeeCents } from './travel';

describe('travel fee', () => {
  it('is free in the listed towns, however they are typed', () => {
    for (const city of ['New Orleans', 'metairie', ' KENNER ', 'Luling, LA', 'Metairie Louisiana', 'NOLA', 'Gretna', 'harahan', 'Jefferson, LA', 'Destrehan']) {
      expect(travelFeeCents(city), city).toBe(0);
    }
  });

  it('is a flat $45 anywhere else', () => {
    for (const city of ['Slidell', 'Mandeville', 'Covington', 'Laplace']) {
      expect(travelFeeCents(city), city).toBe(4500);
    }
  });

  it('charges nothing before a town is entered', () => {
    expect(travelFeeCents('  ')).toBe(0);
  });
});
