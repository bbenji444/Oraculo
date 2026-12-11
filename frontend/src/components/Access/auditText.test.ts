import { describe, expect, it } from 'vitest';

import type { AuditEvent } from '../../services/access';
import { AUDIT_GROUPS, describeAudit } from './auditText';

const PEOPLE = [
  { id: 1, username: 'benji', display_name: 'Benjamín' },
  { id: 2, username: 'pepe', display_name: 'Pepe López' },
];

function event(
  action: string,
  details: Record<string, unknown> = {},
  more: Partial<AuditEvent> = {},
): AuditEvent {
  return {
    id: 1,
    created_at: '2026-11-11T18:00:00Z',
    actor: 'benji',
    actor_name: 'Benjamín',
    action,
    entity_type: action.split('.')[0] ?? '',
    entity_id: '2',
    details,
    ip: '10.244.0.7',
    ...more,
  };
}

describe('frases de la bitácora', () => {
  it('es el único lugar donde se ve lo que costó una búsqueda', () => {
    // Benji, 11/12/2026: el costo de la IA solo para superusuarios, en la bitácora.
    const line = describeAudit(
      event('search.finished', {
        notas: 31,
        desde: '2026-12-05',
        hasta: '2026-12-11',
        creditos: 1,
        costo_ia_usd: 0.042,
      }),
      PEOPLE,
    );

    expect(line.extra).toBe('31 notas · 2026-12-05 a 2026-12-11 · 1 crédito · IA 0.0420 USD');
    expect(
      describeAudit(
        event('concept.terms_suggested', { frases: ['a', 'b'], costo_usd: 0.00026 }),
        PEOPLE,
      ).extra,
    ).toBe('2 frases · IA 0.0003 USD');
  });

  it('dice quién vio la llave de quién, con la llave enmascarada y resaltada', () => {
    const line = describeAudit(
      event('access_key.revealed', { de: 'pepe', llave: 'orc_live_a1b2c3d4…' }),
      PEOPLE,
    );

    expect(line.text).toBe('Benjamín vio la llave de API de Pepe López');
    expect(line.extra).toBe('orc_live_a1b2c3d4…');
    expect(line.group).toBe('access');
    expect(line.alert).toBe(true);
  });

  it('distingue la llave de API de una llave de sistema', () => {
    expect(
      describeAudit(event('access_key.created', { para: 'pepe', etiqueta: 'Llave de API' }), PEOPLE)
        .text,
    ).toBe('Benjamín generó la llave de API de Pepe López');
    expect(
      describeAudit(event('access_key.created', { para: 'pepe', etiqueta: 'Laptop' }), PEOPLE).text,
    ).toBe('Benjamín creó una llave de sistema para Pepe López');
  });

  it('las entradas fallidas se resaltan y dicen el motivo', () => {
    const line = describeAudit(
      event('auth.login_failed', { motivo: 'contraseña' }, { actor: 'anonimo', actor_name: null }),
      PEOPLE,
    );

    expect(line).toMatchObject({ text: 'Entrada fallida', extra: 'contraseña', alert: true });
  });

  it('nombra a quien no es persona y a la persona editada por su id', () => {
    expect(
      describeAudit(
        event('user.password_reset', { username: 'pepe' }, { actor: 'consola', actor_name: null }),
        PEOPLE,
      ).text,
    ).toBe('La consola del servidor restableció la contraseña de Pepe López');
    expect(
      describeAudit(event('user.updated', { changes: { is_active: false } }), PEOPLE).text,
    ).toBe('Benjamín editó a Pepe López');
  });

  it('casos, conceptos y vínculos usan su nombre', () => {
    expect(describeAudit(event('case.created', { after: { name: 'Fosa SLP' } }), PEOPLE).text).toBe(
      'Benjamín creó el caso «Fosa SLP»',
    );
    expect(describeAudit(event('case.viewed'), PEOPLE).text).toBe('Benjamín abrió un caso');
    expect(
      describeAudit(event('concept.deleted', { before: { name: 'Secuestro' } }), PEOPLE).text,
    ).toBe('Benjamín borró el concepto «Secuestro»');
    expect(
      describeAudit(
        event('relationship.confirmed', {
          entity_a: { label: 'FGR' },
          entity_b: { label: 'Sinaloa' },
        }),
        PEOPLE,
      ).text,
    ).toBe('Benjamín confirmó un vínculo entre «FGR» y «Sinaloa»');
  });

  it('la propuesta de frases dice qué se pidió y cuántas dio', () => {
    const asked = { descripcion: 'robo de autos en Jalisco', frases: ['roban autos', 'x'] };
    const ok = describeAudit(event('concept.terms_suggested', asked), PEOPLE);
    const failed = describeAudit(
      event('concept.terms_suggested', { ...asked, frases: undefined, error: 'sin frases útiles' }),
      PEOPLE,
    );

    expect(ok.text).toBe(
      'Benjamín pidió a la IA las frases de un concepto («robo de autos en Jalisco»)',
    );
    expect([ok.extra, ok.group, ok.alert]).toEqual(['2 frases', 'concepts', false]);
    expect([failed.extra, failed.alert]).toEqual(['sin frases útiles', true]);
  });

  it('una acción que no conoce se muestra tal cual, sin romperse', () => {
    const line = describeAudit(event('algo.nuevo'), PEOPLE);

    expect(line).toMatchObject({ text: 'Benjamín: algo.nuevo', group: 'other', alert: false });
  });

  it('el filtro trae «Todo» primero', () => {
    expect(AUDIT_GROUPS[0]).toEqual({ value: 'all', label: 'Todo' });
  });
});
