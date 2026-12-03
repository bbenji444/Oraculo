import { beforeEach, describe, expect, it } from 'vitest';

import { quickSearchInput, searchInput, useExplorerStore } from './explorer';

const initial = useExplorerStore.getState();

beforeEach(() => {
  useExplorerStore.setState(initial, true);
});

describe('cuerpo de la búsqueda', () => {
  it('falta región o concepto: no hay búsqueda', () => {
    expect(searchInput({ regionId: null, conceptIds: [3], range: { kind: '7' } })).toBeNull();
    expect(searchInput({ regionId: 272, conceptIds: [], range: { kind: '7' } })).toBeNull();
  });

  it('rangos rápidos en días y conceptos ordenados', () => {
    expect(searchInput({ regionId: 272, conceptIds: [5, 3], range: { kind: '7' } })).toEqual({
      region_id: 272,
      concept_ids: [3, 5],
      days: 7,
    });
    expect(searchInput({ regionId: 272, conceptIds: [3], range: { kind: 'today' } })?.days).toBe(1);
    expect(searchInput({ regionId: 272, conceptIds: [3], range: { kind: '30' } })?.days).toBe(30);
  });

  it('las fuentes encendidas van en el cuerpo; sin ninguna no hay búsqueda (F12.2)', () => {
    const state = { regionId: 272, conceptIds: [3], range: { kind: '7' as const } };

    expect(searchInput(state, ['indice_local'])?.providers).toEqual(['indice_local']);
    expect(searchInput(state)).not.toHaveProperty('providers');
    expect(searchInput(state, [])).toBeNull();
  });

  it('reabrir una búsqueda trae sus fuentes', () => {
    useExplorerStore.getState().restoreSearch({
      searchId: 'b1',
      regionId: 272,
      conceptIds: [3],
      dateFrom: '2026-10-23',
      dateTo: '2026-10-24',
      providers: ['google_news_rss'],
    });

    expect(useExplorerStore.getState().sources).toEqual(['google_news_rss']);
  });

  it('solo cuentan como elegidas las fuentes que movió el analista (ADR-0115)', () => {
    expect(useExplorerStore.getState().sourcesChosen).toBe(false);
    useExplorerStore.getState().setSources(['google_news_rss', 'searchapi_web']);
    expect(useExplorerStore.getState().sourcesChosen).toBe(true);

    // Reabrir una búsqueda trae sus fuentes para ajustarla y no borra que el
    // analista ya eligió (revisión del 18/11/2026: antes volvía Google web).
    useExplorerStore.getState().restoreSearch({
      searchId: 'b1',
      regionId: 272,
      conceptIds: [3],
      dateFrom: '2026-10-23',
      dateTo: '2026-10-24',
      providers: ['google_news_rss', 'indice_local'],
    });
    expect(useExplorerStore.getState().sources).toEqual(['google_news_rss', 'indice_local']);
    expect(useExplorerStore.getState().sourcesChosen).toBe(true);
  });

  it('reabrir una búsqueda sin haber elegido no cuenta como elección', () => {
    useExplorerStore.setState({ sources: null, sourcesChosen: false });

    useExplorerStore.getState().restoreSearch({
      searchId: 'b2',
      regionId: 272,
      conceptIds: [3],
      dateFrom: '2026-10-23',
      dateTo: '2026-10-24',
      providers: ['google_news_rss', 'indice_local'],
    });

    expect(useExplorerStore.getState().sourcesChosen).toBe(false);
  });

  it('lo guardado antes del 18/11/2026 no trae la marca: no cuenta como elegido', () => {
    const merge = useExplorerStore.persist.getOptions().merge;
    const merged = merge?.(
      { sources: ['google_news_rss', 'indice_local'] },
      useExplorerStore.getState(),
    );
    expect(merged).toMatchObject({
      sources: ['google_news_rss', 'indice_local'],
      sourcesChosen: false,
    });
  });

  it('personalizado necesita las dos fechas', () => {
    const custom = { kind: 'custom' as const, from: '2026-10-01', to: '2026-10-07' };

    expect(searchInput({ regionId: 272, conceptIds: [3], range: custom })).toEqual({
      region_id: 272,
      concept_ids: [3],
      date_from: '2026-10-01',
      date_to: '2026-10-07',
    });
    expect(
      searchInput({
        regionId: 272,
        conceptIds: [3],
        range: { kind: 'custom', from: '2026-10-01' },
      }),
    ).toBeNull();
  });
});

describe('store de Explorar', () => {
  it('volver a elegir la misma nota vuelve a pedir el vuelo', () => {
    const store = useExplorerStore.getState();
    store.selectArticle(11);
    const first = useExplorerStore.getState().articleRequest;
    store.selectArticle(11);

    expect(useExplorerStore.getState()).toMatchObject({ articleId: 11, articleRequest: first + 1 });
    store.selectArticle(null);
    expect(useExplorerStore.getState().articleRequest).toBe(first + 1);
  });

  it('elegir región o nota detiene el giro', () => {
    const store = useExplorerStore.getState();
    store.setSpinning(true);
    store.selectRegion(272);

    expect(useExplorerStore.getState()).toMatchObject({ regionId: 272, spinning: false });

    store.setSpinning(true);
    store.selectArticle(11);
    expect(useExplorerStore.getState()).toMatchObject({ articleId: 11, spinning: false });
  });

  it('los conceptos se prenden y apagan', () => {
    const store = useExplorerStore.getState();
    store.toggleConcept(3);
    store.toggleConcept(5);
    store.toggleConcept(3);

    expect(useExplorerStore.getState().conceptIds).toEqual([5]);
  });

  it('abrir otra búsqueda olvida la nota y los filtros', () => {
    const store = useExplorerStore.getState();
    store.selectArticle(11);
    store.setListFilter('false');
    store.setShowIrrelevant(true);
    store.setShowDiscarded(true);
    store.openSearch('abc');

    expect(useExplorerStore.getState()).toMatchObject({
      searchId: 'abc',
      articleId: null,
      listFilter: 'all',
      showIrrelevant: false,
      showDiscarded: false,
    });
  });

  it('las que descartó la IA se ven y se ocultan, y se olvidan al limpiar el globo', () => {
    const store = useExplorerStore.getState();
    store.setShowDiscarded(true);
    expect(useExplorerStore.getState().showDiscarded).toBe(true);
    // No son lo mismo que «Incluir las no relevantes» (ADR-0117).
    expect(useExplorerStore.getState().showIrrelevant).toBe(false);
    store.clearGlobe();
    expect(useExplorerStore.getState().showDiscarded).toBe(false);
  });

  it('el panel se oculta y se muestra, y no se recuerda entre visitas', () => {
    useExplorerStore.getState().setPanelOpen(false);

    expect(useExplorerStore.getState().panelOpen).toBe(false);
    // Se recuerdan las preferencias (ya no la velocidad: siempre es lenta,
    // 11/11/2026), el último caso usado (9.3), las fuentes elegidas (F12.2) y
    // la búsqueda abierta con su consulta (para volver a
    // ella tras ir a otro módulo, 10/11/2026); nunca el panel.
    const state = useExplorerStore.getState();
    expect(useExplorerStore.persist.getOptions().partialize?.(state)).toEqual({
      earth: state.earth,
      lastCaseId: state.lastCaseId,
      sources: state.sources,
      sourcesChosen: state.sourcesChosen,
      searchId: state.searchId,
      regionId: state.regionId,
      conceptIds: state.conceptIds,
      subdivisionIds: state.subdivisionIds,
      range: state.range,
    });
    useExplorerStore.getState().setPanelOpen(true);
  });

  it('la Tierra arranca de día (Benji, 02/12/2026)', () => {
    expect(initial.earth).toBe('day');
  });

  it('quien la tenía guardada de noche la ve de día una vez, y conserva lo demás', async () => {
    const { migrate, version } = useExplorerStore.persist.getOptions();
    const saved = { earth: 'night', lastCaseId: 'c1', regionId: 272, range: { kind: '30' } };

    const migrated = await migrate?.(saved, 0);

    expect(version).toBe(1);
    expect(migrated).toEqual({ ...saved, earth: 'day' });
    // Ya guardado con la versión nueva: su elección de noche se respeta.
    expect(await migrate?.({ earth: 'night' }, 1)).toEqual({ earth: 'night' });
  });

  it('recuerda la búsqueda abierta para volver a ella', () => {
    useExplorerStore.getState().openSearch('b01afb0d-0000-4000-8000-000000000001');

    const saved = useExplorerStore.persist.getOptions().partialize?.(useExplorerStore.getState());

    expect(saved).toMatchObject({ searchId: 'b01afb0d-0000-4000-8000-000000000001' });
    useExplorerStore.getState().openSearch(null);
  });

  it('recuerda el último caso al que se agregó una nota', () => {
    useExplorerStore.getState().setLastCaseId('2d6f9438-886a-444f-84e9-d47a146903c4');

    const saved = useExplorerStore.persist.getOptions().partialize?.(useExplorerStore.getState());

    expect(saved).toMatchObject({ lastCaseId: '2d6f9438-886a-444f-84e9-d47a146903c4' });
  });

  it('"sin animación" también detiene el giro', () => {
    const store = useExplorerStore.getState();
    store.setSpinning(true);
    store.setMotion('off');

    expect(useExplorerStore.getState()).toMatchObject({ motion: 'off', spinning: false });
  });
});

describe('reabrir una búsqueda', () => {
  it('restaura región, conceptos y fechas, y detiene el giro', () => {
    const store = useExplorerStore.getState();
    store.setSpinning(true);
    store.selectArticle(11);
    store.restoreSearch({
      searchId: 'abc',
      regionId: 272,
      conceptIds: [3],
      dateFrom: '2026-10-10',
      dateTo: '2026-10-17',
    });

    expect(useExplorerStore.getState()).toMatchObject({
      searchId: 'abc',
      regionId: 272,
      conceptIds: [3],
      range: { kind: 'custom', from: '2026-10-10', to: '2026-10-17' },
      articleId: null,
      spinning: false,
    });
  });
});

describe('muro y limpiar globo (9.6)', () => {
  it('abrir el muro quita la nota elegida y detiene el giro', () => {
    const store = useExplorerStore.getState();
    store.selectArticle(7);
    store.openWall('caso-1');

    const state = useExplorerStore.getState();
    expect([state.wallCaseId, state.articleId, state.spinning]).toEqual(['caso-1', null, false]);
    state.selectWallNode(33);
    state.setConstellation(true);
    // Cambiar a constelación suelta la entidad elegida.
    expect(useExplorerStore.getState().wallNodeId).toBeNull();
  });

  it('limpiar el globo deja el formulario listo y vuela a México', () => {
    const store = useExplorerStore.getState();
    store.selectRegion(272);
    store.toggleConcept(3);
    store.openSearch('busqueda-1');
    store.selectArticle(7);
    store.openWall('caso-1');
    store.setPanelOpen(false);
    const before = useExplorerStore.getState().homeRequest;

    store.clearGlobe();

    const state = useExplorerStore.getState();
    expect([state.searchId, state.articleId, state.wallCaseId]).toEqual([null, null, null]);
    expect([state.regionId, state.conceptIds, state.panelOpen]).toEqual([272, [3], true]);
    expect(state.homeRequest).toBe(before + 1);
    expect(state.homeTarget).toBe('mexico');
  });

  it('nueva consulta y ajustar consulta llevan el globo al Atlántico (Centro de mando)', () => {
    const store = useExplorerStore.getState();
    store.openSearch('busqueda-1');
    const before = useExplorerStore.getState().homeRequest;

    store.clearGlobe('atlantic');
    expect(useExplorerStore.getState().homeTarget).toBe('atlantic');
    expect(useExplorerStore.getState().searchId).toBeNull();

    // Ajustar no quita la consulta: solo mueve el globo.
    store.openSearch('busqueda-2');
    store.showOverview();
    const state = useExplorerStore.getState();
    expect([state.searchId, state.homeTarget, state.homeRequest]).toEqual([
      'busqueda-2',
      'atlantic',
      before + 2,
    ]);
  });
});

describe('subdivisiones (ADR-0038)', () => {
  it('van ordenadas en el cuerpo solo si hay', () => {
    const state = { regionId: 272, conceptIds: [13], range: { kind: '7' as const } };

    expect(searchInput(state, undefined, [5, 3])?.category_ids).toEqual([3, 5]);
    expect(searchInput(state, undefined, [])).not.toHaveProperty('category_ids');
  });

  it('se prenden, se apagan y se reabren con la búsqueda', () => {
    const store = useExplorerStore.getState();
    store.toggleSubdivision(5);
    store.toggleSubdivision(3);
    store.toggleSubdivision(5);
    expect(useExplorerStore.getState().subdivisionIds).toEqual([3]);

    store.restoreSearch({
      searchId: 'b1',
      regionId: 1,
      conceptIds: [13],
      dateFrom: '2026-11-01',
      dateTo: '2026-11-02',
      subdivisionIds: [5],
    });
    expect(useExplorerStore.getState().subdivisionIds).toEqual([5]);

    store.restoreSearch({
      searchId: 'b2',
      regionId: 1,
      conceptIds: [13],
      dateFrom: '2026-11-01',
      dateTo: '2026-11-02',
    });
    expect(useExplorerStore.getState().subdivisionIds).toEqual([]);
  });
});

describe('cuerpo de la búsqueda rápida (ADR-0110)', () => {
  const week = { kind: '7' } as const;

  it('lleva el texto en lugar de conceptos y usa México si no hay región', () => {
    expect(quickSearchInput('  roban autos ', { regionId: null, range: week }, 1)).toEqual({
      text: 'roban autos',
      region_id: 1,
      days: 7,
    });
    expect(
      quickSearchInput('roban autos', { regionId: 15, range: week }, 1, ['indice_local']),
    ).toEqual({ text: 'roban autos', region_id: 15, days: 7, providers: ['indice_local'] });
  });

  it('sin texto, región o fuentes no hay búsqueda', () => {
    expect(quickSearchInput('  ', { regionId: 15, range: week }, 1)).toBeNull();
    expect(quickSearchInput('roban autos', { regionId: null, range: week }, null)).toBeNull();
    expect(quickSearchInput('roban autos', { regionId: 15, range: week }, 1, [])).toBeNull();
  });
});
