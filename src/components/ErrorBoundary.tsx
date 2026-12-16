import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = error.message || 'Ocurrió un error inesperado en la aplicación.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed.error) {
        if (parsed.error.includes('Quota exceeded')) {
          friendly =
            'Se alcanzó el límite diario gratuito de Firestore. La cuota se restablece a la medianoche (hora del Pacífico).';
        } else if (parsed.error.includes('Missing or insufficient permissions')) {
          friendly =
            'No tienes permisos suficientes para completar esta operación en la base de datos. Verifica tu sesión con Google e intenta de nuevo.';
        } else {
          friendly = parsed.error;
        }
      }
    } catch {
      // Keep original message
    }
    return { hasError: true, errorMessage: friendly };
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0D11] text-[#F1F5F9] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#131720] border border-[#252B3B] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
                Error de sesión o conexión
              </h2>
            </div>
            <p className="text-sm text-[#94A3B8] leading-relaxed">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Recargar estudio
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
