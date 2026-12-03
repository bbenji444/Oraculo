/** La fila del menú en el celular deja a la vista la sección elegida. */
import { describe, expect, it } from 'vitest';

import { rowScrollFor } from './dockRow';

describe('rowScrollFor (la fila del celular, 02/12/2026)', () => {
  const row = { width: 300, scroll: 0 };

  it('si la elegida ya se ve, la fila no se mueve', () => {
    expect(rowScrollFor(row, { left: 100, width: 90 }, 12)).toBe(0);
  });

  it('si está cortada a la derecha, la fila se corre hasta verla con aire', () => {
    expect(rowScrollFor(row, { left: 320, width: 90 }, 12)).toBe(122);
  });

  it('si quedó a la izquierda, la fila regresa sin pasarse del principio', () => {
    expect(rowScrollFor({ width: 300, scroll: 200 }, { left: 150, width: 90 }, 12)).toBe(138);
    expect(rowScrollFor({ width: 300, scroll: 200 }, { left: 4, width: 90 }, 12)).toBe(0);
  });
});
