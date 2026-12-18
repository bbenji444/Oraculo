/**
 * Que el globo siempre se vea (Benji, 17/12/2026: «por nada del mundo nos
 * puede pasar que estamos en una presentación y el globo 3D no está
 * cargando»).
 *
 * - Si el globo 3D pierde los gráficos o no se puede crear, se rearma con un
 *   mapa nuevo (que pide sus propios gráficos), hasta 3 veces en 5 minutos
 *   (`canRebuild`, map/flatGlobe.ts). Lo mismo hace el localizador.
 * - Si no se puede (Chrome bloqueó los gráficos de la página o los sigue
 *   apagando), el globo plano de respaldo (`FlatGlobe`). Mientras, cada 15 s
 *   y al volver a la pestaña se prueba si ya hay 3D, para volver solo.
 *
 * Lo usa `ExplorePage`: `build` es la llave del globo 3D (al cambiar, se arma
 * de nuevo) y `down` dice si va el plano y por qué.
 *
 * No hace: no puede desbloquear los gráficos de Chrome (eso solo se arregla
 * cerrando Chrome; el letrero del globo plano lo dice).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { canRebuild, webglAvailable } from '../../map/flatGlobe';

/** Por qué va el globo plano: Chrome bloqueó el 3D o se acabaron los intentos. */
export type GlobeDown = 'blocked' | 'lost';

// Cada cuánto se prueba si volvió el 3D mientras va el globo plano.
export const GLOBE_PROBE_MS = 15_000;

export interface GlobeRecovery {
  /** Llave del globo 3D: al cambiar, se arma uno nuevo. */
  build: number;
  /** `null` con el globo 3D; si no, por qué va el plano. */
  down: GlobeDown | null;
  /** El globo 3D perdió los gráficos o no se pudo crear. */
  fail: () => void;
  /** «Reintentar 3D»: lo pide la persona, sin contar intentos. */
  retry: () => void;
}

/**
 * Lleva la cuenta de los intentos de rearmar el globo 3D.
 *
 * @param probe Si hay gráficos 3D ahora (las pruebas pasan uno falso).
 */
export function useGlobeRecovery(probe: () => boolean = webglAvailable): GlobeRecovery {
  const [build, setBuild] = useState(0);
  const [down, setDown] = useState<GlobeDown | null>(null);
  const history = useRef<number[]>([]);
  const probeRef = useRef(probe);

  // Si va el plano porque Chrome bloqueó el 3D: al desbloquearse se vuelve
  // de inmediato, sin esperar a que se liberen los intentos.
  const blockedRef = useRef(false);
  const fail = useCallback(() => {
    const available = probeRef.current();
    const step = canRebuild(history.current, Date.now());
    if (available && (step.ok || blockedRef.current)) {
      history.current = step.ok ? step.history : [...step.history, Date.now()];
      blockedRef.current = false;
      setDown(null);
      setBuild((value) => value + 1);
      return;
    }
    blockedRef.current = !available;
    setDown(available ? 'lost' : 'blocked');
  }, []);

  const retry = useCallback(() => {
    if (!probeRef.current()) {
      blockedRef.current = true;
      setDown('blocked');
      return;
    }
    blockedRef.current = false;
    history.current = [...history.current, Date.now()];
    setDown(null);
    setBuild((value) => value + 1);
  }, []);

  // Con el globo plano, se prueba de vez en cuando si ya hay 3D.
  useEffect(() => {
    if (down === null) return;
    const check = () => {
      if (!document.hidden) fail();
    };
    const timer = window.setInterval(check, GLOBE_PROBE_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [down, fail]);

  return { build, down, fail, retry };
}
