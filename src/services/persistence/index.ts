import { DataRepository } from './DataRepository';
import { DemoStorageRepository } from './DemoStorageRepository';
import {
  getSupabaseClient,
  getSupabaseConfigError,
  getSupabaseConfigState,
} from './supabaseClient';
import { SupabaseRepository } from './SupabaseRepository';

export {
  cleanOAuthParamsFromUrl,
  extractAuthCallbackErrorFromUrl,
  formatSupabaseError,
  getSupabaseClient,
  getSupabaseConfigError,
  getSupabaseConfigState,
  isSupabaseConfigured,
  SUPABASE_CONFIG,
  validateSupabaseConfig,
} from './supabaseClient';
export type { SupabaseConfigState, SupabaseConfigValidation } from './supabaseClient';

let activeRepository: DataRepository | null = null;

/**
 * Seleciona o repositório ativo sem nunca fazer fallback silencioso para demo em caso de erro:
 * - `configured`: utiliza exclusivamente `SupabaseRepository`.
 * - `invalid`: lança erro explícito (impede fallback silencioso para armazenamento local).
 * - `unconfigured`: utiliza `DemoStorageRepository` em modo demonstrativo claramente identificado.
 */
export function getDataRepository(): DataRepository {
  if (!activeRepository) {
    const configState = getSupabaseConfigState();
    if (configState === 'configured') {
      const supabaseClient = getSupabaseClient();
      if (!supabaseClient) {
        throw new Error(
          'Não foi possível inicializar o cliente Supabase. Verifique as variáveis de ambiente.'
        );
      }
      activeRepository = new SupabaseRepository(supabaseClient);
    } else if (configState === 'invalid') {
      throw new Error(
        getSupabaseConfigError() ??
          'Configuração do Supabase inválida. Corrija VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.'
      );
    } else {
      activeRepository = new DemoStorageRepository();
    }
  }
  return activeRepository;
}
