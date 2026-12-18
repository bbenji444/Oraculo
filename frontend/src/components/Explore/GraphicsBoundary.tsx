/**
 * Red de seguridad para lo que se dibuja con la tarjeta de video (el globo y el
 * fondo del espacio).
 *
 * Por qué: el 26/10/2026 Benji descargó el PDF y la pantalla quedó en blanco.
 * La tarjeta de video se reinició y Chrome bloqueó los gráficos 3D de la página
 * («Web page caused context loss and was blocked»). Después, al crear el globo,
 * MapLibre y three.js lanzan un error que nadie atrapaba, y React desmontaba la
 * aplicación entera. Con esta red solo se cae lo que se dibuja: el panel, la
 * cronología y el PDF siguen funcionando, y en lugar del globo sale `fallback`.
 *
 * Lo usan `App` (fondo del espacio) y `ExplorePage` (globo). No hace: no
 * reintenta; quien la usa se entera por `onError` y decide (ExplorePage
 * rearma el globo o pone el globo plano, `useGlobeRecovery`).
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface GraphicsBoundaryProps {
  /** Lo que se muestra si lo de adentro falla. */
  fallback: ReactNode;
  /** Avisa que lo de adentro falló (por ejemplo, para rearmarlo). */
  onError?: () => void;
  children: ReactNode;
}

interface GraphicsBoundaryState {
  failed: boolean;
}

/** Atrapa los errores al dibujar (por ejemplo, sin WebGL) y muestra `fallback`. */
export class GraphicsBoundary extends Component<GraphicsBoundaryProps, GraphicsBoundaryState> {
  override state: GraphicsBoundaryState = { failed: false };

  static getDerivedStateFromError(): GraphicsBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Queda en la consola para diagnosticar; la pantalla ya muestra el respaldo.
    console.error('No se pudieron dibujar los gráficos 3D', error, info.componentStack);
    this.props.onError?.();
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
