/**
 * Elegir la región de la búsqueda (§14.2 "Sincronización"):
 *
 * - buscador por nombre o alias;
 * - migas de pan (México › Jalisco › Guadalajara), cada nivel clickeable para subir;
 * - filtros encadenados Estado → Municipio → Localidad.
 *
 * Todo escribe en el store (`selectRegion`), igual que el clic en el globo:
 * mapa y filtros nunca se desincronizan.
 *
 * Sin región elegida no se queda vacío: useWorldScope (en Explorar) elige
 * «Todo el mundo» de verdad, también al recargar la página (Benji,
 * 02/12/2026). Antes aquí se elegía «Todo México» (09/11/2026), y solo con
 * este selector a la vista.
 *
 * Arriba, «México · Todo el mundo» (ADR-0112): con «Todo el mundo» se busca
 * en español sin país y no hay estados ni municipios que elegir.
 *
 * Con otro país elegido (p. ej. «Estados Unidos», desde el buscador), arriba
 * salen «México · Estados Unidos · Todo el mundo» y la lista de estados dice
 * «Elige un estado»: «Todo México» ya no aparece como elegido, así que picarlo
 * regresa a México (Benji, 11/12/2026: había que pasar por «Todo el mundo»).
 */
import { useId, useState } from 'react';

import { useChildRegions, useRegionDetail, useRegionsByLevel } from '../../hooks/useRegions';
import { MAX_FILTER_OPTIONS } from '../../services/regions';
import { useExplorerStore } from '../../store/explorer';
import { SearchBox } from '../GeoExplorer/SearchBox';
import { chainOf } from './regionChain';
import { HudSegmented } from '../ui/HudSegmented';
import { HudSelect } from '../ui/HudSelect';
import { Icon } from '../ui/Icon';

/** Valor de la lista de estados cuando lo elegido es otro país. */
const OTHER_COUNTRY = 'otro-pais';

interface LevelSelectProps {
  label: string;
  value: number | null;
  /**
   * Lo que dice la lista cuando lo elegido no es ninguna de sus opciones
   * (otro país en la de estados). Así el «Todo …» de arriba no sale como
   * elegido: `HudSelect` no avisa si se pica la opción que ya está elegida.
   */
  outside?: string;
  options: { id: number; name: string }[] | undefined;
  disabled: boolean;
  onChange: (id: number | null) => void;
  placeholder: string;
}

function LevelSelect({
  label,
  value,
  outside,
  options,
  disabled,
  onChange,
  placeholder,
}: LevelSelectProps) {
  const id = useId();
  return (
    // La etiqueta va aparte (htmlFor): envolviendo al menú, su nombre accesible
    // llevaría también el valor elegido («Estado Jalisco»).
    <div>
      <label htmlFor={id} className="hud-label">
        {label}
      </label>
      <HudSelect
        id={id}
        size="sm"
        value={outside ? OTHER_COUNTRY : value === null ? '' : String(value)}
        disabled={disabled}
        options={[
          ...(outside ? [{ value: OTHER_COUNTRY, label: outside }] : []),
          { value: '', label: placeholder },
          ...(options ?? []).map((option) => ({ value: String(option.id), label: option.name })),
        ]}
        onChange={(next) => {
          if (next === OTHER_COUNTRY) return;
          onChange(next === '' ? null : Number(next));
        }}
      />
    </div>
  );
}

export function RegionPicker() {
  const regionId = useExplorerStore((s) => s.regionId);
  const selectRegion = useExplorerStore((s) => s.selectRegion);
  const detail = useRegionDetail(regionId).data;
  const { stateId, municipalityId, localityId } = chainOf(detail);
  const states = useRegionsByLevel('state').data;
  // México es el país de los estados (todos traen su id en parent_id).
  const mexicoId = states?.[0]?.parent_id ?? null;
  const worldId = useRegionsByLevel('world').data?.[0]?.id ?? null;
  const isWorld = detail?.level === 'world';
  // El país de lo elegido: él mismo o el ancestro que es país.
  const country =
    detail && !isWorld
      ? detail.level === 'country'
        ? detail
        : detail.ancestors.find((ancestor) => ancestor.level === 'country')
      : undefined;
  // Otro país que no es México (p. ej. «Estados Unidos» desde el buscador).
  const otherCountry =
    country !== undefined && mexicoId !== null && country.id !== mexicoId ? country : undefined;
  const municipalities = useChildRegions(stateId).data;
  const localities = useChildRegions(municipalityId).data;
  // Filtro de texto para las localidades: un municipio puede tener cientos.
  const [localityFilter, setLocalityFilter] = useState('');
  const shownLocalities = localities?.filter((l) =>
    l.name.toLowerCase().includes(localityFilter.trim().toLowerCase()),
  );

  return (
    <div className="space-y-3">
      {worldId !== null && (
        <HudSegmented
          label="Alcance de la búsqueda"
          value={isWorld ? 'world' : otherCountry ? 'other' : 'mexico'}
          options={[
            { value: 'mexico', label: 'México' },
            // El otro país lleva su botón mientras esté elegido.
            ...(otherCountry ? [{ value: 'other', label: otherCountry.name }] : []),
            { value: 'world', label: 'Todo el mundo' },
          ]}
          onChange={(scope) => {
            if (scope === 'world') selectRegion(worldId);
            else if (scope === 'mexico' && (isWorld || otherCountry)) selectRegion(mexicoId);
          }}
        />
      )}
      <SearchBox
        onSelect={(region) => {
          selectRegion(region.id);
        }}
      />
      {detail && (
        <nav aria-label="Región elegida" className="flex flex-wrap items-center gap-1 text-xs">
          {detail.ancestors.map((ancestor) => (
            <span key={ancestor.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  selectRegion(ancestor.id);
                }}
                className="rounded text-sky-300 hover:text-sky-200 hover:underline focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                {ancestor.name}
              </button>
              <Icon name="chevron_right" className="text-slate-600" />
            </span>
          ))}
          <span className="font-medium text-slate-100">{detail.display_name}</span>
        </nav>
      )}
      {isWorld && (
        <p className="text-xs text-slate-400">
          Noticias en español de cualquier país. Para acotar a uno, búscalo arriba.
        </p>
      )}
      {!isWorld && (
        <div className="grid grid-cols-2 gap-2">
          <LevelSelect
            label="Estado"
            value={stateId}
            outside={otherCountry ? 'Elige un estado' : undefined}
            options={states}
            disabled={!states}
            placeholder="Todo México"
            onChange={(id) => {
              selectRegion(id ?? mexicoId);
            }}
          />
          <LevelSelect
            label="Municipio"
            value={municipalityId}
            options={municipalities}
            disabled={stateId === null}
            placeholder="Todo el estado"
            onChange={(id) => {
              selectRegion(id ?? stateId);
            }}
          />
        </div>
      )}
      {municipalityId !== null && (
        <div className="space-y-1.5">
          <input
            type="search"
            value={localityFilter}
            onChange={(event) => {
              setLocalityFilter(event.target.value);
            }}
            placeholder="Filtrar localidades…"
            aria-label="Filtrar localidades"
            className="hud-input px-2 py-1.5 text-xs"
          />
          <LevelSelect
            label="Localidad"
            value={localityId}
            options={shownLocalities}
            disabled={!localities}
            placeholder="Todo el municipio"
            onChange={(id) => {
              selectRegion(id ?? municipalityId);
            }}
          />
          {localities?.length === MAX_FILTER_OPTIONS && (
            <p className="text-[11px] text-slate-500">
              Se muestran las primeras {MAX_FILTER_OPTIONS}; para otras usa el buscador.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
