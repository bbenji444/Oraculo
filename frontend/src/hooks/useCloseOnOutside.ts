/**
 * Cierra una tarjeta o un menú flotante cuando se toca fuera de él (Benji,
 * 11/12/2026: «si yo selecciono afuera… tiene que cerrarse para volver
 * atrás. No es forzosamente que le demos al tache»).
 *
 * Escucha `pointerdown` en todo el documento, como `HudSelect`: así cuenta
 * también un toque en el globo, que es un lienzo y no dispara `click` cuando
 * se arrastra.
 *
 * Quién lo usa: la tarjeta «Ajustar» del Centro de mando, «Agregar al caso» y
 * el menú del globo en el celular. No hace: no cierra con Esc (cada tarjeta ya
 * tiene su atajo) ni sabe qué es «cerrar»; eso lo decide `onClose`.
 */
import { type RefObject, useEffect, useRef } from 'react';

/**
 * Lo que vive fuera de la tarjeta pero cuenta como «adentro»: las listas de
 * `HudSelect` y el calendario de `HudDatePicker` se dibujan en `document.body`
 * (portal), aunque se abran desde la tarjeta.
 */
export const PORTAL_MENUS = '.hud-menu, .hud-calendar';

/**
 * Llama a `onClose` al tocar fuera de `ref` mientras `open` es verdadero.
 *
 * @param ref La tarjeta o el menú abierto.
 * @param open Si está abierto; cerrado no escucha nada.
 * @param onClose Qué hacer al tocar fuera.
 * @param ignore Selector CSS de lo que no cierra aunque esté fuera, como el
 *   botón que abre la tarjeta (si no, el toque la cerraría y el clic la
 *   volvería a abrir). Siempre se suman {@link PORTAL_MENUS}.
 *
 * @example
 *   useCloseOnOutside(cardRef, open, () => setOpen(false), '.mando-token');
 */
export function useCloseOnOutside(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  ignore?: string,
): void {
  // La última versión de onClose, sin volver a poner el escucha en cada render.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const skip = ignore ? `${ignore}, ${PORTAL_MENUS}` : PORTAL_MENUS;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (ref.current?.contains(target) || target.closest(skip)) return;
      closeRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [ref, open, ignore]);
}
