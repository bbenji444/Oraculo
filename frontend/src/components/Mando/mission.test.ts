/** Lógica del Centro de mando (diseño 3): frase, horario, consultas y bitácora. */
import { describe, expect, it } from 'vitest';

import { type Search, subdivisionsOf } from '../../services/searches';
import {
  clockLabel,
  conceptsLabel,
  countdownLabel,
  elapsedLabel,
  isMandoMode,
  missionLabel,
  subdivisionsLabel,
  trackNames,
  missionLog,
  nextAutomaticRun,
  rangeConnector,
  rangeLabel,
  runLabel,
  recentLabel,
  recentMissions,
  shortConcept,
  sourcesLabel,
  spanDays,
  stageIndex,
  windowLabel,
} from './mission';

function search(overrides: Partial<Search> = {}): Search {
  return {
    search_id: 's1',
    status: 'completed',
    region_id: 14,
    region_code: '14',
    region_name: 'Jalisco',
    date_from: '2026-10-21',
    date_to: '2026-10-27',
    concepts: [{ id: 13, name: 'Fiscalía General de la República' }],
    progress: {},
    queries_planned: 4,
    credits_estimated: 0,
    credits_used: 0,
    llm_tokens_in: 0,
    llm_tokens_out: 0,
    llm_cost_usd: 0,
    results_count: 40,
    error_summary: null,
    created_at: '2026-10-27T18:00:00Z',
    started_at: '2026-10-27T18:00:00Z',
    finished_at: null,
    trigger: 'manual',
    scheduled_for: null,
    ...overrides,
  };
}

describe('isMandoMode', () => {
  it('es el diseño principal; ?clasico vuelve al de columna', () => {
    expect(isMandoMode('')).toBe(true);
    expect(isMandoMode('?mando')).toBe(true);
    expect(isMandoMode('?depurar')).toBe(true);
    expect(isMandoMode('?clasico')).toBe(false);
    expect(isMandoMode('?depurar&clasico')).toBe(false);
  });
});

describe('frase de la consulta', () => {
  it('usa la sigla de los conceptos largos', () => {
    expect(shortConcept('Fiscalía General de la República')).toBe('FGR');
    expect(shortConcept('Extorsión')).toBe('Extorsión');
  });

  it('junta los conceptos como se dicen', () => {
    expect(conceptsLabel([])).toBe('búsqueda general');
    expect(conceptsLabel(['Extorsión'])).toBe('Extorsión');
    expect(conceptsLabel(['Extorsión', 'Robo'])).toBe('Extorsión y Robo');
    expect(conceptsLabel(['Extorsión', 'Robo', 'Fraude'])).toBe('Extorsión y 2 más');
  });

  it('dice el rango de fechas', () => {
    expect(rangeLabel({ kind: 'today' })).toBe('hoy');
    expect(rangeLabel({ kind: '7' })).toBe('los últimos 7 días');
    expect(rangeLabel({ kind: '30' })).toBe('los últimos 30 días');
    expect(rangeLabel({ kind: 'custom', from: '2026-10-10', to: '2026-10-17' })).toBe(
      '10 – 17 oct 2026',
    );
    expect(rangeLabel({ kind: 'custom' })).toBe('fechas por elegir');
  });

  it('une el rango con la palabra que le toca', () => {
    expect(rangeConnector({ kind: 'today' })).toBe('');
    expect(rangeConnector({ kind: '7' })).toBe('durante');
    expect(rangeConnector({ kind: 'custom' })).toBe('en el periodo');
  });

  it('cuenta las fuentes sin decir cuáles son de pago (Benji, 11/12/2026)', () => {
    expect(sourcesLabel([])).toBe('ninguna fuente');
    expect(sourcesLabel(['indice_local'])).toBe('1 fuente');
    expect(sourcesLabel(['google_news_rss', 'searchapi'])).toBe('2 fuentes');
  });
});

describe('corridas automáticas y relojes', () => {
  it('encuentra la siguiente corrida en la Ciudad de México (UTC−6)', () => {
    // 13:00 en CDMX: faltan 2 h para la de las 15:00.
    expect(nextAutomaticRun(new Date('2026-10-27T19:00:00Z'))).toEqual({
      time: '15:00',
      seconds: 7200,
    });
    // 23:30 en CDMX: la siguiente es la de las 07:00 del día siguiente (7 h 30 min).
    expect(nextAutomaticRun(new Date('2026-10-28T05:30:00Z'))).toEqual({
      time: '07:00',
      seconds: 27000,
    });
    // 06:59:30: faltan 30 s para la de las 07:00.
    expect(nextAutomaticRun(new Date('2026-10-27T12:59:30Z'))).toEqual({
      time: '07:00',
      seconds: 30,
    });
  });

  it('usa el horario único del servidor cuando ya llegó (ADR-0040)', () => {
    // 18:00 en CDMX; el administrador agregó las 19:00.
    const upcoming = ['2026-10-27T19:00:00-06:00', '2026-10-27T23:00:00-06:00'];
    expect(nextAutomaticRun(new Date('2026-10-28T00:00:00Z'), upcoming)).toEqual({
      time: '19:00',
      seconds: 3600,
    });
  });

  it('dice cuánto falta en corto', () => {
    expect(countdownLabel(6120)).toBe('1 h 42 min');
    expect(countdownLabel(600)).toBe('10 min');
    expect(countdownLabel(45)).toBe('menos de 1 min');
  });

  it('marca la hora de la Ciudad de México y el cronómetro', () => {
    expect(clockLabel(new Date('2026-10-27T19:42:05Z'))).toBe('13:42:05');
    expect(elapsedLabel('2026-10-27T19:00:00Z', new Date('2026-10-27T19:01:05Z'))).toBe('01:05');
    expect(elapsedLabel(null, new Date())).toBe('00:00');
  });
});

describe('consultas recientes', () => {
  it('arma la ficha de la corrida automática con su hora de la Ciudad de México', () => {
    // Las de antes de la ventana por horas dicen cuántas notas trajeron.
    expect(runLabel({ scheduled_for: '2026-10-27T13:00:00Z', results_count: 305 })).toBe(
      'Corrida de las 07:00 · 305 notas',
    );
    expect(runLabel({ scheduled_for: null, results_count: 3 })).toBe('Corrida · 3 notas');
  });

  it('cuenta los días de la búsqueda y arma la ficha', () => {
    expect(spanDays('2026-10-21', '2026-10-27')).toBe(7);
    expect(missionLabel(search())).toBe('FGR · Jalisco · 7 días');
    expect(missionLabel(search({ date_from: '2026-10-27' }))).toBe('FGR · Jalisco · 1 día');
  });

  it('deja fuera las automáticas, las fallidas, las canceladas, las vacías y las repetidas', () => {
    const history = [
      search({ search_id: 'auto', trigger: 'automatic' }),
      search({ search_id: 'nueva' }),
      search({ search_id: 'repetida' }),
      search({ search_id: 'fallo', status: 'failed', region_id: 9 }),
      search({ search_id: 'cancelada', status: 'cancelled', region_id: 21 }),
      search({ search_id: 'vacia', results_count: 0, region_id: 15 }),
      search({ search_id: 'corriendo', status: 'running', region_id: 16 }),
      search({ search_id: 'otra', region_id: 9, region_name: 'CDMX' }),
      search({ search_id: 'tercera', region_id: 19 }),
      search({ search_id: 'sobra', region_id: 20 }),
    ];
    expect(recentMissions(history).map((s) => s.search_id)).toEqual(['nueva', 'otra', 'tercera']);
  });

  it('dos búsquedas rápidas del mismo texto salen una sola vez', () => {
    // Benji, 11/12/2026: «Tu búsqueda del 10 dic: DRSA en Mundo» salía dos
    // veces. Cada búsqueda rápida guarda su propio concepto oculto, con otro id.
    const history = [
      search({
        search_id: 'nueva',
        concepts: [{ id: 80, name: 'DATOS Y REDES DE SISTEMA ACOSTA' }],
      }),
      search({
        search_id: 'vieja',
        concepts: [{ id: 79, name: 'Datos y Redes de Sistema Acosta' }],
      }),
    ];
    expect(recentMissions(history).map((s) => s.search_id)).toEqual(['nueva']);
  });
});

describe('avance del barrido', () => {
  it('ubica la etapa en curso', () => {
    expect(stageIndex(search({ status: 'pending' }))).toBe(0);
    expect(stageIndex(search({ status: 'running', progress: { stage: 'enrich' } }))).toBe(4);
    expect(stageIndex(search({ status: 'completed' }))).toBe(8);
  });

  it('escribe la bitácora con los números que ya se conocen', () => {
    expect(missionLog(search({ status: 'pending' }))).toEqual([
      'En cola: el barrido arranca en un momento',
    ]);
    expect(missionLog(search({ status: 'running', progress: { stage: 'query' } }))).toEqual([
      'Preparando la búsqueda',
      'Buscando notas…',
    ]);
    expect(
      missionLog(
        search({
          status: 'running',
          progress: { stage: 'enrich', articles: 30, reused: 10, enriched: 5 },
        }),
      ),
    ).toEqual([
      'Preparando la búsqueda',
      'Notas encontradas: 30 (falta ver cuáles sirven)',
      'Leyendo el texto de las notas',
      'Analizando: 5 de 20 nuevas · 10 ya leídas antes',
    ]);
    const done = missionLog(
      search({ progress: { articles: 30, in_region: 25, out_of_region: 3, unlocated: 2 } }),
    );
    expect(done.slice(-2)).toEqual([
      '25 dentro · 3 fuera · 2 sin ubicar',
      'Barrido completo: 40 notas',
    ]);
  });
});

describe('ventana por horas de las corridas (28/10/2026)', () => {
  const night = { window_start: '2026-10-28T05:00:00Z', window_end: '2026-10-28T13:00:00Z' };
  const day = { window_start: '2026-10-28T13:00:00Z', window_end: '2026-10-28T21:00:00Z' };

  it('dice las horas que cubre, con el día', () => {
    expect(windowLabel(night)).toBe('27 oct 23:00 – 28 oct 07:00');
    expect(windowLabel(day)).toBe('28 oct, 07:00 – 15:00');
    expect(windowLabel({ window_start: null, window_end: null })).toBeNull();
  });

  it('la ficha de la corrida dice sus horas, no un total', () => {
    expect(runLabel({ scheduled_for: '2026-10-28T13:00:00Z', results_count: 357, ...night })).toBe(
      'Corrida de las 07:00 · 23:00 – 07:00',
    );
    expect(missionLabel(search(night))).toBe('FGR · Jalisco · 23:00 – 07:00');
  });

  it('una búsqueda anterior se nombra por su día, qué y dónde', () => {
    expect(recentLabel(search({ created_at: '2026-10-27T19:49:00Z' }))).toBe(
      'Tu búsqueda del 27 oct: FGR en Jalisco',
    );
    expect(
      recentLabel(
        search({
          created_at: '2026-10-24T20:15:00Z',
          concepts: [
            { id: 1, name: 'Balacera en Iztapalapa' },
            { id: 2, name: 'Balacera' },
            { id: 3, name: 'Jose Benjamin Oviedo Herrera' },
          ],
        }),
      ),
    ).toBe('Tu búsqueda del 24 oct: Balacera en Iztapalapa y 2 más en Jalisco');
  });
});

describe('FGR con subdivisiones (ADR-0038)', () => {
  const fgr = { name: 'Fiscalía General de la República', category_id: null };
  const homicidio = { name: 'Homicidio', category_id: 5 };

  it('pega las subdivisiones a la FGR y deja los temas como son', () => {
    expect(trackNames([fgr], [])).toEqual(['Fiscalía General de la República']);
    expect(trackNames([fgr, homicidio], ['Secuestro'])).toEqual(['FGR · Secuestro', 'Homicidio']);
  });

  it('nombra hasta dos subdivisiones y después las cuenta', () => {
    expect(subdivisionsLabel(['Homicidio', 'Secuestro'])).toBe('Homicidio y Secuestro');
    expect(subdivisionsLabel(['A', 'B', 'C'])).toBe('3 subdivisiones');
  });

  it('las subdivisiones de una búsqueda guardada, sin repetir', () => {
    expect(
      subdivisionsOf({
        concepts: [
          { id: 13, name: 'FGR', subdivision_ids: [5, 3] },
          { id: 2, name: 'Otro', subdivision_ids: [5] },
          { id: 21, name: 'Homicidio' },
        ],
      }),
    ).toEqual([5, 3]);
  });
});
