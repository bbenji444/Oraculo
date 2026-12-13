// @vitest-environment jsdom
/** Logo del medio: entra al cargar y, si el sitio no tiene, queda su inicial (ADR-0128). */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetMissingLogos } from '../../services/logos';
import { SourceLogo } from './SourceLogo';

const NOTE = {
  platform: 'news' as const,
  source_name: 'El Universal',
  source_domain: 'www.eluniversal.com.mx',
  url: 'https://www.eluniversal.com.mx/nota',
};

beforeEach(resetMissingLogos);
afterEach(cleanup);

describe('SourceLogo', () => {
  it('pide el logo del sitio y muestra la inicial mientras llega', () => {
    const { container } = render(<SourceLogo article={NOTE} />);
    const tile = container.querySelector('.source-logo');
    const img = container.querySelector('img');

    expect(tile?.textContent).toBe('E');
    expect(img?.getAttribute('src')).toBe('/api/v1/logos/eluniversal.com.mx');
    expect(tile?.hasAttribute('data-loaded')).toBe(false);

    if (img) fireEvent.load(img);
    expect(tile?.hasAttribute('data-loaded')).toBe(true);
  });

  it('si el sitio no tiene logo se queda la inicial y no lo vuelve a pedir', () => {
    const first = render(<SourceLogo article={NOTE} />);
    const img = first.container.querySelector('img');
    if (img) fireEvent.error(img);
    expect(first.container.querySelector('img')).toBeNull();
    first.unmount();

    const again = render(<SourceLogo article={NOTE} />);
    expect(again.container.querySelector('img')).toBeNull();
    expect(again.container.textContent).toBe('E');
  });

  it('en las redes no va: ya está la marca de la plataforma', () => {
    const { container } = render(
      <SourceLogo article={{ ...NOTE, platform: 'facebook', source_domain: 'facebook.com' }} />,
    );
    expect(container.querySelector('.source-logo')).toBeNull();
  });
});
