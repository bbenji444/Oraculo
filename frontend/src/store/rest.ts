/**
 * Reposo: tras 10 s sin que la persona use la página, todo lo que se mueve
 * solo se detiene (Benji, 14/12/2026: con el localizador o el monitor
 * abiertos sin usarlos, las animaciones seguían gastando CPU, calentaban la
 * computadora y gastaban la batería).
 *
 * Cuenta como uso cualquier movimiento básico: mover el mouse o pasarlo
 * encima, tocar la pantalla, una tecla, la rueda o desplazarse. Al primero,
 * todo vuelve a moverse al instante. Con la pestaña oculta, en reposo de una
 * vez (el navegador ya frena sus cuadros, pero así nada espera 10 s).
 *
 * Mientras está en reposo:
 * - `<html data-reposo>`: la regla de `styles/index.css` pausa toda animación
 *   de CSS (las «infinite» de los HUD, radares y brillos);
 * - los bucles de dibujo (fondo de estrellas, constelación, giro del globo,
 *   radar, satélites) preguntan `isResting()` antes de pedir otro cuadro, y
 *   se suscriben a `useRestStore` para reanudar al despertar.
 *
 * Reposo gana (Benji, 14/12/2026): el globo tampoco gira en reposo, aunque
 * su giro automático sea justamente para cuando nadie lo toca.
 *
 * Quién lo usa: `main.tsx` lo arranca con `startRestWatch()`; los bucles de
 * dibujo lo consultan. Copia idéntica en el localizador y en el monitor.
 *
 * No hace: no pausa las consultas al servidor ni los avisos en vivo (eso
 * sigue igual, aunque la página esté en reposo).
 */
import { create } from 'zustand';

/** Sin uso durante este tiempo, la página entra en reposo (Benji: 10 s). */
export const REST_AFTER_MS = 10_000;

/** Lo que cuenta como uso de la página. */
const ACTIVITY_EVENTS = [
  'pointermove',
  'pointerdown',
  'touchstart',
  'keydown',
  'wheel',
  'scroll',
] as const;

interface RestState {
  /** `true` si la página está en reposo (todo lo que se mueve solo, quieto). */
  resting: boolean;
}

export const useRestStore = create<RestState>()(() => ({ resting: false }));

/** Si la página está en reposo, para los bucles de dibujo (fuera de React). */
export function isResting(): boolean {
  return useRestStore.getState().resting;
}

function setResting(resting: boolean): void {
  if (useRestStore.getState().resting === resting) return;
  useRestStore.setState({ resting });
  if (resting) document.documentElement.dataset.reposo = '';
  else delete document.documentElement.dataset.reposo;
}

/**
 * Empieza a vigilar el uso de la página. Llamarla una sola vez, al arrancar.
 *
 * Mover el mouse dispara cientos de eventos: cada uno solo anota la hora; el
 * reloj se vuelve a programar solo cuando vence, por lo que le falte.
 *
 * @param restAfterMs Cuánto sin uso antes del reposo (las pruebas lo acortan).
 * @returns Una función que deja de vigilar y sale del reposo.
 */
export function startRestWatch(restAfterMs: number = REST_AFTER_MS): () => void {
  let lastActivity = Date.now();
  let timer: number | undefined;

  const check = () => {
    const idle = Date.now() - lastActivity;
    if (idle >= restAfterMs) {
      timer = undefined;
      setResting(true);
    } else {
      timer = window.setTimeout(check, restAfterMs - idle);
    }
  };
  const onActivity = () => {
    lastActivity = Date.now();
    if (document.hidden) return;
    setResting(false);
    timer ??= window.setTimeout(check, restAfterMs);
  };
  const onVisibility = () => {
    if (document.hidden) {
      window.clearTimeout(timer);
      timer = undefined;
      setResting(true);
    } else {
      onActivity();
    }
  };

  const options: AddEventListenerOptions = { capture: true, passive: true };
  for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, options);
  document.addEventListener('visibilitychange', onVisibility);
  timer = window.setTimeout(check, restAfterMs);

  return () => {
    for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, options);
    document.removeEventListener('visibilitychange', onVisibility);
    window.clearTimeout(timer);
    setResting(false);
  };
}
