// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useCloseOnOutside } from './useCloseOnOutside';

function Card({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useCloseOnOutside(ref, open, onClose, '.abre');
  return (
    <div>
      <button type="button" className="abre">
        Abrir
      </button>
      <p>Globo</p>
      <div ref={ref}>
        <button type="button">Hoy</button>
      </div>
      <ul className="hud-menu">
        <li>Opción del menú</li>
      </ul>
    </div>
  );
}

describe('useCloseOnOutside', () => {
  afterEach(cleanup);

  it('cierra al tocar fuera, sin tener que darle al tache', () => {
    const onClose = vi.fn();
    render(<Card open onClose={onClose} />);

    fireEvent.pointerDown(screen.getByText('Globo'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('no cierra al tocar adentro, el botón que la abre o un menú en portal', () => {
    const onClose = vi.fn();
    render(<Card open onClose={onClose} />);

    fireEvent.pointerDown(screen.getByText('Hoy'));
    fireEvent.pointerDown(screen.getByText('Abrir'));
    fireEvent.pointerDown(screen.getByText('Opción del menú'));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('cerrada no escucha nada', () => {
    const onClose = vi.fn();
    render(<Card open={false} onClose={onClose} />);

    fireEvent.pointerDown(screen.getByText('Globo'));

    expect(onClose).not.toHaveBeenCalled();
  });
});
